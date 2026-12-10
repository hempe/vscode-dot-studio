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

const log = logger('loadActions');

/**
 * Visual Studio's Unload Project, for one project or a multi-selection: one change (one tree refresh, one language-server
 * update, one build filter). With a solution filter open it changes the filter's session, never the `.slnf` file.
 */
export async function unloadProjects(solutionPath: string, projects: readonly string[]): Promise<void> {
    if (projects.length === 0) {
        return;
    }
    // Here Visual Studio closes the projects' editors first (asking to save changed ones; Cancel keeps them loaded)
    await UnloadedProjects.setUnloadedMany(solutionPath, projects, true);
}

/** Visual Studio's Reload Project, for one project or a multi-selection, in one change */
export async function reloadProjects(solutionPath: string, projects: readonly string[]): Promise<void> {
    if (projects.length === 0) {
        return;
    }
    // Here Visual Studio asks to save an unsaved project file first (Cancel keeps the project unloaded)
    await UnloadedProjects.setUnloadedMany(solutionPath, projects, false);
}

/** Load Direct Dependencies / Load Entire Dependency Tree: reloads the unloaded projects the given ones need */
export async function loadDependencies(solutionPath: string, projects: readonly string[], depth: 'direct' | 'tree'): Promise<void> {
    const active = SolutionService.getActiveSolution();
    const referencesOf = solutionReferencesOf(active && path.normalize(active.solutionPath) === path.normalize(solutionPath) ? active.projects : undefined);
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
    const unloaded = new Set(UnloadedProjects.list(solutionPath));
    const loaded = [...solution.projects.keys()].filter(project => !unloaded.has(path.normalize(project)));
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
