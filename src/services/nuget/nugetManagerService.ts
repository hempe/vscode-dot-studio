import { logger } from '../../core/logger';
import { sourcePackageIcon, sourcePackageReadme } from './packageAssetsHost';
import { PackageBrowseService } from './packageBrowseService';
import { PackageInstalledService } from './packageInstalledService';
import { PackageSharedService } from './packageSharedService';
import { VersionUtils } from '../shared/versionUtils';
import {
    PackageSearchOptions,
    ProjectInfo,
    BasicInstalledPackage,
    InstalledPackage,
    UpdateablePackage,
    PackageAdvisories,
    LocalNuGetPackage,
    NuGetPackage,
    upgradeNuGetOrgUrl
} from '../../types/nuget';
import { sourceHealth, sourceProblemsFor } from './sourceHealth';
import { advisorySourceArgs, mergeAdvisories, readTargetAdvisories } from './packageAdvisories';
import { SolutionService } from '../solution/solutionService';
import { UnloadedProjects } from '../solution/unloadedProjects';
import { collectTransitivePackages, readPackageGraphs } from './packageGraph';
import { foldTransitiveIntoInstalled } from './transitiveFold';
import { newestAllowed } from './versionRange';
import { projectFileKind } from '../../parsers/projectKind';

const log = logger('NuGetManagerService');

/** What the manager's lists are read with */
export interface NuGetDataOptions {
    /**
     * The feeds' details of the transitive packages (description, authors, versions): one lookup per package, ~100 on a restored
     * solution, which took 16-20 s from nuget.org with an empty cache. false: listed without them (`transitiveDetails` looks them up
     * afterwards), so the lists do not wait for them. Default true.
     */
    readonly transitiveDetails?: boolean;
    /**
     * Called with the lists as the project files and the last restore give them, before any feed is asked (#199): the installed
     * packages with their versions, the transitive ones, no updates yet (those need the feeds). The manager shows them at once, as
     * Visual Studio lists the installed packages, and the feeds' details follow with the complete lists.
     */
    readonly onLocalLists?: (lists: NuGetLists) => void;
}

type GroupedPackage = InstalledPackage & { projects: ProjectInfo[]; versionsInUse: string[] };

/** The lists of the manager (what getSolutionNuGetData and getProjectNuGetData answer, the parts the manager shows) */
export interface NuGetLists {
    readonly projects: ProjectInfo[];
    readonly installedPackages: GroupedPackage[];
    readonly transitivePackages: LocalNuGetPackage[];
    readonly outdatedPackages: (UpdateablePackage & { projects: ProjectInfo[] })[];
    readonly projectPath?: string;
}

/**
 * Unified NuGet Manager Service that orchestrates all NuGet operations
 * This service provides both project-level and solution-level functionality
 */
export class NuGetManagerService {

