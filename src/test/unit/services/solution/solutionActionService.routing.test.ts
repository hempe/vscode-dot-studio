// SolutionActionService is the router of the Solution Explorer's actions: each context-menu action reaches the code
// that does it, with the node it was chosen on. The handlers themselves have their own tests; here they only record.

/** What reached which handler, in order */
const mockCalls: unknown[][] = [];
function mockRecord(name: string) {
    return (...args: unknown[]) => { mockCalls.push([name, ...args]); return Promise.resolve(); };
}
/** A panel's entry point, called by its loader with the extension context first (features/loaders.ts): recorded without it */
function mockRecordWithContext(name: string) {
    return (_context: unknown, ...args: unknown[]) => mockRecord(name)(...args);
}
const mockSolution = { current: undefined as { isTemporary?: boolean; solutionPath: string } | undefined };
/** Settings the tests set, by full key */
const mockSettings: Record<string, unknown> = {};
/** What dotnet watch answers for Start Without Debugging with Hot Reload (#98): false for a .NET Framework project */
const mockWatch = { runs: true };
const mockUi = { errors: [] as string[], infos: [] as string[], terminals: [] as any[], clipboard: [] as string[], tasks: [] as any[], commands: [] as unknown[][] };

vi.mock('vscode', () => ({
    Uri: { file: (p: string) => ({ fsPath: p }) },
    EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
    workspace: { workspaceFolders: undefined, getConfiguration: (section?: string) => ({ get: (key: string, fallback: unknown) => mockSettings[`${section}.${key}`] ?? fallback }) },
    window: {
        showErrorMessage: async (message: string) => { mockUi.errors.push(message); },
        showInformationMessage: async (message: string) => { mockUi.infos.push(message); },
        showWarningMessage: async () => undefined,
        createTerminal: (options: any) => { const terminal = { options, shown: false, show() { terminal.shown = true; } }; mockUi.terminals.push(terminal); return terminal; },
    },
    commands: { executeCommand: async (...args: unknown[]) => { mockUi.commands.push(args); } },
    env: { clipboard: { writeText: async (text: string) => { mockUi.clipboard.push(text); } } },
    tasks: {
        executeTask: async (task: any) => {
            if (task.definition.target.includes('fails')) { throw new Error('no dotnet'); }
            mockUi.tasks.push(task);
        },
    },
}));

