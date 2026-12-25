import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { SolutionService } from './solutionService';
import { NodeId, NodeIdService } from './nodeIdService';
import { ProjectActionCmd } from '../../types/commands/project-action';
import { createDotnetTask, DotnetTaskAction, DOTNET_TASK_TYPE } from '../build/dotnetTaskProvider';
import { fastUpToDate } from '../build/upToDate/fastUpToDate';
import { manageUserSecrets } from '../project/userSecrets';
import { openLaunchSettings } from '../debug/launchSettings';
import { UnloadedVisibility } from './unloadedVisibility';
import { loadDependencies, reloadProjects, saveAsSolutionFilter, unloadProjects } from './actions/loadActions';
import { packStarted } from '../build/pack';
import { projectForPath } from '../templates/templateService';
import { DebugConfigService } from '../debug/debugConfigService';

import { clipboard, solutionClipboard, handleAddExistingItem, handleAddExistingItemAsLink, handleCopy, handleCut, handleDeleteFile, handleItemMembership, handleOpenFile, handlePaste, handleRemoveLink, handleRemoveMissingItem, handleRevealInExplorer, projectsLinking } from './actions/fileActions';
import { handleAddExistingProject, handleAddSolutionFolder, handleAddSolutionItem, handleDeleteProject, handleRemoveProject, handleRemoveSolutionFolder, handleRemoveSolutionItem, handleSetStartupProject, solutionFolderPathOf } from './actions/solutionFileActions';
import { handleRename } from './actions/renameActions';
import { handleMoveInCompileOrder } from './actions/compileOrderActions';
import { handleAddAssemblyReference, handleAddProjectReference, handleManageNuGetPackages, handleManageNuGetPackagesForSolution, handleRemoveDependency, handleRestoreDependencies } from './actions/referenceActions';
import { createFile, createFolder } from './actions/fileActions';
import { moveNodes } from './actions/dragDrop';
import { handleMultiAction, multiSelectActions } from './actions/multiSelect';
import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import { NodeIdString } from '../../types/nodeId';
import { upperCaseDrive } from '../../core/windowsPath';
// The rarely used actions load their code when first used (src/features/loaders.ts)
import * as features from '../../features/loaders';
import { Settings } from '../shared/settings';
import { waitForLanguageServerRestore } from '../build/languageServerRestore';

const log = logger('SolutionActionService');

/**
 * Routes the actions of the Solution Explorer (context menus, keys, toolbar) to the code that does them. That code lives
 * in `solutionActions/`: files and the clipboard, the solution file (folders, items, projects), renames, references,
 * drag and drop and multi-select.
 */
async function pasteIntoSolution(target: NodeIdString): Promise<void> {
    const cut = solutionClipboard.current;
    if (cut.length > 0) {
        solutionClipboard.current = [];
        await moveNodes(cut, target, false);
    } else {
        vscode.window.showInformationMessage(clipboard.current
            ? t('Files and folders are pasted into a project or a folder of one, not into a solution folder.')
            : t('Nothing to paste'));
    }
}

export { solutionClipboard };

export class SolutionActionService {

    // The work of the actions lives in solutionActions/, by what they act on; these are what the rest of the code calls
    static readonly createFile = createFile;
    static readonly createFolder = createFolder;
    static readonly moveNodes = moveNodes;
    static readonly multiSelectActions = multiSelectActions;
    static readonly handleMultiAction = handleMultiAction;

