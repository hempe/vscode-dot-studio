import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const showInformationMessage = jest.fn();
const showWarningMessage = jest.fn();
const executeCommand = jest.fn();
let hasCSharp = true;
let confirm: string | undefined = 'Sync';

jest.mock('vscode', () => ({
    window: {
        showInformationMessage: (...a: unknown[]) => showInformationMessage(...a),
        showWarningMessage: (...a: unknown[]) => showWarningMessage(...a),
        createOutputChannel: () => ({ clear: jest.fn(), appendLine: jest.fn(), show: jest.fn() }),
        withProgress: (_o: unknown, task: (p: unknown, t: unknown) => Promise<void>) => task({ report: jest.fn() }, { isCancellationRequested: false }),
    },
    workspace: { saveAll: jest.fn().mockResolvedValue(true), openTextDocument: jest.fn().mockResolvedValue({}), applyEdit: jest.fn(), textDocuments: [] },
    commands: { executeCommand: (...a: unknown[]) => executeCommand(...a) },
    Uri: { file: (f: string) => ({ fsPath: f, toString: () => f }) },
    Position: class { constructor(public line: number, public character: number) { } },
    Range: class { constructor(public start: unknown, public end: unknown) { } },
    ProgressLocation: { Notification: 15 },
}), { virtual: true });
jest.mock('../../../../../services/shared/csharpExtensionCheck', () => ({
    hasCSharpExtension: () => hasCSharp,
    recommendedCSharpExtension: () => 'muhammad-sammy.csharp',
}));
jest.mock('../../../../../services/code/namespaceService', () => ({
    NamespaceService: {
        parseNamespaceFromContent: jest.requireActual('../../../../../services/code/namespaceService').NamespaceService?.parseNamespaceFromContent,
        calculateExpectedNamespace: jest.fn().mockResolvedValue('Demo'),
    },
}));

import { runSyncNamespaces, syncFileNamespace } from '../../../../../services/code/namespaceSync/runSyncNamespaces';

let dir: string;
beforeEach(() => {
    jest.clearAllMocks();
    hasCSharp = true;
    confirm = 'Sync';
    showInformationMessage.mockImplementation(async (text: string) => (/^Sync namespaces/.test(text) ? confirm : undefined));
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-ns-')));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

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

describe('syncFileNamespace', () => {
    const vscode = jest.requireMock('vscode');
    const changeNamespace = { title: "Change namespace to 'Demo'", edit: { entries: () => [] } };

    beforeEach(() => vscode.workspace.applyEdit.mockResolvedValue(true));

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
            return task({ report: jest.fn() }, token);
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
        vscode.window.withProgress = jest.fn();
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
