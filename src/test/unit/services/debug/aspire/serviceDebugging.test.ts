import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FakeDcpSocket, send, until } from './fakeDcp';

/**
 * F5 on an Aspire AppHost, the VS Code side (services/debug/aspire/ide/serviceDebugging.ts): a fake VS Code debug API (sessions,
 * trackers) and a fake AppHost (fakeDcp.ts) against the real endpoint. The build and MSBuild's output path are stubbed.
 */

interface FakeSession {
    id: string;
    name: string;
    type: string;
    configuration: Record<string, unknown>;
    parentSession?: FakeSession;
}

type Listener = (session: FakeSession) => void;
interface TrackerLike {
    onWillReceiveMessage?(message: unknown): void;
    onDidSendMessage?(message: unknown): void;
    onExit?(code: number | undefined, signal: string | undefined): void;
}

const env = {
    started: [] as Array<{ config: Record<string, unknown>; options: Record<string, unknown> }>,
    stopped: [] as FakeSession[],
    errors: [] as string[],
    builds: [] as string[][],
    buildFails: undefined as string | undefined,
    startListeners: [] as Listener[],
    endListeners: [] as Listener[],
    trackerFactories: new Map<string, { createDebugAdapterTracker(session: FakeSession): TrackerLike | undefined }>(),
    startResult: true,
    output: '' as string,
    /** Processes the fake system has (process.kill(pid, 0) finds them) and the signals sent */
    alive: new Set<number>(),
    kills: [] as Array<[number, string | number | undefined]>,
};

let sessionCount = 0;
const session = (configuration: Record<string, unknown>, parentSession?: FakeSession): FakeSession =>
    ({ id: `s${++sessionCount}`, name: String(configuration.name), type: String(configuration.type), configuration, parentSession });

/** A session the fake VS Code started, with its tracker (what the debug adapter says goes through it) */
const live = new Map<FakeSession, TrackerLike | undefined>();
const startSession = (s: FakeSession) => {
    live.set(s, env.trackerFactories.get(s.type)?.createDebugAdapterTracker(s));
    env.startListeners.forEach(listener => listener(s));
};
const endSession = (s: FakeSession, code?: number) => {
    live.get(s)?.onExit?.(code, undefined);
    env.endListeners.forEach(listener => listener(s));
};
const adapterSays = (s: FakeSession, message: unknown) => live.get(s)?.onDidSendMessage?.(message);
const clientSends = (s: FakeSession, message: unknown) => live.get(s)?.onWillReceiveMessage?.(message);

vi.mock('vscode', () => ({
    debug: {
        startDebugging: async (_folder: unknown, config: Record<string, unknown>, options: Record<string, unknown>) => {
            env.started.push({ config, options });
            if (!env.startResult) {
                return false;
            }
            startSession(session(config, options.parentSession as FakeSession | undefined));
            return true;
        },
        stopDebugging: async (s: FakeSession) => {
            env.stopped.push(s);
        },
        registerDebugAdapterTrackerFactory: (type: string, factory: { createDebugAdapterTracker(session: FakeSession): TrackerLike }) => {
            env.trackerFactories.set(type, factory);
            return { dispose: () => undefined };
        },
        onDidStartDebugSession: (listener: Listener) => { env.startListeners.push(listener); return { dispose: () => undefined }; },
        onDidTerminateDebugSession: (listener: Listener) => { env.endListeners.push(listener); return { dispose: () => undefined }; },
    },
    window: { showErrorMessage: async (text: string) => { env.errors.push(text); } },
}));

vi.mock('../../../../../services/debug/launch/targetFramework', () => ({
    determineTargetFramework: async () => 'net10.0',
    resolveTargetPath: async (projectPath: string) => env.output || path.join(path.dirname(projectPath), 'bin', 'Debug', 'net10.0', `${path.basename(projectPath, '.csproj')}.dll`),
}));

vi.mock('child_process', async importOriginal => ({
    ...await importOriginal<typeof import('child_process')>(),
    execFile: (_file: string, args: string[], _options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
        env.builds.push(args);
        setTimeout(() => env.buildFails
            ? callback(new Error('exit 1'), `Program.cs(3,1): error CS1002: ; expected [${args[1]}]\n`, '')
            : callback(null, '', ''), 0);
    },
}));

