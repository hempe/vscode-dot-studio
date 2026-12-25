// On Windows the C# language server (C# extension 11.10.7, Roslyn 5.14) left C# files created on disk after its project loaded out of
// the project (chain steps 9.42, 11.25, S-refactorings.36/.39, S-chinese.13 on Windows CI, 2026-12-25): Roslyn keeps the project folder
// as C:\..., VS Code's file events say c:\..., and the glob match is case-sensitive. A change of the project file has it load the
// project again: these tests cover which files count, which project owns them, and the one request per batch.
import * as path from 'path';

const sendServerRequest = jest.fn(async () => null);
const csharp = { isActive: true, exports: { experimental: { sendServerRequest } } };
const watchers: { pattern: string; create?: (uri: unknown) => void; delete?: (uri: unknown) => void }[] = [];

jest.mock('vscode', () => ({
    // Microsoft's VS Code: the C# extension in use is looked up from the editor's kind (both C# extensions turned on)
    env: { uriScheme: 'vscode' },
    Uri: { file: (p: string) => ({ scheme: 'file', fsPath: p, toString: () => `file://${p.replace(/\\/g, '/')}` }) },
    CancellationTokenSource: class { token = {}; },
    workspace: {
        createFileSystemWatcher: (pattern: string) => {
            const watcher: (typeof watchers)[number] = { pattern };
            watchers.push(watcher);
            return {
                onDidCreate: (fn: (uri: unknown) => void) => { watcher.create = fn; return { dispose() {} }; },
                onDidDelete: (fn: (uri: unknown) => void) => { watcher.delete = fn; return { dispose() {} }; },
                dispose() {},
            };
        },
        getWorkspaceFolder: () => ({ uri: { fsPath: path.resolve('/ws') } }),
    },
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
        const outside = jest.fn(() => ['Outside.csproj']);
        expect(owningProjects(path.resolve('/elsewhere/X.cs'), ws, outside)).toEqual([]);
        expect(outside).not.toHaveBeenCalled();
    });

    it('collects the projects of a moment and hands each over once', () => {
        jest.useFakeTimers();
        try {
            const flush = jest.fn();
            const batch = new ProjectChangeBatch(flush, 500);
            batch.add(['C:\\ws\\A.csproj']);
            batch.add(['c:\\ws\\a.csproj', 'C:\\ws\\B.csproj']);
            expect(flush).not.toHaveBeenCalled();
            jest.advanceTimersByTime(500);
            expect(flush).toHaveBeenCalledTimes(1);
            expect(flush.mock.calls[0][0]).toHaveLength(2);
            batch.add([]);
            jest.advanceTimersByTime(1000);
            expect(flush).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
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
