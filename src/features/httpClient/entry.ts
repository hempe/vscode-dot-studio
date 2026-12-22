// What the extension registers for .http files at activation: two commands and a listener. The client itself (httpClientFeature, its
// own code chunk through import()) loads when the first .http file opens or a command runs, so a window without one does not pay for it.
import * as vscode from 'vscode';
import type { HttpClientFeature } from './httpClientFeature';
import { logger } from '../../core/logger';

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
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(document => {
            if (isHttp(document)) {
                void load().catch(error => log.error('Loading the .http client failed:', error));
            }
        }),
        vscode.commands.registerCommand('shinobi.http.sendRequest', async (uri?: vscode.Uri, line?: number) =>
            (await load()).sendRequest(uri instanceof vscode.Uri ? uri : undefined, typeof line === 'number' ? line : undefined)),
        vscode.commands.registerCommand('shinobi.http.selectEnvironment', async () => (await load()).selectEnvironment()),
    );
}
