// Loaded projects that need an unloaded project (directly or through others) offer Load Direct Dependencies / Load Entire Dependency Tree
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
import { ProjectFileParser } from '../../../../parsers/projectFileParser';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';
import { ShowAllFiles } from '../../../../services/solution/showAllFiles';
import { ProjectNode } from '../../../../types';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return (this.values.has(key) ? this.values.get(key) : fallback) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('hasUnloadedDependencies on project nodes', () => {
    let dir: string;
    let solution: Solution;
    let solutionPath: string;
    const project = (name: string) => path.join(dir, name, `${name}.csproj`);
    // Web → Core → Data; Tools references nothing; Data → Core (a cycle)
    const references: Record<string, string[]> = { Web: ['Core'], Core: ['Data'], Data: ['Core'], Tools: [] };

    beforeEach(async () => {
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-deps-')));
        for (const [name, refs] of Object.entries(references)) {
            fs.mkdirSync(path.join(dir, name));
            fs.writeFileSync(project(name), `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n${refs
                .map(reference => `    <ProjectReference Include="..\\${reference}\\${reference}.csproj" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
        }
        solutionPath = path.join(dir, 'App.slnx');
        fs.writeFileSync(solutionPath, `<Solution>\n${Object.keys(references).map(name => `  <Project Path="${name}/${name}.csproj" />\n`).join('')}</Solution>\n`);
        UnloadedProjects.initialize(new Memento() as never);
        ShowAllFiles.initialize(new Memento() as never);
        ShowAllFiles.setSolution(solutionPath);
        solution = new Solution(solutionPath);
        await solution.ready;
    });
    afterEach(() => {
        solution.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    const flags = async () => Object.fromEntries(((await SolutionTreeService.buildSolutionTree(solution))[0].children ?? [])
        .map((node: ProjectNode) => [node.name, node.hasUnloadedDependencies]));

    it('the loaded projects that need an unloaded one, directly or through others', async () => {
        await UnloadedProjects.setUnloadedMany(solutionPath, [project('Data')], true);
        expect(await flags()).toEqual({ Core: true, Data: undefined, Tools: undefined, Web: true });
    });

    it('through an unloaded project too', async () => {
        await UnloadedProjects.setUnloadedMany(solutionPath, [project('Core'), project('Data')], true);
        expect(await flags()).toEqual({ Core: undefined, Data: undefined, Tools: undefined, Web: true });
    });

    it('none while every project is loaded', async () => {
        expect(await flags()).toEqual({ Core: undefined, Data: undefined, Tools: undefined, Web: undefined });
    });

    it('from the references the projects have read, not the project files again', async () => {
        await UnloadedProjects.setUnloadedMany(solutionPath, [project('Data')], true);
        const parse = vi.spyOn(ProjectFileParser.prototype, 'parseDependencies');
        await flags();
        expect(parse).not.toHaveBeenCalled();
    });
});
