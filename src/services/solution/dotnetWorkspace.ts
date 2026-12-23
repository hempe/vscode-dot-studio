import { SolutionDiscovery } from './solutionDiscovery';
import { findProjectFiles } from './tempSolution';

/**
 * Whether one of the folders holds a .NET solution or a project file, in it or a few folders down (the projects of the temporary
 * solution: a folder whose projects are all in subfolders opens as one, #84). Solutions only in subfolders count although nothing
 * opens by itself there (#142): the user opens one with Open Solution.... Decides
 * the context key that turns on the Solution Explorer, the Error List and the F5 / Ctrl+F5 bindings: in a Node or Python
 * folder these must stay VS Code's own, even when a command of this extension (Create New Project...) activated it.
 */
export async function workspaceHasDotnetFiles(folders: readonly string[]): Promise<boolean> {
    for (const folder of folders) {
        if ((await SolutionDiscovery.findSolutionFiles(folder)).length > 0) {
            return true;
        }
        if ((await findProjectFiles(folder)).length > 0) {
            return true;
        }
    }
    return false;
}
