// A file that comes into an empty folder (a checkout putting it back, a copy from outside) makes the folder expandable: before, the
// folder kept "no children" from when it was read empty, and the tree showed it without an arrow (CI run 51822019723, S-namespaces.4:
// a reset put Single/S.cs back while the item list still had it, so no evaluation re-read the folders).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { setImmediate as realImmediate } from 'timers';

type Handler = (uri: { fsPath: string }) => unknown;
const watchers: { pattern: { base?: string; pattern?: string }; create: Handler[] }[] = [];

vi.mock('vscode', () => {
    const watcher = (pattern: { base?: string; pattern?: string }) => {
        const entry = { pattern, create: [] as Handler[] };
        watchers.push(entry);
        const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(thisArg ? handler.bind(thisArg) : handler); return { dispose: () => undefined }; };
        return { onDidCreate: on(entry.create), onDidChange: on([]), onDidDelete: on([]), dispose: () => undefined };
    };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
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

describe('a file that comes into an empty folder', () => {
    let dir: string;
    let single: string;
    let project: Project;

    const settle = async () => {
        for (let i = 0; i < 20; i++) {
            await new Promise(resolve => realImmediate(resolve));
        }
    };
    const singleRow = async () => (await project.getRootChildren()).find(child => child.name === 'Single');

    beforeEach(async () => {
        watchers.length = 0;
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-into-empty-')));
        fs.writeFileSync(path.join(dir, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>');
        single = path.join(dir, 'Single');
        fs.mkdirSync(single);
        project = new Project(path.join(dir, 'App.csproj'), { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
    });

    afterEach(() => {
        project.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it('makes the open folder expandable, with the file in it', async () => {
        expect((await singleRow())?.hasChildren).toBe(false);
        await project.expandFolder(single);
        project.createFolderWatcher(single);
        let changes = 0;
        project.onDidChange(() => changes++);

        fs.writeFileSync(path.join(single, 'S.cs'), 'namespace App.Single;\n');
        const singleWatcher = watchers.find(entry => entry.pattern.base === single)!;
        await Promise.all(singleWatcher.create.map(handler => handler({ fsPath: path.join(single, 'S.cs') })));
        await settle();

        expect(changes).toBeGreaterThan(0);
        expect((await singleRow())?.hasChildren).toBe(true);
        expect((await project.getFolderChildren(single)).map(child => child.name)).toEqual(['S.cs']);
    });
});
