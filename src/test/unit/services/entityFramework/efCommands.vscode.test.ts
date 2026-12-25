// The VS Code side of the Entity Framework commands (efCommands.ts: vscodeDeps and efToolDeps): what the user sees and
// which dotnet processes and tasks start; the flow itself is in efCommands.test.ts with replaced deps
const endListeners = new Set<(event: unknown) => void>();
vi.mock('vscode', () => {
    class Task { constructor(public definition: unknown, public scope: unknown, public name: string, public source: string, public execution: unknown, public problemMatchers: unknown) { } }
    class ProcessExecution { constructor(public process: string, public args: string[], public options: unknown) { } }
    class CustomExecution { constructor(public callback: () => Promise<unknown>) { } }
    const file = (fsPath: string) => ({ fsPath, toString: () => fsPath });
    return {
        window: {
            showInputBox: vi.fn(),
            showQuickPick: vi.fn(),
            showWarningMessage: vi.fn(),
            showErrorMessage: vi.fn(),
            showSaveDialog: vi.fn(),
            showTextDocument: vi.fn(),
            withProgress: vi.fn((_options: unknown, task: () => unknown) => task()),
            createOutputChannel: vi.fn(),
        },
        workspace: { openTextDocument: vi.fn(async (options: unknown) => options) },
        // A started task ends at once with exit code 0 (dotnet ef succeeded)
        tasks: {
            executeTask: vi.fn(async (task: unknown) => {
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
        CustomExecution,
        TaskScope: { Workspace: 'workspace' },
        ProgressLocation: { Notification: 15 },
        Uri: { file, joinPath: (base: { fsPath: string }, name: string) => file(`${base.fsPath}/${name}`) },
    };
});
vi.mock('../../../../services/nuget/dotnetCli', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/dotnetCli')>('../../../../services/nuget/dotnetCli')),
    execDotnet: vi.fn()
}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: vi.fn() } }));
vi.mock('../../../../services/debug/startupState', () => ({ startupState: { project: vi.fn(() => null) } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: vi.fn(() => undefined) }));
vi.mock('../../../../services/entityFramework/efToolVersion', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/entityFramework/efToolVersion')>('../../../../services/entityFramework/efToolVersion')),
    ensureEfTool: vi.fn(async () => true)
}));
vi.mock('../../../../services/tools/toolInstallOffer', () => ({ ensureTool: vi.fn(), showFailure: vi.fn(), toolsOutput: vi.fn() }));
vi.mock('../../../../services/tools/dotnetTools', () => ({ findTool: vi.fn(), updateTool: vi.fn() }));
vi.mock('../../../../services/project/items/projectItemsService', () => ({ ProjectItemsService: { instance: { evaluatePackages: vi.fn() } } }));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { getPackageDetails: vi.fn() } }));
vi.mock('../../../../features/loaders', () => ({ featureContext: vi.fn() }));
vi.mock('../../../../services/entityFramework/processTerminal', () => ({
    processTerminal: vi.fn((file: string, args: string[], cwd: string, shownLine: string) => ({ file, args, cwd, shownLine })),
}));

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { waitFor } from '@testing-library/react';
import { runEfForm } from '../../../../services/entityFramework/efCommands';
import { EMPTY_VALUES, EfFormValues } from '../../../../types/efForm';
import { execDotnet } from '../../../../services/nuget/dotnetCli';
import { SolutionService } from '../../../../services/solution/solutionService';
import { startupState } from '../../../../services/debug/startupState';
import { EfToolDeps, ensureEfTool } from '../../../../services/entityFramework/efToolVersion';
import { ensureTool, showFailure, toolsOutput } from '../../../../services/tools/toolInstallOffer';
import { findTool, updateTool } from '../../../../services/tools/dotnetTools';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { featureContext } from '../../../../features/loaders';

