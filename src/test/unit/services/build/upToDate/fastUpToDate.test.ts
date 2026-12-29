const env = {
    settings: {} as Record<string, unknown>,
    statusBar: [] as string[],
    ranTasks: [] as unknown[],
    /** What the C# extension's restore does while a build waits for it (none: the build does not wait) */
    restore: undefined as (() => void) | undefined,
    restoreListeners: new Set<() => void>(),
};

vi.mock('vscode', () => ({
    workspace: { getConfiguration: (section: string) => ({ get: (key: string, fallback: unknown) => env.settings[`${section}.${key}`] ?? fallback }) },
    window: { setStatusBarMessage: (message: string) => { env.statusBar.push(message); return { dispose: () => undefined }; } },
    l10n: { t: (message: string, ...args: unknown[]) => message.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)])) },
}));

vi.mock('../../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => undefined },
}));

vi.mock('../../../../../services/build/runTask', () => ({
    runTask: async (task: unknown) => {
        env.ranTasks.push(task);
        return 0;
    },
}));

vi.mock('../../../../../services/build/languageServerRestore', () => ({
    onDidWaitForRestore: (listener: () => void) => {
        env.restoreListeners.add(listener);
        return { dispose: () => env.restoreListeners.delete(listener) };
    },
    waitForLanguageServerRestore: async () => {
        if (!env.restore) {
            return 'none';
        }
        env.restore();
        env.restoreListeners.forEach(listener => listener());
        return 'waited';
    },
}));

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FastUpToDate } from '../../../../../services/build/upToDate/fastUpToDate';

let root: string;
const write = (relative: string, text = '') => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
};

/** A workspace memento in memory */
const memento = () => {
    const values = new Map<string, unknown>();
    return { get: (key: string) => values.get(key), update: async (key: string, value: unknown) => { values.set(key, value); }, keys: () => [...values.keys()] } as any;
};

const ARGS = ['build', path.join('App', 'App.csproj'), '--configuration', 'Debug'];
let folder: { uri: { fsPath: string }; name: string; index: number };
let check: FastUpToDate;
/** The StartupPreBuild task as VS Code makes it from tasks.json */
const startupTask = () => (({
    name: 'StartupPreBuild',
    scope: folder,
    execution: { process: 'dotnet', args: ARGS, options: { env: { MSBUILDTERMINALLOGGER: 'off' } } }
}) as any);
const startup = (more: Record<string, unknown> = {}) => ({ name: 'Startup', type: 'coreclr', request: 'launch', preLaunchTask: 'StartupPreBuild', program: path.join(root, 'App/bin/Debug/net8.0/App.dll'), ...more });

/** F5's build runs and ends with `exitCode` */
const build = async (exitCode: number) => {
    check.taskStarted(startupTask());
    await check.taskEnded(startupTask(), exitCode);
};

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'futd-glue-'));
    folder = { uri: { fsPath: root }, name: 'repo', index: 0 };
    write('App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
    write('App/Program.cs');
    write('App/bin/Debug/net8.0/App.dll');
    write('.vscode/tasks.json', JSON.stringify({
        version: '2.0.0',
        // A comment, as users write them
        tasks: [{ label: 'StartupPreBuild', command: 'dotnet', type: 'process', args: ARGS, options: { env: { MSBUILDTERMINALLOGGER: 'off' } } }],
    }));
    env.settings = {};
    env.statusBar = [];
    env.ranTasks = [];
    env.restore = undefined;
    check = new FastUpToDate(memento());
});
afterEach(() => {
    check.dispose();
    fs.rmSync(root, { recursive: true, force: true });
});

