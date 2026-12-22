import * as vscode from 'vscode';

const POLL_MS = 50;

/**
 * Waits until VS Code's own view of launch.json (the `launch` configuration of the folder) has a configuration or compound named
 * `name`. VS Code reads launch.json again a moment after the extension writes it; F5 before that finds no configuration and asks the
 * debuggers for one (the C# extension's "Required assets to build and debug are missing" question, #105). True once it is there;
 * false after `timeoutMs` or where the configuration is not readable (nothing to wait for), so a caller never hangs on it.
 */
export async function waitForLaunchConfiguration(folder: vscode.WorkspaceFolder, name: string, timeoutMs = 5000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const launch = vscode.workspace.getConfiguration('launch', folder);
        const configurations = launch.get<unknown>('configurations');
        if (!Array.isArray(configurations)) {
            return false;
        }
        const compounds = launch.get<unknown>('compounds');
        const named = (items: unknown) => Array.isArray(items) && items.some(item => (item as { name?: unknown } | null)?.name === name);
        if (named(configurations) || named(compounds)) {
            return true;
        }
        if (Date.now() >= deadline) {
            return false;
        }
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
}
