import { SolutionBackendCmd } from '../../types/commands/backend';
import { NuGetBackendCmd } from '../../types/nugetManager';

declare global {
    interface Window {
        acquireVsCodeApi(): any;
    }
}

// The webview API is taken on first use: a module that imports this one can load where there is no window (a test)
let vs: { postMessage(message: SolutionBackendCmd | NuGetBackendCmd): void } | undefined;

/** Posts a message of the Solution Explorer to the extension (`SolutionWebviewProvider` handles every type) */
export function sendToSolutionBackend(message: SolutionBackendCmd) {
    (vs ??= window.acquireVsCodeApi()).postMessage(message);
}

/** Posts a message of the NuGet manager to the extension (`NuGetCustomEditorProvider` handles every type) */
export function sendToNuGetBackend(message: NuGetBackendCmd) {
    (vs ??= window.acquireVsCodeApi()).postMessage(message);
}
