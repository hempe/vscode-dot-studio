import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import { assertNever } from '../../core/assertNever';
import { parseEditorConfig, setOptionEdits, type EditorConfigTextEdit } from '../../services/editorconfig/editorConfigDocument';
import {
    analyzerRows, catalogLanguage, namingChangeEdits, namingRows, settingChange, settingRows,
    type AnalyzerRule, type EditorConfigCatalog, type EditorConfigLayer,
} from '../../services/editorconfig/editorConfigSettings';
import { loadSdkAnalyzerRules, type RunDotnet } from '../../services/editorconfig/sdkAnalyzerRules';
import catalogJson from '../../services/editorconfig/editorConfigCatalog.json';
import type { EditorConfigMessage, EditorConfigRequest, EditorConfigState } from '../../types/editorConfig';
import { editorConfigRequests } from '../../types/editorConfig';
import { receive } from '../../types/messageSchema';
import { PanelWebview } from './views/PanelWebview';

const log = logger('EditorConfigEditorProvider');
const catalog = catalogJson as unknown as EditorConfigCatalog;

const runDotnet: RunDotnet = (args, cwd) => new Promise(resolve => {
    execFile('dotnet', args, { cwd, timeout: 20000, env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' } },
        (error, stdout) => resolve(error ? undefined : stdout));
});

/** The SDK's analyzer rules, per folder (read once: the files of an installed SDK do not change) */
const sdkRules = new Map<string, Promise<{ rules: AnalyzerRule[]; sdk?: string }>>();

/**
 * Visual Studio's EditorConfig designer for `.editorconfig` files: the tabs Whitespace, Code Style, Naming Style and Analyzers, a
 * row per option with its value (and severity) in effect for the C# files of the folder and the file it comes from. A custom text
 * editor: every change is an edit of the file's text (WorkspaceEdit) at the place Visual Studio writes it, so comments, unknown entries
 * and the layout stay, and undo, the dirty state, save and a text editor on the same file work as for any text.
 */
export class EditorConfigEditorProvider implements vscode.CustomTextEditorProvider {
    public static readonly viewType = 'shinobi.editorConfigEditor';

    constructor(private readonly extensionUri: vscode.Uri, private readonly run: RunDotnet = runDotnet) { }

    resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
        panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'out', 'webview')] };
        panel.webview.html = PanelWebview.getHtmlForWebview(this.extensionUri, panel.webview, path.basename(document.uri.fsPath), 'editorconfig-view');
        const session = new EditorConfigSession(document, panel, this.run);
        panel.onDidDispose(() => session.dispose());
    }
}

class EditorConfigSession {
    private readonly subscriptions: vscode.Disposable[] = [];
    private readonly language = catalogLanguage(vscode.env.language);
    private refreshTimer?: ReturnType<typeof setTimeout>;
    private disposed = false;
    /** Requests run one after another: each edit is computed from the text the one before left */
    private queue: Promise<void> = Promise.resolve();
    private analyzers?: { rules: AnalyzerRule[]; sdk?: string };

    constructor(private readonly document: vscode.TextDocument, private readonly panel: vscode.WebviewPanel, private readonly run: RunDotnet) {
        // The parent folders' .editorconfig files give the values this one does not set
        const watcher = vscode.workspace.createFileSystemWatcher('**/.editorconfig');
        this.subscriptions.push(
            watcher,
            watcher.onDidChange(() => this.scheduleRefresh()),
            watcher.onDidCreate(() => this.scheduleRefresh()),
            watcher.onDidDelete(() => this.scheduleRefresh()),
            vscode.workspace.onDidChangeTextDocument(event => {
                if (event.document === this.document) {
                    this.scheduleRefresh();
                }
            }),
            panel.webview.onDidReceiveMessage(receive(editorConfigRequests, problem => log.warn(problem), (request: EditorConfigRequest) => {
                this.queue = this.queue.then(() => this.handle(request)).catch(error => {
                    log.error(`${request.type} failed:`, error);
                    void this.post({ type: 'refused', message: errorReason(error) });
                });
            })),
        );
    }

