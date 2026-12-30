import * as vscode from 'vscode';
import * as path from 'path';
import { CollectedDiagnostics, DiagnosticsService, FileDiagnostics, ListedSeverity } from '../../services/diagnostics/diagnosticsService';
import { DiagnosticScope, inScope } from '../../services/diagnostics/diagnosticsRollup';
import { buildErrorRows, summarizeErrorList } from '../../services/diagnostics/errorList';
import { affectsSeverityFilter, readSeverityFilter, toggleSeverity } from '../../services/diagnostics/diagnosticsFilter';
import { SolutionService } from '../../services/solution/solutionService';
import { ErrorListMessage, ErrorListRequest, ErrorListRow, ErrorListRowContext, errorListRequests } from '../../types/errorList';
import { receive } from '../../types/messageSchema';
import { ErrorListWebview } from './views/ErrorListWebview';
import { t } from '../../core/i18n';
import { ERROR_LIST_VIEW_ID } from '../../core/contextMenus';
import { logger } from '../../core/logger';
import { assertNever } from '../../core/assertNever';

const log = logger('ErrorListViewProvider');

export const ERROR_LIST_VIEW = ERROR_LIST_VIEW_ID;

/** Only websites open from the Error List: its help links and the URLs in descriptions */
const isWebUrl = (url: string) => /^https?:\/\//i.test(url);

/** Visual Studio–style Error List: a table of errors, warnings and messages in the panel */
export class ErrorListViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
    private _view?: vscode.WebviewView;
    private readonly _disposables: vscode.Disposable[] = [];
    /** The Solution Explorer node the list is narrowed to, and the severity when the hint's count link for it was clicked (#93) */
    private _scope?: { readonly name: string; readonly scope: DiagnosticScope; readonly severity?: ListedSeverity };
    /** The rows last sent to the webview, by id: what the context menu's commands act on */
    private _rows = new Map<string, ErrorListRow>();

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
        const rows = buildErrorRows(files, projects);
        this._rows = new Map(rows.map(row => [row.id, row]));
        const message: ErrorListMessage = {
            type: 'rows',
            rows,
            filter: readSeverityFilter(),
            summary: summarizeErrorList(files),
            hasSolution: projects.length > 0,
            ...(this._scope ? { scope: this._scope.name } : {}),
            ...(this._scope?.severity ? { scopeSeverity: this._scope.severity } : {}),
        };
        void this._view.webview.postMessage(message);
    }

    /** Narrows the list to the files of a Solution Explorer node (and to one severity of them) and shows it */
    async showScope(name: string, scope: DiagnosticScope, severity?: ListedSeverity): Promise<void> {
        this._scope = { name, scope, ...(severity ? { severity } : {}) };
        this.refresh();
        await vscode.commands.executeCommand(`${ERROR_LIST_VIEW}.focus`);
    }

    /** Copy of a row's context menu: the webview answers with its selected text, or else the row as Visual Studio copies it */
    copy(row?: Partial<ErrorListRowContext>): void {
        const message: ErrorListMessage = row?.errorListRowId ? { type: 'copy', rowId: row.errorListRowId } : { type: 'copy' };
        void this._view?.webview.postMessage(message);
    }

    /** Show Error Help: the help page of the row's code, with the link the extension has for it */
    async showErrorHelp(row?: Partial<ErrorListRowContext>): Promise<void> {
        const url = this._row(row)?.codeUrl;
        if (url) {
            await this._openUrl(url);
        }
    }

    /** Go To Location: the row's file at its line and column, as a double-click or Enter does */
    async goToLocation(row?: Partial<ErrorListRowContext>): Promise<void> {
        const found = this._row(row);
        if (found) {
            await this._open(found.filePath, found.line, found.column);
        }
    }

    private _row(row: Partial<ErrorListRowContext> | undefined): ErrorListRow | undefined {
        return row?.errorListRowId ? this._rows.get(row.errorListRowId) : undefined;
    }

    private async _open(filePath: string, line: number, column: number): Promise<void> {
        const position = new vscode.Position(line - 1, column - 1);
        await vscode.window.showTextDocument(vscode.Uri.file(filePath), { selection: new vscode.Range(position, position) });
    }

    private async _openUrl(url: string): Promise<void> {
        if (isWebUrl(url)) {
            await vscode.env.openExternal(vscode.Uri.parse(url));
        }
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
            case 'open':
                await this._open(request.filePath, request.line, request.column);
                break;
            case 'toggle':
                await toggleSeverity(request.severity);
                break;
            case 'openUrl':
                await this._openUrl(request.url);
                break;
            case 'copyText':
                await vscode.env.clipboard.writeText(request.text);
                break;
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
    }

    /** The diagnostics the list shows: all of them, or those of the node it was narrowed to (only one severity of them from the hint's count link) */
    private _scopedFiles(): CollectedDiagnostics {
        if (!this._scope) {
            return this._diagnostics.files;
        }
        const { scope, severity } = this._scope;
        const files = [...this._diagnostics.files].filter(([file]) => inScope(file, scope));
        return new Map(severity
            ? files
                .map(([file, found]): [string, FileDiagnostics] => [file, { ...found, diagnostics: found.diagnostics.filter(diagnostic => diagnostic.severity === severity) }])
                .filter(([, found]) => found.diagnostics.length > 0)
            : files);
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
