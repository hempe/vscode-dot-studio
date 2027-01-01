import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { startCSharpExtension } from '../shared/csharpExtensionCheck';
import { csharpBackendKind, HostServerStatus, roslynHostApi } from '../shared/csharpBackend';
import { whenDotnet } from '../shared/dotnetPresence';
import { parsePsOutput, parseWindowsProcesses } from '../debug/attach/processList';

const log = logger('LanguageServerRestore');

/**
 * Visual Studio does not build while it restores the solution's packages. In VS Code the C# extension's language server restores a
 * solution that needs it right after it loaded it (`dotnet restore` as a child process of the server), and a build started meanwhile
 * restores the same projects at the same time: on Windows with an empty package folder NuGet's extraction then fails ("Cannot create
 * a file when that file already exists", NuGet.targets). Builds therefore wait for that restore first.
 *
 * The C# extension says nothing about the restore: its server state "project initialization complete" comes before the restore starts
 * (seen with Microsoft's 11.17.17 and the Open VSX 11.10.5), and its log is in the system's language. What is certain is the process:
 * a `dotnet restore` whose parent is the server (`languageServerProcessId()` of the extension's API).
 */

/** The state ProjectInitializationStarted of the C# extension's `experimental.languageServerEvents.onServerStateChange` (its ServerState
 *  enum: 0 stopped, 1 started, 2 loading the solution, 3 loaded) */
export const SERVER_LOADING = 2;
/** The state Started: the server runs; it opens the solution a moment later (state 2), when it finds one */
export const SERVER_STARTED = 1;
/**
 * How long a started server that has not opened the solution yet counts as loading. Between Started and ProjectInitializationStarted the
 * server looks for the solution (about 2 s on a CI runner); a build started then did not wait and ran beside the server's load and
 * restore (NuGet: "The file ... nuget.g.props already exists", S-odd-paths.10). A server that finds no solution stays Started.
 */
export const STARTING_MAX_MS = 15_000;

/** What the wait shows: the server still loads the solution (its restore comes after that), restores it, or loads its projects again
 *  (after the restore, or a project file just saved: design-time builds that write files in obj) */
export type WaitPhase = 'loading' | 'restoring' | 'reloading';

export type WaitResult = 'none' | 'waited' | 'cancelled' | 'deadline';

/** How long a wait spent on each part (ms); `other`: the process queries and the grace time that found nothing */
export type WaitSpent = Record<WaitPhase | 'other', number>;
export const newWaitSpent = (): WaitSpent => ({ loading: 0, restoring: 0, reloading: 0, other: 0 });

export interface RestoreWaitDeps {
    /** The language server's process, while it runs */
    serverPid(): number | undefined;
    /** Whether the server is loading the solution (state ProjectInitializationStarted and not complete yet, or Started and not opened it yet) */
    loading(): boolean;
    /** Milliseconds since the C# extension last wrote its log; undefined when there is no log to look at */
    logAge(): Promise<number | undefined>;
    /** The command lines of the processes whose parent is `pid` */
    childCommandLines(pid: number): Promise<string[]>;
    /**
     * Whether the server restores now, when its backend says so itself (the host's status: "Restoring packages…"); undefined: not known
     * that way, the server's child processes tell (the C# extensions)
     */
    restoringNow?(): boolean | undefined;
    now(): number;
    sleep(ms: number): Promise<void>;
}

export interface RestoreWaitOptions {
    /** Gives up waiting after this long (a restore that hangs must not stop builds for good) */
    readonly deadlineMs: number;
    readonly pollMs: number;
    /** After a load the wait saw, how long to look for the restore that follows it */
    readonly graceMs: number;
    /** A server whose log has been quiet this long runs no restore (its restore writes NuGet's output there): no process query */
    readonly quietLogMs: number;
    /**
     * After its restore the server loads the projects again (design-time builds, which write files in obj such as AssemblyInfo.cs).
     * A build started then failed on Windows (Windows run 51804970618: Shop.Web exit 1 in 0.9 s, during the reload). The wait goes on
     * until the server's log has been quiet this long...
     */
    readonly settleQuietMs: number;
    /** ...but no longer than this after the restore (a server that keeps logging must not stop builds for long) */
    readonly settleMaxMs: number;
    /**
     * A reload without a restore: a project file just saved (the Properties tab, an edit) makes the server load that project again, a
     * design-time build that writes files in obj the build writes too (Shop.Web's obj/.../rpswa.dswa.cache.json: "being used by another
     * process", Windows run 51855735277). Visual Studio builds after its design-time builds. A build whose server logged less than
     * settleQuietMs ago waits until the log has been quiet that long, but no longer than this.
     */
    readonly reloadMaxMs: number;
    /**
     * All of the wait apart from a restore (the load, the reloads, the grace time) together: at most this long. Visual Studio starts the
     * build at once; a server whose load never ends or whose log never goes quiet held F5 over a minute (check-first-run on Windows,
     * run 53151807555, F5 right after global.json was fixed). A restore still holds the build (a build beside it fails).
     */
    readonly otherMaxMs: number;
}

