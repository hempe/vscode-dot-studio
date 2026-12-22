import { BackendCmd } from '../../types/commands/backend';

declare global {
    interface Window {
        acquireVsCodeApi(): any;
    }
}

// The webview API is taken on first use: a module that imports this one can load where there is no window (a test)
let vs: { postMessage(message: BackendCmd): void } | undefined;

/** Posts a message of the Solution Explorer or the NuGet manager to the extension */
export function sendToBackend(message: BackendCmd) {
    (vs ??= window.acquireVsCodeApi()).postMessage(message);
}
