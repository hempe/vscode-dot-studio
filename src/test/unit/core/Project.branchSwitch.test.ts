// A git branch switch rewrites hundreds of files at once (vscode-solution-explorer's #297: high CPU afterwards).
// The watchers' handlers get one event per file: the work they start must not grow with the number of files —
// MSBuild runs once per burst and project file version, the project file is parsed once per change of it.
type Handler = (uri: { fsPath: string }) => unknown;
const watchers: { pattern: unknown; create: Handler[]; change: Handler[]; remove: Handler[] }[] = [];

vi.mock('vscode', () => {
    const watcher = (pattern: unknown) => {
        const entry = { pattern, create: [] as Handler[], change: [] as Handler[], remove: [] as Handler[] };
        watchers.push(entry);
        const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(thisArg ? handler.bind(thisArg) : handler); return { dispose: () => undefined }; };
        return { onDidCreate: on(entry.create), onDidChange: on(entry.change), onDidDelete: on(entry.remove), dispose: () => undefined };
    };
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        EventEmitter: class { event = vi.fn(); fire = vi.fn(); dispose = vi.fn(); },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: { executeCommand: vi.fn() },
    };
}, { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { waitFor } from '@testing-library/react';
import { Project } from '../../../core/Project';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';
import { ShowAllFiles } from '../../../services/solution/showAllFiles';

const FILES = 500;

describe('a branch switch that rewrites 500 files of a project', () => {
    let dir: string;
    let projectPath: string;
    let msbuildRuns: number;

    beforeEach(() => {
        watchers.length = 0;
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'branch-switch-')));
        projectPath = path.join(dir, 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.mkdirSync(path.join(dir, 'Models'));
        for (let i = 0; i < FILES; i++) {
            fs.writeFileSync(path.join(dir, 'Models', `Model${i}.cs`), '');
        }
        ProjectItemsService.instance.invalidate(projectPath);
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        msbuildRuns = 0;
        // MSBuild lists the files of Models/ (the old branch's names: the new ones are unknown until it runs again)
        vi.spyOn(ProjectItemsService.instance as unknown as { run(projectPath: string): Promise<string> }, 'run').mockImplementation(async () => {
            msbuildRuns++;
            await new Promise(resolve => setTimeout(resolve, 20)); // deliberate: an MSBuild run takes a moment
            const files = fs.readdirSync(path.join(dir, 'Models'));
            return JSON.stringify({ Items: { Compile: files.map(file => ({ Identity: `Models/${file}`, FullPath: path.join(dir, 'Models', file) })) } });
        });
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const settled = () => new Promise(resolve => setTimeout(resolve, 600)); // deliberate: lets the watchers of the initial expand go quiet before the measuring starts; no assertion follows

    it('evaluates the project at most twice and parses the project file once per change of it', async () => {
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        await project.evaluateItems();
        // The user had the project and Models/ open: their folders are watched
        await project.expandFolder(dir);
        await project.expandFolder(path.join(dir, 'Models'));
        project.createFolderWatcher(dir);
        project.createFolderWatcher(path.join(dir, 'Models'));
        await settled();
        const fire = (project as unknown as { _changeEmitter: { fire: jest.Mock } })._changeEmitter.fire;
        fire.mockClear();
        const parse = vi.spyOn(project as unknown as { parseProjectFile(): Promise<void> }, 'parseProjectFile');
        msbuildRuns = 0;

        // The checkout: every file of the old branch goes, every file of the new one comes, the project file changes once
        const models = watchers.find(watcher => (watcher.pattern as { base?: string }).base === path.join(dir, 'Models'))!;
        const projectFile = watchers.filter(watcher => (watcher.pattern as { base?: string; pattern?: string }).base === dir);
        const handled: unknown[] = [];
        for (let i = 0; i < FILES; i++) {
            const old = path.join(dir, 'Models', `Model${i}.cs`);
            fs.rmSync(old);
            handled.push(...models.remove.map(handler => handler({ fsPath: old })));
        }
        for (let i = 0; i < FILES; i++) {
            const created = path.join(dir, 'Models', `Entity${i}.cs`);
            fs.writeFileSync(created, '');
            handled.push(...models.create.map(handler => handler({ fsPath: created })));
        }
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><Nullable>enable</Nullable></PropertyGroup></Project>');
        // The project file's own watcher and the watcher of the project folder both see it
        for (const watcher of projectFile) {
            handled.push(...watcher.change.map(handler => handler({ fsPath: projectPath })));
        }
        await Promise.all(handled);
        // The burst is over: MSBuild's list has the last file created and no evaluation is waiting for its timer
        const last = path.join(dir, 'Models', `Entity${FILES - 1}.cs`);
        await waitFor(() => {
            expect(ProjectItemsService.instance.get(projectPath)?.isIncluded(last)).toBe(true);
            expect((project as unknown as { _reevaluateTimer?: unknown })._reevaluateTimer).toBeUndefined();
        }, { timeout: 10000 });

        // Measured 2026-12-11: 1002 events handled in about 200 ms (writing the files included), 2 MSBuild runs (the one
        // running when the burst began, then one more), 2 parses of the project file (its two watchers), and one change
        // event per file, which the tree and the panels debounce
        expect(msbuildRuns).toBeLessThanOrEqual(2);
        expect(parse.mock.calls.length).toBeLessThanOrEqual(projectFile.length);
        expect((await project.getFolderChildren(path.join(dir, 'Models'))).map(child => child.name)).toContain('Entity0.cs');
    });
});
