import * as vscode from 'vscode';
import { CSHARP_EXTENSIONS, csharpBackend, DOTRUSH_EXTENSION } from './csharpExtensionCheck';
import { SolutionDiscovery } from '../solution/solutionDiscovery';
import { syncLanguageServerSolution } from './languageServerSolution';
import { languageServerFilterPath, unloadSetting } from './languageServerUnload';
import { UnloadedProjects } from '../solution/unloadedProjects';
import { solutionFilterContent } from '../solution/solutionFilter';
import * as fs from 'fs';
import { openInLanguageServer } from '../refactoring/csharpServer';
import * as path from 'path';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';

const log = logger('LanguageServerSolution');

/**
 * `dotnet.defaultSolution` as the C# extension reads it: a window setting (it cannot be written per folder), relative to the folder in
 * a single-folder window, absolute in a multi-root workspace. Read back relative to the folder, so both compare alike.
 */
export function readDefaultSolution(folder: string): string {
    const value = vscode.workspace.getConfiguration('dotnet').get<string>('defaultSolution', '');
    if (path.isAbsolute(value)) {
        const relative = path.relative(folder, value);
        return relative.startsWith('..') || path.isAbsolute(relative) ? value : relative.split(path.sep).join('/');
    }
    return value;
}

export async function writeDefaultSolution(folder: string, relative: string | undefined): Promise<void> {
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const value = relative !== undefined && multiRoot ? path.join(folder, relative) : relative;
    await vscode.workspace.getConfiguration('dotnet').update('defaultSolution', value, vscode.ConfigurationTarget.Workspace);
}

/**
 * DotRush's server loads what `dotrush.roslyn.projectOrSolutionFiles` names (a workspace setting, an array; relative paths are read from
 * the first workspace folder, its working directory). Read back relative to the folder, like `dotnet.defaultSolution`.
 */
export function readDotRushSolution(folder: string): string {
    const value = vscode.workspace.getConfiguration('dotrush').get<string[]>('roslyn.projectOrSolutionFiles', [])?.[0] ?? '';
    if (path.isAbsolute(value)) {
        const relative = path.relative(folder, value);
        return relative.startsWith('..') || path.isAbsolute(relative) ? value : relative.split(path.sep).join('/');
    }
    return value;
}

export async function writeDotRushSolution(folder: string, relative: string | undefined): Promise<void> {
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const value = relative !== undefined && multiRoot ? path.join(folder, relative) : relative;
    await vscode.workspace.getConfiguration('dotrush').update('roslyn.projectOrSolutionFiles', value === undefined ? undefined : [value], vscode.ConfigurationTarget.Workspace);
}

/** Has DotRush load its setting again (its server reads it at the start and on this command only) */
async function reloadDotRush(): Promise<void> {
    if (vscode.extensions.getExtension(DOTRUSH_EXTENSION)?.isActive) {
        await vscode.commands.executeCommand('dotrush.reloadWorkspace');
    }
}

/** After the Solution Explorer switched to another solution: offer to load it in the C# language server too */
export async function offerLanguageServerSolution(solutionPath: string): Promise<void> {
    try {
        const folders = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
        const backend = csharpBackend();
        const dotRush = backend === 'dotrush';
        const extension = Object.values(CSHARP_EXTENSIONS).map(id => vscode.extensions.getExtension(id)).find(found => !!found);
        await syncLanguageServerSolution(solutionPath, {
            csharpExtension: backend !== undefined,
            useOmnisharp: !dotRush && vscode.workspace.getConfiguration('dotnet').get<boolean>('server.useOmnisharp', false),
            workspaceFolders: folders,
            solutionsInWorkspace: (await Promise.all(folders.map(folder => SolutionDiscovery.findSolutionFiles(folder, 6)))).flat(),
            configured: folder => dotRush ? readDotRushSolution(folder) : readDefaultSolution(folder),
            ask: async name => {
                const load = t('Load');
                const answer = await vscode.window.showInformationMessage(dotRush
                    ? t('Load {0} in DotRush too? This sets dotrush.roslyn.projectOrSolutionFiles in the workspace settings and reloads its workspace.', name)
                    : t('Load {0} in the C# language server too? This sets dotnet.defaultSolution in the workspace settings and restarts the server.', name),
                    load, t('Not Now'));
                return answer === load;
            },
            write: (folder, value) => dotRush ? writeDotRushSolution(folder, value) : writeDefaultSolution(folder, value),
            restart: async () => {
                if (dotRush) {
                    await reloadDotRush();
                } else if (extension?.isActive) {
                    await vscode.commands.executeCommand('dotnet.restartServer');
                }
            },
        });
    } catch (error) {
        log.warn('Could not hand the solution to the C# language server:', error);
    }
}

/**
 * Unload Project for the C# language server too, as in Visual Studio: while projects of the solution are unloaded the server opens a
 * solution filter of the others (`.vs/<solution>/<solution>.slnf`, with a `.gitignore` of `*` next to it); after the last reload the
 * setting goes back. The server restarts when what it should load changed.
 */
export async function applyUnloadedToLanguageServer(solutionPath: string, projectPaths: readonly string[]): Promise<void> {
    try {
        const backend = csharpBackend();
        const dotRush = backend === 'dotrush';
        const extension = Object.values(CSHARP_EXTENSIONS).map(id => vscode.extensions.getExtension(id)).find(found => !!found);
        if (!backend || (!dotRush && vscode.workspace.getConfiguration('dotnet').get<boolean>('server.useOmnisharp', false))) {
            return;
        }
        const folder = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath).find(candidate => {
            const relative = path.relative(candidate, solutionPath);
            return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
        });
        if (!folder) {
            return; // a temporary solution: the setting cannot name it
        }
        const unloaded = UnloadedProjects.list(solutionPath);
        let filterChanged = false;
        if (unloaded.length > 0) {
            const filter = languageServerFilterPath(folder, solutionPath);
            const content = solutionFilterContent(solutionPath, projectPaths.filter(project => !UnloadedProjects.isUnloaded(solutionPath, project)));
            const before = await fs.promises.readFile(filter, 'utf8').catch(() => '');
            if (before !== content) {
                await fs.promises.mkdir(path.dirname(filter), { recursive: true });
                await fs.promises.writeFile(path.join(path.dirname(filter), '.gitignore'), '*\n');
                await fs.promises.writeFile(filter, content);
                filterChanged = before !== '';
            }
        }
        const solutions = (await SolutionDiscovery.findSolutionFiles(folder, 6));
        const decision = unloadSetting({
            folder, solution: solutionPath, unloaded: unloaded.length,
            configured: dotRush ? readDotRushSolution(folder) : readDefaultSolution(folder),
            severalSolutions: solutions.length > 1,
        });
        if (decision !== 'keep') {
            await (dotRush ? writeDotRushSolution(folder, decision.value) : writeDefaultSolution(folder, decision.value));
        }
        if (dotRush) {
            // DotRush loads solution filters too; it reads its setting again on a reload of its workspace
            if (decision !== 'keep' || filterChanged) {
                await reloadDotRush();
            }
            return;
        }
        // The server opens the filter (or the solution again) now; the setting is what it opens when VS Code starts the next time
        if ((decision !== 'keep' || filterChanged) && extension?.isActive) {
            const target = unloaded.length > 0 ? languageServerFilterPath(folder, solutionPath) : solutionPath;
            if (!await openInLanguageServer(target)) {
                await vscode.commands.executeCommand('dotnet.restartServer');
            }
        }
    } catch (error) {
        log.warn('Could not hand the unloaded projects to the C# language server:', error);
    }
}
