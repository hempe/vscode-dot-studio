import * as vscode from 'vscode';
import { Settings } from '../../../services/shared/settings';
import { addSource, listManagedSources, removeSource, setSourceEnabled, sourceProblem } from '../../../services/nuget/sourceManagement';
import { NuGetDataOptions, NuGetManagerService } from '../../../services/nuget/nugetManagerService';
import { SolutionService } from '../../../services/solution/solutionService';
import { logger } from '../../../core/logger';
import { LocalNuGetPackage } from '../../../types/nuget';
import { sendToNuGetUi } from '../post';
import { changePackageVersions, consolidatePackages, uninstallPackages } from '../../../services/nuget/centralPackageOperations';
import { NuGetSourcesCmd, BulkConsolidatePackagesCmd, BulkUpdatePackagesCmd, InstallPackageCmd, SearchPackagesCmd, UnInstallPackageCmd } from '../../../types/nugetManager';
import { NuGetViewData } from '../../../types/nugetManager';
import { VersionUtils } from '../../../services/shared/versionUtils';
import { isBlockedVersion, newestAllowed } from '../../../services/nuget/versionRange';
import { solutionWorkspaceFolder } from '../../../services/solution/workspaceFolders';
import { t } from '../../../core/i18n';
import { errorReason } from '../../../core/errorReason';

const log = logger('nugetMessageHandlers');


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

/**
 * Get NuGet data based on context (project vs solution)
 */