    // ============ SOLUTION-LEVEL OPERATIONS ============
    /**
     * Get consolidation data from flat package list (works with version conflicts)
     */
    static getConsolidationDataFromFlatPackages(
        flatPackages: (BasicInstalledPackage & { projectInfo: ProjectInfo })[],
        includePrerelease: boolean
    ): { consolidatePackages: LocalNuGetPackage[] } {
        try {
            log.debug(`Getting consolidation data from ${flatPackages.length} flat packages...`);

            // Group packages by ID to find version conflicts
            const packageGroups = new Map<string, (BasicInstalledPackage & { projectInfo: ProjectInfo })[]>();

            for (const pkg of flatPackages) {
                // Versions a project writes per framework differ on purpose (#116): Consolidate leaves that project's references as they are
                if (pkg.frameworkRows) {
                    continue;
                }
                const existingGroup = packageGroups.get(pkg.id) || [];
                existingGroup.push(pkg);
                packageGroups.set(pkg.id, existingGroup);
            }

            log.debug(`Grouped into ${packageGroups.size} unique package IDs`);

            const consolidatePackages: LocalNuGetPackage[] = [];

            // Find packages with multiple versions across projects
            for (const [packageId, packages] of packageGroups.entries()) {
                // Check if there are different versions (an unknown version, '', differs from nothing)
                const versions = new Set(packages.map(p => p.currentVersion).filter(Boolean));

                log.debug(`Package ${packageId}: ${packages.length} instances with versions [${Array.from(versions).join(', ')}]`);

                if (versions.size > 1) {
                    log.debug(`Package ${packageId} needs consolidation: versions ${Array.from(versions).join(', ')}`);

                    // This package needs consolidation
                    const versionGroups = new Map<string, ProjectInfo[]>();

                    // Group by version to get projects per version
                    for (const pkg of packages.filter(p => p.currentVersion)) {
                        const version = pkg.currentVersion;
                        const existingProjects = versionGroups.get(version) || [];
                        if (!existingProjects.find(p => p.path === pkg.projectInfo.path)) {
                            existingProjects.push(pkg.projectInfo);
                        }
                        versionGroups.set(version, existingProjects);
                    }

                    // Create consolidate package for UI
                    const allProjects = Array.from(versionGroups.values()).flat();

                    // Use the highest current version as the "current" version
                    const sortedVersions = Array.from(versions)
                        .filter(VersionUtils.includePrerelease(includePrerelease))
                        .sort((a, b) => VersionUtils.compare(a, b));

                    const consolidatePackage: LocalNuGetPackage = {
                        id: packageId,
                        currentVersion: sortedVersions[0],
                        versions: Array.from(versions),
                        projects: allProjects,
                    };

                    consolidatePackages.push(consolidatePackage);
                }
            }

            log.debug(`Found ${consolidatePackages.length} packages needing consolidation (from ${flatPackages.length} flat packages)`);

            return {
                consolidatePackages
            };

        } catch (error) {
            log.error('Error getting consolidation data from flat packages:', error);
            return {
                consolidatePackages: []
            };
        }
    }

    /**
     * Get comprehensive solution-wide NuGet data for the Package Manager UI
     */
    static async getSolutionNuGetData(solutionPath: string, includePrerelease: boolean, options: NuGetDataOptions = {}) {
        try {
            log.debug(`Getting solution NuGet data for: ${solutionPath}`);

            // Only get projects from active solution - no fallback to expensive dotnet commands
            const allProjects = await PackageInstalledService.getAllProjectsInfoFromActiveSolution();
            if (allProjects.length === 0) {
                log.warn('No projects available from active solution - NuGet data will be empty');
                return {
                    context: 'solution',
                    solutionPath,
                    projects: [],
                    totalPackages: 0,
                    installedPackages: [],
                    outdatedPackages: [],
                    consolidatePackages: [],
                    updateStats: { total: 0, outdated: 0, majorUpdates: 0, hasOutdated: false },
                    lastUpdated: new Date().toISOString()
                };
            }

            if (options.onLocalLists) {
                const local = foldTransitiveIntoInstalled(
                    await this.getGroupedInstalledPackages(solutionPath, false, allProjects, false), await this.getTransitivePackages(allProjects, false));
                options.onLocalLists({ projects: allProjects, installedPackages: local.installed, transitivePackages: local.transitive, outdatedPackages: [] });
            }

            const groupedInstalled = await this.getGroupedInstalledPackages(solutionPath, false, allProjects);
            // A package some project references itself is listed once, as top-level, with what the others get through packages folded in
            const { installed: installedPackages, transitive: transitivePackages } =
                foldTransitiveIntoInstalled(groupedInstalled, await this.getTransitivePackages(allProjects, options.transitiveDetails));

            // Get outdated packages by filtering installed packages (much faster than dotnet list --outdated)
            const outdatedPackages = await this.getGroupedOutdatedPackages(includePrerelease, solutionPath, false, allProjects);
            log.debug(`Found ${outdatedPackages.length} outdated packages`);

            // Get consolidation data from flat package list (before grouping)
            const allProjectsData = await PackageInstalledService.getAllProjectsInfoFromActiveSolution();
            const flatPackageList = allProjectsData.flatMap(project => project.packages.map(pkg => ({
                ...pkg,
                projectInfo: project
            })));
            const { consolidatePackages: rawConsolidatePackages } = this.getConsolidationDataFromFlatPackages(flatPackageList, includePrerelease);

            // Enrich consolidate packages with metadata (like authors, description, etc.)
            const consolidatePackages = await PackageSharedService.enrichWithBrowseMetadata(rawConsolidatePackages);
            log.debug(`Found ${consolidatePackages.length} packages needing consolidation (enriched with metadata)`);

            return {
                context: 'solution',
                solutionPath,
                projects: allProjects,
                totalPackages: installedPackages.length,
                installedPackages,
                transitivePackages,
                outdatedPackages,
                consolidatePackages, // UI-ready format
            };

        } catch (error) {
            log.error('Error getting solution NuGet data:', error);
            throw error;
        }
    }

