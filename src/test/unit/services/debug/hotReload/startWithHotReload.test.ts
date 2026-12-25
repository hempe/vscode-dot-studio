import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as path from 'path';

const env = {
    terminals: [] as any[],
    created: [] as any[],
    closeListeners: new Set<(terminal: any) => void>(),
    warnings: [] as string[],
    warningItems: [] as string[][],
    warningAnswer: undefined as string | undefined,
    infos: [] as string[],
    quickPickItems: undefined as any[] | undefined,
    quickPickAnswer: undefined as ((items: any[]) => any) | undefined,
    framework: 'net10.0' as string | null,
    profile: { name: 'https', applicationUrl: 'https://localhost:7237' } as { name: string; applicationUrl?: string; executable?: { path: string } } | undefined,
    startupProject: null as string | null,
    projects: [] as Array<{ name: string; projectPath: string; isExecutable: boolean; kind?: string; hasExecutableOutput?: boolean }>,
    errors: [] as string[],
    unloaded: [] as string[],
    platform: 'Any CPU',
};

vi.mock('vscode', () => ({
    window: {
        get terminals() { return env.terminals; },
        createTerminal: (options: any) => {
            const terminal = {
                name: options.name,
                options,
                shown: false,
                show() { this.shown = true; },
                dispose() { env.terminals = env.terminals.filter(t => t !== terminal); env.closeListeners.forEach(listener => listener(terminal)); },
            };
            env.created.push(terminal);
            env.terminals.push(terminal);
            return terminal;
        },
        onDidCloseTerminal: (listener: (terminal: any) => void) => {
            env.closeListeners.add(listener);
            return { dispose: () => env.closeListeners.delete(listener) };
        },
        showWarningMessage: async (message: string, ...items: string[]) => { env.warnings.push(message); env.warningItems.push(items); return env.warningAnswer; },
        showErrorMessage: async (message: string) => { env.errors.push(message); },
        showInformationMessage: async (message: string) => { env.infos.push(message); },
        showQuickPick: async (items: any[]) => { env.quickPickItems = items; return env.quickPickAnswer?.(items); },
    },
    ThemeIcon: class { constructor(public id: string) { } },
}), { virtual: true });

vi.mock('../../../../../services/debug/debugConfigService', () => ({
    DebugConfigService: {
        startFramework: async () => env.framework,
        startLaunchProfile: () => env.profile,
    },
}));
vi.mock('../../../../../services/debug/startupState', () => ({ startupState: { project: () => env.startupProject } }));

// The shell that runs dotnet watch (its own tests: watchShell.spec.ts; sh on Linux and macOS, PowerShell on Windows; #66)
vi.mock('../../../../../services/debug/hotReload/watchShell', () => ({
    watchShell: (platform: string, command: string, args: string[], message: string, runFolder: string) =>
        ({ shellPath: `shell of ${platform}`, shellArgs: [command, message, runFolder, '--', ...args] }),
}));

vi.mock('../../../../../services/build/activeBuild', () => ({
    activeProjectBuild: () => ({ configuration: 'Debug', platform: env.platform }),
}));

const devCertChecks: any[][] = [];
vi.mock('../../../../../services/debug/devCert/devCertCheck', () => ({
    checkDevCertificateBeforeStart: (profiles: any[]) => { devCertChecks.push(profiles); },
}));

vi.mock('../../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => ({
            solutionPath: path.resolve('Contoso.slnx'),
            projects: new Map(env.projects.map(project => [project.projectPath, project])),
            getProject: (projectPath: string) => env.projects.find(project => project.projectPath === projectPath),
        }),
    },
}));

vi.mock('../../../../../services/solution/unloadedProjects', () => ({
    UnloadedProjects: { isUnloaded: (_solution: string, projectPath: string) => env.unloaded.includes(projectPath) },
}));

