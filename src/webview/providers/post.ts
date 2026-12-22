import type * as vscode from 'vscode';
import { UICmd } from '../../types/commands/ui';

/** Posts a message to the Solution Explorer or the NuGet manager webview */
export function sendToUi(webview: vscode.Webview | undefined, cmd: UICmd) {
    webview?.postMessage(cmd);
}
