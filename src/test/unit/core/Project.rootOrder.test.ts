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

// Visual Studio's order at a project's root: Dependencies, Properties, wwwroot, then the other folders and the files
describe('project root order', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'project-root-order-')));
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    test('wwwroot comes right after Properties, before the other folders', async () => {
        for (const folder of ['Controllers', 'Models', 'Properties', 'wwwroot']) {
            fs.mkdirSync(path.join(dir, folder));
            fs.writeFileSync(path.join(dir, folder, 'x.txt'), '');
        }
        fs.writeFileSync(path.join(dir, 'Program.cs'), '');
        const projectPath = path.join(dir, 'Web.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        const project = new Project(projectPath, { name: 'Web', path: 'Web.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        const names = (await project.getRootChildren()).map(child => child.name);
        expect(names.filter(name => name !== 'Dependencies')).toEqual(['Properties', 'wwwroot', 'Controllers', 'Models', 'Program.cs']);
    });
});
