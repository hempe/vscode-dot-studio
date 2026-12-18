import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../../core/logger';
import { ConcurrencyLimit, SingleFlight } from '../../shared/singleFlight';
import { FRAMEWORK_ITEM_TYPE, ITEM_TYPES, ProjectItems, crossTargetingFramework, parseMsbuildItems } from './projectItems';
import { PACKAGE_ITEM_TYPES, PACKAGE_PROPERTIES, ProjectPackages, packagesEqual, parseMsbuildPackages } from '../../nuget/centralPackages';
import { BACKGROUND_MSBUILD_ARGS } from '../../build/buildOptions';
import { platformProperty } from '../../build/configurationManager/configurationManager';
import { msbuildPlatform } from '../../build/configurationManager/model';

const execFileAsync = promisify(execFile);
const log = logger('ProjectItems');

/** The configuration and platform a project builds in for the active solution configuration (after Configuration Manager's mapping) */
export interface ProjectBuild {
    readonly configuration: string;
    readonly platform: string;
}

export type RunMsbuild = (projectPath: string, build?: ProjectBuild) => Promise<string>;

/**
 * The global properties of the evaluation for a project build: items, packages and properties can be conditional
 * on `$(Configuration)` and `$(Platform)`. No Platform for Any CPU, MSBuild's default (as the builds do).
 */
export function configurationProperties(build: ProjectBuild | undefined): string[] {
    return build ? [`-p:Configuration=${build.configuration}`, ...platformProperty(build.platform)] : [];
}

/**
 * Starts `dotnet msbuild` (twice for a multi-targeted project: the items exist per target framework). The same run
 * answers what the project contains and its packages (Central Package Management), so a project is evaluated once.
 */
export const runMsbuild: RunMsbuild = async (projectPath, build) => {
    const run = async (...extra: string[]) => (await execFileAsync('dotnet',
        ['msbuild', projectPath, '-nologo', `-getItem:${[...ITEM_TYPES, ...PACKAGE_ITEM_TYPES, FRAMEWORK_ITEM_TYPE].join(',')}`,
            `-getProperty:${['TargetFramework', 'TargetFrameworks', ...PACKAGE_PROPERTIES].join(',')}`, ...configurationProperties(build), ...extra, ...BACKGROUND_MSBUILD_ARGS],
        { cwd: path.dirname(projectPath), timeout: 120000, maxBuffer: 64 * 1024 * 1024 })).stdout;
    const stdout = await run();
    // A multi-targeted project has its items only per target framework
    const framework = crossTargetingFramework(stdout);
    return framework ? run(`-p:TargetFramework=${framework}`) : stdout;
};

/**
 * After a failed evaluation (a timeout, a half-saved project file) the next attempts wait this long: the project
 * retries by itself after each delay, and after the last one only when the next evaluation is asked for (a folder
 * of it is expanded, the project or a props file changes).
 */
export const RETRY_DELAYS_MS: readonly number[] = [5_000, 30_000, 120_000];

/** `SHINOBI_RETRY_DELAY_SCALE` shortens the delays for the automated checks (0.05: 0.25 s, 1.5 s, 6 s); unset or invalid: 1 */
const RETRY_DELAY_SCALE = (() => {
    const scale = Number(process.env.SHINOBI_RETRY_DELAY_SCALE);
    return scale > 0 && scale <= 1 ? scale : 1;
})();

/** What one MSBuild run gave: undefined parts were not in the output (or MSBuild failed) */
interface Evaluation {
    readonly items?: ProjectItems;
    readonly packages?: ProjectPackages;
    /** When the run started (ms since the epoch) */
    readonly startedAt: number;
}

/**
 * What each project contains according to MSBuild (globs, `Remove`, `DefaultItemExcludes`, `Link`, props files).
 * Evaluating starts a process, so results are cached until the project file or a props file changes. After a
 * change the last result stays available (stale-while-revalidate) until the new evaluation lands, so the tree
 * does not fall back to the plain disk listing meanwhile.
 *
 * Items and packages can depend on the configuration (`Condition="'$(Configuration)' == 'Debug'"`): with `useBuild`
 * each project is evaluated in the configuration and platform it builds in for the active solution configuration,
 * and every pair has its own result, so switching back shows the earlier one at once. A pair not evaluated yet
 * shows the project's last result until its own lands.
 *
 * At most one MSBuild runs per project and pair: changes while it runs make it run once more when it ends (however
 * many changes came), and only that run's result is published. Across projects at most `maxConcurrent` run at once.
 */
