import * as path from 'path';
import { pathKey } from '../project/items/projectItems';

/** What the decision needs from VS Code and the C# extension (injected, so it is testable) */
export interface LanguageServerSolutionDeps {
    /** Microsoft's C# extension or the Open VSX one is installed (their Roslyn server reads `dotnet.defaultSolution` when it starts) */
    readonly csharpExtension: boolean;
    /** `dotnet.server.useOmnisharp`: OmniSharp picks its solution another way */
    readonly useOmnisharp: boolean;
    readonly workspaceFolders: readonly string[];
    /** All solution files of the workspace: with one, the C# extension opens it without the setting */
    readonly solutionsInWorkspace: readonly string[];
    /** `dotnet.defaultSolution` of a workspace folder, relative to it as the C# extension reads it ('' when unset) */
    configured(folder: string): string;
    /** Whether to load this solution in the language server too (the setting goes into .vscode/settings.json, often the team's file) */
    ask(solutionName: string): Promise<boolean>;
    write(folder: string, value: string): Promise<void>;
    /** Has the running server open this solution: it reads the setting only at its first start, and a restart reopens what it had */
    open(solutionPath: string): Promise<void>;
}

/**
 * Visual Studio has one solution open for everything; in VS Code the C# language server picks its own (`dotnet.defaultSolution`, else
 * it asks when there are several). After the Solution Explorer opens another solution, this asks to load the same one in the server:
 * the setting, relative to the workspace folder, and the running server opens it. Nothing for a single solution, OmniSharp, no C# extension,
 * or a solution outside the workspace folders (a temporary solution: the setting cannot name it).
 */
export async function syncLanguageServerSolution(solutionPath: string, deps: LanguageServerSolutionDeps): Promise<void> {
    if (!deps.csharpExtension || deps.useOmnisharp || deps.solutionsInWorkspace.length < 2) {
        return;
    }
    const folder = deps.workspaceFolders.find(candidate => {
        const relative = path.relative(candidate, solutionPath);
        return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
    });
    if (!folder) {
        return;
    }
    const value = path.relative(folder, solutionPath).split(path.sep).join('/');
    const configured = deps.configured(folder);
    if (configured && pathKey(path.resolve(folder, configured)) === pathKey(path.resolve(solutionPath))) {
        return;
    }
    if (!await deps.ask(path.basename(solutionPath))) {
        return;
    }
    await deps.write(folder, value);
    await deps.open(solutionPath);
}
