vi.mock('vscode', () => ({}));
vi.mock('../../../../services/shared/csharpExtensionCheck', () => ({
    startCSharpExtension: () => Promise.resolve(undefined), csharpExtensionInUse: () => undefined,
    CSHARP_EXTENSIONS: { microsoft: 'ms-dotnettools.csharp', openSource: 'muhammad-sammy.csharp' },
    ROSLYN_HOST_EXTENSION: 'placeholder.csharp-language-server', HOST_DEBUG_TYPE: 'csharpLanguageServer.dotnet',
}));
vi.mock('../../../../services/shared/dotnetPresence', () => ({ whenDotnet: () => ({ dispose: () => undefined }) }));

import { describe, expect, test, vi } from "vitest";

import {
    DEFAULT_WAIT, hostLoading, hostRestoring, hostWaitDeps, isRestoreCommand, newWaitSpent, RestoreWaitDeps, ServerWatch, STARTING_MAX_MS,
    waitForServerRestore, WaitPhase,
} from '../../../../services/build/languageServerRestore';
import type { HostServerStatus } from '../../../../services/shared/csharpBackend';

/** A fake server and clock: `timeline(now)` says what runs at a time (ms since the start) */
function fakeServer(timeline: (now: number) => { loading?: boolean; restoring?: boolean; logAge?: number }, options: { pid?: number; logAge?: number } = {}) {
    // a key given as undefined stays undefined (no server, no log); by default the log was written 10 s ago (not quiet for long, so the
    // wait asks for the processes; quiet enough that the reload after a restore counts as done)
    const pid = 'pid' in options ? options.pid : 42;
    const logAge = 'logAge' in options ? options.logAge : 10_000;
    let now = 0;
    const queries: number[] = [];
    const deps: RestoreWaitDeps = {
        serverPid: () => pid,
        loading: () => !!timeline(now).loading,
        logAge: async () => timeline(now).logAge ?? logAge,
        childCommandLines: async parent => {
            queries.push(now);
            expect(parent).toBe(pid);
            return [
                '/usr/share/dotnet/dotnet --roll-forward LatestMajor /ext/.roslyn/BuildHost-netcore/Microsoft.CodeAnalysis.Workspaces.MSBuild.BuildHost.dll',
                ...(timeline(now).restoring ? ['/usr/bin/dotnet restore /work/Contoso/Contoso.slnx'] : []),
            ];
        },
        now: () => now,
        sleep: async ms => { now += ms; },
    };
    return { deps, queries, get now() { return now; } };
}

const phases = () => {
    const shown: WaitPhase[] = [];
    return { shown, show: (phase: WaitPhase) => { if (shown[shown.length - 1] !== phase) shown.push(phase); } };
};

