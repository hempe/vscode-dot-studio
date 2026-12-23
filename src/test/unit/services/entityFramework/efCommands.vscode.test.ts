// The VS Code side of the Entity Framework commands (efCommands.ts: vscodeDeps and efToolDeps): what the user sees and
// which dotnet processes and tasks start; the flow itself is in efCommands.test.ts with replaced deps
const endListeners = new Set<(event: unknown) => void>();
jest.mock('vscode', () => {
    class Task { constructor(public definition: unknown, public scope: unknown, public name: string, public source: string, public execution: unknown, public problemMatchers: unknown) { } }
    class ProcessExecution { constructor(public process: string, public args: string[], public options: unknown) { } }
    const file = (fsPath: string) => ({ fsPath, toString: () => fsPath });
    return {
        window: {
            showInputBox: jest.fn(),
            showQuickPick: jest.fn(),
            showWarningMessage: jest.fn(),
            showErrorMessage: jest.fn(),
            showSaveDialog: jest.fn(),
            showTextDocument: jest.fn(),
            withProgress: jest.fn((_options: unknown, task: () => unknown) => task()),
            createOutputChannel: jest.fn(),
        },
        workspace: { openTextDocument: jest.fn(async (options: unknown) => options) },
        // A started task ends at once with exit code 0 (dotnet ef succeeded)
        tasks: {
            executeTask: jest.fn(async (task: unknown) => {
                const execution = { task };
                setTimeout(() => endListeners.forEach(listener => listener({ execution, exitCode: 0 })), 0);
                return execution;
            }),
            onDidEndTaskProcess: (listener: (event: unknown) => void) => {
                endListeners.add(listener);
                return { dispose: () => endListeners.delete(listener) };
            },
        },
        Task,
        ProcessExecution,
        TaskScope: { Workspace: 'workspace' },
        ProgressLocation: { Notification: 15 },
        Uri: { file, joinPath: (base: { fsPath: string }, name: string) => file(`${base.fsPath}/${name}`) },
    };
}, { virtual: true });
jest.mock('../../../../services/nuget/dotnetCli', () => ({
    ...jest.requireActual('../../../../services/nuget/dotnetCli'),
    execDotnet: jest.fn(),
}));
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: jest.fn() } }));
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { getStartupProject: jest.fn(() => null) } }));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: jest.fn(() => undefined) }));
jest.mock('../../../../services/entityFramework/efToolVersion', () => ({
    ...jest.requireActual('../../../../services/entityFramework/efToolVersion'),
    ensureEfTool: jest.fn(async () => true),
}));
jest.mock('../../../../services/tools/toolInstallOffer', () => ({ ensureTool: jest.fn(), showFailure: jest.fn(), toolsOutput: jest.fn() }));
jest.mock('../../../../services/tools/dotnetTools', () => ({ findTool: jest.fn(), updateTool: jest.fn() }));
jest.mock('../../../../services/project/items/projectItemsService', () => ({ ProjectItemsService: { instance: { evaluatePackages: jest.fn() } } }));
jest.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { getPackageDetails: jest.fn() } }));
jest.mock('../../../../features/loaders', () => ({ featureContext: jest.fn() }));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { waitFor } from '@testing-library/react';
import { runEfAction } from '../../../../services/entityFramework/efCommands';
import { execDotnet } from '../../../../services/nuget/dotnetCli';
import { SolutionService } from '../../../../services/solution/solutionService';
import { DebugConfigService } from '../../../../services/debug/debugConfigService';
import { EfToolDeps, ensureEfTool } from '../../../../services/entityFramework/efToolVersion';
import { ensureTool, showFailure, toolsOutput } from '../../../../services/tools/toolInstallOffer';
import { findTool, updateTool } from '../../../../services/tools/dotnetTools';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { featureContext } from '../../../../features/loaders';

const window = vscode.window as unknown as Record<string, jest.Mock>;
const exec = execDotnet as jest.Mock;
const executeTask = vscode.tasks.executeTask as unknown as jest.Mock;
const output = { appendLine: jest.fn(), show: jest.fn() };

let root: string;
let data: string;
let web: string;

/** A project file in its own folder; restored when it has obj/project.assets.json */
function project(name: string, restored: boolean): string {
    const folder = path.join(root, name);
    fs.mkdirSync(path.join(folder, 'obj'), { recursive: true });
    if (restored) {
        fs.writeFileSync(path.join(folder, 'obj', 'project.assets.json'), '{}');
    }
    const file = path.join(folder, `${name}.csproj`);
    fs.writeFileSync(file, '<Project Sdk="Microsoft.NET.Sdk" />');
    return file;
}

