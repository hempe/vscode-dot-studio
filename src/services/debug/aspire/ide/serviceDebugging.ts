import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { logger } from '../../../../core/logger';
import { t } from '../../../../core/i18n';
import { readLaunchSettings } from '../../../../parsers/launchSettingsRead';
import { BACKGROUND_MSBUILD_ARGS } from '../../../build/buildOptions';
import { BUILD_ENV } from '../../../build/buildEnvironment';
import { determineTargetFramework, resolveTargetPath } from '../../launch/targetFramework';
import { logMessage, RunSessionRequest, serviceStart } from './protocol';
import { IdeSessionEndpoint, RunSessionHandler } from './sessionEndpoint';
import { APPHOST_ENDPOINT_KEY, AppHostLaunch, SERVICE_RUN_KEY, SERVICE_SESSION_TYPES, serviceDebugConfiguration, serviceName } from './serviceLaunch';

/**
 * F5 on an Aspire AppHost debugs its services too, as Visual Studio does: the AppHost gets an IDE session endpoint (sessionEndpoint.ts),
 * and each project DCP asks for is built and started as a debug session of its own under the AppHost's (serviceDebugConfiguration's
 * debug type), its output forwarded to the dashboard. Stopping or restarting the AppHost stops its services with it; the dashboard's
 * Stop and Restart of a service end its session (and start a new one). Loaded the first time an AppHost is debugged.
 */

const log = logger('AspireServiceDebugging');

/** How long an endpoint waits for its AppHost's session to start (the pre-launch build comes first) before it closes */
const APPHOST_START_LIMIT_MS = 30 * 60 * 1000;

interface ServiceRun {
    readonly runId: string;
    readonly name: string;
    session?: vscode.DebugSession;
    /** The session is restarting (Restart on it): its adapter's end is not the run's end */
    restarting: boolean;
    exitCode?: number;
    /** Stopped by DCP (the dashboard's Stop, a restart) or with the AppHost: not the user's Stop */
    stopRequested: boolean;
    /** The debugger said the process ended (a disconnect after that is VS Code's, not the user's Stop) */
    exited: boolean;
    /** The user stopped it (Stop while it was focused): the AppHost stops once it has ended */
    userStopped: boolean;
}

/** One debugged AppHost: its endpoint, its session and the services it started */
class AppHostRun implements RunSessionHandler {
    readonly id = `apphost-${Math.random().toString(36).slice(2, 10)}`;
    session?: vscode.DebugSession;
    /** The AppHost's session is restarting: its endpoint stays, its services stop */
    restarting = false;
    readonly runs = new Map<string, ServiceRun>();
    endpoint!: IdeSessionEndpoint;
    private readonly startLimit: NodeJS.Timeout;

    constructor(
        private readonly folder: vscode.WorkspaceFolder | undefined,
        private readonly appHost: AppHostLaunch,
        private readonly onDispose: (run: AppHostRun) => void,
    ) {
        this.startLimit = setTimeout(() => {
            if (!this.session) {
                log.info(`The AppHost's session did not start; its endpoint closes (${this.id})`);
                void this.dispose();
            }
        }, APPHOST_START_LIMIT_MS);
    }

