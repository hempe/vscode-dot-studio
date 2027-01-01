import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const showInformationMessage = vi.fn();
const showWarningMessage = vi.fn();
const executeCommand = vi.fn();
let hasCSharp = true;
let confirm: string | undefined = 'Sync';

// the document of each file: with unsaved changes, so the sync leaves its text alone (the tests of a stale document give their own)
const { UNSAVED } = vi.hoisted(() => ({ UNSAVED: { isDirty: true } }));
vi.mock('vscode', () => ({
    window: {
        showInformationMessage: (...a: unknown[]) => showInformationMessage(...a),
        showWarningMessage: (...a: unknown[]) => showWarningMessage(...a),
        createOutputChannel: () => ({ clear: vi.fn(), appendLine: vi.fn(), show: vi.fn() }),
        withProgress: (_o: unknown, task: (p: unknown, t: unknown) => Promise<void>) => task({ report: vi.fn() }, { isCancellationRequested: false }),
    },
    workspace: { saveAll: vi.fn().mockResolvedValue(true), openTextDocument: vi.fn().mockResolvedValue(UNSAVED), applyEdit: vi.fn(), textDocuments: [] },
    commands: { executeCommand: (...a: unknown[]) => executeCommand(...a) },
    Uri: { file: (f: string) => ({ fsPath: f, toString: () => f }) },
    Position: class { constructor(public line: number, public character: number) { } },
    Range: class { constructor(public start: unknown, public end: unknown) { } },
    WorkspaceEdit: class { replaced: unknown[] = []; replace(...a: unknown[]) { this.replaced.push(a); } },
    ProgressLocation: { Notification: 15 },
}));
vi.mock('../../../../../services/shared/csharpExtensionCheck', () => ({
    hasCSharpExtension: () => hasCSharp,
    recommendedCSharpExtension: () => 'muhammad-sammy.csharp',
}));
vi.mock('../../../../../services/code/namespaceService', async () => ({
    NamespaceService: {
        parseNamespaceFromContent: (await vi.importActual<typeof import('../../../../../services/code/namespaceService')>('../../../../../services/code/namespaceService')).NamespaceService?.parseNamespaceFromContent,
        calculateExpectedNamespace: vi.fn().mockResolvedValue('Demo'),
    }
}));

import { runSyncNamespaces, syncFileNamespace } from '../../../../../services/code/namespaceSync/runSyncNamespaces';
import { setLogSink } from '../../../../../core/logger';

let dir: string;
beforeEach(() => {
    vi.clearAllMocks();
    hasCSharp = true;
    confirm = 'Sync';
    showInformationMessage.mockImplementation(async (text: string) => (/^Sync namespaces/.test(text) ? confirm : undefined));
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-ns-')));
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('runSyncNamespaces', () => {
    it('stops with the recommendation without a C# extension', async () => {
        hasCSharp = false;
        await runSyncNamespaces({ kind: 'folder', path: dir });
        expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('muhammad-sammy.csharp'));
        expect(executeCommand).not.toHaveBeenCalled();
    });

    it('says so when there are no C# files', async () => {
        fs.mkdirSync(path.join(dir, 'obj'));
        fs.writeFileSync(path.join(dir, 'obj', 'a.cs'), 'namespace X;');
        await runSyncNamespaces({ kind: 'folder', path: dir });
        expect(showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('No C# files'));
    });

    it('asks first and does nothing when declined', async () => {
        fs.writeFileSync(path.join(dir, 'a.cs'), 'namespace X;');
        confirm = undefined;
        await runSyncNamespaces({ kind: 'folder', path: dir });
        expect(showInformationMessage.mock.calls[0][0]).toContain('Sync namespaces of 1 file in');
        expect(executeCommand).not.toHaveBeenCalled();
    });

    it('logs each progress message, so the last one (shown for a moment before the summary) can be checked afterwards', async () => {
        for (const name of ['a.cs', 'b.cs', 'c.cs']) {
            fs.writeFileSync(path.join(dir, name), 'namespace Demo;\nclass A {}\n');
        }
        const lines: string[] = [];
        const keep = (message: string) => { lines.push(message); };
        setLogSink({ trace: keep, debug: keep, info: keep, warn: keep, error: keep });
        try {
            await runSyncNamespaces({ kind: 'folder', path: dir });
        } finally {
            setLogSink(undefined);
        }
        const progress = lines.filter(line => /Sync Namespaces progress/.test(line));
        expect(progress).toHaveLength(3);
        expect(progress[0]).toMatch(/1 of 3: a\.cs$/);
        expect(progress[2]).toMatch(/3 of 3: c\.cs$/);
    });

    it('asks the server at a column inside the name and reports that it offered no fix', async () => {
        fs.writeFileSync(path.join(dir, 'a.cs'), 'namespace Wrong.Place;\nclass A {}\n');
        executeCommand.mockResolvedValue([]);
        await runSyncNamespaces({ kind: 'folder', path: dir });
        const [command, , range, , resolveCount] = executeCommand.mock.calls[0];
        expect(command).toBe('vscode.executeCodeActionProvider');
        expect(range.start).toEqual({ line: 0, character: 11 });
        expect(resolveCount).toBeGreaterThan(5);
        expect(showWarningMessage.mock.calls[0][0]).toContain('offered no fix for one file');
    });
});

describe('a document VS Code kept from before the file was deleted and written again', () => {
    // git: a checkout away deletes the file, VS Code keeps its document (not in an editor); one back writes it again,
    // and VS Code took the file in without reading it: the server answered for the old text ("offered no fix", CI run 51822019723)
    const vscode = () => import('vscode') as unknown as Promise<{ workspace: { openTextDocument: ReturnType<typeof vi.fn>; applyEdit: ReturnType<typeof vi.fn> } }>;
    const documentWith = (text: string, isDirty = false) => ({
        getText: () => text, isDirty, lineCount: text.split('\n').length, save: vi.fn().mockResolvedValue(true),
        lineAt: (line: number) => ({ range: { end: { line, character: text.split('\n')[line].length } } }),
    });

    it('gets the text of the file before the server is asked, and is saved with it', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong;\nclass A {}\n');
        const stale = documentWith('namespace Demo;\nclass A {}\n');
        const { workspace } = await vscode();
        workspace.openTextDocument.mockResolvedValue(stale);
        workspace.applyEdit.mockResolvedValue(true);
        executeCommand.mockResolvedValue([]);
        await runSyncNamespaces({ kind: 'folder', path: dir });
        expect(workspace.applyEdit).toHaveBeenCalledTimes(1);
        const edit = workspace.applyEdit.mock.calls[0][0] as { replaced: unknown[][] };
        expect(edit.replaced[0][2]).toBe('namespace Wrong;\nclass A {}\n');
        expect(stale.save).toHaveBeenCalled();
        expect(workspace.applyEdit.mock.invocationCallOrder[0]).toBeLessThan(executeCommand.mock.invocationCallOrder[0]);
    });

    it('leaves a document alone that has the file\'s text (CRLF on disk too) or unsaved changes', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong;\r\nclass A {}\r\n');
        const { workspace } = await vscode();
        workspace.openTextDocument.mockResolvedValue(documentWith('namespace Wrong;\nclass A {}\n'));
        executeCommand.mockResolvedValue([]);
        await runSyncNamespaces({ kind: 'folder', path: dir });
        workspace.openTextDocument.mockResolvedValue(documentWith('namespace Edited;\nclass A {}\n', true));
        await runSyncNamespaces({ kind: 'folder', path: dir });
        expect(workspace.applyEdit).not.toHaveBeenCalled();
        workspace.openTextDocument.mockResolvedValue(UNSAVED);
    });
});

