import * as vscode from 'vscode';
import { Settings } from '../../../services/shared/settings';
import { addSource, listManagedSources, removeSource, setSourceEnabled, sourceProblem } from '../../../services/nuget/sourceManagement';
import { NuGetDataOptions, NuGetLists, NuGetManagerService } from '../../../services/nuget/nugetManagerService';
import { PackageBrowseService } from '../../../services/nuget/packageBrowseService';
import { SolutionService } from '../../../services/solution/solutionService';
import { logger } from '../../../core/logger';
import { InstalledPackage, LocalNuGetPackage } from '../../../types/nuget';
import { sendToNuGetUi } from '../post';
import { changePackageVersions, consolidatePackages, uninstallPackages } from '../../../services/nuget/centralPackageOperations';
import { NuGetSourcesCmd, BulkConsolidatePackagesCmd, BulkUpdatePackagesCmd, InstallPackageCmd, SearchPackagesCmd, UnInstallPackageCmd } from '../../../types/nugetManager';
import { NuGetViewData } from '../../../types/nugetManager';
import { VersionUtils } from '../../../services/shared/versionUtils';
import { isBlockedVersion, newestAllowed } from '../../../services/nuget/versionRange';
import { newestWithin } from '../../../services/nuget/updateSize';
import { solutionWorkspaceFolder } from '../../../services/solution/workspaceFolders';
import { t } from '../../../core/i18n';
import { errorReason } from '../../../core/errorReason';

const log = logger('nugetMessageHandlers');

/** Why the failed results failed, each reason once ('' when none says): the message names the feed that did not answer instead of "Check logs" */
/** The operation running in each manager (one at a time: the manager is busy meanwhile), for its Cancel button (#198) */
const runningOperations = new WeakMap<object, AbortController>();

/** The manager's Cancel: ends the install, update, uninstall or consolidation it runs (the progress notification's Cancel does the same) */
export function cancelOperation(webview: object): void {
    const running = runningOperations.get(webview);
    if (running) {
        log.info('Cancel of the running package operation');
        running.abort();
    }
}

/**
 * Runs a package operation with a progress notification that has Cancel (#198), as Visual Studio's: Cancel (there or in the manager)
 * ends dotnet with the processes it started, and the operation puts the files it changed back
 */
async function withCancel<T>(webview: object, title: string, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    runningOperations.set(webview, controller);
    try {
        return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, async (_progress, token) => {
            const subscription = token?.onCancellationRequested(() => controller.abort());
            try {
                return await task(controller.signal);
            } finally {
                subscription?.dispose();
            }
        });
    } finally {
        if (runningOperations.get(webview) === controller) {
            runningOperations.delete(webview);
        }
    }
}

export function failureReasons(failed: readonly { message?: string }[]): string {
    return [...new Set(failed.map(result => result.message?.trim()).filter((message): message is string => !!message))].join(' ');
}


/** The manager needs the solution: when the workspace has one that is not open yet (the editor restored first), open it */
export async function ensureActiveSolution(): Promise<void> {
    if (SolutionService.getActiveSolution() || !solutionWorkspaceFolder()) {
        return;
    }
    const solution = await SolutionService.discoverAndInitializeSolution();
    if (solution) {
        log.debug(`Active solution initialized: ${solution.solutionPath}`);
    } else {
        log.warn('Failed to initialize active solution');
    }
}

/** What the handlers need from the editor provider: refreshing an open manager */
export interface NuGetHost {
    update(webview: vscode.Webview | null | undefined, context: { type: 'project' | 'solution', target: string }, includePrerelease: boolean): Promise<void>;
}

