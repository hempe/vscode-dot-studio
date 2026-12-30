import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { SolutionService } from '../solutionService';
import { NodeId } from '../nodeIdService';
import { updateNamespacesAfterMove } from '../../code/namespaceAfterMove';
import { copyExistingItems } from '../../project/existingItems';
import { projectForPath } from '../../templates/templateService';
import { ProjectItemsService } from '../../project/items/projectItemsService';
import { excludeEdit, includeEdit, includeItemCount, INCLUDE_CONFIRM_LIMIT, linkEdit, listFilesUnder, membershipApplied, membershipRefusal } from '../../project/items/projectItemEdits';
import { itemsWithoutExcludes } from '../../project/items/defaultItems';
import { linkedDeleteDetail, removeLinkedItem } from '../../project/items/linkedItems';
import { pathKey } from '../../project/items/projectItems';
import { NodeIdString } from '../../../types/nodeId';
import { copyName } from './copyName';
import type { Project } from '../../../core/Project';
import { t } from '../../../core/i18n';
import { errorReason } from '../../../core/errorReason';
import { deleteToTrash } from '../../shared/deleteToTrash';
import { Placement } from '../../project/items/fsharpOrder';
import { addToFsharpProject, owningProject, pastedInFsharpProjects, removeFromFsharpProject } from './compileOrderActions';
import { writeFileRetrying } from '../../shared/writeFileRetrying';

const log = logger('fileActions');

export async function handleOpenFile(nodeId: NodeId): Promise<void> {
    try {
        // Extract the file system path from the nodeId
        // For solution items, use itemPath instead of filePath
        const filePath = nodeId.path;
        if (!filePath) {
            log.error('Cannot extract file path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine file path to open'));
            return;
        }

        const uri = vscode.Uri.file(filePath);
        if (/\.resx$/i.test(filePath)) {
            // The editor VS Code associates with it (the resource editor, or the text editor the user chose)
            await vscode.commands.executeCommand('vscode.open', uri);
            return;
        }
        await vscode.window.showTextDocument(uri);
        if (nodeId.type === 'generatedFile') {
            // Like Visual Studio's generated documents: the next build overwrites them
            await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');
        }
    } catch (error) {
        log.error('Error opening file:', error);
        vscode.window.showErrorMessage(t('Error opening file: {0}', errorReason(error)));
    }
}

export async function handleDeleteFile(nodeId: NodeId): Promise<void> {
    try {
        // Extract the file system path from the nodeId
        const filePath = nodeId.path;
        if (!filePath) {
            log.error('Cannot extract file path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine file path for deletion'));
            return;
        }

        // Check if it's a directory
        const stats = await fs.promises.stat(filePath);
        const isDirectory = stats.isDirectory();
        const itemType = isDirectory ? 'folder' : 'file';

        // A linked file lives outside the project: say that the real file goes, and offer to remove only the link
        const linking = isDirectory ? [] : projectsLinking(filePath);
        if (linking.length > 0) {
            const choice = await vscode.window.showWarningMessage(t('Delete the linked file \'{0}\'?', path.basename(filePath)),
                { modal: true, detail: linkedDeleteDetail(filePath, linking.map(project => project.name)) }, t('Remove Link'), t('Delete'));
            if (choice === t('Remove Link')) {
                await handleRemoveLink(nodeId);
            } else if (choice === t('Delete')) {
                if (await deleteToTrash([vscode.Uri.file(filePath)], () => false)) {
                    log.info(`linked file deleted: ${filePath}`);
                }
            }
            return;
        }

        const answer = await vscode.window.showWarningMessage(
            isDirectory
                ? t('Delete the folder \'{0}\'? Everything in it is moved to the trash.', path.basename(filePath))
                : t('Delete the file \'{0}\'? It is moved to the trash.', path.basename(filePath)),
            { modal: true },
            t('Delete')
        );

        if (answer === t('Delete')) {
            // To the trash, like VS Code's explorer, so a mistake can be undone
            if (await deleteToTrash([vscode.Uri.file(filePath)], () => isDirectory)) {
                log.info(`${itemType} deleted: ${filePath}`);
                await removeFromFsharpProject(owningProject(nodeId), filePath);
            }
        }
    } catch (error) {
        log.error('Error deleting file/folder:', error);
        vscode.window.showErrorMessage(t('Error deleting: {0}', errorReason(error)));
    }
}

/** The loaded projects of the solution that link the file (their evaluation lists it at a `Link` path) */
export function projectsLinking(filePath: string): Project[] {
    const solution = SolutionService.getActiveSolution();
    return [...(solution?.projects.values() ?? [])]
        .filter(project => ProjectItemsService.instance.get(project.projectPath)?.isLinked(filePath));
}

