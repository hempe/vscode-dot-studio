type Listener<T = any> = (value: T) => void;

/** Emitters by name, so the tests can fire what VS Code would */
const listeners: Record<string, Listener[]> = {};
const on = (name: string) => (listener: Listener) => {
    (listeners[name] ??= []).push(listener);
    return { dispose: () => { listeners[name] = listeners[name].filter(entry => entry !== listener); } };
};
const fire = (name: string, value?: unknown) => [...(listeners[name] ?? [])].forEach(listener => listener(value));

interface FakePanel {
    title: string;
    closed: boolean;
    reveal: jest.Mock;
    posted: any[];
    receive(request: unknown): void;
    dispose(): void;
}
const panels: FakePanel[] = [];
const watched: string[] = [];

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                title,
                closed: false,
                reveal: vi.fn(),
                posted: [] as any[],
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: (request: unknown) => received.forEach(listener => listener(request)),
                dispose: () => {
                    if (!panel.closed) {
                        panel.closed = true;
                        disposed.forEach(listener => listener(undefined));
                    }
                },
            };
            panels.push(panel);
            return panel;
        },
        showTextDocument: vi.fn(async () => ({ revealRange: vi.fn() })),
        showInformationMessage: vi.fn(),
        showQuickPick: vi.fn(),
        activeTextEditor: undefined,
    },
    workspace: {
        createFileSystemWatcher: (pattern: { base: string; pattern: string }) => {
            const file = `${pattern.base}/${pattern.pattern}`;
            watched.push(file);
            return {
                onDidChange: on(`change:${file}`),
                onDidCreate: on(`create:${file}`),
                onDidDelete: on(`delete:${file}`),
                dispose: () => { watched.splice(watched.indexOf(file), 1); },
            };
        },
        onDidSaveTextDocument: on('save'),
        onDidChangeTextDocument: on('edit'),
        openTextDocument: vi.fn(async (file: string) => ({ uri: { fsPath: file } })),
    },
    RelativePattern: class { constructor(readonly base: string, readonly pattern: string) { } },
    Range: class { constructor(readonly startLine: number, readonly startCharacter: number, readonly endLine: number, readonly endCharacter: number) { } },
    Selection: class { constructor(readonly anchorLine: number, readonly anchorCharacter: number, readonly activeLine: number, readonly activeCharacter: number) { } },
    TextEditorRevealType: { InCenter: 2 },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
vi.mock('../../../../services/build/buildConfiguration', () => ({ BuildConfiguration: { active: 'Debug', onDidChange: (listener: Listener) => on('configuration')(listener) } }));
const ownFiles = new Set<string>();
vi.mock('../../../../services/shared/ownWrites', () => ({ OwnWrites: { isOwn: (file: string) => ownFiles.has(file) } }));
/** The active solution: its projects, and `solutionChange:<path>` fires its onDidChange */
let mockSolution: { solutionPath: string; projects: Map<string, unknown>; onDidChange(listener: Listener): { dispose(): void } } | undefined;
const solutionOf = (solutionPath: string, projects: string[]) =>
    ({ solutionPath, projects: new Map(projects.map(project => [project, {}])), onDidChange: on(`solutionChange:${solutionPath}`) });
