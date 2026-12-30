import * as vscode from 'vscode';
import { allScrollbarsCss } from './scrollbar';
import { accessibilityCss } from './accessibilityCss';
import { getNonce } from './nonce';
import { webviewL10n, webviewLanguage } from '../../../core/i18n';

export class PanelWebview {

    /**
     * The HTML of every editor tab of ours (panelHost.ts: the wizards, Publish, Properties, Options, ...), running the webview bundle
     * `bundle`; `codicons`: the page shows VS Code's icons (the scaffolding wizard's list)
     */
    public static getHtmlForWebview(extensionUri: vscode.Uri, webview: vscode.Webview, title: string, bundle = 'template-wizard', codicons = false): string {
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'out', 'webview', bundle, 'bundle.js'));
        const codiconsLink = codicons
            ? `<link href="${webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'out', 'webview', 'codicons', 'codicon.css'))}" rel="stylesheet">`
            : '';
        const nonce = getNonce();

        return `<!DOCTYPE html>
<html lang="${webviewLanguage()}">
<head>
    ${webviewL10n()}
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource}; form-action 'none'; base-uri 'none';">
    <title>${title.replace(/[<>&"]/g, '')}</title>
    ${codiconsLink}
    <style>
        ${allScrollbarsCss()}
        /* The theme's text, background and font for every text: one without a colour of its own must not fall back to the browser's black */
        body { padding: 0 20px 20px; color: var(--vscode-foreground); background-color: var(--vscode-editor-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
        button, input, select, textarea { color: inherit; font-family: inherit; }
        #root { max-width: 1200px; }
        h1 { font-size: 1.4em; font-weight: 400; margin: 16px 0; }
        h2 { font-size: 1.1em; font-weight: 600; margin: 4px 0 8px; }
        .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
        .toolbar input { flex: 1; }
        input[type=text], input[type=number], select {
            background: var(--vscode-input-background); color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border, var(--vscode-dropdown-border, transparent));
            padding: 4px 6px; font: inherit; border-radius: 2px; box-sizing: border-box;
        }
        select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); }
        input[type=text]:focus, input[type=number]:focus, select:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
        .layout { display: flex; gap: 16px; min-height: 0; }
        .templates { flex: 1 1 60%; max-height: 55vh; overflow-y: auto; border: 1px solid var(--vscode-panel-border); }
        .details { flex: 1 1 40%; }
        /* A short list (the scaffolders) keeps the height of a long one: the buttons stay where the other wizards have them */
        .templates.fill { height: 55vh; max-height: none; }
        .template-icon { margin-right: 8px; vertical-align: text-bottom; }
        /* A list of checkboxes (Identity's files): one column, the box left of its label, in a box of its own that scrolls */
        .checklist-filter { width: 100%; margin: 4px 0; }
        .checklist { height: 32vh; overflow-y: auto; border: 1px solid var(--vscode-panel-border); padding: 2px 0; margin: 0 0 8px; list-style: none; }
        .checklist li { margin: 0; }
        .checklist label { display: flex; align-items: center; justify-content: flex-start; gap: 8px; padding: 2px 8px; text-align: left; cursor: pointer; }
        .checklist label:hover { background: var(--vscode-list-hoverBackground); }
        .checklist input[type=checkbox] { flex: none; margin: 0; }
        .checklist.disabled { opacity: 0.6; }
        .checklist .empty { padding: 4px 8px; }
        .group { padding: 6px 8px 2px; font-size: 0.85em; text-transform: uppercase; opacity: 0.7; }
        .template { display: block; width: 100%; text-align: left; padding: 6px 8px; border: none; background: none; color: inherit; font: inherit; cursor: pointer; }
        .template:hover { background: var(--vscode-list-hoverBackground); }
        .template[aria-selected=true] { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
        .template .meta { opacity: 0.7; font-size: 0.9em; margin-left: 8px; }
        .description { opacity: 0.85; line-height: 1.4; }
        .field { display: grid; grid-template-columns: 160px minmax(0, 1fr); align-items: center; gap: 8px; margin: 8px 0; }
        .field .hint { grid-column: 2; opacity: 0.7; font-size: 0.9em; margin-top: -4px; }
        .field .problem { grid-column: 2; font-size: 0.9em; margin-top: -4px; padding: 2px 6px; border: 1px solid var(--vscode-inputValidation-errorBorder);
            /* VS Code's own input validation message: errorForeground on the editor is below 4.5:1 in Light Modern (#f85149 on white) */
            color: var(--vscode-inputValidation-errorForeground, var(--vscode-foreground)); background: var(--vscode-inputValidation-errorBackground); }
        .check { display: flex; gap: 8px; align-items: flex-start; margin: 8px 0; }
        details { margin: 12px 0; }
        summary { cursor: pointer; }
        .buttons { display: flex; gap: 8px; justify-content: flex-end; margin-top: 20px; }
        /* 26px high like VS Code's buttons and the NuGet manager's (vscrui), whatever the font's line height (Segoe UI made 27) and the row
           (a flex row stretched one to its text box's height) */
        button.action { box-sizing: border-box; height: 26px; align-self: center; white-space: nowrap; flex: none; padding: 4px 14px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; font: inherit; line-height: 16px; cursor: pointer;
            background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
        button.action.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
        button.action:disabled { opacity: 0.5; cursor: default; }
        .error { white-space: pre-wrap; border-left: 3px solid var(--vscode-inputValidation-errorBorder); padding: 4px 8px; margin: 12px 0;
            color: var(--vscode-inputValidation-errorForeground, var(--vscode-foreground)); background: var(--vscode-inputValidation-errorBackground); }
        .empty { padding: 8px; opacity: 0.7; }
        .summary { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 6px 12px; margin: 16px 0; }
        .summary dt { opacity: 0.8; }
        .summary dd { margin: 0; overflow-wrap: anywhere; }
        .status { margin: 8px 0; opacity: 0.9; }
        .status.ok { color: var(--vscode-testing-iconPassed, inherit); }
        .status.failed { color: var(--vscode-errorForeground); }
        .note { opacity: 0.8; line-height: 1.4; }
        .names { list-style: none; margin: 0 0 12px; padding: 0; }
        .names li { display: flex; align-items: center; gap: 8px; margin: 4px 0; }
        /* text boxes only: a checkbox of a list (Identity's files) was 240px wide, its box far from its name */
        .names .name, .names input[type=text] { flex: 0 1 240px; min-width: 120px; }
        .add-row { align-items: center; }
        .add-row input[type=text] { flex: 0 1 240px; }
        .add-row .check { margin: 0; align-items: center; }
        /* The Configuration Manager's New/Edit Project Configuration/Platform, below the grid */
        section.dialog { max-width: 560px; margin: 12px 0; padding: 4px 12px 12px; border: 1px solid var(--vscode-focusBorder); border-radius: 2px; }
        section.dialog .buttons { margin-top: 12px; }
        table.grid { border-collapse: collapse; width: 100%; margin: 8px 0; }
        table.grid th { text-align: left; font-weight: 600; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
        table.grid td { padding: 4px 8px; }
        table.grid tr:hover td { background: var(--vscode-list-hoverBackground); }
        input[type=checkbox]:focus-visible, button.action:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
        a.link { color: var(--vscode-textLink-foreground); cursor: pointer; }
        ${accessibilityCss()}
    </style>
</head>
<body>
    <main id="root"></main>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
    }
}