    /**
     * Handles a project action with strongly-typed command
     */
    static async handleProjectAction(cmd: ProjectActionCmd): Promise<void> {
        const nodeId = NodeIdService.parse(cmd.nodeId);
        if (!nodeId) {
            log.error(`Invalid nodeId: ${cmd.nodeId}`);
            return;
        }

        log.info(`Executing project action: ${cmd.action} on ${JSON.stringify(nodeId)}`);

        switch (cmd.action) {
            case 'openFile':
            case 'editProjectFile':
                await handleOpenFile(nodeId);
                break;

            case 'addExistingItem':
                await handleAddExistingItem(nodeId);
                break;

            case 'addExistingItemAbove':
            case 'addExistingItemBelow':
                await handleAddExistingItem(nodeId, { position: cmd.action === 'addExistingItemAbove' ? 'above' : 'below', anchor: nodeId.path });
                break;

            case 'moveUp':
            case 'moveDown':
                await handleMoveInCompileOrder(nodeId, cmd.action === 'moveUp' ? 'up' : 'down');
                break;

            case 'addExistingItemAsLink':
                await handleAddExistingItemAsLink(nodeId);
                break;

            case 'startNewInstance':
                await DebugConfigService.startProject(nodeId.path, false);
                break;

            case 'startWithoutDebugging':
                // With Hot Reload on Start Without Debugging (#98) it runs under dotnet watch, unless dotnet watch cannot run it
                if (!Settings.hotReloadOnStartWithoutDebugging() || !await (await features.hotReload()).startWithoutDebuggingUnderWatch(nodeId.path)) {
                    await DebugConfigService.startProject(nodeId.path, true);
                }
                break;

            case 'startWithHotReload':
                await (await features.hotReload()).startWithHotReload(nodeId.path);
                break;

            case 'runTests':
            case 'debugTests':
                await vscode.commands.executeCommand('shinobi.internal.runTests', nodeId.path, cmd.action === 'debugTests');
                break;

            case 'openInTerminal':
                vscode.window.createTerminal({
                    name: path.basename(nodeId.path, path.extname(nodeId.path)),
                    cwd: nodeId.type === 'folder' ? nodeId.path : path.dirname(nodeId.path),
                }).show();
                break;

            case 'publish':
                (await features.publishPanel()).show(nodeId.path);
                break;

            case 'properties':
                (await features.projectPropertiesPanel()).show(nodeId.path);
                break;

            case 'fileProperties': {
                // The project whose tree shows the file; a linked file lives outside every project folder
                const shownIn = nodeId.type === 'file' ? nodeId.project : undefined;
                const projectPath = shownIn ?? projectForPath(nodeId.path) ?? projectsLinking(nodeId.path)[0]?.projectPath;
                if (!projectPath) {
                    void vscode.window.showInformationMessage(t('{0} is not in a project of the solution.', path.basename(nodeId.path)));
                    break;
                }
                (await features.filePropertiesPanel()).show(nodeId.path, projectPath);
                break;
            }

            case 'configurationManager':
                (await features.configurationManagerPanel()).show();
                break;

            case 'startupProjects':
                (await features.startupProjectsPanel()).show();
                break;

            case 'saveSolutionAs': {
                const solution = SolutionService.getActiveSolution();
                if (solution?.isTemporary) {
                    await SolutionService.saveTemporaryAs(solution);
                }
                break;
            }

            case 'codeCleanup':
                await this._handleCodeCleanup(nodeId);
                break;

            case 'generateTypeScriptInterface':
                if (nodeId.type === 'file' && /\.cs$/i.test(nodeId.path)) {
                    await (await features.refactorings()).generateTypeScriptForFile(nodeId.path);
                }
                break;

            case 'syncNamespaces':
                if (nodeId.type === 'project' || nodeId.type === 'folder') {
                    await (await features.syncNamespaces()).runSyncNamespaces({ kind: nodeId.type, path: nodeId.path });
                }
                break;

            case 'removeUnusedReferences':
                if (nodeId.type === 'project' || nodeId.type === 'dependencies') {
                    await (await features.removeUnusedReferences()).run(nodeId.path);
                }
                break;

            case 'manageUserSecrets':
                await manageUserSecrets(nodeId.path);
                break;

            case 'openLaunchSettings':
                await openLaunchSettings(nodeId.path);
                break;

            case 'pack':
                packStarted(nodeId.path);
                await vscode.tasks.executeTask(createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'pack', target: nodeId.path }));
                break;

