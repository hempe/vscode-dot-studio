import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';

const log = logger('deleteToTrash');

/**
 * Deletes to the trash, like VS Code's Explorer. Where there is no trash (WSL, Remote-SSH, a container, a Linux
 * desktop without one) VS Code fails the move, with a message and no error code of its own; then, as its Explorer
 * does, the user is asked once whether to delete permanently (for all of `uris`).
 * Returns false when the user kept the files.
 */
export async function deleteToTrash(uris: readonly vscode.Uri[], recursive: (uri: vscode.Uri) => boolean = () => true): Promise<boolean> {
    let useTrash = true;
    for (const uri of uris) {
        try {
            await vscode.workspace.fs.delete(uri, { recursive: recursive(uri), useTrash });
        } catch (error) {
            if (!useTrash) {
                throw error;
            }
            log.warn(`Could not move ${uri.fsPath} to the trash:`, error);
            const permanently = t('Delete Permanently');
            const answer = await vscode.window.showWarningMessage(
                t('\'{0}\' cannot be moved to the trash. Delete it permanently?', path.basename(uri.fsPath)),
                { modal: true, detail: error instanceof Error ? error.message : String(error) }, permanently);
            if (answer !== permanently) {
                return false;
            }
            useTrash = false;
            await vscode.workspace.fs.delete(uri, { recursive: recursive(uri), useTrash });
        }
    }
    return true;
}