const mockLogLines: string[] = [];
vi.mock('../../../../core/logger', () => {
    const record = (...args: unknown[]) => { mockLogLines.push(args.map(String).join(' ')); };
    return { logger: () => ({ info: record, warn: record, error: record, debug: record, trace: record }) };
});
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => mockSolution.current, saveTemporaryAs: mockRecord('saveTemporaryAs') },
}));
vi.mock('../../../../services/build/dotnetTaskProvider', () => ({
    DOTNET_TASK_TYPE: 'dotnet',
    createDotnetTask: (definition: unknown) => ({ definition }),
}));
vi.mock('../../../../services/project/userSecrets', () => ({ manageUserSecrets: mockRecord('manageUserSecrets') }));
vi.mock('../../../../services/debug/launchSettings', () => ({ openLaunchSettings: mockRecord('openLaunchSettings') }));
vi.mock('../../../../services/solution/actions/loadActions', () => ({
    unloadProjects: mockRecord('unloadProjects'),
    reloadProjects: mockRecord('reloadProjects'),
    loadDependencies: mockRecord('loadDependencies'),
    saveAsSolutionFilter: mockRecord('saveAsSolutionFilter'),
}));
vi.mock('../../../../services/solution/unloadedVisibility', () => ({ UnloadedVisibility: { set: mockRecord('UnloadedVisibility.set') } }));
vi.mock('../../../../services/build/pack', () => ({ packStarted: mockRecord('packStarted') }));
vi.mock('../../../../webview/providers/ConfigurationManagerPanel', () => ({ ConfigurationManagerPanel: { show: mockRecordWithContext('ConfigurationManagerPanel.show') } }));
vi.mock('../../../../webview/providers/StartupProjectsPanel', () => ({ StartupProjectsPanel: { show: mockRecordWithContext('StartupProjectsPanel.show') } }));
vi.mock('../../../../webview/providers/PublishPanel', () => ({ PublishPanel: { show: mockRecordWithContext('PublishPanel.show') } }));
vi.mock('../../../../webview/providers/ProjectPropertiesPanel', () => ({ ProjectPropertiesPanel: { show: mockRecordWithContext('ProjectPropertiesPanel.show') } }));
vi.mock('../../../../webview/providers/FilePropertiesPanel', () => ({ FilePropertiesPanel: { show: mockRecordWithContext('FilePropertiesPanel.show') } }));
vi.mock('../../../../webview/providers/TemplateWizardPanel', () => ({
    openNewProjectWizard: mockRecordWithContext('openNewProjectWizard'),
    openNewItemWizard: undefined, openNewSolutionItemWizard: undefined, openNewSolutionWizard: undefined,
}));
vi.mock('../../../../services/code/codeCleanup/codeCleanup', () => ({ runCodeCleanup: mockRecord('runCodeCleanup') }));
vi.mock('../../../../services/code/namespaceSync/runSyncNamespaces', () => ({ runSyncNamespaces: mockRecord('runSyncNamespaces') }));
vi.mock('../../../../services/nuget/updateToLatest', () => ({ updateToLatest: mockRecord('updateToLatest') }));
vi.mock('../../../../services/nuget/addPackage', () => ({ addPackage: mockRecord('addPackage') }));
vi.mock('../../../../services/refactoring/refactorings', () => ({
    Refactorings: class { generateTypeScriptForFile = mockRecord('generateTypeScriptForFile'); },
}));
vi.mock('../../../../webview/providers/RefactoringPanel', () => ({ RefactoringPanel: { pick: mockRecord('RefactoringPanel.pick') } }));
vi.mock('../../../../services/templates/templateService', () => ({
    projectForPath: (p: string) => p.startsWith('/repo/App/') ? '/repo/App/App.csproj' : undefined,
}));
vi.mock('../../../../services/debug/debugConfigService', () => ({
    DebugConfigService: { startProject: mockRecord('startProject'), chooseLaunchProfile: mockRecord('chooseLaunchProfile') },
}));
vi.mock('../../../../services/debug/hotReload/startWithHotReload', () => ({
    startWithHotReload: mockRecord('startWithHotReload'),
    startWithoutDebuggingUnderWatch: async (projectPath: string) => { mockCalls.push(['startWithoutDebuggingUnderWatch', projectPath]); return mockWatch.runs; },
}));
vi.mock('../../../../services/serviceReferences/serviceReferenceService', () => ({
    addServiceReference: mockRecord('addServiceReference'),
    updateServiceReference: mockRecord('updateServiceReference'),
    removeServiceReferenceWithConfirmation: mockRecord('removeServiceReference'),
}));
vi.mock('../../../../services/grpc/grpcReferenceService', () => ({
    updateGrpcReference: mockRecord('updateGrpcReference'),
    removeGrpcReference: mockRecord('removeGrpcReference'),
}));
vi.mock('../../../../webview/providers/EfFormPanel', () => ({ openEfFormFromMenu: mockRecord('openEfForm') }));
const mockFileClipboard = vi.hoisted((): { current: unknown } => ({ current: null }));
const mockSolutionClipboard = vi.hoisted((): { current: unknown[] } => ({ current: [] }));
vi.mock('../../../../services/solution/actions/fileActions', () => ({
    clipboard: mockFileClipboard,
    solutionClipboard: mockSolutionClipboard,
    handleAddExistingItem: mockRecord('handleAddExistingItem'),
    handleCopy: mockRecord('handleCopy'),
    // As the real one: the file clipboard holds what was cut
    handleCut: (...args: unknown[]) => { mockFileClipboard.current = { operation: 'cut' }; return mockRecord('handleCut')(...args); },
    handleDeleteFile: mockRecord('handleDeleteFile'),
    handleItemMembership: mockRecord('handleItemMembership'),
    handleOpenFile: mockRecord('handleOpenFile'),
    handlePaste: mockRecord('handlePaste'),
    handleRemoveLink: mockRecord('handleRemoveLink'),
    handleRemoveMissingItem: mockRecord('handleRemoveMissingItem'),
    handleRevealInExplorer: mockRecord('handleRevealInExplorer'),
    // The projects that link a file from outside their folder
    projectsLinking: (p: string) => p === '/repo/Shared/Link.cs' ? [{ projectPath: '/repo/Lib/Lib.csproj' }, { projectPath: '/repo/App/App.csproj' }] : [],
    createFile: mockRecord('createFile'),
    createFolder: mockRecord('createFolder'),
}));
vi.mock('../../../../services/solution/actions/solutionFileActions', () => ({
    handleAddExistingProject: mockRecord('handleAddExistingProject'),
    handleAddSolutionFolder: mockRecord('handleAddSolutionFolder'),
    handleAddSolutionItem: mockRecord('handleAddSolutionItem'),
    handleDeleteProject: mockRecord('handleDeleteProject'),
    handleRemoveProject: mockRecord('handleRemoveProject'),
    handleRemoveSolutionFolder: mockRecord('handleRemoveSolutionFolder'),
    handleRemoveSolutionItem: mockRecord('handleRemoveSolutionItem'),
    handleSetStartupProject: mockRecord('handleSetStartupProject'),
    solutionFolderPathOf: (node: { name: string }) => `/${node.name}/`,
}));
vi.mock('../../../../services/solution/actions/renameActions', () => ({ handleRename: mockRecord('handleRename') }));
vi.mock('../../../../services/solution/actions/referenceActions', () => ({
    handleAddAssemblyReference: mockRecord('handleAddAssemblyReference'),
    handleAddProjectReference: mockRecord('handleAddProjectReference'),
    handleManageNuGetPackages: mockRecord('handleManageNuGetPackages'),
    handleManageNuGetPackagesForSolution: mockRecord('handleManageNuGetPackagesForSolution'),
    handleRemoveDependency: mockRecord('handleRemoveDependency'),
    handleRestoreDependencies: mockRecord('handleRestoreDependencies'),
}));
vi.mock('../../../../services/solution/actions/dragDrop', () => ({ moveNodes: mockRecord('moveNodes') }));
vi.mock('../../../../services/solution/actions/multiSelect', () => ({ handleMultiAction: mockRecord('handleMultiAction'), multiSelectActions: mockRecord('multiSelectActions') }));

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { SolutionActionService, solutionClipboard } from '../../../../services/solution/solutionActionService';
import { initFeatures } from '../../../../features/loaders';