export const DEFAULT_WAIT: RestoreWaitOptions = {
    deadlineMs: 5 * 60_000, pollMs: 1000, graceMs: 3000, quietLogMs: 60_000, settleQuietMs: 3000, settleMaxMs: 20_000, reloadMaxMs: 20_000, otherMaxMs: 30_000,
};

/** Splits a command line into words, with "quoted" words (Windows' `"C:\Program Files\dotnet\dotnet.exe" restore "C:\a b\x.slnx"`) */
function words(commandLine: string): string[] {
    return [...commandLine.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
}

/** Whether a command line is `dotnet restore ...` (the executable's name, then the restore command) */
export function isRestoreCommand(commandLine: string): boolean {
    const [executable, command] = words(commandLine.trim());
    return !!executable && /^dotnet(\.exe)?$/i.test(path.basename(executable.replace(/\\/g, '/'))) && command?.toLowerCase() === 'restore';
}

/**
 * Waits while the C# extension's server loads the solution or runs `dotnet restore`; returns at once ('none') when it does neither.
 * `show` is told each phase the wait is in (not called when there is nothing to wait for).
 */
export async function waitForServerRestore(deps: RestoreWaitDeps, show: (phase: WaitPhase) => void, cancelled: () => boolean,
    options: RestoreWaitOptions = DEFAULT_WAIT, spent: WaitSpent = newWaitSpent()): Promise<WaitResult> {
    const start = deps.now();
    let mark = start;
    /** Books the time since the last booking to a part */
    const book = (part: keyof WaitSpent) => {
        const now = deps.now();
        spent[part] += now - mark;
        mark = now;
    };
    /** Whether the parts other than a restore have used up their time */
    const overBudget = () => deps.now() - start - spent.restoring >= options.otherMaxMs;
    let waited = false;
    let sawLoading = false;
    let graceUntil = 0;
    /** Whether the wait saw a restore whose reload it has not seen end yet, and when that restore ended */
    let settling = false;
    let restoreEnded: number | undefined;
    /** How long the settling may take: settleMaxMs after a restore, reloadMaxMs for a reload the wait found running */
    let settleMaxMs = options.settleMaxMs;
    let lookedForReload = false;
    for (;;) {
        if (cancelled()) {
            return 'cancelled';
        }
        if (deps.now() - start >= options.deadlineMs) {
            return 'deadline';
        }
        if (!overBudget() && deps.loading()) {
            show('loading');
            waited = sawLoading = true;
            await deps.sleep(options.pollMs);
            book('loading');
            continue;
        }
        if (sawLoading && graceUntil === 0) {
            graceUntil = deps.now() + options.graceMs;
        }
        if (await restoring(deps, options, waited)) {
            show('restoring');
            waited = true;
            graceUntil = 0;
            sawLoading = false;
            settling = true;
            restoreEnded = undefined;
            settleMaxMs = options.settleMaxMs;
            await deps.sleep(options.pollMs);
            book('restoring');
            continue;
        }
        book('other');
        if (!lookedForReload && !settling) {
            // once, before a build that found nothing else to wait for: a server that is logging right now reloads a project
            lookedForReload = true;
            const age = await deps.logAge();
            if (age !== undefined && age < options.settleQuietMs) {
                settling = true;
                restoreEnded = deps.now();
                settleMaxMs = options.reloadMaxMs;
            }
        }
        if (settling) {
            restoreEnded ??= deps.now();
            const age = await deps.logAge();
            if (age !== undefined && age < options.settleQuietMs && deps.now() - restoreEnded < settleMaxMs && !overBudget()) {
                show('reloading');
                waited = true;
                await deps.sleep(options.pollMs);
                book('reloading');
                continue;
            }
            settling = false;
        }
        if (graceUntil > deps.now() && !overBudget()) {
            await deps.sleep(options.pollMs);
            book('other');
            continue;
        }
        book('other');
        return waited ? 'waited' : 'none';
    }
}

async function restoring(deps: RestoreWaitDeps, options: RestoreWaitOptions, waiting: boolean): Promise<boolean> {
    const told = deps.restoringNow?.();
    if (told !== undefined) {
        return told;
    }
    const pid = deps.serverPid();
    if (!pid) {
        if (!waiting) {
            log.debug('No restore to wait for: the C# extension names no language server process');
        }
        return false;
    }
    // Before a wait: a quiet log means no restore, without asking the system (on Windows that is a PowerShell start)
    if (!waiting) {
        const age = await deps.logAge();
        if (age !== undefined && age > options.quietLogMs) {
            log.debug(`No restore: the C# extension's log was last written ${age} ms ago`);
            return false;
        }
    }
    try {
        const children = await deps.childCommandLines(pid);
        const found = children.some(isRestoreCommand);
        if (!waiting) {
            log.debug(`The language server (${pid}) has ${children.length} child processes, ${found ? 'a' : 'no'} dotnet restore among them`);
        }
        return found;
    } catch (error) {
        log.debug(`Could not list the language server's processes: ${error instanceof Error ? error.message : String(error)}`);
        return false;
    }
}

/**
 * How long a process query may take. Windows' first Get-CimInstance in a session can take well over 15 s ("Preparing modules for
 * first use"; on CI runners it did not answer within 15 s, so the build did not wait for the restore running right then)
 */
export const PROCESS_QUERY_TIMEOUT_MS = 60_000;

/** Processes whose parent is `pid`, by `ps` (Linux, macOS) or Get-CimInstance (Windows) */
export function childCommandLines(pid: number): Promise<string[]> {
    return new Promise((resolve, reject) => {
        if (process.platform === 'win32') {
            // The command lines as base64 of their UTF-8 (the console's code page would garble other characters), see processList.ts
            const script = "$ErrorActionPreference = 'Stop'; 'processes:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]"
                + `(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${Math.trunc(pid)}' | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress)))`;
            execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: PROCESS_QUERY_TIMEOUT_MS }, (error, stdout) => {
                if (error) {
                    reject(error);
                    return;
                }
                const match = /^processes:([A-Za-z0-9+/=]*)\s*$/m.exec(stdout);
                resolve(match ? parseWindowsProcesses(Buffer.from(match[1], 'base64').toString('utf8')).map(entry => entry.args) : []);
            });
            return;
        }
        execFile('ps', ['-ww', '-eo', 'pid=,ppid=,args='], { timeout: PROCESS_QUERY_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
            if (error) {
                reject(error);
                return;
            }
            resolve(parsePsOutput(stdout).filter(entry => entry.ppid === pid).map(entry => entry.args));
        });
    });
}

