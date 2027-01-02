import type * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../core/logger';
import { setExtensionStoragePath } from '../core/extensionStorage';
import { BuildConfiguration } from '../services/build/buildConfiguration';
import { activeProjectBuild } from '../services/build/activeBuild';
import { ProjectItemsService } from '../services/project/items/projectItemsService';
import { StartupChoice } from '../services/debug/startupProfiles/startupChoice';
import { startupState } from '../services/debug/startupState';
import { refreshStartup } from '../services/debug/startupProfiles/startProfile';
import { SlnxMigration } from '../services/solution/slnxMigration';
import { LegacyConfigOffer } from '../services/nuget/legacyConfigOffer';
import { NuGetV3Offer } from '../services/nuget/nugetV3Offer';
import { FrameworkChoice } from '../services/project/frameworkChoice';
import { SolutionDiscovery } from '../services/solution/solutionDiscovery';
import { RecentSolutions } from '../services/solution/recentSolutions';
import { Settings } from '../services/shared/settings';
import { SolutionService } from '../services/solution/solutionService';
import { staleTempFolders } from '../services/solution/tempSolution';
import { UnloadedProjects } from '../services/solution/unloadedProjects';
import { ShowAllFiles } from '../services/solution/showAllFiles';
import { SolutionExpansionService } from '../services/solution/solutionExpansionService';
import { initializeTemplates } from '../services/templates/templateService';
import { initializeMonoVsTest } from '../services/testing/monoVsTest';
import { initFeatures } from '../features/loaders';

const log = logger('Extensions');

/**
 * The extension's state stores (static classes holding a Memento) and storage folders, set up from the context in one place before
 * anything uses them (architecture finding 8: they were set up one by one between other registrations of activate(), and
 * UnloadedProjects after the open-without-folder check had run). Only activate() calls this.
 */
export function initState(context: vscode.ExtensionContext): void {
    BuildConfiguration.initialize(context.workspaceState);
    // The tree evaluates each project in the configuration it builds in for the toolbar's solution configuration
    ProjectItemsService.instance.useBuild(activeProjectBuild);
    StartupChoice.initialize(context.workspaceState);
    SlnxMigration.initialize(context.workspaceState);
    LegacyConfigOffer.initialize(context.workspaceState);
    NuGetV3Offer.initialize(context.workspaceState);
    FrameworkChoice.initialize(context.workspaceState);
    SolutionDiscovery.initialize(context.workspaceState, context.globalState);
    RecentSolutions.initialize(context.globalState, Settings.recentCount);
    UnloadedProjects.initialize(context.workspaceState);
    ShowAllFiles.initialize(context.workspaceState);
    SolutionExpansionService.initialize(context.workspaceState);
    initializeTemplates(context.globalState);
    // Visual Studio's temporary solutions (a folder or project without a solution); those not opened for 30 days go
    const temporaryRoot = path.join(context.globalStorageUri.fsPath, 'temp-solutions');
    SolutionService.setTemporaryRoot(temporaryRoot);
    // The startup project has one owner (startupState): it caches what launch.json and tasks.json say (read again when they change,
    // activation/watchers.ts), and an invalidation writes the Startup configuration again (refreshStartup). The solution model reads
    // it without importing debug; the tree and the status bar follow its one change event.
    startupState.useRewrite(refreshStartup);
    SolutionService.setStartupReader(startupState);
    // The sources that make the Startup configuration stale are wired in activation/startup.ts
    context.subscriptions.push({ dispose: () => startupState.dispose() });
    for (const stale of staleTempFolders(temporaryRoot, Date.now())) {
        fs.promises.rm(stale, { recursive: true, force: true }).catch(error => log.warn(`Could not delete ${stale}:`, error));
    }
    // The NuGet client's cache (it loads with the first feature that asks a feed)
    setExtensionStoragePath(context.globalStorageUri.fsPath);
    initializeMonoVsTest(context.globalStorageUri.fsPath);
    // The features loaded when first used (src/features/loaders.ts) take what they need of the context from here
    initFeatures(context);
}
