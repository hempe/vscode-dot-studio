import { ChildProcess, execFile, ExecFileOptions } from 'child_process';
import { t } from '../../core/i18n';
import { dotnetProxyEnvironment, ProxySettings } from './proxyEnvironment';
import { execFileInTree, stoppedAtTimeout } from '../../core/processTree';

/**
 * `execFile` as a promise that also rejects when the process was stopped at its `timeout`: `dotnet restore` stopped that way exits with
 * code 0 (it cancels the restore cleanly), and the restore of an install on a feed that never answered was reported as done. The
 * rejection has `killed`, `cmd`, `stdout` and `stderr` like execFile's own.
 */
export function execFileStoppable(
    file: string, args: readonly string[], options: ExecFileOptions & { encoding: 'utf8' }, signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
    if (signal) {
        return execFileCancellable(file, args, options, signal);
    }
    return new Promise((resolve, reject) => {
        // The callback can run before execFile returns (a test's stand-in): the child is read through this
        const started: { child?: ChildProcess } = {};
        started.child = execFile(file, [...args], options, (error, stdout, stderr) => {
            if (stoppedAtTimeout(started.child, error)) {
                reject(Object.assign(new Error(`Command failed: ${[file, ...args].join(' ')} (stopped after ${options.timeout} ms)`), { killed: true, cmd: [file, ...args].join(' '), stdout, stderr }));
            } else if (error) {
                reject(Object.assign(error, { stdout, stderr }));
            } else {
                resolve({ stdout, stderr });
            }
        });
    });
}

/**
 * `execFileStoppable` with a Cancel (#198): `signal` ends the process and every process it started (a restore's MSBuild and NuGet
 * processes: taskkill /T on Windows, the process group elsewhere), and the rejection has `cancelled`; the time limit ends the tree too
 * (`killed`, as before)
 */
function execFileCancellable(file: string, args: readonly string[], options: ExecFileOptions, signal: AbortSignal): Promise<{ stdout: string; stderr: string }> {
    const cmd = [file, ...args].join(' ');
    return new Promise((resolve, reject) => {
        execFileInTree(file, args, { cwd: options.cwd?.toString(), env: options.env, timeout: options.timeout }, signal, (error, stdout, stderr) => {
            if (!error) {
                resolve({ stdout, stderr });
            } else if (signal.aborted) {
                reject(Object.assign(new Error(`Command cancelled: ${cmd}`), { cancelled: true, cmd, stdout, stderr }));
            } else if ((error as { ended?: boolean }).ended) {
                reject(Object.assign(new Error(`Command failed: ${cmd} (stopped after ${options.timeout} ms)`), { killed: true, cmd, stdout, stderr }));
            } else {
                reject(Object.assign(error, { cmd, stdout, stderr }));
            }
        });
    });
}

/**
 * Runs `dotnet` with these arguments, without a shell: ids, versions and paths from the user or from a project file
 * are never interpreted (`Foo;touch x` is one argument). Rejects when the command exits with an error, like `exec`.
 */
export function execDotnet(
    args: readonly string[], options: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
): Promise<{ stdout: string; stderr: string }> {
    const { signal, ...rest } = options;
    const base = rest.env ?? process.env;
    const env = dotnetProxyEnvironment(base, proxySettings());
    return execFileStoppable('dotnet', args, { ...rest, ...(env !== base || rest.env ? { env } : {}), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, signal);
}

/** VS Code's proxy settings (none where `vscode` is not there: unit tests, scripts) */
function proxySettings(): ProxySettings {
    try {
        const http = (require('vscode') as typeof import('vscode')).workspace?.getConfiguration?.('http');
        return http ? { proxy: http.get<string>('proxy'), noProxy: http.get<string[]>('noProxy'), support: http.get<string>('proxySupport') } : {};
    } catch {
        return {};
    }
}

/**
 * Why a dotnet command failed, in one line: the `error:` lines of its output (the CLI prints them to stdout, and the
 * message of the exception then has only "Command failed: dotnet add ..."), else the exception's first line
 */
export function cliFailureReason(error: unknown): string {
    const { stdout = '', stderr = '', message = '', killed, cmd = '' } = (error ?? {}) as { stdout?: string; stderr?: string; message?: string; killed?: boolean; cmd?: string };
    const errors = `${stderr}\n${stdout}`.split(/\r?\n/)
        // `error: ...` of the CLI, and MSBuild's `<project> : error NU1301: ...` of a restore (the line that names the source)
        .map(line => (/^\s*(?:error|fail)\b\s*:?\s*(.+)$/i.exec(line) ?? /\s:\s+error\s+([A-Z]+\d+:.+)$/.exec(line))?.[1]?.replace(/\s+-\s*$/, '').trim())
        .filter((line): line is string => !!line);
    if (errors.length > 0) {
        return [...new Set(errors)].join(' ');
    }
    // Stopped at its timeout (execFile's `timeout`): mostly a restore waiting for a feed that accepts and never answers
    if (killed) {
        // `dotnet add`, `dotnet restore`: the command, without its paths
        const command = cmd.split(' ').slice(0, 2).join(' ');
        return t('{0} did not finish in time and was stopped; a package source may not be answering.', command);
    }
    return message.split(/\r?\n/)[0] || t('Unknown error');
}
