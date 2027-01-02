// The Configure Startup Projects tab on the host: what its messages change (single startup project, profiles) and the state it sends
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";


import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    reveal: Mock;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockShowInformationMessage = vi.fn();
const mockListeners: Record<string, Listener[]> = {};
const mockOn = (name: string) => (listener: Listener) => {
    (mockListeners[name] ??= []).push(listener);
    return { dispose: () => { mockListeners[name] = mockListeners[name].filter(entry => entry !== listener); } };
};
const fire = (name: string) => [...(mockListeners[name] ?? [])].forEach(listener => listener(undefined));
const listening = (name: string) => (mockListeners[name] ?? []).length;
const mockWatched: string[] = [];

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                title,
                posted: [] as any[],
                reveal: vi.fn(),
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => disposed.forEach(listener => listener(undefined)),
            };
            mockPanels.push(panel);
            return panel;
        },
        showInformationMessage: (...args: unknown[]) => mockShowInformationMessage(...args),
    },
    workspace: {
        createFileSystemWatcher: (pattern: string | { base: string; pattern: string }) => {
            const file = typeof pattern === 'string' ? pattern : `${pattern.base}/${pattern.pattern}`;
            mockWatched.push(file);
            return {
                onDidCreate: mockOn(`create:${file}`),
                onDidChange: mockOn(`change:${file}`),
                onDidDelete: mockOn(`delete:${file}`),
                dispose: () => { mockWatched.splice(mockWatched.indexOf(file), 1); },
            };
        },
    },
    RelativePattern: class { constructor(readonly base: string, readonly pattern: string) { } },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}) },
}));
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
let mockSolution: any;
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolution,
        onDidChangeActiveSolution: (listener: Listener) => mockOn('activeSolution')(listener),
    },
}));
const mockStartupProject: { path?: string } = {};
vi.mock('../../../../services/debug/launch/launchProfiles', () => ({
    launchProfileNames: (project: string) => project.endsWith('Web.csproj') ? ['https', 'http'] : [],
}));
vi.mock('../../../../services/debug/startupState', () => ({
    startupState: { project: () => mockStartupProject.path ?? null, invalidate: (reason: string) => mockInvalidateStartup(reason) },
}));
const mockUnloaded = new Set<string>();
vi.mock('../../../../services/solution/unloadedProjects', () => ({ UnloadedProjects: { isUnloaded: (_sln: string, project: string) => mockUnloaded.has(project) } }));

/** The two profile files in memory, and what the startup choice (workspace state) holds */
const mockFiles: Record<'shared' | 'user', { profiles: any[]; error?: string }> = { shared: { profiles: [] }, user: { profiles: [] } };
const mockChoice: { active?: { name: string; source: 'shared' | 'user' }; remembered?: string } = {};
const mockChooseSingle = vi.fn(async () => { mockChoice.active = undefined; });
const mockChooseProfile = vi.fn(async (_sln: string, active: { name: string; source: 'shared' | 'user' }) => { mockChoice.active = active; });
const mockWrites: Array<{ source: string; names: string[] }> = [];
vi.mock('../../../../services/debug/startupProfiles/startupChoice', () => ({
    readStartupProfiles: (solutionPath: string) => {
        const base = solutionPath.replace(/\.slnx?$/, '');
        return {
            shared: { path: `${base}.slnLaunch`, exists: true, ...mockFiles.shared },
            user: { path: `${base}.slnLaunch.user`, exists: true, ...mockFiles.user },
        };
    },
    writeStartupProfiles: (_sln: string, source: 'shared' | 'user', profiles: any[]) => {
        mockWrites.push({ source, names: profiles.map(profile => profile.name) });
        mockFiles[source] = { profiles };
    },
    StartupChoice: {
        onDidChange: (listener: Listener) => mockOn('choice')(listener),
        resolve: () => {
            const active = mockChoice.active;
            const profile = active && mockFiles[active.source].profiles.find(candidate => candidate.name === active.name);
            return profile ? { kind: 'profile', profile, source: active!.source } : { kind: 'single' };
        },
        rememberedSingle: () => mockChoice.remembered ? { projectPath: mockChoice.remembered } : undefined,
        profileRef: () => mockChoice.active,
        chooseSingle: (...args: unknown[]) => (mockChooseSingle as any)(...args),
        chooseProfile: (...args: unknown[]) => (mockChooseProfile as any)(...args),
    },
}));
const mockSetStartupProject = vi.fn(async (_solution: unknown, _project: string) => undefined);
vi.mock('../../../../services/debug/startupProject', () => ({ setStartupProject: (solution: unknown, project: string) => mockSetStartupProject(solution, project) }));
const mockInvalidateStartup = vi.fn(async (_reason: string) => undefined);
vi.mock('../../../../services/debug/startupProfiles/startProfile', () => ({
    currentSingle: () => ({ projectPath: 'single' }),
}));

import { waitFor } from '@testing-library/react';
import { StartupProjectsPanel } from '../../../../webview/providers/StartupProjectsPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {} } as never;