/** Remove Link: deletes the item that links the file from the project file; the file itself stays */
/**
 * Remove from Project on a file that is missing on disk (Visual Studio shows such an item with a warning): the items that list exactly
 * this file leave the project file. Through a wildcard or another file it can't be removed here: a message says where.
 */
export async function handleRemoveMissingItem(nodeId: NodeId): Promise<void> {
    const filePath = nodeId.path;
    const name = path.basename(filePath);
    const projectPath = (nodeId.type === 'file' ? nodeId.project : undefined) ?? projectForPath(filePath);
    const project = projectPath ? SolutionService.getActiveSolution()?.projects.get(projectPath) : undefined;
    if (!projectPath || !project) {
        vscode.window.showWarningMessage(t('The item is not in a project.'));
        return;
    }
    try {
        const itemTypes = ProjectItemsService.instance.get(projectPath)?.itemTypesOf(filePath) ?? [];
        const content = await fs.promises.readFile(projectPath, 'utf8');
        const edit = removeLinkedItem(content, path.dirname(projectPath), filePath, itemTypes);
        if (!edit.removed) {
            vscode.window.showWarningMessage(t('{0} is not an item of its own in {1}: a wildcard or another file (Directory.Build.props, an import) adds it. Remove it there.', name, path.basename(projectPath)));
            return;
        }
        await writeFileRetrying(projectPath, edit.content);
        await project.reevaluateItems();
    } catch (error) {
        log.error(`Remove from Project failed for ${filePath}:`, error);
        vscode.window.showErrorMessage(t('Could not remove {0} from the project: {1}', name, error instanceof Error ? error.message : error));
    }
}

export async function handleRemoveLink(nodeId: NodeId): Promise<void> {
    const filePath = nodeId.path;
    const name = path.basename(filePath);
    const linking = projectsLinking(filePath);
    if (linking.length === 0) {
        vscode.window.showWarningMessage(t('{0} is not a linked file of a project.', name));
        return;
    }
    // A file id can name the project whose tree shows it (a nested project's folder): that one, without asking
    const owner = nodeId.type === 'file' && nodeId.project
        ? linking.find(candidate => pathKey(path.normalize(candidate.projectPath)) === pathKey(path.normalize(nodeId.project!)))
        : undefined;
    let project = owner ?? linking[0];
    if (!owner && linking.length > 1) {
        // The node id is the file: the tree row it was clicked in is not known
        const picked = await vscode.window.showQuickPick(linking.map(candidate => ({ label: candidate.name, project: candidate })),
            { placeHolder: t('{0} is linked by several projects: remove the link from which one?', name) });
        if (!picked) {
            return;
        }
        project = picked.project;
    }
    const projectPath = project.projectPath;
    try {
        const itemTypes = ProjectItemsService.instance.get(projectPath)?.itemTypesOf(filePath) ?? [];
        const content = await fs.promises.readFile(projectPath, 'utf8');
        const edit = removeLinkedItem(content, path.dirname(projectPath), filePath, itemTypes);
        if (!edit.removed) {
            vscode.window.showWarningMessage(t('The link to {0} is not an item of its own in {1}: a wildcard or another file (Directory.Build.props, an import) adds it. Remove it there.', name, path.basename(projectPath)));
            return;
        }
        await writeFileRetrying(projectPath, edit.content);
        await project.reevaluateItems();
    } catch (error) {
        log.error(`Remove Link failed for ${filePath}:`, error);
        vscode.window.showErrorMessage(t('Could not remove the link to {0}: {1}', name, error instanceof Error ? error.message : error));
    }
}

export async function handleRevealInExplorer(nodeId: NodeId): Promise<void> {
    try {
        const itemPath = nodeId.path;
        if (!itemPath) {
            log.error('Cannot extract path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine path to reveal in explorer'));
            return;
        }

        const uri = vscode.Uri.file(itemPath);
        await vscode.commands.executeCommand('revealFileInOS', uri);
    } catch (error) {
        log.error('Error revealing in explorer:', error);
        vscode.window.showErrorMessage(t('Error revealing in explorer: {0}', errorReason(error)));
    }
}

/**
 * "Add Existing Item...": copies the picked files into the project or folder. In an F# project they also get their items:
 * at the end of the folder, or (Add Above / Add Below on a file) right above or below the file, in its folder.
 */
