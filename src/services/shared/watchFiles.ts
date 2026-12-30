import * as vscode from 'vscode';

export type FileChange = 'created' | 'changed' | 'deleted';

/**
 * A file system watcher whose creations, changes and deletions go to `handler`. The watcher and its three listeners are added to
 * `subscriptions`, so they are released together (a listener kept only by its watcher would outlive a watcher that is replaced).
 */
export function watchFiles(glob: vscode.GlobPattern, handler: (uri: vscode.Uri, change: FileChange) => unknown,
    subscriptions: vscode.Disposable[]): vscode.FileSystemWatcher {
    const watcher = vscode.workspace.createFileSystemWatcher(glob);
    watcher.onDidCreate(uri => handler(uri, 'created'), undefined, subscriptions);
    watcher.onDidChange(uri => handler(uri, 'changed'), undefined, subscriptions);
    watcher.onDidDelete(uri => handler(uri, 'deleted'), undefined, subscriptions);
    subscriptions.push(watcher);
    return watcher;
}
