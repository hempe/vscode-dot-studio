// #26: drag and drop, Paste (copy and cut) and Delete on several nodes in F# projects edit the .fsproj as Visual Studio does
// (F# lists every compiled file, in compile order): on a copy of src/__fixtures__/fsharp-order with a second F# project (FsOther,
// referencing FsOrder) and a C# project (CsLib, whose .csproj must stay as it is). With dotnet installed, each case builds too.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { spawnSync } from 'child_process';
import { withDotnet } from '../../testSupport/dotnet';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = { answers: [] as (string | undefined)[], questions: [] as string[], errors: [] as string[] };

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    const nodeFs = require('fs');
    const ask = async (message: string, ...rest: unknown[]) => {
        if (!rest.some(item => typeof item === 'string')) {
            return undefined;
        }
        ui.questions.push(message);
        return ui.answers.shift();
    };
    return {
        EventEmitter,
        Position: class { constructor(public line: number, public character: number) { } },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        FileType: { File: 1, Directory: 2 },
        workspace: {
            createFileSystemWatcher: () => watcher,
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
            openTextDocument: async () => { throw new Error('no editor in unit tests'); },
            fs: {
                stat: async (uri: any) => ({ type: nodeFs.statSync(uri.fsPath).isDirectory() ? 2 : 1 }),
                rename: async (from: any, to: any) => nodeFs.renameSync(from.fsPath, to.fsPath),
                copy: async (from: any, to: any) => nodeFs.cpSync(from.fsPath, to.fsPath, { recursive: true }),
                delete: async (uri: any) => nodeFs.rmSync(uri.fsPath, { recursive: true }),
            },
        },
        window: {
            showInformationMessage: ask,
            showWarningMessage: ask,
            showErrorMessage: async (message: string) => { ui.errors.push(message); },
        },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../../core/Solution';
import { SolutionService } from '../../../../services/solution/solutionService';
import { SolutionActionService } from '../../../../services/solution/solutionActionService';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { clipboard, handlePaste } from '../../../../services/solution/actions/fileActions';
import { handleMultiAction } from '../../../../services/solution/actions/multiSelect';
import { NodeIdString } from '../../../../types/nodeId';

const fixture = path.join(__dirname, '../../../../__fixtures__/fsharp-order');
const TIMEOUT = 300000;

describe('F# projects: drag and drop, Paste and multi-select Delete edit the .fsproj (#26)', () => {
    let dir: string;
    let solution: Solution;
    const at = (...parts: string[]) => path.join(dir, ...parts);
    const fsOrder = () => at('FsOrder', 'FsOrder.fsproj');
    const fsOther = () => at('FsOther', 'FsOther.fsproj');
    const csLib = () => at('CsLib', 'CsLib.csproj');
    const items = (project: string) => [...fs.readFileSync(project, 'utf8').matchAll(/<(Compile|None) Include="([^"]+)"/g)].map(m => `${m[1]} ${m[2]}`);
    const fileNode = (...parts: string[]) => NodeIdService.generateFileId(at(...parts));
    const dirNode = (...parts: string[]) => NodeIdService.generateFolderId(at(...parts));
    const paste = async (operation: 'copy' | 'cut', target: NodeIdString, ...sources: string[]) => {
        clipboard.current = { paths: sources, operation };
        await handlePaste(NodeIdService.parse(target));
    };
    const build = (project: string) => {
        const result = spawnSync('dotnet', ['build', project, '-nologo', '-nodeReuse:false', '-p:UseSharedCompilation=false', '-clp:NoSummary'], { encoding: 'utf8' });
        return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
    };
    const expectBuilds = (project: string) => {
        const result = build(project);
        expect(result.output).not.toMatch(/error (FS|CS|MSB)/);
        expect(result.ok).toBe(true);
    };
    const csprojBefore = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n';

    beforeEach(async () => {
        ui.answers = [];
        ui.questions = [];
        ui.errors = [];
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fsharp-dnd-')));
        fs.cpSync(fixture, dir, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
        // A second F# library that uses FsOrder, and a C# library
        fs.mkdirSync(at('FsOther'));
        fs.writeFileSync(fsOther(), [
            '<Project Sdk="Microsoft.NET.Sdk">', '', '  <PropertyGroup>', '    <TargetFramework>net8.0</TargetFramework>', '  </PropertyGroup>', '',
            '  <ItemGroup>', '    <Compile Include="Other.fs" />', '  </ItemGroup>', '',
            '  <ItemGroup>', '    <ProjectReference Include="..\\FsOrder\\FsOrder.fsproj" />', '  </ItemGroup>', '', '</Project>', '',
        ].join('\n'));
        fs.writeFileSync(at('FsOther', 'Other.fs'), 'module FsOther.Other\n\nlet unit = FsOrder.Square 1.0\n');
        fs.mkdirSync(at('CsLib', 'Models'), { recursive: true });
        fs.writeFileSync(csLib(), csprojBefore);
        fs.writeFileSync(at('CsLib', 'Class1.cs'), 'namespace CsLib;\n\npublic class Class1 { }\n');
        fs.writeFileSync(at('CsLib', 'Class2.cs'), 'namespace CsLib;\n\npublic class Class2 { }\n');
        fs.writeFileSync(at('Order.slnx'), '<Solution>\n  <Project Path="FsOrder/FsOrder.fsproj" />\n  <Project Path="FsOther/FsOther.fsproj" />\n  <Project Path="CsLib/CsLib.csproj" />\n</Solution>\n');
        solution = new Solution(at('Order.slnx'));
        for (let i = 0; i < 100 && !solution.isInitialized; i++) await new Promise(r => setTimeout(r, 10));
        (SolutionService.current as any).activeSolution = solution;
    });

    afterEach(() => {
        (SolutionService.current as any).activeSolution = undefined;
        solution.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const dragReportIntoGeometry = () => SolutionActionService.moveNodes([fileNode('FsOrder', 'Report.fs')], dirNode('FsOrder', 'Geometry'), false);
    test('a file dragged into a folder: its Compile item keeps its place, only the Include changes', async () => {
        await dragReportIntoGeometry();
        expect(fs.existsSync(at('FsOrder', 'Geometry', 'Report.fs'))).toBe(true);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Geometry\\Report.fs', 'None README.md']);
        expect(ui.errors).toEqual([]);
    });
    withDotnet('a file dragged into a folder: the project builds', async () => {
        await dragReportIntoGeometry();
        expectBuilds(fsOrder());
    }, TIMEOUT);

    // The point of keeping the place: Types.fs defines what Area.fs uses; below it, the build would fail with FS0039
    const dragTypesIntoGeometry = () => SolutionActionService.moveNodes([fileNode('FsOrder', 'Types.fs')], dirNode('FsOrder', 'Geometry'), false);
    test('Types.fs dragged into Geometry stays first in the compile order, above the file that uses it', async () => {
        await dragTypesIntoGeometry();
        expect(fs.existsSync(at('FsOrder', 'Geometry', 'Types.fs'))).toBe(true);
        expect(items(fsOrder())).toEqual(['Compile Geometry\\Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'None README.md']);
    });
    withDotnet('Types.fs dragged into Geometry: the project still builds', async () => {
        await dragTypesIntoGeometry();
        expectBuilds(fsOrder());
    }, TIMEOUT);

    const dragReportToFsOther = () => SolutionActionService.moveNodes([fileNode('FsOrder', 'Report.fs')], NodeIdService.generateProjectId(fsOther()), false);
    test('a file dragged to another F# project leaves the first .fsproj and is added at the end of the other', async () => {
        await dragReportToFsOther();
        expect(fs.existsSync(at('FsOther', 'Report.fs'))).toBe(true);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'None README.md']);
        expect(items(fsOther())).toEqual(['Compile Other.fs', 'Compile Report.fs']);
        expect(ui.errors).toEqual([]);
    });
    withDotnet('a file dragged to another F# project: both build', async () => {
        await dragReportToFsOther();
        expectBuilds(fsOther());
    }, TIMEOUT);

    test('a folder dragged to another F# project takes its items along (Ctrl: copied, the first project keeps them)', async () => {
        await SolutionActionService.moveNodes([dirNode('FsOrder', 'Geometry')], NodeIdService.generateProjectId(fsOther()), true);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'None README.md']);
        expect(items(fsOther())).toEqual(['Compile Other.fs', 'Compile Geometry\\Area.fs']);
    });

    const copyReportInPlace = async () => {
        await paste('copy', fileNode('FsOrder', 'Report.fs'), at('FsOrder', 'Report.fs'));
        // The copy defines the same module: the user renames it, as in Visual Studio
        fs.writeFileSync(at('FsOrder', 'Report - Copy.fs'), fs.readFileSync(at('FsOrder', 'Report - Copy.fs'), 'utf8').replace('module FsOrder.Report', 'module FsOrder.ReportCopy'));
    };
    test('Copy and Paste in the same folder: "Report - Copy.fs" is added right below Report.fs', async () => {
        await copyReportInPlace();
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'Compile Report - Copy.fs', 'None README.md']);
    });
    withDotnet('Copy and Paste in the same folder: the project builds with the copy', async () => {
        await copyReportInPlace();
        expectBuilds(fsOrder());
    }, TIMEOUT);

    test('Copy and Paste of the first file in its folder: "Types - Copy.fs" right below Types.fs, not at the end', async () => {
        await paste('copy', fileNode('FsOrder', 'Types.fs'), at('FsOrder', 'Types.fs'));
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Types - Copy.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'None README.md']);
    });

    test('Copy and Paste into another folder of the project: the copy goes right below the original', async () => {
        await paste('copy', dirNode('FsOrder', 'Geometry'), at('FsOrder', 'Types.fs'));
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'None README.md']);
    });

    test('Copy and Paste of a folder in place: its copies right below the folder\'s last item', async () => {
        await paste('copy', NodeIdService.generateProjectId(fsOrder()), at('FsOrder', 'Geometry'));
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Geometry - Copy\\Area.fs', 'Compile Report.fs', 'None README.md']);
    });

    const cutReportIntoReports = async () => {
        fs.mkdirSync(at('FsOrder', 'Reports'));
        await paste('cut', dirNode('FsOrder', 'Reports'), at('FsOrder', 'Report.fs'));
    };
    test('Cut and Paste into a folder: the Include names the new path, in the same place', async () => {
        await cutReportIntoReports();
        expect(fs.existsSync(at('FsOrder', 'Reports', 'Report.fs'))).toBe(true);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Reports\\Report.fs', 'None README.md']);
    });
    withDotnet('Cut and Paste into a folder: the project builds', async () => {
        await cutReportIntoReports();
        expectBuilds(fsOrder());
    }, TIMEOUT);

    test('Cut and Paste of a folder to another F# project', async () => {
        await paste('cut', NodeIdService.generateProjectId(fsOther()), at('FsOrder', 'Geometry'));
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Report.fs', 'None README.md']);
        expect(items(fsOther())).toEqual(['Compile Other.fs', 'Compile Geometry\\Area.fs']);
    });

    const deleteGeometryAndReport = async () => {
        ui.answers = ['Delete'];
        await handleMultiAction('deleteFile', [dirNode('FsOrder', 'Geometry'), fileNode('FsOrder', 'Report.fs')]);
    };
    test('Delete on several selected nodes removes all their items', async () => {
        await deleteGeometryAndReport();
        expect(fs.existsSync(at('FsOrder', 'Report.fs'))).toBe(false);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'None README.md']);
    });
    withDotnet('Delete on several selected nodes: the project builds without them', async () => {
        await deleteGeometryAndReport();
        expectBuilds(fsOrder());
    }, TIMEOUT);

    test('Delete answered No keeps the files and the items', async () => {
        ui.answers = [undefined];
        await handleMultiAction('deleteFile', [fileNode('FsOrder', 'Report.fs'), fileNode('FsOrder', 'Types.fs')]);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'None README.md']);
    });

    test('C# projects stay as they are: drag, copy, cut and Delete only change files', async () => {
        ui.answers = ['Skip'];
        await SolutionActionService.moveNodes([fileNode('CsLib', 'Class1.cs')], dirNode('CsLib', 'Models'), false);
        await paste('copy', dirNode('CsLib', 'Models'), at('CsLib', 'Class2.cs'));
        await paste('cut', NodeIdService.generateProjectId(csLib()), at('FsOrder', 'README.md'));
        ui.answers = ['Delete'];
        await handleMultiAction('deleteFile', [fileNode('CsLib', 'Class2.cs'), fileNode('CsLib', 'Models', 'Class2.cs')]);
        expect(fs.existsSync(at('CsLib', 'Models', 'Class1.cs'))).toBe(true);
        expect(fs.existsSync(at('CsLib', 'README.md'))).toBe(true);
        expect(fs.readFileSync(csLib(), 'utf8')).toBe(csprojBefore);
        // The F# project the README came from no longer lists it
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs']);
    });

    test('a .cs file dragged from the C# project into an F# project gets a None item there (as a non-F# file)', async () => {
        ui.answers = ['Skip'];
        await SolutionActionService.moveNodes([fileNode('CsLib', 'Class1.cs')], NodeIdService.generateProjectId(fsOrder()), false);
        expect(items(fsOrder())).toEqual(['Compile Types.fs', 'Compile Geometry\\Area.fs', 'Compile Report.fs', 'None Class1.cs', 'None README.md']);
        expect(fs.readFileSync(csLib(), 'utf8')).toBe(csprojBefore);
    });
});