export class ProjectItemsService {
    static readonly instance = new ProjectItemsService();

    // The maps below are keyed by project and configuration (`keyOf`)
    // null: MSBuild failed and there was no earlier result
    private readonly cache = new Map<string, ProjectItems | null>();
    // Results that are outdated: still returned by `get`, but `evaluate` runs MSBuild again
    private readonly stale = new Set<string>();
    private readonly versions = new Map<string, number>();
    private itemVersion = 0;
    // When the MSBuild run behind the cached list started (a later run giving the same list moves it on)
    private readonly evaluated = new Map<string, number>();
    private readonly listeners = new Set<(projectPath: string) => void>();
    // The packages of the same evaluation; an evaluation without them keeps the last ones
    private readonly packageCache = new Map<string, ProjectPackages>();
    private readonly packageVersions = new Map<string, number>();
    private packageVersion = 0;
    // Evaluations whose last run failed: how often in a row, and from when on `evaluate` runs MSBuild again
    private readonly failures = new Map<string, { readonly count: number; readonly retryAt: number }>();
    // Per project: the keys it was evaluated with, and the key of its last items and packages (shown for a pair not evaluated yet)
    private readonly keys = new Map<string, Set<string>>();
    private readonly latestItems = new Map<string, string>();
    private readonly latestPackages = new Map<string, string>();
    // Opening a solution evaluates every project: start at most `maxConcurrent` processes at once
    private readonly flights: SingleFlight<ProjectItems | undefined>;
    private buildOf: (projectPath: string) => ProjectBuild | undefined = () => undefined;

    constructor(
        private readonly run: RunMsbuild = runMsbuild,
        maxConcurrent = Math.max(2, Math.floor(os.cpus().length / 2)),
        private readonly now: () => number = Date.now,
    ) {
        this.flights = new SingleFlight(new ConcurrencyLimit(maxConcurrent));
    }

    /** Evaluates each project in the configuration and platform `buildOf` gives (the active one); without it, MSBuild's default */
    useBuild(buildOf: (projectPath: string) => ProjectBuild | undefined): void {
        this.buildOf = buildOf;
    }

    private keyOf(projectPath: string, build = this.buildOf(projectPath)): string {
        return build ? `${projectPath}|${build.configuration}|${msbuildPlatform(build.platform)}` : projectPath;
    }

    /** The key whose items are shown: the active pair's, else (not evaluated yet, or it failed) the project's last ones */
    private itemsKey(projectPath: string): string {
        const key = this.keyOf(projectPath);
        return this.cache.get(key) ? key : this.latestItems.get(projectPath) ?? key;
    }

    private packagesKey(projectPath: string): string {
        const key = this.keyOf(projectPath);
        return this.packageCache.has(key) ? key : this.latestPackages.get(projectPath) ?? key;
    }

    /** The cached result (possibly outdated while a new evaluation runs), without starting an evaluation */
    get(projectPath: string): ProjectItems | undefined {
        return this.cache.get(this.itemsKey(projectPath)) ?? undefined;
    }

    /**
     * Whether MSBuild could not evaluate the project in the active configuration and there is no earlier list (of it or,
     * shown meanwhile, of another configuration): the tree shows the files on disk
     */
    failed(projectPath: string): boolean {
        return this.cache.get(this.itemsKey(projectPath)) === null;
    }

    /** Changes whenever the result `get` returns changes, to tell whether a tree needs redrawing */
    version(projectPath: string): number {
        return this.versions.get(this.itemsKey(projectPath)) ?? 0;
    }

    /**
     * When the MSBuild run behind the cached list started (ms since the epoch): a file created later may be missing
     * from the list. Undefined while there is no list.
     */
    evaluatedAt(projectPath: string): number | undefined {
        return this.evaluated.get(this.itemsKey(projectPath));
    }

    /** The packages of the last evaluation (possibly outdated while a new one runs), without starting one */
    packages(projectPath: string): ProjectPackages | undefined {
        return this.packageCache.get(this.packagesKey(projectPath));
    }

    /** Changes whenever the result `packages` returns changes */
    packagesVersion(projectPath: string): number {
        return this.packageVersions.get(this.packagesKey(projectPath)) ?? 0;
    }