// The panels' loaders need the context activate() hands over
beforeAll(() => { initFeatures({} as never); });
import { NodeId } from '../../../../services/solution/nodeIdService';
import { ProjectActionCmd } from '../../../../types/commands/project-action';
import { NodeIdString } from '../../../../types/nodeId';

const sln = '/repo/App.sln';
const project = '/repo/App/App.csproj';
const fileNode: NodeId = { type: 'file', path: '/repo/App/Program.cs' };
const folderNode: NodeId = { type: 'folder', path: '/repo/App/Models' };
const projectNode: NodeId = { type: 'project', path: project };
const solutionNode: NodeId = { type: 'solution', path: sln };
const encode = (node: NodeId) => Buffer.from(JSON.stringify(node), 'utf8').toString('base64url') as unknown as NodeIdString;
const run = (action: string, node: NodeId, extra: object = {}) =>
    SolutionActionService.handleProjectAction({ action, nodeId: encode(node), ...extra } as ProjectActionCmd);

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => { });
    mockCalls.length = 0;
    mockFileClipboard.current = null;
    solutionClipboard.current = [];
    Object.assign(mockUi, { errors: [], infos: [], terminals: [], clipboard: [], tasks: [], commands: [] });
    mockSolution.current = { solutionPath: sln };
});
afterEach(() => { vi.restoreAllMocks(); });