/** The parts of the C# extension's API the wait uses (Microsoft's and the Open VSX one have them with the Roslyn server, not OmniSharp) */
interface CSharpApi {
    readonly logDirectory?: string;
    languageServerProcessId?(): number | undefined;
    readonly experimental?: {
        readonly languageServerEvents?: { readonly onServerStateChange?: vscode.Event<{ state: number }> };
    };
}

/** The parts of the host's API (vscode-roslyn-host) the wait uses: its status, which says what the server does */
export interface HostStatusSource {
    readonly status: HostServerStatus;
    readonly onDidChangeStatus: vscode.Event<HostServerStatus>;
}

/** The host's server loads: it starts, or loads the solution or its projects ("Loading solution…", "Initializing projects…") */
export function hostLoading(status: HostServerStatus | undefined): boolean {
    return !!status && (status.phase === 'starting' || status.phase === 'restarting' || /^(Loading|Initializing)/i.test(status.activity ?? ''));
}

/**
 * The host's server restores packages: the host's own restore ("Restoring packages…": before it loads, and when the server asks), or the
 * one the server runs by itself right after its load (`status.restoring`, host 5f7ecb1: a project never restored; it can begin some 40 ms
 * after the load's activity went away, which the wait's grace time after a load covers)
 */
export function hostRestoring(status: HostServerStatus | undefined): boolean {
    return !!status && (status.restoring !== undefined || /^Restoring/i.test(status.activity ?? ''));
}

