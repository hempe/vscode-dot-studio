import { ChildProcess, execFile, ExecFileException, spawn, SpawnOptions } from 'child_process';

/**
 * Ends a process and the processes it started (the tools of a build: an `Exec` task, MSBuild's nodes), as Ctrl+C in a terminal
 * does: taskkill /T on Windows, elsewhere a signal to its process group (the process must have been started `detached`, which
 * makes it the leader of a group of its own, see `execFileInTree`)
 */
export function killProcessTree(pid: number, platform: NodeJS.Platform = process.platform, run: typeof execFile = execFile, leaderExited = false): void {
    if (platform === 'win32') {
        run('taskkill', ['/pid', String(pid), '/T', '/F'], () => { /* gone already */ });
        return;
    }
    try {
        process.kill(-pid, 'SIGTERM');
    } catch {
        if (leaderExited) {
            // Its pid may be another process's by now: only its group, which keeps the number while one of it runs
            return;
        }
        try {
            process.kill(pid, 'SIGTERM');
        } catch {
            // gone already
        }
    }
}

export interface TreeOptions {
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
    /** Ends the tree after this many milliseconds */
    readonly timeout?: number;
}

/**
 * Like `execFile` (the output collected, `callback` with an error when the process failed or was ended), but a cancel through
 * `signal` (or the timeout) ends the process with everything it started. Node's own `signal` option ends only the process: a
 * cancelled `dotnet build` went, the tool its `Exec` task ran kept running (#43). Outside Windows the process gets a process
 * group of its own for that (`detached`, which `execFile` does not pass on)
 */
export function execFileInTree(
    file: string,
    args: readonly string[],
    options: TreeOptions,
    signal: AbortSignal | undefined,
    callback: (error: Error | null, stdout: string, stderr: string) => void,
): ChildProcess {
    const spawnOptions: SpawnOptions = { cwd: options.cwd, env: options.env, windowsHide: true, detached: process.platform !== 'win32' };
    const child = spawn(file, args, spawnOptions);
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', chunk => { stdout += String(chunk); });
    child.stderr?.on('data', chunk => { stderr += String(chunk); });
    let ended = false;
    let cancelled = false;
    const end = () => {
        if (child.pid === undefined || ended) {
            return;
        }
        // 'close' waits for every holder of the output: the process may have exited while a tool it started (an Exec task's)
        // still runs in its group (#43). Windows has no group: taskkill /T needs the process itself, and its pid may be reused
        const leaderExited = child.exitCode !== null || child.signalCode !== null;
        if (leaderExited && process.platform === 'win32') {
            return;
        }
        cancelled = true;
        killProcessTree(child.pid, process.platform, execFile, leaderExited);
    };
    const timer = options.timeout ? setTimeout(end, options.timeout) : undefined;
    const finish = (error: Error | null) => {
        if (ended) {
            return;
        }
        ended = true;
        if (timer) {
            clearTimeout(timer);
        }
        signal?.removeEventListener('abort', end);
        callback(error, stdout, stderr);
    };
    if (signal?.aborted) {
        end();
    } else {
        signal?.addEventListener('abort', end, { once: true });
    }
    child.on('error', error => finish(error));
    child.on('close', (code, signalName) => finish(code === 0 && !cancelled ? null
        : Object.assign(new Error(cancelled ? `${file} was cancelled` : `${file} exited with ${code ?? signalName}`),
            { code: code ?? undefined, ended: cancelled })));
    return child;
}

/**
 * Whether execFile ended the child at its `timeout`: it killed the child (execFile does that at the timeout, for too much output and on
 * an abort signal, which the callers check themselves) and not for too much output. Read from the child, not from the exit: a process that handles SIGTERM can exit with 0, and on Windows the kill ends the
 * process at once with an exit code of its own, so the error looks like any other failure (#219)
 */
export function stoppedAtTimeout(child: ChildProcess | undefined, error: ExecFileException | null): boolean {
    return !!child?.killed && error?.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
}
