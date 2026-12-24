import * as vscode from 'vscode';
import * as path from 'path';
import { DiagnosticsService } from '../../services/diagnostics/diagnosticsService';
import { DiagnosticScope, inScope } from '../../services/diagnostics/diagnosticsRollup';
import { buildErrorRows, summarizeErrorList } from '../../services/diagnostics/errorList';
import { affectsSeverityFilter, readSeverityFilter, toggleSeverity } from '../../services/diagnostics/diagnosticsFilter';
import { SolutionService } from '../../services/solution/solutionService';
import { ErrorListMessage, ErrorListRequest, errorListRequests } from '../../types/errorList';
import { receive } from '../../types/messageSchema';
import { ErrorListWebview } from './views/ErrorListWebview';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { assertNever } from '../../core/assertNever';

const log = logger('ErrorListViewProvider');

export const ERROR_LIST_VIEW = 'shinobi.errorList';

/** Visual Studio–style Error List: a table of errors, warnings and messages in the panel */
export class ErrorListViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
    private _view?: vscode.WebviewView;
    private readonly _disposables: vscode.Disposable[] = [];
    private _scope?: { readonly name: string; readonly scope: DiagnosticScope };

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _diagnostics: Pick<DiagnosticsService, 'files' | 'onDidChange'>
    ) {
        this._disposables.push(
            this._diagnostics.onDidChange(() => this.refresh()),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (affectsSeverityFilter(event)) {
                    this.refresh();
                }
            })
        );
    }

    resolveWebviewView(view: vscode.WebviewView): void {
        this._view = view;
        view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this._extensionUri, 'out', 'webview')] };
        view.webview.html = ErrorListWebview.getHtmlForWebview(this._extensionUri, view.webview);
        view.webview.onDidReceiveMessage(receive(errorListRequests, problem => log.warn(problem), (request: ErrorListRequest) => this._handle(request)), undefined, this._disposables);
        this._updateBadge();
    }

    refresh(): void {
        this._updateBadge();
        if (!this._view) {
            return;
        }
        const projects = [...(SolutionService.getActiveSolution()?.projects.keys() ?? [])]
            .map(projectPath => ({ name: path.basename(projectPath, path.extname(projectPath)), path: projectPath }));
        const files = this._scopedFiles();
        const message: ErrorListMessage = {
            type: 'rows',
            rows: buildErrorRows(files, projects),
            filter: readSeverityFilter(),
            summary: summarizeErrorList(files),
            hasSolution: projects.length > 0,
            ...(this._scope ? { scope: this._scope.name } : {}),
        };
        void this._view.webview.postMessage(message);
    }

    /** Narrows the list to the files of a Solution Explorer node and shows it */
    async showScope(name: string, scope: DiagnosticScope): Promise<void> {
        this._scope = { name, scope };
        this.refresh();
        await vscode.commands.executeCommand(`${ERROR_LIST_VIEW}.focus`);
    }

    private async _handle(request: ErrorListRequest): Promise<void> {
        switch (request.type) {
            case 'ready':
                this.refresh();
                break;
            case 'clearScope':
                this._scope = undefined;
                this.refresh();
                break;
            case 'open': {
                const position = new vscode.Position(request.line - 1, request.column - 1);
                await vscode.window.showTextDocument(vscode.Uri.file(request.filePath), { selection: new vscode.Range(position, position) });
                break;
            }
            case 'toggle':
                await toggleSeverity(request.severity);
                break;
            case 'openUrl':
                if (/^https?:\/\//i.test(request.url)) {
                    await vscode.env.openExternal(vscode.Uri.parse(request.url));
                }
                break;
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
    }

    /** The diagnostics the list shows: all of them, or those of the node it was narrowed to */
    private _scopedFiles(): Pick<DiagnosticsService, 'files'>['files'] {
        const scope = this._scope?.scope;
        return scope ? new Map([...this._diagnostics.files].filter(([file]) => inScope(file, scope))) : this._diagnostics.files;
    }

    /** The errors the list shows: of its scope, and none while the errors are toggled off */
    private _updateBadge(): void {
        if (this._view) {
            const errors = readSeverityFilter().errors ? summarizeErrorList(this._scopedFiles()).errors : 0;
            // No errors: value 0, which VS Code doesn't show; set to undefined, VS Code 1.106 kept showing the last number
            this._view.badge = { value: errors, tooltip: errors ? t(errors === 1 ? '{0} error' : '{0} errors', errors) : '' };
        }
    }

    dispose(): void {
        this._disposables.forEach(disposable => disposable.dispose());
    }
}
