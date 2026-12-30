// SolutionService's state is an instance (architecture finding 7, 1.9 "the solution model's lifetime"): two sessions do not share
// the active solution, its listeners or the opening queue, and the static SolutionService is a front of `SolutionService.current`
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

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
            createFileSystemWatcher: () => ({
                onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { },
            }),
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: () => undefined }),
        },
        window: { showErrorMessage: async () => undefined, showWarningMessage: async () => undefined },
    };
});

import { SolutionService, SolutionSession } from '../../../../services/solution/solutionService';
import { RecentSolutions } from '../../../../services/solution/recentSolutions';

/** Waits for a condition with a deadline */
async function waitUntil(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
}

describe('SolutionSession', () => {
    let dir: string;
    const original = SolutionService.current;

    const write = (name: string) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, '<Solution>\n  <Folder Name="/src/" />\n</Solution>\n');
        return file;
    };

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'solution-session-')));
    });

    afterEach(() => {
        SolutionService.current.dispose();
        SolutionService.current = original;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('two sessions keep their own active solution and listeners', async () => {
        const first = new SolutionSession();
        const second = new SolutionSession();
        const heardFirst: Array<string | undefined> = [];
        const heardSecond: Array<string | undefined> = [];
        first.onDidChangeActiveSolution(() => heardFirst.push(first.getActiveSolution() && path.basename(first.getActiveSolution()!.solutionPath)));
        second.onDidChangeActiveSolution(() => heardSecond.push(second.getActiveSolution() && path.basename(second.getActiveSolution()!.solutionPath)));
        try {
            await first.openSolution(write('A.slnx'));
            await second.openSolution(write('B.slnx'));

            expect(path.basename(first.getActiveSolution()!.solutionPath)).toBe('A.slnx');
            expect(path.basename(second.getActiveSolution()!.solutionPath)).toBe('B.slnx');
            expect(heardFirst).toEqual(['A.slnx']);
            expect(heardSecond).toEqual(['B.slnx']);

            first.dispose();
            expect(first.getActiveSolution()).toBeUndefined();
            expect(second.getActiveSolution()).toBeDefined();
        } finally {
            first.dispose();
            second.dispose();
        }
    });

    it('a solution opened, and a project opened on its own, go first on Recent Projects and Solutions', async () => {
        const values = new Map<string, unknown>();
        RecentSolutions.initialize({ get: <T>(key: string) => values.get(key) as T, update: async (key, value) => { values.set(key, value); } }, () => 10);
        const session = new SolutionSession();
        try {
            const solution = write('A.slnx');
            await session.openSolution(solution);
            await waitUntil(() => RecentSolutions.list().length === 1);
            expect(RecentSolutions.list()).toEqual([solution]);

            // Not written: a project file on disk would be evaluated with dotnet, which this test does not need
            const project = path.join(dir, 'Api', 'Api.csproj');
            session.setTemporaryRoot(path.join(dir, 'temp'));
            await session.openTemporary(project, 'Api', [project]);
            await waitUntil(() => RecentSolutions.list().length === 2);
            expect(RecentSolutions.list()).toEqual([project, solution]);

            // The temporary solution of a folder's projects is not a recent entry
            await session.openTemporary(dir, 'folder', [project]);
            expect(RecentSolutions.list()).toEqual([project, solution]);
        } finally {
            session.dispose();
        }
    });

    it('the static SolutionService works on SolutionService.current', async () => {
        const session = new SolutionSession();
        SolutionService.current = session;
        const opened = await SolutionService.openSolution(write('A.slnx'));

        expect(opened).toBe(session.getActiveSolution());
        expect(SolutionService.getActiveSolution()).toBe(opened);
        expect(original.getActiveSolution()).toBeUndefined();
        expect(SolutionService.switching).toBe(false);

        SolutionService.dispose();
        expect(session.getActiveSolution()).toBeUndefined();
    });
});
