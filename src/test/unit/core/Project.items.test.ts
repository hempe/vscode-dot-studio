vi.mock('vscode', () => {
    const watcher = () => ({ onDidCreate: vi.fn(), onDidChange: vi.fn(), onDidDelete: vi.fn(), dispose: vi.fn() });
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        EventEmitter: class { event = vi.fn(); fire = vi.fn(); dispose = vi.fn(); },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: { executeCommand: vi.fn() },
    };
});

import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from "vitest";


import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { waitFor } from '@testing-library/react';
import { Project } from '../../../core/Project';
import { NodeIdService } from '../../../services/solution/nodeIdService';
import { parseMsbuildItems } from '../../../services/project/items/projectItems';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';
import { ShowAllFiles } from '../../../services/solution/showAllFiles';
import { OwnWrites } from '../../../services/shared/ownWrites';

describe('Project file tree with the item overlay', () => {
    let dir: string;
    let projectPath: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'items-'));
        projectPath = path.join(dir, 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(path.join(dir, 'Program.cs'), '');
        fs.writeFileSync(path.join(dir, 'Old.cs'), '');
        ProjectItemsService.instance.invalidate(projectPath);
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        // No MSBuild in the tests: the item list is what `get` returns
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const withItems = () => vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
        Items: { Compile: [{ Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') }, { Identity: 'App.csproj', FullPath: projectPath }] },
    }), dir));
    const newProject = async () => {
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        // The constructor initializes in the background (parse, file tree)
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        return project;
    };

    test('hides files the project does not contain', async () => {
        withItems();
        const names = (await (await newProject()).loadFolderChildren(dir)).map(node => node.name);
        expect(names).toContain('Program.cs');
        expect(names).not.toContain('Old.cs');
    });

    test('shows them greyed out with Show All Files', async () => {
        withItems();
        (ShowAllFiles.isOn as Mock).mockReturnValue(true);
        const nodes = await (await newProject()).loadFolderChildren(dir);
        expect(nodes.find(node => node.name === 'Old.cs')?.itemState).toBe('excluded');
        expect(nodes.find(node => node.name === 'Program.cs')?.itemState).toBe('included');
    });

    test('a folder loaded and then collapsed shows the new listing when expanded again after the items changed', async () => {
        const sub = path.join(dir, 'Sub');
        fs.mkdirSync(sub);
        fs.writeFileSync(path.join(sub, 'A.cs'), '');
        fs.writeFileSync(path.join(sub, 'B.cs'), '');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [{ Identity: 'Sub/A.cs', FullPath: path.join(sub, 'A.cs') }] },
        }), dir));
        const project = await newProject();
        await project.expandFolder(dir);
        expect((await project.expandFolder(sub)).map(node => node.name)).toEqual(['A.cs']);
        project.collapseFolder(sub);
        (ShowAllFiles.isOn as Mock).mockReturnValue(true);
        await project.refresh();
        expect((await project.expandFolder(sub)).map(node => node.name)).toEqual(expect.arrayContaining(['A.cs', 'B.cs']));
        project.collapseFolder(sub);
        (ShowAllFiles.isOn as Mock).mockReturnValue(false);
        await project.refresh();
        expect((await project.expandFolder(sub)).map(node => node.name)).toEqual(['A.cs']);
    });

    test('reloadFileTree reads the folders again and redraws once, without parsing the project file', async () => {
        const project = await newProject();
        await project.getRootChildren();
        const parse = vi.spyOn(project as unknown as { parseProjectFile(): Promise<void> }, 'parseProjectFile');
        fs.writeFileSync(path.join(dir, 'New.cs'), '');
        fired(project).mockClear();
        await project.reloadFileTree();
        expect(fired(project)).toHaveBeenCalledTimes(1);
        expect(parse).not.toHaveBeenCalled();
        expect((await project.getRootChildren()).length).toBeGreaterThan(0);
    });

    test('shows everything while the item list is not known', async () => {
        const names = (await (await newProject()).loadFolderChildren(dir)).map(node => node.name);
        expect(names).toEqual(expect.arrayContaining(['Program.cs', 'Old.cs']));
    });

    test('offers Exclude on included files and Include on excluded ones, as context values', async () => {
        withItems();
        (ShowAllFiles.isOn as Mock).mockReturnValue(true);
        const project = await newProject();
        const children = await project.getFolderChildren(dir);
        expect(children.find(child => child.name === 'Program.cs')?.contextValue).toBe('included');
        expect(children.find(child => child.name === 'Old.cs')?.contextValue).toBe('excluded');
    });

    test('offers Remove Link on linked files (also in old-style projects), not Exclude', async () => {
        fs.writeFileSync(projectPath, '<Project ToolsVersion="15.0"></Project>');
        const outside = path.join(os.tmpdir(), 'Elsewhere', 'Common.cs');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [{ Identity: outside, FullPath: outside, Link: 'Common.cs' }] },
        }), dir));
        const children = await (await newProject()).getFolderChildren(dir);
        expect(children.find(child => child.name === 'Common.cs')).toMatchObject({ itemState: 'linked', contextValue: 'linked' });
    });

    test('does not offer Exclude on a folder that is a project of the solution', async () => {
        const tools = path.join(dir, 'Tools');
        fs.mkdirSync(tools);
        fs.writeFileSync(path.join(tools, 'T.cs'), '');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [{ Identity: 'Tools/T.cs', FullPath: path.join(tools, 'T.cs') }] },
        }), dir));
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never, () => false,
            () => [projectPath, path.join(tools, 'Tools.csproj')]);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        const folder = (await project.getFolderChildren(dir)).find(child => child.name === 'Tools');
        expect(folder).toBeDefined();
        expect(folder?.contextValue).toBeUndefined();
    });

    test('files and folders in the folder of a nested project say in their id that they are shown in this project\'s tree', async () => {
        const tools = path.join(dir, 'Tools');
        fs.mkdirSync(path.join(tools, 'Sub'), { recursive: true });
        fs.writeFileSync(path.join(tools, 'T.cs'), '');
        fs.writeFileSync(path.join(tools, 'Sub', 'S.cs'), '');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [
                { Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') },
                { Identity: 'Tools/T.cs', FullPath: path.join(tools, 'T.cs') },
                { Identity: 'Tools/Sub/S.cs', FullPath: path.join(tools, 'Sub', 'S.cs') },
            ] },
        }), dir));
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never, () => false,
            () => [projectPath, path.join(tools, 'Tools.csproj')]);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        const owner = (child: { nodeId: string } | undefined) => (NodeIdService.parse(child!.nodeId as never) as { project?: string }).project;
        const root = await project.getFolderChildren(dir);
        expect(owner(root.find(child => child.name === 'Program.cs'))).toBeUndefined();
        expect(owner(root.find(child => child.name === 'Tools'))).toBe(projectPath);
        const inTools = await project.getFolderChildren(tools);
        expect(owner(inTools.find(child => child.name === 'T.cs'))).toBe(projectPath);
        expect(owner(inTools.find(child => child.name === 'Sub'))).toBe(projectPath);
        expect(inTools.find(child => child.name === 'T.cs')?.contextValue).toBe('included');
    });

    test('does not offer Exclude on a folder without files of the project (empty, or only linked files)', async () => {
        fs.mkdirSync(path.join(dir, 'Empty'));
        fs.mkdirSync(path.join(dir, 'Shared'));
        fs.mkdirSync(path.join(dir, 'Sub'));
        fs.writeFileSync(path.join(dir, 'Sub', 'A.cs'), '');
        const outside = path.join(os.tmpdir(), 'Elsewhere', 'Common.cs');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [
                { Identity: 'Sub/A.cs', FullPath: path.join(dir, 'Sub', 'A.cs') },
                { Identity: outside, FullPath: outside, Link: 'Shared/Common.cs' },
            ] },
        }), dir));
        const children = await (await newProject()).getFolderChildren(dir);
        expect(children.find(child => child.name === 'Empty')?.contextValue).toBeUndefined();
        expect(children.find(child => child.name === 'Shared')?.contextValue).toBeUndefined();
        expect(children.find(child => child.name === 'Sub')?.contextValue).toBe('included');
    });

    const fired = (project: Project) => (project as unknown as { _changeEmitter: { fire: Mock } })._changeEmitter.fire;

    test('redraws when the evaluation changed the item list', async () => {
        const project = await newProject();
        await project.getRootChildren();
        vi.spyOn(ProjectItemsService.instance, 'version').mockReturnValueOnce(1).mockReturnValueOnce(2);
        fired(project).mockClear();
        await project.evaluateItems();
        expect(fired(project)).toHaveBeenCalledTimes(1);
    });

    test('does not redraw when the evaluation left the item list as it was (same list, or a failure keeping the last one)', async () => {
        const items = withItems();
        const project = await newProject();
        await project.getRootChildren();
        (ProjectItemsService.instance.evaluate as Mock).mockResolvedValue(items.getMockImplementation()!(projectPath));
        vi.spyOn(ProjectItemsService.instance, 'version').mockReturnValue(7);
        const load = vi.spyOn(project, 'loadFolderChildren');
        fired(project).mockClear();
        await project.evaluateItems();
        expect(fired(project)).not.toHaveBeenCalled();
        expect(load).not.toHaveBeenCalled();
    });

    test('another configuration redraws the open folders even when its list was cached (the version is already the new one)', async () => {
        const items = withItems();
        const project = await newProject();
        await project.getRootChildren();
        (ProjectItemsService.instance.evaluate as Mock).mockResolvedValue(items.getMockImplementation()!(projectPath));
        vi.spyOn(ProjectItemsService.instance, 'version').mockReturnValue(7);
        const load = vi.spyOn(project, 'loadFolderChildren');
        fired(project).mockClear();
        await project.showConfiguration();
        expect(load).toHaveBeenCalledWith(dir);
        expect(fired(project)).toHaveBeenCalledTimes(1);
    });

    type Created = { handleFileCreated(uri: { fsPath: string }): Promise<void> };
    const create = async (project: Project, name: string) => {
        fs.writeFileSync(path.join(dir, name), '');
        await (project as unknown as Created).handleFileCreated({ fsPath: path.join(dir, name) });
    };

    test('a burst of new files the item list does not know causes one evaluation', async () => {
        withItems();
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        vi.useFakeTimers();
        try {
            for (let i = 0; i < 20; i++) {
                await create(project, `New${i}.cs`);
            }
            expect(evaluate).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1000);
            expect(evaluate).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    // #45: a file of a wildcard stayed in the tree as missing after it was deleted; MSBuild tells whether it was an item of its own
    type Deleted = { handleFileDeleted(uri: { fsPath: string }): Promise<void> };
    const remove = async (project: Project, name: string) => {
        fs.rmSync(path.join(dir, name), { force: true });
        await (project as unknown as Deleted).handleFileDeleted({ fsPath: path.join(dir, name) });
    };

    test('deleting files the item list includes causes one evaluation', async () => {
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { None: ['a.txt', 'b.txt', 'c.txt'].map(name => ({ Identity: name, FullPath: path.join(dir, name) })) },
        }), dir));
        ['a.txt', 'b.txt', 'c.txt'].forEach(name => fs.writeFileSync(path.join(dir, name), ''));
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        vi.useFakeTimers();
        try {
            for (const name of ['a.txt', 'b.txt', 'c.txt']) {
                await remove(project, name);
            }
            expect(evaluate).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1000);
            expect(evaluate).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    // #140: a deletion no watcher told (a folder that was not open, an event Windows dropped in a burst) left the file in the tree as
    // missing until something else evaluated the project; reading the folder now asks MSBuild again, once per item list
    test('reading a folder whose listed files are gone from disk evaluates again, once per item list', async () => {
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: ['Program.cs', 'Gone.cs'].map(name => ({ Identity: name, FullPath: path.join(dir, name) })) },
        }), dir));
        const version = vi.spyOn(ProjectItemsService.instance, 'version').mockReturnValue(3);
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        vi.useFakeTimers();
        try {
            await project.loadFolderChildren(dir);
            await vi.advanceTimersByTimeAsync(1000);
            await project.loadFolderChildren(dir);
            await vi.advanceTimersByTimeAsync(1000);
            expect(invalidate).toHaveBeenCalledTimes(1);
            expect(evaluate).toHaveBeenCalled();
            // A new list that still has it (an item of its own, Compile Include="Gone.cs"): asked once more, then not again for that list
            version.mockReturnValue(4);
            await project.loadFolderChildren(dir);
            await vi.advanceTimersByTimeAsync(1000);
            await project.loadFolderChildren(dir);
            await vi.advanceTimersByTimeAsync(1000);
            expect(invalidate).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    test('reading a folder whose listed files are all on disk does not evaluate', async () => {
        withItems();
        const project = await newProject();
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        vi.useFakeTimers();
        try {
            await project.loadFolderChildren(dir);
            await vi.advanceTimersByTimeAsync(1000);
            expect(invalidate).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    test('deleting a file the item list does not include causes no evaluation', async () => {
        withItems();
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        vi.useFakeTimers();
        try {
            await remove(project, 'Old.cs');
            await vi.advanceTimersByTimeAsync(1000);
            expect(evaluate).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    test('bursts of new files and a project file edit while MSBuild runs start one more MSBuild, not one per burst', async () => {
        const project = await newProject();
        (ProjectItemsService.instance.evaluate as Mock).mockRestore();
        const finishers: (() => void)[] = [];
        const run = vi.spyOn(ProjectItemsService.instance as unknown as { run(projectPath: string): Promise<string> }, 'run')
            .mockImplementation(() => new Promise<string>(resolve => finishers.push(() => resolve(JSON.stringify({
                Items: { Compile: [{ Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') }] },
            })))));
        vi.useFakeTimers();
        try {
            for (let i = 0; i < 5; i++) {
                await create(project, `First${i}.cs`);
            }
            await vi.advanceTimersByTimeAsync(1000);
            expect(run).toHaveBeenCalledTimes(1);
            for (let burst = 0; burst < 3; burst++) {
                for (let i = 0; i < 5; i++) {
                    await create(project, `Later${burst}-${i}.cs`);
                }
                await vi.advanceTimersByTimeAsync(1000);
            }
            // An edit of the project file (Include, Exclude) evaluates again; resolves when the evaluation it asked for ends
            const edited = project.reevaluateItems();
            await vi.advanceTimersByTimeAsync(0);
            expect(run).toHaveBeenCalledTimes(1);
            finishers.shift()!();
            await vi.advanceTimersByTimeAsync(0);
            expect(run).toHaveBeenCalledTimes(2);
            finishers.shift()!();
            await edited;
            await vi.advanceTimersByTimeAsync(1000);
            expect(run).toHaveBeenCalledTimes(2);
            expect(ProjectItemsService.instance.get(projectPath)?.isIncluded(path.join(dir, 'Program.cs'))).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    test('the watcher event of a project file edit already evaluated (Include, Exclude) does not evaluate again', async () => {
        const project = await newProject();
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        const changed = (project as unknown as { handleFileChanged(uri: { fsPath: string }): Promise<void> });
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><Compile Remove="Old.cs" /></ItemGroup></Project>');
        await project.reevaluateItems();
        await changed.handleFileChanged({ fsPath: projectPath });
        expect(invalidate).toHaveBeenCalledTimes(1);
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        await changed.handleFileChanged({ fsPath: projectPath });
        expect(invalidate).toHaveBeenCalledTimes(2);
    });

    test('the watcher event of a package edit of the NuGet manager does not evaluate (the manager does, after the restore)', async () => {
        const project = await newProject();
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        const changed = (project as unknown as { handleFileChanged(uri: { fsPath: string }): Promise<void> });
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Serilog" VersionOverride="4.0.0" /></ItemGroup></Project>');
        OwnWrites.record(projectPath);
        await changed.handleFileChanged({ fsPath: projectPath });
        expect(invalidate).not.toHaveBeenCalled();
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        await changed.handleFileChanged({ fsPath: projectPath });
        expect(invalidate).toHaveBeenCalledTimes(1);
    });

    test('a new file the item list already includes does not evaluate again', async () => {
        withItems();
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        evaluate.mockClear();
        vi.useFakeTimers();
        try {
            await create(project, 'Program.cs');
            await vi.advanceTimersByTimeAsync(1000);
            expect(evaluate).not.toHaveBeenCalled();
            expect(invalidate).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    // #229: the watchers dropped files by their extension (.log, .bak, .tmp...) or folder (build, packages, coverage), which the tree shows
    describe('files the watchers used to skip (#229)', () => {
        const SHOWN = ['notes.log', 'backup.bak', 'data.cache', 'native.dll', 'tool.exe', 'App.pdb', 'scratch.tmp', 'scratch.temp',
            path.join('build', 'Build.cs'), path.join('packages', 'readme.txt'), path.join('coverage', 'notes.md')];
        const fileSystemChange = (project: Project) =>
            vi.spyOn(project as unknown as { handleFileSystemChange(file: string, change: string): Promise<void> }, 'handleFileSystemChange');

        test.each(SHOWN)('a new %s that stays reaches the tree and evaluates once', async name => {
            withItems();
            fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
            const project = await newProject();
            const evaluate = ProjectItemsService.instance.evaluate as Mock;
            evaluate.mockClear();
            const change = fileSystemChange(project);
            vi.useFakeTimers();
            try {
                await create(project, name);
                expect(change).toHaveBeenCalledWith(path.join(dir, name), 'created');
                await vi.advanceTimersByTimeAsync(1000);
                expect(evaluate).toHaveBeenCalledTimes(1);
            } finally {
                vi.useRealTimers();
            }
        });

        test.each(SHOWN)('a deleted %s reaches the tree', async name => {
            withItems();
            fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
            fs.writeFileSync(path.join(dir, name), '');
            const project = await newProject();
            const change = fileSystemChange(project);
            await remove(project, name);
            expect(change).toHaveBeenCalledWith(path.join(dir, name), 'deleted');
        });

        test('temporary files gone again before the burst ends (an editor\'s safe save) evaluate nothing', async () => {
            withItems();
            const project = await newProject();
            const evaluate = ProjectItemsService.instance.evaluate as Mock;
            evaluate.mockClear();
            vi.useFakeTimers();
            try {
                for (const name of ['Program.cs~RF1a2b3c.TMP', 'scratch.tmp', '4913', 'Program.cs.bak']) {
                    await create(project, name);
                    await remove(project, name);
                }
                await vi.advanceTimersByTimeAsync(1000);
                expect(evaluate).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
        });

        test('a burst with a temporary file gone again and a new file that stays evaluates once', async () => {
            withItems();
            const project = await newProject();
            const evaluate = ProjectItemsService.instance.evaluate as Mock;
            evaluate.mockClear();
            vi.useFakeTimers();
            try {
                await create(project, 'scratch.tmp');
                await create(project, 'New.cs');
                await remove(project, 'scratch.tmp');
                await vi.advanceTimersByTimeAsync(1000);
                expect(evaluate).toHaveBeenCalledTimes(1);
            } finally {
                vi.useRealTimers();
            }
        });

        test('a temporary file a folder read saw as new, gone again before the burst ends, evaluates nothing', async () => {
            withItems();
            evaluatedAt(Date.now() - 60000);
            const project = await newProject();
            const evaluate = ProjectItemsService.instance.evaluate as Mock;
            evaluate.mockClear();
            fs.rmSync(path.join(dir, 'Old.cs'));
            fs.writeFileSync(path.join(dir, 'scratch.tmp'), '');
            vi.useFakeTimers();
            try {
                await project.loadFolderChildren(dir);
                await remove(project, 'scratch.tmp');
                await vi.advanceTimersByTimeAsync(1000);
                expect(evaluate).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
        });

        test('a .user file (the SDK never includes one) only redraws the tree: it shows with Show All Files, no evaluation', async () => {
            withItems();
            evaluatedAt(Date.now() - 60000);
            const project = await newProject();
            const evaluate = ProjectItemsService.instance.evaluate as Mock;
            evaluate.mockClear();
            // the folder's only unlisted file: its read sees it as new
            fs.rmSync(path.join(dir, 'Old.cs'));
            const change = fileSystemChange(project);
            vi.useFakeTimers();
            try {
                await create(project, 'App.csproj.user');
                expect(change).toHaveBeenCalledWith(path.join(dir, 'App.csproj.user'), 'created');
                await project.loadFolderChildren(dir);
                await vi.advanceTimersByTimeAsync(1000);
                expect(evaluate).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
            (ShowAllFiles.isOn as Mock).mockReturnValue(true);
            const nodes = await project.loadFolderChildren(dir);
            expect(nodes.find(node => node.name === 'App.csproj.user')?.itemState).toBe('excluded');
        });
    });

    test('dispose cancels a pending evaluation', async () => {
        withItems();
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        vi.useFakeTimers();
        try {
            await create(project, 'New.cs');
            project.dispose();
            await vi.advanceTimersByTimeAsync(1000);
            expect(evaluate).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    test('does not redraw a project whose tree was never loaded (collapsed)', async () => {
        const project = await newProject();
        vi.spyOn(ProjectItemsService.instance, 'version').mockReturnValueOnce(1).mockReturnValueOnce(2);
        const load = vi.spyOn(project, 'loadFolderChildren');
        fired(project).mockClear();
        await project.evaluateItems();
        expect(fired(project)).not.toHaveBeenCalled();
        expect(load).not.toHaveBeenCalled();
    });

    const evaluatedAt = (at: number) => vi.spyOn(ProjectItemsService.instance, 'evaluatedAt').mockReturnValue(at);
    const scheduled = (project: Project) => vi.spyOn(project as unknown as { scheduleReevaluation(): void }, 'scheduleReevaluation');
    const afterDebounce = () => new Promise(resolve => setTimeout(resolve, 500)); // deliberate: only before checks that nothing (more) happens

    test('a folder read from disk with a file the item list lacks, newer than the evaluation, evaluates again (collapsed project opened)', async () => {
        withItems();
        evaluatedAt(Date.now() - 60000);
        const project = await newProject();
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        fs.writeFileSync(path.join(dir, 'Coupon.cs'), '');
        const names = (await project.getRootChildren()).map(child => child.name);
        // the cached list meanwhile: no flicker
        expect(names).not.toContain('Coupon.cs');
        await waitFor(() => {
            expect(invalidate).toHaveBeenCalledWith(projectPath);
            expect(evaluate).toHaveBeenCalledTimes(1);
        });
    });

    test('a subfolder read from disk with a new folder of new files evaluates again', async () => {
        const sub = path.join(dir, 'Sub');
        fs.mkdirSync(path.join(sub, 'Coupons'), { recursive: true });
        fs.writeFileSync(path.join(sub, 'A.cs'), '');
        fs.writeFileSync(path.join(sub, 'Coupons', 'Coupon.cs'), '');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [{ Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') }, { Identity: 'Sub/A.cs', FullPath: path.join(sub, 'A.cs') }] },
        }), dir));
        const project = await newProject();
        // Old.cs at the root is old: only the new folder counts
        evaluatedAt(Date.now() + 60000);
        await project.getRootChildren();
        fs.utimesSync(path.join(sub, 'Coupons'), (Date.now() + 120000) / 1000, (Date.now() + 120000) / 1000);
        const schedule = scheduled(project).mockImplementation(() => undefined);
        await project.getFolderChildren(sub);
        expect(schedule).toHaveBeenCalledTimes(1);
    });

    test('a genuinely excluded file older than the evaluation evaluates nothing and redraws nothing', async () => {
        withItems();
        // evaluated a minute after Old.cs was written
        evaluatedAt(Date.now() + 60000);
        const project = await newProject();
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        fired(project).mockClear();
        await project.getRootChildren();
        await afterDebounce();
        expect(invalidate).not.toHaveBeenCalled();
        expect(evaluate).not.toHaveBeenCalled();
        expect(fired(project)).not.toHaveBeenCalled();
    });

    test('the same unlisted new file evaluates once: reading its folder again does not evaluate again', async () => {
        withItems();
        evaluatedAt(Date.now() - 60000);
        const project = await newProject();
        const schedule = scheduled(project).mockImplementation(() => undefined);
        await project.loadFolderChildren(dir);
        await project.loadFolderChildren(dir);
        expect(schedule).toHaveBeenCalledTimes(1);
        fs.writeFileSync(path.join(dir, 'Another.cs'), '');
        await project.loadFolderChildren(dir);
        expect(schedule).toHaveBeenCalledTimes(2);
    });

    test('a file created while the project was collapsed shows once the evaluation it caused lands', async () => {
        const project = await newProject();
        (ProjectItemsService.instance.evaluate as Mock).mockRestore();
        const listing = (...files: string[]) => JSON.stringify({ Items: { Compile: files.map(file => ({ Identity: file, FullPath: path.join(dir, file) })) } });
        const run = vi.spyOn(ProjectItemsService.instance as unknown as { run(projectPath: string): Promise<string> }, 'run')
            .mockResolvedValueOnce(listing('Program.cs'))
            .mockResolvedValueOnce(listing('Program.cs', 'Coupon.cs'));
        await project.evaluateItems();
        expect(run).toHaveBeenCalledTimes(1);
        // written after the evaluation started, with the project collapsed (no folder watcher)
        fs.writeFileSync(path.join(dir, 'Coupon.cs'), '');
        expect((await project.getRootChildren()).map(child => child.name)).not.toContain('Coupon.cs');
        fired(project).mockClear();
        await waitFor(() => {
            expect(run).toHaveBeenCalledTimes(2);
            expect(fired(project)).toHaveBeenCalled();
        });
        expect((await project.getRootChildren()).map(child => child.name)).toContain('Coupon.cs');
        // Reading the root again after the new list (Old.cs is still unlisted and within the margin) evaluates no more
        await afterDebounce();
        expect(run).toHaveBeenCalledTimes(2);
    });

    test('an empty disk folder that holds linked files can be expanded', async () => {
        fs.mkdirSync(path.join(dir, 'Shared'));
        const outside = path.join(os.tmpdir(), 'Elsewhere', 'Common.cs');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [
                { Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') },
                { Identity: outside, FullPath: outside, Link: 'Shared/Common.cs' },
            ] },
        }), dir));
        const project = await newProject();
        const shared = (await project.loadFolderChildren(dir)).find(node => node.name === 'Shared');
        expect(shared?.hasChildren).toBe(true);
    });

    test('a failed evaluation is tried again by itself after its delay, and a redraw follows when that gives a list', async () => {
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        // A delay a slow CI machine (Windows) cannot pass before the first check
        vi.spyOn(ProjectItemsService.instance, 'retryDelay').mockReturnValueOnce(300).mockReturnValue(undefined);
        const project = await newProject();
        await project.getRootChildren();
        await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(1));
        let version = 0;
        vi.spyOn(ProjectItemsService.instance, 'version').mockImplementation(() => version);
        evaluate.mockImplementation(async () => { version = 1; return undefined; });
        fired(project).mockClear();
        await waitFor(() => {
            expect(evaluate).toHaveBeenCalledTimes(2);
            expect(fired(project)).toHaveBeenCalled();
        }, { timeout: 5000 });
        // no failure any more: no further retry
        await new Promise(resolve => setTimeout(resolve, 100)); // deliberate: checks that no retry follows
        expect(evaluate).toHaveBeenCalledTimes(2);
    });

    test('expanding a folder after a failed evaluation whose delay has passed evaluates again', async () => {
        const project = await newProject();
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        await project.loadFolderChildren(dir);
        expect(evaluate).not.toHaveBeenCalled();
        vi.spyOn(ProjectItemsService.instance, 'retryDue').mockReturnValue(true);
        await project.loadFolderChildren(dir);
        expect(evaluate).toHaveBeenCalledTimes(1);
    });

    test('reopening a folder whose children are loaded evaluates again once the retry is due (#4)', async () => {
        const sub = path.join(dir, 'Sub');
        fs.mkdirSync(sub, { recursive: true });
        fs.writeFileSync(path.join(sub, 'A.cs'), '');
        const project = await newProject();
        await project.expandFolder(dir);
        await project.expandFolder(sub);
        project.collapseFolder(sub);
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        vi.spyOn(ProjectItemsService.instance, 'retryDue').mockReturnValue(true);
        await project.expandFolder(sub);
        expect(evaluate).toHaveBeenCalledTimes(1);
    });

    test('dispose cancels a pending retry', async () => {
        vi.spyOn(ProjectItemsService.instance, 'retryDelay').mockReturnValueOnce(20).mockReturnValue(undefined);
        const project = await newProject();
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: lets the first evaluation fail and schedule its retry
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        project.dispose();
        await new Promise(resolve => setTimeout(resolve, 100)); // deliberate: past the retry's 20 ms, checks that it does not run
        expect(evaluate).not.toHaveBeenCalled();
    });

    test('after a new item list the expanded folders are read again parents first, also when a subfolder was expanded first', async () => {
        const sub = path.join(dir, 'Sub');
        const inner = path.join(sub, 'Inner');
        fs.mkdirSync(inner, { recursive: true });
        fs.writeFileSync(path.join(inner, 'A.cs'), '');
        const project = await newProject();
        // Restoring the expansion asks for the subfolder before its parent is loaded (it is not found yet)
        await project.getFolderChildren(inner);
        await project.getRootChildren();
        await project.getFolderChildren(sub);
        await project.getFolderChildren(inner);
        expect([...project.getCollapsedState().keys()].map(key => path.relative(dir, key))).toEqual([path.join('Sub', 'Inner'), '', 'Sub']);
        let version = 0;
        vi.spyOn(ProjectItemsService.instance, 'version').mockImplementation(() => version);
        (ProjectItemsService.instance.evaluate as Mock).mockImplementation(async () => { version = 1; return undefined; });
        const load = vi.spyOn(project, 'loadFolderChildren');
        await project.evaluateItems();
        expect(load.mock.calls.map(([folder]) => path.relative(dir, folder))).toEqual(['', 'Sub', path.join('Sub', 'Inner')]);
        // The subfolder's new listing is in the tree, not thrown away by reading its parent afterwards
        load.mockClear();
        expect((await project.getFolderChildren(inner)).map(child => child.name)).toEqual(['A.cs']);
        expect(load).not.toHaveBeenCalled();
    });

    test('a project without packages, project references and assemblies still has its Dependencies node, first', async () => {
        const project = await newProject();
        expect(project.dependencies).toEqual([]);
        const children = await project.getRootChildren();
        expect(children[0]).toEqual(expect.objectContaining({ type: 'dependencies', name: 'Dependencies', nodeId: NodeIdService.generateDependenciesId(projectPath) }));
        expect(project.getDependencies().map(category => category.name)).toEqual(['Analyzers', 'Frameworks', 'Packages', 'Projects', 'Assemblies']);
    });

    test('an old-style project without references has it too, and every project can be expanded', async () => {
        fs.writeFileSync(projectPath, '<?xml version="1.0" encoding="utf-8"?>\n<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">\n'
            + '  <ItemGroup>\n    <Compile Include="Program.cs" />\n  </ItemGroup>\n</Project>\n');
        fs.rmSync(path.join(dir, 'Program.cs'));
        fs.rmSync(path.join(dir, 'Old.cs'));
        const project = await newProject();
        expect((await project.getRootChildren()).map(child => child.type)).toEqual(['dependencies']);
        expect(await project.hasAnyChildren()).toBe(true);
    });

    test('a folder named build, packages or coverage shows when the project includes files from it (review A1-09)', async () => {
        for (const name of ['build', 'packages', 'coverage', 'obj']) {
            fs.mkdirSync(path.join(dir, name));
            fs.writeFileSync(path.join(dir, name, 'File.cs'), '');
        }
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: ['build', 'packages', 'obj'].map(name => ({ Identity: `${name}/File.cs`, FullPath: path.join(dir, name, 'File.cs') })) },
        }), dir));
        const names = (await (await newProject()).loadFolderChildren(dir)).map(node => node.name);
        expect(names).toEqual(expect.arrayContaining(['build', 'packages']));
        // no included files: stays hidden; obj never shows
        expect(names).not.toContain('coverage');
        expect(names).not.toContain('obj');
    });

    test('Dependencies > Frameworks lists the shared frameworks MSBuild evaluates, implicit ones included', async () => {
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: {
                Compile: [{ Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') }],
                FrameworkReference: [
                    { Identity: 'Microsoft.NETCore.App', IsImplicitlyDefined: 'true' },
                    { Identity: 'Microsoft.AspNetCore.App', IsImplicitlyDefined: 'true' },
                ],
            },
        }), dir));
        const project = await newProject();

        const categories = project.getDependencies();
        const frameworks = categories.find(category => category.name === 'Frameworks')!;
        expect(frameworks.hasChildren).toBe(true);
        const children = project.getDependenciesByCategory(NodeIdService.parse(frameworks.nodeId));
        expect(children.map(child => [child.type, child.name])).toEqual([
            ['frameworkReference', 'Microsoft.AspNetCore.App'],
            ['frameworkReference', 'Microsoft.NETCore.App'],
        ]);
    });

    test('Frameworks shows the FrameworkReference written in the project file while MSBuild has not answered', async () => {
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /></ItemGroup></Project>');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(undefined);
        const project = await newProject();

        const frameworks = project.getDependencies().find(category => category.name === 'Frameworks')!;
        expect(project.getDependenciesByCategory(NodeIdService.parse(frameworks.nodeId)).map(child => child.name)).toEqual(['Microsoft.AspNetCore.App']);
    });
});

describe('Project file tree after the items changed', () => {
    let dir: string;
    let projectPath: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'items-reload-'));
        projectPath = path.join(dir, 'Web.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>');
        fs.mkdirSync(path.join(dir, 'Pages'));
        fs.writeFileSync(path.join(dir, 'Pages', 'Index.cshtml'), '');
        fs.writeFileSync(path.join(dir, 'Pages', 'Index.cshtml.cs'), '');
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(undefined);
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    test('a file keeps the files nested under it when its folder is read again (Index.cshtml.cs under Index.cshtml)', async () => {
        const project = new Project(projectPath, { name: 'Web', path: 'Web.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        await project.getRootChildren();
        const pages = path.join(dir, 'Pages');
        const nestedUnder = async () => (await project.getFolderChildren(pages)).find(child => child.name === 'Index.cshtml')?.children?.map(child => child.name);
        expect(await nestedUnder()).toEqual(['Index.cshtml.cs']);

        // What a new item list does (Include In Project elsewhere in the project): the open folders are read again
        await (project as unknown as { reloadLoadedFolders(): Promise<void> }).reloadLoadedFolders();

        expect(await nestedUnder()).toEqual(['Index.cshtml.cs']);
    });
});
