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
        showTextDocument: vi.fn(async () => undefined),
    },
    workspace: {
        createFileSystemWatcher: (pattern: { base: string; pattern: string }) => {
            const file = require('path').join(pattern.base, pattern.pattern);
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
    ViewColumn: { Beside: -2 },
    Uri: { joinPath: () => ({}) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
vi.mock('../../../../services/build/buildConfiguration', () => ({ BuildConfiguration: { active: 'Debug', onDidChange: (listener: Listener) => on('configuration')(listener) } }));
const ownFiles = new Set<string>();
vi.mock('../../../../services/shared/ownWrites', () => ({ OwnWrites: { isOwn: (file: string) => ownFiles.has(file) } }));
let mockSolution: { solutionPath: string; projects: Map<string, { reevaluateItems: jest.Mock }>; onDidChange(listener: Listener): { dispose(): void } } | undefined;
const solutionOf = (solutionPath: string, projects: string[]) =>
    ({ solutionPath, projects: new Map(projects.map(project => [project, { reevaluateItems: vi.fn(async () => undefined) }])), onDidChange: on(`solutionChange:${solutionPath}`) });
let mockSwitching = false;
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolution,
        onDidChangeActiveSolution: (listener: Listener) => on('activeSolution')(listener),
        get switching() { return mockSwitching; },
    },
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as path from 'path';
import * as vscode from 'vscode';
import { FilePropertiesPanel } from '../../../../webview/providers/FilePropertiesPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {} } as never;
import type { FilePropertiesState } from '../../../../types/fileProperties';

const dir = path.resolve('/repo/App');
const project = path.join(dir, 'App.csproj');
const lib = path.resolve('/repo/Lib/Lib.csproj');
const data = path.join(dir, 'data.json');
const program = path.join(dir, 'Program.cs');

const state = (file: string, evaluation: FilePropertiesState['evaluation']): FilePropertiesState => ({
    fileName: path.basename(file), fullPath: file, projectName: 'App', projectPath: project, itemType: 'None', itemTypes: ['None'], metadata: [], linked: false, evaluation,
});

/** A service whose read() answers 'pending' and evaluate() 'done'; `projectChanged` is what the panel gave it */
function fakeService(projectPath: string, file: string, projectChanged: () => Promise<void>) {
    return {
        projectPath,
        file,
        projectChanged,
        read: vi.fn(async () => state(file, 'pending')),
        evaluate: vi.fn(async () => state(file, 'done')),
        invalidate: vi.fn(),
        setItemType: vi.fn(async () => ({ ok: true })),
        setMetadata: vi.fn(async () => ({ ok: false, message: '{0} changed while saving. Try again.', messageArgs: ['App.csproj'] })),
    };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0)); // deliberate: drains the promise chain of fully mocked calls (no timer, no I/O): one macrotask is enough, on any machine
const states = (panel: FakePanel) => panel.posted.filter(message => message.type === 'state').map(message => `${path.basename(message.state.fullPath)}:${message.state.evaluation}`);

describe('FilePropertiesPanel', () => {
    let services: ReturnType<typeof fakeService>[];
    const last = () => services[services.length - 1];

    beforeEach(() => {
        panels.splice(0).forEach(panel => panel.dispose());
        mockSolution = undefined;
        mockSwitching = false;
        FilePropertiesPanel.evaluationDelay = 0;
        ownFiles.clear();
        services = [];
        FilePropertiesPanel.createService = (projectPath, file, projectChanged) => {
            const service = fakeService(projectPath, file, projectChanged);
            services.push(service);
            return service as never;
        };
    });

    it('opens one tab titled with the file name, and answers ready with the state from the file, then MSBuild\'s', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        expect(panels).toHaveLength(1);
        expect(panels[0].title).toBe('data.json Properties');
        panels[0].receive({ type: 'ready' });
        await settle();
        expect(states(panels[0])).toEqual(['data.json:pending', 'data.json:done']);
    });

    it('F4 on another file shows it in the same tab, with its title; the same file only reveals the tab', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        FilePropertiesPanel.show(ctx, data, project);
        expect(panels).toHaveLength(1);
        expect(services).toHaveLength(1);
        expect(panels[0].reveal).toHaveBeenCalledTimes(1);

        FilePropertiesPanel.show(ctx, program, project);
        await settle();
        expect(panels).toHaveLength(1);
        expect(services).toHaveLength(2);
        expect(panels[0].title).toBe('Program.cs Properties');
        expect(states(panels[0])).toEqual(['Program.cs:pending', 'Program.cs:done']);
    });

    it('drops the states of the file shown before when they arrive after F4 on another file', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        let answer!: (value: FilePropertiesState) => void;
        services[0].evaluate.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        panels[0].receive({ type: 'ready' });
        await settle();
        FilePropertiesPanel.show(ctx, program, project);
        await settle();
        answer(state(data, 'done'));
        await settle();
        expect(states(panels[0])).toEqual(['data.json:pending', 'Program.cs:pending', 'Program.cs:done']);
    });

    it('drops a state older than the last one posted', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        let answer!: (value: FilePropertiesState) => void;
        services[0].evaluate.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        panels[0].receive({ type: 'ready' });
        await settle();
        fire('edit', { document: { uri: { fsPath: project } } });
        await settle();
        answer(state(data, 'done'));
        await settle();
        expect(states(panels[0])).toEqual(['data.json:pending', 'data.json:pending']);
    });

    it('follows the project file of the file shown, not the one before', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        FilePropertiesPanel.show(ctx, path.resolve('/repo/Lib/Class.cs'), lib);
        await settle();
        expect(watched).toEqual([lib]);
        fire(`change:${project}`);
        await settle();
        expect(services[0].invalidate).not.toHaveBeenCalled();
        expect(services[1].invalidate).not.toHaveBeenCalled();
        fire(`change:${lib}`);
        await settle();
        expect(services[1].invalidate).toHaveBeenCalledTimes(1);
    });

    it('evaluates again when the project file changes on disk, not when the change is its own write', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        fire(`change:${project}`);
        await settle();
        expect(last().invalidate).toHaveBeenCalledTimes(1);
        expect(last().evaluate).toHaveBeenCalledTimes(1);

        ownFiles.add(project);
        fire(`change:${project}`);
        await settle();
        expect(last().invalidate).toHaveBeenCalledTimes(1);
    });

    it('typing in the project file shows its text at once; a save evaluates again, once with the file change it brings', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        fire('edit', { document: { uri: { fsPath: path.join(dir, 'Other.cs') } } });
        fire('edit', { document: { uri: { fsPath: project } } });
        await settle();
        expect(last().read).toHaveBeenCalledTimes(1);
        expect(last().invalidate).not.toHaveBeenCalled();

        fire('save', { uri: { fsPath: project } });
        fire(`change:${project}`);
        await settle();
        expect(last().evaluate).toHaveBeenCalledTimes(1);
    });

    it('evaluates again when the configuration changes', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        fire('configuration', 'Release');
        await settle();
        expect(last().invalidate).toHaveBeenCalledTimes(1);
        expect(states(panels[0])).toEqual(['data.json:pending', 'data.json:done']);
    });

    it('a write answers with writeResult under its tag (ItemType for the Build Action) and posts the new state', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        panels[0].receive({ type: 'setItemType', itemType: 'Content' });
        panels[0].receive({ type: 'setMetadata', name: 'CopyToOutputDirectory', value: 'Always' });
        await settle();
        expect(last().setItemType).toHaveBeenCalledWith('Content');
        expect(last().setMetadata).toHaveBeenCalledWith('CopyToOutputDirectory', 'Always');
        expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'ItemType', ok: true });
        expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'CopyToOutputDirectory', ok: false, message: '{0} changed while saving. Try again.', messageArgs: ['App.csproj'] });
        expect(states(panels[0])).toContain('data.json:done');
    });

    it('answers an error thrown by the service instead of letting it escape', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        last().setMetadata.mockRejectedValueOnce(new Error('disk full'));
        panels[0].receive({ type: 'setMetadata', name: 'Generator', value: 'G' });
        await settle();
        expect(panels[0].posted).toContainEqual({ type: 'writeResult', tag: 'Generator', ok: false, message: 'disk full' });
    });

    it('opens the project file at the 0-based line', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        panels[0].receive({ type: 'openFile', file: project, line: 7 });
        await settle();
        expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith(project);
        const calls = (vscode.window.showTextDocument as jest.Mock).mock.calls;
        expect(calls[calls.length - 1][1].selection).toEqual(expect.objectContaining({ startLine: 7, endLine: 7 }));
    });

    it('after a write on disk, the project in the solution evaluates its items again (tree, Exclude, Include)', async () => {
        mockSolution = solutionOf('/repo/App.sln', [project]);
        FilePropertiesPanel.show(ctx, data, project);
        await last().projectChanged();
        expect(mockSolution.projects.get(project)!.reevaluateItems).toHaveBeenCalledTimes(1);
    });

    it('stops listening when the tab is closed, and opens a new one after', async () => {
        FilePropertiesPanel.show(ctx, data, project);
        panels[0].dispose();
        fire('configuration', 'Release');
        await settle();
        expect(states(panels[0])).toEqual([]);
        expect(watched).toEqual([]);
        FilePropertiesPanel.show(ctx, data, project);
        expect(panels).toHaveLength(2);
    });

    describe('belongs to the solution', () => {
        beforeEach(() => { mockSolution = solutionOf('/repo/App.sln', [project]); });

        it('closes when the solution is closed', () => {
            FilePropertiesPanel.show(ctx, data, project);
            mockSolution = undefined;
            fire('activeSolution');
            expect(panels[0].closed).toBe(true);
        });

        it('stays while another solution is opened in place of the active one, then closes when the project is not in it', () => {
            FilePropertiesPanel.show(ctx, data, project);
            mockSwitching = true;
            mockSolution = undefined;
            fire('activeSolution');
            expect(panels[0].closed).toBe(false);
            mockSwitching = false;
            mockSolution = solutionOf('/repo/Other.sln', [lib]);
            fire('activeSolution');
            fire('solutionChange:/repo/Other.sln');
            expect(panels[0].closed).toBe(true);
        });

        it('stays when the solution opened in place has the project', () => {
            FilePropertiesPanel.show(ctx, data, project);
            mockSwitching = true;
            mockSolution = undefined;
            fire('activeSolution');
            mockSwitching = false;
            mockSolution = solutionOf('/repo/Other.sln', [project]);
            fire('activeSolution');
            fire('solutionChange:/repo/Other.sln');
            expect(panels[0].closed).toBe(false);
        });

        it('closes when the project is removed from the solution', () => {
            FilePropertiesPanel.show(ctx, data, project);
            fire('solutionChange:/repo/App.sln');
            expect(panels[0].closed).toBe(false);
            mockSolution!.projects.delete(project);
            fire('solutionChange:/repo/App.sln');
            expect(panels[0].closed).toBe(true);
        });
    });
});
