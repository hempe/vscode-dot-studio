import * as path from 'path';
import { SolutionFileParser } from '../parsers/solutionFileParser';
import { SolutionFile, SolutionProject } from '../types/solution';
import { ISolutionEditor, childGuidsOf, folderPathOf } from '../handlers';
import { SolutionFolderNodeId } from '../services/solution/nodeIdService';
import { logger } from './logger';
import { t } from './i18n';

const log = logger('SolutionFolderEditor');
const sameGuid = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A node of the solution file that drag & drop moves to another solution folder */
export type SolutionNodeMove =
    | { readonly kind: 'project'; readonly projectPath: string }
    | { readonly kind: 'solutionFolder'; readonly folderGuid: string }
    | { readonly kind: 'solutionItem'; readonly filePath: string; readonly folderGuid: string };

/** What the editor needs from the solution it edits */
export interface SolutionEditHost {
    solutionFile(): SolutionFile | undefined;
    solutionPath(): string;
    /** Changes the solution file with an edit of its format (read, write and re-parse together, one edit at a time) */
    edit(change: (content: string, file: SolutionFile, editor: ISolutionEditor) => string): Promise<void>;
    getSolutionItems(project: SolutionProject): string[];
}

/**
 * The edits of a solution's folders and items, for .sln and .slnx: add, rename, remove and move folders, add and remove
 * solution items. What may be done is decided here (names, a folder into itself); the text of each format is changed by the
 * handler's `ISolutionEditor`. The solution passes itself as `host`.
 */
export class SolutionFolderEditor {
    constructor(private readonly host: SolutionEditHost) { }