export async function handleAddExistingItem(nodeId: NodeId, placement?: Placement): Promise<void> {
    const targetDir = nodeId.type === 'project' ? path.dirname(nodeId.path) : nodeId.type === 'file' ? path.dirname(nodeId.path) : nodeId.path;
    const files = await vscode.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: true,
        canSelectFolders: false,
        defaultUri: vscode.Uri.file(targetDir),
        openLabel: t('Add'),
        title: t('Add Existing Item'),
    });
    if (!files?.length) {
        return;
    }
    try {
        const added = await copyExistingItems(files.map(file => file.fsPath), targetDir, async fileName => {
            const replace = await vscode.window.showWarningMessage(
                t('A file with the name \'{0}\' already exists. Do you want to replace it?', fileName),
                { modal: true },
                t('Replace')
            );
            return replace === t('Replace');
        });
        await addToFsharpProject(owningProject(nodeId), added, placement ?? { position: 'end', folder: targetDir });
    } catch (error) {
        log.error('Error adding existing items:', error);
        vscode.window.showErrorMessage(t('Error adding existing items: {0}', error instanceof Error ? error.message : error));
    }
}

/**
 * Visual Studio's Add Existing Item > Add As Link: the picked files stay where they are (shared between projects) and the project
 * gets items with `Link` metadata that show them in the folder the command was chosen on
 */
export async function handleAddExistingItemAsLink(nodeId: NodeId): Promise<void> {
    const targetDir = nodeId.type === 'project' ? path.dirname(nodeId.path) : nodeId.path;
    const projectPath = nodeId.type === 'project' ? nodeId.path
        : (nodeId.type === 'folder' ? nodeId.project : undefined) ?? projectForPath(targetDir);
    const project = projectPath ? SolutionService.getActiveSolution()?.projects.get(projectPath) : undefined;
    if (!projectPath || !project) {
        vscode.window.showWarningMessage(t('The item is not in a project.'));
        return;
    }
    const files = await vscode.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: true,
        canSelectFolders: false,
        defaultUri: vscode.Uri.file(targetDir),
        openLabel: t('Add As Link'),
        title: t('Add Existing Item As Link'),
    });
    if (!files?.length) {
        return;
    }
    const projectDir = path.dirname(projectPath);
    const [outside, inside] = files.map(file => file.fsPath).reduce<[string[], string[]]>(([out, ins], file) => {
        const relative = path.relative(projectDir, file);
        return relative.startsWith('..') || path.isAbsolute(relative) ? [[...out, file], ins] : [out, [...ins, file]];
    }, [[], []]);
    if (inside.length > 0) {
        vscode.window.showWarningMessage(inside.length === 1
            ? t('{0} is inside the project folder already; only files outside it are added as links.', path.basename(inside[0]))
            : t('{0} files are inside the project folder already; only files outside it are added as links.', inside.length));
    }
    if (outside.length === 0) {
        return;
    }
    try {
        const content = await fs.promises.readFile(projectPath, 'utf8');
        const edited = linkEdit(content, projectDir, targetDir, outside);
        if (edited !== content) {
            await writeFileRetrying(projectPath, edited);
        }
        await project.reevaluateItems();
    } catch (error) {
        log.error('Error adding existing items as links:', error);
        vscode.window.showErrorMessage(t('Error adding existing items: {0}', error instanceof Error ? error.message : error));
    }
}

/**
 * Creates a new, empty file at the specified path; an existing file is never touched
 */
export async function createFile(filePath: string): Promise<void> {
    try {
        log.info(`Creating file: ${filePath}`);
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        // `wx`: fails when the file exists instead of emptying it
        await fs.promises.writeFile(filePath, '', { encoding: 'utf8', flag: 'wx' });
        log.info(`File created successfully: ${filePath}`);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            throw new Error(t('{0} already exists', path.basename(filePath)));
        }
        log.error('Error creating file:', error);
        throw error;
    }
}

/**
 * Creates a new folder at the specified path
 */
export async function createFolder(folderPath: string): Promise<void> {
    try {
        log.info(`Creating folder: ${folderPath}`);
        if (fs.existsSync(folderPath)) {
            throw new Error(t('{0} already exists', path.basename(folderPath)));
        }
        await fs.promises.mkdir(folderPath, { recursive: true });
        log.info(`Folder created successfully: ${folderPath}`);
    } catch (error) {
        log.error('Error creating folder:', error);
        throw error;
    }
}

// Static clipboard to store copy/cut operations
/** Projects and solution folders cut in the tree (Visual Studio's Cut): Paste on a solution folder or the solution moves them in the
 * solution. One clipboard with the files': filling one empties the other */
export const solutionClipboard: { current: NodeIdString[] } = { current: [] };

export const clipboard: { current: {
    /** The copied or cut files and folders */
    paths: string[];
    operation: 'copy' | 'cut';
} | null } = { current: null };

