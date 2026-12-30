import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import * as readline from 'readline';
import { logger } from '../../core/logger';

const log = logger('CredentialPlugins');

/** A NuGet credential plugin (the Azure Artifacts Credential Provider and others) and how to start it */
export interface CredentialPlugin {
    /** The plugin's file, as NuGet found it */
    readonly file: string;
    readonly command: string;
    readonly args: readonly string[];
}

export interface PluginDiscovery {
    readonly env?: NodeJS.ProcessEnv;
    readonly platform?: NodeJS.Platform;
    readonly home?: string;
}

const isFile = (file: string) => {
    try {
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
};
const isDirectory = (dir: string) => {
    try {
        return fs.statSync(dir).isDirectory();
    } catch {
        return false;
    }
};
const list = (dir: string) => {
    try {
        return fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en'));
    } catch {
        return [];
    }
};

/** A `nuget-plugin-*` file NuGet runs as it is: `.exe`/`.bat` on Windows, an executable file elsewhere */
function isToolPlugin(file: string, platform: NodeJS.Platform): boolean {
    if (!path.basename(file).startsWith('nuget-plugin-') || !isFile(file)) {
        return false;
    }
    if (platform === 'win32') {
        return /\.(exe|bat)$/i.test(file);
    }
    try {
        fs.accessSync(file, fs.constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

/** How NuGet starts the file: a `.dll` with the dotnet host (`DOTNET_HOST_PATH` or `dotnet`), a `.bat` through cmd, else itself */
function pluginCommand(file: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): CredentialPlugin {
    if (/\.dll$/i.test(file)) {
        return { file, command: env.DOTNET_HOST_PATH || 'dotnet', args: [file, '-Plugin'] };
    }
    if (platform === 'win32' && /\.bat$/i.test(file)) {
        return { file, command: env.ComSpec || 'cmd.exe', args: ['/d', '/c', file, '-Plugin'] };
    }
    return { file, command: file, args: ['-Plugin'] };
}

/**
 * The credential plugins the dotnet CLI's NuGet uses, in its order (NuGet.Protocol `PluginDiscoverer`): the files in
 * `NUGET_NETCORE_PLUGIN_PATHS`, else those in `NUGET_PLUGIN_PATHS` (a folder there: its `nuget-plugin-*` files); without
 * either, `~/.nuget/plugins/netcore/<name>/<name>.dll` and the `nuget-plugin-*` files on the PATH (NuGet 6.13+, dotnet tools)
 */
export function findCredentialPlugins({ env = process.env, platform = process.platform, home = os.homedir() }: PluginDiscovery = {}): CredentialPlugin[] {
    const separator = platform === 'win32' ? ';' : ':';
    // Only absolute paths, as NuGet allows: a relative PATH entry (`.`) would run a plugin from whatever folder is current
    const absolute = (entry: string) => (platform === 'win32' ? path.win32 : path.posix).isAbsolute(entry);
    const entries = (value: string | undefined) => (value ?? '').split(separator).map(entry => entry.trim()).filter(entry => entry && absolute(entry));
    const files: string[] = [];

    const netCore = entries(env.NUGET_NETCORE_PLUGIN_PATHS);
    const paths = netCore.length > 0 ? netCore : entries(env.NUGET_PLUGIN_PATHS);
    if (paths.length > 0) {
        for (const entry of paths) {
            if (isFile(entry)) {
                files.push(entry);
            } else if (netCore.length === 0 && isDirectory(entry)) {
                files.push(...list(entry).map(name => path.join(entry, name)).filter(file => isToolPlugin(file, platform)));
            }
        }
    } else {
        const root = path.join(home, '.nuget', 'plugins', 'netcore');
        for (const name of list(root)) {
            const file = path.join(root, name, `${name}.dll`);
            if (isFile(file)) {
                files.push(file);
            }
        }
        for (const dir of entries(env.PATH ?? env.Path)) {
            files.push(...list(dir).filter(name => name.startsWith('nuget-plugin-')).map(name => path.join(dir, name)).filter(file => isToolPlugin(file, platform)));
        }
    }
    return [...new Set(files)].map(file => pluginCommand(file, env, platform));
}

export interface CredentialRequest {
    /** The package source's URL */
    readonly uri: string;
    /** The credentials the plugin gave before were rejected */
    readonly isRetry: boolean;
    /** Never ask the user (no prompt, no device code, no dialog) */
    readonly nonInteractive: boolean;
    readonly canShowDialog: boolean;
}

export interface PluginCredentials {
    readonly username: string;
    readonly password: string;
}

export interface AskOptions {
    /** Time without a message from the plugin (a Progress message counts) before it is given up */
    readonly idleTimeoutMs?: number;
    /** The plugin's Log messages at Minimal level or above (the device code to sign in), for the user */
    readonly onMessage?: (message: string) => void;
    /** Stops the plugin (the user cancelled) */
    readonly cancel?: { readonly onCancel: (stop: () => void) => void };
    readonly spawnPlugin?: (plugin: CredentialPlugin) => ChildProcessWithoutNullStreams;
}

/** A NuGet plugin message (NuGet.Protocol `Message`): one JSON object per line, PascalCase */
interface Message {
    RequestId: string;
    Type: 'Request' | 'Response' | 'Progress' | 'Cancel' | 'Fault';
    Method: string;
    Payload?: Record<string, unknown>;
}

const PROTOCOL_VERSION = '2.0.0';
const MINIMUM_PROTOCOL_VERSION = '1.0.0';
/** NuGet's log levels; Log messages from Minimal up are what NuGet shows the user */
const SHOWN_LOG_LEVELS = new Set(['minimal', 'warning', 'error']);

const field = (payload: Record<string, unknown> | undefined, name: string): unknown => {
    if (!payload) {
        return undefined;
    }
    const key = Object.keys(payload).find(k => k.toLowerCase() === name.toLowerCase());
    return key === undefined ? undefined : payload[key];
};

class PluginFault extends Error { }

/**
 * Asks one credential plugin for the source's credentials over NuGet's plugin protocol (JSON over stdin/stdout): Handshake,
 * MonitorNuGetProcessExit, Initialize, GetOperationClaims (it must claim Authentication), SetLogLevel,
 * GetAuthenticationCredentials, Close. Undefined when it has none for the source (NotFound, Error, no Authentication claim,
 * no answer in time). The credentials are not logged.
 */
export async function askPlugin(plugin: CredentialPlugin, request: CredentialRequest, options: AskOptions = {}): Promise<PluginCredentials | undefined> {
    const idleTimeoutMs = options.idleTimeoutMs ?? 30000;
    let child: ChildProcessWithoutNullStreams;
    try {
        child = options.spawnPlugin
            ? options.spawnPlugin(plugin)
            : spawn(plugin.command, [...plugin.args], { stdio: 'pipe', windowsHide: true, env: process.env, shell: false }) as ChildProcessWithoutNullStreams;
    } catch (error) {
        log.warn(`The credential plugin ${plugin.file} could not be started:`, error);
        return undefined;
    }

    let nextId = 0;
    const pending = new Map<string, { resolve: (payload: Record<string, unknown> | undefined) => void; reject: (error: Error) => void }>();
    let failure: Error | undefined;
    let idle: NodeJS.Timeout | undefined;

    const fail = (error: Error) => {
        if (!failure) {
            failure = error;
        }
        for (const waiting of pending.values()) {
            waiting.reject(error);
        }
        pending.clear();
    };
    const resetIdle = () => {
        if (idle) {
            clearTimeout(idle);
        }
        idle = setTimeout(() => fail(new Error(`no answer within ${Math.round(idleTimeoutMs / 1000)} s`)), idleTimeoutMs);
    };
    const write = (message: Message) => {
        if (!child.stdin.destroyed && child.stdin.writable) {
            child.stdin.write(`${JSON.stringify(message)}\n`);
        }
    };
    const send = (method: string, payload: Record<string, unknown>): Promise<Record<string, unknown> | undefined> => {
        if (failure) {
            return Promise.reject(failure);
        }
        const requestId = `shinobi-${++nextId}`;
        return new Promise((resolve, reject) => {
            pending.set(requestId, { resolve, reject });
            resetIdle();
            write({ RequestId: requestId, Type: 'Request', Method: method, Payload: payload });
        });
    };
    const answer = (request: Message, payload: Record<string, unknown>) =>
        write({ RequestId: request.RequestId, Type: 'Response', Method: request.Method, Payload: payload });

    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', line => {
        let message: Message;
        try {
            message = JSON.parse(line);
        } catch {
            return; // Not a protocol message (a plugin that writes text): NuGet ignores it as well
        }
        if (!message || typeof message !== 'object') {
            return;
        }
        resetIdle();
        const type = String(message.Type ?? '').toLowerCase();
        const method = String(message.Method ?? '');
        if (type === 'request') {
            if (method === 'Handshake') {
                answer(message, { ResponseCode: 'Success', ProtocolVersion: PROTOCOL_VERSION });
            } else if (method === 'Log') {
                const level = String(field(message.Payload, 'LogLevel') ?? '').toLowerCase();
                const text = field(message.Payload, 'Message');
                if (typeof text === 'string' && SHOWN_LOG_LEVELS.has(level)) {
                    options.onMessage?.(text);
                }
                answer(message, { ResponseCode: 'Success' });
            } else {
                // GetCredentials, GetServiceIndex: nothing to give (NuGet answers NotFound without stored credentials too)
                answer(message, { ResponseCode: 'NotFound' });
            }
        } else if (type === 'response') {
            const waiting = pending.get(message.RequestId);
            pending.delete(message.RequestId);
            waiting?.resolve(message.Payload);
        } else if (type === 'fault') {
            const waiting = pending.get(message.RequestId);
            pending.delete(message.RequestId);
            waiting?.reject(new PluginFault(String(field(message.Payload, 'Message') ?? 'fault')));
        }
        // Progress: the plugin is still working (the idle time starts again above)
    });
    child.stderr.resume();
    child.on('error', error => fail(error));
    child.on('exit', code => fail(new Error(`exited (${code})`)));
    options.cancel?.onCancel(() => fail(new Error('cancelled')));

    const success = (payload: Record<string, unknown> | undefined) => String(field(payload, 'ResponseCode') ?? '').toLowerCase() === 'success';
    try {
        const handshake = await send('Handshake', { ProtocolVersion: PROTOCOL_VERSION, MinimumProtocolVersion: MINIMUM_PROTOCOL_VERSION });
        if (!success(handshake)) {
            log.warn(`The credential plugin ${plugin.file} refused the handshake`);
            return undefined;
        }
        await send('MonitorNuGetProcessExit', { ProcessId: process.pid }).catch(error => {
            if (error instanceof PluginFault) return undefined;
            throw error;
        });
        const initialized = await send('Initialize', { ClientVersion: '6.14.0', Culture: 'en-US', RequestTimeout: '00:00:30' });
        if (!success(initialized)) {
            log.warn(`The credential plugin ${plugin.file} failed to initialize`);
            return undefined;
        }
        const claims = field(await send('GetOperationClaims', {}), 'Claims');
        if (!Array.isArray(claims) || !claims.some(claim => String(claim).toLowerCase() === 'authentication')) {
            log.debug(`The plugin ${plugin.file} does not authenticate`);
            return undefined;
        }
        await send('SetLogLevel', { LogLevel: 'Minimal' }).catch(error => {
            if (error instanceof PluginFault) return undefined;
            throw error;
        });
        const credentials = await send('GetAuthenticationCredentials', {
            Uri: request.uri,
            IsRetry: request.isRetry,
            IsNonInteractive: request.nonInteractive,
            CanShowDialog: request.canShowDialog,
        });
        const password = field(credentials, 'Password');
        if (!success(credentials) || typeof password !== 'string' || !password) {
            log.debug(`The plugin ${plugin.file} has no credentials for ${request.uri} (${String(field(credentials, 'ResponseCode'))})`);
            return undefined;
        }
        const username = field(credentials, 'Username');
        return { username: typeof username === 'string' ? username : '', password };
    } catch (error) {
        log.warn(`The credential plugin ${plugin.file} gave no credentials for ${request.uri}: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
    } finally {
        if (idle) {
            clearTimeout(idle);
        }
        lines.close();
        if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
            // Close, as NuGet does; a plugin that is still there after 2 s is ended. Waited for: no plugin outlives its answer
            await new Promise<void>(resolve => {
                const kill = setTimeout(() => { child.kill(); resolve(); }, 2000);
                child.once('exit', () => { clearTimeout(kill); resolve(); });
                write({ RequestId: `shinobi-${++nextId}`, Type: 'Request', Method: 'Close' });
                child.stdin.end();
            });
        }
    }
}

/** The first plugin's credentials for the source, in NuGet's order */
export async function askPlugins(plugins: readonly CredentialPlugin[], request: CredentialRequest, options: AskOptions = {}): Promise<PluginCredentials | undefined> {
    for (const plugin of plugins) {
        const credentials = await askPlugin(plugin, request, options);
        if (credentials) {
            return credentials;
        }
    }
    return undefined;
}
