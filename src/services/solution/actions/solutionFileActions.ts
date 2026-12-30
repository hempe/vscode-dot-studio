import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { SolutionService } from '../solutionService';
import type { Solution } from '../../../core/Solution';
import { NodeId } from '../nodeIdService';
import { deleteProjectPlan } from '../../project/deleteProject';
import { t } from '../../../core/i18n';
import { errorReason } from '../../../core/errorReason';
import { isSaveCancelled } from '../../../core/saveCancelled';
import { deleteToTrash } from '../../shared/deleteToTrash';
import { isMsbuildProjectFile, PROJECT_FILE_EXTENSIONS } from '../../../parsers/projectKind';
import { setStartupProject } from '../../debug/startupProject';

const log = logger('solutionFileActions');

export async function handleRemoveSolutionItem(nodeId: NodeId): Promise<void> {
    try {
        const itemPath = nodeId.path;
        if (!itemPath) {
            log.error('Cannot extract path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine path to remove solution item'));
            return;
        }

        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const itemName = path.basename(itemPath);

        const answer = await vscode.window.showWarningMessage(
            t('Are you sure you want to remove solution item \'{0}\' from the solution?\n\nNote: The file will not be deleted from disk.', itemName),
            { modal: true },
            t('Remove')
        );

        if (answer === t('Remove')) {
            await solution.removeSolutionItem(itemPath);
            log.info(`Solution item removed: ${itemPath}`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error removing solution item:', error);
        vscode.window.showErrorMessage(t('Error removing solution item: {0}', errorReason(error)));
    }
}

/** `dotnet sln add --solution-folder` path of a solution folder node; undefined for the solution root */
export function solutionFolderPathOf(nodeId: NodeId): string | undefined {
    return nodeId.type === 'solutionFolder'
        ? SolutionService.getActiveSolution()?.getSolutionFolderPath(nodeId.guid)
        : undefined;
}

export async function handleAddExistingProject(nodeId: NodeId): Promise<void> {
    try {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const projectFiles = await vscode.window.showOpenDialog({
            canSelectMany: false,
            canSelectFiles: true,
            canSelectFolders: false,
            filters: {
                // Any MSBuild project, not only C#, Visual Basic and F# (their #327)
                [t('Project Files')]: [...PROJECT_FILE_EXTENSIONS]
            },
            openLabel: t('Add Project')
        });

        if (projectFiles && projectFiles[0]) {
            await solution.addProject(projectFiles[0].fsPath, solutionFolderPathOf(nodeId));
            log.info(`Existing project added: ${projectFiles[0].fsPath}`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error adding existing project:', error);
        vscode.window.showErrorMessage(t('Error adding existing project: {0}', errorReason(error)));
    }
}

export async function handleAddSolutionFolder(nodeId: NodeId): Promise<void> {
    try {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const folderName = await vscode.window.showInputBox({
            prompt: t('Enter solution folder name'),
            placeHolder: t('Solution folder name')
        });

        if (folderName) {
            await solution.addSolutionFolder(folderName, nodeId.type == 'solutionFolder' ? nodeId : undefined);
            log.info(`Solution folder added: ${folderName}`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error adding solution folder:', error);
        vscode.window.showErrorMessage(t('Error adding solution folder: {0}', errorReason(error)));
    }
}

export async function handleRemoveSolutionFolder(nodeId: NodeId): Promise<void> {
    try {
        const folderPath = nodeId.path;
        if (!folderPath || nodeId.type !== 'solutionFolder') {
            log.error('Cannot extract solution folder path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine solution folder path for removal'));
            return;
        }

        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const folderName = nodeId.name;
        log.info(`Removing solution folder: name="${folderName}", guid="${nodeId.guid}"`);

        // The projects in it leave the solution with it: the question says so (the files stay)
        const projects = solution.projectCountInSolutionFolder(nodeId.guid);
        const answer = await vscode.window.showWarningMessage(
            projects === 0 ? t('Are you sure you want to remove solution folder \'{0}\'?', folderName)
                : projects === 1 ? t('Remove solution folder \'{0}\' and the 1 project in it from the solution? The files stay on disk.', folderName)
                    : t('Remove solution folder \'{0}\' and the {1} projects in it from the solution? The files stay on disk.', folderName, projects),
            { modal: true },
            t('Remove')
        );

        if (answer === t('Remove')) {
            await solution.removeSolutionFolder(nodeId.guid);
            log.info(`Solution folder removed: ${folderName}`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error removing solution folder:', error);
        vscode.window.showErrorMessage(t('Error removing solution folder: {0}', errorReason(error)));
    }
}

/**
 * The solution folder a new solution item goes in: the folder clicked, or for the solution node
 * the "Solution Items" folder, created when there is none (as Visual Studio does)
 */
export async function solutionItemFolderGuid(solution: Solution, nodeId: NodeId): Promise<string | undefined> {
    if (nodeId.type === 'solutionFolder') {
        return nodeId.guid;
    }
    if (nodeId.type !== 'solution') {
        return undefined;
    }
    const solutionItemsFolderName = 'Solution Items';
    if (!solution.getSolutionFolders().some(folder => folder.name === solutionItemsFolderName)) {
        log.info(`Creating "${solutionItemsFolderName}" folder for solution items`);
        await solution.addSolutionFolder(solutionItemsFolderName);
    }
    return solution.findSolutionFolderGuid(solutionItemsFolderName) ?? undefined;
}

export async function handleAddSolutionItem(nodeId: NodeId): Promise<void> {
    try {
        const folderPath = nodeId.path;
        if (!folderPath) {
            log.error('Cannot extract folder path from nodeId:', nodeId);
            return
        }

        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const fileUri = await vscode.window.showOpenDialog({
            canSelectMany: false,
            canSelectFiles: true,
            canSelectFolders: false,
            openLabel: t('Add to Solution')
        });

        // A project file belongs in the solution as a project, not as a plain item
        if (fileUri?.[0] && isMsbuildProjectFile(fileUri[0].fsPath)) {
            await solution.addProject(fileUri[0].fsPath, solutionFolderPathOf(nodeId));
            return;
        }

        if (fileUri && fileUri[0]) {
            const targetFolderGuid = await solutionItemFolderGuid(solution, nodeId);

            log.info(`Adding solution item to folder: guid="${targetFolderGuid}"`);

            await solution.addSolutionItem(targetFolderGuid!, fileUri[0].fsPath);
            log.info(`Solution item added: ${fileUri[0].fsPath}`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error adding solution item:', error);
        vscode.window.showErrorMessage(t('Error adding solution item: {0}', errorReason(error)));
    }
}

export async function handleRemoveProject(nodeId: NodeId): Promise<void> {
    try {
        const projectPath = nodeId.path;
        if (!projectPath) {
            log.error('Cannot extract project path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine project path'));
            return;
        }

        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const projectName = path.basename(projectPath, path.extname(projectPath));
        const answer = await vscode.window.showWarningMessage(
            t('Are you sure you want to remove project \'{0}\' from the solution?', projectName),
            { modal: true },
            t('Remove')
        );

        if (answer === t('Remove')) {
            await solution.removeProject(projectPath);
            log.info(`Project removed from solution: ${projectPath}`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error removing project:', error);
        vscode.window.showErrorMessage(t('Error removing project: {0}', errorReason(error)));
    }
}

export async function handleDeleteProject(nodeId: NodeId): Promise<void> {
    try {
        const projectPath = nodeId.path;
        if (!projectPath) {
            log.error('Cannot extract project path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine project path for deletion'));
            return;
        }
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No active solution found'));
            return;
        }

        const projectName = path.basename(projectPath, path.extname(projectPath));
        const plan = deleteProjectPlan(projectPath, solution.solutionPath, [...solution.projects.values()].map(project => project.projectPath));
        const question = plan.kind === 'folder'
            ? t('Delete project \'{0}\'? It is removed from the solution and its folder is moved to the trash.', projectName)
            : plan.reason === 'solution'
                ? t('Delete project \'{0}\'? It is removed from the solution and only the project file is moved to the trash, because its folder also holds the solution.', projectName)
                : plan.reason === 'project'
                    ? t('Delete project \'{0}\'? It is removed from the solution and only the project file is moved to the trash, because its folder also holds another project of the solution.', projectName)
                    : t('Delete project \'{0}\'? It is removed from the solution and only the project file is moved to the trash, because its folder is a git repository.', projectName);
        const deleteButton = t('Delete');
        const answer = await vscode.window.showWarningMessage(question, { modal: true }, deleteButton);

        if (answer === deleteButton) {
            // First remove from solution
            await solution.removeProject(projectPath);

            if (await deleteToTrash([vscode.Uri.file(plan.path)], () => plan.kind === 'folder')) {
                log.info(`Project deleted: ${projectPath}`);
            }
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error deleting project:', error);
        vscode.window.showErrorMessage(t('Error deleting project: {0}', errorReason(error)));
    }
}

/**
 * Handles setting a project as the startup project
 */
export async function handleSetStartupProject(nodeId: NodeId): Promise<void> {
    try {
        const projectPath = nodeId.path;
        if (!projectPath) {
            log.error('Cannot extract project path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine project path'));
            return;
        }

        log.info(`Setting startup project: ${projectPath}`);

        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            vscode.window.showErrorMessage(t('No solution is currently open'));
            return;
        }

        // Set the startup project in the solution
        await setStartupProject(solution, projectPath);



        log.info(`Successfully set startup project: ${projectPath}`);
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error('Error setting startup project:', error);
        vscode.window.showErrorMessage(t('Error setting startup project: {0}', errorReason(error)));
    }
}
