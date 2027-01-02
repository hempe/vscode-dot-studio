import * as path from 'path';
import { execDotnet } from './dotnetCli';
import * as fs from 'fs';
import { logger } from '../../core/logger';
import { BasicInstalledPackage, InstalledPackage, ProjectInfo, NuGetPackage } from '../../types/nuget';
import { PackageSharedService } from './packageSharedService';
import { SolutionService } from '../solution/solutionService';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { ProjectPackages } from './centralPackages';
import { projectFileKind } from '../../parsers/projectKind';
import { LookupCache } from './lookupCache';
import { frameworkRows, referencedIds } from './frameworkPackageReferences';
import { parseTargetFrameworks } from '../../parsers/targetFrameworks';
import { untilNoPackageCommand } from './terminalPackageCommands';

const log = logger('PackageInstalledService');

/** Marks the packages `dotnet list` reports with where their versions come from (central, override, global) */
export function withVersionSources(packages: BasicInstalledPackage[], evaluated: ProjectPackages | undefined): BasicInstalledPackage[] {
    if (!evaluated) {
        return packages;
    }
    const byId = new Map(evaluated.references.map(reference => [reference.id.toLowerCase(), reference]));
    return packages.map(pkg => {
        const reference = byId.get(pkg.id.toLowerCase());
        // The version MSBuild gives a top-level reference: `dotnet list` names the PackageVersion of a Directory.Packages.props
        // also for a project that turned CPM off (Version="[8.0.0]" listed as 8.1.0)
        return reference ? {
            ...pkg, versionSource: reference.source,
            ...(!pkg.transitivePackage && reference.version ? { currentVersion: reference.version } : {}),
            ...(reference.versionFile ? { versionFile: reference.versionFile } : {}),
            ...(reference.inherited ? { inherited: true as const } : {}),
        } : pkg;
    });
}

/**
 * A multi-targeted project's packages with the ones it references per framework (#116): MSBuild evaluated the project for its first
 * framework, and `dotnet list package` names a package once per framework; such a package becomes one entry with its framework rows
 * (the version shown: its first framework's that has one). A package only a later framework references gets its entry here.
 * Unchanged for one framework or under Central Package Management (the version is the central one for every framework).
 */
export function withFrameworkRows(
    packages: BasicInstalledPackage[], project: { path: string; name: string; frameworks: readonly string[]; content: string; centrallyManaged?: boolean },
): BasicInstalledPackage[] {
    if (project.frameworks.length < 2 || project.centrallyManaged) {
        return packages;
    }
    let result = [...packages];
    for (const id of referencedIds(project.content)) {
        const own = (pkg: BasicInstalledPackage) => !pkg.transitivePackage && pkg.id.toLowerCase() === id.toLowerCase();
        const first = result.find(own);
        const rows = first?.inherited ? undefined : frameworkRows(project.content, id, project.frameworks);
        if (!rows) {
            continue;
        }
        const version = rows.find(row => row.version)!.version!;
        const entry: BasicInstalledPackage = first
            ? { ...first, currentVersion: version, frameworkRows: rows }
            : { id, currentVersion: version, projectPath: project.path, projectName: project.name, versionSource: 'project', versionFile: project.path, frameworkRows: rows };
        // One entry in the place of the first one (`dotnet list package` has one per framework)
        const at = first ? result.indexOf(first) : result.length;
        result = result.flatMap((pkg, index) => index === at ? [entry] : own(pkg) ? [] : [pkg]);
        if (!first) {
            result.push(entry);
        }
    }
    return result;
}

/**
 * Service for managing installed NuGet packages using dotnet CLI
 * Handles listing, analyzing, and getting details about installed packages
 */
/** How long the answer of one `dotnet list package` is shared with the callers that ask for the same project again */
const LIST_SHARE_MS = 3000;

export class PackageInstalledService {
    /**
     * Get installed packages with rich metadata for UI display
     * This uses the same metadata enrichment as browse packages
     * @deprecated Use getAllProjectsInfoFromActiveSolution() instead for better performance
     */
    static async getInstalledPackagesWithMetadata(): Promise<(InstalledPackage & Partial<NuGetPackage>)[]> {
        // Use active solution for much better performance
        const allProjects = await this.getAllProjectsInfoFromActiveSolution();
        const basicPackages = allProjects.flatMap(project => project.packages);
        return await PackageSharedService.enrichWithBrowseMetadata(basicPackages);
    }

