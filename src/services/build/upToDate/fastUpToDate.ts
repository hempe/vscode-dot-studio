import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { parseJsonc } from '../../../core/jsonc';
import { Settings } from '../../shared/settings';
import { SolutionService } from '../../solution/solutionService';
import { STARTUP_PREBUILD_NO_DEBUG, withoutDebuggingStartup } from '../../debug/launch/x64Debug';
import { runTask } from '../runTask';
import { onDidWaitForRestore, waitForLanguageServerRestore } from '../languageServerRestore';
import { BuildScan, DotnetBuild, dotnetBuildOf, recordStamp, scanBuild, Stamp, verdict } from './upToDateCheck';

const log = logger('UpToDate');

/** Where the stamps of successful builds are kept (workspace state: they survive a restart, as Visual Studio's .vs folder keeps them) */
const STAMPS_KEY = 'shinobi.build.fastUpToDate.stamps';
/** Builds remembered at most (one per project, configuration and framework built); the oldest goes first */
const MAX_STAMPS = 40;
/** A scan the F5 check made counts for the task that starts within this time; later, the task scans again */
const PENDING_FRESH_MS = 30_000;

/** The tasks F5 and Ctrl+F5 build the startup project with (launch.json's "Startup" configuration) */
const STARTUP_TASKS = ['StartupPreBuild', STARTUP_PREBUILD_NO_DEBUG];

interface Pending {
    readonly scan: Promise<BuildScan>;
    readonly start: number;
}

/** The build a VS Code task runs, when it is a `dotnet build` process the check can follow */
export function dotnetBuildOfTask(task: vscode.Task): DotnetBuild | undefined {
    const execution = task.execution as Partial<vscode.ProcessExecution> | undefined;
    const scope = typeof task.scope === 'object' ? (task.scope as vscode.WorkspaceFolder).uri?.fsPath : undefined;
    return execution && 'process' in execution
        ? dotnetBuildOf(execution.process, execution.args, execution.options, scope)
        : undefined;
}

/** The projects of a solution build: the active solution's (the check cannot tell for another solution) */
function solutionProjects(target: string): string[] | undefined {
    const solution = SolutionService.getActiveSolution();
    return solution && path.resolve(solution.solutionPath) === path.resolve(target) ? [...solution.projects.keys()] : undefined;
}

/**
 * Visual Studio's fast up-to-date check (#162): F5, Ctrl+F5, Build and Start New Instance skip `dotnet build` when nothing the build
 * reads changed since the same build last succeeded. Every successful `dotnet build` task (also one started from the task list) is
 * recorded; a failed one forgets its stamp.
 */
export class FastUpToDate implements vscode.Disposable {
    private readonly pending = new Map<string, Pending>();
    /**
     * The scans of the checks are taken before a build waits for the C# extension's restore; that restore rewrites obj/project.assets.json
     * (newer than the scan), and the stamp recorded from them made the next build "not up to date". After a wait the task scans again.
     */
    private readonly restoreWaits = onDidWaitForRestore(() => this.forgetScans());

    constructor(
        private readonly state: vscode.Memento,
        private readonly enabled: () => boolean = Settings.fastUpToDateCheck,
        private readonly projectsOf: (target: string) => string[] | undefined = solutionProjects,
        private readonly scan: (target: string, projects: string[] | undefined) => Promise<BuildScan> = scanBuild,
    ) { }

    dispose(): void {
        this.restoreWaits.dispose();
    }

    /** What the checks read is out of date: the builds read their inputs again when their tasks start */
    forgetScans(): void {
        if (this.pending.size > 0) {
            log.info('The C# extension restored before the build: what the build reads is read again when it starts');
        }
        this.pending.clear();
    }

    private stamps(): Record<string, Stamp> {
        return this.state.get<Record<string, Stamp>>(STAMPS_KEY) ?? {};
    }

    private async saveStamp(key: string, stamp: Stamp | undefined): Promise<void> {
        const stamps = { ...this.stamps() };
        delete stamps[key];
        if (stamp) {
            stamps[key] = stamp;
        }
        const kept = Object.entries(stamps).sort(([, a], [, b]) => b.start - a.start).slice(0, MAX_STAMPS);
        await this.state.update(STAMPS_KEY, Object.fromEntries(kept));
    }

    /**
     * Whether `build` is up to date (it need not run), with the reasons in the log. When it is not, what was read now is what its
     * build records if it succeeds. `required`: files that must exist (the program F5 starts).
     */
    async isUpToDate(build: DotnetBuild, required: readonly string[] = []): Promise<boolean> {
        if (!this.enabled()) {
            return false;
        }
        const start = Date.now();
        const scan = this.scan(build.target, this.projectsOf(build.target));
        this.pending.set(build.key, { scan, start });
        try {
            const result = verdict(this.stamps()[build.key], await scan);
            const missing = required.find(file => !fs.existsSync(file));
            const lines = missing ? [...result.lines, `${path.basename(missing)} does not exist`] : result.lines;
            const upToDate = result.upToDate && !missing;
            log.info(`Fast up-to-date check of ${path.basename(build.target)} (${Date.now() - start} ms): ${upToDate ? 'up to date, not built' : 'building'}\n  ${lines.join('\n  ')}`);
            if (upToDate) {
                this.pending.delete(build.key);
            }
            return upToDate;
        } catch (error) {
            log.warn(`Fast up-to-date check of ${build.target} failed, building:`, error);
            return false;
        }
    }

