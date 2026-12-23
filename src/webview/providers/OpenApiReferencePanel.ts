import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
import { addOpenApiReference, configureOpenApiReference, openApiFormInit } from '../../services/openapi/openApiReferenceService';
import { firstOpenApiNamespace } from '../../services/openapi/openApiReferences';
import { DEFAULT_OPENAPI_SETTINGS, OpenApiFormInit, OpenApiFormMessage, OpenApiFormRequest } from '../../types/openApiReference';

const log = logger('OpenApiForm');

/** The namespace the form starts with: the project's `RootNamespace`, else its name made an identifier (as the SDK does) */
export function rootNamespace(projectPath: string): string {
    let content = '';
    try {
        content = fs.readFileSync(projectPath, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    } catch {
        // gone: the name will do
    }
    const written = /<RootNamespace>\s*([^<$]+?)\s*<\/RootNamespace>/i.exec(content)?.[1];
    if (written) {
        return written;
    }
    const name = path.basename(projectPath, path.extname(projectPath)).replace(/[^A-Za-z0-9_.]/g, '_');
    return /^[0-9]/.test(name) ? `_${name}` : name;
}

/** The namespace Add starts with: the first C# OpenAPI reference's (NSwag's ApiException is only there), else the root namespace */
function addNamespace(projectPath: string): string {
    try {
        return firstOpenApiNamespace(fs.readFileSync(projectPath, 'utf8')) ?? rootNamespace(projectPath);
    } catch {
        return rootNamespace(projectPath);
    }
}

const open = new Map<string, vscode.WebviewPanel>();

/**
 * Visual Studio's OpenAPI dialog in an editor tab: Add (no `documentPath`), or Configure the reference of the document.
 * Finish adds or changes the reference; on success the tab closes, else it shows why.
 */
export async function openOpenApiForm(extensionUri: vscode.Uri, projectPath: string, documentPath?: string): Promise<void> {
    const key = `${projectPath}|${documentPath ?? ''}`;
    const existing = open.get(key);
    if (existing) {
        existing.reveal();
        return;
    }
    const projectName = path.basename(projectPath, path.extname(projectPath));
    const title = documentPath
        ? t('Configure OpenAPI Reference: {0}', path.basename(documentPath))
        : t('Add OpenAPI Reference: {0}', projectName);
    const panel = vscode.window.createWebviewPanel('shinobi.openApiReference', title, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
    });
    open.set(key, panel);
    panel.onDidDispose(() => open.delete(key));
    panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, panel.webview, title, 'openapi-view');
    // The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false
    const webview = panel.webview;
    const post = (message: OpenApiFormMessage) => Promise.resolve(webview.postMessage(message)).then(() => undefined, () => undefined);
    let running = false;

    panel.webview.onDidReceiveMessage(async (message: OpenApiFormRequest) => {
        switch (message.type) {
            case 'ready': {
                try {
                    const init: OpenApiFormInit | { message: string } = documentPath
                        ? openApiFormInit(projectPath, documentPath)
                        : { mode: 'add', projectName, source: { kind: 'url', value: '' }, settings: { ...DEFAULT_OPENAPI_SETTINGS, namespace: addNamespace(projectPath) } };
                    await post('mode' in init ? { type: 'init', payload: init } : { type: 'error', message: init.message });
                } catch (error) {
                    log.error('Reading the OpenAPI reference failed:', error);
                    await post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
                }
                break;
            }
            case 'browse': {
                const picked = await vscode.window.showOpenDialog({
                    canSelectMany: false, openLabel: t('Select'), defaultUri: vscode.Uri.file(path.dirname(projectPath)),
                    filters: { [t('OpenAPI documents')]: ['json', 'yaml', 'yml'], [t('All files')]: ['*'] },
                });
                if (picked?.[0]) {
                    await post({ type: 'browsed', path: picked[0].fsPath });
                }
                break;
            }
            case 'save': {
                if (running) {
                    break; // Enter twice would add it twice
                }
                running = true;
                await post({ type: 'busy', busy: true });
                try {
                    const result = documentPath
                        ? await configureOpenApiReference(projectPath, documentPath, message.settings)
                        : await addOpenApiReference(projectPath, message.source, message.settings);
                    if (result.ok) {
                        panel.dispose();
                        return;
                    }
                    if (result.message) {
                        await post({ type: 'error', message: result.message });
                    }
                } catch (error) {
                    log.error('The OpenAPI reference failed:', error);
                    await post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
                }
                running = false;
                await post({ type: 'busy', busy: false });
                break;
            }
            case 'cancel':
                panel.dispose();
                break;
        }
    });
}
