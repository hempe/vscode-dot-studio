// The .http client's and Endpoints Explorer's stand-ins: a first load that fails is tried again on the next call (as loaders.ts' lazy
// does), not kept as a rejected promise for the rest of the session
const commands = new Map<string, (...args: unknown[]) => Promise<unknown>>();
const codeLensProviders: Array<{ selector: unknown; provider: { provideCodeLenses(document: unknown, token?: unknown): Promise<unknown>; onDidChangeCodeLenses?: (listener: () => void) => unknown } }> = [];
const visibleEditorListeners: Array<(editors: unknown[]) => void> = [];
jest.mock('vscode', () => ({
    workspace: { textDocuments: [], onDidOpenTextDocument: () => ({ dispose: () => undefined }) },
    languages: {
        registerCodeLensProvider: (selector: unknown, provider: never) => { codeLensProviders.push({ selector, provider }); return { dispose: () => undefined }; },
    },
    commands: { registerCommand: (id: string, handler: (...args: unknown[]) => Promise<unknown>) => { commands.set(id, handler); return { dispose: () => undefined }; } },
    window: {
        createTreeView: () => ({ dispose: () => undefined }),
        visibleTextEditors: [],
        onDidChangeVisibleTextEditors: (listener: (editors: unknown[]) => void) => { visibleEditorListeners.push(listener); return { dispose: () => undefined }; },
    },
    EventEmitter: class {
        private listeners: Array<() => void> = [];
        event = (listener: () => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire() { this.listeners.forEach(listener => listener()); }
        dispose() { /* none */ }
    },
    Uri: class { },
}), { virtual: true });

const activateHttpClient = jest.fn();
const activateEndpoints = jest.fn();
jest.mock('../../../features/httpClient/httpClientFeature', () => ({ activateHttpClient: (...args: unknown[]) => activateHttpClient(...args) }));
jest.mock('../../../features/endpoints/endpointsFeature', () => ({ activateEndpoints: (...args: unknown[]) => activateEndpoints(...args) }));

import * as vscode from 'vscode';
import { registerHttpClient } from '../../../features/httpClient/entry';
import { registerEndpointsExplorer } from '../../../features/endpoints/entry';

const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;

describe('feature entries: a failed load is tried again', () => {
    it('the .http client', async () => {
        const selectEnvironment = jest.fn();
        activateHttpClient.mockImplementationOnce(() => { throw new Error('first load failed'); }).mockReturnValue({ selectEnvironment });
        registerHttpClient(context);
        await expect(commands.get('shinobi.http.selectEnvironment')!()).rejects.toThrow('first load failed');
        await commands.get('shinobi.http.selectEnvironment')!();
        expect(selectEnvironment).toHaveBeenCalled();
    });

    it('the .http client\'s lenses: the provider is there at activation, the question waits for the load (#182)', async () => {
        codeLensProviders.length = 0;
        const lenses = [{ title: 'Send request' }];
        const provideCodeLenses = jest.fn(() => lenses);
        activateHttpClient.mockReset().mockImplementation(() => ({ provideCodeLenses }));
        registerHttpClient(context);
        // registered before the feature's code has loaded: VS Code asks the first .http file's lenses right when it opens
        expect(codeLensProviders).toHaveLength(1);
        expect(codeLensProviders[0].selector).toEqual({ language: 'http' });
        expect(activateHttpClient).not.toHaveBeenCalled();
        const document = { languageId: 'http', uri: { toString: () => 'file:///a.http' } };
        await expect(codeLensProviders[0].provider.provideCodeLenses(document, undefined)).resolves.toBe(lenses);
        expect(activateHttpClient).toHaveBeenCalledTimes(1);
        expect(provideCodeLenses).toHaveBeenCalledWith(document);
    });

    it('the .http client\'s lenses: a shown .http editor that VS Code did not ask gets a refresh (#182)', () => {
        jest.useFakeTimers();
        try {
            codeLensProviders.length = 0;
            visibleEditorListeners.length = 0;
            registerHttpClient(context);
            const refreshed = jest.fn();
            codeLensProviders[0].provider.onDidChangeCodeLenses!(refreshed);
            const http = { document: { languageId: 'http', uri: { toString: () => 'file:///b.http' } } };
            const cs = { document: { languageId: 'csharp', uri: { toString: () => 'file:///Program.cs' } } };
            visibleEditorListeners.forEach(listener => listener([http, cs]));
            jest.advanceTimersByTime(1000);
            expect(refreshed).toHaveBeenCalledTimes(1);
            void codeLensProviders[0].provider.provideCodeLenses(http.document, undefined).catch(() => undefined);
            jest.advanceTimersByTime(5000);
            expect(refreshed).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it('Endpoints Explorer', async () => {
        const refresh = jest.fn();
        activateEndpoints.mockImplementationOnce(() => { throw new Error('first load failed'); }).mockReturnValue({ refresh });
        registerEndpointsExplorer(context);
        await expect(commands.get('shinobi.endpoints.refresh')!()).rejects.toThrow('first load failed');
        await commands.get('shinobi.endpoints.refresh')!();
        expect(refresh).toHaveBeenCalled();
    });
});