    async start(runId: string, request: RunSessionRequest): Promise<void> {
        const projectPath = path.resolve(request.launch.project_path);
        if (!fs.existsSync(projectPath)) {
            throw new Error(t('The project {0} was not found.', projectPath));
        }
        const settingsFile = path.join(path.dirname(projectPath), 'Properties', 'launchSettings.json');
        const settings = fs.existsSync(settingsFile) ? readLaunchSettings(fs.readFileSync(settingsFile, 'utf8')).settings : undefined;
        const start = serviceStart(request, settings, this.appHost.profile);
        const run: ServiceRun = { runId, name: serviceName(projectPath), restarting: false, stopRequested: false, exited: false, userStopped: false };
        this.runs.set(runId, run);
        try {
            const framework = await determineTargetFramework(projectPath);
            if (!start.suppressBuild) {
                await buildService(projectPath, start.buildConfiguration, framework);
            }
            const program = await resolveTargetPath(projectPath, start.buildConfiguration, framework);
            if (!fs.existsSync(program)) {
                throw new Error(t('{0} was not started, its output was not found: {1}', run.name, program));
            }
            if (run.stopRequested) {
                return;
            }
            const config = serviceDebugConfiguration({ start, program, runId, endpointId: this.id });
            log.info(`Starting ${run.name} (${runId}): ${JSON.stringify({ ...config, env: Object.keys(start.env) })}`);
            // Under the AppHost's session in the Call Stack. Not lifecycleManagedByParent: VS Code would then end the AppHost whenever a
            // service's session is terminated, also for the dashboard's Stop of one service (the user's Stop is handled by the tracker)
            const started = await vscode.debug.startDebugging(this.folder, config, { parentSession: this.session, compact: false });
            if (!started) {
                throw new Error(t('The debugger did not start {0}.', run.name));
            }
        } catch (error) {
            this.runs.delete(runId);
            if (!run.stopRequested) {
                // The AppHost's log (the Debug Console) says it too, through DCP; a failed build is easy to miss there
                void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
            }
            throw error;
        }
    }

    stop(runId: string): void {
        const run = this.runs.get(runId);
        if (!run) {
            return;
        }
        run.stopRequested = true;
        if (run.session) {
            void vscode.debug.stopDebugging(run.session);
        } else {
            // Not started yet: its start stops at the next step, and DCP learns of the end now
            this.runs.delete(runId);
            this.endpoint.ended(runId);
        }
    }

    /** A service's session ended for good (not a restart): DCP learns it with its exit code */
    serviceEnded(run: ServiceRun): void {
        if (this.runs.get(run.runId) === run) {
            this.runs.delete(run.runId);
        }
        this.endpoint.ended(run.runId, run.exitCode);
    }

    /** Stops the services' sessions (the AppHost ended or restarts) and tells DCP they ended */
    stopServices(): void {
        for (const run of [...this.runs.values()]) {
            run.stopRequested = true;
            if (run.session) {
                void vscode.debug.stopDebugging(run.session);
            }
            this.runs.delete(run.runId);
            this.endpoint.ended(run.runId);
        }
    }

    async dispose(): Promise<void> {
        clearTimeout(this.startLimit);
        this.stopServices();
        this.onDispose(this);
        await this.endpoint.dispose();
    }
}

/** Builds are one at a time: services share projects (ServiceDefaults), whose parallel builds would collide on their output */
let buildQueue: Promise<unknown> = Promise.resolve();

function buildService(projectPath: string, configuration: string, framework: string | null): Promise<void> {
    const build = buildQueue.then(() => new Promise<void>((resolve, reject) => {
        const args = ['build', projectPath, '-c', configuration, '-nologo', '-v:q', '-clp:NoSummary', ...(framework ? ['-f', framework] : []), ...BACKGROUND_MSBUILD_ARGS];
        log.info(`dotnet ${args.join(' ')}`);
        execFile('dotnet', args, { cwd: path.dirname(projectPath), env: { ...process.env, ...BUILD_ENV }, timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
            if (error) {
                const output = `${stdout}${stderr}`.trim().split(/\r?\n/).filter(line => /error|warning MSB/i.test(line)).slice(0, 20).join('\n');
                reject(new Error(t('{0} was not started, its build failed:\n{1}', serviceName(projectPath), output || error.message)));
            } else {
                resolve();
            }
        });
    }));
    buildQueue = build.catch(() => undefined);
    return build;
}

const appHosts = new Map<string, AppHostRun>();

const appHostOf = (session: vscode.DebugSession) => {
    const id = session.configuration[APPHOST_ENDPOINT_KEY];
    return typeof id === 'string' ? appHosts.get(id) : undefined;
};

/** A service session's AppHost and run */
const serviceOf = (session: vscode.DebugSession) => {
    const runId = session.configuration[SERVICE_RUN_KEY];
    const appHost = appHostOf(session);
    const run = typeof runId === 'string' ? appHost?.runs.get(runId) : undefined;
    return appHost && run ? { appHost, run } : undefined;
};

