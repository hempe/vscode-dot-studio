vi.mock('vscode', () => {
    const watcher = () => ({ onDidCreate: vi.fn(), onDidChange: vi.fn(), onDidDelete: vi.fn(), dispose: vi.fn() });
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        EventEmitter: class { event = vi.fn(); fire = vi.fn(); dispose = vi.fn(); },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: { executeCommand: vi.fn() },
    };
}, { virtual: true });

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Project } from '../../../core/Project';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';
import { parseMsbuildItems } from '../../../services/project/items/projectItems';
import { ShowAllFiles } from '../../../services/solution/showAllFiles';
import { NodeIdService } from '../../../services/solution/nodeIdService';

// Visual Studio's F# project: the tree shows the files in compile order (the project file's), a folder where its first file is (#131, #282)
describe('F# project tree in compile order', () => {
    let dir: string;
    let project: Project | undefined;
    const at = (...parts: string[]) => path.join(dir, ...parts);

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'project-fsharp-order-')));
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    });
    afterEach(() => { project?.dispose(); fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const open = async (file: string, compile: string[], none: string[] = []) => {
        for (const item of [...compile, ...none]) {
            fs.mkdirSync(path.dirname(at(item)), { recursive: true });
            fs.writeFileSync(at(item), '');
        }
        const projectPath = at(file);
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        const items = parseMsbuildItems(JSON.stringify({
            Items: {
                Compile: compile.map(item => ({ Identity: item, FullPath: at(item) })),
                None: none.map(item => ({ Identity: item, FullPath: at(item) })),
            },
        }), dir)!;
        vi.spyOn(ProjectItemsService.instance, 'get').mockImplementation(p => p === projectPath ? items : undefined);
        project = new Project(projectPath, { name: path.parse(file).name, path: file, guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        return project;
    };

    test('the root shows the compiled files and folders in compile order, then the rest', async () => {
        const fs_ = await open('Lib.fsproj', ['Types.fs', 'Geometry/Area.fs', 'Report.fs', 'Api.fs'], ['README.md']);
        const names = (await fs_.getRootChildren()).map(child => child.name).filter(name => name !== 'Dependencies');
        expect(names).toEqual(['Types.fs', 'Geometry', 'Report.fs', 'Api.fs', 'README.md']);
    });

    test('a folder\'s own files in compile order', async () => {
        const fs_ = await open('Lib.fsproj', ['Geometry/Square.fs', 'Geometry/Circle.fs', 'Program.fs']);
        await fs_.getRootChildren();
        const names = (await fs_.getFolderChildren(at('Geometry'))).map(child => child.name);
        expect(names).toEqual(['Square.fs', 'Circle.fs']);
    });

    test('the nodes say where they can move: Move Up not on the first, Move Down not on the last; README is not in the order', async () => {
        const fs_ = await open('Lib.fsproj', ['Types.fs', 'Geometry/Area.fs', 'Report.fs'], ['README.md']);
        const children = await fs_.getRootChildren();
        const moves = Object.fromEntries(children.filter(child => child.name !== 'Dependencies').map(child => [child.name, child.compileOrder]));
        expect(moves).toEqual({
            'Types.fs': { up: false, down: true },
            Geometry: { up: true, down: true },
            'Report.fs': { up: true, down: false },
            'README.md': undefined,
        });
        const area = (await fs_.getFolderChildren(at('Geometry')))[0];
        expect(area.nodeId).toBe(NodeIdService.generateFileId(at('Geometry', 'Area.fs')));
        expect(area.compileOrder).toEqual({ up: false, down: false });
    });

    test('a C# project keeps the alphabetical order, folders first, and has no compile order', async () => {
        const cs = await open('App.csproj', ['Types.cs', 'Geometry/Area.cs', 'Api.cs']);
        const children = (await cs.getRootChildren()).filter(child => child.name !== 'Dependencies');
        expect(children.map(child => child.name)).toEqual(['Geometry', 'Api.cs', 'Types.cs']);
        expect(children.every(child => child.compileOrder === undefined)).toBe(true);
    });
});
