// The editor tabs' shared lifecycle (panelHost.ts): how a tab is made, answers its page, keeps one tab per key, follows the
// open solution and lets go of everything it listened to when it closes
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    viewType: string;
    title: string;
    column: unknown;
    options: any;
    posted: unknown[];
    reveal: jest.Mock;
    webview: { html: string; postMessage(message: unknown): Promise<boolean>; onDidReceiveMessage(listener: Listener): { dispose(): void } };
    receive(request: unknown): Promise<unknown[]>;
    receivers(): number;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockShell = vi.fn((..._args: unknown[]) => '<shell>');

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (viewType: string, title: string, column: unknown, options: unknown) => {
            let received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel: FakePanel = {
                viewType, title, column, options,
                posted: [],
                reveal: vi.fn(),
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => {
                        received.push(listener);
                        return { dispose: () => { received = received.filter(entry => entry !== listener); } };
                    },
                },
                receive: (request: unknown) => Promise.all(received.map(listener => listener(request))),
                receivers: () => received.length,
                dispose: () => disposed.splice(0).forEach(listener => listener(undefined)),
            };
            (panel as any).onDidDispose = (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; };
            mockPanels.push(panel);
            return panel;
        },
    },
    ViewColumn: { Active: -1, Beside: -2 },
    Uri: { joinPath: (base: { path: string }, ...parts: string[]) => ({ path: [base.path, ...parts].join('/') }) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: (...args: unknown[]) => mockShell(...args) } }));

import { followActiveSolution, OpenPanels, PanelHost } from '../../../../webview/providers/panelHost';
import type { Logger } from '../../../../core/logger';
import { MessageSchema, is } from '../../../../types/messageSchema';

type Req = { type: 'ready' } | { type: 'save' } | { type: 'go' } | { type: 'set'; key: string };
const requests: MessageSchema<Req> = { ready: {}, save: {}, go: {}, set: { key: is.string } };

const extensionUri = { path: '/ext' } as never;
const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), trace: vi.fn() } as unknown as Logger & { error: jest.Mock };
const last = () => mockPanels[mockPanels.length - 1];
const disposable = () => ({ dispose: vi.fn() });

beforeEach(() => {
    mockPanels.length = 0;
    vi.clearAllMocks();
});