    /**
     * Get installed packages grouped by package ID with project info and rich metadata
     * Returns the final UI structure directly
     */
    static async getGroupedInstalledPackages(targetPath?: string, isProject: boolean = false, allProjects?: ProjectInfo[], feedDetails = true)
        : Promise<(InstalledPackage & { projects: ProjectInfo[]; versionsInUse: string[] })[]> {
        try {
            // The installed packages (an entry per project), with the feeds' details (`feedDetails`), else as the projects give them
            const installedPackages: (InstalledPackage & Partial<NuGetPackage>)[] = feedDetails
                ? (isProject
                    ? await PackageInstalledService.getProjectPackagesWithMetadata(targetPath!)
                    : await PackageInstalledService.getInstalledPackagesWithMetadata())
                : (isProject
                    ? await PackageInstalledService.getProjectPackagesListed(targetPath!)
                    : (allProjects ?? await PackageInstalledService.getAllProjectsInfoFromActiveSolution()).flatMap(project => project.packages));

            // Group by package ID and create projects array
            const packageMap = new Map<string, (InstalledPackage & { projects: ProjectInfo[]; versionsInUse: string[] })>();

            log.debug(`Grouping ${installedPackages.length} packages for UI`);

            // Count how many packages have metadata
            const packagesWithMetadata = installedPackages.filter(pkg => pkg.description);
            log.debug(`${packagesWithMetadata.length}/${installedPackages.length} packages have metadata`);

            for (const pkg of installedPackages) {
                // Log first package to debug the structure
                if (packageMap.size === 0) {
                    log.debug('Sample package structure:', {
                        id: pkg.id,
                        currentVersion: pkg.currentVersion,
                        description: pkg.description,
                        authors: pkg.authors,
                        projectName: pkg.projectName,
                        hasMetadata: !!pkg.description
                    });
                }

                const existing = packageMap.get(pkg.id);
                const versionInUse = (pkg as { version?: string }).version ?? pkg.currentVersion;
                // A package referenced per framework (#116): each framework's version is in use (Updates looks at every one)
                const inUse = pkg.frameworkRows ? pkg.frameworkRows.flatMap(row => row.version ? [row.version] : []) : versionInUse ? [versionInUse] : [];

                if (existing) {
                    for (const version of inUse.filter(version => !existing.versionsInUse.includes(version))) {
                        existing.versionsInUse.push(version);
                    }
                    // Add project info to existing package
                    if (pkg.projectName) {
                        // Find the full project info from allProjects
                        const fullProjectInfo = allProjects?.find(proj => proj.name === pkg.projectName);
                        if (fullProjectInfo && !existing.projects.find((p: any) => p.path === fullProjectInfo.path)) {
                            existing.projects.push(fullProjectInfo);
                        }
                    }
                } else {
                    // First time seeing this package
                    const fullProjectInfo = pkg.projectName ? allProjects?.find(proj => proj.name === pkg.projectName) : null;
                    packageMap.set(pkg.id, {
                        ...pkg,
                        // currentVersion is already correct from pkg.currentVersion
                        versionsInUse: [...new Set(inUse)],
                        projects: fullProjectInfo ? [fullProjectInfo] : []
                    });
                }
            }

            return Array.from(packageMap.values());

        } catch (error) {
            log.error('Error getting grouped installed packages:', error);
            return [];
        }
    }