    /**
     * Get installed packages for a specific project
     */
    static async getProjectPackages(projectPath: string): Promise<BasicInstalledPackage[]> {
        // Opening the manager asks several times in a row; one `dotnet list package` answers them while nothing changed
        const key = [projectPath, ...['', path.join('obj', 'project.assets.json')].map(file => {
            try {
                return fs.statSync(path.join(path.dirname(projectPath), file || path.basename(projectPath))).mtimeMs;
            } catch {
                return 0;
            }
        })].join('|');
        return (await this.listRuns.get(key, () => this.listProjectPackages(projectPath)))!;
    }

    /** By project and the times its file and its restore output last changed: an answer is shared for a moment, a failed run not at all */
    private static readonly listRuns = new LookupCache<BasicInstalledPackage[]>(undefined, { foundMs: LIST_SHARE_MS, failedMs: 0, failed: () => false, rejections: 'throw', maxEntries: 50 });

    private static async listProjectPackages(projectPath: string): Promise<BasicInstalledPackage[]> {
        try {
            // Determine the working directory - use the project's directory or solution directory
            const workingDir = path.dirname(projectPath);
            const absoluteProjectPath = path.resolve(projectPath);

            // Use relative path if the project is in the working directory, otherwise use absolute path
            const projectArg = path.relative(workingDir, absoluteProjectPath) || absoluteProjectPath;

            const args = ['list', projectArg, 'package', '--format', 'json'];
            log.debug(`Getting packages for project: dotnet ${args.join(' ')} (cwd: ${workingDir})`);

            // Not while a terminal's dotnet add/remove package writes a project file (#226)
            await untilNoPackageCommand();
            const { stdout, stderr } = await execDotnet(args, { cwd: workingDir, timeout: 15000 });

            if (stderr && !stderr.includes('warn')) {
                log.warn('dotnet list package stderr:', stderr);
            }

            if (!stdout || !stdout.trim()) {
                log.warn(`No output from dotnet list package for ${projectPath}`);
                return [];
            }

            const allPackages = this.parseInstalledPackages(stdout);
            return allPackages.filter(pkg =>
                pkg.projectPath === projectPath ||
                pkg.projectPath === absoluteProjectPath ||
                path.resolve(pkg.projectPath) === absoluteProjectPath
            );

        } catch (error) {
            // Provide more detailed error information
            const errorMessage = error instanceof Error ? error.message : String(error);
            log.error(`Error getting packages for project ${projectPath}: ${errorMessage}`);

            // Try to provide helpful debugging info
            if (errorMessage.includes('Command failed')) {
                log.error(`Project path: ${projectPath}`);
                log.error(`Project exists: ${fs.existsSync(projectPath)}`);
                log.error(`Working directory: ${path.dirname(projectPath)}`);
            }

            // Fallback: try to get packages from active solution
            try {
                log.debug(`Attempting fallback: getting packages from active solution for ${projectPath}`);
                const allProjects = await this.getAllProjectsInfoFromActiveSolution();
                const project = allProjects.find(p =>
                    p.path === projectPath ||
                    path.resolve(p.path) === path.resolve(projectPath)
                );
                if (project) {
                    log.debug(`Fallback found ${project.packages.length} packages for project`);
                    return project.packages;
                }
            } catch (fallbackError) {
                log.warn('Fallback also failed:', fallbackError);
            }

            return [];
        }
    }

    /**
     * Get installed packages for a specific project with rich metadata for UI display
     * This uses the same metadata enrichment as browse packages
     */
    static async getProjectPackagesWithMetadata(projectPath: string): Promise<(InstalledPackage & Partial<NuGetPackage>)[]> {
        return PackageSharedService.enrichWithBrowseMetadata(await this.getProjectPackagesListed(projectPath));
    }

    /** The packages of a project as it and its last restore give them (versions, where they come from), without asking a feed */
    static async getProjectPackagesListed(projectPath: string): Promise<BasicInstalledPackage[]> {
        const [listed, evaluated] = await Promise.all([this.getProjectPackages(projectPath), ProjectItemsService.instance.evaluatePackages(projectPath)]);
        return this.withRowsOf(projectPath, path.basename(projectPath, path.extname(projectPath)), withVersionSources(listed, evaluated), evaluated?.centrallyManaged);
    }