    /** The packages, after the evaluation running (or started now) for the project */
    async evaluatePackages(projectPath: string): Promise<ProjectPackages | undefined> {
        await this.evaluate(projectPath);
        return this.packages(projectPath);
    }

    /** Whether the last evaluation failed and its retry delay has passed: the next `evaluate` runs MSBuild again */
    retryDue(projectPath: string): boolean {
        const failure = this.failures.get(this.keyOf(projectPath));
        return !!failure && this.now() >= failure.retryAt;
    }

    /**
     * How long until the project should retry its failed evaluation by itself (ms, at least 0); undefined when the
     * last evaluation did not fail, or after the last of `RETRY_DELAYS_MS`
     */
    retryDelay(projectPath: string): number | undefined {
        const failure = this.failures.get(this.keyOf(projectPath));
        if (!failure || failure.count > RETRY_DELAYS_MS.length) {
            return undefined;
        }
        return Math.max(0, failure.retryAt - this.now());
    }

    /** The cached result, or the result of the evaluation running (or started now) for the project */
    evaluate(projectPath: string): Promise<ProjectItems | undefined> {
        const build = this.buildOf(projectPath);
        const key = this.keyOf(projectPath, build);
        if (this.cache.has(key) && !this.stale.has(key) && !this.retryDue(projectPath)) {
            return Promise.resolve(this.get(projectPath));
        }
        const keys = this.keys.get(projectPath) ?? new Set<string>();
        this.keys.set(projectPath, keys.add(key));
        return this.flights.run(key, () => this.evaluateNow(projectPath, build), evaluation => this.publish(projectPath, key, evaluation));
    }

    private async evaluateNow(projectPath: string, build: ProjectBuild | undefined): Promise<Evaluation> {
        const startedAt = this.now();
        // A line at the start and the end of each evaluation (what the automated checks count, on every system)
        log.debug(`Evaluating ${projectPath}${build ? ` (${build.configuration}|${build.platform})` : ''}`);
        try {
            const output = await (build ? this.run(projectPath, build) : this.run(projectPath));
            const items = parseMsbuildItems(output, path.dirname(projectPath));
            if (!items) {
                log.warn(`MSBuild gave no item list for ${projectPath}`);
            }
            return { items, packages: parseMsbuildPackages(output, projectPath), startedAt };
        } catch (error) {
            log.warn(`Could not evaluate the items of ${projectPath}:`, error);
            return { startedAt };
        } finally {
            log.debug(`Evaluated ${projectPath} in ${this.now() - startedAt} ms`);
        }
    }

    private publish(projectPath: string, key: string, { items, packages, startedAt }: Evaluation): ProjectItems | undefined {
        this.stale.delete(key);
        if (items) {
            this.failures.delete(key);
        } else {
            const count = (this.failures.get(key)?.count ?? 0) + 1;
            const delay = RETRY_DELAYS_MS[Math.min(count, RETRY_DELAYS_MS.length) - 1] * RETRY_DELAY_SCALE;
            this.failures.set(key, { count, retryAt: this.now() + delay });
        }
        const previousPackages = this.packageCache.get(key);
        if (packages && (!previousPackages || !packagesEqual(previousPackages, packages))) {
            this.packageCache.set(key, packages);
            this.packageVersions.set(key, ++this.packageVersion);
        }
        if (packages) {
            this.latestPackages.set(projectPath, key);
        }
        const previous = this.cache.get(key);
        if (items) {
            this.evaluated.set(key, startedAt);
            if (!previous || !previous.equals(items)) {
                this.cache.set(key, items);
                this.versions.set(key, ++this.itemVersion);
            }
            this.latestItems.set(projectPath, key);
        } else if (previous) {
            log.warn(`Keeping the previous item list of ${projectPath}`);
        } else {
            // `get` keeps showing the list of another configuration, if there is one
            this.cache.set(key, null);
        }
        for (const listener of [...this.listeners]) {
            try {
                listener(projectPath);
            } catch (error) {
                log.warn(`A listener failed after evaluating ${projectPath}:`, error);
            }
        }
        return this.cache.get(key) ?? this.get(projectPath);
    }

    /** The project changed: the next `evaluate` runs MSBuild again (in every configuration); an evaluation still running runs once more */
    invalidate(projectPath: string): void {
        for (const key of this.keys.get(projectPath) ?? [this.keyOf(projectPath)]) {
            this.stale.add(key);
            this.flights.markDirty(key);
        }
    }

    onDidEvaluate(listener: (projectPath: string) => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }
}
