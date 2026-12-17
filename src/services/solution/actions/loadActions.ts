import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { isSaveCancelled } from '../../../core/saveCancelled';
import type { Solution } from '../../../core/Solution';
import { SolutionService } from '../solutionService';
import { UnloadedProjects } from '../unloadedProjects';
import { UnloadedVisibility } from '../unloadedVisibility';
import { dependenciesToLoad, solutionReferencesOf } from '../projectDependencies';
import { solutionFilterContent } from '../solutionFilter';
import { pathKey } from '../../project/items/projectItems';

const log = logger('loadActions');

/**
 * Visual Studio's Unload Project, for one project or a multi-selection: one change (one tree refresh, one language-server
 * update, one build filter). With a solution filter open it changes the filter's session, never the `.slnf` file.
 */
export async function unloadProjects(solutionPath: string, projects: readonly string[]): Promise<void> {
    if (projects.length === 0) {
        return;
    }
    if (!await closeEditorsOf(solutionPath, projects)) {
        return;
    }
    await UnloadedProjects.setUnloadedMany(solutionPath, projects, true);
}

/** Visual Studio's Reload Project, for one project or a multi-selection, in one change */
export async function reloadProjects(solutionPath: string, projects: readonly string[]): Promise<void> {
    if (projects.length === 0) {
        return;
    }
    if (!await saveProjectFilesFirst(projects)) {
        return;
    }
    await UnloadedProjects.setUnloadedMany(solutionPath, projects, false);
}

const key = (file: string) => pathKey(path.normalize(file));

/** Reload: an open project file with unsaved changes is saved first, or not (Visual Studio asks once). False on Cancel */
async function saveProjectFilesFirst(projects: readonly string[]): Promise<boolean> {
    const wanted = new Set(projects.map(key));
    const dirty = vscode.workspace.textDocuments.filter(document => document.isDirty && wanted.has(key(document.uri.fsPath)));
    if (dirty.length === 0) {
        return true;
    }
    const save = t('Save');
    const dontSave = t("Don't Save");
    const question = dirty.length === 1
        ? t('{0} has unsaved changes. Save them before reloading?', path.basename(dirty[0].uri.fsPath))
        : t('{0} project files have unsaved changes. Save them before reloading?', dirty.length);
    const answer = await vscode.window.showWarningMessage(question, { modal: true }, save, dontSave);
    if (answer === save) {
        for (const document of dirty) {
            await document.save();
        }
        return true;
    }
    // Don't Save reads the project file from disk; its editor keeps the changes
    return answer === dontSave;
}

/** The project whose folder holds the file most closely (a project nested in another's folder owns its files) */
function owningProject(file: string, projects: readonly string[]): string | undefined {
    const fileKey = key(file);
    let owner: string | undefined;
    let ownerLength = -1;
    for (const project of projects) {
        const folder = key(path.dirname(project));
        const prefix = folder.endsWith(path.sep) ? folder : folder + path.sep;
        if (fileKey.startsWith(prefix) && folder.length > ownerLength) {
            owner = project;
            ownerLength = folder.length;
        }
    }
    return owner;
}

/**
 * Unload: the projects' open editors are closed, as in Visual Studio (the project files stay open). Changed ones: one question,
 * Save All or Don't Save. False on Cancel (nothing closed, the projects stay loaded)
 */