    /** `withFrameworkRows` with the project file read and its frameworks (the solution's project, else the file's) */
    private static async withRowsOf(projectPath: string, name: string, packages: BasicInstalledPackage[], centrallyManaged: boolean | undefined): Promise<BasicInstalledPackage[]> {
        try {
            const content = await fs.promises.readFile(projectPath, 'utf8');
            const frameworks = SolutionService.getActiveSolution()?.getProject(projectPath)?.frameworks ?? await parseTargetFrameworks(content).catch(() => []);
            return withFrameworkRows(packages, { path: projectPath, name, frameworks, content, centrallyManaged });
        } catch {
            return packages;
        }
    }

    /**
     * Get all projects info using active solution (faster alternative to dotnet list commands)
     * Waits indefinitely for active solution to be available (no timeout due to VS Code startup overhead)
     */
    static async getAllProjectsInfoFromActiveSolution(): Promise<ProjectInfo[]> {
        const startTime = Date.now();

        try {
            // Wait for active solution to be available (no timeout - VS Code startup can be slow)
            let activeSolution = SolutionService.getActiveSolution();
            let waitTime = 0;
            const pollInterval = 500; // Increased to 500ms to reduce CPU usage

            // Debug: Log initial state
            log.debug(`Initial check - activeSolution: ${activeSolution ? 'exists' : 'null'}, initialized: ${activeSolution?.isInitialized ? 'yes' : 'no'}`);
            if (activeSolution) {
                log.debug(`Solution path: ${activeSolution.solutionPath}, projects count: ${activeSolution.projects.size}`);
            }

            while (!activeSolution || !activeSolution.isInitialized) {
                if (waitTime % 5000 === 0) { // Log every 5 seconds instead of every poll
                    log.debug(`Waiting for active solution to initialize... (${waitTime}ms elapsed)`);
                    log.debug(`Current state - activeSolution: ${activeSolution ? 'exists' : 'null'}, initialized: ${activeSolution?.isInitialized ? 'yes' : 'no'}`);
                }
                await new Promise(resolve => setTimeout(resolve, pollInterval));
                waitTime += pollInterval;
                activeSolution = SolutionService.getActiveSolution();
            }

            log.debug('Getting project info from active solution...');

            const projectInfos: ProjectInfo[] = [];
            // NuGet's projects: C#, Visual Basic and F# (a JavaScript or SQL project is not one)
            const projects = Array.from(activeSolution.projects.values()).filter(project => projectFileKind(project.projectPath) === 'dotnet');
            // Versions come from MSBuild (Directory.Packages.props, VersionOverride, global packages): one evaluation
            // per project, usually done already for the tree (unloaded projects are skipped)
            await Promise.all(projects.map(project => project.evaluateItems()));

            log.debug(`Processing ${projects.length} projects from active solution...`);

            for (const project of projects) {
                try {
                    // Convert Project dependencies to BasicInstalledPackage format
                    // Filter out ProjectReferences - only include actual NuGet packages (PackageReference)
                    const packages: BasicInstalledPackage[] = project.dependencies
                        .filter(dep => dep.type === 'PackageReference') // Only include NuGet packages, not project references
                        .map(dep => ({
                            id: dep.name,
                            // '' when no version is known (no evaluation and none in the project file): never outdated
                            currentVersion: dep.version ?? '',
                            projectPath: project.projectPath,
                            projectName: project.name,
                            ...(dep.versionSource ? { versionSource: dep.versionSource } : {}),
                            ...(dep.versionFile ? { versionFile: dep.versionFile } : {}),
                            ...(dep.inherited ? { inherited: true as const } : {}),
                        }));

                    const projectInfo: ProjectInfo = {
                        name: project.name,
                        path: project.projectPath,
                        framework: project.frameworks[0] || 'Unknown',
                        packages: project.frameworks.length > 1
                            ? await this.withRowsOf(project.projectPath, project.name, packages, ProjectItemsService.instance.packages(project.projectPath)?.centrallyManaged)
                            : packages
                    };

                    projectInfos.push(projectInfo);
                    log.debug(`✓ ${project.name}: ${packages.length} packages`);

                } catch (error) {
                    log.error(`Error processing project ${project.name}:`, error);
                }
            }

            const duration = Date.now() - startTime;
            log.debug(`Completed processing ${projects.length} projects from active solution in ${duration}ms (${projectInfos.length} successful)`);

            return projectInfos;

        } catch (error) {
            log.error('Error getting projects from active solution:', error);
            return [];
        }
    }

