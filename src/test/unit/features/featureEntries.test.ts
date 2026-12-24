// The .http client's and Endpoints Explorer's stand-ins: a first load that fails is tried again on the next call (as loaders.ts' lazy
// does), not kept as a rejected promise for the rest of the session
const commands = new Map<string, (...args: unknown[]) => Promise<unknown>>();
vi.mock('vscode', () => ({
    workspace: { textDocuments: [], onDidOpenTextDocument: () => ({ dispose: () => undefined }) },
    commands: { registerCommand: (id: string, handler: (...args: unknown[]) => Promise<unknown>) => { commands.set(id, handler); return { dispose: () => undefined }; } },
    window: { createTreeView: () => ({ dispose: () => undefined }) },
    EventEmitter: class { event = () => undefined; fire() { /* none */ } dispose() { /* none */ } },
    Uri: class { },
}), { virtual: true });

const activateHttpClient = vi.fn();
const activateEndpoints = vi.fn();
vi.mock('../../../features/httpClient/httpClientFeature', () => ({ activateHttpClient: (...args: unknown[]) => activateHttpClient(...args) }));
vi.mock('../../../features/endpoints/endpointsFeature', () => ({ activateEndpoints: (...args: unknown[]) => activateEndpoints(...args) }));

import { describe, expect, it, vi } from "vitest";

import * as vscode from 'vscode';
import { registerHttpClient } from '../../../features/httpClient/entry';
import { registerEndpointsExplorer } from '../../../features/endpoints/entry';

const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;

describe('feature entries: a failed load is tried again', () => {
    it('the .http client', async () => {
        const selectEnvironment = vi.fn();
        activateHttpClient.mockImplementationOnce(() => { throw new Error('first load failed'); }).mockReturnValue({ selectEnvironment });
        registerHttpClient(context);
        await expect(commands.get('shinobi.http.selectEnvironment')!()).rejects.toThrow('first load failed');
        await commands.get('shinobi.http.selectEnvironment')!();
        expect(selectEnvironment).toHaveBeenCalled();
    });

    it('Endpoints Explorer', async () => {
        const refresh = vi.fn();
        activateEndpoints.mockImplementationOnce(() => { throw new Error('first load failed'); }).mockReturnValue({ refresh });
        registerEndpointsExplorer(context);
        await expect(commands.get('shinobi.endpoints.refresh')!()).rejects.toThrow('first load failed');
        await commands.get('shinobi.endpoints.refresh')!();
        expect(refresh).toHaveBeenCalled();
    });
});
