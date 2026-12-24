// What the Solution subscribes to is released with what it belongs to (architecture findings 4 and 5, 1.9 plan B6): the listeners
// of the solution file's watcher with that watcher (Save As of a temporary solution, `retarget`, replaces it), the forwarding of
// a project's events with that project (a project removed from the solution file on disk)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

interface Subscription { disposed: boolean; listener: (value?: unknown) => unknown }
interface FakeWatcher { pattern: { pattern?: string }; disposed: boolean; listeners: Record<'create' | 'change' | 'delete', Subscription[]> }
interface FakeEmitter { disposed: boolean; subscriptions: Subscription[] }
const watchers: FakeWatcher[] = [];
const emitters: FakeEmitter[] = [];

vi.mock('vscode', () => {
    const subscribe = (list: Subscription[]) => (listener: (value?: unknown) => unknown, thisArg?: unknown, disposables?: Array<{ dispose(): void }>) => {
        const subscription: Subscription = { disposed: false, listener: thisArg ? listener.bind(thisArg) : listener };
        list.push(subscription);
        const disposable = { dispose: () => { subscription.disposed = true; } };
        disposables?.push(disposable);
        return disposable;
    };
    class EventEmitter {
        private state: FakeEmitter = { disposed: false, subscriptions: [] };
        constructor() { emitters.push(this.state); }
        event = subscribe(this.state.subscriptions);
        fire(value?: unknown) { this.state.subscriptions.filter(s => !s.disposed).forEach(s => s.listener(value)); }
        // As VS Code's: the emitter forgets its listeners, the disposables it handed out are not called
        dispose() { this.state.disposed = true; }
    }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public baseUri: unknown, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: (pattern: { pattern?: string }) => {
                const watcher: FakeWatcher = { pattern, disposed: false, listeners: { create: [], change: [], delete: [] } };
                watchers.push(watcher);
                return {
                    onDidCreate: subscribe(watcher.listeners.create), onDidChange: subscribe(watcher.listeners.change),
                    onDidDelete: subscribe(watcher.listeners.delete), dispose: () => { watcher.disposed = true; },
                };
            },
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined, showErrorMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

// The parsers refuse paths under /tmp (and /var, where macOS keeps its temp dir)
vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../core/Solution';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const CSPROJ = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';
const slnx = (projects: string[]) => `<Solution>\n${projects.map(p => `  <Project Path="${p}" />\n`).join('')}</Solution>\n`;

const live = (subscriptions: Subscription[]) => subscriptions.filter(s => !s.disposed);
const listenersOf = (watcher: FakeWatcher) => [...watcher.listeners.create, ...watcher.listeners.change, ...watcher.listeners.delete];
const solutionWatchers = () => watchers.filter(w => /\.slnx$/.test(w.pattern.pattern ?? ''));

describe('the Solution releases what it subscribed to', () => {
    let dir: string;
    let solution: Solution;

    beforeEach(() => {
        watchers.length = 0;
        emitters.length = 0;
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-disposables-')));
        for (const project of ['A/A.csproj', 'B/B.csproj']) {
            fs.mkdirSync(path.join(dir, path.dirname(project)));
            fs.writeFileSync(path.join(dir, project), CSPROJ);
        }
        for (const name of ['App.slnx', 'App2.slnx', 'App3.slnx']) {
            fs.writeFileSync(path.join(dir, name), slnx(['A/A.csproj', 'B/B.csproj']));
        }
    });

    afterEach(() => {
        solution?.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it('retarget twice: one watcher of the solution file and its three listeners are left', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await solution.ready;
        await solution.retarget(path.join(dir, 'App2.slnx'));
        await solution.retarget(path.join(dir, 'App3.slnx'));

        const watching = solutionWatchers().filter(w => !w.disposed);
        expect(watching.map(w => w.pattern.pattern)).toEqual(['App3.slnx']);
        expect(live(solutionWatchers().flatMap(listenersOf))).toHaveLength(3);
    });

    it('a project removed from the solution file on disk: the solution no longer listens to it', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await solution.ready;
        const removed = solution.projects.get(path.join(dir, 'B', 'B.csproj'));
        expect(removed).toBeDefined();

        fs.writeFileSync(path.join(dir, 'App.slnx'), slnx(['A/A.csproj']));
        const [watcher] = solutionWatchers();
        await Promise.all(watcher.listeners.change.map(s => s.listener({ fsPath: path.join(dir, 'App.slnx') })));

        expect([...solution.projects.keys()]).toEqual([path.join(dir, 'A', 'A.csproj')]);
        // The removed project's emitters are disposed; none of them keeps a subscription
        const disposed = emitters.filter(e => e.disposed);
        expect(disposed.length).toBeGreaterThanOrEqual(2);
        expect(disposed.flatMap(e => live(e.subscriptions))).toEqual([]);
        // The kept project is still forwarded (its change and frameworks events)
        expect(live(emitters.filter(e => !e.disposed).flatMap(e => e.subscriptions)).length).toBeGreaterThanOrEqual(2);
    });

    it('dispose: no listener of a watcher or an emitter is left', async () => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await solution.ready;
        await solution.retarget(path.join(dir, 'App2.slnx'));
        solution.dispose();

        expect(watchers.filter(w => !w.disposed)).toEqual([]);
        expect(live(watchers.flatMap(listenersOf))).toEqual([]);
        expect(live(emitters.flatMap(e => e.subscriptions))).toEqual([]);
    });
});