    /**
     * Get detailed project information including packages and frameworks
     */
    static async getProjectInfo(projectPath: string): Promise<ProjectInfo | null> {
        try {
            const projectName = path.basename(projectPath, path.extname(projectPath));
            const [listed, evaluated] = await Promise.all([
                this.getProjectPackages(projectPath),
                ProjectItemsService.instance.evaluatePackages(projectPath),
            ]);
            const packages = await this.withRowsOf(projectPath, projectName, withVersionSources(listed, evaluated), evaluated?.centrallyManaged);

            // Get target framework info
            const framework = await this.getProjectFramework(projectPath);

            return {
                name: projectName,
                path: projectPath,
                framework: framework || 'Unknown',
                packages
            };

        } catch (error) {
            log.error(`Error getting project info for ${projectPath}:`, error);
            return null;
        }
    }

    /**
     * Parse the JSON output from dotnet list package command
     */
    private static parseInstalledPackages(stdout: string): BasicInstalledPackage[] {
        try {
            if (!stdout.trim()) {
                return [];
            }

            const data = JSON.parse(stdout);
            const packages: BasicInstalledPackage[] = [];

            // Handle the structure from dotnet list package --format json
            if (data.projects && Array.isArray(data.projects)) {
                for (const project of data.projects) {
                    const projectPath = project.path || '';
                    const projectName = path.basename(projectPath, path.extname(projectPath));

                    if (project.frameworks && Array.isArray(project.frameworks)) {
                        for (const framework of project.frameworks) {
                            if (framework.topLevelPackages && Array.isArray(framework.topLevelPackages)) {
                                for (const pkg of framework.topLevelPackages) {
                                    // Skip auto-referenced packages (like NETStandard.Library) as they're not explicitly installed
                                    if (pkg.autoReferenced) {
                                        continue;
                                    }

                                    packages.push({
                                        id: pkg.id,
                                        currentVersion: pkg.requestedVersion || pkg.resolvedVersion || '',
                                        projectPath,
                                        projectName,
                                        resolved: pkg.resolvedVersion,
                                        autoReferenced: pkg.autoReferenced || false,
                                        transitivePackage: false
                                    });
                                }
                            }

                            if (framework.transitivePackages && Array.isArray(framework.transitivePackages)) {
                                for (const pkg of framework.transitivePackages) {
                                    packages.push({
                                        id: pkg.id,
                                        currentVersion: pkg.resolvedVersion || '',
                                        projectPath,
                                        projectName,
                                        resolved: pkg.resolvedVersion,
                                        autoReferenced: false,
                                        transitivePackage: true
                                    });
                                }
                            }
                        }
                    }
                }
            }

            return packages;

        } catch (error) {
            log.error('Error parsing installed packages:', error);
            return [];
        }
    }

    /**
     * Get target framework for a project
     */
    private static async getProjectFramework(projectPath: string): Promise<string | null> {
        try {
            // Read the project file to get target framework
            // For now, use a simple approach
            let stdout: string;
            try {
                ({ stdout } = await execDotnet(['list', projectPath, 'package', '--framework', 'net8.0', '--format', 'json'], { timeout: 10000 }));
            } catch {
                // A project without net8.0: all frameworks
                ({ stdout } = await execDotnet(['list', projectPath, 'package', '--format', 'json'], { timeout: 10000 }));
            }
            const data = JSON.parse(stdout);

            if (data.projects && data.projects.length > 0 && data.projects[0].frameworks) {
                const frameworks = data.projects[0].frameworks;
                if (frameworks.length > 0) {
                    return frameworks[0].framework || null;
                }
            }

            return null;

        } catch (error) {
            log.debug(`Could not determine framework for ${projectPath}`);
            return null;
        }
    }
}