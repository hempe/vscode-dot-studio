// The .http client in the editor, loaded (its own code chunk) when a .http file opens or one of its commands runs: "Send request" above
// each request, the response in a read-only tab beside, the environment in the status bar, warnings for undefined variables.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { t } from '../../core/i18n';
import { logger as loggerFn } from '../../core/logger';
import { errorReason } from '../../core/errorReason';
import { HTTP_LANGUAGE, isRequestDocument, parseHttpFile, requestAt, RESPONSE_SCHEME } from './httpFile';
import { dynamicVariable } from './dynamicVariables';
import { allVariableNames, environmentNames, environmentValues, findProjectFolder, flattenSecrets, loadEnvironments, parseDotenv, SecretReference, userSecretsFile, userSecretsIdOf } from './environments';
import { EnvValue, StoredExchange, unknownVariables } from './resolve';
import { buildRequest, formatResponse } from './exchange';
import { sendRequest } from './send';
import { showRestClientHint } from './restClientHint';

const logger = loggerFn('HttpClient');

const ENVIRONMENT_KEY = 'shinobi.http.environment';
/** An environment chosen as none (an unset key means: the first of the file) */
const NO_ENVIRONMENT = '';

export interface HttpClientFeature {
    sendRequest(uri?: vscode.Uri, line?: number): Promise<void>;
    selectEnvironment(): Promise<void>;
    /** The "Send request" lens above each request (none on a response tab) */
    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[];
}

