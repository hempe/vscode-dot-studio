/** The part of VS Code's CancellationToken this needs (no `vscode` import: usable in unit tests and pure modules) */
export interface CancellationLike {
    onCancellationRequested(listener: () => void): unknown;
}

/** An AbortSignal that aborts when the token is cancelled (a progress notification's Cancel): it stops a child process started with it */
export function abortSignalOf(token: CancellationLike | undefined): AbortSignal {
    const controller = new AbortController();
    token?.onCancellationRequested(() => controller.abort());
    return controller.signal;
}
