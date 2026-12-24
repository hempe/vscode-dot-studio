// A multi-targeted project shows the shared frameworks of the framework its solution has active (Select Framework, else the
// Startup configuration's): the solution hands that to the project as a closure, so a Project needs no global SolutionService
// (architecture findings #3)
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

// The project must not reach the active solution for its framework
vi.mock('../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => { throw new Error('Project asked the global solution'); } },
}));

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Project } from '../../../core/Project';
import { NodeIdService } from '../../../services/solution/nodeIdService';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';
import { ShowAllFiles } from '../../../services/solution/showAllFiles';
import { registerTreeNodeContributors } from '../../../activation/contributions/treeNodes';

// The features' nodes and marks (test projects, Aspire, gRPC, packages), as the activation registers them
let unregisterTreeNodes: () => void;
beforeAll(() => { unregisterTreeNodes = registerTreeNodeContributors(); });
afterAll(() => unregisterTreeNodes());

describe('Project.frameworkNames with the active framework closure', () => {
    let dir: string;
    let projectPath: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'active-framework-'));
        projectPath = path.join(dir, 'Web.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFrameworks>net8.0;net9.0</TargetFrameworks></PropertyGroup></Project>');
        fs.mkdirSync(path.join(dir, 'obj'));
        fs.writeFileSync(path.join(dir, 'obj', 'project.assets.json'), JSON.stringify({
            targets: { 'net8.0': {}, 'net9.0': {} },
            project: {
                frameworks: {
                    'net8.0': { frameworkReferences: { 'Microsoft.NETCore.App': {} } },
                    'net9.0': { frameworkReferences: { 'Microsoft.NETCore.App': {}, 'Microsoft.AspNetCore.App': {} } },
                },
            },
        }));
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(undefined);
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    const newProject = async (activeFramework?: () => string | null) => {
        const project = new Project(projectPath, { name: 'Web', path: 'Web.csproj', guid: 'g', typeGuid: 't' } as never, () => false, () => [], activeFramework);
        // The constructor initializes in the background (parse, file tree)
        while (!project.isInitialized) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        return project;
    };
    const frameworkNames = (project: Project) => {
        const frameworks = project.getDependencies().find(category => category.name === 'Frameworks');
        return frameworks ? project.getDependenciesByCategory(NodeIdService.parse(frameworks.nodeId)).map(child => child.name) : [];
    };

    test('the solution\'s active framework picks the shared frameworks restore recorded for it', async () => {
        const project = await newProject(() => 'net9.0');
        expect(project.frameworks).toEqual(['net8.0', 'net9.0']);
        expect(frameworkNames(project)).toEqual(['Microsoft.AspNetCore.App', 'Microsoft.NETCore.App']);
    });

    test('an active framework the project does not target: its first framework', async () => {
        expect(frameworkNames(await newProject(() => 'net10.0'))).toEqual(['Microsoft.NETCore.App']);
    });

    test('no active framework: its first framework', async () => {
        expect(frameworkNames(await newProject(() => null))).toEqual(['Microsoft.NETCore.App']);
    });

    test('the closure is asked each time, so a new pick shows without a new project', async () => {
        let active: string | null = 'net8.0';
        const project = await newProject(() => active);
        expect(frameworkNames(project)).toEqual(['Microsoft.NETCore.App']);
        active = 'net9.0';
        expect(frameworkNames(project)).toEqual(['Microsoft.AspNetCore.App', 'Microsoft.NETCore.App']);
    });
});