describe('syncFileNamespace', async () => {
    const vscode = await vi.importMock<any>('vscode');
    const changeNamespace = { title: "Change namespace to 'Demo'", edit: { entries: () => [] } };

    beforeEach(() => { vscode.workspace.applyEdit.mockResolvedValue(true); });

    it('asks the server again until it offers its fix for a file it has not seen yet (a file just moved), up to the deadline', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong.Place;\nclass A {}\n');
        // no fix for the first two asks (the server still has the file at its old place), then the fix; after it is applied, none
        let asks = 0;
        executeCommand.mockImplementation(async () => (++asks === 3 ? [changeNamespace] : []));
        expect(await syncFileNamespace(file, Date.now() + 5000, 10)).toBe(true);
        expect(asks).toBe(4);
    });

    it('asks once without a deadline (or after it)', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong.Place;\nclass A {}\n');
        executeCommand.mockResolvedValue([]);
        expect(await syncFileNamespace(file)).toBe(false);
        expect(executeCommand).toHaveBeenCalledTimes(1);
    });

    it('gives up at the deadline', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong.Place;\nclass A {}\n');
        executeCommand.mockResolvedValue([]);
        const started = Date.now();
        expect(await syncFileNamespace(file, started + 200, 20)).toBe(false);
        expect(Date.now() - started).toBeLessThan(2000);
        expect(executeCommand.mock.calls.length).toBeGreaterThan(2);
    });

    it('waits under a cancellable progress notification, not silently, and Cancel ends the wait (review: 30 s of nothing)', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong.Place;\nclass A {}\n');
        executeCommand.mockResolvedValue([]);
        const token = { isCancellationRequested: false };
        const options: Array<{ cancellable?: boolean; title?: string }> = [];
        const original = vscode.window.withProgress;
        vscode.window.withProgress = (o: { cancellable?: boolean; title?: string }, task: (p: unknown, t: unknown) => Promise<unknown>) => {
            options.push(o);
            setTimeout(() => { token.isCancellationRequested = true; }, 50);
            return task({ report: vi.fn() }, token);
        };
        try {
            const started = Date.now();
            expect(await syncFileNamespace(file, started + 30000, 10)).toBe(false);
            expect(Date.now() - started).toBeLessThan(5000);
            expect(options).toEqual([expect.objectContaining({ cancellable: true, title: expect.stringContaining('a.cs') })]);
        } finally {
            vscode.window.withProgress = original;
        }
    });

    it('no progress notification when the server offers the fix at the first ask', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Wrong.Place;\nclass A {}\n');
        let asks = 0;
        executeCommand.mockImplementation(async () => (++asks === 1 ? [changeNamespace] : []));
        const original = vscode.window.withProgress;
        vscode.window.withProgress = vi.fn();
        try {
            expect(await syncFileNamespace(file, Date.now() + 5000, 10)).toBe(true);
            expect(vscode.window.withProgress).not.toHaveBeenCalled();
        } finally {
            vscode.window.withProgress = original;
        }
    });

    it('does not wait for a file whose namespace matches already', async () => {
        const file = path.join(dir, 'a.cs');
        fs.writeFileSync(file, 'namespace Demo;\nclass A {}\n');
        executeCommand.mockResolvedValue([]);
        expect(await syncFileNamespace(file, Date.now() + 5000, 10)).toBe(false);
        expect(executeCommand).toHaveBeenCalledTimes(1);
    });
});