describe('each action reaches the handler that does it, with the node it was chosen on', () => {
    const solutionFolder: NodeId = { type: 'solutionFolder', name: 'src', path: sln, guid: 'G', parentGuid: undefined };
    const solutionItem: NodeId = { type: 'solutionItem', name: 'README.md', guid: 'G', path: '/repo/README.md' };
    const dependency: NodeId = { type: 'dependency', path: project, category: 'packages', name: 'Serilog' };
    const routes: [string, NodeId, string][] = [
        ['openFile', fileNode, 'handleOpenFile'],
        ['editProjectFile', projectNode, 'handleOpenFile'],
        ['addExistingItem', folderNode, 'handleAddExistingItem'],
        ['deleteFile', fileNode, 'handleDeleteFile'],
        ['revealInExplorer', fileNode, 'handleRevealInExplorer'],
        ['removeLink', fileNode, 'handleRemoveLink'],
        ['removeFromProject', fileNode, 'handleRemoveMissingItem'],
        ['copy', fileNode, 'handleCopy'],
        ['cut', fileNode, 'handleCut'],
        ['paste', folderNode, 'handlePaste'],
        ['removeSolutionItem', solutionItem, 'handleRemoveSolutionItem'],
        ['addExistingProject', solutionNode, 'handleAddExistingProject'],
        ['addSolutionFolder', solutionNode, 'handleAddSolutionFolder'],
        ['removeSolutionFolder', solutionFolder, 'handleRemoveSolutionFolder'],
        ['addSolutionItem', solutionFolder, 'handleAddSolutionItem'],
        ['removeProject', projectNode, 'handleRemoveProject'],
        ['deleteProject', projectNode, 'handleDeleteProject'],
        ['setStartupProject', projectNode, 'handleSetStartupProject'],
        ['manageNuGetPackages', projectNode, 'handleManageNuGetPackages'],
        ['manageNuGetPackagesForSolution', solutionNode, 'handleManageNuGetPackagesForSolution'],
        ['addProjectReference', projectNode, 'handleAddProjectReference'],
        ['addAssemblyReference', projectNode, 'handleAddAssemblyReference'],
        ['restoreDependencies', projectNode, 'handleRestoreDependencies'],
        ['removeDependency', dependency, 'handleRemoveDependency'],
    ];
    it.each(routes)('%s on a %s node', async (action, node, handler) => {
        await run(action, node);
        expect(mockCalls).toEqual([[handler, node]]);
    });

    describe('Cut and Paste of projects and solution folders (Visual Studio: a move in the solution)', () => {
        const solutionNode: NodeId = { type: 'solution', path: sln };
        it('Cut on a project, Paste on a solution folder moves it there as a drop would', async () => {
            await run('cut', projectNode);
            expect(mockCalls).toEqual([]);
            await run('paste', solutionFolder);
            expect(mockCalls).toEqual([['moveNodes', [encode(projectNode)], encode(solutionFolder), false]]);
        });

        it('Paste on the solution moves a cut solution folder to the top level', async () => {
            await run('cut', solutionFolder);
            await run('paste', solutionNode);
            expect(mockCalls).toEqual([['moveNodes', [encode(solutionFolder)], encode(solutionNode), false]]);
        });

        it('pastes only once (a cut is gone after the paste)', async () => {
            await run('cut', projectNode);
            await run('paste', solutionFolder);
            mockCalls.length = 0;
            await run('paste', solutionFolder);
            expect(mockCalls).toEqual([]);
            expect(mockUi.infos).toEqual(['Nothing to paste']);
        });

        it('a file cut afterwards replaces the cut project (one clipboard)', async () => {
            await run('cut', projectNode);
            await run('cut', fileNode);
            mockCalls.length = 0;
            await run('paste', solutionFolder);
            expect(mockCalls).toEqual([]);
            expect(mockUi.infos).toEqual(['Files and folders are pasted into a project or a folder of one, not into a solution folder.']);
        });

        it('files still paste into projects and folders as before', async () => {
            await run('paste', folderNode);
            expect(mockCalls).toEqual([['handlePaste', folderNode]]);
        });
    });

    it("Update... on a package opens the project's NuGet manager at that package", async () => {
        await run('updatePackage', dependency);
        expect(mockUi.commands).toEqual([['shinobi.openNuGetManager', project, { packageId: 'Serilog' }]]);
    });

    it('Update to Latest Version on a package updates it in its project, without the manager (#89)', async () => {
        await run('updateToLatestVersion', dependency);
        expect(mockCalls).toEqual([['updateToLatest', project, 'Serilog']]);
        expect(mockUi.commands).toEqual([]);
    });

    it("Add Package... on a project's Packages node opens the search for that project (#91)", async () => {
        await run('addPackage', { type: 'dependencyCategory', path: project, name: 'packages' });
        expect(mockCalls).toEqual([['addPackage', project]]);
    });

    it('Exclude From Project and Include In Project change the membership the right way round', async () => {
        await run('excludeFromProject', fileNode);
        await run('includeInProject', fileNode);
        expect(mockCalls).toEqual([['handleItemMembership', fileNode, true], ['handleItemMembership', fileNode, false]]);
    });

    it('Rename passes the new name on', async () => {
        await run('rename', fileNode, { data: { newName: 'Main.cs', type: 'file', oldName: 'Program.cs' } });
        expect(mockCalls).toEqual([['handleRename', fileNode, 'Main.cs', 'file', 'Program.cs']]);
    });
});

