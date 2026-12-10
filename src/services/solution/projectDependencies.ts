import * as path from 'path';
import { ProjectFileParser } from '../../parsers/projectFileParser';

/** The project files that `ProjectReference`s of a project point to, absolute ( `\\` or `/` in the `Include`) */
export function referencedProjectPaths(projectPath: string, dependencies: readonly { type?: string; path?: string }[]): string[] {
    return dependencies.filter(d => d.type === 'ProjectReference' && d.path)
        .map(d => path.normalize(path.resolve(path.dirname(projectPath), d.path!.replace(/[\\/]/g, path.sep))));
}

/** The project files a project references (`ProjectReference`), absolute, read from its file */
export async function projectReferencesOf(projectPath: string): Promise<string[]> {
    return referencedProjectPaths(projectPath, await new ProjectFileParser().parseDependencies(projectPath));
}

/**
 * The references of a solution's projects from what its `Project`s have already read (no file read on every tree refresh);
 * a project the solution does not have is read from its file
 */
export function solutionReferencesOf(projects: ReadonlyMap<string, { readonly projectReferences: readonly string[] }> | undefined):
    (project: string) => Promise<string[]> {
    return async project => {
        const known = projects?.get(path.normalize(project));
        return known ? [...known.projectReferences] : projectReferencesOf(project);
    };
}

/**
 * Visual Studio's Load Direct Dependencies / Load Entire Dependency Tree: the unloaded projects the given ones reference, directly or
 * through other projects (loaded or not; each project once, cycles end)
 */
export async function dependenciesToLoad(
    projects: readonly string[], depth: 'direct' | 'tree',
    referencesOf: (project: string) => Promise<string[]>, unloaded: ReadonlySet<string>,
): Promise<string[]> {
    const seen = new Set(projects.map(p => path.normalize(p)));
    const found: string[] = [];
    let level = [...seen];
    while (level.length > 0) {
        const next: string[] = [];
        for (const project of level) {
            for (const reference of await referencesOf(project)) {
                const normalized = path.normalize(reference);
                if (seen.has(normalized)) { continue; }
                seen.add(normalized);
                if (unloaded.has(normalized)) { found.push(normalized); }
                next.push(normalized);
            }
        }
        level = depth === 'tree' ? next : [];
    }
    return found;
}

/**
 * Of the given projects, those that need an unloaded project, directly or through others: what Load Entire Dependency Tree
 * would load something for. One walk back from the unloaded projects over the references (not one walk per project), so a big
 * solution's tree refresh stays cheap.
 */
export function projectsNeedingUnloaded(references: ReadonlyMap<string, readonly string[]>, unloaded: ReadonlySet<string>): Set<string> {
    const referencedBy = new Map<string, string[]>();
    for (const [project, referenced] of references) {
        for (const reference of referenced) {
            const key = path.normalize(reference);
            const list = referencedBy.get(key) ?? [];
            list.push(path.normalize(project));
            referencedBy.set(key, list);
        }
    }
    const needing = new Set<string>();
    const queue = [...unloaded].map(p => path.normalize(p));
    while (queue.length > 0) {
        for (const project of referencedBy.get(queue.pop()!) ?? []) {
            if (!needing.has(project)) {
                needing.add(project);
                queue.push(project);
            }
        }
    }
    return needing;
}
