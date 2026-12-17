import * as vscode from 'vscode';
import * as path from 'path';
import { t } from '../../core/i18n';
import { SolutionService } from '../solution/solutionService';

/** The C# extensions' (Microsoft's and the Open VSX one) .NET: Restart Language Server */
export const RESTART_SERVER_COMMAND = 'dotnet.restartServer';

/** Whether `file` is in `folder` or below it */
export function isInFolder(file: string, folder: string): boolean {
    const relative = path.relative(folder, file);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Once per window, after an `.editorconfig` appears under the open solution's folder: Ctrl+. > Configure severity writes nothing while the
 * `.editorconfig` is newer than the C# language server's load of the solution (Roslyn, both C# extensions), until the server restarts.
 * Says so, with a button that restarts it; only where the C# extension's restart command exists.
 */
export class EditorConfigHint {
    private shown = false;

    constructor(
        private readonly solutionFolder: () => string | undefined = () => {
            const solution = SolutionService.getActiveSolution()?.solutionPath;
            return solution ? path.dirname(solution) : undefined;
        },
    ) { }

    async created(file: string): Promise<void> {
        const folder = this.solutionFolder();
        if (this.shown || !folder || !isInFolder(file, folder)) {
            return;
        }
        const commands = await vscode.commands.getCommands(true);
        if (this.shown || !commands.includes(RESTART_SERVER_COMMAND)) {
            return;
        }
        this.shown = true;
        const restart = t('Restart Language Server');
        const choice = await vscode.window.showInformationMessage(t('Configure severity in Ctrl+. works again after the C# language server restarts.'), restart);
        if (choice === restart) {
            await vscode.commands.executeCommand(RESTART_SERVER_COMMAND);
        }
    }

    register(context: vscode.ExtensionContext): void {
        const watcher = vscode.workspace.createFileSystemWatcher('**/.editorconfig', false, true, true);
        context.subscriptions.push(watcher, watcher.onDidCreate(uri => void this.created(uri.fsPath)));
    }
}
