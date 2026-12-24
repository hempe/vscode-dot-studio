// The activation's file watchers (solution, project, launchSettings.json, Directory.Build.props) and their listeners go into the
// extension's subscriptions (architecture finding 12): before, the three `onDidX(...)` disposables of each watcher were dropped and
// the listeners only died with their watcher
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as path from 'path';

interface FakeListener { listener: (uri: unknown) => unknown; disposed: boolean }
interface FakeWatcher { glob: unknown; disposed: boolean; listeners: Record<string, FakeListener[]> }
const watchers: FakeWatcher[] = [];

vi.mock('vscode', () => ({
    workspace: {
        createFileSystemWatcher: (glob: unknown) => {
            const watcher: FakeWatcher = { glob, disposed: false, listeners: { create: [], change: [], delete: [] } };
            watchers.push(watcher);
            const on = (kind: string) => (listener: (uri: unknown) => unknown, thisArg?: unknown, disposables?: Array<{ dispose(): void }>) => {
                const entry: FakeListener = { listener: listener.bind(thisArg), disposed: false };
                watcher.listeners[kind].push(entry);
                const disposable = { dispose: () => { entry.disposed = true; } };
                disposables?.push(disposable);
                return disposable;
            };
            return {
                onDidCreate: on('create'), onDidChange: on('change'), onDidDelete: on('delete'),
                dispose: () => { watcher.disposed = true; },
            };
        },
    },
}), { virtual: true });

import { watchFiles } from '../../../../services/shared/watchFiles';

beforeEach(() => { watchers.length = 0; });

describe('watchFiles', () => {
    it('puts the watcher and its three listeners into the subscriptions', () => {
        const subscriptions: Array<{ dispose(): void }> = [];
        watchFiles('**/*.sln', () => undefined, subscriptions);
        expect(watchers).toHaveLength(1);
        expect(subscriptions).toHaveLength(4);

        subscriptions.forEach(subscription => subscription.dispose());
        const [watcher] = watchers;
        expect(watcher.disposed).toBe(true);
        expect(Object.values(watcher.listeners).flat().map(entry => entry.disposed)).toEqual([true, true, true]);
    });

    it('hands each event with its kind to the handler', () => {
        const seen: Array<[unknown, string]> = [];
        watchFiles('**/*.csproj', (uri, change) => { seen.push([uri, change]); }, []);
        const [watcher] = watchers;
        watcher.listeners.create[0].listener('a');
        watcher.listeners.change[0].listener('b');
        watcher.listeners.delete[0].listener('c');
        expect(seen).toEqual([['a', 'created'], ['b', 'changed'], ['c', 'deleted']]);
        expect(watcher.glob).toBe('**/*.csproj');
    });

    it('the activation creates its watchers only through it', () => {
        // activate() registers them through activation/watchers.ts
        const activation = fs.readFileSync(path.join(__dirname, '../../../../extension.ts'), 'utf8');
        const watchers = fs.readFileSync(path.join(__dirname, '../../../../activation/watchers.ts'), 'utf8');
        expect(activation).not.toMatch(/createFileSystemWatcher/);
        expect(watchers).not.toMatch(/createFileSystemWatcher/);
        expect(watchers.match(/watchFiles\(/g)).toHaveLength(5);
    });
});
