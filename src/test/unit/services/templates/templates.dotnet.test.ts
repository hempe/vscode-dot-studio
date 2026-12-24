// Add New Project and Add New Item end to end with the real dotnet new, against a temporary .slnx solution
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

const ui = {
    errors: [] as string[],
};

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    return {
        env: { language: 'en' },
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        QuickPickItemKind: { Separator: -1 },
        ProgressLocation: { Notification: 15, Window: 10 },
        workspace: { createFileSystemWatcher: () => watcher, workspaceFolders: undefined },
        window: {
            withProgress: async (_options: unknown, task: () => Promise<unknown>) => task(),
            createOutputChannel: () => ({ appendLine: () => { }, show: () => { } }),
            showInformationMessage: async () => undefined,
            showErrorMessage: async (message: string) => { ui.errors.push(message); },
        },
        commands: { executeCommand: async () => undefined },
    };
});

// Its own template cache: another file's dotnet new rewrites the shared one while this one reads it (#29)
vi.mock('child_process', async () => (await import('../../testSupport/dotnetCliHome')).childProcessWithTestEnv());

// The parsers refuse paths under /tmp
vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../../core/Solution';
import { SolutionService } from '../../../../services/solution/solutionService';
import { createItem, createProject, newItemWizard, newProjectWizard } from '../../../../services/templates/templateService';
import { initialValues } from '../../../../webview/template-wizard/App';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { ownDotnetCliHomePerFile } from '../../testSupport/dotnetCliHome';

ownDotnetCliHomePerFile();

// The Projects created here would ask MSBuild for their items (a `dotnet msbuild` per project): not in unit tests
beforeEach(() => { vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined); });

const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? it : it.skip;
// The sibling project's framework: the installed SDK's own (`net<major>.0`), which its classlib template always offers. A fixed
// net8.0 failed with a newer SDK, whose template no longer offers it (found by rajvveer in #102)
const sdkVersion = spawnSync('dotnet', ['--version'], { encoding: 'utf8' }).stdout?.trim() ?? '';
const siblingFramework = `net${sdkVersion.split('.')[0] || '8'}.0`;

describe('templates with dotnet new', () => {
    vi.setConfig({ testTimeout: 180000 });
    let dir: string;
    let solution: Solution;
    let libProject: string;

    beforeEach(async () => {
        ui.errors = [];
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-tpl-')));
        libProject = path.join(dir, 'src', 'Lib', 'Lib.csproj');
        fs.mkdirSync(path.dirname(libProject), { recursive: true });
        fs.writeFileSync(libProject, `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${siblingFramework}</TargetFramework></PropertyGroup></Project>`);
        fs.writeFileSync(path.join(dir, 'App.slnx'), '<Solution>\n  <Folder Name="/Libs/">\n    <Project Path="src/Lib/Lib.csproj" />\n  </Folder>\n</Solution>\n');
        solution = new Solution(path.join(dir, 'App.slnx'));
        for (let i = 0; i < 100 && !solution.isInitialized; i++) await new Promise(r => setTimeout(r, 10));
        (SolutionService.current as any).activeSolution = solution;
    });

    afterEach(() => {
        solution.dispose();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    });

    withDotnet('creates a project with the chosen options next to the others, in the solution folder', async () => {
        const wizard = await newProjectWizard('Libs');
        expect(wizard).toMatchObject({ kind: 'project', location: 'src', preferredValues: { framework: siblingFramework } });
        const classlib = wizard.templates.find(t => t.shortName === 'classlib')!;
        expect(classlib.language).toBe('C#');
        const values = initialValues(classlib, wizard.preferredValues);
        expect(values.framework).toBe(siblingFramework);

        expect(await createProject(classlib.id, 'Utils', 'src/Utils', values, 'Libs')).toBeUndefined();

        expect(fs.readFileSync(path.join(dir, 'src', 'Utils', 'Utils.csproj'), 'utf8')).toContain(`<TargetFramework>${siblingFramework}</TargetFramework>`);
        expect(fs.readFileSync(path.join(dir, 'App.slnx'), 'utf8')).toMatch(/<Folder Name="\/Libs\/">[\s\S]*Utils\.csproj[\s\S]*<\/Folder>/);
        expect(await createProject(classlib.id, 'Lib', 'src/Lib2', values)).toBe('The solution already has a project Lib.');
    });

    withDotnet('writes built-in items with the folder namespace', async () => {
        const models = path.join(dir, 'src', 'Lib', 'Models');
        fs.mkdirSync(models);
        const wizard = await newItemWizard(models, libProject);
        expect(wizard.templates.slice(0, 5).map(t => t.name)).toEqual(['Class', 'Interface', 'Record', 'Enum', 'Struct']);

        const result = await createItem('builtin:class', models, 'Customer', libProject, {});

        expect(result.file).toBe(path.join(models, 'Customer.cs'));
        expect(fs.readFileSync(result.file!, 'utf8')).toBe('namespace Lib.Models;\n\npublic class Customer\n{\n}\n');
        expect(await createItem('builtin:class', models, 'Customer.cs', libProject, {})).toEqual({ error: 'Customer.cs already exists.' });
    });

    withDotnet('passes template options and the folder namespace to dotnet new items', async () => {
        const controllers = path.join(dir, 'src', 'Lib', 'Controllers');
        fs.mkdirSync(controllers);
        const wizard = await newItemWizard(controllers, libProject);
        expect(wizard.preferredValues).toEqual({ namespace: 'Lib.Controllers' });
        const apicontroller = wizard.templates.find(t => t.shortName === 'apicontroller')!;
        const values = { ...initialValues(apicontroller, wizard.preferredValues), actions: true };

        const result = await createItem(apicontroller.id, controllers, 'ValuesController.cs', libProject, values);

        expect(result.error).toBeUndefined();
        expect(result.file).toBe(path.join(controllers, 'ValuesController.cs'));
        const code = fs.readFileSync(result.file!, 'utf8');
        expect(code).toMatch(/namespace Lib\.Controllers\b/);
        expect(code).toContain('[HttpPost]');
    });
});
