import * as path from 'path';

/**
 * Where the language server's solution filter goes: `.vs/<solution name>/<solution name>.slnf` in the workspace folder, where Visual
 * Studio keeps its per-user state (and which .NET repositories ignore in git)
 */
export function languageServerFilterPath(folder: string, solutionPath: string): string {
    const name = path.basename(solutionPath, path.extname(solutionPath));
    return path.join(folder, '.vs', name, `${name}.slnf`);
}

/** `.vs/<name>/<name>.slnf`: a filter we wrote for the language server */
const OUR_FILTER = /^\.vs\/([^/]+)\/\1\.slnf$/;

const relativeTo = (folder: string, file: string) => path.relative(folder, file).split(path.sep).join('/');

interface UnloadState {
    readonly folder: string;
    readonly solution: string;
    /** How many projects of the solution are unloaded */
    readonly unloaded: number;
    /** `dotnet.defaultSolution` now ('' when unset) */
    readonly configured: string;
    /** The workspace has other solutions: without the setting the C# extension would ask which to open */
    readonly severalSolutions: boolean;
}

/**
 * Visual Studio unloads a project from everything, IntelliSense included. While projects are unloaded the C# language server gets a
 * solution filter of the others (`dotnet.defaultSolution`, then a restart); after the last reload the setting goes back: the solution
 * itself when the workspace has several, else no setting. A setting of the user's own is left alone when nothing is unloaded.
 */
export function unloadSetting(state: UnloadState): { value: string | undefined } | 'keep' {
    const filter = relativeTo(state.folder, languageServerFilterPath(state.folder, state.solution));
    if (state.unloaded > 0) {
        return state.configured === filter ? 'keep' : { value: filter };
    }
    // Ours: the filter of this solution, or of its old name (the solution was renamed)
    if (state.configured !== filter && !OUR_FILTER.test(state.configured)) {
        return 'keep';
    }
    return { value: state.severalSolutions ? relativeTo(state.folder, state.solution) : undefined };
}
