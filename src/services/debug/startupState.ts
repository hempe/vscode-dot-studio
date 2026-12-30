import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { NO_STARTUP, parseStartupState, sameStartup, StartupSnapshot } from './launch/startupBuild';

const log = logger('StartupState');

export interface StartupStateOptions {
    /** The workspace folder whose .vscode holds launch.json and tasks.json (the active solution's); undefined: none */
    folder(): string | undefined;
    /** The startup state of that folder, read from disk */
    read(folder: string): StartupSnapshot;
    /** How long invalidations and file changes are gathered before one rewrite or read (ms) */
    delayMs?: number;
}

/**
 * The one owner of the startup project (what F5 starts). launch.json and tasks.json are the source of truth; they are read once
 * and kept, and read again when the watcher reports a change of either (`filesChanged`), after every write of ours (`reload`,
 * called by DebugConfigService) and when the active solution is in another workspace folder. `invalidate(reason)` is for the
 * sources that make the Startup configuration stale (the solution configuration, unloaded projects, settings, a project list
 * or a launchSettings.json that changed): gathered for `delayMs`, then one rewrite (startProfile's `refreshStartup`, set at
 * activation with `useRewrite`) and one `onDidChange`. The Solution Explorer, the status bar and the solution model listen to
 * that one event instead of each source refreshing them by hand.
 */
export class StartupState {
    private cached: { folder: string | undefined; snapshot: StartupSnapshot } | undefined;
    private readonly listeners = new Set<() => void>();
    private rewrite: (() => Promise<void>) | undefined;
    private readonly delayMs: number;
    private reasons: string[] = [];
    private batch: { timer: ReturnType<typeof setTimeout>; done: Promise<void> } | undefined;
    /** The rewrites run one after the other: they write the same files */
    private running: Promise<void> = Promise.resolve();
    /**
     * The rewrite queued behind the running one, not started yet: later bursts join it (their reasons added) instead of queueing
     * one rewrite each. macOS reports a change in several bursts more than `delayMs` apart; each wrote launch.json once more
     */
    private queued: { reasons: string[]; done: Promise<void> } | undefined;
    private fileTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly options: StartupStateOptions) {
        this.delayMs = options.delayMs ?? 100;
    }

    /** The startup state now: from the cache, read when there is none yet or the solution's workspace folder is another one */
    get snapshot(): StartupSnapshot {
        const folder = this.options.folder();
        if (!this.cached || this.cached.folder !== folder) {
            this.cached = { folder, snapshot: this.readFolder(folder) };
        }
        return this.cached.snapshot;
    }

    /** The startup project, null without one (also the solution model's StartupReader) */
    project(): string | null {
        return this.snapshot.projectPath;
    }

    /** The framework of the Startup configuration, null when it names none */
    framework(): string | null {
        return this.snapshot.framework;
    }

    /** Fires when the startup state changed, and once after each invalidation's rewrite */
    readonly onDidChange = (listener: () => void): { dispose(): void } => {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    };

    /** What `invalidate` runs: set at activation (startProfile's refreshStartup), so this module does not import the writers */
    useRewrite(rewrite: () => Promise<void>): void {
        this.rewrite = rewrite;
    }

    /** Reads the files now (after a write of ours); true and `onDidChange` when the state changed */
    reload(): boolean {
        const folder = this.options.folder();
        const previous = this.cached;
        this.cached = { folder, snapshot: this.readFolder(folder) };
        const changed = !previous || previous.folder !== folder || !sameStartup(previous.snapshot, this.cached.snapshot);
        if (changed) {
            this.fire();
        }
        return changed;
    }

    /** launch.json or tasks.json changed on disk (the watcher): read again once the burst is over */
    filesChanged(): void {
        clearTimeout(this.fileTimer);
        this.fileTimer = setTimeout(() => {
            this.fileTimer = undefined;
            this.reload();
        }, this.delayMs);
    }

    /**
     * The Startup configuration may be stale: after `delayMs` (gathering the invalidations that come together, e.g. a
     * configuration switch that also changes the unloaded projects) it is written again once, read back, and `onDidChange`
     * fires. Resolves when that is done; never rejects (a failed rewrite is logged).
     */
    invalidate(reason: string): Promise<void> {
        this.reasons.push(reason);
        if (!this.batch) {
            let start!: () => void;
            const started = new Promise<void>(resolve => { start = resolve; });
            const done = started.then(() => {
                const reasons = this.reasons;
                this.reasons = [];
                this.batch = undefined;
                if (this.queued) {
                    this.queued.reasons.push(...reasons);
                    return this.queued.done;
                }
                const queued: { reasons: string[]; done: Promise<void> } = { reasons, done: Promise.resolve() };
                queued.done = this.running.then(() => {
                    this.queued = undefined;
                    return this.run(queued.reasons);
                });
                this.queued = queued;
                this.running = queued.done;
                return queued.done;
            });
            this.batch = { timer: setTimeout(start, this.delayMs), done };
        }
        return this.batch.done;
    }

    dispose(): void {
        clearTimeout(this.fileTimer);
        if (this.batch) {
            clearTimeout(this.batch.timer);
            this.batch = undefined;
        }
        this.listeners.clear();
    }

    private async run(reasons: string[]): Promise<void> {
        log.debug(`Startup configuration stale (${[...new Set(reasons)].join(', ')}): writing it again`);
        try {
            await this.rewrite?.();
        } catch (error) {
            log.error('Refreshing the startup configuration failed:', error);
        }
        if (!this.reload()) {
            this.fire();
        }
    }

    private readFolder(folder: string | undefined): StartupSnapshot {
        return folder ? this.options.read(folder) : NO_STARTUP;
    }

    private fire(): void {
        for (const listener of [...this.listeners]) {
            try {
                listener();
            } catch (error) {
                log.error('A startup state listener failed:', error);
            }
        }
    }
}

/** The startup state of a workspace folder: its .vscode/launch.json and tasks.json (tasks.json only read when launch.json exists) */
export function readStartupFiles(folder: string): StartupSnapshot {
    try {
        const vscodeFolder = path.join(folder, '.vscode');
        const readIfExists = (file: string) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
        const launchText = readIfExists(path.join(vscodeFolder, 'launch.json'));
        return parseStartupState(launchText, launchText === undefined ? undefined : readIfExists(path.join(vscodeFolder, 'tasks.json')), folder);
    } catch (error) {
        log.error('Error reading the startup project:', error);
        return NO_STARTUP;
    }
}

/** The extension's startup state: the active solution's workspace folder */
export const startupState = new StartupState({ folder: () => solutionWorkspaceFolder()?.uri.fsPath, read: readStartupFiles });
