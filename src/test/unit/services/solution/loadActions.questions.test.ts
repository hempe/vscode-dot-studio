// Unload closes the project's editors (asking once to save changed ones), Reload asks to save an unsaved project file — as in Visual Studio
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as path from 'path';

const { MockTabInputText } = vi.hoisted(() => ({
    MockTabInputText: class MockTabInputText {
        constructor(readonly uri: { fsPath: string }) { }
    },
}));
interface MockDocument { uri: { fsPath: string }; isDirty: boolean; save: Mock }
interface MockTab { input: unknown; isDirty: boolean; group: { viewColumn: number } }

const mockUi = {
    documents: [] as MockDocument[],
    groups: [] as { viewColumn: number; tabs: MockTab[] }[],
    answer: undefined as string | undefined,
    warnings: [] as unknown[][],
    commands: [] as unknown[][],
    shown: [] as unknown[][],
    closed: [] as MockTab[],
    calls: [] as string[],
};
vi.mock('vscode', () => ({
    TabInputText: MockTabInputText,
    window: {
        showWarningMessage: async (...args: unknown[]) => { mockUi.warnings.push(args); mockUi.calls.push('ask'); return mockUi.answer; },
        showTextDocument: async (...args: unknown[]) => { mockUi.shown.push(args); mockUi.calls.push(`show ${(args[0] as MockDocument).uri.fsPath}`); },
        tabGroups: {
            get all() { return mockUi.groups; },
            close: async (tabs: MockTab[] | MockTab) => {
                const list = Array.isArray(tabs) ? tabs : [tabs];
                mockUi.closed.push(...list);
                mockUi.calls.push('close');
                return true;
            },
        },
    },
    commands: { executeCommand: async (...args: unknown[]) => { mockUi.commands.push(args); mockUi.calls.push(String(args[0])); } },
    workspace: { get textDocuments() { return mockUi.documents; } },
    Uri: { file: (p: string) => ({ fsPath: p }) },
}));

const mockSolutionService = { active: undefined as unknown };
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => mockSolutionService.active },
}));

import { reloadProjects, unloadProjects } from '../../../../services/solution/actions/loadActions';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return (this.values.has(key) ? this.values.get(key) : fallback) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

const root = path.resolve('/repo');
const solutionPath = path.join(root, 'App.sln');
const web = path.join(root, 'Web', 'Web.csproj');
const core = path.join(root, 'Core', 'Core.csproj');
// A project inside Web's folder
const plugin = path.join(root, 'Web', 'Plugins', 'Plugin', 'Plugin.csproj');

const doc = (fsPath: string, isDirty = false): MockDocument => {
    const document: MockDocument = { uri: { fsPath }, isDirty, save: vi.fn(async () => { document.isDirty = false; mockUi.calls.push(`save ${fsPath}`); return true; }) };
    mockUi.documents.push(document);
    return document;
};
const tab = (fsPath: string, isDirty = false, viewColumn = 1): MockTab => {
    let group = mockUi.groups.find(g => g.viewColumn === viewColumn);
    if (!group) {
        group = { viewColumn, tabs: [] };
        mockUi.groups.push(group);
    }
    const opened: MockTab = { input: new MockTabInputText({ fsPath }), isDirty, group };
    group.tabs.push(opened);
    return opened;
};
/** An open editor: the document and its tab */
const open = (fsPath: string, isDirty = false) => ({ document: doc(fsPath, isDirty), tab: tab(fsPath, isDirty) });

