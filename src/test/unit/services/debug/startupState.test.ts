// The one owner of the startup project (architecture findings #2, #9, #21): read once and cached, read again when launch.json
// or tasks.json change or after a write of ours, one "startup changed" event, and one debounced invalidation for the
// sources that make the Startup configuration stale (solution configuration, unloaded projects, settings, ...)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined } }));

import { readStartupFiles, StartupState } from '../../../../services/debug/startupState';
import { NO_STARTUP, StartupSnapshot } from '../../../../services/debug/launch/startupBuild';

const snapshot = (projectPath: string | null, framework: string | null = null, extra: Partial<StartupSnapshot> = {}): StartupSnapshot =>
    ({ ...NO_STARTUP, projectPath, framework, ...extra });

describe('StartupState', () => {
    let folder: string | undefined;
    let disk: Record<string, StartupSnapshot>;
    let reads: string[];
    let state: StartupState;
    let changes: number;

    beforeEach(() => {
        vi.useFakeTimers();
        folder = '/ws';
        disk = { '/ws': snapshot('/ws/App/App.csproj', 'net10.0') };
        reads = [];
        state = new StartupState({
            folder: () => folder,
            read: dir => { reads.push(dir); return disk[dir] ?? NO_STARTUP; },
            delayMs: 100,
        });
        changes = 0;
        state.onDidChange(() => changes++);
    });

    afterEach(() => {
        state.dispose();
        vi.useRealTimers();
    });

    it('reads the files once and serves every later read from its cache', () => {
        expect(state.project()).toBe('/ws/App/App.csproj');
        expect(state.framework()).toBe('net10.0');
        expect(state.snapshot.launchProfile).toBeUndefined();
        disk['/ws'] = snapshot('/ws/Other/Other.csproj');
        expect(state.project()).toBe('/ws/App/App.csproj');
        expect(reads).toEqual(['/ws']);
    });

    it('without a workspace folder: no startup project, and nothing read', () => {
        folder = undefined;
        expect(state.snapshot).toEqual(NO_STARTUP);
        expect(reads).toEqual([]);
    });

    it('reads again when the solution is in another workspace folder (multi-root)', () => {
        disk['/other'] = snapshot('/other/Api/Api.csproj');
        expect(state.project()).toBe('/ws/App/App.csproj');
        folder = '/other';
        expect(state.project()).toBe('/other/Api/Api.csproj');
        expect(reads).toEqual(['/ws', '/other']);
    });

    it('reload reads at once and says "changed" only when the state changed', () => {
        state.project();
        expect(state.reload()).toBe(false);
        expect(changes).toBe(0);
        disk['/ws'] = snapshot('/ws/Other/Other.csproj');
        expect(state.reload()).toBe(true);
        expect(state.project()).toBe('/ws/Other/Other.csproj');
        expect(changes).toBe(1);
    });

    it('a change of the launch profile or of the startup profile compound is a change too', () => {
        state.project();
        disk['/ws'] = snapshot('/ws/App/App.csproj', 'net10.0', { launchProfile: 'https' });
        expect(state.reload()).toBe(true);
        disk['/ws'] = snapshot('/ws/App/App.csproj', 'net10.0', { launchProfile: 'https', profileCompound: true });
        expect(state.reload()).toBe(true);
        expect(changes).toBe(2);
    });

    it('file changes (the watcher) are gathered: one read and one event for a burst', () => {
        state.project();
        disk['/ws'] = snapshot('/ws/Other/Other.csproj');
        state.filesChanged();
        state.filesChanged();
        state.filesChanged();
        expect(state.project()).toBe('/ws/App/App.csproj');
        vi.advanceTimersByTime(100);
        expect(state.project()).toBe('/ws/Other/Other.csproj');
        expect(reads).toEqual(['/ws', '/ws']);
        expect(changes).toBe(1);
    });

    it('a file change that leaves the state as it was fires nothing', () => {
        state.project();
        state.filesChanged();
        vi.advanceTimersByTime(100);
        expect(changes).toBe(0);
    });

    describe('invalidate', () => {
        let rewrites: number;

        beforeEach(() => {
            rewrites = 0;
            state.useRewrite(async () => {
                rewrites++;
                disk['/ws'] = snapshot('/ws/App/App.csproj', 'net9.0');
            });
        });

        it('gathers the invalidations of a burst into one rewrite, then reads the files and fires once', async () => {
            state.project();
            const done = Promise.all([state.invalidate('configuration'), state.invalidate('unloaded projects'), state.invalidate('settings')]);
            expect(rewrites).toBe(0);
            await vi.advanceTimersByTimeAsync(100);
            await done;
            expect(rewrites).toBe(1);
            expect(state.framework()).toBe('net9.0');
            expect(changes).toBe(1);
        });

        it('fires also when the rewrite changed nothing: what shows the startup state looks again (the solution configuration changed)', async () => {
            state.useRewrite(async () => { rewrites++; });
            const done = state.invalidate('configuration');
            await vi.advanceTimersByTimeAsync(100);
            await done;
            expect(rewrites).toBe(1);
            expect(changes).toBe(1);
        });

        it('an invalidation during a rewrite runs another one after it, never two at once', async () => {
            let release!: () => void;
            let running = 0;
            let most = 0;
            state.useRewrite(async () => {
                running++;
                most = Math.max(most, running);
                rewrites++;
                if (rewrites === 1) {
                    await new Promise<void>(resolve => { release = resolve; });
                }
                running--;
            });
            const first = state.invalidate('one');
            await vi.advanceTimersByTimeAsync(100);
            const second = state.invalidate('two');
            await vi.advanceTimersByTimeAsync(100);
            expect(rewrites).toBe(1);
            release();
            await first;
            await second;
            expect(rewrites).toBe(2);
            expect(most).toBe(1);
        });

        it('bursts that come while a rewrite runs wait as one: a single rewrite after it, not one per burst (macOS reports a change in several bursts)', async () => {
            let release!: () => void;
            state.useRewrite(async () => {
                rewrites++;
                if (rewrites === 1) {
                    await new Promise<void>(resolve => { release = resolve; });
                }
            });
            const first = state.invalidate('one');
            await vi.advanceTimersByTimeAsync(100);
            const waiting = [];
            for (const reason of ['two', 'three', 'four']) {
                waiting.push(state.invalidate(reason));
                await vi.advanceTimersByTimeAsync(150);
            }
            expect(rewrites).toBe(1);
            release();
            await first;
            await Promise.all(waiting);
            expect(rewrites).toBe(2);
        });

        it('a failed rewrite still reads the files and fires, and the next invalidation runs', async () => {
            state.useRewrite(async () => { rewrites++; throw new Error('MSBuild failed'); });
            const done = state.invalidate('configuration');
            await vi.advanceTimersByTimeAsync(100);
            await expect(done).resolves.toBeUndefined();
            expect(changes).toBe(1);
            const again = state.invalidate('configuration');
            await vi.advanceTimersByTimeAsync(100);
            await again;
            expect(rewrites).toBe(2);
        });

        it('without a rewrite (before the activation set it) it only reads the files again', async () => {
            const bare = new StartupState({ folder: () => '/ws', read: () => disk['/ws'], delayMs: 100 });
            const done = bare.invalidate('configuration');
            await vi.advanceTimersByTimeAsync(100);
            await expect(done).resolves.toBeUndefined();
            bare.dispose();
        });
    });

    it('a listener that throws does not keep the others from hearing the change', () => {
        state.project();
        state.onDidChange(() => { throw new Error('listener'); });
        let heard = false;
        state.onDidChange(() => { heard = true; });
        disk['/ws'] = snapshot(null);
        state.reload();
        expect(heard).toBe(true);
    });

    it('a disposed listener hears nothing more', () => {
        state.project();
        let heard = 0;
        const listener = state.onDidChange(() => heard++);
        listener.dispose();
        disk['/ws'] = snapshot(null);
        state.reload();
        expect(heard).toBe(0);
    });
});