/** The wait's view of the host's server (no process id and no log: its status says what it does) */
export function hostWaitDeps(source: HostStatusSource | undefined, query: (pid: number) => Promise<string[]> = childCommandLines): RestoreWaitDeps {
    return {
        serverPid: () => undefined,
        loading: () => hostLoading(source?.status),
        logAge: async () => undefined,
        childCommandLines: query,
        restoringNow: () => hostRestoring(source?.status),
        now: () => Date.now(),
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    };
}

/** Follows the C# extension's server of this window */
export class ServerWatch {
    /** The host, when it is the C# backend: its status replaces the C# extension's events, process and log */
    private host: HostStatusSource | undefined;

    attachHost(host: HostStatusSource | undefined): void {
        this.host = host;
        log.debug(`C# backend: the host, ${host ? 'with' : 'without'} an API`);
    }

    private api: CSharpApi | undefined;
    private state: number | undefined;
    private warmedUp = false;
    /** When the server said Started */
    private startedAt = 0;

    constructor(private readonly platform: NodeJS.Platform = process.platform, private readonly query: (pid: number) => Promise<string[]> = childCommandLines,
        private readonly now: () => number = Date.now) { }

    attach(api: CSharpApi | undefined): vscode.Disposable | undefined {
        this.api = api;
        log.debug(`C# extension API: ${!api ? 'none' : `language server process ${typeof api.languageServerProcessId === 'function' ? 'known' : 'not given'}, `
            + `state events ${api.experimental?.languageServerEvents?.onServerStateChange ? 'given' : 'not given'}`}`);
        return api?.experimental?.languageServerEvents?.onServerStateChange?.(event => {
            this.state = event.state;
            if (event.state === SERVER_STARTED) {
                this.startedAt = this.now();
            }
            log.debug(`C# language server state ${event.state}`);
            this.warmUp();
        });
    }

    /**
     * Windows: one process query as soon as the server runs, so the first build does not pay for PowerShell's first Get-CimInstance
     * (it loads its modules; the server's restore follows the load a few seconds later)
     */
    private warmUp(): void {
        const pid = this.deps().serverPid();
        if (this.warmedUp || this.platform !== 'win32' || !pid) {
            return;
        }
        this.warmedUp = true;
        const started = Date.now();
        this.query(pid).then(
            () => log.debug(`The first process query took ${Date.now() - started} ms`),
            error => log.debug(`The first process query failed after ${Date.now() - started} ms: ${error instanceof Error ? error.message : String(error)}`));
    }

    deps(): RestoreWaitDeps {
        if (this.host) {
            return hostWaitDeps(this.host, this.query);
        }
        return {
            serverPid: () => {
                try {
                    return this.api?.languageServerProcessId?.();
                } catch {
                    return undefined;
                }
            },
            loading: () => this.state === SERVER_LOADING || (this.state === SERVER_STARTED && this.now() - this.startedAt < STARTING_MAX_MS),
            logAge: async () => {
                const directory = this.api?.logDirectory;
                if (!directory) {
                    return undefined;
                }
                try {
                    return Date.now() - (await fs.promises.stat(path.join(directory, 'C#.log'))).mtimeMs;
                } catch {
                    return undefined;
                }
            },
            childCommandLines: this.query,
            now: () => Date.now(),
            sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        };
    }
}

const watch = new ServerWatch();

interface Wait {
    cancel(): void;
    phase?: WaitPhase;
}
/** The waits of the moment, which the status bar item's click ends (the builds then start without them) */
const waits = new Set<Wait>();
let statusItem: vscode.StatusBarItem | undefined;
export const BUILD_WITHOUT_WAITING_COMMAND = 'shinobi.internal.buildWithoutWaiting';

/** Told when a build waited for the C# extension's load or restore (it may have written files the build reads, obj/project.assets.json) */
const waitedListeners = new Set<() => void>();
export function onDidWaitForRestore(listener: () => void): vscode.Disposable {
    waitedListeners.add(listener);
    return { dispose: () => waitedListeners.delete(listener) };
}

