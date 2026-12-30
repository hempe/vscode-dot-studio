// Solution.renameProject is all or nothing (review A1-15): when the solution file or a referencing project cannot be written (read-only,
// locked by another program on Windows), the project file gets its old name back and every file written so far its old text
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

const project = (refs: string[] = []) => `<Project Sdk="Microsoft.NET.Sdk">\r\n  <ItemGroup>\r\n${refs.map(r => `    <ProjectReference Include="${r}" />\r\n`).join('')}  </ItemGroup>\r\n</Project>\r\n`;

const sln = [
    '',
    'Microsoft Visual Studio Solution File, Format Version 12.00',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Lib", "src\\Lib\\Lib.csproj", "{00000001-0000-4000-8000-000000000000}"',
    'EndProject',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App", "src\\App\\App.csproj", "{00000002-0000-4000-8000-000000000000}"',
    'EndProject',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Tests", "tests\\Tests\\Tests.csproj", "{00000003-0000-4000-8000-000000000000}"',
    'EndProject',
    'Global',
    'EndGlobal',
    '',
].join('\r\n');

const slnx = '<Solution>\n  <Project Path="src/Lib/Lib.csproj" />\n  <Project Path="src/App/App.csproj" />\n  <Project Path="tests/Tests/Tests.csproj" />\n</Solution>\n';

describe.each([['App.sln', sln], ['App.slnx', slnx]])('Solution.renameProject in %s', (solutionName, solutionText) => {
    let dir: string;
    let files: Record<string, string>;
    const lib = () => path.join(dir, 'src', 'Lib', 'Lib.csproj');
    const renamed = () => path.join(dir, 'src', 'Lib', 'Core.csproj');
    const snapshot = () => Object.fromEntries(Object.keys(files).map(file => [file, fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), 'utf8') : undefined]));

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-renameproject-')));
        files = {
            [solutionName]: solutionText,
            [path.join('src', 'Lib', 'Lib.csproj')]: project(),
            [path.join('src', 'App', 'App.csproj')]: project(['..\\Lib\\Lib.csproj']),
            [path.join('tests', 'Tests', 'Tests.csproj')]: project(['..\\..\\src\\Lib\\Lib.csproj']),
        };
        for (const [file, text] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
            fs.writeFileSync(path.join(dir, file), text);
        }
    });

    afterEach(() => {
        for (const file of Object.keys(files)) {
            try { fs.chmodSync(path.join(dir, file), 0o644); } catch { /* renamed or gone */ }
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const open = async () => {
        const solution = new Solution(path.join(dir, solutionName));
        await solution.ready;
        return solution;
    };

    it('renames the file, the solution entry and the references', async () => {
        const solution = await open();
        try {
            await expect(solution.renameProject(lib(), 'Core')).resolves.toBe(renamed());
            expect(fs.existsSync(lib())).toBe(false);
            expect(fs.existsSync(renamed())).toBe(true);
            expect(fs.readFileSync(path.join(dir, solutionName), 'utf8')).toMatch(/src[\\/]Lib[\\/]Core\.csproj/);
            expect(fs.readFileSync(path.join(dir, 'src', 'App', 'App.csproj'), 'utf8')).toContain('..\\Lib\\Core.csproj');
            expect(fs.readFileSync(path.join(dir, 'tests', 'Tests', 'Tests.csproj'), 'utf8')).toContain('..\\..\\src\\Lib\\Core.csproj');
        } finally {
            solution.dispose();
        }
    });

    it('changes nothing when the solution file cannot be written', async () => {
        const solution = await open();
        const before = snapshot();
        fs.chmodSync(path.join(dir, solutionName), 0o444);
        try {
            await expect(solution.renameProject(lib(), 'Core')).rejects.toThrow();
            expect(fs.existsSync(renamed())).toBe(false);
            expect(snapshot()).toEqual(before);
        } finally {
            solution.dispose();
        }
    });

    it('puts everything back when a referencing project cannot be written', async () => {
        const solution = await open();
        const before = snapshot();
        // Tests comes after App in the solution: App's reference is written first and must be put back
        fs.chmodSync(path.join(dir, 'tests', 'Tests', 'Tests.csproj'), 0o444);
        try {
            await expect(solution.renameProject(lib(), 'Core')).rejects.toThrow();
            expect(fs.existsSync(renamed())).toBe(false);
            expect(snapshot()).toEqual(before);
        } finally {
            solution.dispose();
        }
    });
});