/** The Sources tab: only with the setting on, whatever the webview asks */
export async function handleSources(message: NuGetSourcesCmd, webview: vscode.Webview): Promise<void> {
    if (!Settings.nugetPackageSources()) {
        return;
    }
    let error: string | undefined;
    try {
        switch (message.type) {
            case 'addSource': {
                const { name, url, location } = message.payload;
                const problem = sourceProblem(name, url, (await listManagedSources()).map(source => source.name));
                if (problem) {
                    error = problem;
                } else {
                    await addSource(name, url, location === 'solution' ? 'solution' : 'user');
                }
                break;
            }
            case 'removeSource': {
                const answer = await vscode.window.showWarningMessage(
                    t('Remove the package source {0}? It is deleted from the NuGet.Config that adds it.', message.payload.name), { modal: true }, t('Remove'));
                if (answer === t('Remove')) {
                    await removeSource(message.payload.name);
                }
                break;
            }
            case 'setSourceEnabled':
                await setSourceEnabled(message.payload.name, message.payload.enabled === true);
                break;
        }
    } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
        log.warn('Package source change failed:', caught);
    }
    sendToNuGetUi(webview, { type: 'packageSources', payload: { sources: await listManagedSources().catch(() => []), error } });
}

/** Browse... on the Sources tab: a folder as the address of a new source (only with the setting) */
export async function pickSourceFolder(webview: vscode.Webview): Promise<void> {
    if (!Settings.nugetPackageSources()) {
        return;
    }
    const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
        title: t('Folder of NuGet packages'), openLabel: t('Use as Package Source'),
    });
    if (picked?.[0]) {
        sendToNuGetUi(webview, { type: 'sourceFolderPicked', payload: { path: picked[0].fsPath } });
    }
}

/** The manager's view of the lists (the installed packages with the version written in the project as `version`) */
function viewData(lists: NuGetLists, isProject: boolean): NuGetViewData {
    return {
        updatesAvailable: lists.outdatedPackages,
        installedPackages: lists.installedPackages?.map(x => ({ ...x, version: x.currentVersion })),
        transitivePackages: lists.transitivePackages,
        // The project's manager names its project (the solution's has none)
        ...(isProject ? { projectPath: lists.projectPath } : {}),
        consolidatePackages: [],
        projects: lists.projects,
        searchResults: [],
    };
}

/**
 * Get NuGet data based on context (project vs solution). `onLocalLists`: called with the lists of the project files before the feeds
 * are asked (#199), in the same form
 */
export async function getNuGetData(
    context: { type: 'project' | 'solution', target: string } | null | undefined,
    includePrerelease: boolean,
    options: Omit<NuGetDataOptions, 'onLocalLists'> & { onLocalLists?: (data: NuGetViewData) => void } = {}): Promise<NuGetViewData> {
    if (!context) {
        return {
            projects: [],
            installedPackages: [],
            updatesAvailable: null,
        };
    }

    try {
        log.debug(`_getNuGetData: ${context.type} ${context.target}`);
        await ensureActiveSolution();
        const { onLocalLists: onLocal, ...rest } = options;
        const serviceOptions: NuGetDataOptions = onLocal ? { ...rest, onLocalLists: lists => onLocal(viewData(lists, context.type === 'project')) } : rest;
        const lists = context.type === 'solution'
            ? await NuGetManagerService.getSolutionNuGetData(context.target, includePrerelease, serviceOptions)
            : await NuGetManagerService.getProjectNuGetData(context.target, includePrerelease, serviceOptions);
        return viewData(lists as NuGetLists, context.type === 'project');
    } catch (error) {
        log.error('Error getting NuGet data:', error);
        return {};
    }
}

export async function handleSearchPackages(message: SearchPackagesCmd, webview: vscode.Webview) {
    try {
        // Extract query from both message formats
        const query = message.payload.query;

        const results = await NuGetManagerService.searchPackages(query, { source: message.payload.source });

        sendToNuGetUi(webview, {
            type: 'searchResults',
            payload: {
                searchResults: results,
                requestId: message.payload.requestId,
            }
        });
    } catch (error) {
        log.error('Error searching packages:', error);
        sendToNuGetUi(webview, {
            type: 'searchResults',
            payload: {
                searchResults: [],
                error: error instanceof Error ? error.message : 'Search failed',
                requestId: message.payload.requestId,
            }
        });
    }
}

