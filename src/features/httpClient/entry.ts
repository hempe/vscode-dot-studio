// What the extension registers for .http files at activation: two commands, the lenses' provider (a stand-in) and listeners. The client
// itself (httpClientFeature, its own code chunk through import()) loads when the first .http file opens or a command runs, so a window
// without one does not pay for it.
import * as vscode from 'vscode';
import type { HttpClientFeature } from './httpClientFeature';
import { logger } from '../../core/logger';
import { UnaskedLensRefresh } from './lensRefresh';

const log = logger('HttpClient');

export const HTTP_LANGUAGE_ID = 'http';

export function registerHttpClient(context: vscode.ExtensionContext): void {
    let feature: Promise<HttpClientFeature> | undefined;
    // A failed load is tried again on the next call (as loaders.ts' lazy), not kept for the session
    const load = () => feature ??= import(/* webpackChunkName: "http-client" */ './httpClientFeature').then(module => module.activateHttpClient(context)).catch(error => {
        feature = undefined;
        throw error;
    });
    const isHttp = (document: vscode.TextDocument) => document.languageId === HTTP_LANGUAGE_ID;
    if (vscode.workspace.textDocuments.some(isHttp)) {
        void load().catch(error => log.error('Loading the .http client failed:', error));
    }
    const lensesChanged = new vscode.EventEmitter<void>();
    const unasked = new UnaskedLensRefresh<vscode.TextEditor>(editor => isHttp(editor.document), () => lensesChanged.fire());
    unasked.visibleEditorsChanged(vscode.window.visibleTextEditors);
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(document => {
            if (isHttp(document)) {
                void load().catch(error => log.error('Loading the .http client failed:', error));
            }
        }),
        lensesChanged,
        { dispose: () => unasked.dispose() },
        vscode.window.onDidChangeVisibleTextEditors(editors => unasked.visibleEditorsChanged(editors)),
        // The "Send request" lenses: the question waits for the client's code. VS Code drops a file's question when its editor loses the
        // focus right after opening; such a file gets a refresh (lensRefresh.ts, #182)
        vscode.languages.registerCodeLensProvider({ language: HTTP_LANGUAGE_ID }, {
            onDidChangeCodeLenses: lensesChanged.event,
            provideCodeLenses: async document => {
                unasked.asked(document.uri.toString());
                return (await load()).provideCodeLenses(document);
            },
        }),
        vscode.commands.registerCommand('shinobi.http.sendRequest', async (uri?: vscode.Uri, line?: number) =>
            (await load()).sendRequest(uri instanceof vscode.Uri ? uri : undefined, typeof line === 'number' ? line : undefined)),
        vscode.commands.registerCommand('shinobi.http.selectEnvironment', async () => (await load()).selectEnvironment()),
    );
}