export function activateHttpClient(context: vscode.ExtensionContext): HttpClientFeature {
    const responses = new Map<string, string>();
    const responseChanged = new vscode.EventEmitter<vscode.Uri>();
    const exchanges = new Map<string, StoredExchange>();
    const diagnostics = vscode.languages.createDiagnosticCollection('http');
    const environmentStatus = vscode.window.createStatusBarItem('shinobi.http.environment', vscode.StatusBarAlignment.Right, 100);
    environmentStatus.name = t('HTTP Environment');
    environmentStatus.command = 'shinobi.http.selectEnvironment';

    const folderOf = (uri: vscode.Uri) => path.dirname(uri.fsPath);
    const chosenEnvironment = (uri: vscode.Uri): string | undefined => {
        const texts = loadEnvironments(folderOf(uri));
        if (!texts) {
            return undefined;
        }
        const names = environmentNames(texts);
        const chosen = context.workspaceState.get<string>(ENVIRONMENT_KEY);
        if (chosen === NO_ENVIRONMENT) {
            return undefined;
        }
        return chosen !== undefined && names.includes(chosen) ? chosen : names[0];
    };

    const updateStatus = () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor || !isRequestDocument(editor.document.languageId, editor.document.uri.scheme)) {
            environmentStatus.hide();
            return;
        }
        const environment = chosenEnvironment(editor.document.uri);
        environmentStatus.text = `$(server-environment) ${environment ?? t('No environment')}`;
        environmentStatus.tooltip = t('The environment of http-client.env.json that the requests of .http files use; click to choose another');
        environmentStatus.show();
    };

    const updateDiagnostics = (document: vscode.TextDocument) => {
        if (!isRequestDocument(document.languageId, document.uri.scheme)) {
            return;
        }
        const known = allVariableNames(document.uri.scheme === 'file' ? loadEnvironments(folderOf(document.uri)) : undefined);
        diagnostics.set(document.uri, unknownVariables(document.getText(), known).map(found => {
            const diagnostic = new vscode.Diagnostic(new vscode.Range(found.line, found.start, found.line, found.end),
                t('The variable {0} is not defined in the .http file or in an environment', found.name), vscode.DiagnosticSeverity.Warning);
            diagnostic.source = 'http';
            return diagnostic;
        }));
    };

    /** A value from a secret store, as Visual Studio reads it: ASP.NET Core user secrets of the project next to the environment file */
    const readSecret = (environmentFile: string | undefined) => (reference: SecretReference): EnvValue => {
        if (reference.provider !== 'AspnetUserSecrets') {
            return { error: t('Secrets from {0} are not supported yet (Visual Studio reads them); put the value in http-client.env.json.user', reference.provider) };
        }
        const id = environmentFile ? userSecretsIdOf(path.dirname(environmentFile)) : undefined;
        if (!id) {
            return { error: t('The secret {0} needs a project with a UserSecretsId in the folder of http-client.env.json', reference.secretName ?? '') };
        }
        let secrets: Record<string, string> = {};
        try {
            secrets = flattenSecrets(JSON.parse(fs.readFileSync(userSecretsFile(id, process.platform, process.env), 'utf8')));
        } catch {
            // no secrets.json yet
        }
        const value = reference.secretName ? secrets[reference.secretName] : undefined;
        return value ?? { error: t('The user secret {0} is not set (dotnet user-secrets set)', reference.secretName ?? '') };
    };

    const responseUri = (source: vscode.Uri) =>
        vscode.Uri.from({ scheme: RESPONSE_SCHEME, path: `/${t('Response {0}', path.basename(source.path))}`, query: source.toString() });

    const showResponse = async (source: vscode.Uri, text: string) => {
        const uri = responseUri(source);
        responses.set(uri.toString(), text);
        responseChanged.fire(uri);
        const document = await vscode.workspace.openTextDocument(uri);
        if (document.languageId !== HTTP_LANGUAGE) {
            await vscode.languages.setTextDocumentLanguage(document, HTTP_LANGUAGE);
        }
        await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: false });
    };

    const send = async (uri?: vscode.Uri, line?: number) => {
        const editor = vscode.window.activeTextEditor;
        const document = uri
            ? await vscode.workspace.openTextDocument(uri)
            : editor && isRequestDocument(editor.document.languageId, editor.document.uri.scheme) ? editor.document : undefined;
        if (!document) {
            void vscode.window.showInformationMessage(t('Open a .http file to send a request'));
            return;
        }
        const parsed = parseHttpFile(document.getText());
        const block = requestAt(parsed.requests, line ?? (editor?.document === document ? editor.selection.active.line : 0));
        if (!block) {
            void vscode.window.showInformationMessage(t('There is no request at the cursor'));
            return;
        }
        const folder = folderOf(document.uri);
        const environments = document.uri.scheme === 'file' ? loadEnvironments(folder) : undefined;
        const environment = environments ? environmentValues(environments, chosenEnvironment(document.uri), readSecret(environments.path)) : {};
        let dotenv: Record<string, string> | undefined;
        const key = (name: string) => `${document.uri.toString()}#${name}`;
        let request;
        try {
            request = buildRequest(block, {
                variables: parsed.variables,
                environment,
                named: name => exchanges.get(key(name)),
                dynamic: call => dynamicVariable(call, {
                    now: () => new Date(),
                    timezoneOffsetMinutes: date => date.getTimezoneOffset(),
                    random: Math.random,
                    guid: randomUUID,
                    processEnv: name => process.env[name],
                    dotenv: name => {
                        if (!dotenv) {
                            const file = path.join(findProjectFolder(folder), '.env');
                            dotenv = fs.existsSync(file) ? parseDotenv(fs.readFileSync(file, 'utf8')) : {};
                        }
                        return dotenv[name];
                    },
                }),
            });
        } catch (error) {
            void vscode.window.showErrorMessage(t('The request was not sent: {0}', error instanceof Error ? error.message : String(error)));
            return;
        }
        const sent = request;
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: t('Sending {0} {1}', sent.method, sent.url),
            cancellable: true,
        }, async (_progress, token) => {
            const controller = new AbortController();
            token.onCancellationRequested(() => controller.abort());
            try {
                const response = await sendRequest(sent, { signal: controller.signal });
                if (block.name) {
                    exchanges.set(key(block.name), {
                        request: { headers: sent.headers, body: sent.body },
                        response: { headers: response.headers, body: response.body.toString('utf8') },
                    });
                }
                await showResponse(document.uri, formatResponse(sent, response));
            } catch (error) {
                if (controller.signal.aborted) {
                    return;
                }
                logger.warn(`${sent.method} ${sent.url} failed:`, error);
                // A refused connection to localhost (tried on ::1 and 127.0.0.1) is an AggregateError without a message of its own
                const reason = errorReason(error);
                await showResponse(document.uri, `# ${sent.method} ${sent.url}\n# ${t('No response: {0}', reason)}\n`);
            }
        });
    };

    const selectEnvironment = async () => {
        const editor = vscode.window.activeTextEditor;
        const texts = editor?.document.uri.scheme === 'file' ? loadEnvironments(folderOf(editor.document.uri)) : undefined;
        if (!texts) {
            void vscode.window.showInformationMessage(t('No http-client.env.json in the folder of the .http file or above it'));
            return;
        }
        const current = chosenEnvironment(editor!.document.uri);
        const none = t('No environment');
        const picked = await vscode.window.showQuickPick(
            [...environmentNames(texts), none].map(label => ({ label, description: label === (current ?? none) ? t('current') : undefined })),
            { placeHolder: t('Environment of http-client.env.json') });
        if (picked) {
            await context.workspaceState.update(ENVIRONMENT_KEY, picked.label === none ? NO_ENVIRONMENT : picked.label);
            updateStatus();
        }
    };

    // entry.ts registers the provider at activation (a stand-in that loads this code and asks here): registered only after the load,
    // the first .http file of a window sometimes got no lenses (#182)
    const provideCodeLenses = (document: vscode.TextDocument): vscode.CodeLens[] => document.uri.scheme === RESPONSE_SCHEME ? [] : parseHttpFile(document.getText()).requests.map(request =>
        new vscode.CodeLens(new vscode.Range(request.line, 0, request.line, 0), {
            title: t('Send request'),
            command: 'shinobi.http.sendRequest',
            arguments: [document.uri, request.line],
        }));

    context.subscriptions.push(
        diagnostics,
        environmentStatus,
        responseChanged,
        vscode.workspace.registerTextDocumentContentProvider(RESPONSE_SCHEME, {
            onDidChange: responseChanged.event,
            provideTextDocumentContent: uri => responses.get(uri.toString()) ?? '',
        }),
        vscode.window.onDidChangeActiveTextEditor(updateStatus),
        vscode.workspace.onDidOpenTextDocument(updateDiagnostics),
        vscode.workspace.onDidChangeTextDocument(event => updateDiagnostics(event.document)),
        vscode.workspace.onDidCloseTextDocument(document => diagnostics.delete(document.uri)),
        // A changed environment file changes the status bar's environment and which variables are known
        vscode.workspace.onDidSaveTextDocument(document => {
            if (/http-client\.env\.json(\.user)?$/.test(document.fileName)) {
                updateStatus();
                vscode.workspace.textDocuments.forEach(updateDiagnostics);
            }
        }),
    );
    vscode.workspace.textDocuments.forEach(updateDiagnostics);
    updateStatus();
    // Once per window (this code loads once): REST Client puts its own links on the same files
    const hintDismissedKey = 'shinobi.http.restClientHintDismissed';
    void showRestClientHint({
        installed: id => vscode.extensions.getExtension(id) !== undefined,
        dismissed: () => context.globalState.get<boolean>(hintDismissedKey) ?? false,
        dismiss: async () => { await context.globalState.update(hintDismissedKey, true); },
        show: (message, ...buttons) => Promise.resolve(vscode.window.showInformationMessage(message, ...buttons)),
        openExtension: async id => { await vscode.commands.executeCommand('extension.open', id); },
    });
    return { sendRequest: send, selectEnvironment, provideCodeLenses };
}