/** Exclude From Project / Include In Project: edits the project file, then evaluates the project again */
export async function handleItemMembership(nodeId: NodeId, exclude: boolean): Promise<void> {
    const target = nodeId.path;
    const isFolder = nodeId.type === 'folder';
    const solution = SolutionService.getActiveSolution();
    const refusal = membershipRefusal(target, isFolder, [...(solution?.projects.keys() ?? [])]);
    if (refusal) {
        vscode.window.showWarningMessage(refusal);
        return;
    }
    // The project whose tree was clicked: in a nested project's folder the id names the outer one when it was there
    const shownIn = nodeId.type === 'file' || nodeId.type === 'folder' ? nodeId.project : undefined;
    const projectPath = shownIn ?? projectForPath(target);
    const project = projectPath ? solution?.projects.get(projectPath) : undefined;
    if (!projectPath || !project) {
        vscode.window.showWarningMessage(t('The item is not in a project.'));
        return;
    }
    try {
        const items = await ProjectItemsService.instance.evaluate(projectPath);
        if (exclude && !items) {
            vscode.window.showErrorMessage(t('Could not read the project items (is the .NET SDK installed?).'));
            return;
        }
        const projectDir = path.dirname(projectPath);
        const content = await fs.promises.readFile(projectPath, 'utf8');
        const filesUnder = !exclude && isFolder ? await listFilesUnder(target) : [];
        const adding = exclude ? 0 : includeItemCount(content, projectDir, target, isFolder, filesUnder);
        if (adding > INCLUDE_CONFIRM_LIMIT) {
            const choice = await vscode.window.showWarningMessage(t('Include {0} files?', adding), {
                modal: true,
                detail: t('{0} is not excluded by a Remove item, so each file under it gets an Include item in the project file.', path.basename(target)),
            }, t('Include'));
            if (choice !== t('Include')) {
                return;
            }
        }
        // The item types MSBuild would give the files without the exclude (one more evaluation, only when Include adds items)
        const newItems = adding > 0 ? await itemsWithoutExcludes(projectPath) : undefined;
        const edited = exclude
            ? excludeEdit(content, projectDir, target, isFolder, items!)
            : includeEdit(content, projectDir, target, isFolder, filesUnder, newItems);
        if (edited !== content) {
            await writeFileRetrying(projectPath, edited);
        }
        await project.reevaluateItems();
        const after = await ProjectItemsService.instance.evaluate(projectPath);
        if (after && !membershipApplied(after, target, isFolder, exclude)) {
            vscode.window.showWarningMessage(exclude
                ? t('{0} is still in the project: other items decide it (an explicit Include or Remove, Directory.Build.props or .targets, an imported file). Check the project file.', path.basename(target))
                : t('{0} is still not in the project: other items decide it (an explicit Include or Remove, Directory.Build.props or .targets, an imported file). Check the project file.', path.basename(target)));
        }
    } catch (error) {
        log.error(`${exclude ? 'Exclude' : 'Include'} failed for ${target}:`, error);
        vscode.window.showErrorMessage(exclude
            ? t('Could not exclude {0}: {1}', path.basename(target), error instanceof Error ? error.message : error)
            : t('Could not include {0}: {1}', path.basename(target), error instanceof Error ? error.message : error));
    }
}

/**
 * Handles copying a file or folder to the clipboard
 */
export async function handleCopy(nodeId: NodeId): Promise<void> {
    try {
        const itemPath = nodeId.path;
        if (!itemPath) {
            log.error('Cannot extract path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine item path'));
            return;
        }

        clipboard.current = { paths: [itemPath], operation: 'copy' };

        log.info(`Copied to clipboard: ${itemPath}`);
    } catch (error) {
        log.error('Error copying item:', error);
        vscode.window.showErrorMessage(t('Error copying item: {0}', errorReason(error)));
    }
}

/**
 * Handles cutting a file or folder to the clipboard
 */
export async function handleCut(nodeId: NodeId): Promise<void> {
    try {
        const itemPath = nodeId.path;
        if (!itemPath) {
            log.error('Cannot extract path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine item path'));
            return;
        }

        clipboard.current = { paths: [itemPath], operation: 'cut' };

        log.info(`Cut to clipboard: ${itemPath}`);
    } catch (error) {
        log.error('Error cutting item:', error);
        vscode.window.showErrorMessage(t('Error cutting item: {0}', errorReason(error)));
    }
}