async function load() {
    vi.resetModules();
    return import('../../../../../services/debug/aspire/ide/serviceDebugging');
}

describe('Aspire service debugging (the VS Code side)', () => {
    let dir: string;
    let api: string;
    let appHostConfig: Record<string, unknown>;
    let appHostSession: FakeSession;
    let dcp: FakeDcpSocket;
    let address: { port: number; token: string };

    const project = (name: string, launchSettings?: object) => {
        const file = path.join(dir, name, `${name}.csproj`);
        fs.mkdirSync(path.join(dir, name, 'bin', 'Debug', 'net10.0'), { recursive: true });
        fs.writeFileSync(file, '<Project Sdk="Microsoft.NET.Sdk.Web" />');
        fs.writeFileSync(path.join(dir, name, 'bin', 'Debug', 'net10.0', `${name}.dll`), '');
        if (launchSettings) {
            fs.mkdirSync(path.join(dir, name, 'Properties'));
            fs.writeFileSync(path.join(dir, name, 'Properties', 'launchSettings.json'), JSON.stringify(launchSettings));
        }
        return file;
    };
    const runSession = (projectPath: string, extra: object = {}) => send(address, 'PUT', '/run_session?api-version=2025-10-01', {
        launch_configurations: [{ type: 'project', project_path: projectPath, mode: 'Debug' }],
        env: [{ name: 'ASPNETCORE_URLS', value: 'http://localhost:5123' }],
        ...extra,
    });
    const serviceSession = (name: string) => [...live.keys()].find(s => s.name === name)!;

    beforeEach(async () => {
        Object.assign(env, { started: [], stopped: [], errors: [], builds: [], buildFails: undefined, startListeners: [], endListeners: [], trackerFactories: new Map(), startResult: true, output: '', alive: new Set(), kills: [] });
        // No real process is ever signalled: the fake system's
        vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: string | number) => {
            env.kills.push([pid, signal]);
            if (!env.alive.has(pid)) {
                throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
            }
            if (signal !== 0) {
                env.alive.delete(pid);
            }
            return true;
        }) as typeof process.kill);
        live.clear();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aspire-service-debugging-'));
        api = project('Shop.Api', { profiles: { https: { commandName: 'Project', applicationUrl: 'https://localhost:7001', environmentVariables: { FROM_PROFILE: '1' } } } });
        const { prepareAppHost } = await load();
        appHostConfig = await prepareAppHost(undefined, { type: 'coreclr', name: 'Startup', request: 'launch', program: 'AppHost.dll', env: { OWN: 'x' } } as never,
            { projectPath: path.join(dir, 'Shop.AppHost', 'Shop.AppHost.csproj'), profile: 'https' });
        const environment = appHostConfig.env as Record<string, string>;
        address = { port: Number(environment.DEBUG_SESSION_PORT.split(':')[1]), token: environment.DEBUG_SESSION_TOKEN };
        appHostSession = session(appHostConfig);
        startSession(appHostSession);
        dcp = await FakeDcpSocket.connect(address);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        dcp.socket.destroy();
        endSession(appHostSession);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('gives the AppHost\'s launch the endpoint in its environment, keeping its own variables', () => {
        expect(appHostConfig.env).toMatchObject({ OWN: 'x', DEBUG_SESSION_PORT: `localhost:${address.port}`, DEBUG_SESSION_RUN_MODE: 'Debug' });
        expect(JSON.parse((appHostConfig.env as Record<string, string>).DEBUG_SESSION_INFO).supported_launch_configurations).toEqual(['project']);
    });

    it('builds the service and starts it as a session under the AppHost\'s', async () => {
        const reply = await runSession(api);
        expect(reply.status).toBe(201);
        expect(env.builds).toEqual([['build', api, '-c', 'Debug', '-nologo', '-v:q', '-clp:NoSummary', '-f', 'net10.0', '-nodeReuse:false']]);
        expect(env.started).toHaveLength(1);
        const { config, options } = env.started[0];
        expect(config).toMatchObject({
            name: 'Shop.Api', type: 'coreclr', request: 'launch', program: path.join(dir, 'Shop.Api', 'bin', 'Debug', 'net10.0', 'Shop.Api.dll'),
            cwd: path.dirname(api), launchSettingsProfile: null, console: 'internalConsole',
            // The profile named like the AppHost's (https): its variables under the run's; its applicationUrl not (the AppHost gives the URLs)
            env: { FROM_PROFILE: '1', ASPNETCORE_URLS: 'http://localhost:5123' },
        });
        expect(options).toMatchObject({ parentSession: appHostSession });
        // Not managed by the parent: VS Code would end the AppHost when the dashboard stops one service
        expect(options.lifecycleManagedByParent).toBeUndefined();
    });

    it('does not build what the AppHost built itself (suppress_build)', async () => {
        await runSession(api, { launch_configurations: [{ type: 'project', project_path: api, suppress_build: true }] });
        expect(env.builds).toEqual([]);
        expect(env.started).toHaveLength(1);
    });

    it('forwards the service\'s process ID, its stdout and stderr (not the debugger\'s own messages) and its end with the exit code', async () => {
        await runSession(api);
        const service = serviceSession('Shop.Api');
        adapterSays(service, { type: 'event', event: 'process', body: { name: 'Shop.Api', systemProcessId: 4321 } });
        adapterSays(service, { type: 'event', event: 'output', body: { category: 'stdout', output: 'Now listening on: http://localhost:5123\n' } });
        adapterSays(service, { type: 'event', event: 'output', body: { category: 'console', output: 'Loaded Shop.Api.dll\n' } });
        adapterSays(service, { type: 'event', event: 'output', body: { category: 'stderr', output: 'warn: something\n' } });
        adapterSays(service, { type: 'event', event: 'exited', body: { exitCode: 3 } });
        endSession(service, 0);
        await until(() => dcp.lines.length >= 4);
        const runId = String(service.configuration.shinobiAspireRun);
        expect(dcp.notifications()).toEqual([
            { notification_type: 'processRestarted', session_id: runId, pid: 4321 },
            { notification_type: 'serviceLogs', session_id: runId, is_std_err: false, log_message: 'Now listening on: http://localhost:5123' },
            { notification_type: 'serviceLogs', session_id: runId, is_std_err: true, log_message: 'warn: something' },
            { notification_type: 'sessionTerminated', session_id: runId, exit_code: 3 },
        ]);
    });

    it('a restarted service session reports its new process, not an end', async () => {
        await runSession(api);
        const service = serviceSession('Shop.Api');
        const runId = String(service.configuration.shinobiAspireRun);
        clientSends(service, { type: 'request', command: 'disconnect', arguments: { restart: true } });
        endSession(service);
        // The same session's new adapter
        live.set(service, env.trackerFactories.get('coreclr')!.createDebugAdapterTracker(service));
        adapterSays(service, { type: 'event', event: 'process', body: { systemProcessId: 99 } });
        await until(() => dcp.lines.length >= 1);
        expect(dcp.notifications()).toEqual([{ notification_type: 'processRestarted', session_id: runId, pid: 99 }]);
    });

    it('DELETE from the dashboard (Stop) stops the service\'s session; its end goes back to DCP', async () => {
        const reply = await runSession(api);
        const runId = String(reply.headers.location).split('/').pop();
        expect((await send(address, 'DELETE', `/run_session/${runId}?api-version=2025-10-01`)).status).toBe(200);
        const service = serviceSession('Shop.Api');
        expect(env.stopped).toEqual([service]);
        // VS Code's disconnect for that stop is not the user's Stop: the AppHost keeps running
        clientSends(service, { type: 'request', command: 'disconnect', arguments: { terminateDebuggee: true } });
        expect(env.stopped).toEqual([service]);
        endSession(service);
        await until(() => dcp.lines.length >= 1);
        expect(dcp.notifications()).toEqual([{ notification_type: 'sessionTerminated', session_id: runId }]);
    });

    it('the user\'s Stop on a service stops the AppHost with all its services once it has ended (Visual Studio\'s Stop Debugging)', async () => {
        await runSession(api);
        const service = serviceSession('Shop.Api');
        clientSends(service, { type: 'request', command: 'terminate', arguments: {} });
        // Not at once: VS Code would disconnect the service while its debugger still ends it
        expect(env.stopped).toEqual([]);
        adapterSays(service, { type: 'event', event: 'terminated' });
        endSession(service);
        expect(env.stopped).toEqual([appHostSession]);
    });

    it('a service\'s process still running after its session ended (the debugger detached) is ended; one that is gone is left alone', async () => {
        await runSession(api);
        const service = serviceSession('Shop.Api');
        env.alive.add(777);
        adapterSays(service, { type: 'event', event: 'process', body: { systemProcessId: 777 } });
        endSession(service);
        expect(env.kills).toEqual([[777, 0], [777, 'SIGTERM']]);
        const web = project('Shop.Web');
        await runSession(web);
        adapterSays(serviceSession('Shop.Web'), { type: 'event', event: 'process', body: { systemProcessId: 778 } });
        endSession(serviceSession('Shop.Web'));
        expect(env.kills.slice(2)).toEqual([[778, 0]]);
    });

    it('a service that ended by itself (VS Code disconnects after the adapter said so) does not stop the AppHost', async () => {
        await runSession(api);
        const service = serviceSession('Shop.Api');
        adapterSays(service, { type: 'event', event: 'exited', body: { exitCode: 0 } });
        adapterSays(service, { type: 'event', event: 'terminated' });
        clientSends(service, { type: 'request', command: 'disconnect', arguments: {} });
        endSession(service, 0);
        expect(env.stopped).toEqual([]);
        expect((await send(address, 'GET', '/info')).status).toBe(200);
    });

    it('a failed build: 500 to DCP with the errors, an error message, no session', async () => {
        env.buildFails = 'yes';
        const reply = await runSession(api);
        expect(reply.status).toBe(500);
        expect(JSON.parse(reply.body).error.message).toMatch(/^Shop\.Api was not started, its build failed:\n.*error CS1002/);
        expect(env.errors).toEqual([JSON.parse(reply.body).error.message]);
        expect(env.started).toEqual([]);
    });

    it('a project that is not there, or a debugger that does not start: 500 with the reason', async () => {
        const missing = await runSession(path.join(dir, 'Gone', 'Gone.csproj'));
        expect(missing.status).toBe(500);
        expect(JSON.parse(missing.body).error.message).toMatch(/Gone\.csproj was not found/);
        env.startResult = false;
        const notStarted = await runSession(api);
        expect(JSON.parse(notStarted.body).error.message).toBe('The debugger did not start Shop.Api.');
    });

    it('the AppHost\'s end stops every service, tells DCP and closes the endpoint', async () => {
        const web = project('Shop.Web');
        await runSession(api);
        await runSession(web);
        endSession(appHostSession);
        expect(env.stopped.map(s => s.name).sort()).toEqual(['Shop.Api', 'Shop.Web']);
        await until(() => dcp.lines.length >= 2);
        expect(dcp.notifications().map(n => n.notification_type)).toEqual(['sessionTerminated', 'sessionTerminated']);
        await until(() => dcp.frames.some(frame => frame.opcode === 0x8));
        await expect(send(address, 'GET', '/info')).rejects.toThrow();
    });

    it('the end of a service\'s session is not taken for the AppHost\'s', async () => {
        await runSession(api);
        endSession(serviceSession('Shop.Api'));
        expect((await send(address, 'GET', '/info')).status).toBe(200);
    });

    it('a restart of the AppHost stops its services but keeps the endpoint for the restarted AppHost', async () => {
        await runSession(api);
        clientSends(appHostSession, { type: 'request', command: 'disconnect', arguments: { restart: true } });
        endSession(appHostSession);
        expect(env.stopped.map(s => s.name)).toEqual(['Shop.Api']);
        expect((await send(address, 'GET', '/info')).status).toBe(200);
        startSession(appHostSession);
        expect((await runSession(api)).status).toBe(201);
        // A later Stop of the restarted AppHost ends it for good
        endSession(appHostSession);
        await expect(send(address, 'GET', '/info')).rejects.toThrow();
    });

    it('a restart of the AppHost that VS Code does not report as an end (only its adapter exits) still stops its services', async () => {
        await runSession(api);
        clientSends(appHostSession, { type: 'request', command: 'terminate', arguments: { restart: true } });
        live.get(appHostSession)?.onExit?.(0, undefined);
        expect(env.stopped.map(s => s.name)).toEqual(['Shop.Api']);
        // The new adapter: the endpoint serves the restarted AppHost, and its end is the end
        live.set(appHostSession, env.trackerFactories.get('coreclr')!.createDebugAdapterTracker(appHostSession));
        expect((await runSession(api)).status).toBe(201);
        endSession(appHostSession);
        await expect(send(address, 'GET', '/info')).rejects.toThrow();
    });
});
