const env = {
    symbols: undefined as any[] | undefined,
    symbolsAfterRename: undefined as any[] | undefined,
    renameEdit: undefined as any,
    choice: undefined as string | undefined,
    prompts: [] as string[],
    warnings: [] as string[],
    commands: [] as string[],
    appliedEdits: [] as any[],
    saved: [] as string[],
    existing: new Set<string>(),
    activeEditor: undefined as any,
    listeners: [] as ((event: any) => void)[],
    renameFires: true,
    ownWhileApplying: false,
};

vi.mock('vscode', () => {
    class Position {
        constructor(public line: number, public character: number) { }
        isEqual(other: Position) { return other.line === this.line && other.character === this.character; }
    }
    class Range {
        constructor(public start: Position, public end: Position) { }
        contains(position: Position) { return position.line === this.start.line && position.character >= this.start.character && position.character <= this.end.character; }
    }
    class WorkspaceEdit {
        operations: string[] = [];
        private uris: { fsPath: string }[] = [];
        replace(uri: { fsPath: string }) { this.operations.push(`edit ${uri.fsPath}`); this.uris.push(uri); }
        renameFile(from: { fsPath: string }, to: { fsPath: string }) { this.operations.push(`rename ${from.fsPath} -> ${to.fsPath}`); }
        entries() { return this.uris.map(uri => [uri, []]); }
    }
    const uri = (fsPath: string) => ({ fsPath, toString: () => fsPath });
    const doc = (fsPath: string) => ({ uri: uri(fsPath), isDirty: true, save: async () => { env.saved.push(fsPath); return true; } });
    return {
        Position, Range, WorkspaceEdit,
        SymbolKind: { Namespace: 2, Class: 4, Enum: 9, Interface: 10, Struct: 22, Method: 5 },
        Uri: { file: uri },
        extensions: { getExtension: () => undefined },
        commands: {
            executeCommand: async (command: string) => {
                env.commands.push(command);
                if (command === 'vscode.executeDocumentSymbolProvider') return env.symbols;
                if (command === 'vscode.executeDocumentRenameProvider') return env.renameEdit;
                if (command === 'editor.action.rename') {
                    env.symbols = env.symbolsAfterRename ?? env.symbols;
                    // the rename edits the file: the change event comes with it
                    if (env.renameFires) env.listeners.forEach(listener => listener({ document: { uri: env.activeEditor.document.uri }, contentChanges: [{}] }));
                }
                return undefined;
            },
            registerCommand: () => ({ dispose() { } }),
        },
        window: {
            get activeTextEditor() { return env.activeEditor; },
            showInformationMessage: async (message: string, ...items: unknown[]) => {
                env.prompts.push(message);
                return items.find(i => i === env.choice);
            },
            showWarningMessage: async (message: string) => { env.warnings.push(message); },
        },
        workspace: {
            textDocuments: [],
            openTextDocument: async (u: { fsPath: string }) => doc(u.fsPath),
            applyEdit: async (edit: any) => { env.appliedEdits.push(edit); env.ownWhileApplying = require('../../../../services/code/typeRename').isOwnRename(require('path').join('/p', 'Order.cs')); return true; },
            fs: { stat: async (u: { fsPath: string }) => { if (!env.existing.has(u.fsPath)) throw new Error('missing'); return {}; } },
            onDidRenameFiles: () => ({ dispose() { } }),
            onDidChangeTextDocument: (listener: (event: any) => void) => { env.listeners.push(listener); return { dispose() { env.listeners = env.listeners.filter(l => l !== listener); } }; },
        },
    };
}, { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as path from 'path';
import * as vscode from 'vscode';
import { renameSymbol, typeFollowsRenamedFiles } from '../../../../services/code/renameSync';
import { isOwnRename, ownRename } from '../../../../services/code/typeRename';

const symbol = (name: string, kind: number, line: number) => ({
    name, kind, children: [],
    selectionRange: new vscode.Range(new vscode.Position(line, 13), new vscode.Position(line, 13 + name.length)),
});
const renamed = (from: string, to: string) => [{ oldUri: vscode.Uri.file(from), newUri: vscode.Uri.file(to) }];
const editorAt = (fsPath: string, line: number, character: number, languageId = 'csharp') =>
    ({ document: { uri: vscode.Uri.file(fsPath), languageId }, selection: { active: new vscode.Position(line, character) } });

/** Runs F2 to the end: the timers of the watch run out (the change event settles after a moment, a rename that never comes after two minutes) */
async function f2() {
    const done = renameSymbol();
    for (let i = 0; i < 40; i++) {
        await vi.advanceTimersByTimeAsync(5000);
    }
    await done;
}

afterEach(() => vi.useRealTimers());

beforeEach(() => {
    Object.assign(env, { symbols: undefined, symbolsAfterRename: undefined, renameEdit: undefined, choice: undefined, prompts: [], warnings: [], commands: [], appliedEdits: [], saved: [], existing: new Set(), activeEditor: undefined, listeners: [], renameFires: true });
    vi.useFakeTimers();
});

describe('a file renamed in VS Code\'s Explorer', () => {
    const edit = () => {
        const e = new vscode.WorkspaceEdit();
        e.replace(vscode.Uri.file('/p/Bar.cs'), undefined as any, 'Bar');
        e.replace(vscode.Uri.file('/p/Program.cs'), undefined as any, 'Bar');
        return e;
    };

    it('offers to rename the type named after the old file name, looked up in the file at its new path', async () => {
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        env.renameEdit = edit();
        env.choice = 'Yes';

        await typeFollowsRenamedFiles(renamed('/p/Foo.cs', '/p/Bar.cs'));

        expect(env.prompts).toEqual(["Would you also like to rename the type 'Foo' to 'Bar' and all references to it?"]);
        expect(env.appliedEdits).toHaveLength(1);
        expect(env.saved.sort()).toEqual(['/p/Bar.cs', '/p/Program.cs']);
    });

    it('changes nothing when declined, and nothing for a file without such a type', async () => {
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        env.choice = 'No';
        await typeFollowsRenamedFiles(renamed('/p/Foo.cs', '/p/Bar.cs'));
        expect(env.appliedEdits).toEqual([]);

        env.prompts = [];
        env.symbols = [symbol('Other', vscode.SymbolKind.Class, 2)];
        await typeFollowsRenamedFiles(renamed('/p/Foo.cs', '/p/Bar.cs'));
        expect(env.prompts).toEqual([]);
    });

    it.each([
        ['a file that is only moved', '/p/Foo.cs', '/q/Foo.cs'],
        ['not a code file', '/p/Foo.json', '/p/Bar.json'],
        ['a new name that is no identifier', '/p/Foo.cs', '/p/My Foo.cs'],
    ])('does not ask for %s', async (_, from, to) => {
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        await typeFollowsRenamedFiles(renamed(from, to));
        expect(env.commands).toEqual([]);
    });

    it('leaves a rename of our own alone (the Solution Explorer asked before it)', async () => {
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        await ownRename('/p/Bar.cs', async () => undefined);
        expect(isOwnRename('/p/Bar.cs')).toBe(true);
        await typeFollowsRenamedFiles(renamed('/p/Foo.cs', '/p/Bar.cs'));
        expect(env.prompts).toEqual([]);
    });
});

describe('F2 on the type of a file named after it', () => {
    it('runs the rename, then offers the file the new name (and does not ask about it again)', async () => {
        env.activeEditor = editorAt('/p/Foo.cs', 2, 15);
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        env.symbolsAfterRename = [symbol('Order', vscode.SymbolKind.Class, 2)];
        env.choice = 'Yes';

        await f2();

        expect(env.commands).toContain('editor.action.rename');
        expect(env.prompts).toEqual(["Would you also like to rename the file 'Foo.cs' to 'Order.cs'?"]);
        expect(env.appliedEdits[0].operations).toEqual([`rename /p/Foo.cs -> ${path.join('/p', 'Order.cs')}`]);
        expect(env.ownWhileApplying).toBe(true);
    });

    it('waits for the rename when the command returns before the rename box is closed', async () => {
        env.activeEditor = editorAt('/p/Foo.cs', 2, 15);
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        env.symbolsAfterRename = [symbol('Order', vscode.SymbolKind.Class, 2)];
        env.renameFires = false;
        env.choice = 'Yes';

        const done = renameSymbol();
        await vi.advanceTimersByTimeAsync(20000);
        expect(env.prompts).toEqual([]);
        // the box is closed with Enter: the file changes
        env.listeners.forEach(listener => listener({ document: { uri: env.activeEditor.document.uri }, contentChanges: [{}] }));
        await vi.advanceTimersByTimeAsync(3000);
        await done;

        expect(env.prompts).toEqual(["Would you also like to rename the file 'Foo.cs' to 'Order.cs'?"]);
        expect(env.appliedEdits[0].operations).toEqual([`rename /p/Foo.cs -> ${path.join('/p', 'Order.cs')}`]);
    });

    it('does nothing more when the rename was cancelled, or the file is not named after the type, or the cursor is elsewhere', async () => {
        env.activeEditor = editorAt('/p/Foo.cs', 2, 15);
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        await f2();
        expect(env.prompts).toEqual([]);

        env.activeEditor = editorAt('/p/Foo.cs', 5, 4);
        env.symbolsAfterRename = [symbol('Order', vscode.SymbolKind.Class, 2)];
        await f2();
        expect(env.prompts).toEqual([]);

        env.activeEditor = editorAt('/p/Other.cs', 2, 15);
        await f2();
        expect(env.prompts).toEqual([]);
        expect(env.commands.filter(c => c === 'editor.action.rename')).toHaveLength(3);
    });

    it('keeps the file name when a file with the new name exists already', async () => {
        env.activeEditor = editorAt('/p/Foo.cs', 2, 15);
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        env.symbolsAfterRename = [symbol('Order', vscode.SymbolKind.Class, 2)];
        env.existing.add(path.join('/p', 'Order.cs'));

        await f2();

        expect(env.prompts).toEqual([]);
        expect(env.warnings).toEqual(["'Order.cs' exists already, so the file keeps the name 'Foo.cs'."]);
    });

    it('is the plain rename in a file that is not C#', async () => {
        env.activeEditor = editorAt('/p/Foo.vb', 2, 15, 'vb');
        await f2();
        expect(env.commands).toEqual(['editor.action.rename']);
    });
});

describe('Rename Symbol from the context menu or the palette (VS Code\'s own command)', () => {
    const lineText = '       class Foo';
    const renameEvent = (changes: any[], extra: any = {}) => ({
        document: { uri: vscode.Uri.file('/p/Foo.cs'), languageId: 'csharp', lineAt: () => ({ text: lineText.replace('Foo', changes[0]?.text ?? 'Foo') }) },
        contentChanges: changes, reason: undefined, ...extra,
    });
    const range = (from: number, to: number) => new vscode.Range(new vscode.Position(2, from), new vscode.Position(2, to));
    const change = (text: string, from = 13, length = 3) => ({ range: range(from, from + length), rangeLength: length, text });
    const fire = (event: any) => env.listeners.forEach(listener => listener(event));
    const watch = () => (require('../../../../services/code/renameSync') as typeof import('../../../../services/code/renameSync')).watchSymbolRenames();
    const settle = () => vi.advanceTimersByTimeAsync(5000);
    /** What the same rename does elsewhere: a reference in another file changes with it */
    const referenceElsewhere = (text: string) => fire({
        document: { uri: vscode.Uri.file('/p/Program.cs'), languageId: 'csharp', lineAt: () => ({ text: `var x = new ${text}();` }) },
        contentChanges: [{ range: new vscode.Range(new vscode.Position(4, 12), new vscode.Position(4, 15)), rangeLength: 3, text }], reason: undefined,
    });
    /** A rename: the declaration and a reference in another file, in one go */
    const fireRename = (event: any) => { fire(event); referenceElsewhere(event.contentChanges[0]?.text ?? ''); };

    beforeEach(() => {
        env.existing.add('/p/Foo.cs');
        env.choice = 'Yes';
        env.symbols = [symbol('Invoice', vscode.SymbolKind.Class, 2)];
        watch();
    });

    it('offers to rename the file when the name of the type of that name is replaced, and renames it on Yes', async () => {
        fireRename(renameEvent([change('Invoice')]));
        await settle();
        expect(env.prompts).toEqual(["Would you also like to rename the file 'Foo.cs' to 'Invoice.cs'?"]);
        expect(env.appliedEdits[0].operations).toEqual([`rename /p/Foo.cs -> ${path.join('/p', 'Invoice.cs')}`]);
    });

    it('recognises the smallest edit VS Code applies for a rename (Foo to Fab replaces "oo" with "ab")', async () => {
        env.symbols = [symbol('Fab', vscode.SymbolKind.Class, 2)];
        fireRename(renameEvent([{ range: range(14, 16), rangeLength: 2, text: 'ab' }], { document: { uri: vscode.Uri.file('/p/Foo.cs'), languageId: 'csharp', lineAt: () => ({ text: '       class Fab' }) } }));
        await settle();
        expect(env.prompts).toEqual(["Would you also like to rename the file 'Foo.cs' to 'Fab.cs'?"]);
    });

    it('offers it when the rename changes other places of the same file in the same edit (the constructor)', async () => {
        const constructor = { range: new vscode.Range(new vscode.Position(4, 15), new vscode.Position(4, 18)), rangeLength: 3, text: 'Invoice' };
        fire(renameEvent([change('Invoice'), constructor]));
        await settle();
        expect(env.prompts).toEqual(["Would you also like to rename the file 'Foo.cs' to 'Invoice.cs'?"]);
    });

    it('does not ask when only the declaration changed: a name pasted over it is no Rename Symbol, the references stay', async () => {
        fire(renameEvent([change('Invoice')]));
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('offers it for a type nothing refers to when VS Code\'s Rename Symbol ran (the rename relay saw it): only the declaration changes', async () => {
        const { renameRelay } = require('../../../../services/code/renameRelay') as typeof import('../../../../services/code/renameRelay');
        env.renameEdit = new vscode.WorkspaceEdit();
        await renameRelay().provideRenameEdits({ uri: vscode.Uri.file('/p/Foo.cs') } as any, new vscode.Position(2, 14), 'Invoice', {} as any);
        fire(renameEvent([change('Invoice')]));
        await settle();
        expect(env.prompts).toEqual(["Would you also like to rename the file 'Foo.cs' to 'Invoice.cs'?"]);
        // the rename is used up: the same name pasted over the declaration later asks nothing
        env.prompts = [];
        env.existing.add('/p/Foo.cs');
        fire(renameEvent([change('Invoice')]));
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('does not take an edit of another file a while later for part of it', async () => {
        fire(renameEvent([change('Invoice')]));
        await vi.advanceTimersByTimeAsync(300);
        referenceElsewhere('Invoice');
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('does not take a partial edit of another identifier for a rename (a longer name around it)', async () => {
        env.symbols = [symbol('Fab', vscode.SymbolKind.Class, 2)];
        fire(renameEvent([{ range: range(14, 16), rangeLength: 2, text: 'ab' }], { document: { uri: vscode.Uri.file('/p/Foo.cs'), languageId: 'csharp', lineAt: () => ({ text: '       class MyFab' }) } }));
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it.each([
        ['typing one character', [{ range: range(13, 13), rangeLength: 0, text: 'x' }]],
        ['deleting a character', [{ range: range(15, 16), rangeLength: 1, text: '' }]],
        ['a replacement that is not the length of the name', [change('Ord', 13, 2)]],
        ['text that is no identifier', [change('a b')]],
        ['the same name', [change('Foo')]],
    ])('does not ask when it is %s', async (_, changes) => {
        fireRename(renameEvent(changes as any[]));
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('does not ask for a name that is not in a type declaration (a call of the same length)', async () => {
        const event = renameEvent([change('Invoice')]);
        event.document.lineAt = () => ({ text: '        var x = Foo' });
        fireRename(event);
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('does not ask when the file is not named after the renamed type, or for undo, redo and other languages', async () => {
        fire(renameEvent([change('Invoice')], { document: { uri: vscode.Uri.file('/p/Other.cs'), languageId: 'csharp', lineAt: () => ({ text: lineText }) } }));
        fire(renameEvent([change('Invoice')], { reason: 1 }));
        const vb = renameEvent([change('Invoice')]);
        vb.document.languageId = 'vb';
        fire(vb);
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('does not ask when the server does not report a type of the new name there (an edit that was no rename)', async () => {
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        fireRename(renameEvent([change('Invoice')]));
        await settle();
        expect(env.prompts).toEqual([]);
    });

    it('does not ask when our own rename moves the file with the type', async () => {
        await ownRename(path.join('/p', 'Invoice.cs'), async () => {
            fireRename(renameEvent([change('Invoice')]));
            await settle();
        });
        expect(env.prompts).toEqual([]);
    });

    it('does not ask a second time when F2 offers the rename itself', async () => {
        const { registerRenameSync } = require('../../../../services/code/renameSync');
        env.listeners = [];
        registerRenameSync({ subscriptions: [] });
        env.activeEditor = editorAt('/p/Foo.cs', 2, 15);
        env.symbols = [symbol('Foo', vscode.SymbolKind.Class, 2)];
        env.symbolsAfterRename = [symbol('Order', vscode.SymbolKind.Class, 2)];
        const realFire = env.listeners.slice();
        env.listeners = realFire;
        // the rename edit raises the event the detector sees too
        const done = renameSymbol();
        fire(renameEvent([change('Order')]));
        for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(5000);
        await done;
        expect(env.prompts).toHaveLength(1);
    });
});
