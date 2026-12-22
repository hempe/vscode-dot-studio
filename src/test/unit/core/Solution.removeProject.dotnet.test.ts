// Solution.removeProject passes the path to dotnet without a shell (review A1-04)
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('vscode', () => {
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
}, { virtual: true });

jest.mock('../../../core/constants', () => ({
    ...jest.requireActual('../../../core/constants'),
    isSystemPath: () => false,
}));

import { Solution } from '../../../core/Solution';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

beforeEach(() => { jest.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined); });
afterEach(() => jest.restoreAllMocks());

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
