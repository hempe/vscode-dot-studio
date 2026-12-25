// Unload, Reload, Load Direct Dependencies / Load Entire Dependency Tree on one or many projects, and Save As Solution Filter
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mockUi = {
    saveTarget: undefined as string | undefined,
    saveOptions: [] as any[],
    infos: [] as string[],
    commands: [] as unknown[][],
};
vi.mock('vscode', () => ({
    TabInputText: class { },
    window: {
        tabGroups: { all: [] },
        showSaveDialog: async (options: unknown) => { mockUi.saveOptions.push(options); return mockUi.saveTarget && { fsPath: mockUi.saveTarget }; },
        showInformationMessage: async (message: string) => { mockUi.infos.push(message); },
        showWarningMessage: async () => undefined,
        showErrorMessage: async () => undefined,
    },
    commands: { executeCommand: async (...args: unknown[]) => { mockUi.commands.push(args); } },
    workspace: { fs: {}, textDocuments: [] },
    Uri: { file: (p: string) => ({ fsPath: p }) },
}));

const mockSolutionService = {
    active: undefined as unknown,
    openSolution: vi.fn(async (_path: string) => null),
};
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolutionService.active,
        openSolution: (p: string) => mockSolutionService.openSolution(p),
    },
}));

// The parsers refuse paths under /tmp (and /var, where macOS keeps its temp dir)
vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { loadDependencies, notInTreeReason, reloadProjects, saveAsSolutionFilter, unloadProjects } from '../../../../services/solution/actions/loadActions';
import { handleMultiAction, multiSelectActions } from '../../../../services/solution/actions/multiSelect';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';
import { UnloadedVisibility } from '../../../../services/solution/unloadedVisibility';
import { NodeIdService } from '../../../../services/solution/nodeIdService';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return (this.values.has(key) ? this.values.get(key) : fallback) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('the Load actions', () => {
    let dir: string;
    let solutionPath: string;
    const project = (name: string) => path.join(dir, name, `${name}.csproj`);
    const write = (name: string, references: string[]) => {
        fs.mkdirSync(path.join(dir, name), { recursive: true });
        fs.writeFileSync(project(name), `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n${references
            .map(reference => `    <ProjectReference Include="..\\${reference}\\${reference}.csproj" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
    };
    /** What saveAsSolutionFilter needs of a Solution */
    const solution = (names: string[]) => (({
        solutionPath,
        isTemporary: false,
        projects: new Map(names.map(name => [project(name), {}])),
        ensureSavedForNewProject: async () => undefined
    }) as never);

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'load-actions-')));
        solutionPath = path.join(dir, 'App.slnx');
        fs.writeFileSync(solutionPath, '<Solution />\n');
        // Web → Core → Data
        write('Web', ['Core']);
        write('Core', ['Data']);
        write('Data', []);
        UnloadedProjects.initialize(new Memento() as never);
        Object.assign(mockUi, { saveTarget: undefined, saveOptions: [], infos: [], commands: [] });
        mockSolutionService.active = undefined;
        mockSolutionService.openSolution.mockClear();
    });
    afterEach(() => {
        UnloadedProjects.closeFilter(solutionPath);
        UnloadedVisibility.set(undefined);
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    describe('Unload and Reload', () => {
        it('unload all given projects in one change', async () => {
            const many = vi.spyOn(UnloadedProjects, 'setUnloadedMany');
            await unloadProjects(solutionPath, [project('Web'), project('Core')]);
            expect(many).toHaveBeenCalledTimes(1);
            expect(UnloadedProjects.list(solutionPath)).toEqual([project('Web'), project('Core')]);
        });

        it('reload all given projects in one change', async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Web'), project('Core'), project('Data')], true);
            const many = vi.spyOn(UnloadedProjects, 'setUnloadedMany');
            await reloadProjects(solutionPath, [project('Web'), project('Core')]);
            expect(many).toHaveBeenCalledTimes(1);
            expect(UnloadedProjects.list(solutionPath)).toEqual([project('Data')]);
        });

        it('nothing given, nothing changes', async () => {
            const many = vi.spyOn(UnloadedProjects, 'setUnloadedMany');
            await reloadProjects(solutionPath, []);
            expect(many).not.toHaveBeenCalled();
        });
    });

    describe('Load Direct Dependencies / Load Entire Dependency Tree', () => {
        beforeEach(async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
        });

        it('direct: reloads the unloaded projects the project references', async () => {
            await loadDependencies(solutionPath, [project('Web')], 'direct');
            expect(UnloadedProjects.list(solutionPath)).toEqual([project('Data')]);
        });

        it('entire tree: also the ones it needs through other projects', async () => {
            await loadDependencies(solutionPath, [project('Web')], 'tree');
            expect(UnloadedProjects.list(solutionPath)).toEqual([]);
        });

        it('uses the references the active solution has read, not the project files', async () => {
            // The active solution knows Web → Data only (the file says Web → Core)
            mockSolutionService.active = {
                solutionPath,
                projects: new Map([[project('Web'), { projectReferences: [project('Data')] }]]),
            };
            await loadDependencies(solutionPath, [project('Web')], 'direct');
            expect(UnloadedProjects.list(solutionPath)).toEqual([project('Core')]);
        });
    });

    describe('on Windows, where paths are compared without case', () => {
        const platform = process.platform;
        beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'win32' }); });
        afterEach(() => { Object.defineProperty(process, 'platform', { value: platform }); });

        it('Load Direct Dependencies uses the active solution also when the path differs in case', async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
            mockSolutionService.active = {
                solutionPath: solutionPath.toUpperCase(),
                projects: new Map([[project('Web'), { projectReferences: [project('Data')] }]]),
            };
            await loadDependencies(solutionPath, [project('Web')], 'direct');
            expect(UnloadedProjects.list(solutionPath)).toEqual([project('Core')]);
        });
    });

    describe('Save As Solution Filter', () => {
        beforeEach(async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
        });

        it('writes the loaded projects, relative to the filter, and opens the filter', async () => {
            const target = path.join(dir, 'filters', 'Web.slnf');
            fs.mkdirSync(path.dirname(target));
            mockUi.saveTarget = target;
            await saveAsSolutionFilter(solution(['Web', 'Core', 'Data']));
            expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ solution: { path: '../App.slnx', projects: ['Web\\Web.csproj'] } });
            expect(mockSolutionService.openSolution).toHaveBeenCalledWith(target);
            expect(mockUi.commands).toContainEqual(['shinobi.internal.refreshSolution']);
        });

        it('starts next to the solution, named after it, and asks for a solution filter', async () => {
            await saveAsSolutionFilter(solution(['Web', 'Core', 'Data']));
            expect(mockUi.saveOptions[0].defaultUri.fsPath).toBe(path.join(dir, 'App.slnf'));
            expect(mockUi.saveOptions[0].filters).toEqual({ 'Solution Filter': ['slnf'] });
            expect(mockUi.saveOptions[0].saveLabel).toBe('Save');
        });

        it('starts at the open filter', async () => {
            const filter = path.join(dir, 'Web.slnf');
            UnloadedProjects.openFilter(solutionPath, filter, [project('Web')], ['Web', 'Core', 'Data'].map(project), 'h');
            await saveAsSolutionFilter(solution(['Web', 'Core', 'Data']));
            expect(mockUi.saveOptions[0].defaultUri.fsPath).toBe(filter);
        });

        it('cancelled: nothing written, nothing opened', async () => {
            await saveAsSolutionFilter(solution(['Web', 'Core', 'Data']));
            expect(fs.readdirSync(dir).filter(name => name.endsWith('.slnf'))).toEqual([]);
            expect(mockSolutionService.openSolution).not.toHaveBeenCalled();
        });

        it('keeps Show Unloaded Projects as it was: only the label changes', async () => {
            UnloadedVisibility.set(true);
            mockUi.saveTarget = path.join(dir, 'Web.slnf');
            mockSolutionService.openSolution.mockImplementationOnce(async () => { UnloadedVisibility.set(undefined); return null; });
            await saveAsSolutionFilter(solution(['Web', 'Core', 'Data']));
            expect(UnloadedVisibility.get()).toBe(true);
        });
    });

    describe('on a multi-selection', () => {
        const ids = () => [NodeIdService.generateProjectId(project('Web')), NodeIdService.generateProjectId(project('Core'))];
        beforeEach(() => { mockSolutionService.active = { solutionPath, projects: new Map() }; });

        it('the Load commands are multi-select actions', () => {
            expect(multiSelectActions).toEqual(expect.arrayContaining(['loadDirectDependencies', 'loadEntireDependencyTree']));
        });

        it('Load Direct Dependencies starts from the selected projects that are loaded only', async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
            await handleMultiAction('loadDirectDependencies', ids());
            expect(UnloadedProjects.list(solutionPath)).toEqual([project('Data')]);
        });

        it('Reload reloads every selected project in one change', async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Web'), project('Core')], true);
            const many = vi.spyOn(UnloadedProjects, 'setUnloadedMany');
            await handleMultiAction('reloadProject', ids());
            expect(many).toHaveBeenCalledTimes(1);
            expect(many).toHaveBeenCalledWith(solutionPath, [project('Web'), project('Core')], false);
        });

        it('Load Direct Dependencies loads what any of the selected projects references', async () => {
            write('Tests', ['Data']);
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
            await handleMultiAction('loadDirectDependencies', [NodeIdService.generateProjectId(project('Web')), NodeIdService.generateProjectId(project('Tests'))]);
            expect(UnloadedProjects.list(solutionPath)).toEqual([]);
        });

        it('Load Entire Dependency Tree', async () => {
            write('Tests', []);
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
            await handleMultiAction('loadEntireDependencyTree', [NodeIdService.generateProjectId(project('Web')), NodeIdService.generateProjectId(project('Tests'))]);
            expect(UnloadedProjects.list(solutionPath)).toEqual([]);
        });
    });

    describe('Sync with Active Document on a file of an unloaded project', () => {
        const active = () => ({ solutionPath, getProject: (file: string) => file.startsWith(path.join(dir, 'Core')) ? { projectPath: project('Core'), name: 'Core' } : undefined });

        it('says the project is unloaded', async () => {
            await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core')], true);
            expect(notInTreeReason(path.join(dir, 'Core', 'Thing.cs'), active() as never)).toBe('Thing.cs belongs to Core, which is unloaded.');
        });

        it('a file outside the solution: not part of the solution', () => {
            expect(notInTreeReason(path.join(dir, 'Other.cs'), active() as never)).toBe('Other.cs is not part of the solution.');
        });
    });
});