describe('the log', () => {
    it('names the action and the node it runs on, not [object Object] (seen in the long-day check, 2026-12-25)', async () => {
        mockLogLines.length = 0;
        await run('openFile', fileNode);
        const line = mockLogLines.find(l => l.includes('Executing project action: openFile'));
        expect(line).toContain('/repo/App/Program.cs');
        expect(line).not.toContain('[object Object]');
    });
});

describe('project actions with the project path', () => {
    const byPath: [string, string, unknown[]][] = [
        ['startNewInstance', 'startProject', [project, false]],
        ['startWithoutDebugging', 'startProject', [project, true]],
        ['startWithHotReload', 'startWithHotReload', [project]],
        ['manageUserSecrets', 'manageUserSecrets', [project]],
        ['openLaunchSettings', 'openLaunchSettings', [project]],
        ['chooseLaunchProfile', 'chooseLaunchProfile', [project]],
        ['addServiceReference', 'addServiceReference', [project]],
        ['publish', 'PublishPanel.show', [project]],
        ['properties', 'ProjectPropertiesPanel.show', [project]],
        ['addMigration', 'openEfForm', ['addMigration', project]],
        ['enableMigrations', 'openEfForm', ['enableMigrations', project]],
        ['updateDatabase', 'openEfForm', ['updateDatabase', project]],
        ['removeMigration', 'openEfForm', ['removeMigration', project]],
        ['generateScript', 'openEfForm', ['generateScript', project]],
        ['listMigrations', 'openEfForm', ['listMigrations', project]],
        ['bundleMigrations', 'openEfForm', ['bundleMigrations', project]],
        ['optimizeDbContext', 'openEfForm', ['optimizeDbContext', project]],
        ['dropDatabase', 'openEfForm', ['dropDatabase', project]],
        ['checkPendingModelChanges', 'openEfForm', ['checkPendingModelChanges', project]],
        ['dbContextInfo', 'openEfForm', ['dbContextInfo', project]],
    ];
    it.each(byPath)('%s', async (action, handler, args) => {
        await run(action, projectNode);
        expect(mockCalls).toEqual([[handler, ...args]]);
    });

    it('Start Without Debugging with Hot Reload on runs the project under dotnet watch, or as usual when dotnet watch cannot (#98)', async () => {
        mockSettings['shinobi.debug.hotReloadOnStartWithoutDebugging'] = true;
        try {
            await run('startWithoutDebugging', projectNode);
            mockWatch.runs = false;
            await run('startWithoutDebugging', projectNode);
            await run('startNewInstance', projectNode);
        } finally {
            delete mockSettings['shinobi.debug.hotReloadOnStartWithoutDebugging'];
            mockWatch.runs = true;
        }
        expect(mockCalls).toEqual([
            ['startWithoutDebuggingUnderWatch', project],
            ['startWithoutDebuggingUnderWatch', project], ['startProject', project, true],
            ['startProject', project, false],
        ]);
    });

    it('Update and Remove of a service reference act on its folder', async () => {
        const reference: NodeId = { type: 'folder', path: '/repo/App/Connected Services/Weather' };
        await run('updateServiceReference', reference);
        await run('removeServiceReference', reference);
        expect(mockCalls).toEqual([['updateServiceReference', reference.path], ['removeServiceReference', reference.path]]);
    });

    it('Update and Remove of a gRPC reference name its project and .proto file', async () => {
        const grpc: NodeId = { type: 'grpcReference', path: '/repo/App/Protos/greet.proto', project };
        await run('updateGrpcReference', grpc);
        await run('removeGrpcReference', grpc);
        expect(mockCalls).toEqual([['updateGrpcReference', project, grpc.path], ['removeGrpcReference', project, grpc.path]]);
    });

    it('gRPC actions on another node do nothing', async () => {
        await run('updateGrpcReference', fileNode);
        await run('removeGrpcReference', fileNode);
        expect(mockCalls).toEqual([]);
    });

    it('Run Tests and Debug Tests run the tests of the project', async () => {
        await run('runTests', projectNode);
        await run('debugTests', projectNode);
        expect(mockUi.commands).toEqual([['shinobi.internal.runTests', project, false], ['shinobi.internal.runTests', project, true]]);
    });

    it('Pack runs dotnet pack on the project', async () => {
        await run('pack', projectNode);
        expect(mockCalls).toEqual([['packStarted', project]]);
        expect(mockUi.tasks.map(task => task.definition)).toEqual([{ type: 'dotnet', action: 'pack', target: project }]);
    });

    it('Unload Project and Reload Project mark the project in the active solution', async () => {
        await run('unloadProject', projectNode);
        await run('reloadProject', projectNode);
        expect(mockCalls).toEqual([['unloadProjects', sln, [project]], ['reloadProjects', sln, [project]]]);
    });

    it('Load Direct Dependencies and Load Entire Dependency Tree load what the project needs', async () => {
        await run('loadDirectDependencies', projectNode);
        await run('loadEntireDependencyTree', projectNode);
        expect(mockCalls).toEqual([['loadDependencies', sln, [project], 'direct'], ['loadDependencies', sln, [project], 'tree']]);
    });

    it('Save As Solution Filter saves the active solution\'s loaded projects', async () => {
        await run('saveAsSolutionFilter', solutionNode);
        expect(mockCalls).toEqual([['saveAsSolutionFilter', mockSolution.current]]);
    });

    it('Show / Hide Unloaded Projects', async () => {
        await run('showUnloadedProjects', solutionNode);
        await run('hideUnloadedProjects', solutionNode);
        expect(mockCalls).toEqual([['UnloadedVisibility.set', true], ['UnloadedVisibility.set', false]]);
    });

    it('Unload Project without a solution does nothing', async () => {
        mockSolution.current = undefined;
        await run('unloadProject', projectNode);
        expect(mockCalls).toEqual([]);
    });

    it('Copy Full Path puts the path on the clipboard', async () => {
        await run('copyFullPath', fileNode);
        expect(mockUi.clipboard).toEqual([fileNode.path]);
    });

    it('Copy Full Path writes the drive letter in upper case, as Visual Studio does (VS Code opens folders as c:\\...)', async () => {
        await run('copyFullPath', { type: 'folder', path: 'c:\\Users\\me\\src\\Shop.Core\\Catalog' });
        await run('copyFullPath', { type: 'file', path: 'c:\\Users\\me\\src\\Shop.Core\\Catalog\\Product.cs' });
        expect(mockUi.clipboard).toEqual(['C:\\Users\\me\\src\\Shop.Core\\Catalog', 'C:\\Users\\me\\src\\Shop.Core\\Catalog\\Product.cs']);
    });
});