    /**
     * Get outdated packages by filtering installed packages that have newer versions available
     * Much faster than running dotnet list --outdated commands
     */
    static async getGroupedOutdatedPackages(
        includePrerelease: boolean,
        targetPath?: string,
        isProject: boolean = false,
        allProjects?: ProjectInfo[])
        : Promise<(UpdateablePackage & { projects: ProjectInfo[] })[]> {
        try {
            // Get installed packages with metadata (which includes latestVersion)
            const installedPackages = isProject
                ? await this.getGroupedInstalledPackages(targetPath!, true, allProjects)
                : await this.getGroupedInstalledPackages(targetPath, false, allProjects);

            log.debug(`Filtering ${installedPackages.length} installed packages for updates...`);

            // Filter packages that have newer versions available
            const outdatedPackages: (UpdateablePackage & { projects: ProjectInfo[] })[] = [];

            for (const pkg of installedPackages) {
                // Each version written for the package (one per project, at most): as in Visual Studio an exact one ([4.1.0]) gets no update
                // and a range only a version inside it. Only a known version older than that: an unknown one ('') is not outdated, nor a newer one
                const written = pkg.versionsInUse.length > 0 ? pkg.versionsInUse : [pkg.currentVersion];
                if (written.some(version => VersionUtils.isOutdated(version, newestAllowed(version, pkg.versions, includePrerelease)))) {
                    outdatedPackages.push(pkg as UpdateablePackage & { projects: ProjectInfo[] });
                }
            }

            log.debug(`Found ${outdatedPackages.length} outdated packages (filtered from ${installedPackages.length} installed)`);

            return outdatedPackages;

        } catch (error) {
            log.error('Error filtering outdated packages:', error);
            return [];
        }
    }

    /** The packages of a project with a newer stable version and that version: the Updates tab's answer, for the tree's notes */
    static async outdatedForTree(projectPath: string): Promise<{ id: string; latest: string }[]> {
        const outdated = await this.getGroupedOutdatedPackages(false, projectPath, true);
        return outdated.flatMap(pkg => {
            // The same rule as the underline of an outdated version in a project file, inside the range the project writes
            const latest = newestAllowed(pkg.currentVersion, pkg.versions, false);
            return latest ? [{ id: pkg.id, latest }] : [];
        });
    }

    /**
     * Search packages for solution-wide installation
     */
    /** The enabled package sources, for the source dropdown of Browse */
    static async getEnabledSources(): Promise<{ name: string }[]> {
        return (await PackageBrowseService.getPackageSources()).filter(source => source.enabled).map(source => ({ name: source.name }));
    }

    /**
     * Whether nuget.org is one of the enabled sources. Icons and READMEs are read from nuget.org by package id, so
     * without it a private package's id is not sent there (and a public package of the same id shows nothing of it)
     */
    // The vulnerabilities and deprecations of the last complete read, by manager (in memory): they take minutes on a big solution, so
    // a manager that opens, or refreshes, shows these at once while the new ones are read; a read that failed does not replace them
    private static readonly advisoryCache = new Map<string, PackageAdvisories>();
    private static readonly advisoryRuns = new Map<string, Promise<PackageAdvisories>>();

    /** The advisories of the last complete read of this manager, if there was one */
    static getCachedAdvisories(context: { type: 'project' | 'solution'; target: string }): PackageAdvisories | undefined {
        return this.advisoryCache.get(`${context.type}|${context.target}`);
    }

