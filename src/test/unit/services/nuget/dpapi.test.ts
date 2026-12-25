import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearDecryptedPasswords, decryptNuGetPassword, dpapiArgs, windowsPowerShell } from '../../../../services/nuget/dpapi';

describe('decrypting a NuGet.Config Password (Windows DPAPI) as NuGet does', () => {
    beforeEach(() => { clearDecryptedPasswords(); });

    it('runs Windows PowerShell with the value on stdin, never on the command line, and reads the result as base64 UTF-8', async () => {
        const calls: { command: string; args: string[]; input: string }[] = [];
        const run = async (command: string, args: string[], input: string) => {
            calls.push({ command, args, input });
            return `${Buffer.from('pässword', 'utf8').toString('base64')}\r\n`;
        };
        await expect(decryptNuGetPassword('AQAAANCMnd8BFdERjHoAwE/Cl+s=', 'win32', run)).resolves.toBe('pässword');
        expect(calls).toHaveLength(1);
        expect(calls[0].command).toBe(windowsPowerShell());
        expect(calls[0].command).toMatch(/System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
        expect(calls[0].input).toBe('AQAAANCMnd8BFdERjHoAwE/Cl+s=');
        expect(calls[0].args.join(' ')).not.toContain('AQAAANCMnd8BFdERjHoAwE');
    });

    it('the script: ProtectedData.Unprotect with the entropy "NuGet" (UTF-8) in the CurrentUser scope (NuGet.Configuration EncryptionUtility)', () => {
        const args = dpapiArgs();
        const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
        expect(script).toContain('[System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($value), [Text.Encoding]::UTF8.GetBytes("NuGet"), [System.Security.Cryptography.DataProtectionScope]::CurrentUser)');
        expect(script).toContain('[Console]::In.ReadToEnd()');
        expect(args).toEqual(expect.arrayContaining(['-NoProfile', '-NonInteractive']));
    });

    it('decrypts each value once per session; a failure (another user\'s or machine\'s value) is remembered as undefined', async () => {
        const run = vi.fn(async () => { throw new Error('exit 1'); });
        await expect(decryptNuGetPassword('b3RoZXI=', 'win32', run)).resolves.toBeUndefined();
        await expect(decryptNuGetPassword('b3RoZXI=', 'win32', run)).resolves.toBeUndefined();
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('nothing outside Windows, and nothing for an empty value', async () => {
        const run = vi.fn(async () => 'eA==');
        await expect(decryptNuGetPassword('AQAAAA==', 'linux', run)).resolves.toBeUndefined();
        await expect(decryptNuGetPassword('AQAAAA==', 'darwin', run)).resolves.toBeUndefined();
        await expect(decryptNuGetPassword('  ', 'win32', run)).resolves.toBeUndefined();
        expect(run).not.toHaveBeenCalled();
    });
});
