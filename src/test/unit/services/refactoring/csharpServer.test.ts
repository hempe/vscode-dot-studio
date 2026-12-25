const exportsOf = { experimental: { sendServerRequest: vi.fn() } };
const showWarningMessage = vi.fn(async (..._args: unknown[]) => undefined as string | undefined);
const executeCommand = vi.fn();
vi.mock('vscode', () => ({
    // an Open VSX editor: the C# extension in use is looked up from the editor's kind
    env: { uriScheme: 'vscodium' },
    extensions: {
        getExtension: (id: string) => id === 'muhammad-sammy.csharp'
            ? { id, packageJSON: { version: '2.200.0' }, isActive: true, exports: exportsOf } : undefined,
    },
    window: { showWarningMessage: (...args: unknown[]) => showWarningMessage(...args) },
    commands: { executeCommand: (...args: unknown[]) => executeCommand(...args) },
    Uri: { parse: (value: string) => ({ value }) },
    CancellationTokenSource: class { token = {}; },
}), { virtual: true });

import { beforeEach, describe, expect, it, vi } from "vitest";

import { waitFor } from '@testing-library/react';
import { setLogSink } from '../../../../core/logger';
import { CSharpServer, RefactoringRefusedError, SERVER_EXTENSION_PATHS, ServerExtensionIncompatibleError } from '../../../../services/refactoring/csharpServer';

const send = exportsOf.experimental.sendServerRequest;
const uri = { toString: () => 'file:///a/Order.cs' } as never;

