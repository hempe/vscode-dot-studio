// The reference actions of the Solution Explorer (NuGet manager, Add Project/Assembly Reference, Restore, Remove
// dependency) against real project files in a temp folder
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

const ui = {
    answer: undefined as string | undefined,
    warnings: [] as string[],
    errors: [] as string[],
    commands: [] as unknown[][],
    tasks: [] as any[],
    openDialog: undefined as string[] | undefined,
    commandFails: false,
};

jest.mock('vscode', () => {
    class Task {
        group: unknown;
        constructor(public definition: any, public scope: unknown, public name: string, public source: string, public execution: any) { }
    }
    return {
        Uri: { file: (p: string) => ({ fsPath: p }) },
        EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
        Task,
        ProcessExecution: class { constructor(public process: string, public args: string[], public options: any) { } },
        TaskScope: { Workspace: 2 },
        TaskGroup: { Build: { id: 'build' } },
        workspace: {
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: {
            showWarningMessage: async (message: string) => { ui.warnings.push(message); return ui.answer; },
            showErrorMessage: async (message: string) => { ui.errors.push(message); },
            showInformationMessage: async () => undefined,
            showOpenDialog: async () => ui.openDialog?.map(p => ({ fsPath: p })),
        },
        commands: {
            executeCommand: async (...args: unknown[]) => {
                if (ui.commandFails) { throw new Error('command failed'); }
                ui.commands.push(args);
            },
        },
        tasks: { executeTask: async (task: any) => { ui.tasks.push(task); } },
    };
}, { virtual: true });

// Removing a package runs `dotnet remove package` (and may ask about Central Package Management): not run here
const uninstalls: { id: string; projects: readonly string[] }[] = [];
let uninstallOutcome = { cancelled: false, results: [{ success: true }] };
jest.mock('../../../../services/nuget/centralPackageOperations', () => ({
    uninstallPackages: async (id: string, projects: readonly string[]) => { uninstalls.push({ id, projects }); return uninstallOutcome; },
}));

import {
    addDroppedReferences, handleAddAssemblyReference, handleAddProjectReference, handleManageNuGetPackages,
    handleManageNuGetPackagesForSolution, handleRemoveDependency, handleRestoreDependencies, removeDependencyFromCsproj,
} from '../../../../services/solution/actions/referenceActions';
import { NodeId } from '../../../../services/solution/nodeIdService';

const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? it : it.skip;

const projectXml = (items = '') => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
${items}</Project>
`;

let dir: string;
let app: string;
let lib: string;
const at = (...parts: string[]) => path.join(dir, ...parts);
const project = (p: string): NodeId => ({ type: 'project', path: p });
const dependency = (projectPath: string, category: string, name: string): NodeId => ({ type: 'dependency', path: projectPath, category, name });
const write = (p: string, content: string) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); };

beforeEach(() => {
    // The handlers log their failures; the tests check what the user is shown
    jest.spyOn(console, 'error').mockImplementation(() => { });
    jest.spyOn(console, 'warn').mockImplementation(() => { });
    Object.assign(ui, { answer: undefined, warnings: [], errors: [], commands: [], tasks: [], openDialog: undefined, commandFails: false });
    uninstalls.length = 0;
    uninstallOutcome = { cancelled: false, results: [{ success: true }] };
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-actions-')));
    app = at('App', 'App.csproj');
    lib = at('Lib', 'Lib.csproj');
    write(app, projectXml());
    write(lib, projectXml());
});
afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('Manage NuGet Packages', () => {
    it('opens the NuGet manager for the project', async () => {
        await handleManageNuGetPackages(project(app));
        expect(ui.commands).toEqual([['shinobi.openNuGetManager', app]]);
    });

    it('opens the NuGet manager for the whole solution', async () => {
        await handleManageNuGetPackagesForSolution({ type: 'solution', path: at('App.sln') });
        expect(ui.commands).toEqual([['shinobi.openNuGetManagerForSolution', at('App.sln')]]);
    });

    it('shows an error when the manager cannot be opened', async () => {
        ui.commandFails = true;
        await handleManageNuGetPackages(project(app));
        await handleManageNuGetPackagesForSolution({ type: 'solution', path: at('App.sln') });
        expect(ui.errors).toEqual(['Error opening NuGet webview: Error: command failed', 'Error opening solution NuGet manager: Error: command failed']);
    });

    it('shows an error when the node has no path', async () => {
        await handleManageNuGetPackages(project(''));
        await handleManageNuGetPackagesForSolution({ type: 'solution', path: '' });
        expect(ui.errors).toEqual(['Error: Cannot determine project path', 'Error: Cannot determine solution path']);
        expect(ui.commands).toEqual([]);
    });
});

describe('Add Project Reference', () => {
    withDotnet('adds a reference to the picked project to the project file', async () => {
        ui.openDialog = [lib];
        await handleAddProjectReference(project(app));
        expect(ui.errors).toEqual([]);
        expect(fs.readFileSync(app, 'utf8')).toMatch(/<ProjectReference Include="..[\\/]Lib[\\/]Lib.csproj" \/>/);
    }, 60000);

    it('refuses a reference of the project to itself', async () => {
        ui.openDialog = [app];
        await handleAddProjectReference(project(app));
        expect(ui.warnings).toEqual(['App cannot reference itself.']);
        expect(fs.readFileSync(app, 'utf8')).toBe(projectXml());
    });

    it('refuses a project that is already referenced', async () => {
        write(app, projectXml('  <ItemGroup>\n    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n  </ItemGroup>\n'));
        await addDroppedReferences(app, [lib]);
        expect(ui.warnings).toEqual(['App already references Lib.']);
    });

    it('refuses a reference that would make a circle', async () => {
        write(lib, projectXml('  <ItemGroup>\n    <ProjectReference Include="..\\App\\App.csproj" />\n  </ItemGroup>\n'));
        await addDroppedReferences(app, [lib]);
        expect(ui.warnings).toEqual(['A reference from App to Lib would cause a circular dependency.']);
        expect(fs.readFileSync(app, 'utf8')).toBe(projectXml());
    });

    withDotnet('shows what dotnet says when it cannot add the reference', async () => {
        fs.writeFileSync(lib, 'not a project');
        await addDroppedReferences(app, [lib]);
        expect(ui.errors).toHaveLength(1);
        expect(ui.errors[0]).toMatch(/^Could not add the project reference: ./);
    }, 60000);

    it('does nothing when the dialog is cancelled', async () => {
        await handleAddProjectReference(project(app));
        expect(ui.warnings).toEqual([]);
        expect(ui.errors).toEqual([]);
        expect(fs.readFileSync(app, 'utf8')).toBe(projectXml());
    });

    it('shows an error when the node has no path', async () => {
        await handleAddProjectReference(project(''));
        expect(ui.errors).toEqual(['Error: Cannot determine project path']);
    });
});

describe('Add Assembly Reference', () => {
    it('writes a Reference with a HintPath relative to the project for each picked assembly', async () => {
        write(at('libs', 'Legacy.dll'), '');
        write(at('libs', 'Tool.exe'), '');
        ui.openDialog = [at('libs', 'Legacy.dll'), at('libs', 'Tool.exe')];
        await handleAddAssemblyReference(project(app));
        const content = fs.readFileSync(app, 'utf8');
        expect(content).toContain('<Reference Include="Legacy">');
        expect(content).toContain('<HintPath>../libs/Legacy.dll</HintPath>');
        expect(content).toContain('<Reference Include="Tool">');
        expect(content).toContain('<HintPath>../libs/Tool.exe</HintPath>');
    });

    it('warns about an assembly that is already referenced and still adds the others', async () => {
        write(app, projectXml('  <ItemGroup>\n    <Reference Include="Legacy">\n      <HintPath>old/Legacy.dll</HintPath>\n    </Reference>\n  </ItemGroup>\n'));
        ui.openDialog = [at('libs', 'Legacy.dll'), at('libs', 'Other.dll')];
        await handleAddAssemblyReference(project(app));
        expect(ui.warnings).toEqual(["'Legacy' is already referenced"]);
        const content = fs.readFileSync(app, 'utf8');
        expect(content).toContain('<HintPath>old/Legacy.dll</HintPath>');
        expect(content).not.toContain('../libs/Legacy.dll');
        expect(content).toContain('<Reference Include="Other">');
    });

    it('leaves the project file alone when the dialog is cancelled', async () => {
        await handleAddAssemblyReference(project(app));
        expect(fs.readFileSync(app, 'utf8')).toBe(projectXml());
    });

    it('shows an error when the project file cannot be read', async () => {
        fs.rmSync(app);
        ui.openDialog = [at('libs', 'Legacy.dll')];
        await handleAddAssemblyReference(project(app));
        expect(ui.errors[0]).toMatch(/^Error adding assembly reference:/);
    });

    it('shows an error when the node has no path', async () => {
        await handleAddAssemblyReference(project(''));
        expect(ui.errors).toEqual(['Error: Cannot determine project path']);
    });
});

describe('Restore', () => {
    it('runs dotnet restore on the project as a task', async () => {
        await handleRestoreDependencies(project(app));
        expect(ui.tasks).toHaveLength(1);
        expect(ui.tasks[0].definition).toMatchObject({ action: 'restore', target: app });
        expect(ui.tasks[0].execution.process).toBe('dotnet');
        expect(ui.tasks[0].execution.args[0]).toBe('restore');
    });

    it('shows an error when the node has no path', async () => {
        await handleRestoreDependencies(project(''));
        expect(ui.errors).toEqual(['Error: Cannot determine project path']);
        expect(ui.tasks).toEqual([]);
    });
});

describe('Remove dependency', () => {
    const withReferences = projectXml(`  <ItemGroup>
    <!-- keep this comment -->
    <ProjectReference Include="..\\Lib\\Lib.csproj" />
    <Reference Include="Legacy, Version=1.2.0.0, Culture=neutral">
      <HintPath>../libs/Legacy.dll</HintPath>
    </Reference>
    <FrameworkReference Include="Microsoft.AspNetCore.App" />
  </ItemGroup>
`);
    beforeEach(() => write(app, withReferences));

    it('asks first and leaves the project file when cancelled', async () => {
        await handleRemoveDependency(dependency(app, 'projects', 'Lib'));
        expect(ui.warnings).toEqual(['Are you sure you want to remove Lib from the project?']);
        expect(fs.readFileSync(app, 'utf8')).toBe(withReferences);
    });

    it('removes a project reference and keeps the rest of the file', async () => {
        ui.answer = 'Remove';
        await handleRemoveDependency(dependency(app, 'projects', 'Lib'));
        const content = fs.readFileSync(app, 'utf8');
        expect(content).not.toContain('ProjectReference');
        expect(content).toContain('<!-- keep this comment -->');
        expect(content).toContain('<Reference Include="Legacy');
        expect(ui.errors).toEqual([]);
    });

    it('removes an assembly reference by the name the tree shows', async () => {
        ui.answer = 'Remove';
        await handleRemoveDependency(dependency(app, 'assemblies', 'Legacy'));
        expect(fs.readFileSync(app, 'utf8')).not.toContain('Legacy');
    });

    it('removes a framework reference', async () => {
        ui.answer = 'Remove';
        await handleRemoveDependency(dependency(app, 'frameworks', 'Microsoft.AspNetCore.App'));
        expect(fs.readFileSync(app, 'utf8')).not.toContain('FrameworkReference');
    });

    it('shows an error when the reference is not in the project file', async () => {
        ui.answer = 'Remove';
        await handleRemoveDependency(dependency(app, 'projects', 'Missing'));
        expect(ui.errors).toEqual(['Failed to remove Missing from App']);
        expect(fs.readFileSync(app, 'utf8')).toBe(withReferences);
    });

    it('removes a package the way the NuGet manager does', async () => {
        ui.answer = 'Remove';
        await handleRemoveDependency(dependency(app, 'packages', 'Serilog'));
        expect(uninstalls).toEqual([{ id: 'Serilog', projects: [app] }]);
        expect(ui.errors).toEqual([]);
    });

    it('reports a package removal that was cancelled or failed', async () => {
        uninstallOutcome = { cancelled: true, results: [] };
        expect(await removeDependencyFromCsproj(app, 'packages', 'Serilog')).toBe(false);
        uninstallOutcome = { cancelled: false, results: [{ success: false }] };
        expect(await removeDependencyFromCsproj(app, 'packages', 'Serilog')).toBe(false);
    });

    it('reports a project file that cannot be read', async () => {
        fs.rmSync(app);
        expect(await removeDependencyFromCsproj(app, 'projects', 'Lib')).toBe(false);
    });

    it('shows an error for a node that is not a dependency', async () => {
        await handleRemoveDependency(project(app));
        expect(ui.errors).toEqual(['Error: Cannot determine dependency information']);
        expect(ui.warnings).toEqual([]);
    });
});
