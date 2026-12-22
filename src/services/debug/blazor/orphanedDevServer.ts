import * as vscode from 'vscode';
import * as path from 'path';
import { execFile } from 'child_process';
import { logger } from '../../../core/logger';

const log = logger('OrphanedDevServer');

export interface ProcessInfo {
    readonly pid: number;
    readonly ppid: number;
    readonly args: string;
}

/** The C# extension's debugger of a WebAssembly app's .NET code, which runs a standalone app through `dotnet run` */
const WASM_DEBUG_TYPE = 'monovsdbg_wasm';

/** `ps -eo pid=,ppid=,args=` */
export function parseProcesses(output: string): ProcessInfo[] {
    return output.split(/\r?\n/).flatMap(line => {
        const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
        return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), args: match[3] }] : [];
    });
}

/**
 * The development servers of the standalone app in `projectDir` (.NET 11's `blazor-gateway`, .NET 10's `blazor-devserver`, both with
 * the project's bin or obj paths in their arguments) whose `dotnet run` is gone. A server whose parent is still a `dotnet run` or
 * `dotnet watch` (the app started in a terminal) is left alone.
 */
export function orphanedDevServers(processes: readonly ProcessInfo[], projectDir: string): number[] {
    const byPid = new Map(processes.map(process => [process.pid, process]));
    const folder = projectDir.replace(/\/+$/, '') + '/';
    return processes
        .filter(({ args }) => /\bblazor-(gateway|devserver)\.dll\b/.test(args) && args.includes(folder))
        .filter(({ ppid }) => !/\bdotnet(\.exe)?["']?\s+(run|watch)\b/.test(byPid.get(ppid)?.args ?? ''))
        .map(({ pid }) => pid);
}

const listProcesses = () => new Promise<ProcessInfo[]>(resolve => {
    execFile('ps', ['-ww', '-eo', 'pid=,ppid=,args='], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve(error ? [] : parseProcesses(stdout)));
});

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Stop ends a standalone WebAssembly app, as in Visual Studio (#80). Microsoft's C# extension runs it under its WebAssembly debugger as
 * `dotnet run`, which starts the development server as its child, and Stop kills `dotnet run`: .NET 10's server went with it, .NET 11's
 * (the Gateway) lives on outside Windows and keeps the app's port, so the next start fails. When that debugging session ends, the
 * project's server that outlived its `dotnet run` is stopped.
 */
export function stopOrphanedDevServers({
    platform = process.platform,
    list = listProcesses,
    kill = (pid: number) => process.kill(pid, 'SIGTERM'),
    delays = [500, 1000, 2000],
}: { platform?: NodeJS.Platform; list?: () => Promise<ProcessInfo[]>; kill?: (pid: number) => void; delays?: number[] } = {}): vscode.Disposable {
    return vscode.debug.onDidTerminateDebugSession(async session => {
        if (platform === 'win32' || session.type !== WASM_DEBUG_TYPE) {
            return;
        }
        const configured = session.configuration?.projectPath ?? session.configuration?.cwd;
        if (typeof configured !== 'string' || !configured) {
            return;
        }
        const resolved = configured.replace('${workspaceFolder}', session.workspaceFolder?.uri.fsPath ?? '');
        const projectDir = /\.(cs|fs|vb)proj$/i.test(resolved) ? path.dirname(resolved) : resolved;
        // Stop kills dotnet run a moment after the session ends
        for (const delay of delays) {
            await wait(delay);
            const orphans = orphanedDevServers(await list(), projectDir);
            if (orphans.length > 0) {
                for (const pid of orphans) {
                    log.info(`Stopping the development server ${pid} of ${projectDir}: it outlived dotnet run`);
                    try {
                        kill(pid);
                    } catch (error) {
                        log.warn(`Could not stop ${pid}: ${error}`);
                    }
                }
                return;
            }
        }
    });
}
