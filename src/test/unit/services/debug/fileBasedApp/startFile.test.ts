import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// F5 and Ctrl+F5 on a file-based app (#170): what runs, in which folder, and what is said when it can't

const env = {
    activeFile: undefined as string | undefined,
    workspacePath: '',
    sdkVersion: '10.0.116' as string | Error,
    targetPathOutput: '',
    buildExitCode: 0,
    configuration: 'Debug',
    saved: 0,
    dotnetCalls: [] as { args: string[]; cwd: string }[],
    tasks: [] as any[],
    started: [] as { folder: any; config: any }[],
    messages: [] as string[],
    terminals: [] as any[],
    spawned: [] as { args: string[]; cwd: string }[],
    written: '',
};

vi.mock('vscode', () => {
    const listeners = new Set<(event: any) => void>();
    class Uri {
        constructor(readonly fsPath: string, readonly scheme = 'file') { }
        static file(fsPath: string) { return new Uri(fsPath); }
    }
    class Task {
        presentationOptions: unknown;
        constructor(readonly definition: any, readonly scope: unknown, readonly name: string, readonly source: string, readonly execution: any, readonly problemMatchers: unknown) { }
    }
    class ProcessExecution {
        constructor(readonly process: string, readonly args: string[], readonly options: any) { }
    }
    class CustomExecution {
        constructor(readonly callback: () => Promise<any>) { }
    }
    class EventEmitter<T> {
        private readonly listeners: ((value: T) => void)[] = [];
        readonly event = (listener: (value: T) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value: T) { this.listeners.forEach(listener => listener(value)); }
    }
    return {
        Uri, Task, ProcessExecution, CustomExecution, EventEmitter,
        // Microsoft's C# extension: coreclr (csharpBackend.ts)
        extensions: { getExtension: (id: string) => id === 'ms-dotnettools.csharp' ? { id } : undefined },
        TaskScope: { Workspace: 'workspace' },
        TaskRevealKind: { Always: 1 },
        TaskPanelKind: { Dedicated: 2 },
        workspace: {
            get workspaceFolders() { return env.workspacePath ? [{ uri: { fsPath: env.workspacePath }, name: 'w' }] : undefined; },
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
            saveAll: async () => { env.saved++; return true; },
        },
        window: {
            get activeTextEditor() { return env.activeFile ? { document: { uri: new Uri(env.activeFile) } } : undefined; },
            showErrorMessage: async (message: string) => { env.messages.push(message); },
            showInformationMessage: async (message: string) => { env.messages.push(message); },
            createTerminal: (options: any) => {
                const terminal = { options, shown: false, show() { this.shown = true; } };
                env.terminals.push(terminal);
                return terminal;
            },
        },
        tasks: {
            onDidEndTaskProcess: (listener: (event: any) => void) => {
                listeners.add(listener);
                return { dispose: () => listeners.delete(listener) };
            },
            executeTask: async (task: any) => {
                env.tasks.push(task);
                const execution = { task };
                if (task.execution instanceof CustomExecution) {
                    // VS Code opens the terminal the extension writes
                    const pty = await task.execution.callback();
                    pty.onDidWrite((text: string) => { env.written += text; });
                    pty.open();
                } else if (task.definition.action === 'build') {
                    setTimeout(() => [...listeners].forEach(listener => listener({ execution, exitCode: env.buildExitCode })));
                }
                return execution;
            },
        },
        debug: {
            startDebugging: async (folder: unknown, config: any) => { env.started.push({ folder, config }); return true; },
        },
    };
});

vi.mock('child_process', () => ({
    spawn: (command: string, args: string[], options: { cwd: string }) => {
        const { EventEmitter }: typeof import('events') = require('events');
        expect(command).toBe('dotnet');
        env.spawned.push({ args, cwd: options.cwd });
        const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
        setTimeout(() => {
            child.stdout.emit('data', 'tool.cs(1,1): error CS1002: ; expected\n');
            child.emit('close', env.buildExitCode);
        });
        return child;
    },
    execFile: (command: string, args: string[], options: { cwd: string }, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
        expect(command).toBe('dotnet');
        env.dotnetCalls.push({ args, cwd: options.cwd });
        if (args[0] === '--version') {
            if (env.sdkVersion instanceof Error) {
                callback(env.sdkVersion, (env.sdkVersion as any).stdout ?? '', (env.sdkVersion as any).stderr ?? '');
            } else {
                callback(null, `${env.sdkVersion}\n`, '');
            }
        } else {
            callback(null, env.targetPathOutput, '');
        }
    },
}));

