// The C# backend: which provider (vscode-roslyn-host, Microsoft's C# extension, the Open VSX fork) gives the window its language server
// and debugger, and how requests, debug types and commands reach it. Fake providers: extensions with fake exports.
type FakeExtension = { id: string; isActive: boolean; exports?: unknown; activate?: () => Promise<unknown>; packageJSON?: { version?: string } };
const installed: Record<string, FakeExtension> = {};
const editor = { uriScheme: 'vscode' };
const settings: Record<string, unknown> = {};

vi.mock('vscode', () => ({
    extensions: { getExtension: (id: string) => installed[id] },
    workspace: { getConfiguration: (section: string) => ({ get: (key: string) => settings[`${section}.${key}`] }) },
    window: {},
    env: { get uriScheme() { return editor.uriScheme; } },
    CancellationTokenSource: class { token = { fake: true }; },
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    backendCommand, backendDebugType, backendDebuggerIsNetcoredbg, backendLeavesRunAndProfileToUs, csharpBackendDescription, csharpBackendKind, csharpDebugType,
    DOTNET_DEBUG_TYPES, runningServerRequestSender, serverRequestSender,
} from '../../../../services/shared/csharpBackend';
import { hasCSharpExtension } from '../../../../services/shared/csharpExtensionCheck';

const HOST = 'placeholder.csharp-language-server';
const MICROSOFT = 'ms-dotnettools.csharp';
const OPEN_VSX = 'muhammad-sammy.csharp';

/** A fake host: its API's sendServerRequest takes the method name */
function fakeHost(active = true) {
    const api = {
        apiVersion: 1,
        sendServerRequest: vi.fn(async (method: string, params: unknown) => ({ method, params })),
        openSolution: vi.fn(async () => undefined),
        openProjects: vi.fn(async () => undefined),
        status: { phase: 'running' },
        onDidChangeStatus: () => ({ dispose: () => undefined }),
        debugType: 'csharpLanguageServer.dotnet',
    };
    installed[HOST] = { id: HOST, isActive: active, exports: active ? api : undefined, activate: async () => api, packageJSON: { version: '0.1.0' } };
    return api;
}

/** A fake C# extension: its experimental.sendServerRequest takes a RequestType */
function fakeCSharp(id: string, active = true) {
    const sendServerRequest = vi.fn(async (type: { method: string }, params: unknown) => ({ method: type.method, params }));
    const exports = { experimental: { sendServerRequest } };
    installed[id] = { id, isActive: active, exports: active ? exports : undefined, activate: async () => exports, packageJSON: { version: '2.90.60' } };
    return sendServerRequest;
}

describe('csharpBackendKind', () => {
    beforeEach(() => { for (const id of Object.keys(installed)) delete installed[id]; editor.uriScheme = 'vscode'; });

    it('is the host when it is the only C# provider, and nothing without any', () => {
        expect(csharpBackendKind()).toBeUndefined();
        expect(hasCSharpExtension()).toBe(false);
        fakeHost(false);
        expect(csharpBackendKind()).toBe('host');
        expect(hasCSharpExtension()).toBe(true);
    });

    it('is the C# extension when one is turned on next to the host: the host keeps its own server off then', () => {
        fakeHost();
        fakeCSharp(MICROSOFT, false);
        expect(csharpBackendKind()).toBe('microsoft');
        delete installed[MICROSOFT];
        fakeCSharp(OPEN_VSX, false);
        expect(csharpBackendKind()).toBe('openSource');
    });

    it('names the backend with its version for messages and issue reports', () => {
        expect(csharpBackendDescription()).toBeUndefined();
        fakeHost();
        expect(csharpBackendDescription()).toBe(`${HOST} 0.1.0`);
        fakeCSharp(MICROSOFT);
        expect(csharpBackendDescription()).toBe(`${MICROSOFT} 2.90.60`);
    });
});

describe('debug types and commands', () => {
    beforeEach(() => { for (const id of Object.keys(installed)) delete installed[id]; });

    it('launches and attaches with the host\'s type when the host is the backend, with coreclr otherwise', () => {
        fakeCSharp(MICROSOFT);
        expect(csharpDebugType()).toBe('coreclr');
        expect(backendDebuggerIsNetcoredbg()).toBe(false);
        expect(backendLeavesRunAndProfileToUs()).toBe(false);
        delete installed[MICROSOFT];
        fakeCSharp(OPEN_VSX);
        expect(csharpDebugType()).toBe('coreclr');
        expect(backendDebuggerIsNetcoredbg()).toBe(true);
        expect(backendLeavesRunAndProfileToUs()).toBe(true);
        delete installed[OPEN_VSX];
        const host = fakeHost();
        expect(csharpDebugType()).toBe('csharpLanguageServer.dotnet');
        // the host's type leaves Ctrl+F5 and the launch profile to us whatever its engine; the engine is SharpDbg by default (5f7ecb1)
        expect(backendLeavesRunAndProfileToUs()).toBe(true);
        (host as { debuggerStatus?: unknown }).debuggerStatus = { phase: 'ready', name: 'sharpdbg' };
        expect(backendDebuggerIsNetcoredbg()).toBe(false);
        (host as { debuggerStatus?: unknown }).debuggerStatus = { phase: 'ready', name: 'netcoredbg' };
        expect(backendDebuggerIsNetcoredbg()).toBe(true);
        // before the host runs: its setting
        installed[HOST].isActive = false;
        settings['csharpLanguageServer.debug.debugger'] = 'netcoredbg';
        expect(backendDebuggerIsNetcoredbg()).toBe(true);
        settings['csharpLanguageServer.debug.debugger'] = 'auto';
        expect(backendDebuggerIsNetcoredbg()).toBe(false);
        expect(DOTNET_DEBUG_TYPES).toEqual(['coreclr', 'csharpLanguageServer.dotnet']);
    });

    it('maps only coreclr to the host\'s type: clr, mono, blazorwasm, dotnet-run and aspire stay', () => {
        fakeHost();
        expect(backendDebugType('coreclr')).toBe('csharpLanguageServer.dotnet');
        for (const type of ['clr', 'mono', 'blazorwasm', 'dotnet-run', 'aspire']) {
            expect(backendDebugType(type)).toBe(type);
        }
    });

    it('runs the host\'s own command for a C# extension command it has under its own name', () => {
        fakeHost();
        expect(backendCommand('csharp.changeProjectContext')).toBe('csharpLanguageServer.changeProjectContext');
        expect(backendCommand('dotnet.restartServer')).toBe('csharpLanguageServer.restart');
        expect(backendCommand('something.else')).toBe('something.else');
        fakeCSharp(MICROSOFT);
        expect(backendCommand('csharp.changeProjectContext')).toBe('csharp.changeProjectContext');
    });
});

describe('server requests', () => {
    beforeEach(() => { for (const id of Object.keys(installed)) delete installed[id]; });

    it('go to the host\'s API by method name, starting the host', async () => {
        const api = fakeHost(false);
        const send = await serverRequestSender();
        expect(await send!('workspace/symbol', { query: 'Program' })).toEqual({ method: 'workspace/symbol', params: { query: 'Program' } });
        expect(api.sendServerRequest).toHaveBeenCalledWith('workspace/symbol', { query: 'Program' }, undefined);
    });

    it('go to a C# extension\'s experimental API as a RequestType (a bare string kills its server)', async () => {
        const sendServerRequest = fakeCSharp(OPEN_VSX, false);
        const send = await serverRequestSender();
        await send!('solution/open', { solution: 'file:///a.slnx' });
        expect(sendServerRequest).toHaveBeenCalledWith(
            { method: 'solution/open', numberOfParams: 1, parameterStructures: 'byName' }, { solution: 'file:///a.slnx' }, { fake: true });
    });

    it('are not possible without a backend, and the running sender does not start one', async () => {
        expect(await serverRequestSender()).toBeUndefined();
        fakeHost(false);
        expect(runningServerRequestSender()).toBeUndefined();
        fakeHost(true);
        expect(runningServerRequestSender()).toBeDefined();
        delete installed[HOST];
        fakeCSharp(MICROSOFT, false);
        expect(runningServerRequestSender()).toBeUndefined();
    });
});
