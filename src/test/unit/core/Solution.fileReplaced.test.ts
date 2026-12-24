// A solution file replaced on disk (git checkout, sed -i, an editor's safe write: a new file renamed over the old one)
// reaches the watcher as a deletion followed by a creation or a change. Visual Studio reloads the solution then; only a
// file that stays gone closes it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Handler = () => unknown;
const watchers: Array<{ pattern: unknown; create: Handler[]; change: Handler[]; remove: Handler[] }> = [];

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return disposable; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
    }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: (pattern: unknown) => {
                const entry = { pattern, create: [] as Handler[], change: [] as Handler[], remove: [] as Handler[] };
                watchers.push(entry);
                const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(handler.bind(thisArg)); return disposable; };
                return { onDidCreate: on(entry.create), onDidChange: on(entry.change), onDidDelete: on(entry.remove), dispose: () => { } };
            },
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: vi.fn(async () => undefined) },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import * as vscode from 'vscode';
import { Solution } from '../../../core/Solution';
import { FILE_GONE_MS } from '../../../core/fileGone';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

beforeEach(() => { vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined); });

const ONE_FOLDER = '<Solution>\n  <Folder Name="/src/" />\n</Solution>\n';
const TWO_FOLDERS = '<Solution>\n  <Folder Name="/src/" />\n  <Folder Name="/tools/" />\n</Solution>\n';

describe('a replaced solution file', () => {
    let dir: string;
    let file: string;
    let solution: Solution;
    let closed: number;
    let changed: number;

    const watcher = () => watchers.find(entry => watchesFile(entry.pattern, file))!;
    const fire = async (list: Handler[]) => { await Promise.all(list.map(handler => handler())); };
    const folders = () => (solution.solutionFile?.projects ?? []).map(project => project.name).sort();
    /**
     * The next reload's end. The reload reads the file with real I/O (libuv's thread pool) while the timers are fake: a test
     * waits for the reload itself, not a number of event loop turns, which a busy machine can need more of (it failed under load).
     */
    const nextChange = () => new Promise<void>(resolve => solution.onDidChange(() => resolve()));

    beforeEach(async () => {
        watchers.length = 0;
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-replaced-')));
        file = path.join(dir, 'App.slnx');
        fs.writeFileSync(file, ONE_FOLDER);
        solution = new Solution(file);
        await solution.ready;
        closed = 0;
        changed = 0;
        solution.onDidClose(() => closed++);
        solution.onDidChange(() => changed++);
        vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
    });

    afterEach(() => {
        vi.useRealTimers();
        solution.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('starts with one solution folder', () => {
        expect(folders()).toEqual(['src']);
    });

    it('reloads and stays open when the file is deleted and created again within the grace time', async () => {
        fs.rmSync(file);
        await fire(watcher().remove);
        fs.writeFileSync(file, TWO_FOLDERS);
        // The watcher's handler returns the reload: done once fire returns
        await fire(watcher().create);

        vi.advanceTimersByTime(FILE_GONE_MS * 2);

        expect(closed).toBe(0);
        expect(solution.isInitialized).toBe(true);
        expect(folders()).toEqual(['src', 'tools']);
        expect(changed).toBeGreaterThan(0);
    });

    it('reloads and stays open when the deletion is followed by a change', async () => {
        fs.rmSync(file);
        await fire(watcher().remove);
        fs.writeFileSync(file, TWO_FOLDERS);
        await fire(watcher().change);

        vi.advanceTimersByTime(FILE_GONE_MS * 2);

        expect(closed).toBe(0);
        expect(solution.isInitialized).toBe(true);
        expect(folders()).toEqual(['src', 'tools']);
    });

    it('reloads when the file is back after the grace time without an event for it', async () => {
        fs.rmSync(file);
        await fire(watcher().remove);
        fs.writeFileSync(file, TWO_FOLDERS);

        // The grace timer starts the reload without anyone awaiting it
        const reloaded = nextChange();
        vi.advanceTimersByTime(FILE_GONE_MS);
        await reloaded;

        expect(closed).toBe(0);
        expect(folders()).toEqual(['src', 'tools']);
    });

    it('does not warn about a change whose file is gone (the deletion comes next) and closes when it stays gone', async () => {
        fs.rmSync(file);
        await fire(watcher().change);
        expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();

        vi.advanceTimersByTime(FILE_GONE_MS);
        expect(closed).toBe(1);
    });

    it('closes after the grace time when the file stays gone', async () => {
        fs.rmSync(file);
        await fire(watcher().remove);

        vi.advanceTimersByTime(FILE_GONE_MS - 1);
        expect(closed).toBe(0);
        expect(solution.isInitialized).toBe(true);

        vi.advanceTimersByTime(1);
        expect(closed).toBe(1);
        expect(solution.isInitialized).toBe(false);
    });
});

/** Whether a watcher's pattern is the solution file: a RelativePattern on its folder and its name */
function watchesFile(pattern: unknown, file: string): boolean {
    const relative = pattern as { base?: { fsPath?: string }; pattern?: string };
    return pattern === file || (!!relative.base?.fsPath && !!relative.pattern && path.join(relative.base.fsPath, relative.pattern) === file);
}
