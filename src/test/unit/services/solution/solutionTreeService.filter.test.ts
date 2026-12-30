// With a solution filter open the tree hides the projects outside it (unless Show Unloaded Projects / Show All Files), and the solution node names the filter
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => watcher,
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showErrorMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

// The parsers refuse paths under /tmp (and /var, where macOS keeps its temp dir)
vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../../core/Solution';
import { SolutionTreeService } from '../../../../services/solution/solutionTreeService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';
import { UnloadedVisibility } from '../../../../services/solution/unloadedVisibility';
import { ShowAllFiles } from '../../../../services/solution/showAllFiles';
import { ProjectNode } from '../../../../types';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return (this.values.has(key) ? this.values.get(key) : fallback) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('the tree with a solution filter open', () => {
    let dir: string;
    let solution: Solution;
    let solutionPath: string;
    const project = (name: string) => path.join(dir, name, `${name}.csproj`);

    beforeEach(async () => {
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-filter-')));
        for (const name of ['Web', 'Core', 'Tests']) {
            fs.mkdirSync(path.join(dir, name));
            fs.writeFileSync(project(name), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        }
        solutionPath = path.join(dir, 'App.slnx');
        fs.writeFileSync(solutionPath, '<Solution>\n  <Folder Name="/test/">\n    <Project Path="Tests/Tests.csproj" />\n  </Folder>\n  <Project Path="Web/Web.csproj" />\n  <Project Path="Core/Core.csproj" />\n</Solution>\n');
        solution = new Solution(solutionPath);
        await solution.ready;
        UnloadedProjects.initialize(new Memento() as never);
        ShowAllFiles.initialize(new Memento() as never);
        ShowAllFiles.setSolution(solutionPath);
        UnloadedProjects.openFilter(solutionPath, path.join(dir, 'Web.slnf'), [project('Web'), project('Core')], ['Web', 'Core', 'Tests'].map(project), 'h1');
    });
    afterEach(() => {
        UnloadedProjects.closeFilter(solutionPath);
        UnloadedVisibility.set(undefined);
        solution.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    const tree = async () => (await SolutionTreeService.buildSolutionTree(solution))[0];
    const names = (nodes: ProjectNode[] | undefined): string[] => (nodes ?? []).flatMap(n => [n.name, ...names(n.children)]);

    it('hides the projects outside the filter; their solution folder stays, empty', async () => {
        const root = await tree();
        expect(names(root.children)).toEqual(['test', 'Core', 'Web']);
        const folder = root.children?.find(n => n.type === 'solutionFolder');
        expect(folder).toEqual(expect.objectContaining({ children: [], hasChildren: false }));
    });

    it('the solution node names the filter and counts the loaded projects', async () => {
        expect(await tree()).toEqual(expect.objectContaining({
            filterName: 'Web', loadedProjects: 2, totalProjects: 3, hasUnloadedProjects: true, showsUnloaded: false,
        }));
    });

    it('Show Unloaded Projects brings them back, greyed out', async () => {
        UnloadedVisibility.set(true);
        const root = await tree();
        const folder = root.children?.find(n => n.type === 'solutionFolder');
        expect(folder?.children).toEqual([expect.objectContaining({ name: 'Tests', isUnloaded: true })]);
        expect(root.showsUnloaded).toBe(true);
    });

    it('Show All Files shows them too, and the solution says so (no Show/Hide Unloaded Projects then)', async () => {
        expect((await tree()).showsAllFiles).toBeUndefined();
        await ShowAllFiles.toggle();
        const root = await tree();
        expect(names(root.children)).toEqual(['test', 'Tests', 'Core', 'Web']);
        expect(root.showsAllFiles).toBe(true);
    });

    it('a plain solution keeps showing its unloaded projects and has no filter label', async () => {
        UnloadedProjects.closeFilter(solutionPath);
        await UnloadedProjects.setUnloadedMany(solutionPath, [project('Tests')], true);
        const root = await tree();
        expect(names(root.children)).toEqual(['test', 'Tests', 'Core', 'Web']);
        expect(root.filterName).toBeUndefined();
        expect(root.totalProjects).toBeUndefined();
        expect(root).toEqual(expect.objectContaining({ hasUnloadedProjects: true, showsUnloaded: true }));
    });

    it('Hide Unloaded Projects hides them in a plain solution too', async () => {
        UnloadedProjects.closeFilter(solutionPath);
        await UnloadedProjects.setUnloadedMany(solutionPath, [project('Tests')], true);
        UnloadedVisibility.set(false);
        expect(names((await tree()).children)).toEqual(['test', 'Core', 'Web']);
    });

    it('counts only unloaded projects the solution still has', async () => {
        UnloadedProjects.closeFilter(solutionPath);
        UnloadedProjects.openFilter(solutionPath, path.join(dir, 'Web.slnf'), [project('Web'), project('Core')],
            [...['Web', 'Core', 'Tests'].map(project), project('Gone')], 'h1');
        expect(await tree()).toEqual(expect.objectContaining({ loadedProjects: 2, totalProjects: 3 }));

        UnloadedProjects.closeFilter(solutionPath);
        await UnloadedProjects.setUnloadedMany(solutionPath, [project('Gone')], true);
        expect((await tree()).hasUnloadedProjects).toBe(false);
    });

    it('names a filter whose extension is in capitals without it', async () => {
        UnloadedProjects.closeFilter(solutionPath);
        UnloadedProjects.openFilter(solutionPath, path.join(dir, 'Web.SLNF'), [project('Web')], ['Web', 'Core', 'Tests'].map(project), 'h1');
        expect((await tree()).filterName).toBe('Web');
    });
});
