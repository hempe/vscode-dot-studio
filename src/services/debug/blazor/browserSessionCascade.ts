import * as vscode from 'vscode';
import { logger } from '../../../core/logger';

const log = logger('BrowserSessionCascade');

/** The sessions Microsoft's C# extension starts for a Blazor WebAssembly app besides the browser's: the app (or server) and the debugger of its .NET code in the browser */
const APP_SESSIONS = ['.NET Application Server', 'Wasm Managed Debugger'];

/** The browser's debug types (VS Code's JavaScript debugger) */
const BROWSER_TYPES = ['msedge', 'chrome', 'pwa-msedge', 'pwa-chrome'];

interface SessionLike {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly configuration: { readonly [key: string]: unknown };
}

/**
 * The browser sessions to stop when `ended` ends: those of a Blazor WebAssembly F5 that name `ended` among the sessions they end with
 * them. The C# extension ends its other sessions when the app's or the Wasm debugger's session ends, by their names; its browser
 * session takes the name of our "Startup" entry, not its default ("JavaScript Debugger"), so that cascade missed it, and the browser's
 * session retried its connection ("Browser connection failed, will retry") until the user stopped it (Windows CI run 53189849673)
 */
export function browserSessionsToStop<T extends SessionLike>(ended: SessionLike, running: readonly T[]): T[] {
    if (!APP_SESSIONS.includes(ended.name)) {
        return [];
    }
    return running.filter(session => {
        const cascade = session.configuration.cascadeTerminateToConfigurations;
        return session.id !== ended.id && BROWSER_TYPES.includes(session.type) && Array.isArray(cascade) && cascade.includes(ended.name);
    });
}

/** Stops the browser session of a Blazor WebAssembly F5 when the app's session ends (see browserSessionsToStop) */
export function stopOrphanedBrowserSessions(): vscode.Disposable {
    const running = new Map<string, vscode.DebugSession>();
    return vscode.Disposable.from(
        vscode.debug.onDidStartDebugSession(session => {
            running.set(session.id, session);
            log.debug(`Debug session started: "${session.name}" (${session.type})`);
        }),
        vscode.debug.onDidTerminateDebugSession(ended => {
            running.delete(ended.id);
            // with the start above: which session of an F5 ended first, when the C# extension ends the others with it
            log.debug(`Debug session ended: "${ended.name}" (${ended.type})`);
            for (const session of browserSessionsToStop(ended, [...running.values()])) {
                log.info(`Stopping the browser session "${session.name}": "${ended.name}" ended`);
                running.delete(session.id);
                void vscode.debug.stopDebugging(session);
            }
        }),
    );
}
