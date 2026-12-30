// A project file replaced on disk (git checkout, sed -i, an editor's safe write) reaches the watcher as a deletion followed by
// a creation or a change. The project stays alive and reads its file again; one whose file stays gone is shown unavailable
// (the tree checks the file), still watched, so it comes back when the file does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { setImmediate as realImmediate } from 'timers';

type Handler = (uri: { fsPath: string }) => unknown;
const watchers: { pattern: unknown; create: Handler[]; change: Handler[]; remove: Handler[]; disposed: boolean }[] = [];

vi.mock('vscode', () => {
    const watcher = (pattern: unknown) => {
        const entry = { pattern, create: [] as Handler[], change: [] as Handler[], remove: [] as Handler[], disposed: false };
        watchers.push(entry);
        const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(thisArg ? handler.bind(thisArg) : handler); return { dispose: () => undefined }; };
        return { onDidCreate: on(entry.create), onDidChange: on(entry.change), onDidDelete: on(entry.remove), dispose: () => { entry.disposed = true; } };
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
import { FILE_GONE_MS } from '../../../core/fileGone';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const NET8 = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>';
const NET10 = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';

describe('a replaced project file', () => {
    let dir: string;
    let projectPath: string;
    let project: Project;
    let changes: number;

    const projectWatcher = () => watchers.find(entry => (entry.pattern as { pattern?: string }).pattern === 'App.csproj')!;
    const fire = async (list: Handler[]) => { await Promise.all(list.map(handler => handler({ fsPath: projectPath }))); };
    const settle = async () => {
        for (let i = 0; i < 20; i++) {
            await new Promise(resolve => realImmediate(resolve));
        }
    };

    beforeEach(async () => {
        watchers.length = 0;
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-project-replaced-')));
        projectPath = path.join(dir, 'App.csproj');
        fs.writeFileSync(projectPath, NET8);
        project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        changes = 0;
        project.onDidChange(() => changes++);
        vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
    });

    afterEach(() => {
        vi.useRealTimers();
        project.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it('stays alive and reads the new file when it is deleted and created again', async () => {
        expect(project.frameworks).toEqual(['net8.0']);
        fs.rmSync(projectPath);
        await fire(projectWatcher().remove);
        fs.writeFileSync(projectPath, NET10);
        await fire(projectWatcher().create);
        await settle();
        vi.advanceTimersByTime(FILE_GONE_MS * 2);
        await settle();

        expect(project.isInitialized).toBe(true);
        expect(projectWatcher().disposed).toBe(false);
        expect(project.frameworks).toEqual(['net10.0']);
    });

    it('says when the target frameworks changed (the startup configuration follows, GitHub issue #57), not for other edits', async () => {
        let frameworkChanges = 0;
        project.onDidChangeFrameworks(() => frameworkChanges++);
        fs.writeFileSync(projectPath, NET8.replace('</PropertyGroup>', '<Nullable>enable</Nullable></PropertyGroup>'));
        await fire(projectWatcher().change);
        await settle();
        expect(frameworkChanges).toBe(0);

        fs.writeFileSync(projectPath, NET8.replace('<TargetFramework>net8.0</TargetFramework>', '<TargetFrameworks>net8.0;net10.0</TargetFrameworks>'));
        await fire(projectWatcher().change);
        await settle();
        expect(project.frameworks).toEqual(['net8.0', 'net10.0']);
        expect(frameworkChanges).toBe(1);
    });

    it('stays alive and reads the new file when the deletion is followed by a change', async () => {
        fs.rmSync(projectPath);
        await fire(projectWatcher().remove);
        fs.writeFileSync(projectPath, NET10);
        await fire(projectWatcher().change);
        await settle();

        expect(project.isInitialized).toBe(true);
        expect(project.frameworks).toEqual(['net10.0']);
    });

    it('tells the tree after the grace time when the file stays gone, and keeps watching for it', async () => {
        fs.rmSync(projectPath);
        await fire(projectWatcher().remove);
        vi.advanceTimersByTime(FILE_GONE_MS - 1);
        await settle();
        expect(changes).toBe(0);

        vi.advanceTimersByTime(1);
        await settle();
        expect(changes).toBe(1);
        expect(projectWatcher().disposed).toBe(false);

        // A checkout of a branch that has it again
        fs.writeFileSync(projectPath, NET10);
        await fire(projectWatcher().create);
        await settle();
        expect(project.frameworks).toEqual(['net10.0']);
    });
});
