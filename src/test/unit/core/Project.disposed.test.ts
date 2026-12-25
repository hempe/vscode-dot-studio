// A disposed project does nothing more (architecture finding 5, 1.9 plan B6): its initialization, an evaluation or a watcher event that
// ends after `dispose` (the solution removed it, or closed) runs no MSBuild evaluation, reads no folder and starts no timer
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Handler = (uri: { fsPath: string }) => unknown;
const watchers: { pattern: unknown; create: Handler[]; change: Handler[]; remove: Handler[]; disposed: boolean }[] = [];
let firedAfterDispose = 0;

vi.mock('vscode', () => {
    const watcher = (pattern: unknown) => {
        const entry = { pattern, create: [] as Handler[], change: [] as Handler[], remove: [] as Handler[], disposed: false };
        watchers.push(entry);
        const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(thisArg ? handler.bind(thisArg) : handler); return { dispose: () => undefined }; };
        return { onDidCreate: on(entry.create), onDidChange: on(entry.change), onDidDelete: on(entry.remove), dispose: () => { entry.disposed = true; } };
    };
    class EventEmitter<T> {
        private disposed = false;
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value?: T) {
            if (this.disposed) {
                firedAfterDispose++;
            }
            this.listeners.forEach(listener => listener(value as T));
        }
        dispose() { this.disposed = true; this.listeners = []; }
    }
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: { executeCommand: vi.fn() },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import { Project } from '../../../core/Project';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const CSPROJ = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';

describe('a disposed project', () => {
    let dir: string;
    let projectPath: string;
    let evaluate: MockInstance;

    /** A new project and its initialization's promise */
    const create = () => {
        const initialize = vi.spyOn(Project.prototype as unknown as { initialize(): Promise<void> }, 'initialize');
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        const initialized = initialize.mock.results[0].value as Promise<void>;
        initialize.mockRestore();
        return { project, initialized };
    };

    beforeEach(() => {
        watchers.length = 0;
        firedAfterDispose = 0;
        evaluate = vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-project-disposed-')));
        projectPath = path.join(dir, 'App.csproj');
        fs.writeFileSync(projectPath, CSPROJ);
    });

    afterEach(() => {
        vi.useRealTimers();
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it('disposed while it initializes: it is not initialized and asks MSBuild nothing', async () => {
        const { project, initialized } = create();
        project.dispose();
        await initialized;

        expect(project.isInitialized).toBe(false);
        expect(evaluate).not.toHaveBeenCalled();
        expect(firedAfterDispose).toBe(0);
    });

    it('an evaluation that ends after dispose reads no folder and tells no one', async () => {
        let finish!: () => void;
        evaluate.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
        // A new item list: the open folders would be read again
        let version = 0;
        vi.spyOn(ProjectItemsService.instance, 'version').mockImplementation(() => version);
        const evaluateItems = vi.spyOn(Project.prototype, 'evaluateItems');
        const { project, initialized } = create();
        await initialized;
        await project.expandFolder(dir);
        expect(evaluate).toHaveBeenCalledTimes(1);

        const loadFolderChildren = vi.spyOn(project, 'loadFolderChildren');
        project.dispose();
        version = 1;
        finish();
        await evaluateItems.mock.results[0].value;

        expect(loadFolderChildren).not.toHaveBeenCalled();
        expect(firedAfterDispose).toBe(0);
    });

    it('a watcher event delivered after dispose starts no evaluation', async () => {
        const { project, initialized } = create();
        await initialized;
        const projectWatcher = watchers.find(entry => (entry.pattern as { pattern?: string }).pattern === 'App.csproj')!;
        await project.expandFolder(dir);
        project.createFolderWatcher(dir);
        const folderWatcher = watchers.find(entry => (entry.pattern as { pattern?: string }).pattern === '*')!;
        await Promise.resolve(evaluate.mock.results[0]?.value);
        evaluate.mockClear();
        vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
        project.dispose();

        fs.writeFileSync(projectPath, CSPROJ.replace('net10.0', 'net8.0'));
        await Promise.all(projectWatcher.change.map(handler => handler({ fsPath: projectPath })));
        fs.writeFileSync(path.join(dir, 'New.cs'), '');
        await Promise.all(folderWatcher.create.map(handler => handler({ fsPath: path.join(dir, 'New.cs') })));
        await vi.runAllTimersAsync();

        expect(evaluate).not.toHaveBeenCalled();
        expect(firedAfterDispose).toBe(0);
        expect(project.frameworks).toEqual(['net10.0']);
    });

    it('creates no folder watcher after dispose', async () => {
        const { project, initialized } = create();
        await initialized;
        project.dispose();
        const before = watchers.length;
        project.createFolderWatcher(dir);
        expect(watchers).toHaveLength(before);
    });

    it('ready settles when the initialization ends, also for a project disposed meanwhile', async () => {
        const { project } = create();
        await project.ready;
        expect(project.isInitialized).toBe(true);

        const { project: disposed } = create();
        disposed.dispose();
        await expect(disposed.ready).resolves.toBeUndefined();
        expect(disposed.isInitialized).toBe(false);
    });

    it('ready settles (does not reject) when the initialization failed', async () => {
        vi.spyOn(Project.prototype as unknown as { initializeFileTree(): Promise<void> }, 'initializeFileTree').mockRejectedValue(new Error('unreadable'));
        const { project } = create();
        await expect(project.ready).resolves.toBeUndefined();
        expect(project.isInitialized).toBe(false);
    });
});