    /** A `dotnet build` task started: what it reads is taken now, unless the check just before it read it */
    taskStarted(task: vscode.Task): void {
        const build = this.enabled() ? dotnetBuildOfTask(task) : undefined;
        if (!build) {
            return;
        }
        const pending = this.pending.get(build.key);
        if (!pending || Date.now() - pending.start > PENDING_FRESH_MS) {
            const start = Date.now();
            this.pending.set(build.key, { scan: this.scan(build.target, this.projectsOf(build.target)), start });
        }
    }

    /** A `dotnet build` task ended: a success records its stamp, a failure forgets the build's stamp */
    async taskEnded(task: vscode.Task, exitCode: number | undefined): Promise<void> {
        const build = dotnetBuildOfTask(task);
        if (!build) {
            return;
        }
        const pending = this.pending.get(build.key);
        this.pending.delete(build.key);
        try {
            const stamp = exitCode === 0 && pending ? await recordStamp(await pending.scan, pending.start) : undefined;
            await this.saveStamp(build.key, stamp);
            log.info(`Build of ${path.basename(build.target)} ended (exit code ${exitCode}): ${stamp ? 'recorded for the fast up-to-date check' : 'nothing recorded'}`);
        } catch (error) {
            log.warn(`Could not record the build of ${build.target}:`, error);
            await this.saveStamp(build.key, undefined);
        }
    }

    /** Says in the status bar that a build was skipped, like Visual Studio's "up-to-date" count */
    private static reportSkipped(target: string): void {
        vscode.window.setStatusBarMessage(t('Build skipped: {0} is up to date', path.basename(target, path.extname(target))), 5000);
    }

    /** Runs a build task unless it is up to date; the exit code (0 when skipped) */
    async runBuild(task: vscode.Task): Promise<number | undefined> {
        if (await this.skip(task)) {
            return 0;
        }
        await waitForLanguageServerRestore();
        return runTask(task);
    }

    /** Whether a build task can be skipped (said in the status bar); other tasks never are */
    async skip(task: vscode.Task): Promise<boolean> {
        const build = dotnetBuildOfTask(task);
        if (build && await this.isUpToDate(build)) {
            FastUpToDate.reportSkipped(build.target);
            return true;
        }
        return false;
    }

    /**
     * F5 and Ctrl+F5 on the "Startup" configuration: without its preLaunchTask when the build it names in tasks.json is up to date.
     * Asked in resolveDebugConfiguration: VS Code runs the preLaunchTask before resolveDebugConfigurationWithSubstitutedVariables, so
     * that is too late; `${workspaceFolder}` in the program is substituted here. Ctrl+F5 of an F5 that builds for x64 is first turned
     * into its normal build and program (withoutDebuggingStartup, as ClrStartupProvider does), since that provider may come after this one.
     */
    async resolveStartup(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration> {
        if (!folder || config.name !== 'Startup' || config.request !== 'launch' || !STARTUP_TASKS.includes(config.preLaunchTask) || !this.enabled()) {
            return config;
        }
        let tasks: any[];
        try {
            const parsed: any = parseJsonc(await fs.promises.readFile(path.join(folder.uri.fsPath, '.vscode', 'tasks.json'), 'utf8')).value;
            tasks = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
        } catch {
            return config;
        }
        const effective = withoutDebuggingStartup(config, tasks.some(item => item?.label === STARTUP_PREBUILD_NO_DEBUG)) ?? config;
        const task = tasks.find(item => item?.label === effective.preLaunchTask && item?.type === 'process');
        const build = task ? dotnetBuildOf(task.command, task.args, task.options, folder.uri.fsPath) : undefined;
        // The program must exist; one with a variable other than ${workspaceFolder} cannot be checked, then it builds
        const program = typeof effective.program === 'string' ? effective.program.replace(/\$\{(workspaceFolder|workspaceRoot)\}/g, folder.uri.fsPath) : undefined;
        if (!build || (program !== undefined && program.includes('${')) || !await this.isUpToDate(build, program ? [path.resolve(folder.uri.fsPath, program)] : [])) {
            return config;
        }
        FastUpToDate.reportSkipped(build.target);
        const { preLaunchTask: _skipped, ...withoutBuild } = effective;
        return withoutBuild as vscode.DebugConfiguration;
    }
}

let instance: FastUpToDate | undefined;

/** The check of this window (set at activation) */
export function fastUpToDate(): FastUpToDate | undefined {
    return instance;
}

/** Registers the check: the F5 provider and the task listeners that record successful builds */
export function registerFastUpToDate(context: Pick<vscode.ExtensionContext, 'workspaceState' | 'subscriptions'>): FastUpToDate {
    const check = instance = new FastUpToDate(context.workspaceState);
    context.subscriptions.push(
        vscode.debug.registerDebugConfigurationProvider('*', {
            resolveDebugConfiguration: (folder, config) => check.resolveStartup(folder, config),
        }),
        vscode.tasks.onDidStartTaskProcess(event => check.taskStarted(event.execution.task)),
        vscode.tasks.onDidEndTaskProcess(event => void check.taskEnded(event.execution.task, event.exitCode)),
        check,
        { dispose: () => { instance = undefined; } },
    );
    return check;
}

/** Runs a build task, or skips it when the check says it is up to date (before activation: always runs) */
export async function runBuildTask(task: vscode.Task): Promise<number | undefined> {
    if (instance) {
        return instance.runBuild(task);
    }
    await waitForLanguageServerRestore();
    return runTask(task);
}