describe('Open in Terminal', () => {
    it('on a project opens a terminal named after it in the project folder', async () => {
        await run('openInTerminal', projectNode);
        expect(mockUi.terminals).toHaveLength(1);
        expect(mockUi.terminals[0].options).toEqual({ name: 'App', cwd: '/repo/App' });
        expect(mockUi.terminals[0].shown).toBe(true);
    });

    it('on a folder opens it in the folder itself', async () => {
        await run('openInTerminal', folderNode);
        expect(mockUi.terminals[0].options).toEqual({ name: 'Models', cwd: '/repo/App/Models' });
    });
});

describe('solution windows', () => {
    it('Configuration Manager and Startup Projects open their windows', async () => {
        await run('configurationManager', solutionNode);
        await run('startupProjects', solutionNode);
        expect(mockCalls).toEqual([['ConfigurationManagerPanel.show'], ['StartupProjectsPanel.show']]);
    });

    it('Add New Project in a solution folder creates the project in that folder', async () => {
        await run('addNewProject', { type: 'solutionFolder', name: 'src', path: sln, guid: 'G', parentGuid: undefined });
        await run('addNewProject', solutionNode);
        expect(mockCalls).toEqual([['openNewProjectWizard', '/src/'], ['openNewProjectWizard', undefined]]);
    });

    it('Save Solution As saves only a temporary solution', async () => {
        await run('saveSolutionAs', solutionNode);
        expect(mockCalls).toEqual([]);
        mockSolution.current = { solutionPath: sln, isTemporary: true };
        await run('saveSolutionAs', solutionNode);
        expect(mockCalls).toEqual([['saveTemporaryAs', mockSolution.current]]);
    });
});