            case 'addMigration':
            case 'enableMigrations':
            case 'updateDatabase':
            case 'removeMigration':
            case 'generateScript':
            case 'listMigrations':
            case 'bundleMigrations':
            case 'optimizeDbContext':
            case 'dropDatabase':
            case 'checkPendingModelChanges':
            case 'dbContextInfo':
                // Every command opens its form (Visual Studio's Package Manager Console parameters); Run there runs it
                await (await features.efForm()).openEfFormFromMenu(cmd.action, nodeId.path);
                break;

            case 'reverseEngineer': {
                const extensionUri = features.featureContext()?.extensionUri;
                if (extensionUri) {
                    await (await features.reverseEngineer()).openReverseEngineer(extensionUri, nodeId.path);
                }
                break;
            }

            case 'refreshFromDatabase':
                await (await features.reverseEngineer()).refreshProjectFromDatabase(nodeId.path);
                break;

            case 'unloadProject':
            case 'reloadProject': {
                const solution = SolutionService.getActiveSolution();
                if (solution) {
                    await (cmd.action === 'unloadProject' ? unloadProjects : reloadProjects)(solution.solutionPath, [nodeId.path]);
                }
                break;
            }

            case 'loadDirectDependencies':
            case 'loadEntireDependencyTree': {
                const solution = SolutionService.getActiveSolution();
                if (solution) {
                    await loadDependencies(solution.solutionPath, [nodeId.path], cmd.action === 'loadDirectDependencies' ? 'direct' : 'tree');
                }
                break;
            }

            case 'saveAsSolutionFilter': {
                const solution = SolutionService.getActiveSolution();
                if (solution) {
                    await saveAsSolutionFilter(solution);
                }
                break;
            }

            case 'showUnloadedProjects':
            case 'hideUnloadedProjects':
                UnloadedVisibility.set(cmd.action === 'showUnloadedProjects');
                break;

            case 'copyFullPath':
                await vscode.env.clipboard.writeText(upperCaseDrive(nodeId.path));
                break;

            case 'rename':
                await handleRename(nodeId, cmd.data.newName, cmd.data.type, cmd.data.oldName);
                break;

            case 'build':
                await this._handleBuild(nodeId, 'build');
                break;

            case 'rebuild':
                await this._handleBuild(nodeId, 'rebuild');
                break;

            case 'clean':
                await this._handleBuild(nodeId, 'clean');
                break;

            case 'restoreNugets':
                await this._handleBuild(nodeId, 'restore');
                break;

            case 'deleteFile':
                await handleDeleteFile(nodeId);
                break;

            case 'removeSolutionItem':
                await handleRemoveSolutionItem(nodeId);
                break;

            case 'revealInExplorer':
                await handleRevealInExplorer(nodeId);
                break;

            case 'addExistingProject':
                await handleAddExistingProject(nodeId);
                break;

            case 'addNewProject':
                await (await features.templateWizard()).openNewProjectWizard(nodeId.type === 'solutionFolder' ? solutionFolderPathOf(nodeId) : undefined);
                break;

            case 'manageNuGetPackages':
                await handleManageNuGetPackages(nodeId);
                break;

            case 'manageNuGetPackagesForSolution':
                await handleManageNuGetPackagesForSolution(nodeId);
                break;

            case 'manageDotnetTools':
                (await features.dotnetToolsPanel()).show();
                break;

            case 'convertToCentralPackageManagement':
                await (await features.convertToCentralPackages()).handleConvertToCentralPackageManagement(nodeId);
                break;

            case 'moveSharedPackages':
                await (await features.sharedPackages()).handleMoveSharedPackages(nodeId);
                break;

            case 'addProjectReference':
                await handleAddProjectReference(nodeId);
                break;

            case 'addAssemblyReference':
                await handleAddAssemblyReference(nodeId);
                break;

            case 'restoreDependencies':
                await handleRestoreDependencies(nodeId);
                break;

