// The activation's workspace watchers (src/activation/watchers.ts): what a change of a solution or project file, a launchSettings.json or
// a Directory.*.props/targets sets off. They were closures in activate(), reachable only through a real file watcher (finding 10).
const mockWatchers: { glob: string; listeners: Record<string, (uri: unknown) => unknown> }[] = [];
vi.mock('vscode', () => ({
    workspace: {
        createFileSystemWatcher: (glob: string) => {
            const watcher = { glob, listeners: {} as Record<string, (uri: unknown) => unknown>, dispose: vi.fn() };
            const on = (name: string) => (listener: (uri: unknown) => unknown, _this: unknown, disposables: unknown[]) => {
                watcher.listeners[name] = listener;
                const disposable = { dispose: vi.fn() };
                disposables.push(disposable);
                return disposable;
            };
            mockWatchers.push(watcher);
            return { ...watcher, onDidCreate: on('created'), onDidChange: on('changed'), onDidDelete: on('deleted') };
        },
    },
}));

import { describe, expect, it, vi, type Mock } from "vitest";

import { buildPropsChanged, launchSettingsChanged, registerWatchers, solutionOrProjectFileChanged, WatcherDeps } from '../../../activation/watchers';

const uri = (fsPath: string) => (({
    fsPath
}) as never);

function fakeDeps(overrides: Partial<WatcherDeps> = {}): WatcherDeps & Record<string, Mock> {
    return {
        rootOf: vi.fn(() => '/repo'),
        refreshTree: vi.fn(),
        refreshStatusBar: vi.fn(),
        updateDotnetContext: vi.fn(async () => undefined),
        solutionFileChanged: vi.fn(),
        testProjectFilesChanged: vi.fn(),
        startupProfilesChanged: vi.fn(async () => false),
        startup: vi.fn(() => ({ projectPath: '/repo/Web/Web.csproj', profileCompound: false })),
        invalidateStartup: vi.fn(async () => undefined),
        startupFilesChanged: vi.fn(),
        isOwnWrite: vi.fn(() => false),
        reevaluateProjectsUsing: vi.fn(async () => undefined),
        reevaluateAllProjects: vi.fn(async () => undefined),
        ...overrides,
    } as unknown as WatcherDeps & Record<string, Mock>;
}

describe('Directory.Build.props/targets and Directory.Packages.props', () => {
    it('Directory.Packages.props: only the projects it applies to are evaluated again (#59)', async () => {
        const deps = fakeDeps();
        await buildPropsChanged(uri('/repo/Directory.Packages.props'), deps);
        expect(deps.reevaluateProjectsUsing).toHaveBeenCalledWith(['/repo/Directory.Packages.props']);
        expect(deps.reevaluateAllProjects).not.toHaveBeenCalled();
        expect(deps.testProjectFilesChanged).toHaveBeenCalledWith(['/repo/Directory.Packages.props']);
    });

    it.each(['Directory.Build.props', 'Directory.Build.targets'])('%s: every project is evaluated again', async name => {
        const deps = fakeDeps();
        await buildPropsChanged(uri(`/repo/src/${name}`), deps);
        expect(deps.reevaluateAllProjects).toHaveBeenCalledTimes(1);
        expect(deps.reevaluateProjectsUsing).not.toHaveBeenCalled();
    });

    it("a version the NuGet manager wrote: the Test Explorer looks again, the projects are left to the manager's restore", async () => {
        const deps = fakeDeps({ isOwnWrite: vi.fn(() => true) });
        await buildPropsChanged(uri('/repo/Directory.Packages.props'), deps);
        expect(deps.testProjectFilesChanged).toHaveBeenCalled();
        expect(deps.reevaluateProjectsUsing).not.toHaveBeenCalled();
        expect(deps.reevaluateAllProjects).not.toHaveBeenCalled();
    });

    it('a file in obj or bin below the workspace folder is not a change of the projects', async () => {
        const deps = fakeDeps();
        await buildPropsChanged(uri('/repo/App/obj/Directory.Build.props'), deps);
        expect(deps.testProjectFilesChanged).not.toHaveBeenCalled();
        expect(deps.reevaluateAllProjects).not.toHaveBeenCalled();
    });
});

