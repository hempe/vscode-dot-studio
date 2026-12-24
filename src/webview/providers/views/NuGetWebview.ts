import * as vscode from 'vscode';
import { allScrollbarsCss } from './scrollbar';
import { accessibilityCss } from './accessibilityCss';
import { getNonce } from './nonce';
import { t, webviewL10n, webviewLanguage } from '../../../core/i18n';
export class NuGetWebview {

    /**
     * `includePrerelease`: how "Include prerelease" starts (setting `shinobi.nuget.includePrerelease`); `view`: `tools` for
     * Manage .NET Tools, which runs in the same bundle (its lists and details are the NuGet manager's)
     */
    public static getHtmlForWebview(
        extensionUri: vscode.Uri,
        webview: vscode.Webview,
        includePrerelease = false,
        view: 'packages' | 'tools' = 'packages'): string {

        const codiconsCss = webview.asWebviewUri(vscode.Uri.joinPath(
            extensionUri, 'out', 'webview', 'codicons', 'codicon.css'
        ));

        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(
            extensionUri, 'out', 'webview', 'nuget-view', 'bundle.js'
        ));

        const nonce = getNonce();

        return `<!DOCTYPE html>
<html lang="${webviewLanguage()}">
<head>
    ${webviewL10n()}
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource}; img-src ${webview.cspSource} https: data:; connect-src https://api.nuget.org data:; form-action 'none'; base-uri 'none';">
    <title>${view === 'tools' ? t('.NET Tools') : t('NuGet Package Manager')}</title>
    <link href="${codiconsCss}" rel="stylesheet">
    <style>
        ${allScrollbarsCss()}
        /* The theme's text, background and font for every text of the page (the NuGet manager and .NET Tools): a text without a
           colour of its own must not fall back to the browser's black, whatever VS Code's default webview styles set */
        body {
            color: var(--vscode-foreground, var(--vscode-editor-foreground));
            background-color: var(--vscode-editor-background);
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
        }
        button, input, select, textarea {
            color: inherit;
            font-family: inherit;
        }
        /* vscrui's Panels (the tabs and everything in them) sets color: var(--vscode-badge-foreground), the text colour of badges:
           black in a dark theme with a light badge (Fili.VSCode2026 Dark), so every text of the manager without a colour of its own
           was black on dark. The page's colour instead; "body" makes the rule win over the class styled-components adds later */
        body .vscrui-panels {
            color: var(--vscode-foreground, var(--vscode-editor-foreground));
        }
        /* vscrui's Icon takes the icon colour (--vscode-icon-foreground) even inside a button: grey on the blue primary button
           (Search). An icon in a button has the button's text colour, as VS Code's buttons do */
        /* one height for every button (25 or 26 px with Windows' font, a row could stretch one), as VS Code's buttons have */
        body .vscrui-button {
            box-sizing: border-box;
            height: 26px;
            align-self: center;
            white-space: nowrap;
        }
        body .vscrui-button .vscrui-icon {
            color: inherit;
        }
        @keyframes loading-progress {
            0% {
                transform: translateX(-100%);
            }
            100% {
                transform: translateX(calc(100vw + 100%));
            }
        }

        /* Checkboxes (components/Checkbox.tsx): VS Code's look; the native checkbox is invisible under the drawn box, so the keyboard
           focus is drawn around the box */
        .checkbox { display: inline-flex; align-items: center; position: relative; cursor: pointer; user-select: none; font-size: 13px; color: var(--vscode-foreground); }
        .checkbox.disabled { opacity: 0.4; cursor: default; }
        .checkbox input { position: absolute; left: 0; width: 18px; height: 18px; margin: 0; opacity: 0; cursor: inherit; }
        .checkbox svg { flex: none; width: 16px; height: 16px; border: 1px solid var(--vscode-checkbox-border); border-radius: 2px;
            background: var(--vscode-checkbox-background); color: var(--vscode-checkbox-foreground); }
        .checkbox input:focus-visible + svg { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
        .checkbox-label { padding-left: 8px; }

        /* vscrui's Dropdown caps both the listbox (200px) and its list (222px) and lets
           both scroll, so long version lists get two scroll bars; let only the listbox scroll */
        .vscrui-dropdown .vscrui-checkbox__listbox ul {
            max-height: none;
            overflow: visible;
        }
        ${accessibilityCss()}
    </style>
</head>
<body>
    <main id="root" data-include-prerelease="${includePrerelease}" data-view="${view}"></main>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
    }
}