interface DapMessage {
    type?: string;
    event?: string;
    command?: string;
    arguments?: { restart?: boolean };
    body?: { category?: string; output?: string; systemProcessId?: number; exitCode?: number };
}

/** Forwards a service session's process ID, output and end to DCP; sees Restart on the AppHost's session */
class Tracker implements vscode.DebugAdapterTracker {
    /** The process the debugger started for a service (its `process` event) */
    private pid: number | undefined;

    constructor(private readonly session: vscode.DebugSession) { }

    onWillReceiveMessage(message: DapMessage): void {
        if (message.type === 'request' && ['disconnect', 'terminate', 'restart'].includes(message.command ?? '')) {
            log.debug(`${this.session.name} (${this.session.id}) gets ${message.command} ${JSON.stringify(message.arguments ?? {})}`);
        }
        if (message.type !== 'request' || (message.command !== 'disconnect' && message.command !== 'terminate')) {
            return;
        }
        const service = serviceOf(this.session);
        if (message.arguments?.restart) {
            if (service) {
                service.run.restarting = true;
            }
            const appHost = this.session.configuration[SERVICE_RUN_KEY] ? undefined : appHostOf(this.session);
            if (appHost) {
                appHost.restarting = true;
            }
        } else if (service && !service.run.stopRequested && !service.run.exited) {
            // The user's Stop on a service (Shift+F5 while it is focused): as Visual Studio's Stop Debugging, the AppHost and all its services
            // stop, once this one has ended (a stop of the AppHost at once made VS Code disconnect this session while netcoredbg was still
            // ending it, and the process was left running)
            log.info(`Stop on ${service.run.name}: the AppHost and its services stop after it`);
            service.run.userStopped = true;
        }
    }

    onDidSendMessage(message: DapMessage): void {
        if (message.type !== 'event') {
            return;
        }
        if (message.event === 'process' || message.event === 'exited' || message.event === 'terminated') {
            log.debug(`${this.session.name} (${this.session.id}) says ${message.event} ${JSON.stringify(message.body ?? {})}`);
        }
        const service = serviceOf(this.session);
        if (!service) {
            return;
        }
        const { appHost, run } = service;
        if (message.event === 'process' && typeof message.body?.systemProcessId === 'number') {
            this.pid = message.body.systemProcessId;
            run.restarting = false;
            appHost.endpoint.notify({ notification_type: 'processRestarted', session_id: run.runId, pid: message.body.systemProcessId });
        } else if (message.event === 'output' && typeof message.body?.output === 'string' && (message.body.category === 'stdout' || message.body.category === 'stderr')) {
            appHost.endpoint.notify({ notification_type: 'serviceLogs', session_id: run.runId, is_std_err: message.body.category === 'stderr', log_message: logMessage(message.body.output) });
        } else if (message.event === 'exited' || message.event === 'terminated') {
            run.exited = true;
            if (typeof message.body?.exitCode === 'number') {
                run.exitCode = message.body.exitCode;
            }
        }
    }

    onError(error: Error): void {
        log.debug(`${this.session.name} (${this.session.id}): adapter error ${error.message}`);
    }

    onExit(code: number | undefined): void {
        log.debug(`${this.session.name} (${this.session.id}): adapter exited with ${code}`);
        if (this.session.configuration[SERVICE_RUN_KEY]) {
            endLeftover(this.session.name, this.pid);
        } else {
            const appHost = appHostOf(this.session);
            if (appHost?.restarting) {
                // Restart of the AppHost: its services end with it (the new AppHost asks for them again, with the same endpoint)
                appHost.stopServices();
            }
        }
        const service = serviceOf(this.session);
        if (!service) {
            return;
        }
        const { appHost, run } = service;
        if (run.restarting && !run.stopRequested) {
            // Restarted: the new adapter reports the new process
            run.restarting = false;
            run.exited = false;
            return;
        }
        run.exitCode ??= code;
        appHost.serviceEnded(run);
        if (run.userStopped && appHost.session) {
            void vscode.debug.stopDebugging(appHost.session);
        }
    }
}

