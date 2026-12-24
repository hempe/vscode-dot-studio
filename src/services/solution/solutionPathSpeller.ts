import * as vscode from 'vscode';
import * as path from 'path';
import { pathSpeller } from '../shared/linkedFolders';
import { SolutionService } from './solutionService';

/**
 * Spells a path a tool reported (MSBuild, the compiler, a test's source file from the PDB) the way the solution is open: under the
 * linked folder when the workspace, the solution or a project is open through a link (#190). Take a fresh one per batch of paths:
 * it reads the folders as they are now (their real paths are cached).
 */
export function solutionPathSpeller(): (fsPath: string) => string {
    const solution = SolutionService.getActiveSolution();
    return pathSpeller([
        ...(vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath),
        ...(solution ? [path.dirname(solution.solutionPath), ...[...solution.projects.keys()].map(project => path.dirname(project))] : []),
    ]);
}