describe('PanelHost', () => {
    it('opens a tab in the active group that runs a bundle of out/webview in the form shell, kept while hidden', () => {
        const host = new PanelHost({ viewType: 'shinobi.x', title: 'X', extensionUri, bundle: 'x-view', log });
        expect(last()).toMatchObject({
            viewType: 'shinobi.x', title: 'X', column: -1,
            options: { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [{ path: '/ext/out/webview' }] },
        });
        expect(mockShell).toHaveBeenCalledWith(extensionUri, last().webview, 'X', 'x-view', false);
        expect(last().webview.html).toBe('<shell>');
        expect(host.panel).toBe(last());
        expect(host.webview).toBe(last().webview);
    });

    it('takes another group, the shell with codicons, the template wizard bundle by default, a page of its own, not retained', () => {
        new PanelHost({ viewType: 'a', title: 'A', extensionUri, column: -2 as never, codicons: true, log });
        expect(last().column).toBe(-2);
        expect(mockShell).toHaveBeenLastCalledWith(extensionUri, last().webview, 'A', 'template-wizard', true);
        new PanelHost({ viewType: 'b', title: 'B', extensionUri, html: () => '<own>', retainContextWhenHidden: false, log });
        expect(last().webview.html).toBe('<own>');
        expect(last().options.retainContextWhenHidden).toBe(false);
        expect(mockShell).toHaveBeenCalledTimes(1);
    });

    it('posts to its page', async () => {
        const host = new PanelHost<{ type: 'state' }>({ viewType: 'x', title: 'X', extensionUri, log });
        await host.post({ type: 'state' });
        expect(last().posted).toEqual([{ type: 'state' }]);
    });

    it('answers a request that failed with an error message on the page, and logs it', async () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        host.onRequest(requests, async (request: Req) => { throw new Error(`no ${request.type}`); });
        await last().receive({ type: 'save' });
        expect(last().posted).toEqual([{ type: 'error', message: 'no save' }]);
        expect(log.error).toHaveBeenCalledWith('save failed:', expect.any(Error));
    });

    it('a handler that throws at once is answered the same way; a non-Error is turned into text', async () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        host.onRequest(requests, () => { throw 'broken'; });
        await last().receive({ type: 'ready' });
        expect(last().posted).toEqual([{ type: 'error', message: 'broken' }]);
    });

    it("'log' only logs a failure; a function of its own decides", async () => {
        const own = vi.fn();
        new PanelHost({ viewType: 'x', title: 'X', extensionUri, log }).onRequest(requests, async () => { throw new Error('a'); }, 'log');
        await last().receive({ type: 'ready' });
        expect(last().posted).toEqual([]);
        expect(log.error).toHaveBeenCalledWith('ready failed:', expect.any(Error));
        new PanelHost({ viewType: 'y', title: 'Y', extensionUri, log }).onRequest(requests, async () => { throw new Error('b'); }, own);
        await last().receive({ type: 'go' });
        expect(own).toHaveBeenCalledWith({ type: 'go' }, expect.any(Error));
    });

    it("'reply' needs a page that takes the error message: a tab without one says what happens to a failure", () => {
        const host = new PanelHost<{ type: 'state' }>({ viewType: 'x', title: 'X', extensionUri, log });
        // @ts-expect-error the page has no { type: 'error' } message, a reply would go nowhere
        host.onRequest(requests, () => undefined);
        // @ts-expect-error the same, said out loud
        host.onRequest(requests, () => undefined, 'reply');
        host.onRequest(requests, () => undefined, 'log');
        new PanelHost<{ type: 'state' } | { type: 'error'; message: string }>({ viewType: 'y', title: 'Y', extensionUri, log }).onRequest(requests, () => undefined);
        expect(mockPanels).toHaveLength(2);
    });

    it('a request its contract does not allow is logged and dropped: no handler, no answer, no crash', async () => {
        const handle = vi.fn();
        new PanelHost({ viewType: 'x', title: 'X', extensionUri, log }).onRequest(requests, handle);
        for (const request of [{ type: 'installPackage' }, { type: 'set', key: 7 }, { type: 'set' }, 'ready', null, undefined, { type: 'constructor' }]) {
            await expect(last().receive(request)).resolves.toBeDefined();
        }
        expect(handle).not.toHaveBeenCalled();
        expect(last().posted).toEqual([]);
        expect(log.warn).toHaveBeenCalledWith('Unknown message type: installPackage');
        expect(log.warn).toHaveBeenCalledWith('Message set ignored: its field key is not what the contract says');
        expect(log.warn).toHaveBeenCalledTimes(7);
        await last().receive({ type: 'set', key: 'k' });
        expect(handle).toHaveBeenCalledWith({ type: 'set', key: 'k' });
    });

    it('the listener returns the handling, so whoever sends can wait for it', async () => {
        let done = false;
        new PanelHost({ viewType: 'x', title: 'X', extensionUri, log }).onRequest(requests, async () => { await Promise.resolve(); done = true; });
        await last().receive({ type: 'ready' });
        expect(done).toBe(true);
    });

    it('closed, it disposes what it registered (its request listener too) and runs the close callbacks once', () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        const a = disposable();
        const b = disposable();
        const closed = vi.fn();
        host.onRequest(requests, async () => undefined);
        host.register(a, b);
        host.onDidDispose(closed);
        expect(host.isDisposed).toBe(false);
        expect(last().receivers()).toBe(1);
        host.dispose();
        expect(host.isDisposed).toBe(true);
        expect(a.dispose).toHaveBeenCalledTimes(1);
        expect(b.dispose).toHaveBeenCalledTimes(1);
        expect(closed).toHaveBeenCalledTimes(1);
        expect(last().receivers()).toBe(0);
    });

    it('what is registered after the close is disposed at once', () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        host.dispose();
        const late = disposable();
        const closed = vi.fn();
        expect(host.register(late)).toBe(late);
        host.onDidDispose(closed);
        expect(late.dispose).toHaveBeenCalledTimes(1);
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it('a disposable that throws does not keep the others alive', () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        const after = disposable();
        host.register({ dispose: () => { throw new Error('bad'); } }, after);
        host.dispose();
        expect(after.dispose).toHaveBeenCalled();
    });

    it('reveals its tab', () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        host.reveal(undefined, false);
        expect(last().reveal).toHaveBeenCalledWith(undefined, false);
    });
});