/** Whether a process is still there */
function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
}

/**
 * A service's debug session ended and its process is still there (the debugger detached instead of ending it): it is ended, as the
 * debugger would have (SIGTERM, then SIGKILL after 5 s; Windows ends it at once)
 */
export function endLeftover(name: string, pid: number | undefined, kill: (pid: number, signal?: NodeJS.Signals) => void = process.kill.bind(process), running: (pid: number) => boolean = isRunning): void {
    if (pid === undefined || !running(pid)) {
        return;
    }
    log.info(`${name} (${pid}) still runs after its debug session ended: it is ended`);
    try {
        kill(pid, 'SIGTERM');
    } catch {
        return;
    }
    setTimeout(() => {
        if (running(pid)) {
            try {
                kill(pid, 'SIGKILL');
            } catch {
                // gone
            }
        }
    }, 5000).unref?.();
}

let registered = false;

/** The tracker and the session events, once (the chunk's first load) */
function register(): void {
    if (registered) {
        return;
    }
    registered = true;
    // Not disposed: the chunk lives as long as the extension host
    for (const type of SERVICE_SESSION_TYPES) {
        vscode.debug.registerDebugAdapterTrackerFactory(type, {
            createDebugAdapterTracker: session => {
                const appHost = session.configuration[SERVICE_RUN_KEY] ? undefined : appHostOf(session);
                if (appHost) {
                    // A new adapter for the AppHost's session (its start, or a restart's): not restarting any more
                    appHost.restarting = false;
                }
                return new Tracker(session);
            },
        });
    }
    const describe = (session: vscode.DebugSession) =>
        `${session.id} "${session.name}" ${session.type} run=${session.configuration[SERVICE_RUN_KEY]} endpoint=${session.configuration[APPHOST_ENDPOINT_KEY]} parent=${session.parentSession?.id}`;
    vscode.debug.onDidStartDebugSession(session => {
        const runId = session.configuration[SERVICE_RUN_KEY];
        const appHost = appHostOf(session);
        if (!appHost) {
            return;
        }
        log.info(`Session started: ${describe(session)}`);
        if (typeof runId === 'string') {
            const run = appHost.runs.get(runId);
            if (run) {
                run.session = session;
            }
        } else {
            appHost.session = session;
            appHost.restarting = false;
        }
    });
    vscode.debug.onDidTerminateDebugSession(session => {
        const appHost = appHostOf(session);
        if (appHost) {
            log.info(`Session ended: ${describe(session)}; the AppHost's is ${appHost.session?.id}`);
        }
        if (!appHost || session.configuration[SERVICE_RUN_KEY] || appHost.session?.id !== session.id) {
            return;
        }
        if (appHost.restarting) {
            // The same configuration starts again with this endpoint: only the services end (the new AppHost asks for them again)
            log.info(`The AppHost restarts; its services stop (${appHost.id})`);
            appHost.stopServices();
            return;
        }
        log.info(`The AppHost ended; its services stop and its endpoint closes (${appHost.id})`);
        void appHost.dispose();
    });
}

/**
 * Gives an AppHost's launch an IDE session endpoint: starts one and adds what the AppHost needs to find it to the launch's
 * environment. The launch is returned unchanged when the endpoint does not start (the AppHost then runs its services itself).
 */
export async function prepareAppHost(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration, appHost: AppHostLaunch): Promise<vscode.DebugConfiguration> {
    register();
    const run = new AppHostRun(folder, appHost, disposed => appHosts.delete(disposed.id));
    try {
        run.endpoint = await IdeSessionEndpoint.start(run, { log: message => log.info(`${run.id}: ${message}`) });
    } catch (error) {
        log.error('The IDE session endpoint did not start; the services run without the debugger:', error);
        return config;
    }
    appHosts.set(run.id, run);
    log.info(`${run.id}: endpoint on port ${run.endpoint.port} for ${appHost.projectPath ?? config.program}`);
    return {
        ...config,
        env: { ...config.env, ...run.endpoint.environment() },
        [APPHOST_ENDPOINT_KEY]: run.id,
    };
}
