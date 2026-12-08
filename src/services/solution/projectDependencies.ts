import * as path from 'path';
import { ProjectFileParser } from '../../parsers/projectFileParser';

/** The project files a project references (`ProjectReference`), absolute */
export async function projectReferencesOf(projectPath: string): Promise<string[]> {
    const dependencies = await new ProjectFileParser().parseDependencies(projectPath);
    return dependencies.filter(d => d.type === 'ProjectReference' && d.path)
        .map(d => path.normalize(path.resolve(path.dirname(projectPath), d.path!.replace(/[\\/]/g, path.sep))));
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
