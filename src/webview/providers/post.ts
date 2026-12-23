import type * as vscode from 'vscode';
import { SolutionUiCmd } from '../../types/commands/ui';
import { NuGetUiCmd } from '../../types/nugetManager';

/** Posts a message to the Solution Explorer webview */
export function sendToSolutionUi(webview: vscode.Webview | undefined, cmd: SolutionUiCmd) {
    webview?.postMessage(cmd);
}

/** Posts a message to a NuGet manager webview */
export function sendToNuGetUi(webview: vscode.Webview | undefined, cmd: NuGetUiCmd) {
    webview?.postMessage(cmd);
}