describe('launchSettings.json', () => {
    it("the startup project's: the startup configuration is written again, then the tree and the status bar show it", async () => {
        const order: string[] = [];
        const deps = fakeDeps({
            invalidateStartup: vi.fn(async () => { order.push('startup'); }),
            refreshTree: vi.fn(() => { order.push('tree'); }),
            refreshStatusBar: vi.fn(() => { order.push('status bar'); }),
        });
        await launchSettingsChanged(uri('/repo/Web/Properties/launchSettings.json'), deps);
        expect(order).toEqual(['startup', 'tree', 'status bar']);
    });

    it("another project's: only the tree and the status bar (its Set Launch Profile...)", async () => {
        const deps = fakeDeps();
        await launchSettingsChanged(uri('/repo/Api/Properties/launchSettings.json'), deps);
        expect(deps.invalidateStartup).not.toHaveBeenCalled();
        expect(deps.refreshTree).toHaveBeenCalled();
        expect(deps.refreshStatusBar).toHaveBeenCalled();
    });

    it("another project's while a startup profile starts several projects: written again too", async () => {
        const deps = fakeDeps({ startup: vi.fn(() => ({ projectPath: null, profileCompound: true })) });
        await launchSettingsChanged(uri('/repo/Api/Properties/launchSettings.json'), deps);
        expect(deps.invalidateStartup).toHaveBeenCalledWith('launchSettings.json');
    });
});

describe('solution and project files', () => {
    it('a new one turns the .NET features on, goes to the Solution Explorer and the Test Explorer', async () => {
        const deps = fakeDeps();
        solutionOrProjectFileChanged(uri('/repo/Lib/Lib.csproj'), 'created', deps);
        expect(deps.updateDotnetContext).toHaveBeenCalled();
        expect(deps.solutionFileChanged).toHaveBeenCalledWith('/repo/Lib/Lib.csproj', 'created');
        expect(deps.testProjectFilesChanged).toHaveBeenCalledWith(['/repo/Lib/Lib.csproj']);
    });

    it('a changed one does not ask for .NET files again', () => {
        const deps = fakeDeps();
        solutionOrProjectFileChanged(uri('/repo/Lib/Lib.csproj'), 'changed', deps);
        expect(deps.updateDotnetContext).not.toHaveBeenCalled();
    });

    it('the startup profiles (.slnLaunch): the tree shows the change', async () => {
        let changed!: () => void;
        const done = new Promise<void>(resolve => { changed = resolve; });
        const deps = fakeDeps({ startupProfilesChanged: vi.fn(async () => true), refreshTree: vi.fn(() => changed()) });
        solutionOrProjectFileChanged(uri('/repo/App.slnLaunch'), 'changed', deps);
        await done;
        expect(deps.refreshTree).toHaveBeenCalledTimes(1);
    });

    // Configure Startup Projects... writes the profile into App.slnLaunch.user; the ".user" files the watcher skips (leftovers by
    // their extension) hid its deletion, and F5 kept starting the deleted profile's projects (Visual Studio goes back to the single
    // startup project)
    it.each(['created', 'changed', 'deleted'] as const)('the per-user startup profiles (.slnLaunch.user) %s: the startup state follows', changeType => {
        const deps = fakeDeps();
        solutionOrProjectFileChanged(uri('/repo/App.slnLaunch.user'), changeType, deps);
        expect(deps.startupProfilesChanged).toHaveBeenCalledWith('/repo/App.slnLaunch.user');
        // not a solution or project file
        expect(deps.solutionFileChanged).not.toHaveBeenCalled();
        expect(deps.testProjectFilesChanged).not.toHaveBeenCalled();
    });

    it('another .user file next to the solution is still skipped', () => {
        const deps = fakeDeps();
        solutionOrProjectFileChanged(uri('/repo/App.sln.user'), 'changed', deps);
        expect(deps.startupProfilesChanged).not.toHaveBeenCalled();
        expect(deps.solutionFileChanged).not.toHaveBeenCalled();
    });
});

describe('registerWatchers', () => {
    it('watches the five kinds of files; the watchers and their listeners are released with the extension', async () => {
        const subscriptions: { dispose(): void }[] = [];
        const deps = fakeDeps();
        registerWatchers(subscriptions, deps);
        expect(mockWatchers.map(watcher => watcher.glob)).toEqual([
            '**/*.[sS][lL][nN]*', '**/*.*[pP][rR][oO][jJ]', '**/Properties/launchSettings.json', '**/Directory.{Build.props,Build.targets,Packages.props}',
            '**/.vscode/{launch,tasks}.json',
        ]);
        // each watcher and its three listeners
        expect(subscriptions).toHaveLength(20);
        await mockWatchers[3].listeners.changed(uri('/repo/Directory.Build.props'));
        expect(deps.reevaluateAllProjects).toHaveBeenCalled();
        // launch.json or tasks.json: the startup state reads them again
        await mockWatchers[4].listeners.changed(uri('/repo/.vscode/launch.json'));
        expect(deps.startupFilesChanged).toHaveBeenCalled();
    });
});