/** The solution: Web starts, Data is a library; their target frameworks */
function solution(frameworks: Record<string, string[]> = {}, activeFramework?: string) {
    const projects: Record<string, { isExecutable: boolean; frameworks: string[] }> = {
        [data]: { isExecutable: false, frameworks: frameworks.Data ?? ['net10.0'] },
        [web]: { isExecutable: true, frameworks: frameworks.Web ?? ['net10.0'] },
    };
    (SolutionService.getActiveSolution as jest.Mock).mockReturnValue({
        solutionPath: path.join(root, 'Shop.sln'),
        getProject: (file: string) => projects[file],
        getActiveFramework: () => activeFramework,
    });
}

/** The last task started: its label and command line */
function lastTask() {
    const task = executeTask.mock.calls[executeTask.mock.calls.length - 1]?.[0];
    return task && { name: task.name, source: task.source, matcher: task.problemMatchers, process: task.execution.process, args: task.execution.args, cwd: task.execution.options.cwd };
}

beforeEach(() => {
    jest.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-vscode-'));
    data = project('Data', true);
    web = project('Web', true);
    solution();
    (DebugConfigService.getStartupProject as jest.Mock).mockReturnValue(web);
    window.createOutputChannel.mockReturnValue(output);
    window.withProgress.mockImplementation((_options: unknown, task: () => unknown) => task());
    exec.mockImplementation(async (args: string[]) => ({ stdout: args[1] === 'dbcontext' ? 'Build succeeded.\nShop.ShopContext\n' : '', stderr: '' }));
});

afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

