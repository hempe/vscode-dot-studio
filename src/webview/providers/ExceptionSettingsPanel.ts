import * as vscode from 'vscode';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { CLR_EXCEPTIONS } from '../../services/debug/exceptionSettings/exceptionCatalog';
import { DEFAULT_SETTINGS, ExceptionSettings, isValidTypeName, withAll, withChoice } from '../../services/debug/exceptionSettings/exceptionFilters';
import { ExceptionBreakpoints } from '../../services/debug/exceptionSettings/exceptionBreakpointsTracker';
import { ExceptionSettingsStore } from '../../services/debug/exceptionSettings/exceptionSettingsStore';
import { ExceptionRowContext, ExceptionSettingsMessage, ExceptionSettingsRequest, ExceptionSettingsState } from '../../types/exceptionSettings';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';

const log = logger('ExceptionSettingsPanel');

/**
 * Visual Studio's Exception Settings window, in an editor tab: the Common Language Runtime exceptions with a Break When Thrown
 * checkbox each, Add, Remove and Restore to Default; as in Visual Studio, Continue When Unhandled in User Code is in a row's context
 * menu and shown in the Additional Actions column. The choices are kept per workspace and applied by ExceptionBreakpoints
 * (exceptionBreakpointsTracker.ts) to the next and the running .NET debug sessions.
 */
export class ExceptionSettingsPanel {
    static extensionUri: vscode.Uri | undefined;
    private static current: ExceptionSettingsPanel | undefined;

    /** Opens (or shows) the Exception Settings tab */
    static show(): void {
        if (this.current) {
            this.current.panel.reveal();
            void this.current.postState();
            return;
        }
        if (!this.extensionUri) {
            log.error('ExceptionSettingsPanel.extensionUri is not set');
            return;
        }
        this.current = new ExceptionSettingsPanel(this.extensionUri);
    }

    /** Continue When Unhandled in User Code (a row's context menu): on the selected rows when opened on one of them */
    static async continueWhenUnhandled(row: Partial<ExceptionRowContext> | undefined): Promise<void> {
        if (!row?.webviewSection) {
            return;
        }
        const settings = ExceptionSettingsStore.settings;
        // The menu item is checked when the row continues: choosing it again breaks on it again
        const breaks = !!row.exceptionContinuesUnhandled;
        if (row.webviewSection === 'exceptionCategory') {
            await ExceptionSettingsStore.update(withAll(settings, 'userUnhandled', breaks));
            return;
        }
        const editor = ExceptionSettingsStore.seen.filters;
        const names = this.namesFor(row);
        await ExceptionSettingsStore.update(names.reduce((current, name) => withChoice(current, editor, 'userUnhandled', name, breaks), settings));
    }

    /** Delete (a row's context menu): the added types among the selected rows, or the row */
    static async deleteTypes(row: Partial<ExceptionRowContext> | undefined): Promise<void> {
        if (!row?.exceptionType) {
            return;
        }
        await ExceptionSettingsStore.update(removeTypes(ExceptionSettingsStore.settings, this.namesFor(row)));
    }

    /** The row a context menu was opened on, or every selected row when it is one of them */
    private static namesFor(row: Partial<ExceptionRowContext>): string[] {
        const selection = this.current?.selection ?? [];
        return row.exceptionType && selection.includes(row.exceptionType) ? selection : row.exceptionType ? [row.exceptionType] : [];
    }

    private readonly panel: vscode.WebviewPanel;
    /** The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false */
    private readonly webview: vscode.Webview;
    private readonly subscriptions: vscode.Disposable[] = [];
    private selection: string[] = [];

    private constructor(extensionUri: vscode.Uri) {
        const title = t('Exception Settings');
        this.panel = vscode.window.createWebviewPanel('shinobi.exceptionSettings', title, vscode.ViewColumn.Active, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
        });
        this.webview = this.panel.webview;
        this.panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, this.panel.webview, title, 'exception-settings');
        this.subscriptions.push(
            this.panel.webview.onDidReceiveMessage((request: ExceptionSettingsRequest) => this.handle(request).catch(error => {
                log.error(`${request.type} failed:`, error);
                void this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
            })),
            ExceptionSettingsStore.onDidChange(() => void this.postState()),
            ExceptionBreakpoints.onDidChangeStoppedException(() => void this.postState()),
        );
        this.panel.onDidDispose(() => {
            ExceptionSettingsPanel.current = undefined;
            this.subscriptions.forEach(subscription => subscription.dispose());
        });
    }

    private post(message: ExceptionSettingsMessage): Thenable<boolean> {
        return this.webview.postMessage(message);
    }

    private state(): ExceptionSettingsState {
        const settings = ExceptionSettingsStore.settings;
        const seen = ExceptionSettingsStore.seen;
        const custom = settings.custom.filter(type => !CLR_EXCEPTIONS.includes(type));
        return {
            catalog: [...CLR_EXCEPTIONS, ...custom].sort((a, b) => a.localeCompare(b, 'en')),
            settings,
            editor: seen.filters,
            editorSeen: ExceptionSettingsStore.hasSeen,
            debugger: seen.debugger,
            stoppedOn: ExceptionBreakpoints.stoppedException?.type,
        };
    }

    private async postState(): Promise<void> {
        await this.post({ type: 'state', state: this.state() });
    }

    private async handle(request: ExceptionSettingsRequest): Promise<void> {
        const settings = ExceptionSettingsStore.settings;
        const editor = ExceptionSettingsStore.seen.filters;
        let next: ExceptionSettings | undefined;
        switch (request.type) {
            case 'ready':
                break;
            case 'setChoice':
                next = request.names.reduce((current, name) => withChoice(current, editor, request.column, name, request.value), settings);
                break;
            case 'setAll':
                next = withAll(settings, request.column, request.value);
                break;
            case 'add': {
                const name = request.name.trim();
                if (!isValidTypeName(name)) {
                    throw new Error(t('"{0}" is not a full type name, such as System.InvalidOperationException.', name));
                }
                next = settings;
                if (!CLR_EXCEPTIONS.includes(name) && !settings.custom.includes(name)) {
                    next = { ...next, custom: [...next.custom, name] };
                }
                // As in Visual Studio, an added exception is checked
                next = withChoice(next, editor, 'thrown', name, true);
                break;
            }
            case 'remove':
                next = removeTypes(settings, request.names);
                break;
            case 'select':
                this.selection = request.names;
                return;
            case 'restoreDefaults': {
                const answer = await vscode.window.showWarningMessage(
                    t('Restore the exception settings to the default? Types you added are removed from the list.'),
                    { modal: true }, t('Restore'));
                if (answer === t('Restore')) {
                    next = DEFAULT_SETTINGS;
                }
                break;
            }
            case 'openBreakpoints':
                await vscode.commands.executeCommand('workbench.debug.action.focusBreakpointsView');
                break;
        }
        if (next) {
            await ExceptionSettingsStore.update(next);
        } else {
            await this.postState();
        }
    }
}

/** The added types among `names` taken out of the list, with their choices (types of the catalog stay) */
function removeTypes(settings: ExceptionSettings, names: readonly string[]): ExceptionSettings {
    const removed = names.filter(name => settings.custom.includes(name));
    if (!removed.length) {
        return settings;
    }
    const overrides = { ...settings.overrides };
    removed.forEach(name => delete overrides[name]);
    return { ...settings, custom: settings.custom.filter(name => !removed.includes(name)), overrides };
}
