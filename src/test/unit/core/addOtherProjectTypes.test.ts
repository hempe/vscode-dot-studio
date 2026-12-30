// Add Existing Project with a project type `dotnet sln add` cannot handle: a shared project (.shproj) makes it throw
// ("The imported file ... CodeSharing ... appears to be part of a Visual Studio component"), and so do .vcxproj, .pyproj,
// .njsproj and .wapproj; a plain .proj exits 0 without adding it. The solution entry is written the way Visual Studio writes it.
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
            textDocuments: [],
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showErrorMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

// What `dotnet sln add` does on this machine for these types: throws for the Visual Studio-only ones, nothing for a plain .proj
const dotnetSlnAdd = vi.fn();
vi.mock('../../../services/solution/dotnetSlnAdd', () => ({ dotnetSlnAdd: (...args: unknown[]) => dotnetSlnAdd(...args) }));

import { Solution } from '../../../core/Solution';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const fixture = path.join(__dirname, '..', '..', '..', '__fixtures__', 'any-project-types');

const SLN_WITHOUT_SHARED = [
    'Microsoft Visual Studio Solution File, Format Version 12.00',
    '# Visual Studio Version 17',
    'VisualStudioVersion = 17.0.31903.59',
    'MinimumVisualStudioVersion = 10.0.40219.1',
    'Project("{42EA0DBD-9CF1-443E-919E-BE9C484E4577}") = "Db", "Db\\Db.sqlproj", "{CCCCCCCC-0000-0000-0000-000000000001}"',
    'EndProject',
    'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "Libs", "Libs", "{EEEEEEEE-0000-0000-0000-000000000009}"',
    'EndProject',
    'Global',
    '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution',
    '\t\tDebug|Any CPU = Debug|Any CPU',
    '\tEndGlobalSection',
    'EndGlobal',
    '',
].join('\r\n');

const SLNX_WITHOUT_SHARED = [
    '<Solution>',
    '  <Folder Name="/Libs/" />',
    '  <Project Path="Db/Db.sqlproj" Type="42ea0dbd-9cf1-443e-919e-be9c484e4577" />',
    '</Solution>',
    '',
].join('\n');

const failure = (file: string) => new Error(`dotnet sln add failed: Unhandled exception: The imported file "$(MSBuildExtensionsPath32)/Microsoft/VisualStudio/v$(VisualStudioVersion)/CodeSharing/Microsoft.CodeSharing.Common.Default.props" does not exist and appears to be part of a Visual Studio component. ${file}`);

