import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Which editors F5 and Ctrl+F5 start as a file-based app (#170): the context key `shinobi.fileBasedApp`

const env = {
    workspacePath: '',
    activeEditor: undefined as any,
    contexts: [] as [string, unknown][],
    editorListeners: [] as (() => void)[],
    changeListeners: [] as ((event: any) => void)[],
};

vi.mock('vscode', () => ({
    workspace: {
        getWorkspaceFolder: (uri: { fsPath: string }) => {
            const relative = path.relative(env.workspacePath, uri.fsPath);
            return env.workspacePath && !relative.startsWith('..') && !path.isAbsolute(relative) ? { uri: { fsPath: env.workspacePath } } : undefined;
        },
        onDidChangeTextDocument: (listener: (event: any) => void) => { env.changeListeners.push(listener); return { dispose: () => undefined }; },
    },
    window: {
        get activeTextEditor() { return env.activeEditor; },
        onDidChangeActiveTextEditor: (listener: () => void) => { env.editorListeners.push(listener); return { dispose: () => undefined }; },
    },
    commands: {
        executeCommand: async (command: string, key: string, value: unknown) => {
            if (command === 'setContext') {
                env.contexts.push([key, value]);
            }
        },
    },
}));

import { FILE_BASED_APP_CONTEXT, isFileBasedApp, registerFileBasedAppContext } from '../../../../../services/debug/fileBasedApp/fileBasedAppContext';

function document(file: string, text: string, languageId = 'csharp', scheme = 'file') {
    return { uri: { fsPath: file, scheme }, languageId, getText: () => text };
}

const PROGRAM = 'Console.WriteLine("hi");\n';

describe('isFileBasedApp', () => {
    let work: string;

    beforeEach(() => {
        work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-app-ctx-')));
        env.workspacePath = work;
        fs.mkdirSync(path.join(work, 'Shop', 'Orders'), { recursive: true });
        fs.writeFileSync(path.join(work, 'Shop', 'Shop.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />');
        fs.mkdirSync(path.join(work, 'scripts'));
    });

    afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

    it('is a program in a folder of no project', async () => {
        expect(await isFileBasedApp(document(path.join(work, 'scripts', 'tool.cs'), PROGRAM) as any, [])).toBe(true);
        expect(await isFileBasedApp(document(path.join(work, 'app.cs'), '#:package Humanizer@2.14.1\n') as any, [])).toBe(true);
    });

    it('is not a file of a project: its folder or one above it has the project file', async () => {
        expect(await isFileBasedApp(document(path.join(work, 'Shop', 'Program.cs'), PROGRAM) as any, [])).toBe(false);
        expect(await isFileBasedApp(document(path.join(work, 'Shop', 'Orders', 'Run.cs'), PROGRAM) as any, [])).toBe(false);
    });

    it('is not a file in the folder of a loaded project outside the workspace folder', async () => {
        const project = path.join(work, 'scripts', 'Tools.csproj.elsewhere');
        expect(await isFileBasedApp(document(path.join(work, 'scripts', 'tool.cs'), PROGRAM) as any, [project])).toBe(false);
    });

    it('is not a file of types, another language, or a file not on disk', async () => {
        const file = path.join(work, 'scripts', 'tool.cs');
        expect(await isFileBasedApp(document(file, 'namespace Tools;\nclass A { }\n') as any, [])).toBe(false);
        expect(await isFileBasedApp(document(file, PROGRAM, 'plaintext') as any, [])).toBe(false);
        expect(await isFileBasedApp(document(file, PROGRAM, 'csharp', 'untitled') as any, [])).toBe(false);
        expect(await isFileBasedApp(document(path.join(work, 'scripts', 'tool.csx'), PROGRAM) as any, [])).toBe(false);
    });
});

describe('registerFileBasedAppContext', () => {
    let work: string;

    beforeEach(() => {
        vi.useFakeTimers();
        work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-app-ctx-')));
        Object.assign(env, { workspacePath: work, activeEditor: undefined, contexts: [], editorListeners: [], changeListeners: [] });
    });

    afterEach(() => {
        vi.useRealTimers();
        fs.rmSync(work, { recursive: true, force: true });
    });

    /** Lets the asynchronous checks (folder listings) finish */
    const settle = async () => {
        for (let i = 0; i < 20; i++) {
            await vi.advanceTimersByTimeAsync(20);
        }
    };

    it('follows the active editor, its text, and the loaded solution', async () => {
        let solutionListener: () => void = () => undefined;
        let projects: string[] = [];
        const subscriptions: unknown[] = [];
        registerFileBasedAppContext({ subscriptions }, () => projects, listener => { solutionListener = listener; return { dispose: () => undefined }; });
        await settle();
        expect(env.contexts).toEqual([[FILE_BASED_APP_CONTEXT, false]]);

        const file = path.join(work, 'tool.cs');
        const text = { value: 'namespace Tools;\n' };
        const doc = { uri: { fsPath: file, scheme: 'file' }, languageId: 'csharp', getText: () => text.value };
        env.activeEditor = { document: doc };
        env.editorListeners.forEach(listener => listener());
        await settle();
        expect(env.contexts[env.contexts.length - 1]).toEqual([FILE_BASED_APP_CONTEXT, false]);

        // A statement typed in: the key follows after a short pause
        text.value = 'Console.WriteLine(1);\n';
        env.changeListeners.forEach(listener => listener({ document: doc }));
        // The check reads folders on disk (real I/O, slower on a busy CI runner than a few fake-timer ticks): wait for the key
        await vi.waitFor(() => expect(env.contexts[env.contexts.length - 1]).toEqual([FILE_BASED_APP_CONTEXT, true]), { timeout: 5000, interval: 50 });

        // A solution loads whose project owns the file's folder
        projects = [path.join(work, 'Tools.csproj')];
        solutionListener();
        await vi.waitFor(() => expect(env.contexts[env.contexts.length - 1]).toEqual([FILE_BASED_APP_CONTEXT, false]), { timeout: 5000, interval: 50 });
        // Set only when it changes
        expect(env.contexts).toEqual([[FILE_BASED_APP_CONTEXT, false], [FILE_BASED_APP_CONTEXT, true], [FILE_BASED_APP_CONTEXT, false]]);
        expect(subscriptions.length).toBeGreaterThan(0);
    });
});
