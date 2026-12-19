import type { DotnetToolsRequest } from '../../types/dotnetTools';

// The webview API, taken on first use (once per page, shared with nothing else in the tools mode)
let vs: { postMessage(message: DotnetToolsRequest): void } | undefined;

/** A request of the Manage .NET Tools tab to the extension (`providers/DotnetToolsPanel.ts`) */
export function sendToolsRequest(message: DotnetToolsRequest): void {
    (vs ??= window.acquireVsCodeApi()).postMessage(message);
}
