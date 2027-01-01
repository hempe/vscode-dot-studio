import * as vscode from 'vscode';
import { logger } from '../../core/logger';
import { CSHARP_EXTENSIONS, ROSLYN_HOST_EXTENSION, startCSharpExtension } from '../shared/csharpExtensionCheck';
import { csharpBackendKind, roslynHostApi } from '../shared/csharpBackend';
import { whenDotnet } from '../shared/dotnetPresence';

const log = logger('RenameRelay');

/** How long a rename handed to VS Code stays remembered while it is applied (the refactor preview may keep it a while) */
const PENDING_MS = 120_000;

/** Our own calls of the rename commands: the relay stays out of them (it would ask itself) */
let passThrough = 0;
/** The new names of renames VS Code is applying, with when they are forgotten */
const pending = new Map<string, number>();

async function delegate<T>(run: () => Thenable<T>): Promise<T> {
    passThrough++;
    try {
        return await run();
    } finally {
        passThrough--;
    }
}

/** The C# extension's rename, without the relay: for our own renames (the type that follows a renamed file) */
export function executeRename(uri: vscode.Uri, position: vscode.Position, newName: string): Promise<vscode.WorkspaceEdit | undefined> {
    return delegate(() => vscode.commands.executeCommand<vscode.WorkspaceEdit | undefined>('vscode.executeDocumentRenameProvider', uri, position, newName));
}

/** Whether VS Code's Rename Symbol renamed something to `newName` just now; true once per rename */
export function takeRename(newName: string): boolean {
    const until = pending.get(newName);
    pending.delete(newName);
    return until !== undefined && until >= Date.now();
}

/**
 * A rename provider in front of the C# extension's: VS Code's Rename Symbol (F2, the editor's context menu, the palette) asks the newest
 * provider first, and this one hands the question to the others (the C# extension) and passes their answer on unchanged. That way a rename
 * is known as one, whatever started it, and an edit by hand (a name pasted over a declaration) is not. `skip`: F2 of ours, which asks itself.
 */
export function renameRelay(skip: () => boolean = () => false): vscode.RenameProvider {
    return {
        async prepareRename(document, position) {
            if (passThrough > 0) {
                return undefined;
            }
            try {
                return await delegate(() => vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string } | undefined>('vscode.prepareRename', document.uri, position));
            } catch {
                // a refusal: the C# extension is asked next and says it itself (passed on, VS Code would show it twice)
                return undefined;
            }
        },
        async provideRenameEdits(document, position, newName) {
            if (passThrough > 0) {
                return undefined;
            }
            const edit = await delegate(() => vscode.commands.executeCommand<vscode.WorkspaceEdit | undefined>('vscode.executeDocumentRenameProvider', document.uri, position, newName));
            if (edit && !skip()) {
                for (const [name, until] of pending) {
                    if (until < Date.now()) {
                        pending.delete(name);
                    }
                }
                pending.set(newName, Date.now() + PENDING_MS);
            }
            return edit;
        },
    };
}

/**
 * Registers the relay for C# files when a C# extension is installed. VS Code asks the newest of equally matching providers first, so it is
 * registered again once the C# extension's server is up (it registers its provider then) and whenever a C# editor comes up (after a server restart).
 * The C# extension is started for that only once the window is a .NET one (`whenDotnet`).
 */
export function registerRenameRelay(context: vscode.ExtensionContext, skip?: () => boolean): void {
    const ids = [...Object.values(CSHARP_EXTENSIONS), ROSLYN_HOST_EXTENSION].filter(id => vscode.extensions.getExtension(id));
    if (ids.length === 0) {
        return;
    }
    let registration: vscode.Disposable | undefined;
    let disposed = false;
    const register = () => {
        if (disposed) {
            return;
        }
        registration?.dispose();
        registration = vscode.languages.registerRenameProvider({ language: 'csharp', scheme: 'file' }, renameRelay(skip));
    };
    register();
    context.subscriptions.push(
        { dispose: () => { disposed = true; registration?.dispose(); } },
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor?.document.languageId === 'csharp') {
                register();
            }
        })
    );
    // Waiting for the server means starting the C# extension: only in a .NET window, not in a frontend folder whose .xml or .http
    // file activated us (#144). Until then there is no C# provider the relay would have to come before
    context.subscriptions.push(whenDotnet(() => {
        // One C# extension only: with both installed, starting the second fails on the first one's commands, or runs a second server
        // that loads the solution too (check-unload-language-server saw every project twice)
        // The host registers its rename provider once its server runs: registered again then (its status says "running")
        if (csharpBackendKind() === 'host') {
            void roslynHostApi().then(api => {
                if (api?.status.phase === 'running') {
                    register();
                }
                const subscription = api?.onDidChangeStatus(status => {
                    if (status.phase === 'running') {
                        register();
                    }
                });
                if (subscription) {
                    context.subscriptions.push(subscription);
                }
            }, error => log.debug(`The host did not start: ${error instanceof Error ? error.message : String(error)}`));
            return;
        }
        void startCSharpExtension()
            .then(api => (api as { initializationFinished?: () => Promise<void> } | undefined)?.initializationFinished?.())
            .then(register, error => log.debug(`The C# extension did not start: ${error instanceof Error ? error.message : String(error)}`));
    }));
}
