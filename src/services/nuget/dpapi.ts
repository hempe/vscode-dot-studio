import * as path from 'path';
import { execFile } from 'child_process';
import { logger } from '../../core/logger';

const log = logger('Dpapi');

/**
 * Decrypts like NuGet.Configuration's `EncryptionUtility.DecryptString`: base64, `ProtectedData.Unprotect` with the entropy
 * "NuGet" (UTF-8) in the CurrentUser scope, the result UTF-8. Windows PowerShell has ProtectedData; the value comes in on
 * stdin (never on the command line) and the result goes out as base64.
 */
const SCRIPT = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Security',
    '$value = [Console]::In.ReadToEnd().Trim()',
    '$bytes = [System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($value), [Text.Encoding]::UTF8.GetBytes("NuGet"), [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($bytes))',
].join('; ');

/** Runs a program with the input on stdin; resolves with its stdout */
export type InputRunner = (command: string, args: string[], input: string) => Promise<string>;

const runWithInput: InputRunner = (command, args, input) => new Promise((resolve, reject) => {
    const child = execFile(command, args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
        if (error) {
            // The error carries the command line only (the value went in on stdin)
            reject(new Error(`exit ${String((error as { code?: unknown }).code ?? '')}`));
        } else {
            resolve(stdout);
        }
    });
    child.stdin?.end(input);
});

/** Windows PowerShell by its full path (not whatever `powershell` the PATH finds first) */
export function windowsPowerShell(env: NodeJS.ProcessEnv = process.env): string {
    return path.win32.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** The arguments: the script as -EncodedCommand (UTF-16LE base64), so no quoting reaches cmd or PowerShell */
export function dpapiArgs(): string[] {
    return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')];
}

/** Decrypted values by their encrypted text, for this session only (never on disk); a failure is remembered too */
const decrypted = new Map<string, Promise<string | undefined>>();

/**
 * A `Password` from NuGet.Config, decrypted as NuGet does on Windows (DPAPI, this user); undefined elsewhere or when it can't
 * be decrypted (made by another user or machine). Neither value is logged.
 */
export function decryptNuGetPassword(encrypted: string, platform: NodeJS.Platform = process.platform, run: InputRunner = runWithInput): Promise<string | undefined> {
    if (platform !== 'win32' || !encrypted.trim()) {
        return Promise.resolve(undefined);
    }
    let result = decrypted.get(encrypted);
    if (!result) {
        result = run(windowsPowerShell(), dpapiArgs(), encrypted.trim()).then(
            output => {
                const text = output.trim();
                return /^[A-Za-z0-9+/]*={0,2}$/.test(text) && text ? Buffer.from(text, 'base64').toString('utf8') : undefined;
            },
            error => {
                log.warn(`An encrypted NuGet password could not be decrypted (${error instanceof Error ? error.message : 'failed'})`);
                return undefined;
            });
        decrypted.set(encrypted, result);
    }
    return result;
}

/** Forgets the decrypted values (tests) */
export function clearDecryptedPasswords(): void {
    decrypted.clear();
}
