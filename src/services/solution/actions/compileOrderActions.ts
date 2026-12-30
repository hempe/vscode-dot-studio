import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { SolutionService } from '../solutionService';
import { NodeId } from '../nodeIdService';
import { projectForPath } from '../../templates/templateService';
import {
    fsharpItemsUnder, insertFsharpItem, isFsharpProject, moveCompileItem, moveFsharpItems, Placement, removeFsharpItems, renameFsharpItems,
} from '../../project/items/fsharpOrder';
import { listFilesUnder } from '../../project/items/projectItemEdits';
import { writeFileRetrying } from '../../shared/writeFileRetrying';

const log = logger('CompileOrder');

/** The project whose tree shows the file or folder (a nested project's node names it) */
export function owningProject(nodeId: NodeId): string | undefined {
    const named = nodeId.type === 'file' || nodeId.type === 'folder' ? nodeId.project : undefined;
    return named ?? (nodeId.path ? projectForPath(nodeId.path, 'dotnet') : undefined);
}

/** Reads the project file, applies the edit and writes it when it changed; MSBuild then evaluates the project again (the tree follows) */
async function editProjectFile(projectPath: string, edit: (content: string) => string | undefined): Promise<boolean> {
    const content = await fs.promises.readFile(projectPath, 'utf8');
    const edited = edit(content);
    if (edited === undefined || edited === content) {
        return false;
    }
    await writeFileRetrying(projectPath, edited);
    await SolutionService.getActiveSolution()?.projects.get(projectPath)?.reevaluateItems();
    return true;
}

/**
 * Visual Studio's Move Up / Move Down (Alt+Up / Alt+Down) in an F# project: the file or folder changes places with its
 * neighbour in the compile order. On other projects (the keys reach every file) and at the ends it does nothing.
 */
export async function handleMoveInCompileOrder(nodeId: NodeId, direction: 'up' | 'down'): Promise<void> {
    const projectPath = owningProject(nodeId);
    if (!projectPath || !isFsharpProject(projectPath) || (nodeId.type !== 'file' && nodeId.type !== 'folder')) {
        return;
    }
    try {
        await editProjectFile(projectPath, content => moveCompileItem(content, path.dirname(projectPath), nodeId.path, direction));
    } catch (error) {
        log.error(`Move ${direction} failed for ${nodeId.path}:`, error);
        vscode.window.showErrorMessage(t('Could not change the compile order: {0}', error instanceof Error ? error.message : String(error)));
    }
}

/**
 * New files of an F# project get their item (F# has no default items, a file not in the project file is not part of it):
 * above or below the clicked file, or after the last file of the folder. Several files keep the order they come in.
 * Other projects are left alone (their SDK globs take the files in).
 */
export async function addToFsharpProject(projectPath: string | undefined, files: readonly string[], placement: Placement): Promise<void> {
    if (!projectPath || !isFsharpProject(projectPath) || files.length === 0) {
        return;
    }
    const projectDir = path.dirname(projectPath);
    try {
        await editProjectFile(projectPath, content => {
            let edited = content;
            let current = placement;
            for (const file of files) {
                edited = insertFsharpItem(edited, projectDir, file, current);
                // The next one below the one just added, so they keep their order
                if (current.position === 'below') {
                    current = { position: 'below', anchor: file };
                }
            }
            return edited;
        });
    } catch (error) {
        log.error(`Could not add ${files.join(', ')} to ${projectPath}:`, error);
        vscode.window.showErrorMessage(t('Could not add the file to {0}: {1}', path.basename(projectPath), error instanceof Error ? error.message : String(error)));
    }
}

/** A file or folder of an F# project was renamed: its items name the new path and keep their place in the compile order */
export async function renameInFsharpProject(projectPath: string | undefined, oldPath: string, newPath: string): Promise<void> {
    if (!projectPath || !isFsharpProject(projectPath)) {
        return;
    }
    await editProjectFile(projectPath, content => renameFsharpItems(content, path.dirname(projectPath), oldPath, newPath));
}

/** A file or folder of an F# project was deleted: its items leave the project file (or the build would miss the file) */
export async function removeFromFsharpProject(projectPath: string | undefined, target: string): Promise<void> {
    await removeAllFromFsharpProject(projectPath, [target]);
}

/** Several deleted files or folders of one project (Delete on a multi-selection): one edit of the project file */
export async function removeAllFromFsharpProject(projectPath: string | undefined, targets: readonly string[]): Promise<void> {
    if (!projectPath || !isFsharpProject(projectPath) || targets.length === 0) {
        return;
    }
    const projectDir = path.dirname(projectPath);
    await editProjectFile(projectPath, content => targets.reduce((edited, target) => removeFsharpItems(edited, projectDir, target), content));
}

/**
 * A file or folder was pasted or dropped (`source` copied or moved to `destination`): the F# projects' items follow, breaking as
 * little as can be. Moved within a project, its items keep their place in the compile order and take the new path; copied within
 * a project, the copies go right below the original (a folder's below its last item); moved or copied to another project, they
 * leave the first (moved) and are added after the last file of their folder in the other.
 * What is added to an F# project is what the source F# project listed (in its order), or, from another project, the files.
 * Other projects are left alone.
 */
export async function pastedInFsharpProjects(source: string, destination: string, operation: 'copy' | 'cut'): Promise<void> {
    const from = projectForPath(source, 'dotnet');
    const to = projectForPath(destination, 'dotnet');
    const fromFsharp = !!from && isFsharpProject(from);
    if (!fromFsharp && !(to && isFsharpProject(to))) {
        return;
    }
    try {
        if (operation === 'cut' && fromFsharp && from === to) {
            await editProjectFile(from, content => moveFsharpItems(content, path.dirname(from), source, destination));
            return;
        }
        const originals = fromFsharp ? fsharpItemsUnder(await fs.promises.readFile(from, 'utf8'), path.dirname(from), source) : [];
        const files = fromFsharp
            ? originals.map(file => path.join(destination, path.relative(source, file)))
            : (await fs.promises.stat(destination)).isDirectory() ? (await listFilesUnder(destination)).sort() : [destination];
        if (operation === 'cut' && fromFsharp) {
            await removeFromFsharpProject(from, source);
        }
        // A copy within the project: right below the original (its last item), the next ones below it, in order
        const placement: Placement = from === to && originals.length > 0
            ? { position: 'below', anchor: originals[originals.length - 1] }
            : { position: 'end', folder: path.dirname(destination) };
        await addToFsharpProject(to, files, placement);
    } catch (error) {
        log.error(`Could not update the F# project for ${source} -> ${destination}:`, error);
        vscode.window.showErrorMessage(t('Could not change the compile order: {0}', error instanceof Error ? error.message : String(error)));
    }
}
