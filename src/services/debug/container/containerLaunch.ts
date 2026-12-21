/**
 * F5 and Ctrl+F5 on Visual Studio's Docker launch profile (loaded on first use, see features/loaders.ts). The "Startup" configuration of
 * such a profile has the type CONTAINER_DEBUG_TYPE and names the project, its build output on the host and the profile. When the
 * session starts (after StartupPreBuild built the project on the host):
 * - the configuration's paths become the container's (the project folder is /app, the solution folder /src);
 * - the engine (Docker, else Podman) builds the Dockerfile's fast mode stage and starts an idle container (containerStart.ts);
 * - F5: the debugger is netcoredbg in the container (downloaded once, mounted), spoken to through `<engine> exec -i`: it works with either
 *   C# extension (Microsoft's vsdbg only answers its own extension, the Open VSX one's pipeTransport runs the debugger on the host);
 *   Ctrl+F5: the app through `<engine> exec` without a debugger;
 * - the browser opens at the profile's launchUrl once the app listens; Stop removes the container.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { SolutionService } from '../../solution/solutionService';
import { download } from '../../grpc/download';
import { RunAdapter } from '../run/runWithoutDebugger';
import { chooseEngine, ContainerEngine, EngineSetting, engineArchitecture, NETCOREDBG_VERSION, netcoredbgAsset, netcoredbgUrl, probeEngine } from './containerEngine';
import { appExecArgs, commandLine, containerName, containerPath, debuggerExecArgs, expandLaunchUrl, hostPort, profileArguments } from './containerCommands';
import { ContainerStartError, readProjectContainerProfile, StartedContainer, startContainer } from './containerStart';

const log = logger('ContainerLaunch');
const execFileAsync = promisify(execFile);

/** The extension's global storage, where netcoredbg and the exported certificate go (set by the loader) */
export let storageDir: string | undefined;
export function setStorageDir(dir: string): void {
    storageDir = dir;
}

let output: vscode.OutputChannel | undefined;
/** Visual Studio's "Container Tools" output pane */
function containerOutput(): vscode.OutputChannel {
    return output ??= vscode.window.createOutputChannel('Container Tools');
}

/** The containers of running sessions, removed when the session ends */
const containers = new Map<string, StartedContainer>();

interface ContainerConfiguration extends vscode.DebugConfiguration {
    projectPath?: string;
    launchSettingsProfile?: string;
    /** Set when resolved: the host's paths */
    hostProgram?: string;
    solutionDir?: string;
}

const projectName = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));

function solutionDirFor(projectPath: string): string {
    const solution = SolutionService.getActiveSolution()?.solutionPath;
    const dir = solution ? path.dirname(solution) : path.dirname(path.dirname(projectPath));
    // a project outside the solution's folder gets its own parent
    const relative = path.relative(dir, projectPath);
    return relative.startsWith('..') || path.isAbsolute(relative) ? path.dirname(path.dirname(projectPath)) : dir;
}

/** The configuration with the container's paths: the program (the host's build output) under /app or /src, cwd /app */
export function resolveContainerConfiguration(config: ContainerConfiguration): ContainerConfiguration | undefined {
    if (config.hostProgram) {
        return config; // a restart
    }
    const projectPath = config.projectPath;
    const program = config.program as string | undefined;
    if (!projectPath || !program || !config.launchSettingsProfile) {
        void vscode.window.showErrorMessage(t('The launch configuration "{0}" names no project, program or launch profile. Set the startup project again.', config.name));
        return undefined;
    }
    const project = projectName(projectPath);
    const profile = readProjectContainerProfile(projectPath, config.launchSettingsProfile);
    if (!profile) {
        void vscode.window.showErrorMessage(t('The launch profile "{0}" of {1} is not a Docker profile in its launchSettings.json (any more). Choose the launch profile again.', config.launchSettingsProfile, project));
        return undefined;
    }
    const solutionDir = solutionDirFor(projectPath);
    const inContainer = containerPath(program, path.dirname(projectPath), solutionDir);
    if (!inContainer) {
        void vscode.window.showErrorMessage(t('{0} builds to {1}, outside its project and solution folders, the only folders the container sees.', project, program));
        return undefined;
    }
    return {
        ...config,
        program: inContainer,
        args: profileArguments(profile),
        cwd: profile.workingDirectory ?? '/app',
        stopAtEntry: config.stopAtEntry ?? false,
        hostProgram: program,
        solutionDir,
    };
}

/** Product names, not translated */
const ENGINE_NAMES: Record<ContainerEngine, string> = { docker: 'Docker', podman: 'Podman' };

