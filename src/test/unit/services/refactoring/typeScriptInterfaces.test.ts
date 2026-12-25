// Generate TypeScript Interface (#180), the client: what it asks the server, the choice between the clipboard and a new editor, and
// what the user is told. The TypeScript itself is the server's (server-extension tests, typeScriptInterfaces.tsc.test.ts).
const mockUi = {
    picks: [] as { items: { label: string; target: string }[]; options: { title?: string; placeHolder?: string } }[],
    choose: undefined as string | undefined,
    clipboard: [] as string[],
    infos: [] as string[],
    errors: [] as string[],
    opened: [] as { language: string; content: string }[],
    shown: [] as unknown[],
    config: { tabSize: 4, insertSpaces: true } as Record<string, unknown>,
};

vi.mock('vscode', () => ({
    ProgressLocation: { Window: 10 },
    window: {
        withProgress: (_options: unknown, task: () => Promise<unknown>) => task(),
        showQuickPick: async (items: { label: string; target: string }[], options: { title?: string; placeHolder?: string }) => {
            mockUi.picks.push({ items, options });
            return items.find(item => item.target === mockUi.choose);
        },
        showInformationMessage: async (message: string) => { mockUi.infos.push(message); },
        showErrorMessage: async (message: string) => { mockUi.errors.push(message); },
        showTextDocument: async (document: unknown) => { mockUi.shown.push(document); },
    },
    workspace: {
        getConfiguration: (_section: string, scope: { languageId: string }) => ({
            get: (key: string, fallback: unknown) => scope?.languageId === 'typescript' && key in mockUi.config ? mockUi.config[key] : fallback,
        }),
        openTextDocument: async (options: { language: string; content: string }) => { mockUi.opened.push(options); return options; },
    },
    env: { clipboard: { writeText: async (text: string) => { mockUi.clipboard.push(text); } } },
}), { virtual: true });

vi.mock('../../../../services/refactoring/applyResult', () => ({
    showRefactoringFailure: (title: string, error: Error) => mockUi.errors.push(`${title}: ${error.message}`),
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { generateTypeScript, namingNote } from '../../../../services/refactoring/typeScriptInterfaces';
import { RefactoringRefusedError } from '../../../../services/refactoring/csharpServer';

const result = {
    typeScript: 'export interface User {\n    readonly id: string;\n}\n',
    typeNames: ['User', 'Order'],
    naming: 'camelCase',
    namingSource: 'aspNetCore' as const,
};

const uri = { toString: () => 'file:///repo/Api/User.cs' };

function server(answer: () => Promise<unknown>) {
    const calls: unknown[][] = [];
    return { calls, document: (...args: unknown[]) => { calls.push(args); return answer(); } };
}

beforeEach(() => {
    mockUi.picks = [];
    mockUi.choose = undefined;
    mockUi.clipboard = [];
    mockUi.infos = [];
    mockUi.errors = [];
    mockUi.opened = [];
    mockUi.shown = [];
    mockUi.config = { tabSize: 4, insertSpaces: true };
});

describe('Generate TypeScript Interface', () => {
    it('asks the server for the selection with the TypeScript editor\'s indentation', async () => {
        const fake = server(async () => result);
        mockUi.config = { tabSize: 2, insertSpaces: true };
        await generateTypeScript(fake as never, uri as never, { start: { line: 3, character: 4 }, end: { line: 9, character: 0 } } as never);
        expect(fake.calls).toEqual([[uri, 'Shinobi.Refactorings.TypeScriptInterfacesHandler', {
            start: { line: 3, character: 4 }, end: { line: 9, character: 0 }, indent: '  ',
        }]]);
    });

    it('asks for the whole file without a selection, with a tab when the editor indents with tabs', async () => {
        const fake = server(async () => result);
        mockUi.config = { insertSpaces: false };
        await generateTypeScript(fake as never, uri as never, undefined);
        expect(fake.calls[0][2]).toEqual({ start: null, end: null, indent: '\t' });
    });

    it('offers the clipboard and a new editor, says how names are written, and copies', async () => {
        mockUi.choose = 'copy';
        await generateTypeScript(server(async () => result) as never, uri as never, undefined);
        expect(mockUi.picks[0].items.map(item => item.label)).toEqual(['Copy to Clipboard', 'Open in New Editor']);
        expect(mockUi.picks[0].options).toEqual({ title: 'TypeScript for User, Order', placeHolder: 'Property names: camelCase, the default of ASP.NET Core.' });
        expect(mockUi.clipboard).toEqual([result.typeScript]);
        expect(mockUi.infos).toEqual(['The TypeScript for User, Order is on the clipboard.']);
        expect(mockUi.opened).toEqual([]);
    });

    it('opens the TypeScript in a new untitled TypeScript editor', async () => {
        mockUi.choose = 'editor';
        await generateTypeScript(server(async () => result) as never, uri as never, undefined);
        expect(mockUi.opened).toEqual([{ language: 'typescript', content: result.typeScript }]);
        expect(mockUi.shown).toHaveLength(1);
        expect(mockUi.clipboard).toEqual([]);
    });

    it('does nothing when the choice is cancelled', async () => {
        await generateTypeScript(server(async () => result) as never, uri as never, undefined);
        expect([mockUi.clipboard, mockUi.opened, mockUi.infos, mockUi.errors]).toEqual([[], [], [], []]);
    });

    it('shows the server\'s refusal as information (not on a type), and other failures as errors', async () => {
        await generateTypeScript(server(async () => { throw new RefactoringRefusedError('Put the cursor in a class'); }) as never, uri as never, undefined);
        expect(mockUi.infos).toEqual(['Put the cursor in a class']);
        await generateTypeScript(server(async () => { throw new Error('server gone'); }) as never, uri as never, undefined);
        expect(mockUi.errors).toEqual(['Generate TypeScript Interface: server gone']);
        await generateTypeScript(server(async () => undefined) as never, uri as never, undefined);
        expect(mockUi.errors[1]).toBe('Generate TypeScript Interface: The language server gave no answer.');
        expect(mockUi.picks).toEqual([]);
    });

    it('names where the naming comes from', () => {
        expect(namingNote({ naming: 'snake_case', namingSource: 'options', namingFile: 'Program.cs' })).toBe('Property names: snake_case, as Program.cs sets them.');
        expect(namingNote({ naming: 'asIs', namingSource: 'options', namingFile: 'Program.cs' })).toBe('Property names: as in C#, as Program.cs sets them.');
        expect(namingNote({ naming: 'camelCase', namingSource: 'web' })).toBe('Property names: camelCase, as JsonSerializerDefaults.Web writes them.');
        expect(namingNote({ naming: 'asIs', namingSource: 'default' })).toBe('Property names: as in C# (no ASP.NET Core project uses these types).');
    });
});