    /** The vulnerabilities and deprecations of the packages of a project, or of every loaded project of the solution (one read at a time per manager) */
    static getAdvisories(context: { type: 'project' | 'solution'; target: string }): Promise<PackageAdvisories> {
        const key = `${context.type}|${context.target}`;
        const running = this.advisoryRuns.get(key);
        if (running) {
            return running;
        }
        const run = this.readAdvisories(context).then(({ advisories, complete }) => {
            if (complete) {
                this.advisoryCache.set(key, advisories);
                return advisories;
            }
            // Some list failed (no network, a feed that said no): what was known stays, rather than nothing
            return this.advisoryCache.get(key) ?? advisories;
        }).finally(() => { this.advisoryRuns.delete(key); });
        this.advisoryRuns.set(key, run);
        for (const started of [...(this.advisoryWaiters.get(key) ?? [])]) {
            started({ run });
        }
        return run;
    }

    /** Who waits for the next advisory read of a manager to start (advisoryReadSettled) */
    private static readonly advisoryWaiters = new Map<string, Set<(started: { run: Promise<PackageAdvisories> }) => void>>();

    /**
     * Resolves when the advisory read of this manager that runs now, or that starts within `startWithin` ms (the manager asks for it
     * 0.8 s after the lists), has ended, and at the latest after `atMost` ms. The feeds' details of the transitive packages wait for it:
     * ~100 lookups from nuget.org beside `dotnet list package --vulnerable/--deprecated`, which also reads from the feeds, could hold up
     * the vulnerable and deprecated labels, which matter more than the descriptions of packages the projects do not reference themselves.
     */
    static async advisoryReadSettled(context: { type: 'project' | 'solution'; target: string }, startWithin = 3000, atMost = 30000): Promise<void> {
        const key = `${context.type}|${context.target}`;
        const timers: ReturnType<typeof setTimeout>[] = [];
        const after = <T>(ms: number, value: T) => new Promise<T>(resolve => { timers.push(setTimeout(() => resolve(value), ms)); });
        const deadline = after(atMost, undefined);
        // In an object: a promise resolved with a promise would wait for that one
        let started: ((started: { run: Promise<PackageAdvisories> }) => void) | undefined;
        try {
            const running = this.advisoryRuns.get(key);
            const run = running ?? (await Promise.race([
                new Promise<{ run: Promise<PackageAdvisories> }>(resolve => {
                    started = resolve;
                    const waiters = this.advisoryWaiters.get(key) ?? new Set();
                    waiters.add(resolve);
                    this.advisoryWaiters.set(key, waiters);
                }),
                after(startWithin, undefined),
                deadline,
            ]))?.run;
            if (run) {
                await Promise.race([run.then(() => undefined, () => undefined), deadline]);
            }
        } finally {
            const waiters = this.advisoryWaiters.get(key);
            if (started && waiters) {
                waiters.delete(started);
                if (waiters.size === 0) {
                    this.advisoryWaiters.delete(key);
                }
            }
            timers.forEach(clearTimeout);
        }
    }

    private static async readAdvisories(context: { type: 'project' | 'solution'; target: string }): Promise<{ advisories: PackageAdvisories; complete: boolean }> {
        const solution = SolutionService.getActiveSolution();
        const sourceArgs = advisorySourceArgs(await PackageBrowseService.getPackageSources().catch(() => []));
        // The solution in one go: two dotnet processes read the feeds once, instead of two for each of its projects
        if (context.type === 'solution' && solution?.solutionPath) {
            const whole = await readTargetAdvisories(solution.solutionPath, sourceArgs, 600000);
            if (whole.complete) {
                return whole;
            }
        }
        const projects = context.type === 'project'
            ? [context.target]
            : [...(solution?.projects.keys() ?? [])].filter(project => projectFileKind(project) === 'dotnet' && !UnloadedProjects.isUnloaded(solution!.solutionPath, project));
        const all: PackageAdvisories[] = [];
        let complete = true;
        // A few at a time: each is two dotnet processes that ask the feeds
        for (let i = 0; i < projects.length; i += 3) {
            const read = await Promise.all(projects.slice(i, i + 3).map(project => readTargetAdvisories(project, sourceArgs)));
            all.push(...read.map(entry => entry.advisories));
            complete &&= read.every(entry => entry.complete);
        }
        return { advisories: mergeAdvisories(all), complete };
    }

