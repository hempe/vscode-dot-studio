import * as path from 'path';
import { sln } from '../../core/utils';
import { PROJECT_FILE } from './tempSolution';
import { solutionForProject } from './solutionForProject';
import { isSolutionFilter, readSolutionFilter } from './solutionFilter';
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

/**
 * The folder the window opens on for a file opened without a folder: the file's own; for a solution filter the folder that holds the
 * filter and its solution (`filters/Web.slnf` → `../App.slnx`), unless that is a drive's root (or another drive): then the solution's
 */
export async function folderToOpen(target: string): Promise<string> {
    const filter = isSolutionFilter(target) ? await readSolutionFilter(target).catch(() => undefined) : undefined;
    if (!filter) {
        return path.dirname(target);
    }
    const solutionDir = path.dirname(filter.solutionPath);
    const common = commonParent(path.dirname(target), solutionDir);
    return common && path.parse(common).root !== common ? common : solutionDir;
}

/** The deepest folder both are in, or undefined on different drives */
function commonParent(a: string, b: string): string | undefined {
    let candidate = path.resolve(a);
    const other = path.resolve(b);
    for (;;) {
        const relative = path.relative(candidate, other);
        if (!relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
            return candidate;
        }
        const up = path.dirname(candidate);
        if (up === candidate) {
            return undefined;
        }
        candidate = up;
    }
}
