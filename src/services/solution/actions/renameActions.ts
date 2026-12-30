import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { SolutionService } from '../solutionService';
import { UnloadedProjects } from '../unloadedProjects';
import { SolutionExpansionService } from '../solutionExpansionService';
import { filterHash, retargetSolutionFilter } from '../solutionFilter';
import { NodeId } from '../nodeIdService';
import { updateNamespacesAfterMove } from '../../code/namespaceAfterMove';
import { renameFileAndType } from '../../code/typeRename';
import { itemNameProblem } from '../../project/itemNames';
import { DebugConfigService } from '../../debug/debugConfigService';
import { startupState } from '../../debug/startupState';
import { dependentRenames } from '../../templates/dependentRenames';
import { t } from '../../../core/i18n';
import { errorReason } from '../../../core/errorReason';
import { isSaveCancelled } from '../../../core/saveCancelled';
import { owningProject, renameInFsharpProject } from './compileOrderActions';

const log = logger('renameActions');

/** Renames the project file like Visual Studio; the startup configuration follows a renamed startup project */
export async function renameProject(projectPath: string, newName: string): Promise<void> {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        return;
    }
    const wasStartup = startupState.project() === projectPath;
    const framework = startupState.framework() ?? undefined;
    const newPath = await solution.renameProject(projectPath, newName);
    if (wasStartup && newPath !== projectPath) {
        await DebugConfigService.updateStartupConfiguration(newPath, framework);
    }
}

/** Renames the solution file and opens it under its new name */
export async function renameSolution(solutionPath: string, newName: string): Promise<void> {
    const name = newName.trim();
    if (!name || /[\\/:*?"<>|]/.test(name)) {
        throw new Error(t('Invalid solution name "{0}"', newName));
    }
    const newPath = path.join(path.dirname(solutionPath), name + path.extname(solutionPath));
    if (newPath === solutionPath) {
        return;
    }
    if (fs.existsSync(newPath) && newPath.toLowerCase() !== solutionPath.toLowerCase()) {
        throw new Error(t('{0} already exists', path.basename(newPath)));
    }
    const filter = UnloadedProjects.activeFilter(solutionPath);
    await fs.promises.rename(solutionPath, newPath);
    // The unloaded projects are the solution's: they follow it
    await UnloadedProjects.rename(solutionPath, newPath);
    // Its solution row stays open or closed as it was (not opened as a solution shown for the first time)
    await SolutionExpansionService.solutionRenamed(solutionPath, newPath);
    let reopen = newPath;
    if (filter) {
        // A solution filter open: it names the new file and stays open, with what the user loaded and unloaded
        try {
            const { before, after } = await retargetSolutionFilter(filter.filterPath, newPath);
            await UnloadedProjects.keepSession(filter.filterPath, filterHash(before), filterHash(after));
            reopen = filter.filterPath;
        } catch (error) {
            log.warn(`Could not point ${filter.filterPath} at ${newPath}, opening the solution:`, error);
        }
    }
    await SolutionService.openSolution(reopen);
    await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
}

export async function handleRename(nodeId: NodeId, newName: string, itemType?: string, oldName?: string): Promise<void> {
    log.info(`Renaming ${itemType || 'item'} from '${oldName}' to '${newName}' for nodeId: ${nodeId}`);

    try {
        if (nodeId.type === 'file' || nodeId.type === 'folder' || nodeId.type === 'project' || nodeId.type === 'solutionItem') {
            const problem = itemNameProblem(newName);
            if (problem) {
                vscode.window.showErrorMessage(t('Cannot rename to "{0}": {1}', newName, problem));
                return;
            }
        }
        if (nodeId.type === 'solutionFolder') {
            const solution = SolutionService.getActiveSolution();
            if (solution) {
                await solution.renameSolutionFolder(nodeId.guid, newName);
                log.info(`Solution folder renamed successfully`);
            }
        } else if (nodeId.type === 'solutionItem') {
            await renameSolutionItem(nodeId.guid, nodeId.path, newName);
        } else if (nodeId.type === 'project') {
            await renameProject(nodeId.path, newName);
        } else if (nodeId.type === 'solution') {
            await renameSolution(nodeId.path, newName);
        } else {
            // Handle file/folder rename - extract the file system path
            const oldPath = nodeId.type == 'file' ? nodeId.path
                : nodeId.type == 'folder' ? nodeId.path
                    : '';

            if (!oldPath) {
                log.error('Cannot extract file path from nodeId:', nodeId);
                vscode.window.showErrorMessage(t('Error: Cannot determine file path for rename'));
                return;
            }

            const newPath = path.join(path.dirname(oldPath), newName);

            if (nodeId.type === 'file') {
                // Nested files (Form1.Designer.cs, Index.cshtml.cs) move with their parent
                const directory = path.dirname(oldPath);
                const dependents = dependentRenames(
                    (await fs.promises.readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => path.join(directory, entry.name)),
                    oldPath,
                    newName
                );
                await renameFileAndType(oldPath, newPath);
                for (const [from, to] of dependents) {
                    if (fs.existsSync(to)) {
                        log.warn(`Not renaming ${from}: ${to} already exists`);
                        continue;
                    }
                    await vscode.workspace.fs.rename(vscode.Uri.file(from), vscode.Uri.file(to));
                    await renameInFsharpProject(owningProject(nodeId), from, to);
                }
            } else {
                await vscode.workspace.fs.rename(vscode.Uri.file(oldPath), vscode.Uri.file(newPath));
            }
            log.info(`File/folder renamed from ${oldPath} to ${newPath}`);
            // F#: the project file lists every file; the renamed one keeps its place in the compile order
            await renameInFsharpProject(owningProject(nodeId), oldPath, newPath);

            // Check if namespace updates are needed after rename
            await updateNamespacesAfterMove([newPath], nodeId.type === 'folder' ? 'Folder renamed' : 'File renamed');
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error renaming item:', error);
        vscode.window.showErrorMessage(t('Error renaming: {0}', errorReason(error)));
    }
}

/**
 * Renames a solution item on disk and updates its reference in the solution folder
 */
export async function renameSolutionItem(folderGuid: string, oldPath: string, newName: string): Promise<void> {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        vscode.window.showErrorMessage(t('No active solution found'));
        return;
    }
    if (!newName.trim() || /[\\/]/.test(newName)) {
        vscode.window.showErrorMessage(t('Invalid file name \'{0}\'', newName));
        return;
    }

    const newPath = path.join(path.dirname(oldPath), newName);
    if (fs.existsSync(oldPath)) {
        await vscode.workspace.fs.rename(vscode.Uri.file(oldPath), vscode.Uri.file(newPath));
        log.info(`Solution item file renamed from ${oldPath} to ${newPath}`);
    }

    await solution.removeSolutionItem(oldPath);
    await solution.addSolutionItem(folderGuid, newPath);
    log.info(`Solution item reference updated to ${newPath}`);
}
