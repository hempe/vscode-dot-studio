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

// Symbolic links (Windows: junctions) in a project folder are part of the project for MSBuild, so the tree shows them (vscode-solution-explorer had the same gap)
const symlinks = process.platform === 'win32' ? describe.skip : describe;

symlinks('project folders with symbolic links', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'project-links-')));
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const project = async () => {
        const projectPath = path.join(dir, 'App', 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        const created = new Project(projectPath, { name: 'App', path: 'App/App.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!created.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        return created;
    };

    test('a linked file and a linked folder show, a dangling link does not', async () => {
        fs.mkdirSync(path.join(dir, 'App'));
        fs.mkdirSync(path.join(dir, 'Shared'));
        fs.writeFileSync(path.join(dir, 'Shared', 'Version.cs'), '');
        fs.symlinkSync(path.join(dir, 'Shared', 'Version.cs'), path.join(dir, 'App', 'Version.cs'));
        fs.symlinkSync(path.join(dir, 'Shared'), path.join(dir, 'App', 'SharedCode'));
        fs.symlinkSync(path.join(dir, 'Gone.cs'), path.join(dir, 'App', 'Gone.cs'));
        const children = await (await project()).getRootChildren();
        const names = children.map(child => `${child.type}:${child.name}`);
        expect(names).toEqual(expect.arrayContaining(['file:Version.cs', 'folder:SharedCode']));
        expect(names).not.toContain('file:Gone.cs');
    });
});
