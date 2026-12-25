import * as vscode from 'vscode';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { SolutionService } from '../solutionService';
import { NodeIdService } from '../nodeIdService';
import { ProjectActionCmd } from '../../../types/commands/project-action';
import { NodeIdString } from '../../../types/nodeId';
import { createDotnetTask, DOTNET_TASK_TYPE } from '../../build/dotnetTaskProvider';
import { runTask } from '../../build/runTask';
import { runBuildTask } from '../../build/upToDate/fastUpToDate';
import { multiDeleteQuestion } from '../../project/items/linkedItems';
import { clipboard, projectsLinking, solutionClipboard } from './fileActions';
import { removeDependencyFromCsproj } from './referenceActions';
import { t } from '../../../core/i18n';
import { isSaveCancelled } from '../../../core/saveCancelled';
import { loadDependencies, reloadProjects, unloadProjects } from './loadActions';
import { UnloadedProjects } from '../unloadedProjects';
import { deleteToTrash } from '../../shared/deleteToTrash';
import { owningProject, removeAllFromFsharpProject } from './compileOrderActions';

const log = logger('multiSelect');

/**
 * Commands of Visual Studio's multi-select: they act on all selected nodes of the kinds that offer them,
 * asking once. Other commands act on the clicked node only.
 */
export const multiSelectActions: readonly ProjectActionCmd['action'][] = [
    'deleteFile', 'removeProject', 'removeSolutionItem', 'removeDependency', 'copy', 'cut', 'build', 'rebuild', 'clean',
    'unloadProject', 'reloadProject', 'loadDirectDependencies', 'loadEntireDependencyTree',
];

export async function handleMultiAction(action: ProjectActionCmd['action'], nodeIdStrings: readonly NodeIdString[]): Promise<void> {
    const nodes = nodeIdStrings.map(id => NodeIdService.parse(id));
    const confirm = async (question: string, button: string) =>
        await vscode.window.showWarningMessage(question, { modal: true }, button) === button;
    const solution = SolutionService.getActiveSolution();
    try {
        switch (action) {
            case 'deleteFile':
                if (await confirm(multiDeleteQuestion(nodes.length,
                    nodes.filter(node => node.type === 'file' && projectsLinking(node.path).length > 0).map(node => node.path)), t('Delete'))) {
                    await deleteToTrash(nodes.map(node => vscode.Uri.file(node.path)));
                    // F# projects list every file: the items of what is gone leave them, one edit per project (#26)
                    const deleted = new Map<string, string[]>();
                    for (const node of nodes.filter(node => (node.type === 'file' || node.type === 'folder') && !fs.existsSync(node.path))) {
                        const project = owningProject(node);
                        if (project) {
                            deleted.set(project, [...deleted.get(project) ?? [], node.path]);
                        }
                    }
                    for (const [project, targets] of deleted) {
                        await removeAllFromFsharpProject(project, targets);
                    }
                }
                break;
            case 'removeProject':
                if (solution && await confirm(t('Remove {0} projects from the solution? Their files stay on disk.', nodes.length), t('Remove'))) {
                    for (const node of nodes) {
                        await solution.removeProject(node.path);
                    }
                }
                break;
            case 'removeSolutionItem':
                if (solution && await confirm(t('Remove {0} items from the solution? The files stay on disk.', nodes.length), t('Remove'))) {
                    for (const node of nodes) {
                        await solution.removeSolutionItem(node.path);
                    }
                }
                break;
            case 'removeDependency':
                if (await confirm(t('Remove {0} references from their projects?', nodes.length), t('Remove'))) {
                    for (const node of nodes) {
                        const info = NodeIdService.getDependencyInfoFromNode(node);
                        if (info) {
                            await removeDependencyFromCsproj(info.projectPath, info.dependencyType, info.dependencyName);
                        }
                    }
                }
                break;
            case 'unloadProject':
            case 'reloadProject':
                if (solution) {
                    // Each on the projects that offer it: Unload on the loaded ones, Reload on the unloaded ones
                    const reload = action === 'reloadProject';
                    const projects = nodes.map(node => node.path)
                        .filter(project => UnloadedProjects.isUnloaded(solution.solutionPath, project) === reload);
                    await (reload ? reloadProjects : unloadProjects)(solution.solutionPath, projects);
                }
                break;
            case 'loadDirectDependencies':
            case 'loadEntireDependencyTree':
                if (solution) {
                    // From the loaded projects (an unloaded one does not offer them)
                    const loaded = nodes.map(node => node.path).filter(project => !UnloadedProjects.isUnloaded(solution.solutionPath, project));
                    await loadDependencies(solution.solutionPath, loaded, action === 'loadDirectDependencies' ? 'direct' : 'tree');
                }
                break;
            case 'copy':
            case 'cut': {
                // Projects and solution folders move in the solution (Paste on a solution folder), never as files on disk
                const solutionNodes = nodeIdStrings.filter((_, index) => nodes[index].type === 'project' || nodes[index].type === 'solutionFolder');
                if (action === 'cut' && solutionNodes.length > 0) {
                    solutionClipboard.current = solutionNodes;
                    clipboard.current = null;
                } else {
                    solutionClipboard.current = [];
                    clipboard.current = { paths: nodes.filter(node => node.type === 'file' || node.type === 'folder').map(node => node.path), operation: action };
                }
                break;
            }
            case 'build':
            case 'rebuild':
            case 'clean':
                // One after the other, like Visual Studio's Build Selection
                for (const node of nodes) {
                    const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action, target: node.path });
                    // Build skips a project that is up to date (fast up-to-date check, #162)
                    const exitCode = await (action === 'build' ? runBuildTask(task) : runTask(task));
                    if (exitCode !== 0) {
                        break;
                    }
                }
                break;
            default:
                log.warn(`${action} has no multi-select variant`);
        }
    } catch (error) {
        // The temporary solution was not saved: nothing changed, nothing to report
        if (isSaveCancelled(error)) {
            return;
        }
        log.error(`${action} on ${nodes.length} nodes failed:`, error);
        vscode.window.showErrorMessage(t('{0} failed: {1}', action, error instanceof Error ? error.message : error));
    }
}
