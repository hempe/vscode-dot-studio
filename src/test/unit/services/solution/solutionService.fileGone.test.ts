// The solution whose file was deleted and stayed gone closes; when the file comes back (a checkout of a branch that has it),
// it opens again through SolutionService, once, also when several watcher events report it
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { setImmediate as realImmediate } from 'timers';

type Handler = () => unknown;
const watchers: Array<{ pattern: unknown; remove: Handler[] }> = [];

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
        commands: { executeCommand: async () => undefined },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: (pattern: unknown) => {
                const entry = { pattern, remove: [] as Handler[] };
                watchers.push(entry);
                return {
                    onDidChange: () => disposable, onDidCreate: () => disposable,
                    onDidDelete: (handler: Handler, thisArg?: unknown) => { entry.remove.push(handler.bind(thisArg)); return disposable; },
                    dispose: () => { },
                };
            },
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: () => undefined }),
        },
        window: { showErrorMessage: async () => undefined, showWarningMessage: async () => undefined },
    };
}, { virtual: true });

import { SolutionService } from '../../../../services/solution/solutionService';
import { FILE_GONE_MS } from '../../../../core/fileGone';

describe('SolutionService and a deleted solution file', () => {
    let dir: string;
    let file: string;

    const settle = async () => {
        for (let i = 0; i < 20; i++) {
            await new Promise(resolve => realImmediate(resolve));
        }
    };
    const solutionWatchers = () => watchers.filter(entry => watchesFile(entry.pattern, file));

    beforeEach(() => {
        watchers.length = 0;
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'solution-gone-')));
        file = path.join(dir, 'App.slnx');
        fs.writeFileSync(file, '<Solution>\n  <Folder Name="/src/" />\n</Solution>\n');
    });

    afterEach(() => {
        vi.useRealTimers();
        SolutionService.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const openThenLose = async () => {
        const first = await SolutionService.openSolution(file);
        expect(first).not.toBeNull();
        vi.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
        fs.rmSync(file);
        solutionWatchers()[0].remove.forEach(handler => handler());
        vi.advanceTimersByTime(FILE_GONE_MS);
        await settle();
        vi.useRealTimers();
        return first!;
    };

    it('is no longer the active solution once its file stayed gone', async () => {
        const first = await openThenLose();

        expect(first.isInitialized).toBe(false);
        expect(SolutionService.getActiveSolution()).toBeUndefined();
        expect(SolutionService.closedSolutionPath).toBe(file);
        // Nothing to open while the file is still missing
        expect(SolutionService.reopenIfReappeared(file)).toBeUndefined();
    });

    it('opens it again once when the file comes back, for every event that reports it', async () => {
        await openThenLose();
        fs.writeFileSync(file, '<Solution>\n  <Folder Name="/src/" />\n  <Folder Name="/tools/" />\n</Solution>\n');

        const created = SolutionService.reopenIfReappeared(file);
        const changed = SolutionService.reopenIfReappeared(file);
        expect(created).toBeDefined();
        expect(changed).toBe(created);
        const reopened = await created;

        expect(SolutionService.getActiveSolution()).toBe(reopened);
        expect(reopened?.solutionFile?.projects.map(project => project.name).sort()).toEqual(['src', 'tools']);
        expect(SolutionService.closedSolutionPath).toBeUndefined();
        // One Solution for the first opening, one for the reopening
        expect(solutionWatchers()).toHaveLength(2);
        expect(SolutionService.reopenIfReappeared(file)).toBeUndefined();
    });

    it('ignores another solution file that appears', async () => {
        await openThenLose();
        const other = path.join(dir, 'Other.slnx');
        fs.writeFileSync(other, '<Solution />\n');

        expect(SolutionService.reopenIfReappeared(other)).toBeUndefined();
        expect(SolutionService.closedSolutionPath).toBe(file);
    });

    it('forgets the closed solution when another one is opened', async () => {
        await openThenLose();
        const other = path.join(dir, 'Other.slnx');
        fs.writeFileSync(other, '<Solution />\n');
        await SolutionService.openSolution(other);
        fs.writeFileSync(file, '<Solution />\n');

        expect(SolutionService.reopenIfReappeared(file)).toBeUndefined();
        expect(SolutionService.getActiveSolution()?.solutionPath).toBe(other);
    });
});

/** Whether a watcher's pattern is the solution file: a RelativePattern on its folder and its name */
function watchesFile(pattern: unknown, file: string): boolean {
    const relative = pattern as { base?: { fsPath?: string }; pattern?: string };
    return pattern === file || (!!relative.base?.fsPath && !!relative.pattern && path.join(relative.base.fsPath, relative.pattern) === file);
}