const ROOT = path.resolve('/repo');
/** The projects' launch profiles (the Launch profile column) */
const LAUNCH_SETTINGS = '**/Properties/launchSettings.json';

function fakeSolution(name: string) {
    const solutionPath = path.join(ROOT, `${name}.sln`);
    return {
        solutionPath,
        configurationProjects: [{ path: 'Web/Web.csproj' }, { path: 'Lib/Lib.csproj' }, { path: 'Worker/Worker.csproj' }],
        getProject: (absolute: string) => ({ kind: 'dotnet', isExecutable: !absolute.endsWith('Lib.csproj') }),
        setStartupProject: vi.fn(async () => undefined),
        onDidChange: (listener: Listener) => mockOn(`solution:${name}`)(listener),
    };
}
const profile = (name: string, projects: Array<[string, string, string?]>) => ({
    name, extra: {}, projects: projects.map(([projectPath, action, debugTarget]) => ({ path: projectPath, action, extra: debugTarget ? { DebugTarget: debugTarget } : {} })),
});

const panel = () => mockPanels[mockPanels.length - 1];
const lastState = () => [...panel().posted].reverse().find(message => message.type === 'state')?.state;
/** The types of the messages the panel sent */
const types = () => panel().posted.map(message => message.type);

beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
beforeEach(() => {
    mockSolution = fakeSolution('Shop');
    mockFiles.shared = { profiles: [] };
    mockFiles.user = { profiles: [] };
    mockChoice.active = undefined;
    mockChoice.remembered = undefined;
    mockStartupProject.path = undefined;
    mockUnloaded.clear();
    mockWrites.length = 0;
    vi.clearAllMocks();
});
afterEach(() => {
    mockPanels.forEach(open => open.dispose());
    mockPanels.length = 0;
});