export async function handleGetConsolidatePackages(
    webview: vscode.Webview,
    context: { type: 'project' | 'solution', target: string },
    includePrerelease: boolean) {
    try {
        if (context.type === 'solution') {
            // Lazy load consolidation data
            // Only its consolidate list is used: the transitive packages' details from the feeds are not waited for
            const consolidationData = await NuGetManagerService.getSolutionNuGetData(context.target, includePrerelease, { transitiveDetails: false });
            sendToNuGetUi(webview, {
                type: 'consolidatePackages',
                payload: {
                    consolidatePackages: consolidationData.consolidatePackages
                }
            });
        } else {
            sendToNuGetUi(webview, {
                type: 'consolidatePackages',
                payload: {
                    consolidatePackages: []
                }
            });
        }
    } catch (error) {
        log.error('Error getting consolidate packages:', error);
        sendToNuGetUi(webview, {
            type: 'consolidatePackages',
            payload: {
                consolidatePackages: []
            }
        });
    }
}

export async function handleInstallPackage(message: InstallPackageCmd, webview: vscode.Webview, context: { type: 'project' | 'solution', target: string }, host: NuGetHost) {
    try {
        const installData = message.payload;
        const installPackage = installData.package;
        const installProjects = installData.projects || [];
        const installVersion = installData.version;

        if (!installPackage || !installProjects.length) {
            vscode.window.showErrorMessage(t('No projects selected for installation'));
            return;
        }

        log.debug(`Installing package ${installPackage.id} version ${installVersion} to projects:`, installProjects);

        // Central Package Management edits Directory.Packages.props (asking when that reaches other projects);
        // projects without it go through dotnet add package
        const { cancelled, stopped, results } = await withCancel(webview, t('Installing {0}...', installPackage.id), signal => changePackageVersions(
            [{ id: installPackage.id, version: installVersion, projects: installProjects, ...(installData.frameworks ? { frameworks: installData.frameworks } : {}) }],
            installData.versionScope ?? 'shared', undefined, signal
        ));
        if (cancelled) {
            if (stopped) {
                vscode.window.showInformationMessage(t('Installing {0} was cancelled; the project files are as they were.', installPackage.id));
                await host.update(webview, context, message.payload.includePrerelease);
            }
            sendToNuGetUi(webview, { type: 'installComplete', payload: { success: false, packageId: installPackage.id, ...(stopped ? { cancelled: true } : {}) } });
            return;
        }

        // Process results and show appropriate messages (a central edit is one result for all its projects)
        const successful = results.filter(r => r.success);
        const failed = results.filter(r => !r.success);

        if (successful.length > 0) {
            vscode.window.showInformationMessage(failed.length === 0
                ? t('Successfully installed {0}@{1} in {2} project(s)', installPackage.id, installVersion, installProjects.length)
                : t('Installed {0}@{1}, with errors', installPackage.id, installVersion)
            );
        }

        if (failed.length > 0) {
            log.error('Failed installations:', failed);
            const why = failureReasons(failed);
            vscode.window.showErrorMessage(why
                ? t('Failed to install {0} in {1} project(s): {2}', installPackage.id, failed.length, why)
                : t('Failed to install {0} in {1} project(s). Check logs for details.', installPackage.id, failed.length)
            );
        }

        // Refresh the webview
        await host.update(webview, context, message.payload.includePrerelease);

        // Send completion message to clear loading state
        sendToNuGetUi(webview, {
            type: 'installComplete',
            payload: {
                success: successful.length > 0,
                packageId: installPackage.id
            }
        });
    } catch (error) {
        log.error('Error installing package:', error);
        vscode.window.showErrorMessage(t('Failed to install package: {0}', errorReason(error)));
        sendToNuGetUi(webview, {
            type: 'installComplete',
            payload: {
                success: false,
                packageId: message.payload?.package?.id || 'unknown'

            }
        });
    }
}

