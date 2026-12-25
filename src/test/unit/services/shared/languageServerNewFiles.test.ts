// On Windows the C# language server (C# extension 11.10.7, Roslyn 5.14) left C# files created on disk after its project loaded out of
// the project (chain steps 9.42, 11.25, S-refactorings.36/.39, S-chinese.13 on Windows CI, 2026-12-25): Roslyn keeps the project folder
// as C:\..., VS Code's file events say c:\..., and the glob match is case-sensitive. A change of the project file has it load the
// project again: these tests cover which files count, which project owns them, and the one request per batch.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";

import * as path from 'path';

import * as fs from 'fs';
import * as os from 'os';
/** The module object itself (an `import * as` namespace cannot be spied on); the code under test reads through to it */
const nodeFs: typeof fs = require('fs');

const sendServerRequest = vi.fn(async () => null);
/** Every other way of reaching the C# extension or VS Code: none may be used (only the server hears of the project change) */
const otherCSharpApi = vi.fn();
const csharp = { isActive: true, exports: { experimental: { sendServerRequest }, other: otherCSharpApi } };
const watchers: { pattern: string; ignoreChange?: boolean; create?: (uri: unknown) => void; delete?: (uri: unknown) => void; change?: (uri: unknown) => void }[] = [];
const vscodeWrites = { applyEdit: vi.fn(), openTextDocument: vi.fn(), fsWriteFile: vi.fn(), fsStat: vi.fn(), executeCommand: vi.fn(), saveAll: vi.fn() };

vi.mock('vscode', () => ({
    // Microsoft's VS Code: the C# extension in use is looked up from the editor's kind (both C# extensions turned on)
    env: { uriScheme: 'vscode' },
    Uri: { file: (p: string) => ({ scheme: 'file', fsPath: p, toString: () => `file://${p.replace(/\\/g, '/')}` }) },
    CancellationTokenSource: class { token = {}; },
    workspace: {
        createFileSystemWatcher: (pattern: string, _ignoreCreate?: boolean, ignoreChange?: boolean) => {
            const watcher: (typeof watchers)[number] = { pattern, ignoreChange };
            watchers.push(watcher);
            return {
                onDidCreate: (fn: (uri: unknown) => void) => { watcher.create = fn; return { dispose() {} }; },
                onDidChange: (fn: (uri: unknown) => void) => { watcher.change = fn; return { dispose() {} }; },
                onDidDelete: (fn: (uri: unknown) => void) => { watcher.delete = fn; return { dispose() {} }; },
                dispose() {},
            };
        },
        getWorkspaceFolder: () => ({ uri: { fsPath: path.resolve('/ws') } }),
        applyEdit: (...args: unknown[]) => vscodeWrites.applyEdit(...args),
        openTextDocument: (...args: unknown[]) => vscodeWrites.openTextDocument(...args),
        saveAll: (...args: unknown[]) => vscodeWrites.saveAll(...args),
        fs: { writeFile: (...args: unknown[]) => vscodeWrites.fsWriteFile(...args), stat: (...args: unknown[]) => vscodeWrites.fsStat(...args) },
    },
    commands: { executeCommand: (...args: unknown[]) => vscodeWrites.executeCommand(...args) },
    extensions: { getExtension: (id: string) => id === 'ms-dotnettools.csharp' ? csharp : undefined },
}), { virtual: true });

import {
    isSourceCandidate, owningProjects, ProjectChangeBatch, reloadProjectsInLanguageServer, registerNewSourceFilesForLanguageServer,
} from '../../../../services/shared/languageServerNewFiles';

const ws = path.resolve('/ws');
const at = (...parts: string[]) => path.join(ws, ...parts);
/** A fake file system: folder -> file names */
const tree: Record<string, string[]> = {
    [ws]: ['Contoso.slnx'],
    [at('src')]: [],
    [at('src', 'Shop.Core')]: ['Shop.Core.csproj', 'Order.cs'],
    [at('src', 'Shop.Core', 'Pricing')]: ['Shape.cs'],
    [at('src', 'Two')]: ['A.csproj', 'B.csproj'],
};
const list = (dir: string) => tree[dir] ?? [];