describe('Configure Startup Projects tab', () => {
    it('asks to open a solution first', () => {
        mockSolution = undefined;
        StartupProjectsPanel.show(ctx);
        expect(mockPanels).toHaveLength(0);
        expect(mockShowInformationMessage).toHaveBeenCalledWith('Open a solution to configure its startup projects.');
    });


    it('opens once, and shows the open tab again', () => {
        StartupProjectsPanel.show(ctx);
        StartupProjectsPanel.show(ctx);
        expect(mockPanels).toHaveLength(1);
        expect(panel().title).toBe('Configure Startup Projects');
        expect(panel().reveal).toHaveBeenCalledTimes(1);
    });

    it('lists the projects with their launch profiles, and offers every loaded one as single startup project, a library too (#135)', async () => {
        mockUnloaded.add(path.join(ROOT, 'Worker', 'Worker.csproj'));
        mockStartupProject.path = path.join(ROOT, 'Web', 'Web.csproj');
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'ready' });
        expect(lastState()).toEqual({
            projects: [
                { path: 'Web/Web.csproj', name: 'Web', launchProfiles: ['https', 'http'], unloaded: false },
                { path: 'Lib/Lib.csproj', name: 'Lib', launchProfiles: [], unloaded: false },
                { path: 'Worker/Worker.csproj', name: 'Worker', launchProfiles: [], unloaded: true },
            ],
            startable: ['Web/Web.csproj', 'Lib/Lib.csproj'],
            singleProject: 'Web/Web.csproj',
            active: undefined,
            profiles: [],
            unreadable: [],
        });
    });

    it('shows the remembered single startup project while a profile is active, and the profiles of both files', async () => {
        mockFiles.shared = { profiles: [profile('Both', [['Web/Web.csproj', 'Start', 'https'], ['Worker/Worker.csproj', 'StartWithoutDebugging']])] };
        mockFiles.user = { profiles: [profile('Mine', [['Web/Web.csproj', 'Start']])] };
        mockChoice.active = { name: 'Both', source: 'shared' };
        mockChoice.remembered = path.join(ROOT, 'Worker', 'Worker.csproj');
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'ready' });
        const state = lastState();
        expect(state.singleProject).toBe('Worker/Worker.csproj');
        expect(state.active).toEqual({ name: 'Both', shared: true });
        expect(state.profiles).toEqual([
            { name: 'Both', shared: true, projects: [{ path: 'Web/Web.csproj', action: 'Start', launchProfile: 'https' }, { path: 'Worker/Worker.csproj', action: 'StartWithoutDebugging' }] },
            { name: 'Mine', shared: false, projects: [{ path: 'Web/Web.csproj', action: 'Start' }] },
        ]);
    });

    it('says which profile file cannot be read', async () => {
        mockFiles.user = { profiles: [], error: 'Unexpected token' };
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'ready' });
        expect(lastState().unreadable).toEqual(['Shop.slnLaunch.user cannot be read: Unexpected token']);
    });

    it('goes back to the single startup project', async () => {
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'useSingle' });
        expect(mockChooseSingle).toHaveBeenCalledWith(mockSolution.solutionPath);
    });

    it('sets the single startup project like "Set as Startup Project"', async () => {
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'setSingle', project: 'Web/Web.csproj' });
        expect(mockSetStartupProject).toHaveBeenCalledWith(mockSolution, path.join(ROOT, 'Web', 'Web.csproj'));
        expect(lastState()).toBeDefined();
    });

    it('writes an applied profile, makes it active and refreshes the launches', async () => {
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'applyProfile', profile: { name: ' Both ', shared: true, projects: [{ path: 'Web/Web.csproj', action: 'Start' }] } });
        expect(mockWrites).toEqual([{ source: 'shared', names: ['Both'] }]);
        expect(mockChooseProfile).toHaveBeenCalledWith(mockSolution.solutionPath, { name: 'Both', source: 'shared' }, { projectPath: 'single' });
        expect(mockInvalidateStartup).toHaveBeenCalledWith('startup projects');
        expect(lastState().active).toEqual({ name: 'Both', shared: true });
    });

    it('writes nothing and shows the error for a profile without a name', async () => {
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'applyProfile', profile: { name: ' ', shared: false, projects: [] } });
        expect(mockWrites).toEqual([]);
        expect(panel().posted).toEqual([{ type: 'error', message: 'Give the profile a name.' }]);
    });

    it('goes back to the single startup project when the active profile is deleted', async () => {
        mockFiles.user = { profiles: [profile('Mine', [['Web/Web.csproj', 'Start']])] };
        mockChoice.active = { name: 'Mine', source: 'user' };
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'deleteProfile', name: 'Mine', shared: false });
        expect(mockWrites).toEqual([{ source: 'user', names: [] }]);
        expect(mockChooseSingle).toHaveBeenCalled();
        expect(lastState().active).toBeUndefined();
    });

    it('keeps the active profile when another one is deleted', async () => {
        mockFiles.shared = { profiles: [profile('Mine', [['Web/Web.csproj', 'Start']])] };
        mockFiles.user = { profiles: [profile('Mine', [['Web/Web.csproj', 'Start']])] };
        mockChoice.active = { name: 'Mine', source: 'user' };
        StartupProjectsPanel.show(ctx);
        await panel().receive({ type: 'deleteProfile', name: 'Mine', shared: true });
        expect(mockWrites).toEqual([{ source: 'shared', names: [] }]);
        expect(mockChooseSingle).not.toHaveBeenCalled();
        expect(lastState().active).toEqual({ name: 'Mine', shared: false });
    });

    it('reports that no solution is open when it was closed meanwhile', async () => {
        StartupProjectsPanel.show(ctx);
        mockSolution = undefined;
        await panel().receive({ type: 'ready' });
        expect(panel().posted).toEqual([{ type: 'error', message: 'No solution is open.' }]);
    });

    it('refreshes when the solution, its profile files or the startup choice change', async () => {
        StartupProjectsPanel.show(ctx);
        expect(mockWatched).toEqual([`${ROOT}/Shop.slnLaunch*`, LAUNCH_SETTINGS]);
        fire('solution:Shop');
        fire(`create:${ROOT}/Shop.slnLaunch*`);
        fire(`change:${ROOT}/Shop.slnLaunch*`);
        fire(`delete:${ROOT}/Shop.slnLaunch*`);
        fire('choice');
        await waitFor(() => expect(types()).toEqual(['state', 'state', 'state', 'state', 'state']));
    });

    // The Launch profile column lists each project's profiles: a profile added to launchSettings.json (by hand, by Visual Studio on
    // another machine, by a pull) shows in the open tab
    it.each(['create', 'change', 'delete'])("refreshes when a project's launchSettings.json is %sd", async event => {
        StartupProjectsPanel.show(ctx);
        fire(`${event}:${LAUNCH_SETTINGS}`);
        await waitFor(() => expect(types()).toEqual(['state']));
    });

    it('sends the state once for a burst of solution changes (a branch switch: one per file of the open folders)', async () => {
        StartupProjectsPanel.show(ctx);
        for (let i = 0; i < 500; i++) {
            fire('solution:Shop');
        }
        await waitFor(() => expect(types()).toEqual(['state']));
        await new Promise(resolve => setTimeout(resolve, 150)); // deliberate: longer than the 100 ms debounce; checks that no second state follows
        expect(types()).toEqual(['state']);
    });

    it('follows a solution opened instead, and stops watching the old one', async () => {
        StartupProjectsPanel.show(ctx);
        mockSolution = fakeSolution('Other');
        fire('activeSolution');
        await waitFor(() => {
            expect(mockWatched).toEqual([`${ROOT}/Other.slnLaunch*`, LAUNCH_SETTINGS]);
            expect(listening('solution:Shop')).toBe(0);
            expect(listening('solution:Other')).toBe(1);
            expect(types()).toEqual(['state']);
        });
    });

    it('sends nothing when the solution is closed, and stops listening when the tab is closed', async () => {
        StartupProjectsPanel.show(ctx);
        mockSolution = undefined;
        fire('activeSolution');
        await waitFor(() => expect(mockWatched).toEqual([]));
        expect(panel().posted).toEqual([]);
        panel().dispose();
        expect(listening('choice')).toBe(0);
        expect(listening('activeSolution')).toBe(0);
    });
});