/** Docker or Podman, as `shinobi.debug.containerEngine` says; undefined (with a message) when none answers */
async function engineToUse(project: string): Promise<ContainerEngine | undefined> {
    const setting = vscode.workspace.getConfiguration('shinobi.debug').get<EngineSetting>('containerEngine', 'auto');
    const choice = await chooseEngine(setting, engine => probeEngine(engine, execFileAsync));
    if (!choice.problem) {
        return choice.engine;
    }
    const name = ENGINE_NAMES[choice.engine ?? 'docker'];
    if (choice.problem === 'notRunning') {
        void vscode.window.showErrorMessage(t('{0} is installed but does not answer. Start it (Docker Desktop or the Docker service, or `podman machine start`) and start {1} again.', name, project));
    } else if (choice.engine) {
        void vscode.window.showErrorMessage(t('{0} was not found, which the setting shinobi.debug.containerEngine asks for. Install it or set the setting to auto.', name));
    } else {
        void vscode.window.showErrorMessage(t('Neither Docker nor Podman was found. Install one of them to start {0} in a container.', project));
    }
    return undefined;
}

/** netcoredbg for Linux of the engine's architecture, downloaded once into the global storage; its folder */
async function ensureDebugger(engine: ContainerEngine): Promise<string> {
    const architecture = await engineArchitecture(engine, execFileAsync).catch(() => 'x86_64');
    const asset = netcoredbgAsset(architecture);
    if (!asset) {
        throw new Error(t('There is no debugger for containers on {0}: netcoredbg is built for x64 and Arm64 Linux only.', architecture));
    }
    const root = path.join(storageDir ?? path.join(os.tmpdir(), 'shinobi-dotnet'), 'netcoredbg', NETCOREDBG_VERSION, asset.replace(/\.tar\.gz$/, ''));
    const dir = path.join(root, 'netcoredbg');
    if (fs.existsSync(path.join(root, 'install.complete'))) {
        return dir;
    }
    containerOutput().appendLine(t('Downloading the debugger for the container: {0}', netcoredbgUrl(asset)));
    const archive = await download(netcoredbgUrl(asset), { timeoutMs: 300000, maxBytes: 100 * 1024 * 1024 });
    await fs.promises.mkdir(root, { recursive: true });
    const file = path.join(root, asset);
    await fs.promises.writeFile(file, archive);
    await execFileAsync('tar', ['-xzf', file, '-C', root], { timeout: 120000, windowsHide: true });
    await fs.promises.rm(file, { force: true });
    await fs.promises.writeFile(path.join(root, 'install.complete'), NETCOREDBG_VERSION);
    return dir;
}

/** The host's HTTPS development certificate, exported with a new password for Kestrel in the container; undefined when that fails */
async function exportCertificate(project: string): Promise<{ dir: string; file: string; password: string } | undefined> {
    const dir = path.join(storageDir ?? path.join(os.tmpdir(), 'shinobi-dotnet'), 'https');
    const file = `${project}.pfx`;
    const password = crypto.randomBytes(16).toString('hex');
    try {
        await fs.promises.mkdir(dir, { recursive: true });
        await execFileAsync('dotnet', ['dev-certs', 'https', '-ep', path.join(dir, file), '-p', password], { timeout: 60000, windowsHide: true });
        // read by the container's user (`app` in .NET 8 and later images)
        await fs.promises.chmod(path.join(dir, file), 0o644).catch(() => undefined);
        return { dir, file, password };
    } catch (error) {
        log.warn('Exporting the development certificate failed:', error);
        void vscode.window.showWarningMessage(t('The HTTPS development certificate could not be exported for the container, {0} starts with HTTP only.', project));
        return undefined;
    }
}

/** The host's user secrets folder, mounted so an app in Development reads them as on the host */
function userSecretsDir(): string | undefined {
    const dir = process.platform === 'win32'
        ? path.join(process.env.APPDATA ?? '', 'Microsoft', 'UserSecrets')
        : path.join(os.homedir(), '.microsoft', 'usersecrets');
    return fs.existsSync(dir) ? dir : undefined;
}

/** Runs the engine, its output in the Container Tools pane; rejects with the end of its error output */
function runEngine(engine: ContainerEngine): (args: string[]) => Promise<void> {
    return args => new Promise((resolve, reject) => {
        const channel = containerOutput();
        channel.appendLine(`> ${commandLine(engine, args)}`);
        const child = spawn(engine, args, { windowsHide: true });
        let errors = '';
        child.stdout.on('data', data => channel.append(String(data)));
        child.stderr.on('data', data => {
            errors = (errors + String(data)).slice(-2000);
            channel.append(String(data));
        });
        child.on('error', reject);
        child.on('close', code => code === 0 ? resolve() : reject(new Error(errors.trim() || `exit code ${code}`)));
    });
}

