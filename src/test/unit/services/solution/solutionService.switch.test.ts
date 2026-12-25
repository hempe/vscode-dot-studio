// Open Solution in place of the active solution: the old one is disposed before the new one loads. The listeners hear the
// moment without a solution with SolutionService.switching set, then the new solution; when it does not load, once more
// without a solution and no longer switching (so a listener that waited for the new solution can act)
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

import { SolutionService } from '../../../../services/solution/solutionService';

describe('SolutionService switching solutions', () => {
    let dir: string;
    let heard: Array<{ solution: string | undefined; switching: boolean }>;
    let subscription: { dispose(): void };

    const write = (name: string) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, '<Solution>\n  <Folder Name="/src/" />\n</Solution>\n');
        return file;
    };

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'solution-switch-')));
        heard = [];
        subscription = SolutionService.onDidChangeActiveSolution(() => {
            const solution = SolutionService.getActiveSolution();
            heard.push({ solution: solution && path.basename(solution.solutionPath), switching: SolutionService.switching });
        });
    });

    afterEach(() => {
        subscription.dispose();
        SolutionService.dispose();
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('is not switching when the first solution opens or when the solution is closed', async () => {
        await SolutionService.openSolution(write('A.slnx'));
        SolutionService.dispose();
        expect(heard).toEqual([{ solution: 'A.slnx', switching: false }, { solution: undefined, switching: false }]);
    });

    it('reports the moment without a solution as switching, then the new solution', async () => {
        await SolutionService.openSolution(write('A.slnx'));
        heard = [];
        await SolutionService.openSolution(write('B.slnx'));
        expect(heard).toEqual([{ solution: undefined, switching: true }, { solution: 'B.slnx', switching: false }]);
        expect(SolutionService.switching).toBe(false);
    });

    it('reports no solution again, no longer switching, when the new solution does not load', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await SolutionService.openSolution(write('A.slnx'));
        heard = [];
        const opened = await SolutionService.openSolution(path.join(dir, 'Missing.slnx'));
        expect(opened).toBeNull();
        expect(heard).toEqual([{ solution: undefined, switching: true }, { solution: undefined, switching: false }]);
        expect(SolutionService.switching).toBe(false);
    });

    it('two openings at once (the .slnf watcher and Rename Solution): the last one is the solution, every other one built is disposed (review of PR #30)', async () => {
        const { Solution } = await vi.importActual<typeof import('../../../../core/Solution')>('../../../../core/Solution') as typeof import('../../../../core/Solution');
        const built: unknown[] = [];
        const disposed = new Set<unknown>();
        const proto = Solution.prototype as any;
        const initialize = proto.initialize;
        vi.spyOn(proto, 'initialize').mockImplementation(function (this: unknown) { built.push(this); return initialize.call(this); });
        const dispose = proto.dispose;
        vi.spyOn(proto, 'dispose').mockImplementation(function (this: unknown) { disposed.add(this); return dispose.call(this); });
        const a = write('A.slnx');
        const b = write('B.slnx');

        const results = await Promise.all([SolutionService.openSolution(a), SolutionService.openSolution(b)]);

        expect(results.map(result => result && path.basename(result.solutionPath))).toEqual(['B.slnx', 'B.slnx']);
        const active = SolutionService.getActiveSolution();
        expect(active && path.basename(active.solutionPath)).toBe('B.slnx');
        // A solution opened and then replaced was disposed; only the active one is not
        for (const solution of built) {
            expect(disposed.has(solution)).toBe(solution !== active);
        }
        expect(SolutionService.switching).toBe(false);
    });
});
