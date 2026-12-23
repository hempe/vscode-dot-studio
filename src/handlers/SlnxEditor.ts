import { ISolutionEditor, NewProjectEntry } from './ISolutionEditor';
import { folderSegmentsOf } from './solutionFolders';
import { SolutionFile, SolutionProject } from '../types/solution';
import { SolutionXFileEditor } from '../parsers/solutionXFileEditor';
import { renameProjectInSlnx } from '../parsers/projectRename';
import { slnxProjectType } from '../parsers/projectKind';

/** The folder path's names (`Libs/Inner` → `['Libs', 'Inner']`), none for the root */
const segmentsOf = (folderPath: string | undefined) => folderPath ? folderPath.split(/[\\/]/).filter(Boolean) : [];

/**
 * The edits of a .slnx: XML whose folders are flat, the hierarchy in their `Name="/a/b/"`. SolutionXFileEditor's text edits,
 * with the folders named by their path instead of the GUID the model gives them.
 */
export const slnxEditor: ISolutionEditor = {
    addFolder(content: string, file: SolutionFile, name: string, parentGuid?: string): string {
        const parent = parentGuid ? folderSegmentsOf(file, parentGuid) : [];
        return SolutionXFileEditor.addFolder(content, [...parent, name]);
    },

    removeFolder(content: string, file: SolutionFile, folderGuid: string): string {
        return SolutionXFileEditor.removeFolder(content, folderSegmentsOf(file, folderGuid));
    },

    renameFolder(content: string, file: SolutionFile, folderGuid: string, newName: string): string {
        return SolutionXFileEditor.renameFolder(content, folderSegmentsOf(file, folderGuid), newName);
    },

    moveFolder(content: string, file: SolutionFile, folderGuid: string, targetGuid: string | undefined): string {
        const target = targetGuid ? folderSegmentsOf(file, targetGuid) : [];
        return SolutionXFileEditor.moveFolder(content, folderSegmentsOf(file, folderGuid), target);
    },

    addItem(content: string, file: SolutionFile, folderGuid: string, relativePath: string): string {
        return SolutionXFileEditor.addFile(content, folderSegmentsOf(file, folderGuid), relativePath);
    },

    removeItem(content: string, relativePath: string): string {
        return SolutionXFileEditor.removeFile(content, relativePath);
    },

    moveItem(content: string, file: SolutionFile, fromGuid: string, toGuid: string, relativePath: string): string {
        return SolutionXFileEditor.moveFile(content, folderSegmentsOf(file, fromGuid), relativePath, folderSegmentsOf(file, toGuid));
    },

    addProject(content: string, _file: SolutionFile, entry: NewProjectEntry): string {
        return SolutionXFileEditor.addProject(content, segmentsOf(entry.folderPath), entry.relativePath, slnxProjectType(entry.projectPath));
    },

    removeProject(content: string, project: SolutionProject): string {
        return SolutionXFileEditor.removeProject(content, project.path);
    },

    moveProject(content: string, file: SolutionFile, project: SolutionProject, targetGuid: string | undefined): string {
        const target = targetGuid ? folderSegmentsOf(file, targetGuid) : [];
        return SolutionXFileEditor.moveProject(content, project.path, target);
    },

    renameProject(content: string, oldRelativePath: string, newRelativePath: string): string {
        return renameProjectInSlnx(content, oldRelativePath, newRelativePath);
    },
};
