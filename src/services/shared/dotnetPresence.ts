import * as vscode from 'vscode';

/**
 * Whether this window is a .NET one: the workspace has a solution or project file (extension.ts reports it through `dotnetFound`, also
 * when one appears later or a folder is added, the same check as the `shinobi.workspaceHasDotnetFiles` context key), a solution was
 * opened, or a C# document is open. An `.xml` or `.http` file activates this extension in any folder: in a frontend folder without
 * .NET nothing .NET starts (the C# extension and its language server) and no .NET notification shows (#144).
 */
let found = false;
const waiting = new Set<() => void>();

const isCSharp = (document: vscode.TextDocument) => document.languageId === 'csharp';

/** The workspace has .NET files (or a solution was opened): runs what waits for that, once */
export function dotnetFound(): void {
    if (found) {
        return;
    }
    found = true;
    for (const run of [...waiting]) {
        run();
    }
}

/** Whether .NET was found in this window (`dotnetFound`) or a C# document is open */
export function isDotnetWindow(): boolean {
    return found || vscode.workspace.textDocuments.some(isCSharp);
}

/**
 * Runs `run` once this window is a .NET one: right away when it is, else when .NET files appear or the first C# document opens.
 * Disposing the result before then drops it.
 */
export function whenDotnet(run: () => void): vscode.Disposable {
    if (isDotnetWindow()) {
        run();
        return { dispose: () => undefined };
    }
    let done = false;
    const stop = () => {
        done = true;
        waiting.delete(once);
        opened.dispose();
    };
    function once() {
        if (!done) {
            stop();
            run();
        }
    }
    const opened = vscode.workspace.onDidOpenTextDocument(document => {
        if (isCSharp(document)) {
            once();
        }
    });
    waiting.add(once);
    return { dispose: stop };
}
