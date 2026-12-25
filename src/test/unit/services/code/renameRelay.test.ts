const env = {
    calls: [] as string[],
    prepared: undefined as any,
    prepareError: undefined as Error | undefined,
    edit: { kind: 'edit' } as any,
    registrations: [] as { selector: any; provider: any; disposed: boolean }[],
    editorListeners: [] as ((editor: any) => void)[],
    openListeners: [] as ((document: any) => void)[],
    extensions: new Map<string, any>(),
};

vi.mock('vscode', () => ({
    commands: {
        executeCommand: async (command: string, ...args: any[]) => {
            // the relay is registered as well: the command asks it again, and it has to stay out of the way then
            const relay = env.registrations.filter(r => !r.disposed).pop()?.provider;
            if (command === 'vscode.prepareRename') {
                env.calls.push(`prepare ${args[1]}`);
                if (await relay?.prepareRename({}, args[1])) throw new Error('the relay answered its own question');
                if (env.prepareError) throw env.prepareError;
                return env.prepared;
            }
            if (command === 'vscode.executeDocumentRenameProvider') {
                env.calls.push(`rename ${args[1]} ${args[2]}`);
                if (await relay?.provideRenameEdits({}, args[1], args[2])) throw new Error('the relay answered its own question');
                return env.edit;
            }
            return undefined;
        },
    },
    languages: {
        registerRenameProvider: (selector: any, provider: any) => {
            const registration = { selector, provider, disposed: false };
            env.registrations.push(registration);
            return { dispose() { registration.disposed = true; } };
        },
    },
    window: {
        onDidChangeActiveTextEditor: (listener: (editor: any) => void) => { env.editorListeners.push(listener); return { dispose() { } }; },
    },
    extensions: { getExtension: (id: string) => env.extensions.get(id) },
    env: { uriScheme: 'vscode' },
    workspace: {
        textDocuments: [],
        onDidOpenTextDocument: (listener: (document: any) => void) => { env.openListeners.push(listener); return { dispose() { } }; },
    },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { waitFor } from '@testing-library/react';
import { executeRename, registerRenameRelay, renameRelay, takeRename } from '../../../../services/code/renameRelay';
import { dotnetFound } from '../../../../services/shared/dotnetPresence';

/** The relay as VS Code knows it: registered, so the commands it runs reach it too */
const relayed = (skip?: () => boolean) => {
    const provider = renameRelay(skip);
    env.registrations.push({ selector: undefined, provider, disposed: false });
    return provider;
};
const doc = { uri: { fsPath: '/p/Gadget.cs' }, languageId: 'csharp' };

beforeEach(() => {
    Object.assign(env, { calls: [], prepared: undefined, prepareError: undefined, edit: { kind: 'edit' }, registrations: [], editorListeners: [], openListeners: [], extensions: new Map() });
    while (takeRename('Widget')) { /* nothing left over from another test */ }
});

describe('the rename relay (VS Code\'s Rename Symbol from any entry point runs through it)', () => {
    it('hands the rename location of the C# extension on, and its edit, and remembers the new name', async () => {
        env.prepared = { range: 'r', placeholder: 'Gadget' };
        const relay = relayed();
        expect(await relay.prepareRename!(doc as any, 'pos' as any, {} as any)).toEqual({ range: 'r', placeholder: 'Gadget' });
        expect(await relay.provideRenameEdits(doc as any, 'pos' as any, 'Widget', {} as any)).toBe(env.edit);
        expect(env.calls).toEqual(['prepare pos', 'rename pos Widget']);
        expect(takeRename('Widget')).toBe(true);
        // taken once: a paste of the same name later is no rename
        expect(takeRename('Widget')).toBe(false);
    });

    it('lets the C# extension refuse the rename itself (no doubled refusal): it steps aside', async () => {
        env.prepareError = new Error('You cannot rename this element');
        expect(await relayed().prepareRename!(doc as any, 'pos' as any, {} as any)).toBeUndefined();
    });

    it('passes the refusal of the edit on and remembers nothing', async () => {
        env.edit = undefined;
        const relay = relayed();
        await expect(relay.provideRenameEdits(doc as any, 'pos' as any, 'Widget', {} as any)).resolves.toBeUndefined();
        expect(takeRename('Widget')).toBe(false);
    });

    it('does not count a rename of our own (the type that follows a renamed file)', async () => {
        relayed();
        expect(await executeRename(doc.uri as any, 'pos' as any, 'Widget')).toBe(env.edit);
        expect(takeRename('Widget')).toBe(false);
    });

    it('forgets a rename that was never applied after a while', async () => {
        vi.useFakeTimers();
        try {
            await relayed().provideRenameEdits(doc as any, 'pos' as any, 'Widget', {} as any);
            vi.advanceTimersByTime(10 * 60_000);
            expect(takeRename('Widget')).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not count a rename that F2 asks about itself', async () => {
        const relay = relayed(() => true);
        await relay.provideRenameEdits(doc as any, 'pos' as any, 'Widget', {} as any);
        expect(takeRename('Widget')).toBe(false);
    });

    // first: the window becomes a .NET one in this test and stays one (dotnetPresence)
    it('does not start the C# extension in a folder without .NET files (#144); it does once .NET files appear', async () => {
        const activate = vi.fn(async () => ({ initializationFinished: async () => undefined }));
        env.extensions.set('ms-dotnettools.csharp', { activate });
        registerRenameRelay({ subscriptions: [] } as any);
        // an .xml or .http file activated us in a frontend folder
        env.openListeners.forEach(listener => listener({ languageId: 'xml' }));
        env.openListeners.forEach(listener => listener({ languageId: 'http' }));
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: checks that nothing starts
        expect(activate).not.toHaveBeenCalled();
        // registered all the same (costs nothing): a C# editor later gets the relay
        expect(env.registrations).toHaveLength(1);

        // a project file created in the folder
        dotnetFound();
        expect(activate).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(env.registrations.length).toBe(2));
    });

    it('starts one C# extension when both are installed: the one that runs, else Microsoft\'s (the second fails or runs a second server)', async () => {
        const microsoft = vi.fn(async () => ({ initializationFinished: async () => undefined }));
        const openVsx = vi.fn(async () => ({ initializationFinished: async () => undefined }));
        env.extensions.set('ms-dotnettools.csharp', { id: 'ms-dotnettools.csharp', isActive: false, activate: microsoft });
        env.extensions.set('muhammad-sammy.csharp', { id: 'muhammad-sammy.csharp', isActive: false, activate: openVsx });
        registerRenameRelay({ subscriptions: [] } as any);
        dotnetFound();
        expect(microsoft).toHaveBeenCalledTimes(1);
        expect(openVsx).not.toHaveBeenCalled();
        await waitFor(() => expect(env.registrations.length).toBe(2));
    });

    it('registers for C# files only with a C# extension, and again (as the newest provider, which VS Code asks first) when a C# editor comes up', async () => {
        const subscriptions: any[] = [];
        registerRenameRelay({ subscriptions } as any);
        expect(env.registrations).toHaveLength(0);

        env.extensions.set('ms-dotnettools.csharp', { activate: async () => ({ initializationFinished: async () => undefined }) });
        registerRenameRelay({ subscriptions } as any);
        // once more after the C# extension's server is up: its own provider is registered then
        await waitFor(() => expect(env.registrations.length).toBe(2));
        expect(env.registrations[0].selector).toEqual({ language: 'csharp', scheme: 'file' });
        expect(env.registrations[0].disposed).toBe(true);

        env.editorListeners.forEach(listener => listener({ document: { languageId: 'csharp' } }));
        env.editorListeners.forEach(listener => listener({ document: { languageId: 'json' } }));
        env.editorListeners.forEach(listener => listener(undefined));
        expect(env.registrations.length).toBe(3);
        expect(env.registrations.filter(r => !r.disposed)).toHaveLength(1);
    });
});