vi.mock('../../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: { get active() { return env.configuration; } },
}));

import * as vscode from 'vscode';
import { startFile } from '../../../../../services/debug/fileBasedApp/startFile';

describe('startFile', () => {
    let work: string;
    let file: string;
    const program = path.resolve('/runfile/tool-abc/bin/debug/tool.dll');

    beforeEach(() => {
        work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-app-')));
        fs.mkdirSync(path.join(work, 'scripts'));
        file = path.join(work, 'scripts', 'tool.cs');
        fs.writeFileSync(file, 'Console.WriteLine("hi");\n');
        Object.assign(env, {
            activeFile: file, workspacePath: work, sdkVersion: '10.0.116', targetPathOutput: `${program}\n`, buildExitCode: 0, configuration: 'Debug',
            saved: 0, dotnetCalls: [], tasks: [], started: [], messages: [], terminals: [], spawned: [], written: '',
        });
    });

    afterEach(() => { fs.rmSync(work, { recursive: true, force: true }); });

    it('F5 saves, builds the file in its folder, and debugs the program MSBuild names, started in that folder', async () => {
        await startFile(false);

        expect(env.saved).toBe(1);
        expect(env.tasks).toHaveLength(1);
        const build = env.tasks[0];
        expect(build.execution.process).toBe('dotnet');
        // SDK 10: no -nologo / -consoleLoggerParameters (it took the file for a project file with them)
        expect(build.execution.args).toEqual(['build', file, '--configuration', 'Debug', '-property:GenerateFullPaths=true']);
        expect(build.execution.options.cwd).toBe(path.join(work, 'scripts'));
        expect(build.problemMatchers).toBe('$msCompile');
        expect(env.dotnetCalls.map(call => call.args)).toEqual([['--version'], ['build', file, '--configuration', 'Debug', '-getProperty:TargetPath']]);
        expect(env.dotnetCalls.every(call => call.cwd === path.join(work, 'scripts'))).toBe(true);
        expect(env.started).toHaveLength(1);
        expect(env.started[0].folder.uri.fsPath).toBe(work);
        expect(env.started[0].config).toMatchObject({
            type: 'coreclr', request: 'launch', name: 'tool.cs', program, cwd: path.join(work, 'scripts'), console: 'integratedTerminal',
        });
        expect(env.messages).toEqual([]);
    });

    it('F5 with the 11 SDK builds with the console logger parameters, and in Release when the solution is in Release', async () => {
        env.sdkVersion = '11.0.101';
        env.configuration = 'Release';
        await startFile(false);

        expect(env.tasks[0].execution.args).toEqual(['build', file, '--configuration', 'Release', '-property:GenerateFullPaths=true', '-nologo',
            '-consoleLoggerParameters:NoSummary;ForceNoAlign']);
        expect(env.dotnetCalls[1].args).toContain('Release');
        expect(env.started).toHaveLength(1);
    });

    it('F5 starts nothing when the build fails, and says so', async () => {
        env.buildExitCode = 1;
        await startFile(false);

        expect(env.started).toEqual([]);
        expect(env.messages).toEqual(['tool.cs was not started, its build failed. See the Problems panel.']);
    });

    it('F5 says so when MSBuild names no program', async () => {
        env.targetPathOutput = 'error MSB4025: The project file could not be loaded.\n';
        await startFile(false);

        expect(env.started).toEqual([]);
        expect(env.messages).toEqual(['Could not find where the build of tool.cs put the program: MSBuild named no TargetPath.']);
    });

    it('Ctrl+F5 runs `dotnet run <file>` in a terminal of its own in the file\'s folder, without the debugger', async () => {
        await startFile(true);

        expect(env.tasks).toHaveLength(1);
        const run = env.tasks[0];
        expect(run.execution.args).toEqual(['run', file, '--configuration', 'Debug']);
        expect(run.execution.options.cwd).toBe(path.join(work, 'scripts'));
        expect(run.presentationOptions).toMatchObject({ focus: true });
        expect(env.started).toEqual([]);
        expect(env.dotnetCalls.map(call => call.args)).toEqual([['--version']]);
    });

    it('the file passed by the editor title\'s Run menu wins over the active editor', async () => {
        env.activeFile = undefined;
        await startFile(true, vscode.Uri.file(file));

        expect(env.tasks[0].execution.args[1]).toBe(file);
    });

    it('an SDK before 10 is named, with the global.json that chose it, and nothing builds', async () => {
        env.sdkVersion = '8.0.134';
        fs.writeFileSync(path.join(work, 'global.json'), '{"sdk":{"version":"8.0.100"}}');
        await startFile(false);

        expect(env.tasks).toEqual([]);
        expect(env.started).toEqual([]);
        expect(env.messages).toEqual([`Running tool.cs on its own needs the .NET 10 SDK or later; its folder uses the .NET SDK 8.0.134, chosen by ${path.join(work, 'global.json')}.`]);
    });

    it('an SDK before 10 without a global.json', async () => {
        env.sdkVersion = '9.0.300';
        await startFile(true);

        expect(env.tasks).toEqual([]);
        expect(env.messages).toEqual(['Running tool.cs on its own needs the .NET 10 SDK or later; its folder uses the .NET SDK 9.0.300.']);
    });

    it('no dotnet at all, or a dotnet that fails, is said plainly', async () => {
        env.sdkVersion = Object.assign(new Error('spawn dotnet ENOENT'), { code: 'ENOENT' });
        await startFile(false);
        expect(env.messages).toEqual(['dotnet was not found. Running tool.cs on its own needs the .NET 10 SDK or later.']);

        env.messages = [];
        env.sdkVersion = Object.assign(new Error('Command failed'), { stdout: 'A compatible .NET SDK was not found.\nRequested SDK version: 7.0.100\n' });
        await startFile(false);
        expect(env.messages).toEqual([`dotnet --version failed in ${path.join(work, 'scripts')}: A compatible .NET SDK was not found.`]);
        expect(env.tasks).toEqual([]);
    });

    it('without a C# file in the editor it asks for one', async () => {
        env.activeFile = undefined;
        await startFile(false);
        env.activeFile = path.join(work, 'notes.txt');
        await startFile(false);

        expect(env.messages).toEqual(['Open the C# file to run in the editor first.', 'Open the C# file to run in the editor first.']);
        expect(env.tasks).toEqual([]);
    });

    it('a file outside every workspace folder runs without a folder', async () => {
        env.workspacePath = path.join(os.tmpdir(), 'somewhere-else');
        await startFile(false);

        expect(env.started[0].folder).toBeUndefined();
        expect(env.tasks[0].scope).toBe('workspace');
    });

    describe('in a window without a folder (VS Code starts task processes only in the home folder there)', () => {
        beforeEach(() => { env.workspacePath = ''; });

        it('Ctrl+F5 opens a terminal of its own that runs dotnet run in the file\'s folder', async () => {
            await startFile(true);

            expect(env.tasks).toEqual([]);
            expect(env.terminals).toHaveLength(1);
            expect(env.terminals[0].options).toMatchObject({
                name: 'Run tool.cs', cwd: path.join(work, 'scripts'), shellPath: 'dotnet', shellArgs: ['run', file, '--configuration', 'Debug'],
            });
            expect(env.terminals[0].shown).toBe(true);
        });

        it('F5 builds through a terminal the extension writes, dotnet started in the file\'s folder, then debugs without a folder', async () => {
            await startFile(false);

            expect(env.tasks).toHaveLength(1);
            expect(env.tasks[0].problemMatchers).toBe('$msCompile');
            expect(env.spawned).toEqual([{ args: ['build', file, '--configuration', 'Debug', '-property:GenerateFullPaths=true'], cwd: path.join(work, 'scripts') }]);
            // CRLF for the terminal, the build's output as it came
            expect(env.written).toContain(`dotnet build ${file}`);
            expect(env.written).toContain('error CS1002: ; expected\r\n');
            expect(env.started).toHaveLength(1);
            expect(env.started[0].folder).toBeUndefined();
            expect(env.started[0].config).toMatchObject({ program, cwd: path.join(work, 'scripts') });
        });

        it('F5 starts nothing when that build fails', async () => {
            env.buildExitCode = 1;
            await startFile(false);

            expect(env.started).toEqual([]);
            expect(env.messages).toEqual(['tool.cs was not started, its build failed. See the Problems panel.']);
        });
    });
});