export async function handleUninstallPackage(message: UnInstallPackageCmd, webview: vscode.Webview, context: { type: 'project' | 'solution', target: string }, host: NuGetHost) {
    try {
        const uninstallData = message.payload;
        const uninstallPackage = uninstallData.package;
        const uninstallProjects = uninstallData.projects || [];

        if (!uninstallPackage || !uninstallProjects.length) {
            vscode.window.showErrorMessage(t('No projects selected for uninstallation'));
            return;
        }

        log.debug(`Uninstalling package ${uninstallPackage.id} from projects:`, uninstallProjects);

        // dotnet remove package per project; a global package is removed or opted out in the props/project files
        const { cancelled, stopped, results } = await withCancel(webview, t('Uninstalling {0}...', uninstallPackage.id),
            signal => uninstallData.frameworks
                ? uninstallPackages(uninstallPackage.id, uninstallProjects, undefined, signal, uninstallData.frameworks)
                : uninstallPackages(uninstallPackage.id, uninstallProjects, undefined, signal));
        if (cancelled) {
            if (stopped) {
                vscode.window.showInformationMessage(t('Uninstalling {0} was cancelled; the project files are as they were.', uninstallPackage.id));
                await host.update(webview, context, message.payload.includePrerelease);
            }
            sendToNuGetUi(webview, { type: 'uninstallComplete', payload: { success: false, packageId: uninstallPackage.id, ...(stopped ? { cancelled: true } : {}) } });
            return;
        }

        // Process results and show appropriate messages
        const successful = results.filter(r => r.success);
        const failed = results.filter(r => !r.success);

        if (successful.length > 0) {
            vscode.window.showInformationMessage(
                t('Successfully uninstalled {0} from {1} project(s)', uninstallPackage.id, successful.length)
            );
        }

        if (failed.length > 0) {
            log.error('Failed uninstallations:', failed);
            const why = failureReasons(failed);
            vscode.window.showErrorMessage(why
                ? t('Failed to uninstall {0} from {1} project(s): {2}', uninstallPackage.id, failed.length, why)
                : t('Failed to uninstall {0} from {1} project(s). Check logs for details.', uninstallPackage.id, failed.length)
            );
        }

        // Refresh the webview
        await host.update(webview, context, message.payload.includePrerelease);

        // Send completion message to clear loading state
        sendToNuGetUi(webview, {
            type: 'uninstallComplete',
            payload: {
                success: successful.length > 0,
                packageId: uninstallPackage.id
            }
        });
    } catch (error) {
        log.error('Error uninstalling package:', error);
        vscode.window.showErrorMessage(t('Failed to uninstall package: {0}', errorReason(error)));
        // Send completion message even on error
        sendToNuGetUi(webview, {
            type: 'uninstallComplete',
            payload: {
                success: false,
                packageId: message.payload?.package?.id || 'unknown'
            }
        });
    }
}

