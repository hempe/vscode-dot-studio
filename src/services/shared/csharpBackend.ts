import * as vscode from 'vscode';
import { CSHARP_EXTENSIONS, HOST_DEBUG_TYPE, ROSLYN_HOST_EXTENSION, csharpExtensionInUse, startCSharpExtension } from './csharpExtensionCheck';

/**
 * Which extension gives this window its C# language server and debugger (the "C# backend"). Every place that talks to the server,
 * starts the debugger or names the extension goes through this module, so a third provider does not mean another `if` in each:
 *
 * - `host`: vscode-roslyn-host, the Roslyn language server and netcoredbg as a small extension with an API (no Microsoft C# tooling).
 *   Its debugger has a type of its own (`csharpLanguageServer.dotnet`), its server takes requests and solutions through its API.
 * - `microsoft`: Microsoft's C# extension (`ms-dotnettools.csharp`): the `coreclr` debugger is vsdbg, the server answers
 *   `experimental.sendServerRequest`, and it reads `dotnet.defaultSolution`.
 * - `openSource`: the Open VSX fork (`muhammad-sammy.csharp`): as Microsoft's, with netcoredbg behind `coreclr`.
 *
 * The host is preferred whenever its server can run: it is installed and no C# extension is turned on. It turns its own server off
 * while one of them is (it would run a second Roslyn server on the same files), so then that C# extension is the backend, as before.
 */
export type CSharpBackendKind = 'host' | 'microsoft' | 'openSource';

/** The host's status phase (vscode-roslyn-host src/languageServer/serverState.ts) */
export type HostServerPhase = 'disabled' | 'msExtConflict' | 'downloading' | 'starting' | 'running' | 'restarting' | 'stopped' | 'failed';

/** The parts of the host's status we read (its ServerStatus) */
export interface HostServerStatus {
    phase: HostServerPhase;
    solution?: string;
    projects?: string[];
    /** What it does now, in English: "Loading solution…", "Initializing projects…", "Restoring packages…" (undefined when idle) */
    activity?: string;
    /** Set while the server runs `dotnet restore` by itself: the files it restores (empty until it names one; absent otherwise; host 5f7ecb1) */
    restoring?: string[];
    conflictWith?: { id: string; name: string };
    detail?: string;
    /** The extension assemblies the running server was started with (API addServerExtensions and manifests' csharpExtensionLoadPaths) */
    serverExtensions?: string[];
}

/**
 * The parts of the host's API (vscode-roslyn-host src/api.ts, version 1) we use. `addServerExtensions` is on its `server-extensions`
 * branch (not merged into its main yet, 2027-01-01): optional here, a host without it is used without it.
 */
export interface RoslynHostApi {
    readonly apiVersion: number;
    openSolution(solutionFile: string): Promise<void>;
    openProjects(projectFiles: readonly string[]): Promise<void>;
    awaitSolutionChoice?(candidates: readonly string[]): Promise<void>;
    closeSolution?(): Promise<void>;
    /** Plugs in a host's hooks; `opensWorkspace`: the server's first load waits (at most 30 s) for our openSolution (host 527f003) */
    registerHost?(host: { readonly opensWorkspace?: boolean }): vscode.Disposable;
    sendServerRequest<R>(method: string, params: unknown, token?: vscode.CancellationToken): Promise<R>;
    sendServerNotification?(method: string, params: unknown): Promise<void>;
    addServerExtensions?(assemblyPaths: readonly string[]): Promise<vscode.Disposable>;
    readonly status: HostServerStatus;
    readonly onDidChangeStatus: vscode.Event<HostServerStatus>;
    readonly debugType: string;
    /** The debugger's state; `name`: "sharpdbg" or "netcoredbg" (host 5f7ecb1) */
    readonly debuggerStatus?: { phase: string; name?: string };
    acquireDebugger?(): Promise<void>;
}

/** The part of the C# extensions' exports we use for server requests (their "experimental" API) */
interface CSharpExtensionApi {
    experimental?: { sendServerRequest?<R>(type: { method: string; numberOfParams: number; parameterStructures: string }, params: unknown, token: vscode.CancellationToken): Promise<R> };
}

const installed = (id: string): boolean => vscode.extensions.getExtension(id) !== undefined;

/** Whether the host is installed and enabled */
export function hasRoslynHost(): boolean {
    return installed(ROSLYN_HOST_EXTENSION);
}

/** The backend of this window (see CSharpBackendKind), or undefined when none is installed */
export function csharpBackendKind(): CSharpBackendKind | undefined {
    const extensions = Object.values(CSHARP_EXTENSIONS).filter(installed);
    // With both C# extensions only one runs: the one that runs, or the one for this editor (csharpExtensionInUse)
    const id = extensions.length > 1 ? csharpExtensionInUse()?.id : extensions[0];
    if (id) {
        return id === CSHARP_EXTENSIONS.microsoft ? 'microsoft' : 'openSource';
    }
    return hasRoslynHost() ? 'host' : undefined;
}

/** The extension of the backend (for its name and version in messages and issue reports) */
export function csharpBackendExtension(): vscode.Extension<unknown> | undefined {
    const kind = csharpBackendKind();
    return kind === 'host' ? vscode.extensions.getExtension(ROSLYN_HOST_EXTENSION) : kind ? csharpExtensionInUse() : undefined;
}

/**
 * Whether the backend's debugger engine is netcoredbg: the Open VSX fork's always; the host's when its status names it (`debuggerStatus.name`,
 * host 5f7ecb1: SharpDbg by default, netcoredbg by the setting `csharpLanguageServer.debug.debugger`), before the host runs by that setting.
 * For what is netcoredbg's own (its exception filters, the Blazor proxy it needs); SharpDbg does hit counts and logpoints itself.
 */
