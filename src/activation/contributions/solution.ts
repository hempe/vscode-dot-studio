import * as vscode from 'vscode';
import * as path from 'path';
import { t } from '../../core/i18n';
import type { Solution } from '../../core/Solution';
import { SolutionService } from '../../services/solution/solutionService';
import { SolutionDiscovery } from '../../services/solution/solutionDiscovery';
import { UnloadedProjects } from '../../services/solution/unloadedProjects';
import { whatToOpen } from '../../services/solution/openInSolutionExplorer';
import { explainNoFolder } from '../../services/solution/openWithoutFolder';
import { pickRecentSolution } from '../../services/solution/recentSolutionsCommand';
import { offerLanguageServerSolution } from '../../services/shared/languageServerSolutionVsCode';
import { SolutionWebviewProvider } from '../../webview/providers/SolutionWebviewProvider';
import type { CommandContributions, RegistryIds } from './types';
import { GETTING_STARTED_WALKTHROUGH, type solutionManifest } from './solution.manifest';

/**
 * After Open Solution / Open in Solution Explorer: offers the solution (never the .slnf) to the C# language server. Not while projects
 * are unloaded (a filter): then the unloaded-projects listener has already handed the server a filter of the loaded ones.
 */
function offerLanguageServer(opened: Solution | null): void {
    if (opened && UnloadedProjects.list(opened.solutionPath).length === 0) {
        void offerLanguageServerSolution(opened.solutionPath, [...opened.projects.keys()]);
    }
}

/** The Solution Explorer's toolbar and View menu, and opening solutions */
export const solutionCommands: CommandContributions<RegistryIds<typeof solutionManifest>> = {
    'shinobi.solution.syncWithActiveDocument': deps => () => deps.solutionExplorer.syncWithActiveDocument(),
    'shinobi.solution.collapseAll': deps => () => deps.solutionExplorer.collapseAll(),
    'shinobi.solution.showAllFiles': deps => () => deps.solutionExplorer.toggleShowAllFiles(),
    'shinobi.solution.previewSelectedItems': deps => () => deps.solutionExplorer.togglePreviewSelectedItems(),
    'shinobi.solution.refresh': deps => () => deps.solutionExplorer.refreshFromDisk(),
    // Visual Studio's View > Solution Explorer (Ctrl+Alt+L)
    'shinobi.solution.focusSolutionExplorer': deps => async () => {
        await vscode.commands.executeCommand(`${SolutionWebviewProvider.viewType}.focus`);
        // Without a folder the view stays empty: say why (#103)
        await explainNoFolder('solutionExplorer', deps.context.globalState);
    },
    // VS Code's Welcome page with this extension's walkthrough (also "Welcome: Open Walkthrough..." and the Solution Explorer's empty view)
    'shinobi.gettingStarted': () => async () => {
        await vscode.commands.executeCommand('workbench.action.openWalkthrough', GETTING_STARTED_WALKTHROUGH, false);
    },
    // Visual Studio's File > Open > Solution: another solution or solution filter of the workspace, or any solution file
    'shinobi.solution.open': deps => async () => {
        const folders = vscode.workspace.workspaceFolders ?? [];
        const found = (await Promise.all(folders.map(async folder => [
            ...await SolutionDiscovery.findSolutionFiles(folder.uri.fsPath, 6),
            ...await SolutionDiscovery.findSolutionFilters(folder.uri.fsPath, 6),
        ]))).flat();
        const activeSolution = SolutionService.getActiveSolution()?.solutionPath;
        // With a filter open, the filter is what is open now
        const active = activeSolution && (UnloadedProjects.activeFilter(activeSolution)?.filterPath ?? activeSolution);
        const browse = { label: `$(folder-opened) ${t('Browse...')}`, description: t('Any .sln, .slnx or .slnf file'), solutionPath: undefined as string | undefined };
        const picked = await vscode.window.showQuickPick([
            ...found.map(solutionPath => ({
                label: path.basename(solutionPath),
                description: path.relative(path.dirname(deps.rootOf(solutionPath) ?? ''), path.dirname(solutionPath)) || undefined,
                detail: solutionPath === active ? t('Open now') : undefined,
                solutionPath: solutionPath as string | undefined,
            })),
            browse,
        ], { title: t('Open Solution'), placeHolder: t('Pick a solution') });
        let solutionPath = picked?.solutionPath;
        if (picked === browse) {
            const [file] = await vscode.window.showOpenDialog({
                canSelectMany: false,
                filters: { [t('Solutions')]: ['sln', 'slnx', 'slnf'] },
                openLabel: t('Open Solution'),
            }) ?? [];
            solutionPath = file?.fsPath;
        }
        if (solutionPath) {
            const opened = await SolutionService.openSolution(solutionPath);
            await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
            offerLanguageServer(opened);
        }
    },
    // Visual Studio's File > Recent Projects and Solutions
    'shinobi.solution.openRecent': deps => () => pickRecentSolution(deps.context.globalState),
    // A solution or project file in VS Code's Explorer: right-click > Open in Solution Explorer
    'shinobi.solution.openInSolutionExplorer': () => async (uri?: vscode.Uri) => {
        const target = uri?.scheme === 'file' ? await whatToOpen(uri.fsPath) : undefined;
        if (!target) {
            return;
        }
        const opened = target.kind === 'solution'
            ? await SolutionService.openSolution(target.solutionPath)
            : await SolutionService.openTemporary(target.key, target.name, target.projects);
        if (opened) {
            await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
            await vscode.commands.executeCommand(`${SolutionWebviewProvider.viewType}.focus`);
            if (target.kind === 'solution') {
                offerLanguageServer(opened);
            }
        }
    },
    // Clear cache to force fresh data rebuild (needed for startup project changes)
    'shinobi.internal.refreshSolution': deps => () => deps.solutionExplorer.refresh(),
};
