import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { t } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { runTask } from '../../build/runTask';
import { BUILD_ENV } from '../../build/buildEnvironment';
import { BuildConfiguration } from '../../build/buildConfiguration';
import { Settings } from '../../shared/settings';
import { csharpDebugType } from '../../shared/csharpBackend';
import {
    FILE_BASED_APP_SDK_MAJOR, fileBuildArgs, fileConfiguration, fileLaunchConfiguration, fileRunArgs, fileTargetPathArgs, findGlobalJson,
    isInside, parseTargetPath, sdkMajor,
} from './fileBasedApp';

const log = logger('FileBasedApp');

/** The task type of the build and run of a single file (not a task the task list offers, as `shinobi-dotnet-ef`) */
const FILE_TASK_TYPE = 'shinobi-dotnet-file';

type Run = (args: string[], cwd: string) => Promise<{ stdout: string; stderr: string }>;

const runDotnet: Run = (args, cwd) => new Promise((resolve, reject) => {
    execFile('dotnet', args, { cwd, env: { ...process.env, ...BUILD_ENV }, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
            reject(Object.assign(error, { stdout: String(stdout), stderr: String(stderr) }));
        } else {
            resolve({ stdout: String(stdout), stderr: String(stderr) });
        }
    });
});

/** The first line of what a failed `dotnet` said */
function firstLine(error: unknown): string {
    const e = error as { stdout?: string; stderr?: string; message?: string };
    const text = [e.stderr, e.stdout, e.message].find(part => typeof part === 'string' && part.trim()) ?? String(error);
    return text.trim().split(/\r?\n/)[0];
}

/**
 * The SDK's major version in the file's folder (global.json there may choose an older one); undefined after a message saying why the
 * file cannot run: no dotnet, a global.json whose SDK is missing, or an SDK before 10
 */
export async function checkSdk(filePath: string, run: Run = runDotnet, exists: (file: string) => boolean = fs.existsSync): Promise<number | undefined> {
    const folder = path.dirname(filePath);
    const name = path.basename(filePath);
    let version: string;
    try {
        version = (await run(['--version'], folder)).stdout.trim();
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            void vscode.window.showErrorMessage(t('dotnet was not found. Running {0} on its own needs the .NET 10 SDK or later.', name));
        } else {
            void vscode.window.showErrorMessage(t('dotnet --version failed in {0}: {1}', folder, firstLine(error)));
        }
        return undefined;
    }
    const major = sdkMajor(version);
    if (major !== undefined && major >= FILE_BASED_APP_SDK_MAJOR) {
        return major;
    }
    const globalJson = findGlobalJson(folder, exists);
    void vscode.window.showErrorMessage(globalJson
        ? t('Running {0} on its own needs the .NET 10 SDK or later; its folder uses the .NET SDK {1}, chosen by {2}.', name, version, globalJson)
        : t('Running {0} on its own needs the .NET 10 SDK or later; its folder uses the .NET SDK {1}.', name, version));
    return undefined;
}

/** The file to start: the one passed (editor title's Run menu), else the active editor's */
function targetFile(uri?: vscode.Uri): string | undefined {
    const file = (uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri);
    return file?.scheme === 'file' && /\.cs$/i.test(file.fsPath) ? file.fsPath : undefined;
}

/** The workspace folder that holds the file; the tasks and the debug session belong to it (none in a window without a folder) */
function folderOf(filePath: string): vscode.WorkspaceFolder | undefined {
    return (vscode.workspace.workspaceFolders ?? []).filter(folder => isInside(folder.uri.fsPath, filePath))
        .sort((a, b) => b.uri.fsPath.length - a.uri.fsPath.length)[0];
}

function fileTask(filePath: string, action: 'build' | 'run', args: string[], folder: vscode.WorkspaceFolder | undefined): vscode.Task {
    const task = new vscode.Task({ type: FILE_TASK_TYPE, action, file: filePath }, folder ?? vscode.TaskScope.Workspace, action === 'run' ? t('Run {0}', path.basename(filePath)) : t('Build {0}', path.basename(filePath)),
        'shinobi-dotnet', new vscode.ProcessExecution('dotnet', args, { cwd: path.dirname(filePath), env: BUILD_ENV }), '$msCompile');
    if (action === 'run') {
        // Its input and output: the program may read the console
        task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, focus: true, panel: vscode.TaskPanelKind.Dedicated, clear: true };
    }
    return task;
}

/**
 * A window without a folder (`code app.cs`): there VS Code starts a task's process only in the home folder ("Cannot launch a terminal
 * process in an empty workspace with cwd ... different from userHome"), but `dotnet` must start in the file's folder (its global.json
 * chooses the SDK, and the program's working folder is that folder)
 */
