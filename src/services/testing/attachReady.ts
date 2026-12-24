import type * as vscode from 'vscode';

/** The part of `vscode.debug` an attach to a test host uses (a stand-in in the tests) */
export type AttachDebugApi = Pick<typeof vscode.debug, 'startDebugging' | 'registerDebugAdapterTrackerFactory'>;

/** The longest wait for the breakpoints after the attach: a debugger without configurationDone goes on after it */
export const CONFIGURATION_DONE_TIMEOUT_MS = 15000;

let attachCount = 0;

/**
 * Attaches the debugger to a test host VSTest started paused and resolves once VS Code has sent the breakpoints, not only when the
 * attach is answered: `startDebugging` resolves on the attach's answer, and VS Code sends the breakpoints and configurationDone after
 * that. VSTest lets the test host run as soon as it hears "attached", so the test could run before its breakpoint was set and end
 * without stopping (check-multi-target-tests on Windows, 2 of 5 runs in 51485340842). Waits for the answer to configurationDone, at
 * most `timeoutMs`, and not longer than the session lives.
 */
export async function attachAndWaitForBreakpoints(debug: AttachDebugApi, folder: vscode.WorkspaceFolder | undefined,
    configuration: vscode.DebugConfiguration, timeoutMs = CONFIGURATION_DONE_TIMEOUT_MS): Promise<boolean> {
    const marker = `shinobi-attach-${process.pid}-${++attachCount}`;
    let configured!: () => void;
    const ready = new Promise<void>(resolve => { configured = resolve; });
    const ours = (session: vscode.DebugSession) => session.configuration?.shinobiAttach === marker;
    const registration = debug.registerDebugAdapterTrackerFactory('*', {
        createDebugAdapterTracker: session => ours(session) ? {
            onDidSendMessage: (message: { type?: string; command?: string }) => {
                if (message?.type === 'response' && message.command === 'configurationDone') { configured(); }
            },
            onExit: () => configured(),
            onError: () => configured(),
        } : undefined,
    });
    let timer: NodeJS.Timeout | undefined;
    try {
        const started = await debug.startDebugging(folder, { ...configuration, shinobiAttach: marker });
        if (!started) { return false; }
        await Promise.race([ready, new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
        return true;
    } finally {
        clearTimeout(timer);
        registration.dispose();
    }
}