export async function getNuGetData(
    context: { type: 'project' | 'solution', target: string } | null | undefined,
    includePrerelease: boolean,
    options: NuGetDataOptions = {}): Promise<NuGetViewData> {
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

        if (context.type === 'solution') {
            // Return solution-wide NuGet data
            const solutionData = await NuGetManagerService.getSolutionNuGetData(context.target, includePrerelease, options);
            return {
                updatesAvailable: solutionData.outdatedPackages,
                installedPackages: solutionData.installedPackages?.map(x => ({
                    ...x,
                    version: x.currentVersion
                })),
                transitivePackages: solutionData.transitivePackages,
                consolidatePackages: [],
                projects: solutionData.projects,
                searchResults: [],
            };
        } else {
            // Return project-specific NuGet data
            const projectData = await NuGetManagerService.getProjectNuGetData(context.target, includePrerelease, options);
            return {
                updatesAvailable: projectData.outdatedPackages,
                installedPackages: projectData.installedPackages?.map(x => ({
                    ...x,
                    version: x.currentVersion
                })),
                transitivePackages: projectData.transitivePackages,
                projectPath: projectData.projectPath,
                consolidatePackages: [],
                projects: projectData.projects,
                searchResults: [],
            };
        }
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
        const { cancelled, results } = await changePackageVersions(
            [{ id: installPackage.id, version: installVersion, projects: installProjects }],
            installData.versionScope ?? 'shared'
        );
        if (cancelled) {
            sendToNuGetUi(webview, { type: 'installComplete', payload: { success: false, packageId: installPackage.id } });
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
            vscode.window.showErrorMessage(
                t('Failed to install {0} in {1} project(s). Check logs for details.', installPackage.id, failed.length)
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
        const { cancelled, results } = await uninstallPackages(uninstallPackage.id, uninstallProjects);
        if (cancelled) {
            sendToNuGetUi(webview, { type: 'uninstallComplete', payload: { success: false, packageId: uninstallPackage.id } });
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
            vscode.window.showErrorMessage(
                t('Failed to uninstall {0} from {1} project(s). Check logs for details.', uninstallPackage.id, failed.length)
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
            const projects = context.type === 'project'
                ? [{ path: context.target, written: pkg.currentVersion }]
                : (pkg.projects ?? []).map(project => ({
                    path: project.path,
                    written: project.packages?.find(installed => installed.id.toLowerCase() === pkg.id.toLowerCase())?.currentVersion ?? pkg.currentVersion,
                }));
            const byVersion = new Map<string, string[]>();
            for (const { path: projectPath, written } of projects) {
                const version = newestAllowed(written, pkg.versions, message.payload.includePrerelease);
                // A version not known ('', none sent, a $(property)) is updated to the newest, as before; a known one only when that is newer
                const known = !!written && /^\s*[[(\d]/.test(written);
                if (version && !isBlockedVersion(written) && (!known || VersionUtils.isOutdated(written, version))) {
                    byVersion.set(version, [...(byVersion.get(version) ?? []), projectPath]);
                }
            }
            return [...byVersion].map(([version, paths]) => ({ id: pkg.id, version, projects: paths }));
        });

        // Show progress notification
        const cancelled = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: t('Updating {0} package(s)', changes.length),
            cancellable: false
        }, async () => {
            const { cancelled, results } = await changePackageVersions(changes);
            if (cancelled) {
                return true;
            }

            const successful = results.filter(r => r.success).length;
            const failed = results.length - successful;

            if (failed === 0) {
                vscode.window.showInformationMessage(t('Successfully updated {0} packages', successful));
            } else if (successful === 0) {
                vscode.window.showErrorMessage(t('Failed to update all {0} packages', failed));
            } else {
                vscode.window.showWarningMessage(t('Updated {0} packages, {1} failed', successful, failed));
            }
            return false;
        });

        // The Installed and Updates tabs show the new versions
        if (!cancelled) {
            await host.update(webview, context, message.payload.includePrerelease);
        }

        // Send completion message to frontend
        sendToNuGetUi(webview, {
            type: 'bulkUpdateComplete',
            payload: {
                success: !cancelled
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
        const cancelled = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: t('Consolidating'),
            cancellable: false
        }, async () => {
            // Under CPM: one confirmation, the central version set, the overrides removed
            const { cancelled, results } = await consolidatePackages(changes);
            if (cancelled) {
                return true;
            }

            const successful = results.filter(r => r.success).length;
            const failed = results.length - successful;

            if (failed === 0) {
                vscode.window.showInformationMessage(t('Successfully consolidated {0} packages', successful));
            } else if (successful === 0) {
                vscode.window.showErrorMessage(t('Failed to consolidate all {0} packages', failed));
            } else {
                vscode.window.showWarningMessage(t('Consolidated {0} packages, {1} failed', successful, failed));
            }
            return false;
        });

        // Refresh the consolidate tab data, and the Installed and Updates tabs (they show the versions consolidated)
        await handleGetConsolidatePackages(webview, context, message.payload.includePrerelease);
        if (!cancelled) {
            await host.update(webview, context, message.payload.includePrerelease);
        }

        // Send completion message to frontend
        sendToNuGetUi(webview, {
            type: 'bulkConsolidateComplete',
            payload: {
                success: !cancelled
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

/**
 * Get a package icon and send it to the webview
 */
export async function getPackageIcon(packageId: string, version: string, webview: vscode.Webview): Promise<void> {
    try {
        // Use direct NuGet icon URL instead of caching, when nuget.org is a source at all
        const iconUri = !await NuGetManagerService.usesNuGetOrg() ? null : `https://api.nuget.org/v3-flatcontainer/${packageId.toLowerCase()}/${version}/icon`;
        sendToNuGetUi(webview, {
            type: 'packageIcon',
            payload: {
                packageId,
                version,
                iconUri
            }
        });
    } catch (error) {
        log.error(`Error getting icon for ${packageId}@${version}:`, error);

        sendToNuGetUi(webview, {
            type: 'packageIcon',
            payload: {
                packageId,
                version,
                iconUri: null
            }
        });
    }
}

/**
 * Get a package README URL and send it to the webview
 */
export async function getPackageReadme(packageId: string, version: string, webview: vscode.Webview): Promise<void> {
    try {
        // A package of a local folder source: its README from the .nupkg (the webview fetches it like nuget.org's)
        let fromFolder: string | undefined;
        try {
            fromFolder = await NuGetManagerService.folderReadme(packageId, version);
        } catch (error) {
            log.debug(`README of ${packageId}@${version} from the folder sources: ${errorReason(error)}`);
        }
        // Otherwise nuget.org's README URL, when nuget.org is a source at all
        const readmeUrl = fromFolder !== undefined ? `data:text/markdown;charset=utf-8;base64,${Buffer.from(fromFolder, 'utf8').toString('base64')}`
            : !await NuGetManagerService.usesNuGetOrg() ? null : `https://api.nuget.org/v3-flatcontainer/${packageId.toLowerCase()}/${version}/readme`;

        sendToNuGetUi(webview, {
            type: 'packageReadme',
            payload: {
                packageId,
                version,
                readmeUrl
            }
        });
    } catch (error) {
        log.error(`Error getting README for ${packageId}@${version}:`, error);

        sendToNuGetUi(webview, {
            type: 'packageReadme',
            payload: {
                packageId,
                version,
                readmeUrl: null
            }
        });
    }
}