            case 'removeDependency':
                await handleRemoveDependency(nodeId);
                break;

            case 'addPackage':
                // #91: the search quick pick on a project's Packages node
                if (nodeId.type === 'dependencyCategory' && nodeId.path) {
                    await (await features.addPackage()).addPackage(nodeId.path);
                }
                break;

            case 'updatePackage':
                // Visual Studio's Update... on a package: the NuGet manager of the project, at that package
                if (nodeId.type === 'dependency') {
                    await vscode.commands.executeCommand('shinobi.openNuGetManager', nodeId.path, { packageId: nodeId.name });
                }
                break;

            case 'updateToLatestVersion':
                // #89: without the manager, the newest version the package's sources have
                if (nodeId.type === 'dependency') {
                    await (await features.updateToLatest()).updateToLatest(nodeId.path, nodeId.name);
                }
                break;

            case 'addSolutionFolder':
                await handleAddSolutionFolder(nodeId);
                break;

            case 'removeSolutionFolder':
                await handleRemoveSolutionFolder(nodeId);
                break;

            case 'addSolutionItem':
                await handleAddSolutionItem(nodeId);
                break;

            case 'removeProject':
                await handleRemoveProject(nodeId);
                break;

            case 'deleteProject':
                await handleDeleteProject(nodeId);
                break;

            case 'setStartupProject':
                await handleSetStartupProject(nodeId);
                break;

            case 'chooseLaunchProfile':
                await DebugConfigService.chooseLaunchProfile(nodeId.path);
                break;

            case 'addServiceReference':
                await (await features.serviceReferences()).addServiceReference(nodeId.path);
                break;

            case 'addAspireOrchestratorSupport':
                await (await features.aspireOrchestration()).addAspireOrchestratorSupport(nodeId.path);
                break;

            case 'addScaffoldedItem': {
                // Into the clicked folder, or the project's own folder
                const folder = nodeId.type === 'project' ? path.dirname(nodeId.path) : nodeId.path;
                const project = nodeId.type === 'project' ? nodeId.path : (nodeId.type === 'folder' ? nodeId.project : undefined) ?? projectForPath(folder);
                const extensionUri = features.featureContext()?.extensionUri;
                if (project && extensionUri) {
                    (await features.scaffoldWizard()).openScaffoldWizard(extensionUri, project, folder);
                }
                break;
            }

            case 'updateServiceReference':
                await (await features.serviceReferences()).updateServiceReference(nodeId.path);
                break;

            case 'configureServiceReference': {
                const extensionUri = features.featureContext()?.extensionUri;
                if (extensionUri) {
                    (await features.serviceReferenceConfig()).openServiceReferenceConfig(extensionUri, nodeId.path);
                }
                break;
            }

            case 'removeServiceReference':
                await (await features.serviceReferences()).removeServiceReferenceWithConfirmation(nodeId.path);
                break;

            case 'updateGrpcReference':
                if (nodeId.type === 'grpcReference') {
                    await (await features.grpcReferences()).updateGrpcReference(nodeId.project, nodeId.path);
                }
                break;

            case 'removeGrpcReference':
                if (nodeId.type === 'grpcReference') {
                    await (await features.grpcReferences()).removeGrpcReference(nodeId.project, nodeId.path);
                }
                break;

            case 'updateOpenApiReference':
                if (nodeId.type === 'openApiReference') {
                    await (await features.openApiReferences()).updateOpenApiReference(nodeId.project, nodeId.path);
                }
                break;

            case 'configureOpenApiReference': {
                const extensionUri = features.featureContext()?.extensionUri;
                if (nodeId.type === 'openApiReference' && extensionUri) {
                    await (await features.openApiForm()).openOpenApiForm(extensionUri, nodeId.project, nodeId.path);
                }
                break;
            }

            case 'viewOpenApiGeneratedCode':
                if (nodeId.type === 'openApiReference') {
                    await (await features.openApiReferences()).viewGeneratedCode(nodeId.project, nodeId.path);
                }
                break;