    /**
     * Adds a solution folder to the solution file
     */
    async addSolutionFolder(folderName: string, parentNode?: SolutionFolderNodeId): Promise<void> {
        log.info(`Adding solution folder: ${folderName}${parentNode?.name ? ` under ${parentNode.name}` : ''}`);

        try {
            if (!folderName.trim() || /["\/\\]/.test(folderName)) {
                throw new Error(t('Invalid solution folder name "{0}"', folderName));
            }
            this.assertFolderNameFree(folderName, parentNode?.guid);

            await this.host.edit((content, file, editor) => editor.addFolder(content, file, folderName, parentNode?.guid));
            log.info(`Successfully added solution folder "${folderName}" to solution`);
        } catch (error) {
            log.error(`Error adding solution folder to solution:`, error);
            throw error;
        }
    }

    /**
     * Finds the GUID of a solution folder by its name
     */
    findSolutionFolderGuid(folderName: string): string | null {
        if (!this.host.solutionFile()?.projects) {
            return null;
        }
        const folder = this.host.solutionFile()!.projects.find(
            p => p.name === folderName && SolutionFileParser.isSolutionFolder(p)
        );
        return folder ? folder.guid : null;
    }

    /**
     * Throws when a sibling already has the name (MSBuild refuses a solution with two folders of one name in one
     * folder, MSB5004); `ownGuid` is the folder being renamed, which may change the case of its own name
     */
    private assertFolderNameFree(name: string, parentGuid: string | undefined, ownGuid?: string): void {
        const parent = parentGuid?.toUpperCase();
        const taken = (this.host.solutionFile()?.projects ?? []).some(project =>
            SolutionFileParser.isSolutionFolder(project)
            && project.guid.toUpperCase() !== ownGuid?.toUpperCase()
            && project.name.toLowerCase() === name.toLowerCase()
            && this.host.solutionFile()!.nestedProjects.find(n => n.childGuid.toUpperCase() === project.guid.toUpperCase())?.parentGuid.toUpperCase() === parent);
        if (taken) {
            throw new Error(t('A solution folder named "{0}" already exists here', name));
        }
    }

    /**
     * Gets the name of a solution folder by its GUID
     */
    private getSolutionFolderName(folderGuid: string): string {
        const folder = this.host.solutionFile()?.projects.find(
            p => p.guid === folderGuid && SolutionFileParser.isSolutionFolder(p)
        );
        if (!folder) {
            throw new Error(`Solution folder "${folderGuid}" not found`);
        }
        return folder.name;
    }

    /**
     * Removes a solution folder from the solution file
     */
    async removeSolutionFolder(folderGuid: string): Promise<void> {
        log.info(`Removing solution folder: ${folderGuid}`);

        try {
            // Identify the folder by GUID: names are only unique among siblings
            const folderName = this.getSolutionFolderName(folderGuid);

            await this.host.edit((content, file, editor) => editor.removeFolder(content, file, folderGuid));
            log.info(`Successfully removed solution folder "${folderName}" from solution`);
        } catch (error) {
            log.error(`Error removing solution folder from solution:`, error);
            throw error;
        }
    }

    /**
     * Renames a solution folder in the solution file
     */
    async renameSolutionFolder(folderGuid: string, newName: string): Promise<void> {
        try {
            const oldName = this.getSolutionFolderName(folderGuid);
            log.info(`Renaming solution folder from "${oldName}" to "${newName}"`);

            if (!newName.trim() || /["\/\\]/.test(newName)) {
                throw new Error(t('Invalid solution folder name "{0}"', newName));
            }
            this.assertFolderNameFree(newName, this.host.solutionFile()?.nestedProjects.find(n => n.childGuid === folderGuid)?.parentGuid, folderGuid);

            await this.host.edit((content, file, editor) => editor.renameFolder(content, file, folderGuid, newName));
            log.info(`Successfully renamed solution folder from "${oldName}" to "${newName}"`);
        } catch (error) {
            log.error(`Error renaming solution folder:`, error);
            throw error;
        }
    }

    /**
     * Adds a solution item (file) to a solution folder
     */
    async addSolutionItem(folderGuid: string, filePath: string): Promise<void> {
        log.info(`Adding solution item "${filePath}" to folder "${folderGuid}"`);

        try {
            // Find the solution folder to get its GUID
            if (!folderGuid) {
                throw new Error(`Solution folder "${folderGuid}" not found`);
            }

            // Calculate relative path from solution directory
            const solutionDir = path.dirname(this.host.solutionPath());
            const relativePath = path.relative(solutionDir, filePath).replace(/\\/g, '/');

            await this.host.edit((content, file, editor) => editor.addItem(content, file, folderGuid, relativePath));
            log.info(`Successfully added solution item "${path.basename(filePath)}" to folder "${folderGuid}"`);
        } catch (error) {
            log.error(`Error adding solution item:`, error);
            throw error;
        }
    }

    /**
     * Removes a solution item (file) from a solution folder
     */
    async removeSolutionItem(filePath: string): Promise<void> {
        log.info(`Removing solution item from solution: ${filePath}`);

        try {
            // Calculate relative path from solution directory
            const solutionDir = path.dirname(this.host.solutionPath());
            const relativePath = path.relative(solutionDir, filePath).replace(/\\/g, '/');

            await this.host.edit((content, _file, editor) => editor.removeItem(content, relativePath));
            log.info(`Successfully removed solution item "${path.basename(filePath)}" from solution`);
        } catch (error) {
            log.error(`Error removing solution item:`, error);
            throw error;
        }
    }

    /**
     * Moves a project, solution folder or solution item into another solution folder (`undefined`: the solution root,
     * not for solution items), like Visual Studio's drag & drop. Refuses a folder into itself or a folder inside it and
     * a name the target already has; a node already there is left alone.
     */
    async moveToSolutionFolder(node: SolutionNodeMove, targetFolderGuid: string | undefined): Promise<void> {
        const solutionFile = this.host.solutionFile();
        if (!solutionFile) {
            throw new Error('The solution is not loaded');
        }
        const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toUpperCase() === b.toUpperCase();
        const parentOf = (guid: string) => solutionFile.nestedProjects.find(n => same(n.childGuid, guid))?.parentGuid;
        const folderOf = (guid: string) => solutionFile.projects.find(p => same(p.guid, guid) && SolutionFileParser.isSolutionFolder(p));
        const target = targetFolderGuid === undefined ? undefined : folderOf(targetFolderGuid);
        if (targetFolderGuid !== undefined && !target) {
            throw new Error(`Solution folder "${targetFolderGuid}" not found`);
        }
        const targetName = target ? `"${target.name}"` : 'the solution';
        const solutionDir = path.dirname(this.host.solutionPath());
        const relative = (file: string) => path.relative(solutionDir, file).split(path.sep).join('/');

        if (node.kind === 'solutionItem') {
            const from = folderOf(node.folderGuid);
            if (!target) {
                throw new Error(t('Solution items belong in a solution folder'));
            }
            if (!from) {
                throw new Error(`Solution folder "${node.folderGuid}" not found`);
            }
            if (same(from.guid, target.guid)) {
                return;
            }
            const itemPath = relative(node.filePath);
            const key = (item: string) => item.replace(/\\/g, '/').toLowerCase();
            if (this.host.getSolutionItems(target).some(item => key(item) === key(itemPath))) {
                throw new Error(target ? t('"{0}" already contains {1}', target.name, path.basename(node.filePath)) : t('The solution already contains {0}', path.basename(node.filePath)));
            }
            await this.host.edit((content, file, editor) => editor.moveItem(content, file, from.guid, target.guid, itemPath));
            log.info(`Moved solution item ${itemPath} to ${targetName}`);
            return;
        }

        const moving = node.kind === 'project'
            ? solutionFile.projects.find(p => !SolutionFileParser.isSolutionFolder(p)
                && path.resolve(solutionDir, p.path) === path.resolve(node.projectPath))
            : folderOf(node.folderGuid);
        if (!moving) {
            throw new Error(node.kind === 'project' ? t('{0} is not in the solution', path.basename(node.projectPath)) : t('The solution folder is not in the solution'));
        }
        const currentParent = parentOf(moving.guid);
        if (target ? same(currentParent, target.guid) : !currentParent) {
            return;
        }
        for (let guid = target?.guid, depth = 0; guid && depth < 64; guid = parentOf(guid), depth++) {
            if (same(guid, moving.guid)) {
                throw new Error(t('"{0}" cannot be moved into itself or a folder inside it', moving.name));
            }
        }
        const siblings = solutionFile.projects.filter(p => target ? same(parentOf(p.guid), target.guid) : !parentOf(p.guid));
        if (siblings.some(p => p.name.toLowerCase() === moving.name.toLowerCase())) {
            throw new Error(target ? t('"{0}" already contains "{1}"', target.name, moving.name) : t('The solution already contains "{0}"', moving.name));
        }

        await this.host.edit((content, file, editor) => node.kind === 'project'
            ? editor.moveProject(content, file, moving, target?.guid)
            : editor.moveFolder(content, file, moving.guid, target?.guid));
        log.info(`Moved "${moving.name}" to ${targetName}`);
    }

    /** How many projects (not folders) are in the solution folder, its subfolders included: they leave the solution with it */
    projectCountIn(folderGuid: string): number {
        const solutionFile = this.host.solutionFile();
        if (!solutionFile) {
            return 0;
        }
        return childGuidsOf(solutionFile, folderGuid)
            .map(guid => solutionFile.projects.find(project => sameGuid(project.guid, guid)))
            .filter(project => project && !SolutionFileParser.isSolutionFolder(project)).length;
    }

    /**
     * Path of a solution folder as `dotnet sln add --solution-folder` expects it, e.g. `Libs/Inner`
     */
    getSolutionFolderPath(folderGuid: string): string | undefined {
        const solutionFile = this.host.solutionFile();
        return solutionFile && folderPathOf(solutionFile, folderGuid);
    }
}