describe('readStartupFiles', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'startup-state-')));
        fs.mkdirSync(path.join(dir, '.vscode'));
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    const write = (name: string, value: unknown) => fs.writeFileSync(path.join(dir, '.vscode', name), JSON.stringify(value));

    it('reads the startup project, framework and launch profile from launch.json and tasks.json', () => {
        write('launch.json', { configurations: [{ name: 'Startup', type: 'coreclr', launchSettingsProfile: 'https' }] });
        write('tasks.json', { tasks: [{ label: 'StartupPreBuild', args: ['build', 'App/App.csproj', '--framework', 'net10.0'] }] });
        expect(readStartupFiles(dir)).toEqual({ projectPath: path.join(dir, 'App', 'App.csproj'), framework: 'net10.0', launchProfile: 'https', profileCompound: false });
    });

    it('a startup profile: the compound, no single startup project', () => {
        write('launch.json', { configurations: [{ name: 'P: Api', type: 'coreclr' }], compounds: [{ name: 'Startup', configurations: ['P: Api'] }] });
        write('tasks.json', { tasks: [{ label: 'StartupPreBuild', args: ['build', 'App.slnx'] }] });
        expect(readStartupFiles(dir)).toEqual({ ...NO_STARTUP, profileCompound: true });
    });

    it('without the files: nothing', () => {
        expect(readStartupFiles(dir)).toEqual(NO_STARTUP);
        expect(readStartupFiles(path.join(dir, 'missing'))).toEqual(NO_STARTUP);
    });
});