const window = vscode.window as unknown as Record<string, Mock>;
const exec = execDotnet as Mock;
const executeTask = vscode.tasks.executeTask as unknown as Mock;
const output = { appendLine: vi.fn(), show: vi.fn() };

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
    (SolutionService.getActiveSolution as Mock).mockReturnValue({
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
    vi.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-vscode-'));
    data = project('Data', true);
    web = project('Web', true);
    solution();
    (startupState.project as Mock).mockReturnValue(web);
    window.createOutputChannel.mockReturnValue(output);
    window.withProgress.mockImplementation((_options: unknown, task: () => unknown) => task());
    exec.mockImplementation(async (args: string[]) => ({ stdout: args[1] === 'dbcontext' ? 'Build succeeded.\nShop.ShopContext\n' : '', stderr: '' }));
});

afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

const form = (over: Partial<EfFormValues> = {}): EfFormValues => ({ ...EMPTY_VALUES, project: data, startupProject: web, ...over });

describe('Entity Framework commands in VS Code (Run of the form)', () => {
    it('runs dotnet ef in a task of the solution, with the $msCompile matcher', async () => {
        expect(await runEfForm('addMigration', form({ name: 'AddOrders' }), [])).toEqual({ kind: 'started' });
        expect(lastTask()).toEqual({
            name: 'Add Migration AddOrders (Data)', source: 'shinobi-dotnet', matcher: '$msCompile',
            process: 'dotnet', args: ['ef', 'migrations', 'add', 'AddOrders', '--project', data, '--startup-project', web], cwd: path.dirname(data),
        });
    });

    it('with a connection string: no echo of the real command line, the terminal shows it with the password masked', async () => {
        await runEfForm('updateDatabase', form({ connection: 'Server=.;User ID=sa;Password=S3cret' }), []);
        const task = executeTask.mock.calls[0][0];
        expect(task.presentationOptions).toEqual({ echo: false });
        expect(task.execution).toBeInstanceOf(vscode.CustomExecution);
        const terminal = await task.execution.callback();
        const args = ['ef', 'database', 'update', '--connection', 'Server=.;User ID=sa;Password=S3cret', '--project', data, '--startup-project', web];
        expect(terminal).toMatchObject({ file: 'dotnet', args, cwd: path.dirname(data) });
        expect(terminal.shownLine).toContain('Password=***');
        expect(terminal.shownLine).not.toContain('S3cret');

        // Without one: a process task as before, echoed by VS Code
        executeTask.mockClear();
        await runEfForm('updateDatabase', form(), []);
        expect(executeTask.mock.calls[0][0].presentationOptions).toBeUndefined();
        expect(lastTask()?.process).toBe('dotnet');
    });

    it('opens the new migration once the task ended without an error (#157)', async () => {
        const migration = path.join(path.dirname(data), 'Migrations', '20261223120000_AddOrders.cs');
        const execute = executeTask.getMockImplementation()!;
        executeTask.mockImplementationOnce(async (task: unknown) => {
            fs.mkdirSync(path.dirname(migration), { recursive: true });
            fs.writeFileSync(migration.replace(/\.cs$/, '.Designer.cs'), '// designer');
            fs.writeFileSync(migration, '// migration');
            return execute(task);
        });
        expect(await runEfForm('addMigration', form({ name: 'AddOrders' }), [])).toEqual({ kind: 'started' });

        await waitFor(() => expect(window.showTextDocument).toHaveBeenCalledTimes(1));
        expect(window.showTextDocument.mock.calls[0][0].fsPath).toBe(migration);
        expect(window.showTextDocument.mock.calls[0][1]).toEqual({ preview: false });
    });

    it('takes the project kind and the frameworks from the solution', async () => {
        solution({ Data: ['net8.0', 'net10.0'], Web: ['net10.0'] });
        await runEfForm('listMigrations', form(), []);
        expect(lastTask()?.args).toEqual(['ef', 'migrations', 'list', '--project', data, '--startup-project', web, '--framework', 'net10.0']);

        // Without a startup project a library cannot run Entity Framework: the reason, no task
        executeTask.mockClear();
        expect(await runEfForm('listMigrations', form({ startupProject: '' }), [])).toMatchObject({ kind: 'error', message: expect.stringMatching(/^Entity Framework runs the startup project's configuration/) });
        expect(executeTask).not.toHaveBeenCalled();
    });

    it('treats a project the solution does not know as a library', async () => {
        (SolutionService.getActiveSolution as Mock).mockReturnValue(undefined);
        expect(await runEfForm('listMigrations', form({ project: web, startupProject: '' }), [])).toMatchObject({ kind: 'error', message: expect.stringMatching(/Web cannot start/) });
        expect(executeTask).not.toHaveBeenCalled();
    });

    it('asks in a modal before going back to an earlier migration and runs nothing when it is not confirmed', async () => {
        const migrations = [{ id: '1_A', name: 'A', applied: true }, { id: '2_B', name: 'B', applied: true }];
        window.showWarningMessage.mockResolvedValue(undefined);
        await runEfForm('updateDatabase', form({ target: '1_A' }), migrations);
        expect(window.showWarningMessage).toHaveBeenCalledWith('This reverts the database to A; the data of later migrations may be lost. Continue?', { modal: true }, 'Update Database');
        expect(executeTask).not.toHaveBeenCalled();

        window.showWarningMessage.mockResolvedValue('Update Database');
        await runEfForm('updateDatabase', form({ target: '1_A' }), migrations);
        expect(lastTask()?.name).toBe('Update Database to A (Data)');
    });

    it('restores a project that was never restored, then goes on', async () => {
        const fresh = project('Fresh', false);
        (SolutionService.getActiveSolution as Mock).mockReturnValue({ getProject: () => ({ isExecutable: true, frameworks: [] }), getActiveFramework: () => undefined });
        await runEfForm('listMigrations', form({ project: fresh, startupProject: '' }), []);
        expect(exec.mock.calls[0]).toEqual([['restore', fresh], { cwd: path.dirname(fresh), timeout: 300000 }]);
        expect(window.withProgress.mock.calls[0][0]).toMatchObject({ title: 'Restoring packages...' });
        expect(lastTask()?.name).toBe('List Migrations (Fresh)');
    });

    it('reports a failed restore with the reason, writes the output to its channel and shows it on request', async () => {
        const fresh = project('Fresh', false);
        (SolutionService.getActiveSolution as Mock).mockReturnValue({ getProject: () => ({ isExecutable: true, frameworks: [] }), getActiveFramework: () => undefined });
        exec.mockRejectedValue(Object.assign(new Error('Command failed'), { stdout: 'error NU1101: Unable to find package Foo.\n', stderr: '' }));
        window.showErrorMessage.mockResolvedValue('Show Output');

        await runEfForm('listMigrations', form({ project: fresh, startupProject: '' }), []);

        expect(executeTask).not.toHaveBeenCalled();
        expect(window.createOutputChannel).toHaveBeenCalledWith('Shinobi .NET Studio: Entity Framework');
        expect(output.appendLine.mock.calls.map(c => c[0])).toEqual(['Restoring Fresh failed.', 'error NU1101: Unable to find package Foo.']);
        expect(window.showErrorMessage).toHaveBeenCalledWith('Restoring Fresh failed. NU1101: Unable to find package Foo.', 'Show Output');
        await waitFor(() => expect(output.show).toHaveBeenCalled());
    });

    it('opens the generated SQL script as an unsaved editor and removes the temporary file', async () => {
        let written = '';
        exec.mockImplementation(async (args: string[]) => {
            written = args[args.indexOf('--output') + 1];
            fs.writeFileSync(written, '﻿CREATE TABLE Orders;');
            return { stdout: '', stderr: '' };
        });

        await runEfForm('generateScript', form({ project: web, startupProject: '', to: '1_Initial' }), []);

        expect(written).toMatch(/Web-0-1_Initial\.sql$/);
        expect(vscode.workspace.openTextDocument).toHaveBeenCalledWith({ language: 'sql', content: 'CREATE TABLE Orders;' });
        expect(window.showTextDocument).toHaveBeenCalled();
        expect(fs.existsSync(path.dirname(written))).toBe(false);
    });

    it('writes the script into the file asked for and opens it', async () => {
        const file = path.join(root, 'deploy.sql');
        exec.mockImplementation(async (args: string[]) => { fs.writeFileSync(args[args.indexOf('--output') + 1], 'CREATE TABLE Orders;'); return { stdout: '', stderr: '' }; });
        await runEfForm('generateScript', form({ project: web, startupProject: '', output: file }), []);
        expect(fs.readFileSync(file, 'utf8')).toBe('CREATE TABLE Orders;');
        expect(window.showTextDocument).toHaveBeenCalledWith(expect.objectContaining({ fsPath: file }));
    });

    it('removes the temporary folder also when the script fails, and gives the reason to the form', async () => {
        let written = '';
        exec.mockImplementation(async (args: string[]) => {
            written = args[args.indexOf('--output') + 1];
            throw Object.assign(new Error('Command failed'), { stdout: '', stderr: 'error: No DbContext was found.' });
        });

        const outcome = await runEfForm('generateScript', form({ project: web, startupProject: '' }), []);

        expect(fs.existsSync(path.dirname(written))).toBe(false);
        expect(outcome).toEqual({ kind: 'error', message: 'Generate SQL Script failed for Web. No DbContext was found.' });
    });

    it('bundles into the file of the form', async () => {
        await runEfForm('bundleMigrations', form({ project: web, startupProject: '', output: '/out/efbundle' }), []);
        expect(lastTask()?.args.slice(0, 6)).toEqual(['ef', 'migrations', 'bundle', '--output', '/out/efbundle', '--force']);
    });
});

describe('dotnet-ef for the Entity Framework commands (efToolDeps)', () => {
    /** The deps Run hands ensureEfTool */
    async function toolDeps(): Promise<EfToolDeps> {
        (ensureEfTool as Mock).mockResolvedValueOnce(false);
        await runEfForm('listMigrations', { ...EMPTY_VALUES, project: web, startupProject: '' }, []);
        return (ensureEfTool as Mock).mock.calls[0][2];
    }

    it('runs nothing when dotnet-ef is not there', async () => {
        await toolDeps();
        expect(ensureEfTool).toHaveBeenCalledWith(path.dirname(web), web, expect.anything());
        expect(executeTask).not.toHaveBeenCalled();
        expect(exec).not.toHaveBeenCalled();
    });

    it('reads the EF Core version from the evaluated packages', async () => {
        const deps = await toolDeps();
        const evaluate = ProjectItemsService.instance.evaluatePackages as Mock;
        evaluate.mockResolvedValueOnce({ references: [{ id: 'Microsoft.EntityFrameworkCore.SqlServer', version: '9.0.5' }, { id: 'Serilog', version: '4.0.0' }] });
        await expect(deps.efCoreVersion(web)).resolves.toBe('9.0.5');
        evaluate.mockResolvedValueOnce(undefined);
        await expect(deps.efCoreVersion(web)).resolves.toBeUndefined();
    });

    it('finds the installed dotnet-ef and whether it runs', async () => {
        const deps = await toolDeps();
        (findTool as Mock).mockResolvedValueOnce({ id: 'dotnet-ef', version: '9.0.5', scope: 'local', manifest: '/x' });
        await expect(deps.installed('/w')).resolves.toEqual({ version: '9.0.5', scope: 'local' });
        expect(findTool).toHaveBeenCalledWith('dotnet-ef', '/w');
        (findTool as Mock).mockResolvedValueOnce(undefined);
        await expect(deps.installed('/w')).resolves.toBeUndefined();

        exec.mockResolvedValueOnce({ stdout: '10.0.1', stderr: '' });
        await expect(deps.runs('/w')).resolves.toBe(true);
        expect(exec).toHaveBeenLastCalledWith(['ef', '--version'], { cwd: '/w', timeout: 30000 });
        exec.mockRejectedValueOnce(new Error('not found'));
        await expect(deps.runs('/w')).resolves.toBe(false);
    });

    it('lists the versions on the feed, none when the package is not found', async () => {
        const deps = await toolDeps();
        (PackageBrowseService.getPackageDetails as Mock).mockResolvedValueOnce({ versions: ['9.0.5', '10.0.0'], currentVersion: '10.0.1' });
        await expect(deps.versions()).resolves.toEqual(['9.0.5', '10.0.0', '10.0.1']);
        (PackageBrowseService.getPackageDetails as Mock).mockResolvedValueOnce({ currentVersion: '10.0.1' });
        await expect(deps.versions()).resolves.toEqual(['10.0.1']);
        (PackageBrowseService.getPackageDetails as Mock).mockResolvedValueOnce(null);
        await expect(deps.versions()).resolves.toEqual([]);
    });

    it('installs through the shared tool install, with the version when one is given', async () => {
        const deps = await toolDeps();
        (ensureTool as Mock).mockResolvedValueOnce('local');
        await expect(deps.install('/w', 'Install?', '9.0.5')).resolves.toBe(true);
        expect(ensureTool).toHaveBeenLastCalledWith({ packageId: 'dotnet-ef', cwd: '/w', question: 'Install?', version: '9.0.5' });
        (ensureTool as Mock).mockResolvedValueOnce(undefined);
        await expect(deps.install('/w', 'Install?', undefined)).resolves.toBe(false);
        expect(ensureTool).toHaveBeenLastCalledWith({ packageId: 'dotnet-ef', cwd: '/w', question: 'Install?' });
    });

    it('remembers per workspace which version mismatch was noted', async () => {
        const deps = await toolDeps();
        const state = new Map<string, unknown>();
        (featureContext as Mock).mockReturnValue({ workspaceState: { get: (key: string) => state.get(key), update: (key: string, value: unknown) => { state.set(key, value); return Promise.resolve(); } } });
        expect(deps.noted('9->10')).toBe(false);
        deps.markNoted('9->10');
        deps.markNoted('8->10');
        expect(deps.noted('9->10')).toBe(true);
        expect(state.get('shinobi.entityFramework.toolVersionNoted')).toEqual(['9->10', '8->10']);

        // Before the extension's context is there: nothing noted, nothing stored
        (featureContext as Mock).mockReturnValue(undefined);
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
        const tools = { appendLine: vi.fn(), show: vi.fn() };
        (toolsOutput as Mock).mockReturnValue(tools);
        (updateTool as Mock).mockResolvedValueOnce({ code: 0, output: 'Tool updated.' });
        await expect(deps.update('/w', 'global', '9.0.5', '10.0.1')).resolves.toBe(true);
        expect(updateTool).toHaveBeenLastCalledWith('dotnet-ef', 'global', { cwd: '/w', from: '9.0.5', version: '10.0.1' });
        expect(window.withProgress).toHaveBeenLastCalledWith({ location: 15, title: 'Updating dotnet-ef...' }, expect.any(Function));
        expect(tools.appendLine).toHaveBeenLastCalledWith('Tool updated.');
        expect(showFailure).not.toHaveBeenCalled();

        (updateTool as Mock).mockResolvedValueOnce({ code: 1, output: 'error NU1101' });
        await expect(deps.update('/w', 'local', '9.0.5', '10.0.1')).resolves.toBe(false);
        expect(showFailure).toHaveBeenCalledWith('Updating dotnet-ef failed.', tools);
    });
});
