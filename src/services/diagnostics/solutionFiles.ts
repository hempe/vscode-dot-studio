import { SolutionService } from '../solution/solutionService';
import { UnloadedProjects } from '../solution/unloadedProjects';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { SolutionFiles, solutionFileIndex } from './cutBuildPath';

let cached: { readonly stamp: string; readonly files: SolutionFiles } | undefined;

/**
 * The files MSBuild lists for the active solution's loaded projects, by name (#70: the file of a build path cut to its name).
 * Built again only when a project's list or the solution's projects changed.
 */
export function activeSolutionFiles(): SolutionFiles | undefined {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        return undefined;
    }
    const items = ProjectItemsService.instance;
    // An unloaded project is not built: its files can't be in a build's message
    const projects = [...solution.projects.keys()].filter(project => !UnloadedProjects.isUnloaded(solution.solutionPath, project));
    const stamp = projects.map(project => `${project}|${items.version(project)}`).join('\n');
    if (cached?.stamp !== stamp) {
        cached = { stamp, files: solutionFileIndex(projects.map(project => ({ project, files: items.get(project)?.files() }))) };
    }
    return cached.files;
}
