const started: ((session: any) => void)[] = [];
const terminated: ((session: any) => void)[] = [];
const stopped: any[] = [];
vi.mock('vscode', () => ({
    debug: {
        onDidStartDebugSession: (listener: (session: any) => void) => { started.push(listener); return { dispose: () => started.splice(started.indexOf(listener), 1) }; },
        onDidTerminateDebugSession: (listener: (session: any) => void) => { terminated.push(listener); return { dispose: () => terminated.splice(terminated.indexOf(listener), 1) }; },
        stopDebugging: (session: any) => { stopped.push(session); return Promise.resolve(); },
    },
    Disposable: { from: (...items: { dispose(): void }[]) => ({ dispose: () => items.forEach(item => item.dispose()) }) },
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { browserSessionsToStop, stopOrphanedBrowserSessions } from '../../../../../services/debug/blazor/browserSessionCascade';

/** The browser session Microsoft's C# extension starts for our "Startup" entry: our name, its cascade to the app's sessions */
const browser = (id: string, type = 'msedge') => ({
    id, name: 'Startup', type,
    configuration: { name: 'Startup', type, cascadeTerminateToConfigurations: ['.NET Application Server', 'Wasm Managed Debugger'] },
});
const session = (id: string, name: string, type = 'coreclr') => ({ id, name, type, configuration: { name, type } });

describe('browserSessionsToStop', () => {
    it('is the Blazor browser session when the app\'s session ends, for both names and every Chromium type', () => {
        for (const ended of ['.NET Application Server', 'Wasm Managed Debugger']) {
            for (const type of ['msedge', 'chrome', 'pwa-msedge', 'pwa-chrome']) {
                expect(browserSessionsToStop(session('a', ended), [browser('b', type)]).map(s => s.id)).toEqual(['b']);
            }
        }
    });

    it('leaves sessions that do not name the ended one, other debuggers and the ended session itself', () => {
        const other = { id: 'c', name: 'Launch Edge', type: 'msedge', configuration: { name: 'Launch Edge', type: 'msedge' } };
        const compound = { id: 'd', name: 'API', type: 'coreclr', configuration: { name: 'API', type: 'coreclr', cascadeTerminateToConfigurations: ['.NET Application Server'] } };
        const ended = session('a', '.NET Application Server');
        expect(browserSessionsToStop(ended, [ended, other, compound])).toEqual([]);
        expect(browserSessionsToStop(session('x', 'Shop.Web'), [browser('b')])).toEqual([]);
    });
});

describe('stopOrphanedBrowserSessions', () => {
    beforeEach(() => { started.length = 0; terminated.length = 0; stopped.length = 0; });

    it('stops the browser session that the C# extension\'s cascade misses (named "Startup"), once', () => {
        const disposable = stopOrphanedBrowserSessions();
        const app = session('a', '.NET Application Server');
        const wasm = session('w', 'Wasm Managed Debugger', 'monovsdbg_wasm');
        const edge = browser('b');
        for (const s of [app, wasm, edge]) started.forEach(listener => listener(s));
        terminated.forEach(listener => listener(app));
        expect(stopped.map(s => s.id)).toEqual(['b']);
        // the browser's own end, then the Wasm debugger's: nothing left to stop
        terminated.forEach(listener => listener(edge));
        terminated.forEach(listener => listener(wasm));
        expect(stopped.map(s => s.id)).toEqual(['b']);
        disposable.dispose();
        expect(started).toHaveLength(0);
        expect(terminated).toHaveLength(0);
    });
});
