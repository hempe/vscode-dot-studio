const mockDebugState: { activeStackItem: unknown; activeDebugSession: unknown } = { activeStackItem: undefined, activeDebugSession: undefined };
const mockSettings = {
    enabled: undefined as boolean | undefined,
    configurationChanged: undefined as ((event: { affectsConfiguration(section: string): boolean }) => void) | undefined,
    registered: 0,
    disposed: 0,
};

vi.mock('vscode', () => {
    class DebugStackFrame {
        constructor(public session: unknown, public threadId: number, public frameId: number) {}
    }
    class Range {
        constructor(public startLine: number, public startCharacter: number, public endLine: number, public endCharacter: number) {}
    }
    class InlineValueText {
        constructor(public range: unknown, public text: string) {}
    }
    return {
        DebugStackFrame,
        Range,
        InlineValueText,
        debug: {
            get activeStackItem() { return mockDebugState.activeStackItem; },
            get activeDebugSession() { return mockDebugState.activeDebugSession; },
        },
        workspace: {
            getConfiguration: (section: string) => ({
                get: (key: string, fallback: boolean) => section === 'shinobi.debug' && key === 'inlineValues' ? mockSettings.enabled ?? fallback : fallback,
            }),
            onDidChangeConfiguration: (listener: (event: { affectsConfiguration(section: string): boolean }) => void) => {
                mockSettings.configurationChanged = listener;
                return { dispose: () => undefined };
            },
        },
        languages: {
            registerInlineValuesProvider: () => {
                mockSettings.registered++;
                return { dispose: () => { mockSettings.disposed++; } };
            },
        },
    };
}, { virtual: true });

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from 'vscode';
import { CSharpInlineValuesProvider, registerInlineValues } from '../../../../../services/debug/inlineValues/inlineValuesProvider';

/** A focused frame (the real class's constructor is private) */
function frame(session: unknown, frameId: number): unknown {
    const Frame = vscode.DebugStackFrame as unknown as new (session: unknown, threadId: number, frameId: number) => unknown;
    return new Frame(session, 1, frameId);
}

const source = 'class C\n{\n    void M()\n    {\n        var count = 1;\n        Use(count);\n    }\n}\n';

function sessionWithCount(value: string) {
    return {
        customRequest: vi.fn(async (command: string) => command === 'scopes'
            ? { scopes: [{ variablesReference: 1 }] }
            : { variables: [{ name: 'count [int]', value }] }),
    };
}

async function valuesFor(frameId: number) {
    const document = { getText: () => source } as unknown as vscode.TextDocument;
    const context = { frameId, stoppedLocation: { start: { line: 5, character: 8 } } } as unknown as vscode.InlineValueContext;
    const viewPort = { start: { line: 0 }, end: { line: 8 } } as unknown as vscode.Range;
    return (await new CSharpInlineValuesProvider().provideInlineValues(document, viewPort, context)) as unknown as Array<{ text: string }>;
}

describe('CSharpInlineValuesProvider session', () => {
    it('asks the session of the focused frame', async () => {
        const session = sessionWithCount('41');
        mockDebugState.activeStackItem = frame(session, 7);
        mockDebugState.activeDebugSession = sessionWithCount('999');
        expect((await valuesFor(7)).map(value => value.text)).toContain('count = 41');
    });

    it('gives no values when the focused item is not that frame (frame IDs are per session: another session would answer for a different frame)', async () => {
        const other = sessionWithCount('999');
        mockDebugState.activeStackItem = frame(sessionWithCount('41'), 3);
        mockDebugState.activeDebugSession = other;
        expect(await valuesFor(7)).toEqual([]);
        expect(other.customRequest).not.toHaveBeenCalled();

        mockDebugState.activeStackItem = undefined;
        expect(await valuesFor(7)).toEqual([]);
        expect(other.customRequest).not.toHaveBeenCalled();
    });
});

describe('CSharpInlineValuesProvider values', () => {
    it('reads only the cheap scopes with variables, and names only the variables the debugger has', async () => {
        const session = {
            customRequest: vi.fn(async (command: string, args: { variablesReference?: number }) => command === 'scopes'
                ? { scopes: [{ variablesReference: 1 }, { variablesReference: 2, expensive: true }, { variablesReference: 0 }] }
                : { variables: args.variablesReference === 1 ? [{ name: 'other', value: '1' }] : [{ name: 'count', value: '5' }] }),
        };
        mockDebugState.activeStackItem = frame(session, 7);
        expect(await valuesFor(7)).toEqual([]);
        expect(session.customRequest.mock.calls.map(call => call[0])).toEqual(['scopes', 'variables']);
    });

    it('a debugger that fails the request gives no values instead of an error', async () => {
        mockDebugState.activeStackItem = frame({ customRequest: async () => { throw new Error('not stopped'); } }, 7);
        expect(await valuesFor(7)).toEqual([]);
    });
});

describe('registerInlineValues', () => {
    beforeEach(() => Object.assign(mockSettings, { enabled: undefined, configurationChanged: undefined, registered: 0, disposed: 0 }));

    const change = (section: string) => mockSettings.configurationChanged!({ affectsConfiguration: changed => changed === section });

    it('registers the provider while shinobi.debug.inlineValues is on (the default) and takes it back when it is turned off', () => {
        const context = { subscriptions: [] as Array<{ dispose(): void }> };
        registerInlineValues(context as unknown as vscode.ExtensionContext);
        expect(mockSettings.registered).toBe(1);

        // Another setting, or the same value again: nothing changes
        change('editor.fontSize');
        mockSettings.enabled = true;
        change('shinobi.debug.inlineValues');
        expect([mockSettings.registered, mockSettings.disposed]).toEqual([1, 0]);

        mockSettings.enabled = false;
        change('shinobi.debug.inlineValues');
        change('shinobi.debug.inlineValues');
        expect([mockSettings.registered, mockSettings.disposed]).toEqual([1, 1]);

        mockSettings.enabled = true;
        change('shinobi.debug.inlineValues');
        expect(mockSettings.registered).toBe(2);

        context.subscriptions.forEach(subscription => subscription.dispose());
        expect(mockSettings.disposed).toBe(2);
    });

    it('off from the start registers nothing until it is turned on', () => {
        mockSettings.enabled = false;
        const context = { subscriptions: [] as Array<{ dispose(): void }> };
        registerInlineValues(context as unknown as vscode.ExtensionContext);
        expect(mockSettings.registered).toBe(0);
        context.subscriptions.forEach(subscription => subscription.dispose());
        expect(mockSettings.disposed).toBe(0);
    });
});
