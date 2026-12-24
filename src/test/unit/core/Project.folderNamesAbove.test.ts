// A project's watcher events were dropped when a folder above the project had the name of a skipped folder (build,
// packages, coverage, TestResults, .nuget...): the exclusion matched the path from the workspace folder, or the whole
// absolute path outside one. Nuke's build/_build.csproj, a repository under ~/coverage/ or ~/build/ got no live updates.
const workspaceFolders = vi.hoisted((): { uri: { fsPath: string } }[] => ([]));

vi.mock('vscode', () => {
    const watcher = () => ({ onDidCreate: vi.fn(), onDidChange: vi.fn(), onDidDelete: vi.fn(), dispose: vi.fn() });
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders, getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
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
import { Project } from '../../../core/Project';
import { parseMsbuildItems } from '../../../services/project/items/projectItems';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';
import { ShowAllFiles } from '../../../services/solution/showAllFiles';

type Handlers = {
    handleFileCreated(uri: { fsPath: string }): Promise<void>;
    handleFileChanged(uri: { fsPath: string }): Promise<void>;
};

describe.each([
    ['a folder named build above the project, outside a workspace folder', 'build/App', undefined],
    ['a folder named coverage above the project, outside a workspace folder', 'coverage/App', undefined],
    ['a folder named .nuget above the workspace folder', '.nuget/repo/App', '.nuget/repo'],
    ["Nuke's build project in the workspace folder", 'repo/build', 'repo'],
    ['a project under packages/ in the workspace folder', 'repo/packages/App', 'repo'],
])('%s', (_name, projectFolder, workspaceFolder) => {
    let root: string;
    let dir: string;
    let projectPath: string;

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folder-names-above-')));
        dir = path.join(root, projectFolder);
        fs.mkdirSync(dir, { recursive: true });
        projectPath = path.join(dir, 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(path.join(dir, 'Program.cs'), '');
        workspaceFolders.length = 0;
        if (workspaceFolder) {
            workspaceFolders.push({ uri: { fsPath: path.join(root, workspaceFolder) } });
        }
        ProjectItemsService.instance.invalidate(projectPath);
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(parseMsbuildItems(JSON.stringify({
            Items: { Compile: [{ Identity: 'Program.cs', FullPath: path.join(dir, 'Program.cs') }] },
        }), dir));
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); workspaceFolders.length = 0; });

    const newProject = async () => {
        const project = new Project(projectPath, { name: 'App', path: 'App.csproj', guid: 'g', typeGuid: 't' } as never);
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        return project as unknown as Handlers;
    };

    const evaluationsAfterCreating = async (project: Handlers, relative: string) => {
        const evaluate = ProjectItemsService.instance.evaluate as Mock;
        evaluate.mockClear();
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '');
        vi.useFakeTimers();
        try {
            await project.handleFileCreated({ fsPath: file });
            await vi.advanceTimersByTimeAsync(1000);
            return evaluate.mock.calls.length;
        } finally {
            vi.useRealTimers();
        }
    };

    test('a new file the item list does not know causes an evaluation', async () => {
        expect(await evaluationsAfterCreating(await newProject(), 'New.cs')).toBe(1);
    });

    test('an edit of the project file is read again', async () => {
        const project = await newProject();
        const parse = vi.spyOn(project as unknown as { parseProjectFile(): Promise<void> }, 'parseProjectFile');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup /></Project>');
        await project.handleFileChanged({ fsPath: projectPath });
        expect(parse).toHaveBeenCalledTimes(1);
    });

    test('a file in its own obj folder is still ignored', async () => {
        expect(await evaluationsAfterCreating(await newProject(), 'obj/Gen.cs')).toBe(0);
    });
});
