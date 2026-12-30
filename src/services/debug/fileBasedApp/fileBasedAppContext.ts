import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { isInside, looksLikeFileBasedApp, owningProjectFolder } from './fileBasedApp';

/** Context key: the active editor shows a file-based app (#170), so F5 and Ctrl+F5 there start that file (package.json keybindings) */
export const FILE_BASED_APP_CONTEXT = 'shinobi.fileBasedApp';

/**
 * Whether a document is a file-based app: a C# file on disk that looks like a program (`looksLikeFileBasedApp`), in no loaded project's
 * folder (`projectFiles`: the solution's projects) and with no project file in its folder or one above it up to its workspace folder
 */
export async function isFileBasedApp(document: vscode.TextDocument, projectFiles: Iterable<string>): Promise<boolean> {
    const file = document.uri.fsPath;
    if (document.uri.scheme !== 'file' || document.languageId !== 'csharp' || !/\.cs$/i.test(file) || !looksLikeFileBasedApp(document.getText())) {
        return false;
    }
    if ([...projectFiles].some(project => isInside(path.dirname(project), file))) {
        return false;
    }
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
    return await owningProjectFolder(file, workspaceFolder, folder => fs.promises.readdir(folder)) === undefined;
}

/**
 * Keeps FILE_BASED_APP_CONTEXT in step with the active editor: when it changes, when its text changes (a first statement typed into a
 * new file) and when a solution loads (its projects may own the file). `projectFiles`: the loaded solution's project files.
 */
export function registerFileBasedAppContext(
    context: { subscriptions: { push(...items: vscode.Disposable[]): unknown } },
    projectFiles: () => Iterable<string>,
    onDidChangeSolution: (listener: () => void) => vscode.Disposable,
): void {
    let latest = 0;
    let shown: boolean | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = async () => {
        const mine = ++latest;
        const document = vscode.window.activeTextEditor?.document;
        const value = document ? await isFileBasedApp(document, projectFiles()).catch(() => false) : false;
        if (mine === latest && value !== shown) {
            shown = value;
            await vscode.commands.executeCommand('setContext', FILE_BASED_APP_CONTEXT, value);
        }
    };
    const later = () => {
        clearTimeout(timer);
        timer = setTimeout(() => void update(), 300);
    };
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(() => void update()),
        vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document === vscode.window.activeTextEditor?.document) {
                later();
            }
        }),
        onDidChangeSolution(() => void update()),
        { dispose: () => clearTimeout(timer) },
    );
    void update();
}