describe('Unload and Reload ask like Visual Studio', () => {
    beforeEach(() => {
        UnloadedProjects.initialize(new Memento() as never);
        Object.assign(mockUi, { documents: [], groups: [], answer: undefined, warnings: [], commands: [], shown: [], closed: [], calls: [] });
        mockSolutionService.active = { solutionPath, projects: new Map([[web, {}], [core, {}], [plugin, {}]]) };
    });

    describe('Reload', () => {
        beforeEach(async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [web, core], true);
        });

        it('asks to save an unsaved project file; Save saves it, then reloads', async () => {
            const project = doc(web, true);
            mockUi.answer = 'Save';
            await reloadProjects(solutionPath, [web]);
            expect(mockUi.warnings).toEqual([['Web.csproj has unsaved changes. Save them before reloading?', { modal: true }, 'Save', "Don't Save"]]);
            expect(project.save).toHaveBeenCalled();
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(false);
        });

        it("Don't Save reloads from disk without saving", async () => {
            const project = doc(web, true);
            mockUi.answer = "Don't Save";
            await reloadProjects(solutionPath, [web]);
            expect(project.save).not.toHaveBeenCalled();
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(false);
        });

        it('Cancel keeps the project unloaded', async () => {
            const project = doc(web, true);
            await reloadProjects(solutionPath, [web]);
            expect(project.save).not.toHaveBeenCalled();
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(true);
        });

        it('asks once for several unsaved project files', async () => {
            const first = doc(web, true);
            const second = doc(core, true);
            mockUi.answer = 'Save';
            await reloadProjects(solutionPath, [web, core]);
            expect(mockUi.warnings).toEqual([['2 project files have unsaved changes. Save them before reloading?', { modal: true }, 'Save', "Don't Save"]]);
            expect(first.save).toHaveBeenCalled();
            expect(second.save).toHaveBeenCalled();
            expect(UnloadedProjects.list(solutionPath)).toEqual([]);
        });

        it('does not ask when the project files are saved', async () => {
            doc(web, false);
            await reloadProjects(solutionPath, [web]);
            expect(mockUi.warnings).toEqual([]);
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(false);
        });
    });

    describe('Unload', () => {
        it('closes the project\'s editors without asking when none is changed; the project file stays open', async () => {
            const program = open(path.join(root, 'Web', 'Program.cs'));
            const projectFile = open(web);
            const other = open(path.join(root, 'Core', 'Service.cs'));
            await unloadProjects(solutionPath, [web]);
            expect(mockUi.warnings).toEqual([]);
            expect(mockUi.closed).toEqual([program.tab]);
            expect(mockUi.closed).not.toContain(projectFile.tab);
            expect(mockUi.closed).not.toContain(other.tab);
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(true);
        });

        it('asks once when a file is changed; Save All saves it and closes both', async () => {
            const program = open(path.join(root, 'Web', 'Program.cs'), true);
            const page = open(path.join(root, 'Web', 'Pages', 'Index.cshtml'));
            mockUi.answer = 'Save All';
            await unloadProjects(solutionPath, [web]);
            expect(mockUi.warnings).toEqual([['Web has unsaved changes in 1 file. Save them before unloading?', { modal: true }, 'Save All', "Don't Save"]]);
            expect(program.document.save).toHaveBeenCalled();
            expect(page.document.save).not.toHaveBeenCalled();
            expect(mockUi.closed).toEqual([program.tab, page.tab]);
            expect(mockUi.calls.indexOf(`save ${program.document.uri.fsPath}`)).toBeLessThan(mockUi.calls.indexOf('close'));
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(true);
        });

        it('uses the plural for several changed files', async () => {
            open(path.join(root, 'Web', 'Program.cs'), true);
            open(path.join(root, 'Web', 'Startup.cs'), true);
            mockUi.answer = 'Save All';
            await unloadProjects(solutionPath, [web]);
            expect(mockUi.warnings[0][0]).toBe('Web has unsaved changes in 2 files. Save them before unloading?');
        });

        it("Don't Save reverts the changed files, then closes them all without saving", async () => {
            const program = open(path.join(root, 'Web', 'Program.cs'), true);
            const page = open(path.join(root, 'Web', 'Pages', 'Index.cshtml'));
            mockUi.answer = "Don't Save";
            await unloadProjects(solutionPath, [web]);
            expect(program.document.save).not.toHaveBeenCalled();
            expect(mockUi.shown).toEqual([[program.document, { viewColumn: 1, preview: false }]]);
            expect(mockUi.commands).toEqual([['workbench.action.files.revert']]);
            expect(mockUi.calls).toEqual(['ask', `show ${program.document.uri.fsPath}`, 'workbench.action.files.revert', 'close']);
            expect(mockUi.closed).toEqual([program.tab, page.tab]);
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(true);
        });

        it('Cancel keeps the project loaded and closes nothing', async () => {
            const program = open(path.join(root, 'Web', 'Program.cs'), true);
            await unloadProjects(solutionPath, [web]);
            expect(mockUi.warnings).toHaveLength(1);
            expect(program.document.save).not.toHaveBeenCalled();
            expect(mockUi.closed).toEqual([]);
            expect(UnloadedProjects.isUnloaded(solutionPath, web)).toBe(false);
        });

        it('leaves files of a project nested in its folder open', async () => {
            const program = open(path.join(root, 'Web', 'Program.cs'));
            const pluginFile = open(path.join(root, 'Web', 'Plugins', 'Plugin', 'PluginService.cs'), true);
            await unloadProjects(solutionPath, [web]);
            expect(mockUi.warnings).toEqual([]);
            expect(mockUi.closed).toEqual([program.tab]);
            expect(mockUi.closed).not.toContain(pluginFile.tab);
        });

        it('asks one question for several projects', async () => {
            const program = open(path.join(root, 'Web', 'Program.cs'), true);
            const service = open(path.join(root, 'Core', 'Service.cs'), true);
            mockUi.answer = 'Save All';
            await unloadProjects(solutionPath, [web, core]);
            expect(mockUi.warnings).toEqual([['2 projects have unsaved changes in 2 files. Save them before unloading?', { modal: true }, 'Save All', "Don't Save"]]);
            expect(mockUi.closed).toEqual([program.tab, service.tab]);
            expect(UnloadedProjects.list(solutionPath).sort()).toEqual([core, web].sort());
        });

        it('several projects, changed files in one of them: names that project', async () => {
            open(path.join(root, 'Web', 'Program.cs'), true);
            open(path.join(root, 'Core', 'Service.cs'));
            mockUi.answer = 'Save All';
            await unloadProjects(solutionPath, [web, core]);
            expect(mockUi.warnings[0][0]).toBe('Web has unsaved changes in 1 file. Save them before unloading?');
        });

        it('counts only the projects that have changed files', async () => {
            open(path.join(root, 'Web', 'Program.cs'), true);
            open(path.join(root, 'Core', 'Service.cs'), true);
            mockUi.answer = 'Save All';
            await unloadProjects(solutionPath, [web, core, plugin]);
            expect(mockUi.warnings[0][0]).toBe('2 projects have unsaved changes in 2 files. Save them before unloading?');
        });
    });
});