/**
 * Before a build (Build, Rebuild and Restore of the Solution Explorer, Ctrl+Shift+B, F5, Start New Instance): waits while the C# extension's
 * server loads or restores the solution, said in the status bar ("Waiting for the C# extension's restore…", a click builds right away).
 * Returns at once when it does neither, or when no C# extension with the Roslyn server runs.
 */
export async function waitForLanguageServerRestore(token?: vscode.CancellationToken, options: RestoreWaitOptions = DEFAULT_WAIT): Promise<WaitResult> {
    let cancelled = false;
    const wait: Wait = { cancel: () => { cancelled = true; } };
    waits.add(wait);
    const started = Date.now();
    const spent = newWaitSpent();
    try {
        const result = await waitForServerRestore(watch.deps(), phase => showWait(wait, phase), () => cancelled || !!token?.isCancellationRequested, options, spent);
        if (result !== 'none') {
            log.info(`Build waited ${Date.now() - started} ms for the C# extension's load and restore: ${result} (load ${spent.loading} ms, `
                + `restore ${spent.restoring} ms, reload ${spent.reloading} ms, other ${spent.other} ms)`);
            waitedListeners.forEach(listener => listener());
        } else {
            log.debug(`Build did not wait for the C# extension (${Date.now() - started} ms to find out)`);
        }
        return result;
    } finally {
        waits.delete(wait);
        if (![...waits].some(other => other.phase)) {
            statusItem?.dispose();
            statusItem = undefined;
        }
    }
}

/** What the status bar says the build waits for */
const STATUS_TEXT: Record<WaitPhase, () => string> = {
    loading: () => t('Waiting for the C# extension to load the solution…'),
    restoring: () => t('Waiting for the C# extension\'s restore…'),
    reloading: () => t('Waiting for the C# extension to load the projects again…'),
};

/** One status bar item for the waits of the moment (Ctrl+Shift+B asks for the tasks and then builds: two waits at once) */
function showWait(wait: Wait, phase: WaitPhase): void {
    wait.phase = phase;
    statusItem ??= vscode.window.createStatusBarItem('shinobi.build.waitForRestore', vscode.StatusBarAlignment.Left, 50);
    statusItem.name = t('Waiting for the C# extension');
    statusItem.text = `$(sync~spin) ${STATUS_TEXT[phase]()}`;
    statusItem.tooltip = t('The build starts when it is done. Click to build now.');
    statusItem.command = BUILD_WITHOUT_WAITING_COMMAND;
    statusItem.show();
}

/**
 * F5 and Ctrl+F5 of a configuration with a preLaunchTask (the Startup configuration's StartupPreBuild, a build task of the user's): VS Code
 * asks resolveDebugConfiguration before it runs the preLaunchTask, so the build waits here
 */
export const waitBeforePreLaunchTask: vscode.DebugConfigurationProvider = {
    async resolveDebugConfiguration(_folder, config, token) {
        if (typeof config.preLaunchTask === 'string' && config.preLaunchTask) {
            await waitForLanguageServerRestore(token);
        }
        return config;
    },
};

/** Follows the C# extension's server once this is a .NET window; the status bar's click ends a wait */
export function registerLanguageServerRestoreWait(context: Pick<vscode.ExtensionContext, 'subscriptions'>): void {
    context.subscriptions.push(
        vscode.commands.registerCommand(BUILD_WITHOUT_WAITING_COMMAND, () => waits.forEach(wait => wait.cancel())),
        vscode.debug.registerDebugConfigurationProvider('*', waitBeforePreLaunchTask),
        whenDotnet(() => {
            if (csharpBackendKind() === 'host') {
                void roslynHostApi().then(api => watch.attachHost(api),
                    error => log.debug(`The host did not start: ${error instanceof Error ? error.message : String(error)}`));
                return;
            }
            void startCSharpExtension<CSharpApi>().then(api => {
                const subscription = watch.attach(api);
                if (subscription) {
                    context.subscriptions.push(subscription);
                }
            }, error => log.debug(`The C# extension did not start: ${error instanceof Error ? error.message : String(error)}`));
        }),
    );
}