describe('Entity Framework commands in VS Code', () => {
    it('asks the migration name with a check that it can be a class name, then runs dotnet ef in a task of the solution', async () => {
        window.showInputBox.mockResolvedValue('AddOrders');
        await runEfAction('addMigration', data);

        const validate = window.showInputBox.mock.calls[0][0].validateInput as (value: string) => string | undefined;
        expect(validate('')).toBe('Enter a name');
        expect(validate('1st')).toMatch(/^Use letters, digits and underscores/);
        expect(validate('AddOrders')).toBeUndefined();

        expect(exec).toHaveBeenCalledWith(['ef', 'dbcontext', 'list', '--project', data, '--startup-project', web], { cwd: path.dirname(data), timeout: 180000 });
        expect(lastTask()).toEqual({
            name: 'Add Migration AddOrders (Data)', source: 'shinobi-dotnet', matcher: '$msCompile',
            process: 'dotnet', args: ['ef', 'migrations', 'add', 'AddOrders', '--project', data, '--startup-project', web], cwd: path.dirname(data),
        });
    });

    it('opens the new migration once the task ended without an error (#157)', async () => {
        window.showInputBox.mockResolvedValue('AddOrders');
        const migration = path.join(path.dirname(data), 'Migrations', '20261223120000_AddOrders.cs');
        const execute = executeTask.getMockImplementation()!;
        executeTask.mockImplementationOnce(async (task: unknown) => {
            fs.mkdirSync(path.dirname(migration), { recursive: true });
            fs.writeFileSync(migration.replace(/\.cs$/, '.Designer.cs'), '// designer');
            fs.writeFileSync(migration, '// migration');
            return execute(task);
        });
        await runEfAction('addMigration', data);

        expect(window.showTextDocument).toHaveBeenCalledTimes(1);
        expect(window.showTextDocument.mock.calls[0][0].fsPath).toBe(migration);
        expect(window.showTextDocument.mock.calls[0][1]).toEqual({ preview: false });
    });

    it('takes the project kind, the startup project and the frameworks from the solution', async () => {
        solution({ Data: ['net8.0', 'net10.0'], Web: ['net10.0'] });
        await runEfAction('listMigrations', data);
        expect(lastTask()?.args).toEqual(['ef', 'migrations', 'list', '--project', data, '--startup-project', web, '--framework', 'net10.0']);

        // Without a startup project a library cannot run Entity Framework: a warning, no task
        (DebugConfigService.getStartupProject as jest.Mock).mockReturnValue(null);
        executeTask.mockClear();
        await runEfAction('listMigrations', data);
        expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/^Entity Framework runs the startup project's configuration/));
        expect(executeTask).not.toHaveBeenCalled();
    });

    it('treats a project the solution does not know as a library', async () => {
        (SolutionService.getActiveSolution as jest.Mock).mockReturnValue(undefined);
        (DebugConfigService.getStartupProject as jest.Mock).mockReturnValue(null);
        await runEfAction('listMigrations', web);
        expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/Web cannot start/));
        expect(executeTask).not.toHaveBeenCalled();
    });

    it('picks the DbContext in a quick pick when the project has several', async () => {
        exec.mockResolvedValue({ stdout: 'Shop.ShopContext\nShop.AuditContext\n', stderr: '' });
        window.showQuickPick.mockResolvedValue('Shop.AuditContext');
        await runEfAction('optimizeDbContext', web);
        expect(window.showQuickPick).toHaveBeenCalledWith(['Shop.ShopContext', 'Shop.AuditContext'], { placeHolder: 'Which DbContext of Web?' });
        expect(lastTask()?.args).toContain('Shop.AuditContext');
    });

    it('asks in a modal before updating the database and runs nothing when it is not confirmed', async () => {
        window.showWarningMessage.mockResolvedValue(undefined);
        await runEfAction('updateDatabase', data);
        expect(window.showWarningMessage).toHaveBeenCalledWith('Apply the pending migrations of Data to the database with the configuration of Web?', { modal: true }, 'Update Database');
        expect(executeTask).not.toHaveBeenCalled();

        window.showWarningMessage.mockResolvedValue('Update Database');
        await runEfAction('updateDatabase', data);
        expect(lastTask()?.name).toBe('Update Database (Data)');
    });

    it('restores a project that was never restored, then goes on', async () => {
        const fresh = project('Fresh', false);
        (DebugConfigService.getStartupProject as jest.Mock).mockReturnValue(null);
        (SolutionService.getActiveSolution as jest.Mock).mockReturnValue({ getProject: () => ({ isExecutable: true, frameworks: [] }), getActiveFramework: () => undefined });
        await runEfAction('listMigrations', fresh);
        expect(exec.mock.calls[0]).toEqual([['restore', fresh], { cwd: path.dirname(fresh), timeout: 300000 }]);
        expect(window.withProgress.mock.calls[0][0]).toMatchObject({ title: 'Restoring packages...' });
        expect(lastTask()?.name).toBe('List Migrations (Fresh)');
    });

    it('reports a failed restore with the reason, writes the output to its channel and shows it on request', async () => {
        const fresh = project('Fresh', false);
        (SolutionService.getActiveSolution as jest.Mock).mockReturnValue({ getProject: () => ({ isExecutable: true, frameworks: [] }), getActiveFramework: () => undefined });
        exec.mockRejectedValue(Object.assign(new Error('Command failed'), { stdout: 'error NU1101: Unable to find package Foo.\n', stderr: '' }));
        window.showErrorMessage.mockResolvedValue('Show Output');

        await runEfAction('listMigrations', fresh);

        expect(executeTask).not.toHaveBeenCalled();
        expect(window.createOutputChannel).toHaveBeenCalledWith('Shinobi .NET Studio: Entity Framework');
        expect(output.appendLine.mock.calls.map(c => c[0])).toEqual(['Restoring Fresh failed.', 'error NU1101: Unable to find package Foo.']);
        expect(window.showErrorMessage).toHaveBeenCalledWith('Restoring Fresh failed. NU1101: Unable to find package Foo.', 'Show Output');
        await waitFor(() => expect(output.show).toHaveBeenCalled());
    });

    it('opens the generated SQL script as an unsaved editor and removes the temporary file', async () => {
        const migrations = 'data:    [ { "id": "1_Initial", "name": "Initial", "safeName": "Initial", "applied": null } ]';
        let written = '';
        exec.mockImplementation(async (args: string[]) => {
            if (args[1] === 'dbcontext') {
                return { stdout: 'Shop.ShopContext\n', stderr: '' };
            }
            if (args[2] === 'list') {
                return { stdout: migrations, stderr: '' };
            }
            written = args[args.indexOf('--output') + 1];
            fs.writeFileSync(written, '\uFEFFCREATE TABLE Orders;');
            return { stdout: '', stderr: '' };
        });
        window.showQuickPick.mockImplementation(async (items: { value: string }[]) => items[0]);

        await runEfAction('generateScript', web);

        expect(written).toMatch(/Web-0-1_Initial\.sql$/);
        expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith({ language: 'sql', content: 'CREATE TABLE Orders;' });
        expect(window.showTextDocument).toHaveBeenCalled();
        expect(fs.existsSync(path.dirname(written))).toBe(false);
    });

    it('removes the temporary folder also when the script fails, and reports the failure', async () => {
        let written = '';
        exec.mockImplementation(async (args: string[]) => {
            if (args[1] === 'dbcontext') {
                return { stdout: 'Shop.ShopContext\n', stderr: '' };
            }
            if (args[2] === 'list') {
                return { stdout: 'data:    [ { "id": "1_Initial", "name": "Initial", "safeName": "Initial" } ]', stderr: '' };
            }
            written = args[args.indexOf('--output') + 1];
            throw Object.assign(new Error('Command failed'), { stdout: '', stderr: 'error: No DbContext was found.' });
        });
        window.showQuickPick.mockImplementation(async (items: { value: string }[]) => items[0]);
        window.showErrorMessage.mockResolvedValue(undefined);

        await runEfAction('generateScript', web);

        expect(fs.existsSync(path.dirname(written))).toBe(false);
        expect(window.showErrorMessage).toHaveBeenCalledWith('Generate SQL Script failed for Web. No DbContext was found.', 'Show Output');
        expect(output.appendLine).toHaveBeenCalledWith('error: No DbContext was found.');
        expect(output.show).not.toHaveBeenCalled();
    });

    it('asks where to save the bundle, next to the solution, and bundles there', async () => {
        window.showQuickPick.mockImplementation(async (items: { value: string }[]) => items[0]);
        window.showSaveDialog.mockResolvedValue({ fsPath: '/out/efbundle' });
        await runEfAction('bundleMigrations', web);

        expect(window.showSaveDialog).toHaveBeenCalledWith({ title: 'Bundle Migrations', saveLabel: 'Create Bundle', defaultUri: expect.objectContaining({ fsPath: `${root}/${process.platform === 'win32' ? 'efbundle.exe' : 'efbundle'}` }) });
        expect(lastTask()?.args.slice(0, 6)).toEqual(['ef', 'migrations', 'bundle', '--output', '/out/efbundle', '--force']);

        // Cancelled: no bundle
        executeTask.mockClear();
        window.showSaveDialog.mockResolvedValue(undefined);
        await runEfAction('bundleMigrations', web);
        expect(executeTask).not.toHaveBeenCalled();
    });
});

