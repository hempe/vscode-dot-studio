import * as vscode from 'vscode';
import type { DiagnosticsService } from './diagnosticsService';
import { summarizeErrorList } from './errorList';
import { t } from '../../core/i18n';

export const ERROR_LIST_STATUS_BAR_SETTING = 'shinobi.errorList.statusBar';
/** Opens and focuses the Error List (registered in extension.ts) */
const SHOW_ERROR_LIST_COMMAND = 'shinobi.errorList.show';

/**
 * The Error List's errors and warnings in the status bar, with the codicons of Problems' item: what the Error List lists (the last
 * build, the language server's live results for open files), so it can differ from Problems' counter. A click shows the Error List.
 * Shown where the Error List is (a workspace with .NET) unless `shinobi.errorList.statusBar` is off. It reads the DiagnosticsService
 * the Error List already keeps, so it costs nothing more at the start.
 */
export class ErrorListStatusBar implements vscode.Disposable {
    private readonly _item: vscode.StatusBarItem;
    private readonly _disposables: vscode.Disposable[] = [];
    private _dotnet = false;

    constructor(private readonly _diagnostics: Pick<DiagnosticsService, 'files' | 'onDidChange'>) {
        // Left, right after Problems' item (priority 50)
        this._item = vscode.window.createStatusBarItem('shinobi.errorList.status', vscode.StatusBarAlignment.Left, 49);
        this._item.name = t('Error List');
        this._item.command = SHOW_ERROR_LIST_COMMAND;
        this._disposables.push(
            this._item,
            this._diagnostics.onDidChange(() => this._update()),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration(ERROR_LIST_STATUS_BAR_SETTING)) {
                    this._update();
                }
            })
        );
        this._update();
    }

    /** Whether the workspace has .NET files: the condition of the Error List view (`shinobi.workspaceHasDotnetFiles`) */
    setDotnetWorkspace(has: boolean): void {
        this._dotnet = has;
        this._update();
    }

    private _update(): void {
        const enabled = vscode.workspace.getConfiguration('shinobi.errorList').get<boolean>('statusBar', true);
        if (!this._dotnet || !enabled) {
            this._item.hide();
            return;
        }
        const { errors, warnings } = summarizeErrorList(this._diagnostics.files);
        this._item.text = `$(error) ${errors} $(warning) ${warnings}`;
        this._item.tooltip = [
            t(errors === 1 ? '{0} error' : '{0} errors', errors),
            t(warnings === 1 ? '{0} warning' : '{0} warnings', warnings),
            t("Error List: the last build's errors and warnings, with the language server's live ones for open files. Click to show the Error List."),
        ].join('\n');
        this._item.show();
    }

    dispose(): void {
        this._disposables.forEach(disposable => disposable.dispose());
    }
}
