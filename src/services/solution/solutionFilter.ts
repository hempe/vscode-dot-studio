import * as fs from 'fs';
import * as path from 'path';

/** A solution filter (`.slnf`): the solution it filters and the projects it loads (absolute, normalized) */
export interface SolutionFilter {
    readonly solutionPath: string;
    readonly projects: readonly string[];
}

export function isSolutionFilter(file: string): boolean {
    return /\.slnf$/i.test(file);
}

/** Paths in a filter use `\\` (Visual Studio) or `/`; either works on every system */
const toNative = (p: string) => p.replace(/[\\/]/g, path.sep);

/**
 * Reads a solution filter: `solution.path` is relative to the filter (or absolute), `solution.projects` relative to the solution
 * (Microsoft Learn, "Solution filters in MSBuild"). Throws when the JSON is invalid, the path is missing or the solution is gone.
 */
export async function readSolutionFilter(
    filterPath: string,
    read: (file: string) => Promise<string> = file => fs.promises.readFile(file, 'utf8'),
    exists: (file: string) => boolean = fs.existsSync,
): Promise<SolutionFilter> {
    const json = JSON.parse(await read(filterPath)) as { solution?: { path?: unknown; projects?: unknown } };
    const relative = json.solution?.path;
    if (typeof relative !== 'string' || !relative) {
        throw new Error(`${path.basename(filterPath)} has no solution.path`);
    }
    const solutionPath = path.resolve(path.dirname(filterPath), toNative(relative));
    if (!exists(solutionPath)) {
        throw new Error(`${path.basename(filterPath)}: ${relative} not found`);
    }
    const projects = Array.isArray(json.solution?.projects) ? json.solution!.projects as unknown[] : [];
    return {
        solutionPath,
        projects: projects.filter((p): p is string => typeof p === 'string')
            .map(p => path.normalize(path.resolve(path.dirname(solutionPath), toNative(p)))),
    };
}

/**
 * The content of a solution filter that loads `projectPaths` of the solution. With `filterPath`, the solution path is written relative
 * to it (a filter the user keeps); without, absolute (the temporary build filter in the temp folder).
 */
export function solutionFilterContent(solutionPath: string, projectPaths: readonly string[], filterPath?: string): string {
    const solutionDir = path.dirname(solutionPath);
    const slash = (p: string) => p.split(path.sep).join('/');
    return JSON.stringify({
        solution: {
            path: filterPath ? slash(path.relative(path.dirname(filterPath), solutionPath)) : solutionPath,
            projects: projectPaths.map(project => slash(path.relative(solutionDir, project))),
        },
    }, null, 2) + '\n';
}