import { startWithHotReload, startWithoutDebuggingUnderWatch } from '../../../../../services/debug/hotReload/startWithHotReload';

/** dotnet's arguments in the terminal's shell (the stand-in above) */
const dotnetArgs = (options: any): string[] => options.shellArgs.slice(4);
/** The folder of a run, where the terminal's script writes how dotnet watch ended (#152) */
const runFolderOf = (terminal: any): string => terminal.options.shellArgs[2];

describe('startWithHotReload', () => {
    const web = path.resolve('src', 'Shop.Web', 'Shop.Web.csproj');
    const worker = path.resolve('src', 'Shop.Worker', 'Shop.Worker.csproj');
    const library = path.resolve('src', 'Shop.Core', 'Shop.Core.csproj');

    beforeEach(() => {
        env.terminals = [];
        env.created = [];
        env.closeListeners.clear();
        env.warnings = [];
        env.warningItems = [];
        env.warningAnswer = undefined;
        env.infos = [];
        env.errors = [];
        env.quickPickItems = undefined;
        env.quickPickAnswer = undefined;
        env.framework = 'net10.0';
        env.profile = { name: 'https', applicationUrl: 'https://localhost:7237' };
        env.startupProject = null;
        env.projects = [];
        env.unloaded = [];
        env.platform = 'Any CPU';
        devCertChecks.length = 0;
    });
    // Closing a terminal removes its run's folder
    afterEach(() => { [...env.terminals].forEach(terminal => terminal.dispose()); });

    it('runs dotnet watch in a "<project> (watch)" terminal in the project folder, with the launch profile', async () => {
        await startWithHotReload(web);

        expect(env.created).toHaveLength(1);
        const { options, shown } = env.created[0];
        expect(options.name).toBe('Shop.Web (watch)');
        expect(options.cwd).toBe(path.dirname(web));
        expect((options.iconPath as { id: string }).id).toBe('flame');
        // dotnet watch runs in the system's shell, which keeps its output when it fails (#66)
        const args = [
            'watch', 'run', '--project', web, '--launch-profile', 'https', '--non-interactive',
            '--configuration', 'Debug', '--framework', 'net10.0',
        ];
        expect(options.shellPath).toBe(`shell of ${process.platform}`);
        expect(options.shellArgs).toEqual(['dotnet', 'dotnet watch exited with code {0}. Press any key to close the terminal.', expect.stringContaining('shinobi-watch-'), '--', ...args]);
        // The run's folder is made for it
        expect(fs.statSync(runFolderOf(env.created[0])).isDirectory()).toBe(true);
        env.created[0].dispose();
        expect(shown).toBe(true);
        // The HTTPS certificate is checked like for the other ways of starting
        expect(devCertChecks).toEqual([[env.profile]]);
    });

    it('runs without a launch profile when the project has none, and passes a platform other than Any CPU', async () => {
        env.profile = undefined;
        env.platform = 'x64';

        await startWithHotReload(web);

        const args = dotnetArgs(env.created[0].options);
        expect(args).toContain('--no-launch-profile');
        expect(args[args.length - 1]).toBe('-property:Platform=x64');
    });

    it('an Executable launch profile is not given to dotnet watch, which runs the project itself', async () => {
        env.profile = { name: 'Tool', executable: { path: '/opt/tool' } };

        await startWithHotReload(web);

        const args = dotnetArgs(env.created[0].options);
        expect(args).not.toContain('Tool');
        expect(args).toContain('--no-launch-profile');
    });

    it('restarts: starting again closes the terminal of the previous run first', async () => {
        await startWithHotReload(web);
        const first = env.created[0];
        await startWithHotReload(web);

        expect(env.created).toHaveLength(2);
        expect(env.terminals).toEqual([env.created[1]]);
        expect(env.terminals).not.toContain(first);
    });

    it('leaves the terminals of other projects alone', async () => {
        await startWithHotReload(web);
        await startWithHotReload(worker);

        expect(env.terminals.map(terminal => terminal.name)).toEqual(['Shop.Web (watch)', 'Shop.Worker (watch)']);
    });

    it('tells that .NET Framework projects cannot be hot reloaded', async () => {
        env.framework = 'net48';

        await startWithHotReload(web);

        expect(env.created).toHaveLength(0);
        expect(env.warnings).toEqual([expect.stringContaining('targets .NET Framework (net48)')]);
        expect(devCertChecks).toHaveLength(0);
    });

    describe('Start Without Debugging with Hot Reload (#98)', () => {
        it('runs the project under dotnet watch, in its "(watch)" terminal', async () => {
            expect(await startWithoutDebuggingUnderWatch(web)).toBe(true);
            expect(env.created.map(terminal => terminal.options.name)).toEqual(['Shop.Web (watch)']);
            expect(dotnetArgs(env.created[0].options)).toEqual(expect.arrayContaining(['watch', 'run']));
        });

        it('leaves a .NET Framework project to the usual start, without a message', async () => {
            env.framework = 'net48';
            expect(await startWithoutDebuggingUnderWatch(web)).toBe(false);
            expect(env.created).toHaveLength(0);
            expect(env.warnings).toEqual([]);
        });

        it('a class library: Visual Studio\'s message, and nothing else starts', async () => {
            env.projects = [{ name: 'Shop.Core', projectPath: library, isExecutable: false, kind: 'dotnet', hasExecutableOutput: false }];
            expect(await startWithoutDebuggingUnderWatch(library)).toBe(true);
            expect(env.created).toHaveLength(0);
            expect(env.errors).toEqual(['A project with an Output Type of Class Library cannot be started directly.']);
        });
    });

    it('from the command palette runs the startup project', async () => {
        env.startupProject = worker;

        await startWithHotReload();

        expect(env.quickPickItems).toBeUndefined();
        expect(env.created[0].options.name).toBe('Shop.Worker (watch)');
    });

    it('a class library as startup project is not started: Visual Studio\'s message, as for F5 (#135)', async () => {
        env.projects = [{ name: 'Shop.Core', projectPath: library, isExecutable: false, kind: 'dotnet', hasExecutableOutput: false }];
        env.startupProject = library;

        await startWithHotReload();

        expect(env.created).toHaveLength(0);
        expect(env.errors).toEqual(['A project with an Output Type of Class Library cannot be started directly.']);
    });

    it('without a startup project asks for one of the loaded projects that can be started', async () => {
        env.projects = [
            { name: 'Shop.Worker', projectPath: worker, isExecutable: true },
            { name: 'Shop.Core', projectPath: library, isExecutable: false },
            { name: 'Shop.Web', projectPath: web, isExecutable: true },
        ];
        env.unloaded = [worker];
        env.quickPickAnswer = items => items[0];

        await startWithHotReload();

        expect(env.quickPickItems?.map(item => item.label)).toEqual(['Shop.Web']);
        expect(env.created[0].options.name).toBe('Shop.Web (watch)');
    });

    it('starts nothing when the pick is cancelled, and says so when nothing can be started', async () => {
        env.projects = [{ name: 'Shop.Web', projectPath: web, isExecutable: true }];
        await startWithHotReload();
        expect(env.created).toHaveLength(0);

        env.projects = [];
        await startWithHotReload();
        expect(env.infos).toEqual([expect.stringContaining('no project to start')]);
    });

    describe('how dotnet watch ended (#152)', () => {
        const ADDED_FILE_CRASH = [
            'dotnet watch ⌚ File added: /src/Shop.Web/wwwroot/late.txt',
            'dotnet watch ❌ An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158',
            '   at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(IEnumerable`1 changedFiles, CancellationToken cancellationToken)',
            '',
        ].join('\n');
        const ended = (terminal: any, code: number, stderr: string) => {
            fs.writeFileSync(path.join(runFolderOf(terminal), 'stderr.txt'), stderr);
            fs.writeFileSync(path.join(runFolderOf(terminal), 'exit'), String(code));
        };
        const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

        beforeEach(() => { vi.useFakeTimers(); });
        afterEach(() => { vi.useRealTimers(); });

        it('its crash on a file added under wwwroot: a notification names it, with Start Again', async () => {
            await startWithHotReload(web);
            ended(env.created[0], 1, ADDED_FILE_CRASH);
            vi.advanceTimersByTime(1000);
            await flush();

            expect(env.warnings).toEqual([
                'dotnet watch of Shop.Web ended: a new static file (in wwwroot, or a new .css next to a page or component) made it crash. This is a known bug of the .NET SDK (dotnet/sdk#55335); starting it again picks up the new file.',
            ]);
            expect(env.warningItems).toEqual([['Start Again']]);
            // Once
            vi.advanceTimersByTime(5000);
            await flush();
            expect(env.warnings).toHaveLength(1);
        });

        it('Start Again: the same run again (same command line) in a new terminal, the ended one closed', async () => {
            env.platform = 'x64';
            await startWithHotReload(web);
            const first = env.created[0];
            // A later change of the platform does not change the run started again
            env.platform = 'Any CPU';
            env.warningAnswer = 'Start Again';
            ended(first, 1, ADDED_FILE_CRASH);
            vi.advanceTimersByTime(1000);
            await flush();

            expect(env.created).toHaveLength(2);
            expect(env.terminals).toEqual([env.created[1]]);
            expect(env.created[1].options.name).toBe('Shop.Web (watch)');
            expect(dotnetArgs(env.created[1].options)).toEqual(dotnetArgs(first.options));
            expect(runFolderOf(env.created[1])).not.toBe(runFolderOf(first));
            // The ended run's folder went with its terminal
            expect(fs.existsSync(runFolderOf(first))).toBe(false);
        });

        it('other ends stay silent: the terminal says the exit code', async () => {
            await startWithHotReload(web);
            ended(env.created[0], 155, 'A compatible .NET SDK was not found.\nRequested SDK version: 99.0.100\n');
            vi.advanceTimersByTime(10000);
            await flush();

            expect(env.warnings).toEqual([]);
            expect(env.created).toHaveLength(1);
        });

        it('the copy of stderr may come a moment after the exit code: looked at again before deciding', async () => {
            await startWithHotReload(web);
            ended(env.created[0], 1, '');
            vi.advanceTimersByTime(1000);
            await flush();
            fs.writeFileSync(path.join(runFolderOf(env.created[0]), 'stderr.txt'), ADDED_FILE_CRASH);
            vi.advanceTimersByTime(1000);
            await flush();

            expect(env.warnings).toHaveLength(1);
        });

        it('a stop (Ctrl+C, the terminal closed) leaves no end: silent, the run\'s folder is removed', async () => {
            await startWithHotReload(web);
            const folder = runFolderOf(env.created[0]);
            env.created[0].dispose();
            vi.advanceTimersByTime(10000);
            await flush();

            expect(env.warnings).toEqual([]);
            expect(fs.existsSync(folder)).toBe(false);
        });

        it('a key that closes the terminal before the next look: the crash is still named', async () => {
            await startWithHotReload(web);
            ended(env.created[0], 1, ADDED_FILE_CRASH);
            env.created[0].dispose();
            await flush();

            expect(env.warnings).toHaveLength(1);
        });

        it('a run started again by hand (the old terminal closed) says nothing about the old one', async () => {
            await startWithHotReload(web);
            const first = env.created[0];
            await startWithHotReload(web);
            ended(env.created[1], 0, '');
            vi.advanceTimersByTime(5000);
            await flush();

            expect(fs.existsSync(runFolderOf(first))).toBe(false);
            expect(env.warnings).toEqual([]);
        });
    });
});