describe('Add Existing Project for a project dotnet sln add cannot add', () => {
    let dir: string;
    let solution: Solution | undefined;

    beforeEach(() => {
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'add-other-project-')));
        fs.cpSync(fixture, dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'Test.sln'), SLN_WITHOUT_SHARED);
        fs.writeFileSync(path.join(dir, 'Test.slnx'), SLNX_WITHOUT_SHARED);
        dotnetSlnAdd.mockReset();
        dotnetSlnAdd.mockImplementation(async (_solution: string, projects: string[]) => {
            if (!projects[0].endsWith('.proj')) {
                throw failure(projects[0]);
            }
        });
    });
    afterEach(() => { solution?.dispose(); solution = undefined; fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const open = async (file: string) => {
        solution = new Solution(path.join(dir, file));
        await solution.ready;
        return solution;
    };
    const text = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');

    it('.sln: a shared project gets the entry Visual Studio writes (its type GUID and its own ProjectGuid, no configurations)', async () => {
        const s = await open('Test.sln');
        await s.addProject(path.join(dir, 'Shared', 'Shared.shproj'));
        expect(text('Test.sln')).toBe(SLN_WITHOUT_SHARED.replace('Global\r\n',
            'Project("{D954291E-2A0B-460D-934E-DC6B0785DB48}") = "Shared", "Shared\\Shared.shproj", "{CCCCCCCC-0000-0000-0000-000000000003}"\r\nEndProject\r\nGlobal\r\n'));
        expect(s.projects.has(path.join(dir, 'Shared', 'Shared.shproj'))).toBe(true);
    });

    it('.sln: into a solution folder, with its NestedProjects entry', async () => {
        const s = await open('Test.sln');
        await s.addProject(path.join(dir, 'Shared', 'Shared.shproj'), 'Libs');
        const result = text('Test.sln');
        expect(result).toContain('Project("{D954291E-2A0B-460D-934E-DC6B0785DB48}") = "Shared", "Shared\\Shared.shproj", "{CCCCCCCC-0000-0000-0000-000000000003}"\r\nEndProject\r\nGlobal');
        expect(result).toContain('\tGlobalSection(NestedProjects) = preSolution\r\n\t\t{CCCCCCCC-0000-0000-0000-000000000003} = {EEEEEEEE-0000-0000-0000-000000000009}\r\n\tEndGlobalSection');
    });

    it('.slnx: a shared project gets a Project element without Type (the .slnx knows .shproj)', async () => {
        const s = await open('Test.slnx');
        await s.addProject(path.join(dir, 'Shared', 'Shared.shproj'));
        expect(text('Test.slnx')).toBe(SLNX_WITHOUT_SHARED.replace('</Solution>', '  <Project Path="Shared/Shared.shproj" />\n</Solution>'));
        expect(s.projects.has(path.join(dir, 'Shared', 'Shared.shproj'))).toBe(true);
    });

    it('.slnx: into a solution folder', async () => {
        const s = await open('Test.slnx');
        await s.addProject(path.join(dir, 'Shared', 'Shared.shproj'), 'Libs');
        expect(text('Test.slnx')).toContain('  <Folder Name="/Libs/">\n    <Project Path="Shared/Shared.shproj" />\n  </Folder>');
    });

    it('.slnx: a type the .slnx does not know by its extension gets its Type (a Python project)', async () => {
        fs.mkdirSync(path.join(dir, 'Py'));
        fs.writeFileSync(path.join(dir, 'Py', 'Py.pyproj'), '<Project><PropertyGroup><ProjectGuid>22222222-0000-0000-0000-000000000002</ProjectGuid></PropertyGroup></Project>');
        const s = await open('Test.slnx');
        await s.addProject(path.join(dir, 'Py', 'Py.pyproj'));
        expect(text('Test.slnx')).toContain('<Project Path="Py/Py.pyproj" Type="888888a0-9f3d-457c-b088-3a5042f75d52" />');
    });

    it('a plain .proj, which dotnet sln add skips with exit code 0, is written too', async () => {
        fs.mkdirSync(path.join(dir, 'Build'));
        fs.writeFileSync(path.join(dir, 'Build', 'build.proj'), '<Project><Target Name="Build" /></Project>');
        const s = await open('Test.sln');
        await s.addProject(path.join(dir, 'Build', 'build.proj'));
        expect(text('Test.sln')).toMatch(/Project\("\{13B669BE-BB05-4DDF-9536-439F39A36129\}"\) = "build", "Build\\build\.proj", "\{[0-9A-F-]{36}\}"\r\nEndProject\r\nGlobal/);
    });

    it('a project already in the solution is refused with a message', async () => {
        const s = await open('Test.sln');
        await s.addProject(path.join(dir, 'Shared', 'Shared.shproj'));
        await expect(s.addProject(path.join(dir, 'Shared', 'Shared.shproj'))).rejects.toThrow(/already/);
    });

    it('a C# project dotnet sln add fails for still reports the failure', async () => {
        fs.mkdirSync(path.join(dir, 'App'));
        fs.writeFileSync(path.join(dir, 'App', 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />');
        const s = await open('Test.sln');
        await expect(s.addProject(path.join(dir, 'App', 'App.csproj'))).rejects.toThrow(/dotnet sln add failed/);
        expect(text('Test.sln')).toBe(SLN_WITHOUT_SHARED);
    });
});
