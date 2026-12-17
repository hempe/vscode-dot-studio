import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { readOptionDefinitions, valueToWrite } from '../../services/options/optionsCatalog';
import type { OptionDefinition, OptionScope, OptionsMessage, OptionsRequest, OptionsState } from '../../types/options';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';

const log = logger('OptionsPanel');

/** `%key%` of the manifest replaced by its text in VS Code's language (VS Code usually hands the manifest over translated already) */
function localize(value: unknown, nls: Record<string, string>): unknown {
    if (typeof value === 'string') {
        const match = /^%([^%]+)%$/.exec(value);
        return match ? nls[match[1]] ?? value : value;
    }
    if (Array.isArray(value)) {
        return value.map(entry => localize(entry, nls));
    }
    if (typeof value === 'object' && value !== null) {
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, localize(entry, nls)]));
    }
    return value;
}

/** Whether a value fits the setting; the page is not trusted with what reaches settings.json */
function fits(definition: OptionDefinition, value: unknown): boolean {
    switch (definition.control) {
        case 'boolean':
            return typeof value === 'boolean';
        case 'enum':
            return definition.choices?.some(choice => choice.value === value) ?? false;
        case 'number':
            if (value === null) {
                return definition.nullable;
            }
            return typeof value === 'number' && Number.isFinite(value)
                && (!definition.integer || Number.isInteger(value))
                && (definition.minimum === undefined || value >= definition.minimum)
                && (definition.maximum === undefined || value <= definition.maximum);
        case 'string':
            return typeof value === 'string';
        default:
            // Arrays and objects are edited in settings.json
            return false;
    }
}

/** Visual Studio's Tools > Options for this extension's settings, in an editor tab: a view on VS Code's settings, not a store of its own */
export class OptionsPanel {
    static extensionUri: vscode.Uri | undefined;
    /** package.json (the extension's `packageJSON`) */
    static manifest: unknown;
    /** The manifest's texts (package.nls*.json) in VS Code's language, for `%key%` that VS Code left in the manifest */
    static nls: Record<string, string> | undefined;
    private static current: OptionsPanel | undefined;

    /** The manifest's texts: English, overlaid with VS Code's language when there is a file for it */
    static loadNls(extensionPath: string, language: string): Record<string, string> {
        const read = (file: string): Record<string, string> => {
            try {
                return JSON.parse(fs.readFileSync(path.join(extensionPath, file), 'utf8')) as Record<string, string>;
            } catch {
                return {};
            }
        };
        return { ...read('package.nls.json'), ...(language === 'en' ? {} : read(`package.nls.${language}.json`)) };
    }

    /** Opens (or shows) the Options tab */
    static show(): void {
        if (this.current) {
            this.current.panel.reveal();
            return;
        }
        if (!this.extensionUri) {
            log.error('OptionsPanel.extensionUri is not set');
            return;
        }
        this.current = new OptionsPanel(this.extensionUri);
    }

    private readonly panel: vscode.WebviewPanel;
    private readonly subscriptions: vscode.Disposable[] = [];
    private readonly definitions: readonly OptionDefinition[];

    private constructor(extensionUri: vscode.Uri) {
        const configuration = (OptionsPanel.manifest as { contributes?: { configuration?: unknown } } | undefined)?.contributes?.configuration;
        this.definitions = readOptionDefinitions(localize(configuration, OptionsPanel.nls ?? {}));
        const title = t('Options');
        this.panel = vscode.window.createWebviewPanel('shinobi.options', title, vscode.ViewColumn.Active, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
        });
        this.panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, this.panel.webview, title, 'options-view');
        this.subscriptions.push(
            this.panel.webview.onDidReceiveMessage((request: OptionsRequest) => this.handle(request).catch(error => {
                log.error(`${request.type} failed:`, error);
                void this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
            })),
            // VS Code's Settings editor, settings.json and the toolbar's toggles change the same settings: the tab follows them
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration('shinobi')) {
                    return this.postState();
                }
                return undefined;
            }),
        );
        this.panel.onDidDispose(() => {
            OptionsPanel.current = undefined;
            this.subscriptions.forEach(subscription => subscription.dispose());
        });
    }

    private post(message: OptionsMessage): Thenable<boolean> {
        return this.panel.webview.postMessage(message);
    }

    private static hasWorkspace(): boolean {
        return (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
    }

    private state(): OptionsState {
        const configuration = vscode.workspace.getConfiguration();
        return {
            hasWorkspace: OptionsPanel.hasWorkspace(),
            settings: this.definitions.map(definition => {
                const inspect = configuration.inspect(definition.key);
                return {
                    ...definition,
                    inspect: { defaultValue: inspect?.defaultValue ?? definition.default, globalValue: inspect?.globalValue, workspaceValue: inspect?.workspaceValue },
                };
            }),
        };
    }

    private async postState(): Promise<void> {
        await this.post({ type: 'state', state: this.state() });
    }

    /** The setting a request names, if it is one of the tab's and the scope can hold it */
    private writable(key: string, scope: OptionScope): OptionDefinition {
        const definition = this.definitions.find(entry => entry.key === key);
        if (!definition) {
            throw new Error(t('{0} is not a setting of this extension.', key));
        }
        if (scope === 'workspace' && (definition.userOnly || !OptionsPanel.hasWorkspace())) {
            throw new Error(t('{0} can only be set in the user settings.', key));
        }
        return definition;
    }

    private async handle(request: OptionsRequest): Promise<void> {
        const target = (scope: OptionScope) => scope === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        switch (request.type) {
            case 'ready':
                break;
            case 'set': {
                const definition = this.writable(request.key, request.scope);
                if (!fits(definition, request.value)) {
                    throw new Error(t('{0} does not fit {1}.', JSON.stringify(request.value), request.key));
                }
                const configuration = vscode.workspace.getConfiguration();
                const inspect = configuration.inspect(request.key) ?? { key: request.key };
                await configuration.update(request.key, valueToWrite({ defaultValue: inspect.defaultValue ?? definition.default, globalValue: inspect.globalValue }, request.scope, request.value), target(request.scope));
                break;
            }
            case 'reset':
                this.writable(request.key, request.scope);
                await vscode.workspace.getConfiguration().update(request.key, undefined, target(request.scope));
                break;
            case 'openSettings':
                await vscode.commands.executeCommand('workbench.action.openSettings', request.key);
                return;
            case 'openSettingsJson':
                await vscode.commands.executeCommand(request.scope === 'workspace' ? 'workbench.action.openWorkspaceSettingsFile' : 'workbench.action.openSettingsJson');
                return;
        }
        await this.postState();
    }
}
