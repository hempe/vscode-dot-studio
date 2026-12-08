import * as path from 'path';
import { sln } from '../../core/utils';
import { PROJECT_FILE } from './tempSolution';
import { solutionForProject } from './solutionForProject';
import { isSolutionFilter } from './solutionFilter';
import type { DiscoveredSolution } from './solutionDiscovery';

/**
 * What Open in Solution Explorer opens for a file of VS Code's Explorer: a solution or solution filter as it is; a project with the solution in its
 * folder or the one above that lists it (Visual Studio's search, as for a double-clicked project), else as a temporary solution
 * with exactly that project; any other file nothing
 */
export async function whatToOpen(filePath: string): Promise<DiscoveredSolution | undefined> {
    if (sln(filePath) || isSolutionFilter(filePath)) {
        return { kind: 'solution', solutionPath: filePath };
    }
    if (!PROJECT_FILE.test(filePath)) {
        return undefined;
    }
    const solutionPath = await solutionForProject(filePath);
    return solutionPath
        ? { kind: 'solution', solutionPath }
        : { kind: 'temporary', key: filePath, name: path.parse(filePath).name, projects: [filePath] };
}