describe('languageServerNewFiles: C# files created on disk join their project in the C# server on Windows', () => {
    beforeEach(() => {
        sendServerRequest.mockClear();
        watchers.length = 0;
    });

    it('C# and Razor files count, not the build\'s output in bin or obj, nor other files', () => {
        expect(isSourceCandidate(at('src', 'Shop.Core', 'Pricing', 'Shape.cs'))).toBe(true);
        expect(isSourceCandidate(at('src', 'Shop.Web', 'Pages', 'Index.cshtml'))).toBe(true);
        expect(isSourceCandidate(at('src', 'App', 'Main.RAZOR'))).toBe(true);
        expect(isSourceCandidate(at('src', 'Shop.Core', 'obj', 'Debug', 'net10.0', 'Shop.Core.GlobalUsings.g.cs'))).toBe(false);
        expect(isSourceCandidate(at('src', 'Shop.Core', 'Bin', 'Gen.cs'))).toBe(false);
        expect(isSourceCandidate(at('src', 'Shop.Core', 'Shop.Core.csproj'))).toBe(false);
        expect(isSourceCandidate(at('src', 'Shop.Core', 'notes.txt'))).toBe(false);
    });

    it('the nearest project above the file owns it; none above the workspace folder', () => {
        expect(owningProjects(at('src', 'Shop.Core', 'Pricing', 'Shape.cs'), ws, list)).toEqual([at('src', 'Shop.Core', 'Shop.Core.csproj')]);
        expect(owningProjects(at('src', 'Shop.Core', 'New.cs'), ws, list)).toEqual([at('src', 'Shop.Core', 'Shop.Core.csproj')]);
        expect(owningProjects(at('src', 'Two', 'X.cs'), ws, list)).toEqual([at('src', 'Two', 'A.csproj'), at('src', 'Two', 'B.csproj')]);
        expect(owningProjects(at('src', 'Loose.cs'), ws, list)).toEqual([]);
        const outside = vi.fn(() => ['Outside.csproj']);
        expect(owningProjects(path.resolve('/elsewhere/X.cs'), ws, outside)).toEqual([]);
        expect(outside).not.toHaveBeenCalled();
    });

    it('collects the projects of a moment and hands each over once', () => {
        vi.useFakeTimers();
        try {
            const flush = vi.fn();
            const batch = new ProjectChangeBatch(flush, 500);
            batch.add(['C:\\ws\\A.csproj']);
            batch.add(['c:\\ws\\a.csproj', 'C:\\ws\\B.csproj']);
            expect(flush).not.toHaveBeenCalled();
            vi.advanceTimersByTime(500);
            expect(flush).toHaveBeenCalledTimes(1);
            expect(flush.mock.calls[0][0]).toHaveLength(2);
            batch.add([]);
            vi.advanceTimersByTime(1000);
            expect(flush).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('tells the running server that the project files changed (workspace/didChangeWatchedFiles, Changed)', async () => {
        await reloadProjectsInLanguageServer([at('src', 'Shop.Core', 'Shop.Core.csproj')]);
        expect(sendServerRequest).toHaveBeenCalledTimes(1);
        const [type, params] = sendServerRequest.mock.calls[0] as unknown as [{ method: string }, { changes: { uri: string; type: number }[] }];
        expect(type.method).toBe('workspace/didChangeWatchedFiles');
        expect(params.changes).toEqual([{ uri: expect.stringMatching(/Shop\.Core\.csproj$/), type: 2 }]);
    });

    it('does not start a C# extension that does not run', async () => {
        csharp.isActive = false;
        try {
            await reloadProjectsInLanguageServer([at('src', 'Shop.Core', 'Shop.Core.csproj')]);
            expect(sendServerRequest).not.toHaveBeenCalled();
        } finally {
            csharp.isActive = true;
        }
    });

    it('watches only on Windows', () => {
        const context = { subscriptions: [] as unknown[] };
        registerNewSourceFilesForLanguageServer(context as never, 'linux');
        registerNewSourceFilesForLanguageServer(context as never, 'darwin');
        expect(watchers).toHaveLength(0);
        registerNewSourceFilesForLanguageServer(context as never, 'win32');
        expect(watchers).toHaveLength(1);
        expect(watchers[0].create).toBeDefined();
        expect(watchers[0].delete).toBeDefined();
    });
});

/**
 * Chain steps 7.45 and 5.57 failed on Windows in the run that brought this in (CI 51733374569); the suspicion was that the project change
 * also reached the extension's own watchers of project files (a project reload, launch.json's Startup written again, the Properties tab
 * read again). It cannot: a new C# file ends in the one request to the server and nothing else, no file written or touched (so no file
 * event for anybody's watcher), no edit, no command, no document opened.
 */
describe('languageServerNewFiles: only the C# server hears of the project change', () => {
    const fsMutations = ['writeFileSync', 'writeFile', 'appendFileSync', 'utimesSync', 'utimes', 'futimesSync', 'renameSync', 'copyFileSync', 'rmSync', 'unlinkSync', 'mkdirSync', 'openSync', 'createWriteStream'] as const;
    const promiseMutations = ['writeFile', 'appendFile', 'utimes', 'rename', 'copyFile', 'rm', 'unlink', 'mkdir', 'open'] as const;
    let root: string;
    let project: string;
    let spies: MockInstance[];
    /** The extension's own watcher of the project file (as core/Project.ts has it): told of any write of the file */
    let projectWatcher: { change: Mock };

    beforeEach(async () => {
        sendServerRequest.mockClear();
        otherCSharpApi.mockClear();
        Object.values(vscodeWrites).forEach(mock => mock.mockClear());
        watchers.length = 0;
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-new-files-'));
        fs.mkdirSync(path.join(root, 'src', 'Shop.Core', 'Pricing'), { recursive: true });
        project = path.join(root, 'src', 'Shop.Core', 'Shop.Core.csproj');
        fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />\n');
        projectWatcher = { change: vi.fn() };
        const reachesProjectWatcher = (file: unknown) => {
            if (typeof file === 'string' && path.resolve(file).toLowerCase() === project.toLowerCase()) {
                projectWatcher.change(file);
            }
        };
        spies = [
            ...fsMutations.map(name => vi.spyOn(nodeFs, name as never).mockImplementation(((file: unknown) => { reachesProjectWatcher(file); return undefined; }) as never)),
            ...promiseMutations.map(name => vi.spyOn(nodeFs.promises, name as never).mockImplementation(((file: unknown) => { reachesProjectWatcher(file); return Promise.resolve(); }) as never)),
        ];
        (await vi.importMock('vscode')).workspace.getWorkspaceFolder = () => ({ uri: { fsPath: root } });
    });

    afterEach(() => {
        spies.forEach(spy => spy.mockRestore());
        vi.useRealTimers();
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('a new C# file: one request to the server after the batch, no file written or touched, no edit, no command, no document', async () => {
        const before = fs.statSync(project).mtimeMs;
        vi.useFakeTimers();
        const context = { subscriptions: [] as { dispose(): void }[] };
        registerNewSourceFilesForLanguageServer(context as never, 'win32');
        // the only watcher: C# and Razor files, created or deleted (it does not listen to changes, of project files or others)
        expect(watchers.map(w => [w.pattern, w.ignoreChange])).toEqual([['**/*.{cs,cshtml,razor}', true]]);
        expect(watchers[0].change).toBeUndefined();

        watchers[0].create!({ scheme: 'file', fsPath: path.join(root, 'src', 'Shop.Core', 'Pricing', 'Shape.cs') });
        watchers[0].delete!({ scheme: 'file', fsPath: path.join(root, 'src', 'Shop.Core', 'Old.cs') });
        expect(sendServerRequest).not.toHaveBeenCalled();
        vi.advanceTimersByTime(500);
        await Promise.resolve();

        expect(sendServerRequest).toHaveBeenCalledTimes(1);
        const [type, params] = sendServerRequest.mock.calls[0] as unknown as [{ method: string }, { changes: { uri: string; type: number }[] }];
        expect(type.method).toBe('workspace/didChangeWatchedFiles');
        expect(params.changes).toEqual([{ uri: expect.stringMatching(/Shop\.Core\.csproj$/), type: 2 }]);

        expect(otherCSharpApi).not.toHaveBeenCalled();
        for (const spy of spies) {
            expect(spy).not.toHaveBeenCalled();
        }
        for (const [name, mock] of Object.entries(vscodeWrites)) {
            expect([name, mock.mock.calls.length]).toEqual([name, 0]);
        }
        expect(projectWatcher.change).not.toHaveBeenCalled();
        spies.forEach(spy => spy.mockRestore());
        expect(fs.statSync(project).mtimeMs).toBe(before);
        expect(fs.readFileSync(project, 'utf8')).toBe('<Project Sdk="Microsoft.NET.Sdk" />\n');
        context.subscriptions.forEach(item => item.dispose());
    });

    it('a file in obj (the build writes .cs files there) or outside a project: nothing at all', async () => {
        vi.useFakeTimers();
        const context = { subscriptions: [] as { dispose(): void }[] };
        registerNewSourceFilesForLanguageServer(context as never, 'win32');
        watchers[0].create!({ scheme: 'file', fsPath: path.join(root, 'src', 'Shop.Core', 'obj', 'Debug', 'Shop.Core.AssemblyInfo.cs') });
        watchers[0].create!({ scheme: 'file', fsPath: path.join(root, 'Loose.cs') });
        vi.advanceTimersByTime(1000);
        await Promise.resolve();
        expect(sendServerRequest).not.toHaveBeenCalled();
        context.subscriptions.forEach(item => item.dispose());
    });

    it('SHINOBI_TEST_LS_NEW_FILES=1 turns it on on other systems (a chain run on Linux)', () => {
        const context = { subscriptions: [] as { dispose(): void }[] };
        process.env.SHINOBI_TEST_LS_NEW_FILES = '1';
        try {
            registerNewSourceFilesForLanguageServer(context as never);
        } finally {
            delete process.env.SHINOBI_TEST_LS_NEW_FILES;
        }
        expect(watchers).toHaveLength(1);
        context.subscriptions.forEach(item => item.dispose());
    });
});