export async function handleBulkUpdatePackages(message: BulkUpdatePackagesCmd, webview: vscode.Webview, context: { type: 'project' | 'solution', target: string }, host: NuGetHost) {
    try {
        // Extract packages from both message formats
        const packages: LocalNuGetPackage[] = message.payload.packages;

        if (!packages || !Array.isArray(packages) || packages.length === 0) {
            vscode.window.showWarningMessage(t('No packages selected for update'));
            return;
        }

        log.debug(`Bulk updating ${packages.length} packages`);

        // One change per package (central versions are edited once, not once per project), one confirmation for all
        // Per project the newest version its reference allows, as Visual Studio offers: none for a blocked one ([3.0.0]), one inside a range
        const changes = packages.flatMap(pkg => {
            const entryIn = (project: { packages?: InstalledPackage[] } | undefined) => project?.packages?.find(installed => installed.id.toLowerCase() === pkg.id.toLowerCase());
            // A project that references the package per framework (#116): each framework's version on its own, so a blocked one stays
            const rowsIn = (projectPath: string) => entryIn(pkg.projects?.find(project => project.path === projectPath))?.frameworkRows;
            const projects = (context.type === 'project'
                ? [{ path: context.target, written: pkg.currentVersion }]
                : (pkg.projects ?? []).map(project => ({ path: project.path, written: entryIn(project)?.currentVersion ?? pkg.currentVersion })))
                .flatMap(({ path: projectPath, written }): { path: string; written: string; frameworks?: string[] }[] => {
                    const rows = rowsIn(projectPath)?.filter(row => row.version);
                    return rows?.length ? rows.map(row => ({ path: projectPath, written: row.version!, frameworks: row.frameworks })) : [{ path: projectPath, written }];
                });
            const byVersion = new Map<string, { paths: string[]; frameworks: Record<string, string[]> }>();
            for (const { path: projectPath, written, frameworks } of projects) {
                // Update Patch / Update Minor (#171): the newest version of at most that size
                const size = message.payload.size;
                const version = size ? newestWithin(written, pkg.versions, message.payload.includePrerelease, size)
                    : newestAllowed(written, pkg.versions, message.payload.includePrerelease);
                // A version not known ('', none sent, a $(property)) is updated to the newest, as before; a known one only when that is newer
                const known = !!written && /^\s*[[(\d]/.test(written);
                if (version && !isBlockedVersion(written) && (!known || VersionUtils.isOutdated(written, version))) {
                    const entry = byVersion.get(version) ?? { paths: [], frameworks: {} };
                    if (!entry.paths.includes(projectPath)) {
                        entry.paths.push(projectPath);
                    }
                    if (frameworks) {
                        entry.frameworks[projectPath] = [...(entry.frameworks[projectPath] ?? []), ...frameworks];
                    }
                    byVersion.set(version, entry);
                }
            }
            return [...byVersion].map(([version, { paths, frameworks }]) => ({
                id: pkg.id, version, projects: paths, ...(Object.keys(frameworks).length > 0 ? { frameworks } : {}),
            }));
        });

        // Show progress notification
        let stoppedRun = false;
        const cancelled = await withCancel(webview, t('Updating {0} package(s)', changes.length), async signal => {
            const { cancelled, stopped, results } = await changePackageVersions(changes, 'shared', undefined, signal);
            stoppedRun = !!stopped;
            if (stopped) {
                vscode.window.showInformationMessage(t('The update was cancelled; the project files are as they were.'));
            }
            if (cancelled) {
                return true;
            }

            const successful = results.filter(r => r.success).length;
            const failed = results.length - successful;
            const why = failureReasons(results.filter(r => !r.success));

            if (failed === 0) {
                vscode.window.showInformationMessage(t('Successfully updated {0} packages', successful));
            } else if (successful === 0) {
                vscode.window.showErrorMessage(why ? t('Failed to update all {0} packages: {1}', failed, why) : t('Failed to update all {0} packages', failed));
            } else {
                vscode.window.showWarningMessage(why ? t('Updated {0} packages, {1} failed: {2}', successful, failed, why) : t('Updated {0} packages, {1} failed', successful, failed));
            }
            return false;
        });

        // The Installed and Updates tabs show the new versions (after Cancel: the versions as they were again)
        if (!cancelled || stoppedRun) {
            await host.update(webview, context, message.payload.includePrerelease);
        }

        // Send completion message to frontend
        sendToNuGetUi(webview, {
            type: 'bulkUpdateComplete',
            payload: {
                success: !cancelled,
                ...(stoppedRun ? { cancelled: true } : {})
            }
        });

    } catch (error) {
        log.error('Error performing bulk package updates:', error);
        vscode.window.showErrorMessage(t('Error updating packages: {0}', error instanceof Error ? error.message : t('Unknown error')));

        // Send failure completion message
        sendToNuGetUi(webview, {
            type: 'bulkUpdateComplete',
            payload: {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            }
        });
    }
}

export async function handleBulkConsolidatePackages(message: BulkConsolidatePackagesCmd, webview: vscode.Webview, context: { type: 'project' | 'solution', target: string }, host: NuGetHost) {
    try {
        // Extract packages from both message formats
        const packages: LocalNuGetPackage[] = message.payload.packages;

        if (!packages || !Array.isArray(packages) || packages.length === 0) {
            vscode.window.showWarningMessage(t('No packages selected for consolidation'));
            return;
        }

        log.debug(`Bulk consolidating ${packages.length} packages`);

        if (context.type !== 'solution') {
            vscode.window.showWarningMessage(t('Consolidation needs the solution, not a single project'));
            sendToNuGetUi(webview, { type: 'bulkConsolidateComplete', payload: { success: false } });
            return;
        }
        // The target of each package: its newest version (prerelease as chosen), else the one it has
        const changes = packages.map(pkg => ({
            id: pkg.id,
            version: pkg.versions?.filter(VersionUtils.includePrerelease(message.payload.includePrerelease)).sort(VersionUtils.compare)[0]
                || pkg.currentVersion,
        }));

        // Show progress notification
        let stoppedRun = false;
        const cancelled = await withCancel(webview, t('Consolidating'), async signal => {
            // Under CPM: one confirmation, the central version set, the overrides removed
            const { cancelled, stopped, results } = await consolidatePackages(changes, undefined, signal);
            stoppedRun = !!stopped;
            if (stopped) {
                vscode.window.showInformationMessage(t('Consolidating was cancelled; the project files are as they were.'));
            }
            if (cancelled) {
                return true;
            }

            const successful = results.filter(r => r.success).length;
            const failed = results.length - successful;
            const why = failureReasons(results.filter(r => !r.success));

            if (failed === 0) {
                vscode.window.showInformationMessage(t('Successfully consolidated {0} packages', successful));
            } else if (successful === 0) {
                vscode.window.showErrorMessage(why ? t('Failed to consolidate all {0} packages: {1}', failed, why) : t('Failed to consolidate all {0} packages', failed));
            } else {
                vscode.window.showWarningMessage(why ? t('Consolidated {0} packages, {1} failed: {2}', successful, failed, why) : t('Consolidated {0} packages, {1} failed', successful, failed));
            }
            return false;
        });

        // Refresh the consolidate tab data, and the Installed and Updates tabs (they show the versions consolidated)
        await handleGetConsolidatePackages(webview, context, message.payload.includePrerelease);
        if (!cancelled || stoppedRun) {
            await host.update(webview, context, message.payload.includePrerelease);
        }

        // Send completion message to frontend
        sendToNuGetUi(webview, {
            type: 'bulkConsolidateComplete',
            payload: {
                success: !cancelled,
                ...(stoppedRun ? { cancelled: true } : {})
            }
        });

    } catch (error) {
        log.error('Error performing bulk package consolidation:', error);
        vscode.window.showErrorMessage(t('Error consolidating packages: {0}', error instanceof Error ? error.message : t('Unknown error')));

        // Send failure completion message
        sendToNuGetUi(webview, {
            type: 'bulkConsolidateComplete',
            payload: {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            }
        });
    }
}

/** The fields of a package that come from the feeds (what the complete lists add to the lists of the project files) */
export const FEED_FIELDS = ['description', 'authors', 'iconUrl', 'projectUrl', 'licenseUrl', 'tags', 'totalDownloads', 'versions',
    'source', 'sourceName', 'sourceNames', 'sourceVersions', 'folderSource'] as const;

/**
 * The feeds' details of one package, for a selected row still waiting for them (#224): one lookup, outside the queue of the lists' lookups
 * (it shares their requests and cache), so it comes in about a second instead of when every package was looked up
 */
export async function getPackageDetails(packageId: string, webview: vscode.Webview): Promise<void> {
    let details: Partial<LocalNuGetPackage> | null = null;
    try {
        const found = await PackageBrowseService.getPackageDetails(packageId);
        if (found) {
            const record = found as unknown as Record<string, unknown>;
            details = Object.fromEntries(FEED_FIELDS.filter(field => record[field] !== undefined).map(field => [field, record[field]])) as Partial<LocalNuGetPackage>;
        }
    } catch (error) {
        log.debug(`Details of ${packageId}: ${errorReason(error)}`);
    }
    sendToNuGetUi(webview, { type: 'packageDetails', payload: { packageId, details } });
}

/**
 * The icon of a package version, from the source it was found on (`source`: the one a search result names) and no other (#200)
 */
export async function getPackageIcon(packageId: string, version: string, webview: vscode.Webview, source?: string): Promise<void> {
    let iconUri: string | null = null;
    try {
        iconUri = await NuGetManagerService.packageIcon(packageId, version, source);
    } catch (error) {
        log.debug(`Icon of ${packageId}@${version}: ${errorReason(error)}`);
    }
    sendToNuGetUi(webview, { type: 'packageIcon', payload: { packageId, version, iconUri } });
}

/**
 * The README of a package version (an address of nuget.org, or a `data:` URL of the text read from the package), from the source it was found on
 */
export async function getPackageReadme(packageId: string, version: string, webview: vscode.Webview, source?: string): Promise<void> {
    let readmeUrl: string | null = null;
    try {
        readmeUrl = await NuGetManagerService.packageReadme(packageId, version, source);
    } catch (error) {
        log.debug(`README of ${packageId}@${version}: ${errorReason(error)}`);
    }
    sendToNuGetUi(webview, { type: 'packageReadme', payload: { packageId, version, readmeUrl } });
}
