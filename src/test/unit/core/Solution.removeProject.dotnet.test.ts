// Solution.removeProject passes the path to dotnet without a shell (review A1-04)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return disposable; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
    }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => ({ onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } }),
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../core/Solution';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

beforeEach(() => { vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined); });
afterEach(() => { vi.restoreAllMocks(); });

import { execFileSync } from 'child_process';

const hasDotnet = (() => { try { execFileSync('dotnet', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

(hasDotnet ? describe : describe.skip)('Solution.removeProject', () => {
    it('does not run shell syntax in the path of the project', async () => {
        const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-removeproject-')));
        const marker = path.join(dir, 'injected');
        // Relative marker: the command runs in the solution folder; no ':' or '\\' so the name is valid on Windows too
        const folder = 'evil$(touch injected)';
        try {
            fs.mkdirSync(path.join(dir, folder), { recursive: true });
            fs.writeFileSync(path.join(dir, folder, 'Evil.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
            fs.writeFileSync(path.join(dir, 'App.slnx'), `<Solution>\n  <Project Path="${folder}/Evil.csproj" />\n</Solution>\n`);
            const solution = new Solution(path.join(dir, 'App.slnx'));
            await solution.ready;
            await solution.removeProject(path.join(dir, folder, 'Evil.csproj'));
            expect(fs.existsSync(marker)).toBe(false);
            expect(fs.readFileSync(path.join(dir, 'App.slnx'), 'utf8')).not.toContain('Evil.csproj');
            solution.dispose();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 60000);
    it('keeps the CRLF line ends of a .sln (and its lack of a BOM) when dotnet sln adds and removes a project', async () => {
        const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-slneol-')));
        try {
            fs.mkdirSync(path.join(dir, 'Lib'));
            fs.writeFileSync(path.join(dir, 'Lib', 'Lib.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
            const sln = path.join(dir, 'App.sln');
            fs.writeFileSync(sln, ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17', 'VisualStudioVersion = 17.0.31903.59',
                'MinimumVisualStudioVersion = 10.0.40219.1', 'Global', '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution', '\t\tDebug|Any CPU = Debug|Any CPU',
                '\tEndGlobalSection', 'EndGlobal', ''].join('\r\n'));
            const solution = new Solution(sln);
            await solution.ready;
            await solution.addProject(path.join(dir, 'Lib', 'Lib.csproj'));
            const added = fs.readFileSync(sln, 'utf8');
            expect(added).toContain('Lib.csproj');
            expect(added).not.toMatch(/[^\r]\n/);
            expect(added.startsWith('\uFEFF')).toBe(false);
            await solution.removeProject(path.join(dir, 'Lib', 'Lib.csproj'));
            const removed = fs.readFileSync(sln, 'utf8');
            expect(removed).not.toContain('Lib.csproj');
            expect(removed).not.toMatch(/[^\r]\n/);
            solution.dispose();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 120000);
    const classlib = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';
    const listed = (solutionFile: string) => execFileSync('dotnet', ['sln', solutionFile, 'list'], { encoding: 'utf8' });

    // #130: dotnet sln remove dropped every empty solution folder of the file; Visual Studio keeps them
    it('keeps the empty solution folders of a .sln, their nesting and the folder the project leaves empty', async () => {
        const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-slnfolders-')));
        try {
            for (const name of ['A', 'B']) {
                fs.mkdirSync(path.join(dir, name));
                fs.writeFileSync(path.join(dir, name, `${name}.csproj`), classlib);
            }
            const sln = path.join(dir, 'App.sln');
            const a = '{AAAAAAAA-0000-0000-0000-000000000001}';
            const b = '{BBBBBBBB-0000-0000-0000-000000000002}';
            const src = '{5C5C5C5C-0000-0000-0000-000000000003}';
            const lib = '{1B1B1B1B-0000-0000-0000-000000000004}';
            const empty = '{E0E0E0E0-0000-0000-0000-000000000005}';
            const top = '{70707070-0000-0000-0000-000000000006}';
            const folder = '{2150E333-8FDC-42A3-9474-1A3956D46DE8}';
            const cs = '{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}';
            fs.writeFileSync(sln, ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17', 'VisualStudioVersion = 17.0.31903.59',
                'MinimumVisualStudioVersion = 10.0.40219.1',
                `Project("${folder}") = "src", "src", "${src}"`, 'EndProject',
                `Project("${cs}") = "A", "A\\A.csproj", "${a}"`, 'EndProject',
                `Project("${folder}") = "lib", "lib", "${lib}"`, 'EndProject',
                `Project("${cs}") = "B", "B\\B.csproj", "${b}"`,
                '\tProjectSection(ProjectDependencies) = postProject', `\t\t${a} = ${a}`, '\tEndProjectSection', 'EndProject',
                `Project("${folder}") = "Empty", "Empty", "${empty}"`, 'EndProject',
                `Project("${folder}") = "Top", "Top", "${top}"`, 'EndProject',
                'Global', '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution', '\t\tDebug|Any CPU = Debug|Any CPU', '\tEndGlobalSection',
                '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution',
                `\t\t${a}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, `\t\t${a}.Debug|Any CPU.Build.0 = Debug|Any CPU`,
                `\t\t${b}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, `\t\t${b}.Debug|Any CPU.Build.0 = Debug|Any CPU`, '\tEndGlobalSection',
                '\tGlobalSection(NestedProjects) = preSolution', `\t\t${a} = ${src}`, `\t\t${b} = ${lib}`, `\t\t${empty} = ${lib}`, '\tEndGlobalSection',
                'EndGlobal', ''].join('\r\n'));
            const solution = new Solution(sln);
            await solution.ready;
            await solution.removeProject(path.join(dir, 'A', 'A.csproj'));
            const text = fs.readFileSync(sln, 'utf8');
            expect(text).not.toContain('A.csproj');
            expect(text).not.toContain(a);
            expect(text).not.toContain('ProjectDependencies');
            for (const name of ['src', 'lib', 'Empty', 'Top']) {
                expect(text).toContain(`Project("${folder}") = "${name}", "${name}", `);
            }
            expect(text).toContain(`\t\t${b} = ${lib}\r\n`);
            expect(text).toContain(`\t\t${empty} = ${lib}\r\n`);
            expect(text).toContain(`\t\t${b}.Debug|Any CPU.Build.0 = Debug|Any CPU\r\n`);
            expect(text).not.toMatch(/[^\r]\n/);
            expect(text.startsWith('\uFEFF')).toBe(false);
            expect(solution.getSolutionFolders().map(f => solution.getSolutionFolderPath(f.guid)).sort()).toEqual(['Top', 'lib', 'lib/Empty', 'src']);
            expect([...solution.projects.keys()].map(p => path.basename(p))).toEqual(['B.csproj']);
            expect(listed(sln)).toContain(path.join('B', 'B.csproj'));
            solution.dispose();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 120000);
    it('keeps the empty solution folders of a .slnx and the folder the project leaves empty', async () => {
        const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-slnxfolders-')));
        try {
            for (const name of ['A', 'B']) {
                fs.mkdirSync(path.join(dir, name));
                fs.writeFileSync(path.join(dir, name, `${name}.csproj`), classlib);
            }
            const slnx = path.join(dir, 'App.slnx');
            fs.writeFileSync(slnx, ['<Solution>', '  <Folder Name="/Empty/" />', '  <Folder Name="/lib/">', '    <Project Path="B/B.csproj">',
                '      <BuildDependency Project="A/A.csproj" />', '    </Project>', '  </Folder>', '  <Folder Name="/lib/inner/" />',
                '  <Folder Name="/src/">', '    <Project Path="A/A.csproj" />', '  </Folder>', '</Solution>', ''].join('\n'));
            const solution = new Solution(slnx);
            await solution.ready;
            await solution.removeProject(path.join(dir, 'A', 'A.csproj'));
            expect(fs.readFileSync(slnx, 'utf8')).toBe(['<Solution>', '  <Folder Name="/Empty/" />', '  <Folder Name="/lib/">', '    <Project Path="B/B.csproj" />',
                '  </Folder>', '  <Folder Name="/lib/inner/" />', '  <Folder Name="/src/" />', '</Solution>', ''].join('\n'));
            expect([...solution.projects.keys()].map(p => path.basename(p))).toEqual(['B.csproj']);
            expect(listed(slnx)).toContain(path.join('B', 'B.csproj'));
            solution.dispose();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 120000);
    it('keeps the CRLF line ends, BOM and XML declaration of a .slnx when dotnet sln adds and removes a project', async () => {
        const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-slnxeol-')));
        try {
            fs.mkdirSync(path.join(dir, 'Lib'));
            fs.writeFileSync(path.join(dir, 'Lib', 'Lib.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
            const slnx = path.join(dir, 'App.slnx');
            const header = '\uFEFF<?xml version="1.0" encoding="utf-8"?>\r\n';
            fs.writeFileSync(slnx, `${header}<Solution>\r\n  <Folder Name="/Docs/">\r\n    <File Path="readme.md" />\r\n  </Folder>\r\n</Solution>\r\n`);
            const solution = new Solution(slnx);
            await solution.ready;
            await solution.addProject(path.join(dir, 'Lib', 'Lib.csproj'));
            const added = fs.readFileSync(slnx, 'utf8');
            expect(added).toContain('Lib.csproj');
            expect(added.startsWith(`${header}<Solution>`)).toBe(true);
            expect(added).not.toMatch(/[^\r]\n/);
            await solution.removeProject(path.join(dir, 'Lib', 'Lib.csproj'));
            const removed = fs.readFileSync(slnx, 'utf8');
            expect(removed).not.toContain('Lib.csproj');
            expect(removed.startsWith(`${header}<Solution>`)).toBe(true);
            expect(removed).not.toMatch(/[^\r]\n/);
            solution.dispose();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 120000);
});
