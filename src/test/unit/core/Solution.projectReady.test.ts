// The solution awaits its projects' initialization (architecture finding 6, 1.9 "the solution model's lifetime"): each
// project's `ready` settles when its initialization ends (also when it failed or the project was disposed meanwhile), and
// the solution is ready once all of them are; no polling of `isInitialized` every 100 ms with a 5 s limit
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => {
    class EventEmitter {
        private listeners: Array<(value?: unknown) => void> = [];
        event = (listener: (value?: unknown) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value?: unknown) { this.listeners.forEach(listener => listener(value)); }
        dispose() { this.listeners = []; }
    }
    const watcher = () => ({ onDidCreate: () => ({ dispose: () => undefined }), onDidChange: () => ({ dispose: () => undefined }), onDidDelete: () => ({ dispose: () => undefined }), dispose: () => undefined });
    return {
        EventEmitter,
        RelativePattern: class { constructor(public baseUri: unknown, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: { createFileSystemWatcher: watcher, workspaceFolders: undefined, getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined, showErrorMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

/** Per project file: how its initialization ends (the test settles it) */
const pending = new Map<string, { resolve(): void; reject(error: Error): void }>();

vi.mock('../../../core/Project', async () => {
    const { EventEmitter } = await vi.importMock<any>('vscode');
    class Project {
        readonly ready: Promise<void>;
        isInitialized = false;
        private change = new EventEmitter();
        private frameworks = new EventEmitter();
        onDidChange = this.change.event;
        onDidChangeFrameworks = this.frameworks.event;
        constructor(public projectPath: string, public solutionProject: { name: string }) {
            this.ready = new Promise<void>(resolve => {
                // As the real one: a failed initialization settles `ready` without initializing
                pending.set(projectPath, { resolve: () => { this.isInitialized = true; resolve(); }, reject: () => resolve() });
            });
        }
        get name() { return this.solutionProject.name; }
        evaluateItems() { return Promise.resolve(); }
        showConfiguration() { return Promise.resolve(); }
        dispose() { /* nothing to release */ }
    }
    return { Project };
});

import { Solution } from '../../../core/Solution';

const slnx = (projects: string[]) => `<Solution>\n${projects.map(p => `  <Project Path="${p}" />\n`).join('')}</Solution>\n`;

/** Whether the promise has settled after the pending callbacks ran */
async function settled(promise: Promise<unknown>): Promise<boolean> {
    let done = false;
    promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
    return done;
}

/** Waits (real time, with a deadline) until every project of the solution file was created */
async function created(count: number): Promise<void> {
    const deadline = Date.now() + 5000;
    while (pending.size < count) {
        if (Date.now() > deadline) {
            throw new Error(`only ${pending.size} of ${count} projects were created`);
        }
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

describe('the solution awaits its projects', () => {
    let dir: string;
    let solution: Solution | undefined;

    beforeEach(() => {
        pending.clear();
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-project-ready-')));
        fs.writeFileSync(path.join(dir, 'App.slnx'), slnx(['A/A.csproj', 'B/B.csproj']));
    });

    afterEach(() => {
        solution?.dispose();
        solution = undefined;
        vi.useRealTimers();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('is ready when the last project is, without waiting on a timer', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await created(2);
        // No timer runs from here on: a poll of the projects would never see them ready
        vi.useFakeTimers();
        pending.get(path.join(dir, 'A', 'A.csproj'))!.resolve();
        expect(await settled(solution.ready)).toBe(false);

        pending.get(path.join(dir, 'B', 'B.csproj'))!.resolve();
        expect(await settled(solution.ready)).toBe(true);
        await expect(solution.ready).resolves.toBeUndefined();
        expect(solution.isInitialized).toBe(true);
    });

    it('a project that takes longer than five seconds is waited for', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await created(2);
        vi.useFakeTimers();
        pending.get(path.join(dir, 'A', 'A.csproj'))!.resolve();
        vi.advanceTimersByTime(6000);
        expect(await settled(solution.ready)).toBe(false);

        pending.get(path.join(dir, 'B', 'B.csproj'))!.resolve();
        await expect(solution.ready).resolves.toBeUndefined();
    });

    it('a project whose initialization failed does not fail the solution', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await created(2);
        vi.useFakeTimers();
        pending.get(path.join(dir, 'A', 'A.csproj'))!.resolve();
        pending.get(path.join(dir, 'B', 'B.csproj'))!.reject(new Error('unreadable project file'));

        await expect(solution.ready).resolves.toBeUndefined();
        expect(solution.projects.size).toBe(2);
    });

    it('says which project\'s target frameworks changed, so F5 follows an edited TargetFrameworks (GitHub issue #57)', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await created(2);
        pending.forEach(project => project.resolve());
        await solution.ready;
        const changed: string[] = [];
        solution.onDidChangeProjectFrameworks(projectPath => changed.push(projectPath));
        const b = path.join(dir, 'B', 'B.csproj');
        const project = [...solution.projects.values()].find(entry => entry.projectPath === b) as unknown as { frameworks: { fire(): void } };
        project.frameworks.fire();
        expect(changed).toEqual([b]);
    });
});