    /** The enabled sources whose last request failed, with the reason in words (the manager's note above its lists) */
    static async sourceProblems(): Promise<{ source: string; problem: string }[]> {
        return sourceProblemsFor(await PackageBrowseService.getPackageSources(), sourceHealth.problems(), upgradeNuGetOrgUrl);
    }

    /** The icon of a package version from the source it was found on (`sourceName`: the one a search result names): an address, a `data:` URL or null */
    static packageIcon(packageId: string, version: string, sourceName?: string): Promise<string | null> {
        return sourcePackageIcon(packageId, version, sourceName);
    }

    /** The README of a package version from the source it was found on: nuget.org's address, a `data:` URL of its text, or null */
    static packageReadme(packageId: string, version: string, sourceName?: string): Promise<string | null> {
        return sourcePackageReadme(packageId, version, sourceName);
    }

    static async searchPackages(query: string, options?: Partial<PackageSearchOptions>) {
        return PackageBrowseService.searchPackages({
            query,
            take: options?.take || 20,
            skip: options?.skip || 0,
            source: options?.source
        });
    }

    // ============ PROJECT-LEVEL OPERATIONS ============

    /**
     * Get comprehensive project-specific NuGet data for the Package Manager UI
     */
    static async getProjectNuGetData(projectPath: string, includePrerelease: boolean, options: NuGetDataOptions = {}) {
        try {
            log.debug(`Getting project NuGet data for: ${projectPath}`);

            // First get project info
            const projectInfo = await PackageInstalledService.getProjectInfo(projectPath);
            const allProjects = projectInfo ? [projectInfo] : []; // Handle potential null

            if (options.onLocalLists) {
                const [installed, transitive] = await Promise.all([
                    this.getGroupedInstalledPackages(projectPath, true, allProjects, false),
                    this.getTransitivePackages(allProjects, false).then(packages => packages.filter(pkg => pkg.projects.length > 0)),
                ]);
                options.onLocalLists({ projects: allProjects, installedPackages: installed, transitivePackages: transitive, outdatedPackages: [], projectPath });
            }

            const [
                installedPackages,
                outdatedPackages,
                transitivePackages
            ] = await Promise.all([
                this.getGroupedInstalledPackages(projectPath, true, allProjects),
                this.getGroupedOutdatedPackages(includePrerelease, projectPath, true, allProjects),
                // Not folded into the installed ones as in the solution's manager: an entry without a project is a package the project
                // references itself (for one framework) in the version it gets through others (for another), a top-level package only
                this.getTransitivePackages(allProjects, options.transitiveDetails).then(packages => packages.filter(pkg => pkg.projects.length > 0))
            ]);

            return {
                context: 'project',
                projectPath,
                projectInfo,
                projects: allProjects, // Add projects array for frontend compatibility
                installedPackages,
                outdatedPackages,
                transitivePackages,
                totalPackages: installedPackages.length,
                updatesAvailable: outdatedPackages.length,
                lastUpdated: new Date().toISOString()
            };

        } catch (error) {
            log.error('Error getting project NuGet data:', error);
            throw error;
        }
    }

    /**
     * The packages the projects only get through other packages (Visual Studio's "Transitive packages"),
     * from their last restore, with the same metadata as the installed ones (`details` false: without it, see NuGetDataOptions)
     */
    static async getTransitivePackages(projects: ProjectInfo[], details = true) {
        // Every framework of every project: a package (a vulnerable one) may exist for one of them only
        const graphs = projects.flatMap(project => readPackageGraphs(project.path).map(graph => ({ project, graph })));
        const transitive = collectTransitivePackages(graphs);
        return details ? PackageSharedService.enrichWithBrowseMetadata(transitive) : transitive;
    }

    /** The feeds' details of transitive packages listed without them (`transitiveDetails: false`) */
    static transitiveDetails<T extends { id: string }>(packages: readonly T[]) {
        return PackageSharedService.enrichWithBrowseMetadata([...packages]);
    }

}