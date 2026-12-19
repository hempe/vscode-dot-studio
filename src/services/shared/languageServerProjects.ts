import * as path from 'path';
import { pathKey } from '../project/items/projectItems';
import { createSolutionFileHandler } from '../../handlers/createSolutionFileHandler';
import { isSolutionFilter, readSolutionFilter } from '../solution/solutionFilter';

/**
 * The projects the C# language server has loaded in this window. Roslyn's `solution/open` adds the projects of what it opens and never
 * removes any, and a restart reopens the C# extension's own solution (it reads `dotnet.defaultSolution` only in a new window): a
 * project left out by a filter or Unload Project stays in the server until the window reloads (#64).
 */
export class LanguageServerProjects {
    private loaded: Map<string, string> | undefined;

    /** @param start what the server opened at its start (undefined when not known) */
    constructor(private readonly start: () => Promise<readonly string[] | undefined>) {}

    /** The server has not started yet: it opens what the setting names now, these projects */
    startsWith(projects: readonly string[]): void {
        this.loaded = new Map(projects.map(p => [pathKey(path.normalize(p)), p]));
    }

    /** Records that the server opens `projects`; returns the ones it keeps loaded although they are not among them */
    async open(projects: readonly string[]): Promise<string[]> {
        if (!this.loaded) {
            const started = await this.start();
            // another open may have come first while the start was read
            this.loaded ??= new Map((started ?? []).map(p => [pathKey(path.normalize(p)), p]));
        }
        const wanted = new Set(projects.map(p => pathKey(path.normalize(p))));
        const kept = [...this.loaded].filter(([key]) => !wanted.has(key)).map(([, p]) => p);
        for (const p of projects) {
            this.loaded.set(pathKey(path.normalize(p)), p);
        }
        return kept;
    }
}

/** The projects (absolute) the server loads for a solution or solution filter; undefined when the file cannot be read */
export async function projectsOfSolutionFile(file: string): Promise<string[] | undefined> {
    try {
        if (isSolutionFilter(file)) {
            return [...(await readSolutionFilter(file)).projects];
        }
        const handler = createSolutionFileHandler(file);
        const solution = await handler.parse(await handler.read());
        return solution.projects
            .map(project => project.path.replace(/[\\/]/g, path.sep))
            .filter(project => /\.\w+proj$/i.test(project))
            .map(project => path.normalize(path.resolve(path.dirname(file), project)));
    } catch {
        return undefined;
    }
}