describe('OpenPanels', () => {
    const open = () => new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });

    it('one tab per key: shows the open one, forgets it when it closes', () => {
        const panels = new OpenPanels<{ host: PanelHost }>();
        expect(panels.reveal('a')).toBeUndefined();
        const tab = panels.add('a', { host: open() });
        expect(panels.get('a')).toBe(tab);
        expect(panels.reveal('a')).toBe(tab);
        expect(last().reveal).toHaveBeenCalledTimes(1);
        tab.host.dispose();
        expect(panels.get('a')).toBeUndefined();
        expect(panels.size).toBe(0);
    });

    it('a single tab has the empty key; hosts can be kept directly', () => {
        const panels = new OpenPanels<PanelHost>();
        const host = panels.add(undefined, open());
        expect(panels.get()).toBe(host);
        expect(panels.reveal()).toBe(host);
    });

    it('keys are compared through keyOf', () => {
        const panels = new OpenPanels<PanelHost>(key => key.toLowerCase());
        const host = panels.add('/A.csproj', open());
        expect(panels.get('/a.CSPROJ')).toBe(host);
    });

    it('a tab replaced under its key does not remove the newer one when it closes', () => {
        const panels = new OpenPanels<PanelHost>();
        const old = panels.add('a', open());
        const newer = panels.add('a', open());
        old.dispose();
        expect(panels.get('a')).toBe(newer);
    });

    it('a tab already closed is not kept', () => {
        const panels = new OpenPanels<PanelHost>();
        const host = open();
        host.dispose();
        panels.add('a', host);
        expect(panels.get('a')).toBeUndefined();
    });
});

describe('followActiveSolution', () => {
    function fakeSource() {
        const listeners: Listener[] = [];
        const source = {
            active: undefined as unknown,
            getActiveSolution: () => source.active,
            onDidChangeActiveSolution: (listener: Listener) => {
                listeners.push(listener);
                return { dispose: () => listeners.splice(listeners.indexOf(listener), 1) };
            },
            fire: () => [...listeners].forEach(listener => listener(undefined)),
            listening: () => listeners.length,
        };
        return source;
    }

    it('watches the open solution, and the next one instead after Open Solution, then calls changed', () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        const source = fakeSource();
        source.active = 'one';
        const watched: Record<string, { dispose: jest.Mock }> = {};
        const changed = vi.fn();
        followActiveSolution(host, source, solution => [watched[solution as string] = disposable()], changed);
        expect(Object.keys(watched)).toEqual(['one']);
        expect(changed).not.toHaveBeenCalled();
        source.active = 'two';
        source.fire();
        expect(watched.one.dispose).toHaveBeenCalled();
        expect(Object.keys(watched)).toEqual(['one', 'two']);
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('no solution: nothing to watch; closing the tab stops listening to both', () => {
        const host = new PanelHost({ viewType: 'x', title: 'X', extensionUri, log });
        const source = fakeSource();
        const watch = vi.fn(() => [disposable()]);
        followActiveSolution(host, source, watch);
        expect(watch).not.toHaveBeenCalled();
        source.active = 'one';
        source.fire();
        const [watcher] = (watch.mock.results[0].value as { dispose: jest.Mock }[]);
        host.dispose();
        expect(watcher.dispose).toHaveBeenCalled();
        expect(source.listening()).toBe(0);
    });
});

// The lifecycle lives in one place: no panel makes its tab or its shell by hand any more
describe('the panels use the host', () => {
    const providers = path.join(__dirname, '../../../../webview/providers');
    const panels = fs.readdirSync(providers).filter(file => /Panel\.ts$/.test(file));

    it('finds the panels', () => {
        expect(panels.length).toBeGreaterThanOrEqual(14);
    });

    it.each(panels)('%s opens its tab through PanelHost', file => {
        const source = fs.readFileSync(path.join(providers, file), 'utf8');
        expect(source).not.toMatch(/createWebviewPanel\(/);
        expect(source).not.toMatch(/PanelWebview/);
        expect(source).not.toMatch(/onDidReceiveMessage\(/);
        expect(source).toMatch(/new PanelHost/);
    });
});
