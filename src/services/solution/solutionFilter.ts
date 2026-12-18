import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { t } from '../../core/i18n';
import { stripBom } from '../../core/jsonc';

/** A solution filter (`.slnf`): the solution it filters and the projects it loads (absolute, normalized) */
export interface SolutionFilter {
    readonly solutionPath: string;
    readonly projects: readonly string[];
}

export function isSolutionFilter(file: string): boolean {
    return /\.slnf$/i.test(file);
}

/** What tells one version of a filter file from another (a session is remembered per version) */
export function filterHash(content: string): string {
    return crypto.createHash('sha1').update(content).digest('hex');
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
    // A filter saved as UTF-8 with a byte order mark (Notepad, PowerShell 5) opens as in MSBuild and Visual Studio
    const json = JSON.parse(stripBom(await read(filterPath))) as { solution?: { path?: unknown; projects?: unknown } };
    const relative = json.solution?.path;
    if (typeof relative !== 'string' || !relative) {
        throw new Error(t('{0} has no solution.path', path.basename(filterPath)));
    }
    const solutionPath = path.resolve(path.dirname(filterPath), toNative(relative));
    if (!exists(solutionPath)) {
        throw new Error(t('{0}: {1} not found', path.basename(filterPath), relative));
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
    // The projects with backslashes, as Visual Studio writes them: MSBuild before 18.3 (SDK 10.0.1xx, Visual Studio 2022) compares them
    // with the solution's entries unchanged on Windows and refuses `src/App/App.csproj` (MSB5028); every MSBuild reads `\` on every system
    const backslash = (p: string) => p.split(path.sep).join('\\');
    return JSON.stringify({
        solution: {
            path: filterPath ? slash(path.relative(path.dirname(filterPath), solutionPath)) : solutionPath,
            projects: projectPaths.map(project => backslash(path.relative(solutionDir, project))),
        },
    }, null, 2) + '\n';
}

/**
 * The solution of a filter was renamed: `solution.path` names the new file (relative as before, with the separator it used), the rest of
 * the filter stays (Visual Studio writes it as 2-space JSON). Returns the content before and after.
 */
export async function retargetSolutionFilter(filterPath: string, newSolutionPath: string): Promise<{ before: string; after: string }> {
    const before = await fs.promises.readFile(filterPath, 'utf8');
    const json = JSON.parse(stripBom(before)) as { solution?: { path?: unknown } };
    const old = json.solution?.path;
    if (!json.solution || typeof old !== 'string') {
        throw new Error(t('{0} has no solution.path', path.basename(filterPath)));
    }
    const separator = old.includes('\\') ? '\\' : '/';
    json.solution.path = path.isAbsolute(toNative(old))
        ? newSolutionPath
        : path.relative(path.dirname(filterPath), newSolutionPath).split(path.sep).join(separator);
    // A byte order mark stays
    let after = (before === stripBom(before) ? '' : '\uFEFF') + JSON.stringify(json, null, 2) + (/\r?\n$/.test(before) ? '\n' : '');
    if (before.includes('\r\n')) {
        after = after.replace(/\n/g, '\r\n');
    }
    await fs.promises.writeFile(filterPath, after, 'utf8');
    return { before, after };
}
