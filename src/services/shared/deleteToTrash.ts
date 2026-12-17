import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';

const log = logger('deleteToTrash');

/**
 * Whether the move to the trash failed for want of a trash. VS Code's message for it is translated ("Unable to delete file ... via
 * trash because provider does not support it", "Failed to move ... to the trash"), so it is the other failures that are told apart:
 * a file that is gone, and one the system refused (locked by another program on Windows, no permission). Those keep their message
 * and are not offered for a permanent delete, which would fail the same way or delete what the trash should have kept.
 */
function isMissingTrash(error: unknown): boolean {
    if ((error as { code?: string })?.code === 'FileNotFound') {
        return false;
    }
    const message = error instanceof Error ? error.message : String(error);
    return !/\b(EBUSY|EPERM|EACCES|ENOENT|ENOTEMPTY|EROFS)\b|resource busy or locked|operation not permitted|permission denied/i.test(message);
}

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
            if (!useTrash || !isMissingTrash(error)) {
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
