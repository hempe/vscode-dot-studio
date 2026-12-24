import { execFile } from 'child_process';
import { promisify } from 'util';
import { t } from '../../core/i18n';
import { dotnetProxyEnvironment, ProxySettings } from './proxyEnvironment';

const execFileAsync = promisify(execFile);

/**
 * Runs `dotnet` with these arguments, without a shell: ids, versions and paths from the user or from a project file
 * are never interpreted (`Foo;touch x` is one argument). Rejects when the command exits with an error, like `exec`.
 */
export function execDotnet(args: readonly string[], options: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv } = {}): Promise<{ stdout: string; stderr: string }> {
    const base = options.env ?? process.env;
    const env = dotnetProxyEnvironment(base, proxySettings());
    return execFileAsync('dotnet', [...args], { ...options, ...(env !== base || options.env ? { env } : {}), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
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
    const { stdout = '', stderr = '', message = '' } = (error ?? {}) as { stdout?: string; stderr?: string; message?: string };
    const errors = `${stderr}\n${stdout}`.split(/\r?\n/)
        .map(line => /^\s*(?:error|fail)\b\s*:?\s*(.+)$/i.exec(line)?.[1]?.replace(/\s+-\s*$/, '').trim())
        .filter((line): line is string => !!line);
    return errors.length > 0 ? [...new Set(errors)].join(' ') : (message.split(/\r?\n/)[0] || t('Unknown error'));
}