async function closeEditorsOf(solutionPath: string, projects: readonly string[]): Promise<boolean> {
    const active = SolutionService.getActiveSolution();
    const solutionProjects = active && key(active.solutionPath) === key(solutionPath) ? [...active.projects.keys()] : [];
    const candidates = [...new Set([...solutionProjects, ...projects].map(project => path.normalize(project)))];
    const unloading = new Set(projects.map(key));
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab => {
        if (!(tab.input instanceof vscode.TabInputText)) {
            return false;
        }
        const file = tab.input.uri.fsPath;
        const owner = owningProject(file, candidates);
        return !unloading.has(key(file)) && owner !== undefined && unloading.has(key(owner));
    });
    if (tabs.length === 0) {
        return true;
    }
    const files = new Set(tabs.map(tab => key((tab.input as vscode.TabInputText).uri.fsPath)));
    const dirty = vscode.workspace.textDocuments.filter(document => document.isDirty && files.has(key(document.uri.fsPath)));
    if (dirty.length > 0) {
        const saveAll = t('Save All');
        const dontSave = t("Don't Save");
        // The projects that have changed files (of those unloaded): one is named, several are counted
        const owners = [...new Set(dirty.map(document => owningProject(document.uri.fsPath, candidates))
            .filter((owner): owner is string => owner !== undefined).map(owner => key(owner)))];
        const named = projects.find(project => key(project) === owners[0]) ?? projects[0];
        const name = path.basename(named, path.extname(named));
        // Several projects with changed files have at least as many files: the plural
        const question = owners.length > 1
            ? t('{0} projects have unsaved changes in {1} files. Save them before unloading?', owners.length, dirty.length)
            : (dirty.length === 1
                ? t('{0} has unsaved changes in {1} file. Save them before unloading?', name, dirty.length)
                : t('{0} has unsaved changes in {1} files. Save them before unloading?', name, dirty.length));
        const answer = await vscode.window.showWarningMessage(question, { modal: true }, saveAll, dontSave);
        if (answer === saveAll) {
            for (const document of dirty) {
                await document.save();
            }
        } else if (answer === dontSave) {
            // tabGroups.close asks again for a dirty tab, and the API has no "discard" for a document. Reverting the file
            // (workbench.action.files.revert acts on the active editor, not on a URI it is given) makes the tabs clean, so
            // they close without a prompt. Each changed document is shown in a group that has its tab first.
            for (const document of dirty) {
                const tab = tabs.find(candidate => key((candidate.input as vscode.TabInputText).uri.fsPath) === key(document.uri.fsPath));
                await vscode.window.showTextDocument(document, { viewColumn: tab?.group.viewColumn, preview: false });
                await vscode.commands.executeCommand('workbench.action.files.revert');
            }
        } else {
            return false;
        }
    }
    await vscode.window.tabGroups.close(tabs);
    return true;
}

/** Load Direct Dependencies / Load Entire Dependency Tree: reloads the unloaded projects the given ones need */
export async function loadDependencies(solutionPath: string, projects: readonly string[], depth: 'direct' | 'tree'): Promise<void> {
    const active = SolutionService.getActiveSolution();
    const referencesOf = solutionReferencesOf(active && key(active.solutionPath) === key(solutionPath) ? active.projects : undefined);
    const toLoad = await dependenciesToLoad(projects, depth, referencesOf, new Set(UnloadedProjects.list(solutionPath)));
    if (toLoad.length === 0) {
        log.info(`No unloaded dependencies of ${projects.length} project(s)`);
        return;
    }
    await reloadProjects(solutionPath, toLoad);
}

/**
 * Save As Solution Filter: the loaded projects as a `.slnf` (Visual Studio's format, paths relative), which then is the open one.
 * Its session starts as what is loaded now, so only the solution's label changes.
 */
export async function saveAsSolutionFilter(solution: Solution): Promise<void> {
    try {
        // A temporary solution is saved first: a filter needs a solution file that stays
        await solution.ensureSavedForNewProject();
    } catch (error) {
        if (isSaveCancelled(error)) {
            return;
        }
        throw error;
    }
    const solutionPath = solution.solutionPath;
    const openFilter = UnloadedProjects.activeFilter(solutionPath)?.filterPath;
    const defaultPath = openFilter ?? path.join(path.dirname(solutionPath), `${path.basename(solutionPath, path.extname(solutionPath))}.slnf`);
    const target = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(defaultPath),
        filters: { [t('Solution Filter')]: ['slnf'] },
        saveLabel: t('Save'),
    });
    if (!target) {
        return;
    }
    const loaded = [...solution.projects.keys()].filter(project => !UnloadedProjects.isUnloaded(solutionPath, project));
    await fs.promises.writeFile(target.fsPath, solutionFilterContent(solutionPath, loaded, target.fsPath));
    // Show/Hide Unloaded Projects starts over with another filter; this one is the same view under a name
    const visibility = UnloadedVisibility.get();
    await SolutionService.openSolution(target.fsPath);
    if (UnloadedVisibility.get() !== visibility) {
        UnloadedVisibility.set(visibility);
    }
    await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
}

/** Why Sync with Active Document finds no node for a file: a file of an unloaded project, or one outside the solution */
export function notInTreeReason(filePath: string, solution: Pick<Solution, 'solutionPath' | 'getProject'> | undefined): string {
    const name = path.basename(filePath);
    const project = solution?.getProject(filePath);
    if (solution && project && UnloadedProjects.isUnloaded(solution.solutionPath, project.projectPath)) {
        return t('{0} belongs to {1}, which is unloaded.', name, project.name);
    }
    return t('{0} is not part of the solution.', name);
}