describe('Build, Rebuild, Clean and Restore', () => {
    it.each([['build', 'build'], ['rebuild', 'rebuild'], ['clean', 'clean'], ['restoreNugets', 'restore']])('%s runs dotnet %s on the node', async (action, dotnetAction) => {
        await run(action, projectNode);
        expect(mockUi.tasks.map(task => task.definition)).toEqual([{ type: 'dotnet', action: dotnetAction, target: project }]);
    });

    it('without an open solution says so and builds nothing', async () => {
        mockSolution.current = undefined;
        await run('build', solutionNode);
        expect(mockUi.errors).toEqual(['No active solution found']);
        expect(mockUi.tasks).toEqual([]);
    });

    it('a task that cannot start shows an error', async () => {
        await run('build', { type: 'project', path: '/repo/fails/X.csproj' });
        expect(mockUi.errors).toEqual(['Error during build: no dotnet']);
    });
});

describe('Code Cleanup and Sync Namespaces', () => {
    it('Code Cleanup on the solution or a project cleans all of it', async () => {
        await run('codeCleanup', solutionNode);
        await run('codeCleanup', projectNode);
        expect(mockCalls).toEqual([['runCodeCleanup', { kind: 'solution', path: sln }], ['runCodeCleanup', { kind: 'project', path: project }]]);
    });

    it('Code Cleanup on a file or folder cleans it within its project', async () => {
        await run('codeCleanup', fileNode);
        await run('codeCleanup', folderNode);
        expect(mockCalls).toEqual([
            ['runCodeCleanup', { kind: 'file', path: fileNode.path, projectPath: project }],
            ['runCodeCleanup', { kind: 'folder', path: folderNode.path, projectPath: project }],
        ]);
    });

    it('Code Cleanup on a file outside every project says it needs a project', async () => {
        await run('codeCleanup', { type: 'file', path: '/elsewhere/x.cs' });
        expect(mockCalls).toEqual([]);
        expect(mockUi.infos).toEqual(['Code Cleanup works on files and folders of a project of the solution.']);
    });

    it('Code Cleanup on another node does nothing', async () => {
        await run('codeCleanup', { type: 'dependencies', path: project });
        expect(mockCalls).toEqual([]);
        expect(mockUi.infos).toEqual([]);
    });

    it('Generate TypeScript Interface works on C# files only, with the whole file', async () => {
        await run('generateTypeScriptInterface', fileNode);
        await run('generateTypeScriptInterface', { type: 'file', path: '/repo/App/appsettings.json' });
        await run('generateTypeScriptInterface', folderNode);
        expect(mockCalls).toEqual([['generateTypeScriptForFile', fileNode.path]]);
    });

    it('Sync Namespaces works on a project or folder only', async () => {
        await run('syncNamespaces', projectNode);
        await run('syncNamespaces', folderNode);
        await run('syncNamespaces', fileNode);
        expect(mockCalls).toEqual([['runSyncNamespaces', { kind: 'project', path: project }], ['runSyncNamespaces', { kind: 'folder', path: folderNode.path }]]);
    });
});