describe('CSharpServer', () => {
    beforeEach(() => { send.mockReset(); showWarningMessage.mockClear(); executeCommand.mockClear(); });

    it('activates the assembly once, then runs the handler on the document', async () => {
        send.mockImplementation(async (type: { method: string }) => type.method.includes('activate') ? {} : { response: '{"value":{"ok":1}}' });
        const server = new CSharpServer(['/x/Shinobi.Refactorings.dll']);
        expect(await server.document(uri, 'Shinobi.Refactorings.H', { a: 1 })).toEqual({ ok: 1 });
        await server.document(uri, 'Shinobi.Refactorings.H', { a: 1 });
        const methods = send.mock.calls.map(call => call[0].method);
        expect(methods).toEqual(['server/_vs_activateExtension', 'textDocument/_vs_dispatchExtensionMessage', 'textDocument/_vs_dispatchExtensionMessage']);
        expect(send.mock.calls[1][1]).toEqual({
            textDocument: { uri: 'file:///a/Order.cs' }, messageName: 'Shinobi.Refactorings.H',
            assemblyFilePath: '/x/Shinobi.Refactorings.dll', message: '{"a":1}',
        });
    });

    it('sends a request type, not a string: the C# extension hands it to the client as it is, and a string kills the server', async () => {
        send.mockResolvedValue({});
        await new CSharpServer(['/x.dll']).document(uri, 'H', {});
        expect(send.mock.calls[0][0]).toMatchObject({ method: 'server/_vs_activateExtension', numberOfParams: 1 });
    });

    it('activates again when the server no longer knows the handler (it restarted)', async () => {
        let dispatches = 0;
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { return {}; }
            if (dispatches++ === 0) { throw new Error('No handler found for message H.'); }
            return { response: '{"value":null}' };
        });
        expect(await new CSharpServer(['/x.dll']).document(uri, 'H', {})).toBeNull();
        expect(send.mock.calls.filter(call => call[0].method.includes('activate'))).toHaveLength(2);
    });

    it('a server in another language (VS Code in Chinese): its "no handler" names the handler, and the handler is registered again', async () => {
        let dispatches = 0;
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { return {}; }
            // Roslyn's own text in a Chinese VS Code (C# extension 11.10.7), seen on Windows CI 2026-12-25
            if (dispatches++ === 0) { throw new Error('找不到消息 Shinobi.Refactorings.PullUpInfoHandler 的处理程序。'); }
            return { response: '{"value":{"ok":4}}' };
        });
        expect(await new CSharpServer(['/x.dll']).document(uri, 'Shinobi.Refactorings.PullUpInfoHandler', {})).toEqual({ ok: 4 });
        expect(send.mock.calls.filter(call => call[0].method.includes('activate'))).toHaveLength(2);
    });

    it('a server in another language: "already registered" in Chinese names the assembly, which is registered again (not given up on)', async () => {
        // seen on Linux 2026-12-25 with VS Code in Chinese: the forced registration met "扩展 '...' 已被注册。", went on to the
        // assembly for older servers (ReflectionTypeLoadException) and the refactorings were gone for the window
        let registered = true;
        let lost = true;
        send.mockImplementation(async (type: { method: string }, params: { assemblyFilePath?: string }) => {
            if (type.method.includes('deactivate')) { registered = false; return {}; }
            if (type.method.includes('activate')) {
                if (params.assemblyFilePath !== '/new.dll') { throw new Error('Unable to load one or more of the requested types.'); }
                if (registered) { throw new Error('扩展 ‘/new.dll’ 已被注册。'); }
                registered = true;
                lost = false;
                return { documentMessageHandlers: ['H'] };
            }
            if (lost) { throw new Error('找不到消息 H 的处理程序。'); }
            return { response: '{"value":{"ok":5}}' };
        });
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 5 });
        expect(send.mock.calls.some(call => call[0].method.includes('activate') && call[1].assemblyFilePath === '/old.dll')).toBe(false);
        expect(showWarningMessage).not.toHaveBeenCalled();
    });

    it('an activation error that names the assembly but was not a registration (deactivation fails) is passed on', async () => {
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('deactivate')) { throw new Error('not registered'); }
            if (type.method.includes('activate')) { throw new Error("Could not find file '/x.dll'."); }
            return { response: '{"value":null}' };
        });
        await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow("Could not find file '/x.dll'.");
    });

    it('passes other errors on', async () => {
        send.mockImplementation(async (type: { method: string }) => { if (type.method.includes('dispatch')) { throw new Error('boom'); } return {}; });
        await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow('boom');
    });

    it('takes "already registered" as registered, and registers again only when the handler is missing', async () => {
        let dispatches = 0;
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('deactivate')) { return {}; }
            if (type.method.includes('activate')) { throw new Error("Extension '/x.dll' is already registered."); }
            return dispatches++ === 0 ? { response: '{"value":{"ok":1}}' } : { response: '{"value":null}' };
        });
        const server = new CSharpServer(['/x.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 1 });
        expect(send.mock.calls.map(call => call[0].method)).toEqual(['server/_vs_activateExtension', 'textDocument/_vs_dispatchExtensionMessage']);
    });

    it('"already registered" for the first assembly is that one registered: the second (the old Roslyn build) is not activated (review of PR #30)', async () => {
        send.mockImplementation(async (type: { method: string }, params: { assemblyFilePath?: string }) => {
            if (type.method.includes('activate')) {
                if (params.assemblyFilePath === '/new.dll') { throw new Error("Extension '/new.dll' is already registered."); }
                throw new Error('ReflectionTypeLoadException');
            }
            return params.assemblyFilePath === '/new.dll' ? { response: '{"value":{"ok":1}}' } : (() => { throw new Error('No handler found for message H.'); })();
        });
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 1 });
        expect(send.mock.calls.map(call => [call[0].method, call[1].assemblyFilePath])).toEqual([
            ['server/_vs_activateExtension', '/new.dll'], ['textDocument/_vs_dispatchExtensionMessage', '/new.dll'],
        ]);
    });

    it('drops the registration and makes it again when the server knows it but not the handler', async () => {
        let registered = true;
        let dispatches = 0;
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('deactivate')) { registered = false; return {}; }
            if (type.method.includes('activate')) {
                if (registered) { throw new Error("Extension '/x.dll' is already registered."); }
                registered = true;
                return {};
            }
            if (dispatches++ === 0) { throw new Error('No handler found for message H.'); }
            return { response: '{"value":{"ok":2}}' };
        });
        expect(await new CSharpServer(['/x.dll']).document(uri, 'H', {})).toEqual({ ok: 2 });
        expect(send.mock.calls.map(call => call[0].method)).toEqual([
            'server/_vs_activateExtension', 'textDocument/_vs_dispatchExtensionMessage',
            'server/_vs_activateExtension', 'server/_vs_deactivateExtension', 'server/_vs_activateExtension', 'textDocument/_vs_dispatchExtensionMessage',
        ]);
    });

    it('two requests that both find the handler gone register again once, together, and both get through (they raced, one gave up for the window)', async () => {
        let registered = true;
        let lost = true; // the server dropped our handlers (a project reload) but still knows the registration
        send.mockImplementation(async (type: { method: string }) => {
            await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: answers come later, so the two requests interleave
            if (type.method.includes('deactivate')) { registered = false; return {}; }
            if (type.method.includes('activate')) {
                if (registered) { throw new Error("Extension '/x.dll' is already registered."); }
                registered = true;
                lost = false;
                return {};
            }
            if (lost) { throw new Error('No handler found for message H.'); }
            return { response: '{"value":{"ok":3}}' };
        });
        const server = new CSharpServer(['/x.dll']);
        await expect(Promise.all([server.document(uri, 'H', {}), server.document(uri, 'H', {})])).resolves.toEqual([{ ok: 3 }, { ok: 3 }]);
        expect(send.mock.calls.filter(call => call[0].method.includes('deactivate'))).toHaveLength(1);
        expect(showWarningMessage).not.toHaveBeenCalled();
    });

    it('falls back to the old name ("dipatch") on a server that does not know the new one, and keeps it', async () => {
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { return {}; }
            if (type.method === 'textDocument/_vs_dispatchExtensionMessage') { throw new Error("No method by the name 'textDocument/_vs_dispatchExtensionMessage' is found."); }
            return { response: '{"value":{"ok":3}}' };
        });
        const server = new CSharpServer(['/x.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 3 });
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 3 });
        expect(send.mock.calls.map(call => call[0].method)).toEqual([
            'server/_vs_activateExtension', 'textDocument/_vs_dispatchExtensionMessage', 'textDocument/_vs_dipatchExtensionMessage', 'textDocument/_vs_dipatchExtensionMessage',
        ]);
    });

    it('requests at the same time on an old server ("dipatch") all get through, none marks it incompatible (#18)', async () => {
        // Ctrl+. asks for several refactorings at once: each failed with the new name and switched the name, the second switching it back
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { return {}; }
            await new Promise(resolve => setTimeout(resolve, 5)); // deliberate: the answers come later, so the requests overlap
            if (type.method === 'textDocument/_vs_dispatchExtensionMessage') {
                throw new Error("No method by the name 'textDocument/_vs_dispatchExtensionMessage' is found.");
            }
            return { response: '{"value":{"ok":1}}' };
        });
        const server = new CSharpServer(['/x.dll']);
        const replies = await Promise.all([1, 2, 3].map(() => server.document(uri, 'H', {})));
        expect(replies).toEqual([{ ok: 1 }, { ok: 1 }, { ok: 1 }]);
        expect(showWarningMessage).not.toHaveBeenCalled();
    });

    it('uses the first assembly whose handlers the server knows, and stays with it', async () => {
        send.mockImplementation(async (type: { method: string }, params: { assemblyFilePath: string }) => {
            if (type.method.includes('activate')) {
                if (params.assemblyFilePath === '/new.dll') { throw new Error('Could not load type'); }
                return {};
            }
            if (params.assemblyFilePath === '/new.dll') { throw new Error('No handler found for message H.'); }
            return { response: '{"value":{"ok":4}}' };
        });
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 4 });
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 4 });
        const dispatched = send.mock.calls.filter(call => call[0].method.includes('dispatch')).map(call => call[1].assemblyFilePath);
        expect(dispatched).toEqual(['/new.dll', '/old.dll', '/old.dll']);
    });

    it('activates only the build for the server\'s Roslyn: the first whose activation lists handlers (the other one\'s failure is an error in the C# log)', async () => {
        send.mockImplementation(async (type: { method: string }) => type.method.includes('activate')
            ? { workspaceMessageHandlers: [], documentMessageHandlers: ['H'] }
            : { response: '{"value":{"ok":5}}' });
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 5 });
        expect(send.mock.calls.filter(call => call[0].method.includes('activate')).map(call => call[1].assemblyFilePath)).toEqual(['/new.dll']);
        expect(send.mock.calls.filter(call => call[0].method.includes('dispatch')).map(call => call[1].assemblyFilePath)).toEqual(['/new.dll']);
    });

    it('on an older server the first build has no handlers (its types do not load): the next is activated and named in the requests', async () => {
        send.mockImplementation(async (type: { method: string }, params: { assemblyFilePath: string }) => {
            if (type.method.includes('activate')) {
                return params.assemblyFilePath === '/new.dll'
                    ? { workspaceMessageHandlers: [], documentMessageHandlers: [], extensionException: { Message: 'Unable to load one or more of the requested types.' } }
                    : { workspaceMessageHandlers: [], documentMessageHandlers: ['H'] };
            }
            return { response: '{"value":{"ok":6}}' };
        });
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 6 });
        expect(send.mock.calls.filter(call => call[0].method.includes('activate')).map(call => call[1].assemblyFilePath)).toEqual(['/new.dll', '/old.dll']);
        expect(send.mock.calls.filter(call => call[0].method.includes('dispatch')).map(call => call[1].assemblyFilePath)).toEqual(['/old.dll']);
    });

    it('names only the first build in csharpExtensionLoadPaths: the server takes one assembly of a name at its start and logs a conflict for the other', () => {
        const manifest = require('../../../../../package.json') as { contributes: { csharpExtensionLoadPaths: string[] } };
        expect(manifest.contributes.csharpExtensionLoadPaths).toEqual([SERVER_EXTENSION_PATHS[0]]);
    });

    it('fails when no assembly can be activated', async () => {
        send.mockImplementation(async (type: { method: string }) => { if (type.method.includes('activate')) { throw new Error('Could not load'); } return {}; });
        await expect(new CSharpServer(['/new.dll', '/old.dll']).document(uri, 'H', {})).rejects.toThrow('Could not load');
    });

    /** An error the server answered (vscode-languageclient's ResponseError has the code of the answer) */
    const serverError = (message: string, code = -32000) => Object.assign(new Error(message), { code });

    it('tells once that the refactorings cannot run when the server fails to load both assemblies, with its reason, and tries again next time', async () => {
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { throw serverError("Could not find file '/x/Shinobi.Refactorings.dll'."); }
            return {};
        });
        showWarningMessage.mockResolvedValueOnce('Report Issue');
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        await expect(server.document(uri, 'H', {})).rejects.toThrow('Could not find file');
        await expect(server.document(uri, 'H', {})).rejects.toThrow('Could not find file');
        expect(showWarningMessage).toHaveBeenCalledTimes(1);
        expect(showWarningMessage.mock.calls[0][0]).toContain('cannot run in the language server of muhammad-sammy.csharp 2.200.0');
        expect(showWarningMessage.mock.calls[0][1]).toBe('Report Issue');
        // Report Issue: the command that collects the versions and the log, with what went wrong
        await waitFor(() => expect(executeCommand).toHaveBeenCalled());
        expect(executeCommand.mock.calls[0][0]).toBe('shinobi.reportIssue');
        expect(executeCommand.mock.calls[0][1].description).toContain("Could not find file '/x/Shinobi.Refactorings.dll'.");
        // not given up: a later request asks the server again
        expect(send.mock.calls.filter(call => call[0].method.includes('activate')).length).toBe(4);
    });

    it('stays quiet when the activation was only cancelled or the server is not ready', async () => {
        for (const code of [-32800, -32801, -32802, -32002]) {
            send.mockReset();
            send.mockRejectedValue(serverError('not now', code));
            await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow('not now');
        }
        expect(showWarningMessage).not.toHaveBeenCalled();
    });

    it('throws a refusal of the handler with its reason', async () => {
        send.mockImplementation(async (type: { method: string }) => type.method.includes('activate') ? {} : { response: JSON.stringify({ value: null, refusal: "Dog already has 'void Fetch()'." }) });
        const refused = new CSharpServer(['/x.dll']).document(uri, 'H', {});
        await expect(refused).rejects.toThrow(RefactoringRefusedError);
        await expect(refused).rejects.toThrow("Dog already has 'void Fetch()'.");
    });

    it('throws another error of the handler as a plain error', async () => {
        send.mockImplementation(async (type: { method: string }) => type.method.includes('activate') ? {} : { response: JSON.stringify({ value: null, error: 'NullReferenceException: x' }) });
        const failed = new CSharpServer(['/x.dll']).document(uri, 'H', {});
        await expect(failed).rejects.toThrow('NullReferenceException: x');
        await expect(failed).rejects.not.toThrow(RefactoringRefusedError);
    });

    it('logs an error of the handler as an error, not as a warning (it is a bug, not a refusal) (#37)', async () => {
        const sink = { trace: vi.fn(), debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        setLogSink(sink);
        try {
            send.mockImplementation(async (type: { method: string }) => type.method.includes('activate') ? {} : { response: JSON.stringify({ value: null, error: 'InvalidOperationException: Sequence contains no elements' }) });
            await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow('Sequence contains no elements');
            expect(sink.error).toHaveBeenCalledWith(expect.stringContaining('InvalidOperationException: Sequence contains no elements'));
        } finally {
            setLogSink(undefined);
        }
    });

    it('throws the exception the server sends with an empty answer (a handler that threw past its own catch)', async () => {
        send.mockImplementation(async (type: { method: string }) => type.method.includes('activate') ? {} : { response: '', extensionException: { message: 'The JSON value could not be converted.' } });
        await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow('The JSON value could not be converted.');
    });

    it('tells once that the server cannot use the refactorings when it knows none of the handlers even after registering again, then asks no more', async () => {
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { return {}; }
            throw new Error('No handler found for message H.');
        });
        showWarningMessage.mockResolvedValueOnce('Report Issue');
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        await expect(server.document(uri, 'H', {})).rejects.toThrow(ServerExtensionIncompatibleError);
        const asked = send.mock.calls.length;
        await expect(server.document(uri, 'H', {})).rejects.toThrow(ServerExtensionIncompatibleError);
        expect(send.mock.calls.length).toBe(asked);
        expect(showWarningMessage).toHaveBeenCalledTimes(1);
        expect(showWarningMessage.mock.calls[0][0]).toContain('muhammad-sammy.csharp 2.200.0');
        await waitFor(() => expect(executeCommand).toHaveBeenCalled());
        expect(executeCommand.mock.calls[0]).toEqual(['shinobi.reportIssue', expect.objectContaining({ title: 'Refactorings do not load with muhammad-sammy.csharp 2.200.0' })]);
    });

    it('a document the server has not put into a project yet (Ctrl+. or the lightbulb while it loads the solution) is no reason to give up for the window (#71)', async () => {
        // The server took our handlers, but it looks them up in the document's workspace: until the project load is done the file is
        // in its miscellaneous files, where nothing is registered, and every dispatch says "No handler found"
        let loaded = false;
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('deactivate')) { return {}; }
            if (type.method.includes('activate')) { return { workspaceMessageHandlers: [], documentMessageHandlers: ['H'] }; }
            if (!loaded) { throw new Error('No handler found for message H.'); }
            return { response: '{"value":{"ok":7}}' };
        });
        const server = new CSharpServer(['/new.dll', '/old.dll']);
        const early = server.document(uri, 'H', {});
        await expect(early).rejects.toThrow('No handler found for message H.');
        await expect(early).rejects.not.toBeInstanceOf(ServerExtensionIncompatibleError);
        expect(showWarningMessage).not.toHaveBeenCalled();
        loaded = true;
        expect(await server.document(uri, 'H', {})).toEqual({ ok: 7 });
        expect(send.mock.calls.filter(call => call[0].method.includes('activate') && !call[0].method.includes('deactivate'))
            .map(call => call[1].assemblyFilePath).every(path => path === '/new.dll')).toBe(true);
    });

    it('tells it too when the server has neither name of the dispatch method', async () => {
        send.mockImplementation(async (type: { method: string }) => {
            if (type.method.includes('activate')) { return {}; }
            throw new Error(`No method by the name '${type.method}' is found.`);
        });
        await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow(ServerExtensionIncompatibleError);
        expect(showWarningMessage).toHaveBeenCalledTimes(1);
    });

    it('stays quiet when the server is not there (no C# extension, still starting)', async () => {
        send.mockRejectedValue(new Error('Client is not running'));
        await expect(new CSharpServer(['/x.dll']).document(uri, 'H', {})).rejects.toThrow('Client is not running');
        expect(showWarningMessage).not.toHaveBeenCalled();
    });
});
