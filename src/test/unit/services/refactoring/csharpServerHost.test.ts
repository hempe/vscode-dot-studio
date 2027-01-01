// The refactorings and the solution with the host (vscode-roslyn-host) as the C# backend: requests by method name through its API, the
// solution through openSolution (a solution filter as its projects), our assembly through addServerExtensions
const host = {
    exports: undefined as unknown,
};
vi.mock('vscode', () => ({
    env: { uriScheme: 'vscode' },
    extensions: {
        getExtension: (id: string) => id === 'placeholder.csharp-language-server'
            ? { id, packageJSON: { version: '0.1.0' }, isActive: true, exports: host.exports } : undefined,
    },
    window: { showWarningMessage: vi.fn(async () => undefined) },
    commands: { executeCommand: vi.fn() },
    Uri: { file: (p: string) => ({ toString: () => `file://${p}` }) },
    CancellationTokenSource: class { token = {}; },
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CSharpServer, loadIntoHost, openInLanguageServer } from '../../../../services/refactoring/csharpServer';

function fakeHostApi(serverExtensions?: string[]) {
    const api = {
        apiVersion: 1,
        sendServerRequest: vi.fn(async (method: string) => method.includes('activate') ? { documentMessageHandlers: ['H'] } : { response: '{"value":{"ok":1}}' }),
        openSolution: vi.fn(async () => undefined),
        openProjects: vi.fn(async () => undefined),
        addServerExtensions: vi.fn(async () => ({ dispose: () => undefined })),
        status: { phase: 'running', serverExtensions },
        onDidChangeStatus: () => ({ dispose: () => undefined }),
        debugType: 'csharpLanguageServer.dotnet',
    };
    host.exports = api;
    return api;
}

const uri = { toString: () => 'file:///a/Order.cs' } as never;

describe('CSharpServer with the host', () => {
    beforeEach(() => { host.exports = undefined; });

    it('loads our assembly into the host\'s server once, then activates it and runs the handler by method name', async () => {
        const api = fakeHostApi([]);
        const server = new CSharpServer(['/ext/out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll', '/ext/out/server-extension/Shinobi.Refactorings.dll']);
        expect(await server.document(uri, 'H', { a: 1 })).toEqual({ ok: 1 });
        await server.document(uri, 'H', { a: 1 });
        expect(api.addServerExtensions).toHaveBeenCalledTimes(1);
        expect(api.addServerExtensions).toHaveBeenCalledWith(['/ext/out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll']);
        expect(api.sendServerRequest.mock.calls.map(call => call[0])).toEqual([
            'server/_vs_activateExtension', 'textDocument/_vs_dispatchExtensionMessage', 'textDocument/_vs_dispatchExtensionMessage']);
    });

    it('does not load the assembly again when the host\'s server lists it (our manifest\'s csharpExtensionLoadPaths)', async () => {
        const api = fakeHostApi(['/ext/out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll']);
        expect(await loadIntoHost('/ext/out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll')).toBeUndefined();
        expect(api.addServerExtensions).not.toHaveBeenCalled();
    });

    it('works with a host without addServerExtensions (its main before server-extensions): activation alone', async () => {
        const api = fakeHostApi();
        delete (api as Partial<typeof api>).addServerExtensions;
        expect(await loadIntoHost('/x.dll')).toBeUndefined();
        expect(await new CSharpServer(['/x.dll']).document(uri, 'H', {})).toEqual({ ok: 1 });
    });
});

describe('openInLanguageServer with the host', () => {
    beforeEach(() => { host.exports = undefined; });

    it('opens a solution and a solution filter through openSolution (host 5f7ecb1 takes .slnf)', async () => {
        const api = fakeHostApi();
        expect(await openInLanguageServer('/w/Shop.slnx')).toBe(true);
        expect(await openInLanguageServer('/w/.vs/Shop/Shop.slnf', ['/w/A/A.csproj'])).toBe(true);
        expect(api.openSolution.mock.calls).toEqual([['/w/Shop.slnx'], ['/w/.vs/Shop/Shop.slnf']]);
        expect(api.openProjects).not.toHaveBeenCalled();
        expect(api.sendServerRequest).not.toHaveBeenCalled();
    });

    it('opens a filter\'s projects when the host refuses the filter (a host before 5f7ecb1)', async () => {
        const api = fakeHostApi();
        api.openSolution.mockRejectedValueOnce(new Error('not a .sln or .slnx'));
        expect(await openInLanguageServer('/w/.vs/Shop/Shop.slnf', ['/w/A/A.csproj'])).toBe(true);
        expect(api.openProjects).toHaveBeenCalledWith(['/w/A/A.csproj']);
    });

    it('is false when the host refuses (a loadMode that never loads a solution)', async () => {
        const api = fakeHostApi();
        api.openSolution.mockRejectedValueOnce(new Error('loadMode projects'));
        expect(await openInLanguageServer('/w/Shop.slnx')).toBe(false);
    });
});