describe('F5 (the Startup configuration)', () => {
    test('builds until a build succeeded; then starts without its preLaunchTask, and says so', async () => {
        expect(await check.resolveStartup(folder as any, startup())).toEqual(startup());
        await build(0);
        const resolved = await check.resolveStartup(folder as any, startup());
        expect(resolved).toEqual(startup({ preLaunchTask: undefined }));
        expect('preLaunchTask' in resolved).toBe(false);
        expect(env.statusBar).toEqual(['Build skipped: App is up to date']);
    });

    test('builds again after a change, a failed build, without the program, or with the setting off', async () => {
        await build(0);
        const later = (Date.now() + 10_000) / 1000;
        fs.utimesSync(path.join(root, 'App/Program.cs'), later, later);
        expect((await check.resolveStartup(folder as any, startup())).preLaunchTask).toBe('StartupPreBuild');

        await build(0);
        expect((await check.resolveStartup(folder as any, startup())).preLaunchTask).toBeUndefined();
        await build(1);
        expect((await check.resolveStartup(folder as any, startup())).preLaunchTask).toBe('StartupPreBuild');

        await build(0);
        expect((await check.resolveStartup(folder as any, startup({ program: path.join(root, 'App/bin/Other.dll') }))).preLaunchTask).toBe('StartupPreBuild');
        env.settings['shinobi.build.fastUpToDateCheck'] = false;
        expect((await check.resolveStartup(folder as any, startup())).preLaunchTask).toBe('StartupPreBuild');
    });

    test('the program as launch.json has it, before VS Code substitutes ${workspaceFolder} (the preLaunchTask runs before that)', async () => {
        await build(0);
        const unsubstituted = startup({ program: '${workspaceFolder}/App/bin/Debug/net8.0/App.dll' });
        expect((await check.resolveStartup(folder as any, unsubstituted)).preLaunchTask).toBeUndefined();
        expect((await check.resolveStartup(folder as any, startup({ program: '${workspaceFolder}/App/bin/Debug/net8.0/Gone.dll' }))).preLaunchTask).toBe('StartupPreBuild');
        expect((await check.resolveStartup(folder as any, startup({ program: '${input:program}' }))).preLaunchTask).toBe('StartupPreBuild');
    });

    test('Ctrl+F5 of an F5 that builds for x64: the normal build and program, checked and started without the build', async () => {
        const x64Args = [...ARGS, '-property:RuntimeIdentifier=win-x64'];
        write('.vscode/tasks.json', JSON.stringify({
            version: '2.0.0',
            tasks: [
                { label: 'StartupPreBuild', command: 'dotnet', type: 'process', args: x64Args },
                { label: 'StartupPreBuild (without debugging)', command: 'dotnet', type: 'process', args: ARGS, options: { env: { MSBUILDTERMINALLOGGER: 'off' } } },
            ],
        }));
        write('App/bin/Debug/net8.0/App.exe');
        const ctrlF5 = startup({ noDebug: true, program: path.join(root, 'App/bin/Debug/net8.0/win-x64/App.exe') });
        // Until the normal build (the task of Ctrl+F5, whose arguments are F5's of startupTask) succeeded, it builds
        expect((await check.resolveStartup(folder as any, ctrlF5)).preLaunchTask).toBe('StartupPreBuild');
        await build(0);
        const resolved = await check.resolveStartup(folder as any, ctrlF5);
        expect(resolved.preLaunchTask).toBeUndefined();
        expect(resolved.program).toBe(path.join(root, 'App/bin/Debug/net8.0/App.exe'));
    });

    test('other configurations and tasks are left alone', async () => {
        await build(0);
        const own = { ...startup(), name: 'My App' };
        expect(await check.resolveStartup(folder as any, own)).toEqual(own);
        const custom = startup({ preLaunchTask: 'build' });
        expect(await check.resolveStartup(folder as any, custom)).toEqual(custom);
        expect(await check.resolveStartup(undefined, startup())).toEqual(startup());
    });

    test('a task the check did not see start records nothing', async () => {
        await check.taskEnded(startupTask(), 0);
        expect((await check.resolveStartup(folder as any, startup())).preLaunchTask).toBe('StartupPreBuild');
    });
});

describe('Build (a task of the extension)', () => {
    const buildTask = () => (({
        name: 'build App',
        scope: folder,
        execution: { process: 'dotnet', args: [...ARGS, '-nologo'], options: { cwd: root, env: {} } }
    }) as any);

    test('runs the build until one succeeded, then skips it (exit code 0)', async () => {
        expect(await check.runBuild(buildTask())).toBe(0);
        expect(env.ranTasks).toHaveLength(1);
        check.taskStarted(buildTask());
        await check.taskEnded(buildTask(), 0);
        expect(await check.runBuild(buildTask())).toBe(0);
        expect(env.ranTasks).toHaveLength(1);
        expect(env.statusBar).toEqual(['Build skipped: App is up to date']);
        // Another build (F5's arguments) has its own record
        expect(await check.skip(startupTask())).toBe(false);
    });

    test('a rebuild or a clean is never skipped', async () => {
        const rebuild = { ...buildTask(), execution: { process: 'dotnet', args: [...ARGS, '--no-incremental'], options: { cwd: root } } };
        check.taskStarted(rebuild);
        await check.taskEnded(rebuild, 0);
        expect(await check.skip(rebuild)).toBe(false);
        expect(await check.skip({ ...buildTask(), execution: { process: 'dotnet', args: ['clean', 'App/App.csproj'], options: { cwd: root } } })).toBe(false);
    });

    test('a restore of the C# extension the build waited for (it rewrote obj/project.assets.json): the next Build is skipped', async () => {
        const assets = write('App/obj/project.assets.json', '{}');
        check.taskStarted(buildTask());
        await check.taskEnded(buildTask(), 0);
        const later = (Date.now() + 10_000) / 1000;
        fs.utimesSync(path.join(root, 'App/Program.cs'), later, later);
        // The check reads the inputs, then the build waits while the C# extension restores and writes the assets file
        env.restore = () => {
            const restored = (Date.now() + 20_000) / 1000;
            fs.utimesSync(assets, restored, restored);
        };
        const runs = async () => {
            await check.runBuild(buildTask());
            check.taskStarted(buildTask());
            await check.taskEnded(buildTask(), 0);
        };
        await runs();
        expect(env.ranTasks).toHaveLength(1);
        env.restore = undefined;
        await check.runBuild(buildTask());
        expect(env.ranTasks).toHaveLength(1);
        expect(env.statusBar).toEqual(['Build skipped: App is up to date']);
    });
});