describe('waitForServerRestore', () => {
    test('no restore running: returns at once, shows nothing', async () => {
        const server = fakeServer(() => ({}));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('none');
        expect(shown).toEqual([]);
        expect(server.now).toBe(0);
    });

    test('waits while the server\'s dotnet restore runs, saying so', async () => {
        const server = fakeServer(now => ({ restoring: now < 40_000 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['restoring']);
        expect(server.now).toBe(40_000);
    });

    test('after the restore it waits while the server loads the projects again (its log keeps being written), then builds', async () => {
        // the restore ends at 40 s, the reload logs until 44 s
        const server = fakeServer(now => ({ restoring: now < 40_000, logAge: now < 44_000 ? 0 : now - 44_000 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['restoring', 'reloading']);
        expect(server.now).toBe(44_000 + DEFAULT_WAIT.settleQuietMs);
    });

    test('a reload without a restore (a project file just saved, its log written right now): waits until the log is quiet, then builds', async () => {
        // the server's design-time build of Shop.Web writes obj/.../rpswa.dswa.cache.json: a build beside it failed on Windows ("being
        // used by another process", 5.21 in Windows run 51855735277). The reload logs until 4 s; nothing restores.
        const server = fakeServer(now => ({ logAge: now < 4000 ? 0 : now - 4000 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['reloading']);
        expect(server.now).toBe(4000 + DEFAULT_WAIT.settleQuietMs);
    });

    test('a log written 2 s ago and quiet since: waits only the rest of the quiet time', async () => {
        const server = fakeServer(now => ({ logAge: 2000 + now }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['reloading']);
        expect(server.now).toBe(DEFAULT_WAIT.settleQuietMs - 2000);
    });

    test('a log that keeps being written without a restore holds the build only reloadMaxMs', async () => {
        const server = fakeServer(() => ({ logAge: 0 }));
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(server.now).toBe(DEFAULT_WAIT.reloadMaxMs);
    });

    test('a log that never goes quiet after the restore holds the build only settleMaxMs', async () => {
        const server = fakeServer(now => ({ restoring: now < 40_000, logAge: 0 }));
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(server.now).toBe(40_000 + DEFAULT_WAIT.settleMaxMs);
    });

    test('a quiet log: no restore, and no process query (on Windows that is a PowerShell start)', async () => {
        const server = fakeServer(() => ({ restoring: true }), { logAge: DEFAULT_WAIT.quietLogMs + 1 });
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('none');
        expect(server.queries).toEqual([]);
    });

    test('no log to look at: asks the system', async () => {
        const server = fakeServer(now => ({ restoring: now < 3000 }), { logAge: undefined });
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
    });

    test('no language server (OmniSharp, none started yet): nothing to wait for', async () => {
        const server = fakeServer(() => ({ restoring: true }), { pid: undefined });
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('none');
    });

    test('while the server loads the solution it waits, then for the restore that follows the load', async () => {
        // the restore starts a moment after the load (state 3 comes before it)
        const server = fakeServer(now => ({ loading: now < 5000, restoring: now >= 6000 && now < 30_000 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['loading', 'restoring']);
        expect(server.now).toBe(30_000);
    });

    test('a load without a restore: waits only the grace time after it', async () => {
        const server = fakeServer(now => ({ loading: now < 5000 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['loading']);
        expect(server.now).toBe(5000 + DEFAULT_WAIT.graceMs);
    });

    test('gives up at the deadline (a restore that hangs does not block builds)', async () => {
        const server = fakeServer(() => ({ restoring: true }));
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('deadline');
        expect(server.now).toBe(DEFAULT_WAIT.deadlineMs);
    });

    test('a click on the status bar item (or a cancelled F5) builds right away', async () => {
        const server = fakeServer(() => ({ restoring: true }));
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => server.now >= 3000)).toBe('cancelled');
        expect(server.now).toBe(3000);
    });

    // check-first-run on Windows (run 53151807555): F5 right after global.json was fixed sat over 60 s on "Waiting for the C# extension
    // to load the solution…". Visual Studio starts the build at once; apart from a restore (a build beside it fails) the waits share one budget
    test('a server that never ends its load holds the build only otherMaxMs', async () => {
        const server = fakeServer(() => ({ loading: true }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['loading']);
        expect(server.now).toBe(DEFAULT_WAIT.otherMaxMs);
    });

    test('a load, then a log that keeps being written: the load and the reload share otherMaxMs', async () => {
        const server = fakeServer(now => ({ loading: now < 20_000, logAge: 0 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['loading', 'reloading']);
        expect(server.now).toBe(DEFAULT_WAIT.otherMaxMs);
    });

    test('a load, a restore and a busy log after it: the restore does not count, the rest at most otherMaxMs', async () => {
        const server = fakeServer(now => ({ loading: now < 25_000, restoring: now >= 25_000 && now < 65_000, logAge: 0 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['loading', 'restoring', 'reloading']);
        expect(server.now).toBe(40_000 + DEFAULT_WAIT.otherMaxMs);
    });

    test('a restore still holds the build when the budget is spent (the protection stays)', async () => {
        const server = fakeServer(now => ({ loading: now < 60_000, restoring: now >= DEFAULT_WAIT.otherMaxMs && now < 90_000 }));
        const { shown, show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['loading', 'restoring']);
        expect(server.now).toBe(90_000);
    });

    test('says how long each part took', async () => {
        const server = fakeServer(now => ({ loading: now < 5000, restoring: now >= 6000 && now < 30_000,
            logAge: now < 30_000 ? 10_000 : now < 33_000 ? 0 : now - 33_000 }));
        const { show } = phases();
        const spent = newWaitSpent();
        await waitForServerRestore(server.deps, show, () => false, DEFAULT_WAIT, spent);
        expect(spent).toEqual({ loading: 5000, restoring: 24_000, reloading: 6000, other: 1000 });
    });

    test('a process list that fails counts as no restore', async () => {
        const server = fakeServer(() => ({}));
        server.deps.childCommandLines = () => Promise.reject(new Error('powershell.exe not found'));
        const { show } = phases();
        expect(await waitForServerRestore(server.deps, show, () => false)).toBe('none');
    });
});

describe('ServerWatch', () => {
    /** A C# extension API whose server state the test changes */
    function fakeApi(pid: number | undefined) {
        const listeners: ((event: { state: number }) => void)[] = [];
        const api = {
            languageServerProcessId: () => pid,
            experimental: { languageServerEvents: { onServerStateChange: (listener: (event: { state: number }) => void) => { listeners.push(listener); return { dispose: () => undefined }; } } },
        };
        return { api, fire: (state: number) => listeners.forEach(listener => listener({ state })) };
    }

    test('Windows: one process query as soon as the server runs (PowerShell\'s first Get-CimInstance is slow; the first build must not pay for it)', () => {
        const query = vi.fn(() => Promise.resolve<string[]>([]));
        const { api, fire } = fakeApi(42);
        new ServerWatch('win32', query).attach(api as never);
        fire(1);
        fire(2);
        fire(3);
        expect(query.mock.calls).toEqual([[42]]);
    });

    test('Windows: no query before the server has a process', () => {
        const query = vi.fn(() => Promise.resolve<string[]>([]));
        const { api, fire } = fakeApi(undefined);
        new ServerWatch('win32', query).attach(api as never);
        fire(0);
        expect(query).not.toHaveBeenCalled();
    });

    test('Linux and macOS: no query ahead (ps is quick)', () => {
        const query = vi.fn(() => Promise.resolve<string[]>([]));
        const { api, fire } = fakeApi(42);
        new ServerWatch('linux', query).attach(api as never);
        fire(1);
        expect(query).not.toHaveBeenCalled();
    });

    test('a server that started and has not opened the solution yet counts as loading (a build right after the window opened ran beside its load and restore, S-odd-paths.10)', () => {
        let now = 0;
        const { api, fire } = fakeApi(42);
        const watch = new ServerWatch('linux', () => Promise.resolve([]), () => now);
        watch.attach(api as never);
        expect(watch.deps().loading()).toBe(false);
        fire(1);
        expect(watch.deps().loading()).toBe(true);
        now = STARTING_MAX_MS - 1;
        expect(watch.deps().loading()).toBe(true);
        fire(2);
        expect(watch.deps().loading()).toBe(true);
        fire(3);
        expect(watch.deps().loading()).toBe(false);
    });

    test('a server that never opens a solution (none found, or turned off) holds builds only STARTING_MAX_MS', () => {
        let now = 1000;
        const { api, fire } = fakeApi(42);
        const watch = new ServerWatch('linux', () => Promise.resolve([]), () => now);
        watch.attach(api as never);
        fire(1);
        now = 1000 + STARTING_MAX_MS;
        expect(watch.deps().loading()).toBe(false);
    });

    test('a stopped server is not loading', () => {
        const { api, fire } = fakeApi(42);
        const watch = new ServerWatch('linux', () => Promise.resolve([]), () => 0);
        watch.attach(api as never);
        fire(1);
        fire(0);
        expect(watch.deps().loading()).toBe(false);
    });

    test('the wait uses the same process query', async () => {
        const query = vi.fn(() => Promise.resolve(['"C:\\Program Files\\dotnet\\dotnet.exe" restore C:\\work\\Contoso.slnx']));
        const watch = new ServerWatch('win32', query);
        watch.attach(fakeApi(42).api as never);
        expect(await watch.deps().childCommandLines(42)).toHaveLength(1);
    });
});

describe('isRestoreCommand', () => {
    test.each([
        ['/usr/bin/dotnet restore /work/Contoso/Contoso.slnx', true],
        ['dotnet restore', true],
        ['"C:\\Program Files\\dotnet\\dotnet.exe" restore "C:\\src\\My App\\App.sln"', true],
        ['C:\\dotnet\\DOTNET.EXE Restore C:\\src\\App.sln', true],
        ['/usr/share/dotnet/dotnet --roll-forward LatestMajor /ext/BuildHost.dll', false],
        ['/usr/bin/dotnet build /work/App.sln', false],
        ['/usr/bin/dotnet exec /sdk/dotnet.dll restore', false],
        ['/usr/bin/restore restore', false],
        ['', false],
    ])('%s: %s', (commandLine, expected) => {
        expect(isRestoreCommand(commandLine)).toBe(expected);
    });
});

// The host (vscode-roslyn-host) as the C# backend: no server process id and no log in its API; its status says what the server does
describe('the restore wait with the host', () => {
    const status = (phase: HostServerStatus['phase'], activity?: string): HostServerStatus => ({ phase, activity });

    test('counts a start, a restart and a solution or project load as loading, and "Restoring packages…" as the restore', () => {
        expect(hostLoading(status('starting', 'Starting server…'))).toBe(true);
        expect(hostLoading(status('restarting', 'Restarting…'))).toBe(true);
        expect(hostLoading(status('running', 'Loading solution…'))).toBe(true);
        expect(hostLoading(status('running', 'Initializing projects…'))).toBe(true);
        expect(hostLoading(status('running'))).toBe(false);
        // a first start downloads the server (about 55 MB): a build does not wait for that
        expect(hostLoading(status('downloading', 'Downloading server…'))).toBe(false);
        expect(hostLoading(status('msExtConflict'))).toBe(false);
        expect(hostRestoring(status('running', 'Restoring packages…'))).toBe(true);
        expect(hostRestoring(status('running', 'Loading solution…'))).toBe(false);
        // the server's own restore of a never-restored project (status.restoring; empty until it names the first file)
        expect(hostRestoring({ ...status('running'), restoring: [] })).toBe(true);
        expect(hostRestoring({ ...status('running'), restoring: ['/w/App/App.csproj'] })).toBe(true);
        expect(hostLoading(undefined) || hostRestoring(undefined)).toBe(false);
    });

    test('a build waits for the host\'s restore however long it takes, and asks the system for no processes', async () => {
        let now = 0;
        let current = status('running', 'Restoring packages…');
        const query = vi.fn(async () => [] as string[]);
        const deps: RestoreWaitDeps = { ...hostWaitDeps({ get status() { return current; }, onDidChangeStatus: () => ({ dispose: () => undefined }) } as never, query),
            now: () => now, sleep: async ms => { now += ms; if (now >= 90_000) { current = status('running'); } } };
        const { shown, show } = phases();
        expect(await waitForServerRestore(deps, show, () => false)).toBe('waited');
        expect(shown).toEqual(['restoring']);
        // longer than the 30 s the load and reloads may take together: a build beside a restore fails
        expect(now).toBeGreaterThanOrEqual(90_000);
        expect(query).not.toHaveBeenCalled();
    });

    test('a build right away when the host\'s server is idle, or has no API', async () => {
        const idle = { status: status('running'), onDidChangeStatus: () => ({ dispose: () => undefined }) } as never;
        const { show } = phases();
        expect(await waitForServerRestore({ ...hostWaitDeps(idle), sleep: async () => undefined }, show, () => false)).toBe('none');
        expect(await waitForServerRestore({ ...hostWaitDeps(undefined), sleep: async () => undefined }, show, () => false)).toBe('none');
    });
});