function startMessage(error: ContainerStartError, project: string): string {
    switch (error.reason) {
        case 'noProfile': return t('The launch profile "{0}" of {1} is not a Docker profile in its launchSettings.json (any more). Choose the launch profile again.', error.detail, project);
        case 'noDockerfile': return t('{0} has no Dockerfile ({1}), which its Docker launch profile builds.', project, error.detail);
        case 'build': return t('Building the container image of {0} failed. See the Container Tools output.', project);
        case 'run': return t('Starting the container of {0} failed. See the Container Tools output.', project);
    }
}

/**
 * Builds and starts the container, then the debugger in it (F5) or the app without one (Ctrl+F5). Throws (VS Code shows the message and
 * ends the session) when anything fails; a container already started is removed then.
 */
export async function createContainerAdapter(session: vscode.DebugSession): Promise<vscode.DebugAdapterDescriptor> {
    const config = session.configuration as ContainerConfiguration;
    const projectPath = config.projectPath!;
    const project = projectName(projectPath);
    const engine = await engineToUse(project);
    if (!engine) {
        throw new Error(t('{0} was not started.', project));
    }
    const debug = !config.noDebug;
    const profile = readProjectContainerProfile(projectPath, config.launchSettingsProfile ?? '');
    const started = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Starting {0} in a container', project) }, async () => {
        const debuggerDir = debug ? await ensureDebugger(engine).catch(error => {
            throw new Error(t('The debugger for the container (netcoredbg) could not be downloaded: {0}', error instanceof Error ? error.message : String(error)));
        }) : undefined;
        const certificate = profile?.useSSL ? await exportCertificate(project) : undefined;
        try {
            return await startContainer({
                engine, projectPath, solutionDir: config.solutionDir ?? solutionDirFor(projectPath), profileName: config.launchSettingsProfile ?? '',
                debuggerDir, certificate, userSecretsDir: userSecretsDir(),
            }, runEngine(engine));
        } catch (error) {
            // a container that was created but did not start
            await runEngine(engine)(['rm', '-f', containerName(project)]).catch(() => undefined);
            containerOutput().show(true);
            throw new Error(error instanceof ContainerStartError ? startMessage(error, project) : String(error));
        }
    });
    containers.set(session.id, started);
    log.info(`${project} runs in the container ${started.name} (${engine})${debug ? ', debugged by netcoredbg' : ''}`);
    if (debug) {
        return new vscode.DebugAdapterExecutable(engine, debuggerExecArgs(started.name));
    }
    return new vscode.DebugAdapterInlineImplementation(new RunAdapter({
        command: engine,
        args: appExecArgs(started.name, config.cwd ?? '/app', config.program, Array.isArray(config.args) ? config.args : []),
        cwd: undefined,
        env: {},
    }));
}

/** The host's address of the app: the profile's httpPort/sslPort, else the port the engine published */
async function serviceUrl(started: StartedContainer): Promise<string | undefined> {
    const { profile, ports } = started;
    const scheme = started.https ? 'https' : 'http';
    let port = started.https ? profile.sslPort : profile.httpPort;
    if (!port) {
        const { stdout } = await execFileAsync(started.engine, ['port', started.name, `${started.https ? ports.https : ports.http}/tcp`], { timeout: 30000, windowsHide: true }).catch(() => ({ stdout: '' }));
        port = hostPort(stdout);
    }
    return port ? expandLaunchUrl(profile.launchUrl, { scheme, port }) : undefined;
}

/** Opens the browser once the app says it listens, like launchBrowser (the address it logs is the container's, not the host's) */
export function containerTracker(session: vscode.DebugSession): vscode.DebugAdapterTracker {
    let opened = false;
    return {
        onDidSendMessage: (message: { type?: string; event?: string; body?: { output?: string } }) => {
            const started = containers.get(session.id);
            if (opened || !started?.profile.launchBrowser || message.type !== 'event' || message.event !== 'output' || !/Now listening on:/.test(message.body?.output ?? '')) {
                return;
            }
            opened = true;
            void serviceUrl(started).then(url => {
                if (url) {
                    log.info(`Opening ${url}`);
                    void vscode.env.openExternal(vscode.Uri.parse(url));
                } else {
                    containerOutput().appendLine(t('No port of {0} is published to the host: set publishAllPorts or httpPort in its launch profile to open the browser.', started.name));
                }
            });
        },
    };
}

/** Stop: the container goes (Visual Studio keeps it for the next start; a new one takes changed settings and leaves nothing behind) */
export async function sessionEnded(session: vscode.DebugSession): Promise<void> {
    const started = containers.get(session.id);
    if (!started) {
        return;
    }
    containers.delete(session.id);
    await runEngine(started.engine)(['rm', '-f', started.name]).catch(error => log.warn(`Removing the container ${started.name} failed:`, error));
}