describe('dotnet-ef for the Entity Framework commands (efToolDeps)', () => {
    /** The deps runEfAction hands ensureEfTool */
    async function toolDeps(): Promise<EfToolDeps> {
        (ensureEfTool as jest.Mock).mockResolvedValueOnce(false);
        await runEfAction('listMigrations', web);
        return (ensureEfTool as jest.Mock).mock.calls[0][2];
    }

    it('runs nothing when dotnet-ef is not there', async () => {
        await toolDeps();
        expect(ensureEfTool).toHaveBeenCalledWith(path.dirname(web), web, expect.anything());
        expect(executeTask).not.toHaveBeenCalled();
        expect(exec).not.toHaveBeenCalled();
    });

    it('reads the EF Core version from the evaluated packages', async () => {
        const deps = await toolDeps();
        const evaluate = ProjectItemsService.instance.evaluatePackages as jest.Mock;
        evaluate.mockResolvedValueOnce({ references: [{ id: 'Microsoft.EntityFrameworkCore.SqlServer', version: '9.0.5' }, { id: 'Serilog', version: '4.0.0' }] });
        await expect(deps.efCoreVersion(web)).resolves.toBe('9.0.5');
        evaluate.mockResolvedValueOnce(undefined);
        await expect(deps.efCoreVersion(web)).resolves.toBeUndefined();
    });

    it('finds the installed dotnet-ef and whether it runs', async () => {
        const deps = await toolDeps();
        (findTool as jest.Mock).mockResolvedValueOnce({ id: 'dotnet-ef', version: '9.0.5', scope: 'local', manifest: '/x' });
        await expect(deps.installed('/w')).resolves.toEqual({ version: '9.0.5', scope: 'local' });
        expect(findTool).toHaveBeenCalledWith('dotnet-ef', '/w');
        (findTool as jest.Mock).mockResolvedValueOnce(undefined);
        await expect(deps.installed('/w')).resolves.toBeUndefined();

        exec.mockResolvedValueOnce({ stdout: '10.0.1', stderr: '' });
        await expect(deps.runs('/w')).resolves.toBe(true);
        expect(exec).toHaveBeenLastCalledWith(['ef', '--version'], { cwd: '/w', timeout: 30000 });
        exec.mockRejectedValueOnce(new Error('not found'));
        await expect(deps.runs('/w')).resolves.toBe(false);
    });

    it('lists the versions on the feed, none when the package is not found', async () => {
        const deps = await toolDeps();
        (PackageBrowseService.getPackageDetails as jest.Mock).mockResolvedValueOnce({ versions: ['9.0.5', '10.0.0'], currentVersion: '10.0.1' });
        await expect(deps.versions()).resolves.toEqual(['9.0.5', '10.0.0', '10.0.1']);
        (PackageBrowseService.getPackageDetails as jest.Mock).mockResolvedValueOnce({ currentVersion: '10.0.1' });
        await expect(deps.versions()).resolves.toEqual(['10.0.1']);
        (PackageBrowseService.getPackageDetails as jest.Mock).mockResolvedValueOnce(null);
        await expect(deps.versions()).resolves.toEqual([]);
    });

    it('installs through the shared tool install, with the version when one is given', async () => {
        const deps = await toolDeps();
        (ensureTool as jest.Mock).mockResolvedValueOnce('local');
        await expect(deps.install('/w', 'Install?', '9.0.5')).resolves.toBe(true);
        expect(ensureTool).toHaveBeenLastCalledWith({ packageId: 'dotnet-ef', cwd: '/w', question: 'Install?', version: '9.0.5' });
        (ensureTool as jest.Mock).mockResolvedValueOnce(undefined);
        await expect(deps.install('/w', 'Install?', undefined)).resolves.toBe(false);
        expect(ensureTool).toHaveBeenLastCalledWith({ packageId: 'dotnet-ef', cwd: '/w', question: 'Install?' });
    });

    it('remembers per workspace which version mismatch was noted', async () => {
        const deps = await toolDeps();
        const state = new Map<string, unknown>();
        (featureContext as jest.Mock).mockReturnValue({ workspaceState: { get: (key: string) => state.get(key), update: (key: string, value: unknown) => { state.set(key, value); return Promise.resolve(); } } });
        expect(deps.noted('9->10')).toBe(false);
        deps.markNoted('9->10');
        deps.markNoted('8->10');
        expect(deps.noted('9->10')).toBe(true);
        expect(state.get('shinobi.entityFramework.toolVersionNoted')).toEqual(['9->10', '8->10']);

        // Before the extension's context is there: nothing noted, nothing stored
        (featureContext as jest.Mock).mockReturnValue(undefined);
        expect(deps.noted('9->10')).toBe(false);
        expect(() => deps.markNoted('9->10')).not.toThrow();
    });

    it('asks to update in a modal: true only for the update button', async () => {
        const deps = await toolDeps();
        window.showWarningMessage.mockResolvedValueOnce({ title: 'Update to 10.x' });
        await expect(deps.askUpdate('dotnet-ef 9.0.5 is installed', 'Update to 10.x')).resolves.toBe(true);
        expect(window.showWarningMessage).toHaveBeenLastCalledWith('dotnet-ef 9.0.5 is installed', { modal: true }, { title: 'Update to 10.x' }, { title: 'Not Now', isCloseAffordance: true });
        window.showWarningMessage.mockResolvedValueOnce({ title: 'Not Now', isCloseAffordance: true });
        await expect(deps.askUpdate('dotnet-ef 9.0.5 is installed', 'Update to 10.x')).resolves.toBe(false);
        window.showWarningMessage.mockResolvedValueOnce(undefined);
        await expect(deps.askUpdate('dotnet-ef 9.0.5 is installed', 'Update to 10.x')).resolves.toBe(false);
    });

    it('updates the tool with progress, writes the output, and shows a failure', async () => {
        const deps = await toolDeps();
        const tools = { appendLine: jest.fn(), show: jest.fn() };
        (toolsOutput as jest.Mock).mockReturnValue(tools);
        (updateTool as jest.Mock).mockResolvedValueOnce({ code: 0, output: 'Tool updated.' });
        await expect(deps.update('/w', 'global', '9.0.5', '10.0.1')).resolves.toBe(true);
        expect(updateTool).toHaveBeenLastCalledWith('dotnet-ef', 'global', { cwd: '/w', from: '9.0.5', version: '10.0.1' });
        expect(window.withProgress).toHaveBeenLastCalledWith({ location: 15, title: 'Updating dotnet-ef...' }, expect.any(Function));
        expect(tools.appendLine).toHaveBeenLastCalledWith('Tool updated.');
        expect(showFailure).not.toHaveBeenCalled();

        (updateTool as jest.Mock).mockResolvedValueOnce({ code: 1, output: 'error NU1101' });
        await expect(deps.update('/w', 'local', '9.0.5', '10.0.1')).resolves.toBe(false);
        expect(showFailure).toHaveBeenCalledWith('Updating dotnet-ef failed.', tools);
    });
});