    dispose(): void {
        this.disposed = true;
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
        }
        this.subscriptions.forEach(subscription => subscription.dispose());
    }

    private post(message: EditorConfigMessage): Thenable<boolean> {
        return this.disposed ? Promise.resolve(false) : this.panel.webview.postMessage(message);
    }

    private scheduleRefresh(): void {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
        }
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = undefined;
            void this.postState();
        }, 50);
    }

    private label(file: string): string {
        return vscode.workspace.asRelativePath(file, false);
    }

    /** The files whose settings the C# files of this folder get: the parents' up to one with `root = true`, then this one (its unsaved text) */
    private layers(): EditorConfigLayer[] {
        const own = parseEditorConfig(this.document.getText());
        const layers: EditorConfigLayer[] = [{ label: this.label(this.document.uri.fsPath), file: own }];
        if (this.document.uri.scheme !== 'file' || own.root) {
            return layers;
        }
        let folder = path.dirname(path.dirname(this.document.uri.fsPath));
        for (;;) {
            const file = path.join(folder, '.editorconfig');
            let text: string | undefined;
            try {
                text = fs.readFileSync(file, 'utf8');
            } catch {
                // None in this folder
            }
            if (text !== undefined) {
                const parsed = parseEditorConfig(text.replace(/^\uFEFF/, ''));
                layers.unshift({ label: this.label(file), file: parsed });
                if (parsed.root) {
                    break;
                }
            }
            const parent = path.dirname(folder);
            if (parent === folder) {
                break;
            }
            folder = parent;
        }
        return layers;
    }

    private async analyzerRules(): Promise<{ rules: AnalyzerRule[]; sdk?: string }> {
        if (!this.analyzers) {
            const folder = path.dirname(this.document.uri.fsPath);
            let loading = sdkRules.get(folder);
            if (!loading) {
                loading = loadSdkAnalyzerRules(folder, this.run).catch(error => {
                    log.warn('Reading the SDK\'s analyzer rules failed:', error);
                    return { rules: [] };
                });
                sdkRules.set(folder, loading);
            }
            this.analyzers = await loading;
        }
        return this.analyzers;
    }

    private async postState(): Promise<void> {
        const layers = this.layers();
        const naming = namingRows(layers, catalog.namingDefaults);
        const { rules } = await this.analyzerRules();
        const state: EditorConfigState = {
            file: this.label(this.document.uri.fsPath),
            // Without end_of_line VS Code (files.eol auto) and Visual Studio write the system's line end
            whitespace: settingRows(catalog.whitespace, layers, this.language, true, { end_of_line: process.platform === 'win32' ? 'crlf' : 'lf' }),
            codeStyle: settingRows(catalog.codeStyle, layers, this.language, false),
            naming: naming.rows,
            namingStyles: naming.styles,
            analyzers: analyzerRows(rules, layers),
            analyzersNote: rules.length ? undefined : t('No .NET SDK was found, so its analyzer rules cannot be listed.'),
        };
        await this.post({ type: 'state', state });
    }

    /** The edits as one WorkspaceEdit (one undo step) */
    private async apply(edits: EditorConfigTextEdit[]): Promise<void> {
        if (!edits.length) {
            return;
        }
        const edit = new vscode.WorkspaceEdit();
        for (const change of edits) {
            edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(change.start), this.document.positionAt(change.end)), change.text);
        }
        if (!await vscode.workspace.applyEdit(edit)) {
            throw new Error(t('The change could not be made: the file is read-only or was changed meanwhile.'));
        }
    }

    private async setEntry(change: { key: string; value: string; language: 'csharp' | 'dotnet' | 'any' } | undefined): Promise<void> {
        if (change) {
            await this.apply(setOptionEdits(this.document.getText(), change.key, change.value, change.language));
        }
    }

    private async handle(request: EditorConfigRequest): Promise<void> {
        // What the page sends goes into the file as an entry's value: one line, no comment
        if (Object.values(request).some(field => typeof field === 'string' && /[\r\n#;]/.test(field))) {
            log.warn('A request with a line break or comment character was ignored:', request.type);
            return;
        }
        switch (request.type) {
            case 'ready':
                break;
            case 'openText':
                await vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
                return;
            case 'setValue': {
                const list = catalog.whitespace.some(setting => request.id.split('#')[0] === setting.key) ? catalog.whitespace : catalog.codeStyle;
                await this.setEntry(settingChange(list, this.layers(), request.id, { value: request.value }));
                break;
            }
            case 'setSeverity':
                await this.setEntry(settingChange(catalog.codeStyle, this.layers(), request.id, { severity: request.severity }));
                break;
            case 'setNamingStyle':
                await this.apply(namingChangeEdits(this.document.getText(), this.layers(), catalog.namingDefaults, request.rule, 'style', request.style));
                break;
            case 'setNamingSeverity':
                await this.apply(namingChangeEdits(this.document.getText(), this.layers(), catalog.namingDefaults, request.rule, 'severity', request.severity));
                break;
            case 'setAnalyzerSeverity':
                if (!/^[A-Za-z]+\d+$/.test(request.id)) {
                    return;
                }
                await this.setEntry({ key: `dotnet_diagnostic.${request.id}.severity`, value: request.severity, language: 'dotnet' });
                break;
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
        await this.postState();
    }
}
