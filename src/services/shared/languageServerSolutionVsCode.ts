import * as vscode from 'vscode';
import { CSHARP_EXTENSIONS } from './csharpExtensionCheck';
import { SolutionDiscovery } from '../solution/solutionDiscovery';
import { syncLanguageServerSolution } from './languageServerSolution';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';

const log = logger('LanguageServerSolution');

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
            configured: folder => vscode.workspace.getConfiguration('dotnet', vscode.Uri.file(folder)).get<string>('defaultSolution', ''),
            ask: async name => {
                const load = t('Load');
                const answer = await vscode.window.showInformationMessage(
                    t('Load {0} in the C# language server too? This sets dotnet.defaultSolution in the workspace settings and restarts the server.', name),
                    load, t('Not Now'));
                return answer === load;
            },
            write: (folder, value) => Promise.resolve(vscode.workspace.getConfiguration('dotnet', vscode.Uri.file(folder))
                .update('defaultSolution', value, vscode.ConfigurationTarget.WorkspaceFolder)),
            restart: async () => {
                if (extension?.isActive) {
                    await vscode.commands.executeCommand('dotnet.restartServer');
                }
            },
        });
    } catch (error) {
        log.warn('Could not hand the solution to the C# language server:', error);
    }
}
