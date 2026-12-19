const mockDebugState: { activeStackItem: unknown; activeDebugSession: unknown } = { activeStackItem: undefined, activeDebugSession: undefined };

jest.mock('vscode', () => {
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
    };
}, { virtual: true });

import * as vscode from 'vscode';
import { CSharpInlineValuesProvider } from '../../../../../services/debug/inlineValues/inlineValuesProvider';

/** A focused frame (the real class's constructor is private) */
function frame(session: unknown, frameId: number): unknown {
    const Frame = vscode.DebugStackFrame as unknown as new (session: unknown, threadId: number, frameId: number) => unknown;
    return new Frame(session, 1, frameId);
}

const source = 'class C\n{\n    void M()\n    {\n        var count = 1;\n        Use(count);\n    }\n}\n';

function sessionWithCount(value: string) {
    return {
        customRequest: jest.fn(async (command: string) => command === 'scopes'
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