describe('actions the webview handles itself', () => {
    it.each(['addFile', 'addFolder', 'addNewItem', 'cancelTemporaryNode', 'showDiagnostics', 'startRename', 'collapseParent'])('%s does nothing here', async action => {
        await run(action, folderNode);
        expect(mockCalls).toEqual([]);
        expect(mockUi.errors).toEqual([]);
    });

    it('an empty id does nothing', async () => {
        const empty = Buffer.from('null', 'utf8').toString('base64url') as unknown as NodeIdString;
        await SolutionActionService.handleProjectAction({ action: 'deleteFile', nodeId: empty });
        expect(mockCalls).toEqual([]);
    });
});

it('New File, New Folder and the multi-select actions are the ones of the action modules', async () => {
    await SolutionActionService.createFile('/repo/App/A.cs');
    await SolutionActionService.createFolder('/repo/App/B');
    expect(mockCalls).toEqual([['createFile', '/repo/App/A.cs'], ['createFolder', '/repo/App/B']]);
});

describe('file Properties: the project the file is shown in', () => {
    it('the project of the node (a file several projects show, a linked file)', async () => {
        await run('fileProperties', { type: 'file', path: '/repo/Shared/Link.cs', project: '/repo/App/App.csproj' });
        expect(mockCalls).toEqual([['FilePropertiesPanel.show', '/repo/Shared/Link.cs', '/repo/App/App.csproj']]);
    });

    it('without one on the node, the project whose folder holds the file', async () => {
        await run('fileProperties', fileNode);
        expect(mockCalls).toEqual([['FilePropertiesPanel.show', '/repo/App/Program.cs', project]]);
    });

    it('a linked file outside every project folder: the (first) project that links it', async () => {
        await run('fileProperties', { type: 'file', path: '/repo/Shared/Link.cs' });
        expect(mockCalls).toEqual([['FilePropertiesPanel.show', '/repo/Shared/Link.cs', '/repo/Lib/Lib.csproj']]);
    });

    it('a file in no project: a message, no tab', async () => {
        await run('fileProperties', { type: 'file', path: '/repo/README.md' });
        expect(mockCalls).toEqual([]);
        expect(mockUi.infos).toEqual(['README.md is not in a project of the solution.']);
    });
});
