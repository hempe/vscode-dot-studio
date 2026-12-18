import * as vscode from 'vscode';
import { CSHARP_EXTENSIONS } from './csharpExtensionCheck';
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

/** After the Solution Explorer switched to another solution: offer to load it in the C# language server too */
export async function offerLanguageServerSolution(solutionPath: string): Promise<void> {
    try {
        const folders = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
        const extension = Object.values(CSHARP_EXTENSIONS).map(id => vscode.extensions.getExtension(id)).find(found => !!found);
        await syncLanguageServerSolution(solutionPath, {
            csharpExtension: !!extension,
            useOmnisharp: vscode.workspace.getConfiguration('dotnet').get<boolean>('server.useOmnisharp', false),
            workspaceFolders: folders,
            solutionsInWorkspace: (await Promise.all(folders.map(folder => SolutionDiscovery.findSolutionFiles(folder, 6)))).flat(),
            configured: folder => readDefaultSolution(folder),
            ask: async name => {
                const load = t('Load');
                const answer = await vscode.window.showInformationMessage(
                    t('Load {0} in the C# language server too? This sets dotnet.defaultSolution in the workspace settings and restarts the server.', name),
                    load, t('Not Now'));
                return answer === load;
            },
            write: (folder, value) => writeDefaultSolution(folder, value),
            // The setting is what the server opens at its next start; a restart alone reopens the solution it had (#47)
            open: async solution => {
                if (extension?.isActive && !await openInLanguageServer(solution)) {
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
        const extension = Object.values(CSHARP_EXTENSIONS).map(id => vscode.extensions.getExtension(id)).find(found => !!found);
        if (!extension || vscode.workspace.getConfiguration('dotnet').get<boolean>('server.useOmnisharp', false)) {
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
            configured: readDefaultSolution(folder),
            severalSolutions: solutions.length > 1,
        });
        if (decision !== 'keep') {
            await writeDefaultSolution(folder, decision.value);
        }
        // The server opens the filter (or the solution again) now; the setting is what it opens when VS Code starts the next time
        if ((decision !== 'keep' || filterChanged) && extension.isActive) {
            const target = unloaded.length > 0 ? languageServerFilterPath(folder, solutionPath) : solutionPath;
            if (!await openInLanguageServer(target)) {
                await vscode.commands.executeCommand('dotnet.restartServer');
            }
        }
    } catch (error) {
        log.warn('Could not hand the unloaded projects to the C# language server:', error);
    }
}