const windowWithoutFolder = () => !vscode.workspace.workspaceFolders?.length;

/**
 * F5's build in a window without a folder: a task whose terminal the extension writes itself (CustomExecution), from `dotnet` started in
 * the file's folder, so `$msCompile` still puts the errors into the Problems panel. Resolves with the exit code (undefined: not started).
 */
export function buildWithoutFolder(filePath: string, args: string[], start: typeof spawn = spawn): Promise<number | undefined> {
    return new Promise(resolve => {
        const execution = new vscode.CustomExecution(async () => {
            const written = new vscode.EventEmitter<string>();
            const closed = new vscode.EventEmitter<number>();
            const write = (text: string) => written.fire(text.replace(/\r?\n/g, '\r\n'));
            let child: ReturnType<typeof spawn> | undefined;
            return {
                onDidWrite: written.event,
                onDidClose: closed.event,
                open: () => {
                    write(`dotnet ${args.join(' ')}\n\n`);
                    child = start('dotnet', args, { cwd: path.dirname(filePath), env: { ...process.env, ...BUILD_ENV } });
                    child.stdout?.on('data', data => write(String(data)));
                    child.stderr?.on('data', data => write(String(data)));
                    child.on('error', error => {
                        write(`${error.message}\n`);
                        closed.fire(1);
                        resolve(undefined);
                    });
                    child.on('close', code => {
                        closed.fire(code ?? 1);
                        resolve(code ?? 1);
                    });
                },
                close: () => { child?.kill(); },
            };
        });
        const task = new vscode.Task({ type: FILE_TASK_TYPE, action: 'build', file: filePath }, vscode.TaskScope.Workspace,
            t('Build {0}', path.basename(filePath)), 'shinobi-dotnet', execution, '$msCompile');
        vscode.tasks.executeTask(task).then(undefined, error => {
            log.error(`Building ${filePath} failed to start:`, error);
            resolve(undefined);
        });
    });
}

/**
 * F5 (`noDebug` false) and Ctrl+F5 on a file-based app (#170): saves the open files, checks the SDK, then
 * - F5: builds the file (`dotnet build app.cs`, errors in the Problems panel), asks MSBuild where the program is and starts it in the
 *   C# extension's debugger (`coreclr`) in the file's folder;
 * - Ctrl+F5: `dotnet run app.cs` in a terminal of its own, which builds and runs it.
 */
export async function startFile(noDebug: boolean, uri?: vscode.Uri): Promise<void> {
    const filePath = targetFile(uri);
    if (!filePath) {
        void vscode.window.showInformationMessage(t('Open the C# file to run in the editor first.'));
        return;
    }
    await vscode.workspace.saveAll(false);
    const major = await checkSdk(filePath);
    if (major === undefined) {
        return;
    }
    const folder = folderOf(filePath);
    const configuration = fileConfiguration(BuildConfiguration.active);
    const name = path.basename(filePath);

    if (noDebug && windowWithoutFolder()) {
        // A terminal of its own may start in any folder, also in a window without one
        vscode.window.createTerminal({ name: t('Run {0}', name), cwd: path.dirname(filePath), shellPath: 'dotnet', shellArgs: fileRunArgs(filePath, configuration), env: BUILD_ENV }).show();
        return;
    }
    if (noDebug) {
        await vscode.tasks.executeTask(fileTask(filePath, 'run', fileRunArgs(filePath, configuration), folder));
        return;
    }

    const buildArgs = fileBuildArgs(filePath, configuration, major);
    const exitCode = windowWithoutFolder() ? await buildWithoutFolder(filePath, buildArgs) : await runTask(fileTask(filePath, 'build', buildArgs, folder));
    if (exitCode !== 0) {
        void vscode.window.showErrorMessage(t('{0} was not started, its build failed. See the Problems panel.', name));
        return;
    }
    let program: string | undefined;
    try {
        program = parseTargetPath((await runDotnet(fileTargetPathArgs(filePath, configuration), path.dirname(filePath))).stdout);
    } catch (error) {
        log.error(`TargetPath of ${filePath}:`, error);
        void vscode.window.showErrorMessage(t('Could not find where the build of {0} put the program: {1}', name, firstLine(error)));
        return;
    }
    if (!program) {
        void vscode.window.showErrorMessage(t('Could not find where the build of {0} put the program: {1}', name, t('MSBuild named no TargetPath.')));
        return;
    }
    log.info(`Debugging ${filePath}: ${program}`);
    await vscode.debug.startDebugging(folder, fileLaunchConfiguration(filePath, program, Settings.debugConsole(), csharpDebugType()) as vscode.DebugConfiguration);
}