/** Copies or moves one file or folder into `pasteTargetPath`, asking before replacing; returns where it went (undefined: not done) */
export async function pasteOne(sourcePath: string, pasteTargetPath: string, operation: 'copy' | 'cut'): Promise<string | undefined> {
    const sourceName = path.basename(sourcePath);
    // Into the folder it came from, as in Visual Studio: a cut changes nothing, a copy is named "Name - Copy.cs"
    const sameFolder = pathKey(path.resolve(path.dirname(sourcePath))) === pathKey(path.resolve(pasteTargetPath));
    if (sameFolder && operation === 'cut') {
        return undefined;
    }
    // A folder into itself or into a folder inside it: Visual Studio's message (VS Code's file system said it in its own words)
    const relative = path.relative(pathKey(path.resolve(sourcePath)), pathKey(path.resolve(pasteTargetPath)));
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
        vscode.window.showErrorMessage(t("Cannot paste '{0}': the destination folder is a subfolder of the source folder.", sourceName));
        return undefined;
    }
    const destinationName = sameFolder ? copyName(sourceName, name => fs.existsSync(path.join(pasteTargetPath, name))) : sourceName;
    const destinationPath = path.join(pasteTargetPath, destinationName);

    const sourceUri = vscode.Uri.file(sourcePath);
    const destinationUri = vscode.Uri.file(destinationPath);

    // Check if source still exists
    try {
        await vscode.workspace.fs.stat(sourceUri);
    } catch {
        vscode.window.showErrorMessage(t('Source item no longer exists'));
        return undefined;
    }

    // Check if destination already exists
    let destinationExists = false;
    try {
        await vscode.workspace.fs.stat(destinationUri);
        destinationExists = true;
    } catch {
        // Destination doesn't exist, which is fine
    }

    if (destinationExists) {
        const choice = await vscode.window.showWarningMessage(
            t('A file or folder with the name \'{0}\' already exists in the destination folder. Do you want to replace it?', sourceName),
            { modal: true },
            t('Replace')
        );
        if (choice !== t('Replace')) {
            return undefined;
        }
    }

    if (operation === 'copy') {
        // Copy operation using VS Code's workspace API
        await vscode.workspace.fs.copy(sourceUri, destinationUri, { overwrite: true });
        log.info(`Copied ${sourcePath} to ${destinationPath}`);
    } else {
        // Cut operation (move) using VS Code's workspace API
        await vscode.workspace.fs.rename(sourceUri, destinationUri);
        log.info(`Moved ${sourcePath} to ${destinationPath}`);
    }
    // F# lists every file in the project file: the items follow (#26)
    await pastedInFsharpProjects(sourcePath, destinationPath, operation);

    // Force refresh the solution tree to ensure UI updates
    const solution = SolutionService.getActiveSolution();
    if (solution) {
        await solution.forceRefreshAllProjects();
    }

    return destinationPath;
}

/**
 * Handles pasting a file or folder from the clipboard
 */
export async function handlePaste(nodeId: NodeId): Promise<void> {
    try {
        log.debug(`handlePaste: nodeId=${nodeId}, clipboard=${JSON.stringify(clipboard.current)}`);

        if (!clipboard.current) {
            vscode.window.showWarningMessage(t('Nothing to paste'));
            return;
        }
        const targetPath = nodeId.path;
        if (!targetPath) {
            log.error('Cannot extract target path from nodeId:', nodeId);
            vscode.window.showErrorMessage(t('Error: Cannot determine target path'));
            return;
        }

        // Determine the actual paste target directory
        let pasteTargetPath = targetPath;
        const targetUri = vscode.Uri.file(targetPath);

        try {
            const stat = await vscode.workspace.fs.stat(targetUri);
            if (stat.type === vscode.FileType.File) {
                // If target is a file, paste into its parent directory
                pasteTargetPath = path.dirname(targetPath);
                log.info(`Target is a file, pasting into parent directory: ${pasteTargetPath}`);
            } else if (stat.type !== vscode.FileType.Directory) {
                vscode.window.showErrorMessage(t('Cannot paste to this location'));
                return;
            }
        } catch {
            vscode.window.showErrorMessage(t('Target path does not exist'));
            return;
        }

        const { paths, operation } = clipboard.current;
        const moved: string[] = [];
        for (const sourcePath of paths) {
            const destination = await pasteOne(sourcePath, pasteTargetPath, operation);
            if (destination && operation === 'cut') {
                moved.push(destination);
            }
        }
        if (operation === 'cut') {
            clipboard.current = null;
            // One question for everything that was moved, as after a drop
            await updateNamespacesAfterMove(moved, 'Moved');
        }
    } catch (error) {
        log.error('Error pasting item:', error);
        vscode.window.showErrorMessage(t('Error pasting item: {0}', errorReason(error)));
    }
}