            case 'removeOpenApiReference':
                if (nodeId.type === 'openApiReference') {
                    await (await features.openApiReferences()).removeOpenApiReference(nodeId.project, nodeId.path);
                }
                break;

            case 'excludeFromProject':
            case 'includeInProject':
                await handleItemMembership(nodeId, cmd.action === 'excludeFromProject');
                break;

            case 'removeFromProject':
                await handleRemoveMissingItem(nodeId);
                break;

            case 'removeLink':
                await handleRemoveLink(nodeId);
                break;

            case 'copy':
                solutionClipboard.current = [];
                await handleCopy(nodeId);
                break;

            case 'cut':
                // Visual Studio's Cut of a project or solution folder: Paste moves it within the solution (a drop's path and rules)
                if (nodeId.type === 'project' || nodeId.type === 'solutionFolder') {
                    solutionClipboard.current = [cmd.nodeId];
                    clipboard.current = null;
                } else {
                    solutionClipboard.current = [];
                    await handleCut(nodeId);
                }
                break;

            case 'paste':
                if (nodeId.type === 'solutionFolder' || nodeId.type === 'solution') {
                    await pasteIntoSolution(cmd.nodeId);
                } else {
                    await handlePaste(nodeId);
                }
                break;

            case 'addFile':
            case 'addFolder':
            case 'addNewItem':
            case 'addNewItemAbove':
            case 'addNewItemBelow':
            case 'cancelTemporaryNode':
            case 'showDiagnostics':
                // These actions are handled by the webview provider, not here
                log.info(`${cmd.action} action is handled by webview provider`);
                break;

            case 'startRename':
            case 'collapseParent':
                // This action is handled by the UI - no backend action needed
                log.info(`${cmd.action} action is handled by SolutionTree.tsx`);
                break;
            default:
                // TypeScript exhaustiveness check
                const _exhaustive: never = cmd;
                log.warn(`Unknown project action:`, _exhaustive);
                break;
        }
    }

    // Private action handlers

    private static async _handleCodeCleanup(nodeId: NodeId): Promise<void> {
        if (nodeId.type === 'solution' || nodeId.type === 'project') {
            await (await features.codeCleanup()).runCodeCleanup({ kind: nodeId.type, path: nodeId.path });
            return;
        }
        if (nodeId.type !== 'folder' && nodeId.type !== 'file') {
            return;
        }
        const projectPath = projectForPath(nodeId.path, 'dotnet');
        if (!projectPath) {
            vscode.window.showInformationMessage(t('Code Cleanup works on files and folders of a project of the solution.'));
            return;
        }
        await (await features.codeCleanup()).runCodeCleanup({ kind: nodeId.type, path: nodeId.path, projectPath });
    }

    private static async _handleBuild(nodeId: NodeId, action: DotnetTaskAction): Promise<void> {
        try {
            if (!SolutionService.getActiveSolution()) {
                vscode.window.showErrorMessage(t('No active solution found'));
                return;
            }

            const targetPath = nodeId.path;
            if (!targetPath) {
                log.error('Cannot extract solution or project path from nodeId:', nodeId);
                vscode.window.showErrorMessage(t('Error: Cannot determine solution or project path for build action'));
                return;
            }

            const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action, target: targetPath });
            // Build skips a solution or project that is up to date (fast up-to-date check, #162)
            if (action === 'build' && await fastUpToDate()?.skip(task)) {
                return;
            }
            // Not while the C# extension restores the solution: both restores at once can fail on Windows (Visual Studio waits too)
            if (action !== 'clean') {
                await waitForLanguageServerRestore();
            }
            await vscode.tasks.executeTask(task);
            log.info(`Started ${action} task for ${targetPath}`);
        } catch (error) {
            log.error(`Error during ${action}:`, error);
            vscode.window.showErrorMessage(t('Error during {0}: {1}', action, errorReason(error)));
        }
    }



}