/** SolutionService.switching: another solution is being opened in place of the active one */
let mockSwitching = false;
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolution,
        onDidChangeActiveSolution: (listener: Listener) => on('activeSolution')(listener),
        get switching() { return mockSwitching; },
    },
}));
vi.mock('../../../../services/solution/unloadedProjects', () => ({ UnloadedProjects: { isUnloaded: () => false } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from 'vscode';
import { waitFor } from '@testing-library/react';
import { ProjectPropertiesPanel } from '../../../../webview/providers/ProjectPropertiesPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {} } as never;
import type { ProjectPropertiesState } from '../../../../types/projectProperties';

const state = (projectPath: string, evaluation: ProjectPropertiesState['evaluation']): ProjectPropertiesState => ({
    projectName: 'App', projectPath, launchSettingsPath: '/repo/App/Properties/launchSettings.json', configuration: 'Debug', properties: [], frameworks: [], evaluation, profiles: [], buildEvents: { pre: { command: '', form: 'none' }, post: { command: '', form: 'none' } },
});

/** A service whose read() answers 'pending' and evaluate() 'done' */
function fakeService(projectPath: string) {
    return {
        projectPath,
        launchSettingsPath: '/repo/App/Properties/launchSettings.json',
        originFiles: vi.fn(() => ['/repo/Directory.Build.props']),
        read: vi.fn(async () => state(projectPath, 'pending')),
        evaluate: vi.fn(async () => state(projectPath, 'done')),
        selectFramework: vi.fn(async () => state(projectPath, 'done')),
        invalidate: vi.fn(),
        setProperty: vi.fn(async () => ({ ok: true })),
        overrideProperty: vi.fn(async () => ({ ok: true })),
        clearProperty: vi.fn(async () => ({ ok: false, message: 'A project needs a target framework.' })),
        addProfile: vi.fn(async () => ({ ok: true })),
        renameProfile: vi.fn(async () => ({ ok: true })),
        duplicateProfile: vi.fn(async () => ({ ok: true })),
        deleteProfile: vi.fn(async () => ({ ok: true })),
        setProfileFields: vi.fn(async () => ({ ok: true })),
    };
}

const states = (panel: FakePanel) => panel.posted.filter(message => message.type === 'state').map(message => message.state.evaluation);

describe('ProjectPropertiesPanel', () => {
    const project = '/repo/App/App.csproj';
    let services: Map<string, ReturnType<typeof fakeService>>;

    beforeEach(() => {
        panels.splice(0).forEach(panel => panel.dispose());
        mockSolution = undefined;
        mockSwitching = false;
        ProjectPropertiesPanel.evaluationDelay = 0;
        ownFiles.clear();
        services = new Map();
        ProjectPropertiesPanel.createService = (projectPath: string) => {
            const service = fakeService(projectPath);
            services.set(projectPath, service);
            return service as never;
        };
    });

    it('opens one tab per project, titled with its name, and reveals it when shown again', () => {
        ProjectPropertiesPanel.show(ctx, project);
        ProjectPropertiesPanel.show(ctx, project);
        expect(panels).toHaveLength(1);
        expect(panels[0].title).toBe('App Properties');
        expect(panels[0].reveal).toHaveBeenCalledTimes(1);

        ProjectPropertiesPanel.show(ctx, '/repo/Lib/Lib.csproj');
        expect(panels).toHaveLength(2);
        expect(panels[1].title).toBe('Lib Properties');
    });

    it('opens a new tab after the old one was closed', () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].dispose();
        ProjectPropertiesPanel.show(ctx, project);
        expect(panels).toHaveLength(2);
    });

    it('answers ready with the state from the files, then with the evaluated one', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].receive({ type: 'ready' });
        await waitFor(() => expect(states(panels[0])).toEqual(['pending', 'done']));
    });

    it('posts a new state when the project file changes on disk, not when the change is its own write', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        const service = services.get(project)!;
        fire(`change:${project}`);
        await waitFor(() => {
            expect(service.invalidate).toHaveBeenCalledTimes(1);
            expect(states(panels[0])).toEqual(['pending', 'done']);
        });

        ownFiles.add(project);
        fire(`change:${project}`);
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: checks that its own write invalidates nothing
        expect(service.invalidate).toHaveBeenCalledTimes(1);
    });

    it('watches launchSettings.json and the files the values come from', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].receive({ type: 'ready' });
        await waitFor(() => expect(watched).toEqual(expect.arrayContaining([project, '/repo/App/Properties/launchSettings.json', '/repo/Directory.Build.props'])));

        fire('change:/repo/Directory.Build.props');
        await waitFor(() => expect(services.get(project)!.invalidate).toHaveBeenCalled());
    });

    it('evaluates again when the configuration changes', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        fire('configuration', 'Release');
        await waitFor(() => expect(states(panels[0])).toEqual(['pending', 'done']));
    });

    it('shows the unsaved state while the project file is edited and evaluates again on save', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        const service = services.get(project)!;
        fire('edit', { document: { uri: { fsPath: '/repo/Other.cs' } } });
        fire('edit', { document: { uri: { fsPath: project } } });
        await waitFor(() => expect(service.read).toHaveBeenCalledTimes(1));

        fire('save', { uri: { fsPath: project } });
        await waitFor(() => {
            expect(service.invalidate).toHaveBeenCalledTimes(1);
            expect(service.evaluate).toHaveBeenCalledTimes(1);
        });
    });

    it('writes a property, answers with writeResult under its tag and posts the new state', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].receive({ type: 'setProperty', tag: 'Nullable', value: 'enable' });
        await waitFor(() => {
            expect(services.get(project)!.setProperty).toHaveBeenCalledWith('Nullable', 'enable');
            expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'Nullable', ok: true });
            expect(states(panels[0])).toContain('done');
        });
    });

    it('answers a refused write with its message, and a profile request under profile:<name>', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].receive({ type: 'clearProperty', tag: 'TargetFramework' });
        panels[0].receive({ type: 'renameProfile', name: 'https', newName: 'web' });
        await waitFor(() => {
            expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'TargetFramework', ok: false, message: 'A project needs a target framework.' });
            expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'profile:https', ok: true });
        });
    });

    it('answers an error thrown by the service instead of letting it escape', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        services.get(project)!.setProperty.mockRejectedValueOnce(new Error('disk full'));
        panels[0].receive({ type: 'setProperty', tag: 'Nullable', value: 'enable' });
        await waitFor(() => expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'Nullable', ok: false, message: 'disk full' }));
    });

    it('opens a file at the 0-based line', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].receive({ type: 'openFile', file: '/repo/Directory.Build.props', line: 4 });
        await waitFor(() => expect(vscode.window.showTextDocument).toHaveBeenCalled());
        expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith('/repo/Directory.Build.props');
        const calls = (vscode.window.showTextDocument as jest.Mock).mock.calls;
        const options = calls[calls.length - 1][1];
        expect(options.selection).toEqual(expect.objectContaining({ startLine: 4, endLine: 4 }));
    });

    it('stops listening when the tab is closed', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        panels[0].dispose();
        fire('configuration', 'Release');
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: checks that a closed tab gets nothing
        expect(states(panels[0])).toEqual([]);
        expect(watched).toEqual([]);
    });

    it('asks MSBuild once for a save, which VS Code reports both as a save and as a file change', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        const service = services.get(project)!;
        fire('save', { uri: { fsPath: project } });
        fire(`change:${project}`);
        await waitFor(() => {
            expect(service.evaluate).toHaveBeenCalledTimes(1);
            expect(states(panels[0])).toContain('done');
        });
    });

    it('shows unsaved edits of launchSettings.json at once (the profiles are read from the editor)', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        const service = services.get(project)!;
        fire('edit', { document: { uri: { fsPath: '/repo/App/Properties/launchSettings.json' } } });
        await waitFor(() => {
            expect(service.read).toHaveBeenCalledTimes(1);
            expect(service.invalidate).not.toHaveBeenCalled();
            expect(service.evaluate).not.toHaveBeenCalled();
        });
    });

    it('shows another framework at once from the files (values locked), then as MSBuild evaluated it', async () => {
        ProjectPropertiesPanel.show(ctx, project);
        const service = services.get(project)!;
        panels[0].receive({ type: 'selectFramework', framework: 'net10.0' });
        await waitFor(() => {
            expect(service.selectFramework).toHaveBeenCalledWith('net10.0');
            expect(states(panels[0])).toEqual(['pending', 'done']);
        });
    });

    describe('follows the solution', () => {
        beforeEach(() => { mockSolution = solutionOf('/repo/App.sln', [project]); });

        it('closes the tab when the solution is closed', () => {
            ProjectPropertiesPanel.show(ctx, project);
            mockSolution = undefined;
            fire('activeSolution');
            expect(panels[0].closed).toBe(true);
        });

        it('closes the tab when another solution without the project is opened, keeps it when the project is in it', () => {
            ProjectPropertiesPanel.show(ctx, project);
            ProjectPropertiesPanel.show(ctx, '/repo/Lib/Lib.csproj');
            mockSolution = solutionOf('/repo/Other.sln', [project]);
            fire('activeSolution');
            expect(panels.map(panel => panel.closed)).toEqual([false, true]);
        });

        // Open Solution disposes the old solution (no active solution) before the new one is loaded
        it('keeps the tab of a project in the solution opened in place of the active one, through the moment without a solution', () => {
            ProjectPropertiesPanel.show(ctx, project);
            ProjectPropertiesPanel.show(ctx, '/repo/Lib/Lib.csproj');
            mockSwitching = true;
            mockSolution = undefined;
            fire('activeSolution');
            expect(panels.map(panel => panel.closed)).toEqual([false, false]);
            mockSwitching = false;
            mockSolution = solutionOf('/repo/Other.sln', [project]);
            fire('activeSolution');
            expect(panels.map(panel => panel.closed)).toEqual([false, true]);
        });

        it('closes the tab when the solution opened in place of the active one does not load', () => {
            ProjectPropertiesPanel.show(ctx, project);
            mockSwitching = true;
            mockSolution = undefined;
            fire('activeSolution');
            expect(panels[0].closed).toBe(false);
            mockSwitching = false;
            fire('activeSolution');
            expect(panels[0].closed).toBe(true);
        });

        it('closes the tab when the project is removed from the solution', () => {
            ProjectPropertiesPanel.show(ctx, project);
            fire('solutionChange:/repo/App.sln');
            expect(panels[0].closed).toBe(false);
            mockSolution!.projects.delete(project);
            fire('solutionChange:/repo/App.sln');
            expect(panels[0].closed).toBe(true);
        });

        it('listens to the solution opened later, not to the one before', () => {
            ProjectPropertiesPanel.show(ctx, project);
            const first = mockSolution!;
            mockSolution = solutionOf('/repo/Other.sln', [project]);
            fire('activeSolution');
            first.projects.clear();
            fire('solutionChange:/repo/App.sln');
            expect(panels[0].closed).toBe(false);
            mockSolution.projects.clear();
            fire('solutionChange:/repo/Other.sln');
            expect(panels[0].closed).toBe(true);
        });
    });
    describe('the palette command, Project Properties', () => {
        const editor = (file: string) => { (vscode.window as any).activeTextEditor = { document: { uri: { scheme: 'file', fsPath: file } } }; };
        afterEach(() => { (vscode.window as any).activeTextEditor = undefined; (vscode.window.showQuickPick as jest.Mock).mockReset(); });

        it('opens nothing for a file of a SQL or JavaScript project: Properties is for .NET projects only', async () => {
            mockSolution = solutionOf('/repo/App.sln', [project, '/repo/Db/Db.sqlproj', '/repo/web.client/web.client.esproj']);
            editor('/repo/Db/Tables/Customer.sql');
            await ProjectPropertiesPanel.showForActiveEditorOrPick(ctx);
            expect(panels).toHaveLength(0);
            const offered = (vscode.window.showQuickPick as jest.Mock).mock.calls[0][0].map((item: { project: string }) => item.project);
            expect(offered).toEqual([project]);
        });

        it('opens the .NET project of the active file, also with a docker-compose.dcproj next to the .sln', async () => {
            mockSolution = solutionOf('/repo/App.sln', [project, '/repo/docker-compose.dcproj']);
            editor('/repo/App/Program.cs');
            await ProjectPropertiesPanel.showForActiveEditorOrPick(ctx);
            expect(panels.map(panel => panel.title)).toEqual(['App Properties']);
            panels.splice(0).forEach(panel => panel.dispose());
            editor('/repo/docker-compose.dcproj');
            await ProjectPropertiesPanel.showForActiveEditorOrPick(ctx);
            expect(panels).toHaveLength(0);
        });

        it('a solution without .NET projects says so instead of listing the others', async () => {
            mockSolution = solutionOf('/repo/App.sln', ['/repo/Db/Db.sqlproj']);
            await ProjectPropertiesPanel.showForActiveEditorOrPick(ctx);
            expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
            expect(vscode.window.showInformationMessage).toHaveBeenCalledWith('The solution has no C#, Visual Basic or F# projects.');
        });
    });
});
