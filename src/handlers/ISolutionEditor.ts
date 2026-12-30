import { SolutionFile, SolutionProject } from '../types/solution';

/** A project entry written by us (a type `dotnet sln add` does not handle), as Visual Studio writes it */
export interface NewProjectEntry {
    /** The project file: its extension gives the project type */
    readonly projectPath: string;
    /** The project file relative to the solution, with `/` */
    readonly relativePath: string;
    /** Its GUID in a .sln (the project's own when no other entry has it, else a new one); a .slnx has none */
    readonly guid: string;
    /** The solution folder it goes into (`Libs/Inner`), none: the root */
    readonly folderPath?: string;
}

/**
 * The edits of a solution file, the same operations for .sln and .slnx: each takes the file's text (and the model parsed from
 * it, where the edit needs the folders' hierarchy) and returns the new text; the rest of the text stays as it was. Folders
 * and solution items are named by their GUID as the model has them (a .slnx folder's GUID is derived from its path).
 * Throws when the edit cannot be made (a folder that is not there, a name the target folder already has).
 */
export interface ISolutionEditor {
    /** A solution folder named `name` at the root or in the folder `parentGuid` */
    addFolder(content: string, file: SolutionFile, name: string, parentGuid?: string): string;
    /** The folder with everything in it: its subfolders, projects and solution items */
    removeFolder(content: string, file: SolutionFile, folderGuid: string): string;
    renameFolder(content: string, file: SolutionFile, folderGuid: string, newName: string): string;
    /** Moves a solution folder into another one (`targetGuid`), or to the root (undefined) */
    moveFolder(content: string, file: SolutionFile, folderGuid: string, targetGuid: string | undefined): string;

    /** A solution item (`relativePath`, with `/`) in a solution folder */
    addItem(content: string, file: SolutionFile, folderGuid: string, relativePath: string): string;
    /** The solution item, from whichever folder has it */
    removeItem(content: string, relativePath: string): string;
    moveItem(content: string, file: SolutionFile, fromGuid: string, toGuid: string, relativePath: string): string;

    /** A project entry (for the types `dotnet sln add` does not handle) */
    addProject(content: string, file: SolutionFile, entry: NewProjectEntry): string;
    /** The project's entry, its configuration lines and the build dependencies on it; solution folders stay */
    removeProject(content: string, project: SolutionProject): string;
    /** Moves a project into a solution folder (`targetGuid`), or to the root (undefined) */
    moveProject(content: string, file: SolutionFile, project: SolutionProject, targetGuid: string | undefined): string;
    /** The project file was renamed: its entry's path (and in a .sln its name); the GUID and solution folder stay */
    renameProject(content: string, oldRelativePath: string, newRelativePath: string, newName: string): string;
}
