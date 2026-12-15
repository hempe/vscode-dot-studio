const env = {
    calls: [] as string[],
    prepared: undefined as any,
    prepareError: undefined as Error | undefined,
    edit: { kind: 'edit' } as any,
    registrations: [] as { selector: any; provider: any; disposed: boolean }[],
    editorListeners: [] as ((editor: any) => void)[],
    extensions: new Map<string, any>(),
};

jest.mock('vscode', () => ({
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
    Uri: { file: (fsPath: string) => ({ fsPath }) },
}), { virtual: true });

import { executeRename, registerRenameRelay, renameRelay, takeRename } from '../../../../services/code/renameRelay';

/** The relay as VS Code knows it: registered, so the commands it runs reach it too */
const relayed = (skip?: () => boolean) => {
    const provider = renameRelay(skip);
    env.registrations.push({ selector: undefined, provider, disposed: false });
    return provider;
};
const doc = { uri: { fsPath: '/p/Gadget.cs' }, languageId: 'csharp' };

beforeEach(() => {
    Object.assign(env, { calls: [], prepared: undefined, prepareError: undefined, edit: { kind: 'edit' }, registrations: [], editorListeners: [], extensions: new Map() });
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
        jest.useFakeTimers();
        try {
            await relayed().provideRenameEdits(doc as any, 'pos' as any, 'Widget', {} as any);
            jest.advanceTimersByTime(10 * 60_000);
            expect(takeRename('Widget')).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('does not count a rename that F2 asks about itself', async () => {
        const relay = relayed(() => true);
        await relay.provideRenameEdits(doc as any, 'pos' as any, 'Widget', {} as any);
        expect(takeRename('Widget')).toBe(false);
    });

    it('registers for C# files only with a C# extension, and again (as the newest provider, which VS Code asks first) when a C# editor comes up', async () => {
        const subscriptions: any[] = [];
        registerRenameRelay({ subscriptions } as any);
        expect(env.registrations).toHaveLength(0);

        env.extensions.set('ms-dotnettools.csharp', { activate: async () => ({ initializationFinished: async () => undefined }) });
        registerRenameRelay({ subscriptions } as any);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(env.registrations[0].selector).toEqual({ language: 'csharp', scheme: 'file' });
        // once more after the C# extension's server is up: its own provider is registered then
        expect(env.registrations.length).toBe(2);
        expect(env.registrations[0].disposed).toBe(true);

        env.editorListeners.forEach(listener => listener({ document: { languageId: 'csharp' } }));
        env.editorListeners.forEach(listener => listener({ document: { languageId: 'json' } }));
        env.editorListeners.forEach(listener => listener(undefined));
        expect(env.registrations.length).toBe(3);
        expect(env.registrations.filter(r => !r.disposed)).toHaveLength(1);
    });

    it('registers with DotRush as the backend too (its server renames; probed: no file rename question without the relay, #27)', async () => {
        env.extensions.clear();
        env.registrations.length = 0;
        env.extensions.set('nromanov.dotrush', { activate: async () => ({}) });
        registerRenameRelay({ subscriptions: [] } as any);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(env.registrations.length).toBeGreaterThan(0);
        expect(env.registrations[0].selector).toEqual({ language: 'csharp', scheme: 'file' });
    });
});