export function backendDebuggerIsNetcoredbg(): boolean {
    const kind = csharpBackendKind();
    if (kind !== 'host') {
        return kind === 'openSource';
    }
    const name = runningRoslynHostApi()?.debuggerStatus?.name
        ?? vscode.workspace.getConfiguration('csharpLanguageServer.debug').get<string>('debugger');
    return name === 'netcoredbg';
}

/**
 * Whether the backend's .NET debug type leaves Ctrl+F5 and the launch profile to us: it ignores `noDebug` (attaches anyway) and
 * `launchSettingsProfile` (starts the app on ASP.NET Core's defaults). The Open VSX fork (netcoredbg), and the host's type whatever its
 * engine (it takes program, args, cwd, env and stopAtEntry; noDebug is not handled, 5f7ecb1). Microsoft's vsdbg does both itself.
 */
export function backendLeavesRunAndProfileToUs(): boolean {
    const kind = csharpBackendKind();
    return kind === 'openSource' || kind === 'host';
}

/**
 * The debug type of a .NET (Core) launch or attach: `coreclr` for the C# extensions, the host's own type when the host is the backend.
 * The host's exports name it too (`debugType`); the constant is the same and known before the host runs.
 */
export function csharpDebugType(): string {
    return csharpBackendKind() === 'host' ? HOST_DEBUG_TYPE : 'coreclr';
}

/**
 * A debug type as the backend knows it: `coreclr` becomes the host's type when the host is the backend; others (clr, mono, blazorwasm,
 * dotnet-run, aspire) stay
 */
export function backendDebugType(type: string): string {
    return type === 'coreclr' ? csharpDebugType() : type;
}

/** The .NET debug types a session of ours can have: `coreclr` and the host's */
export const DOTNET_DEBUG_TYPES: readonly string[] = ['coreclr', HOST_DEBUG_TYPE];

/** The C# extensions' commands we run and the host's commands that take the same arguments (vscode-roslyn-host README, "Its names") */
const HOST_COMMANDS: Readonly<Record<string, string>> = {
    'csharp.changeProjectContext': 'csharpLanguageServer.changeProjectContext',
    'dotnet.restartServer': 'csharpLanguageServer.restart',
};

/** A C# extension's command as the backend has it: the host's own id when the host is the backend, else as it is */
export function backendCommand(command: string): string {
    return csharpBackendKind() === 'host' ? HOST_COMMANDS[command] ?? command : command;
}

/** Starts the host (when installed) and returns its API; undefined without it or when it has no API we know */
export async function roslynHostApi(): Promise<RoslynHostApi | undefined> {
    const extension = vscode.extensions.getExtension<RoslynHostApi>(ROSLYN_HOST_EXTENSION);
    if (!extension) {
        return undefined;
    }
    const api = extension.isActive ? extension.exports : await extension.activate();
    return api && typeof api.sendServerRequest === 'function' ? api : undefined;
}

/** The host's API when it runs already; undefined otherwise (no start) */
export function runningRoslynHostApi(): RoslynHostApi | undefined {
    const extension = vscode.extensions.getExtension<RoslynHostApi>(ROSLYN_HOST_EXTENSION);
    const api = extension?.isActive ? extension.exports : undefined;
    return api && typeof api.sendServerRequest === 'function' ? api : undefined;
}

/** A way to send requests to the backend's Roslyn server, or undefined when there is none (no backend, OmniSharp, an old extension) */
export type ServerRequestSender = <R>(method: string, params: unknown, token?: vscode.CancellationToken) => Promise<R>;

function senderOf(kind: CSharpBackendKind, exports: unknown): ServerRequestSender | undefined {
    if (kind === 'host') {
        const api = exports as RoslynHostApi | undefined;
        return api && typeof api.sendServerRequest === 'function'
            ? <R>(method: string, params: unknown, token?: vscode.CancellationToken) => api.sendServerRequest<R>(method, params, token)
            : undefined;
    }
    const send = (exports as CSharpExtensionApi | undefined)?.experimental?.sendServerRequest;
    // The C# extension passes the first argument to vscode-languageclient as it is, which wants a RequestType (a string reads as a
    // request with no method name, and the server dies on the malformed message): its shape is enough
    return send
        ? <R>(method: string, params: unknown, token?: vscode.CancellationToken) =>
            send<R>({ method, numberOfParams: 1, parameterStructures: 'byName' }, params, token ?? new vscode.CancellationTokenSource().token)
        : undefined;
}

/** Starts the backend and returns its request sender (see ServerRequestSender) */
export async function serverRequestSender(): Promise<ServerRequestSender | undefined> {
    const kind = csharpBackendKind();
    if (!kind) {
        return undefined;
    }
    return senderOf(kind, kind === 'host' ? await roslynHostApi() : await startCSharpExtension());
}

/** The request sender of a backend that runs already, without starting it (a notice the server only needs when it runs) */
export function runningServerRequestSender(): ServerRequestSender | undefined {
    const kind = csharpBackendKind();
    if (kind === 'host') {
        return senderOf(kind, runningRoslynHostApi());
    }
    const extension = kind ? csharpExtensionInUse() : undefined;
    return kind && extension?.isActive ? senderOf(kind, extension.exports) : undefined;
}

/** The backend's name and version for messages and logs (`ms-dotnettools.csharp 2.90.60`), undefined without one */
export function csharpBackendDescription(): string | undefined {
    const extension = csharpBackendExtension();
    return extension ? `${extension.id} ${(extension.packageJSON as { version?: string } | undefined)?.version ?? ''}`.trim() : undefined;
}
