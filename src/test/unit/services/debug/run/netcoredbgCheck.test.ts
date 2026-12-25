const env = {
    /** id → extension folder */
    installed: {} as Record<string, string>,
    errorChoice: undefined as string | undefined,
    errors: [] as { message: string; items: string[] }[],
    infos: [] as string[],
    warnings: [] as { message: string; items: string[] }[],
    warningChoice: undefined as string | undefined,
    opened: [] as string[],
};

vi.mock('vscode', () => ({
    extensions: {
        getExtension: (id: string) => env.installed[id] !== undefined ? { id, extensionPath: env.installed[id] } : undefined,
    },
    window: {
        showErrorMessage: async (message: string, ...items: string[]) => {
            env.errors.push({ message, items });
            return items.find(i => i === env.errorChoice);
        },
        showInformationMessage: async (message: string) => { env.infos.push(message); },
        showWarningMessage: async (message: string, ...items: string[]) => {
            env.warnings.push({ message, items });
            return items.find(i => i === env.warningChoice);
        },
    },
    env: { uriScheme: 'vscode', openExternal: async (uri: { toString(): string }) => { env.opened.push(uri.toString()); return true; } },
    Uri: { parse: (value: string) => ({ toString: () => value }) },
    debug: { registerDebugConfigurationProvider: () => ({ dispose: () => undefined }) },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    checkNetcoredbg, makeNetcoredbgExecutable, NetcoredbgDebugConfigurationProvider, netcoredbgFile, netcoredbgProblem,
} from '../../../../../services/debug/run/netcoredbgCheck';

const OPEN_VSX = 'muhammad-sammy.csharp';
const MICROSOFT = 'ms-dotnettools.csharp';

/** The first bytes of a thin 64-bit Mach-O file for the CPU type */
function machO(cpuType: number): Buffer {
    const header = Buffer.alloc(32);
    header.writeUInt32LE(0xfeedfacf, 0);
    header.writeUInt32LE(cpuType, 4);
    return header;
}
const ARM64 = 0x0100000c;
const X86_64 = 0x01000007;

/** Waits for the condition, with a deadline (the notification's answer is handled after the check returns) */
async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('Timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

const unix = process.platform !== 'win32';
const onUnix = unix ? it : it.skip;

describe('netcoredbg of the Open VSX C# extension (#192)', () => {
    let root: string;
    /** An extension folder with its netcoredbg (`mode`, contents) as the .vsix installs it */
    const extension = (name: string, mode: number, contents: Buffer = machO(ARM64)): string => {
        const folder = path.join(root, name);
        fs.mkdirSync(path.join(folder, '.debugger', 'netcoredbg'), { recursive: true });
        const file = netcoredbgFile(folder);
        fs.writeFileSync(file, contents);
        fs.chmodSync(file, mode);
        return folder;
    };

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'netcoredbg-'));
        Object.assign(env, { installed: {}, errorChoice: undefined, errors: [], infos: [], warnings: [], warningChoice: undefined, opened: [] });
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    describe('netcoredbgFile', () => {
        it('is .debugger/netcoredbg/netcoredbg in the extension, with .exe on Windows', () => {
            expect(netcoredbgFile('/ext', 'darwin')).toBe(path.join('/ext', '.debugger', 'netcoredbg', 'netcoredbg'));
            expect(netcoredbgFile('/ext', 'linux')).toBe(path.join('/ext', '.debugger', 'netcoredbg', 'netcoredbg'));
            expect(netcoredbgFile('/ext', 'win32')).toBe(path.join('/ext', '.debugger', 'netcoredbg', 'netcoredbg.exe'));
        });
    });

    describe('netcoredbgProblem', () => {
        onUnix('a file stored as -rw-r--r-- is not executable, on macOS and Linux', () => {
            const file = netcoredbgFile(extension('a', 0o644));
            expect(netcoredbgProblem(file, 'darwin', 'arm64', 'Apple M1')).toBe('notExecutable');
            expect(netcoredbgProblem(file, 'linux', 'arm64', undefined)).toBe('notExecutable');
        });

        onUnix('an executable file is fine', () => {
            const file = netcoredbgFile(extension('a', 0o755));
            expect(netcoredbgProblem(file, 'darwin', 'arm64', 'Apple M2')).toBeUndefined();
            expect(netcoredbgProblem(file, 'linux', 'x64', 'Intel(R) Core(TM) i7')).toBeUndefined();
        });

        onUnix('-rwxr--r-- (the owner may run it) is fine', () => {
            expect(netcoredbgProblem(netcoredbgFile(extension('a', 0o744)), 'darwin', 'arm64', 'Apple M1')).toBeUndefined();
        });

        it('a missing file and Windows are no problem of this check', () => {
            expect(netcoredbgProblem(path.join(root, 'none', 'netcoredbg'), 'darwin', 'arm64', 'Apple M1')).toBeUndefined();
            expect(netcoredbgProblem(netcoredbgFile(extension('a', 0o644)), 'win32', 'x64', 'Intel')).toBeUndefined();
        });

        onUnix('the arm64 build on an Intel Mac can only run on Apple silicon, executable or not', () => {
            expect(netcoredbgProblem(netcoredbgFile(extension('a', 0o644)), 'darwin', 'x64', 'Intel(R) Core(TM) i9-9880H CPU @ 2.30GHz')).toBe('appleSiliconOnly');
            expect(netcoredbgProblem(netcoredbgFile(extension('b', 0o755)), 'darwin', 'x64', 'Intel(R) Core(TM) i9-9880H CPU @ 2.30GHz')).toBe('appleSiliconOnly');
        });

        onUnix('an x64 VS Code under Rosetta on Apple silicon runs the arm64 build', () => {
            expect(netcoredbgProblem(netcoredbgFile(extension('a', 0o755)), 'darwin', 'x64', 'Apple M1')).toBeUndefined();
        });

        onUnix('an x86_64 build on an Intel Mac is only checked for the permission', () => {
            const intel = 'Intel(R) Core(TM) i7';
            expect(netcoredbgProblem(netcoredbgFile(extension('a', 0o755, machO(X86_64))), 'darwin', 'x64', intel)).toBeUndefined();
            expect(netcoredbgProblem(netcoredbgFile(extension('b', 0o644, machO(X86_64))), 'darwin', 'x64', intel)).toBe('notExecutable');
        });
    });

    describe('makeNetcoredbgExecutable', () => {
        onUnix('adds the execute permission to that one file only', async () => {
            const folder = extension('a', 0o644);
            const dylib = path.join(folder, '.debugger', 'netcoredbg', 'libdbgshim.dylib');
            fs.writeFileSync(dylib, '');
            fs.chmodSync(dylib, 0o644);

            await makeNetcoredbgExecutable(folder);

            expect(fs.statSync(netcoredbgFile(folder)).mode & 0o777).toBe(0o755);
            expect(fs.statSync(dylib).mode & 0o777).toBe(0o644);
        });

        onUnix('refuses a netcoredbg that links out of the extension folder', async () => {
            const outside = path.join(root, 'outside');
            fs.writeFileSync(outside, '');
            fs.chmodSync(outside, 0o644);
            const folder = path.join(root, 'ext');
            fs.mkdirSync(path.join(folder, '.debugger', 'netcoredbg'), { recursive: true });
            fs.symlinkSync(outside, netcoredbgFile(folder));

            await expect(makeNetcoredbgExecutable(folder)).rejects.toThrow();
            expect(fs.statSync(outside).mode & 0o777).toBe(0o644);
        });
    });

    describe('checkNetcoredbg', () => {
        onUnix('the Open VSX C# extension with a non-executable netcoredbg: says why F5 cannot start, Fix It makes it executable', async () => {
            const folder = extension('muhammad-sammy.csharp-11.10.5-darwin-arm64', 0o644, machO(X86_64));
            env.installed[OPEN_VSX] = folder;
            env.errorChoice = 'Fix It';

            await checkNetcoredbg();

            expect(env.errors).toHaveLength(1);
            expect(env.errors[0].message).toContain('not executable');
            expect(env.errors[0].message).toContain(netcoredbgFile(folder));
            expect(env.errors[0].items).toEqual(['Fix It', 'Learn More']);
            expect(fs.statSync(netcoredbgFile(folder)).mode & 0o111).not.toBe(0);
        });

        onUnix('Linux: after Fix It, F5 can start again', async () => {
            env.installed[OPEN_VSX] = extension('o', 0o644, machO(X86_64));
            env.errorChoice = 'Fix It';

            await checkNetcoredbg('linux');
            await waitFor(() => env.infos.length + env.warnings.length > 0);

            expect(env.infos).toEqual(["The C# extension's debugger is executable now. Start debugging again."]);
            expect(env.warnings).toHaveLength(0);
        });

        onUnix('macOS: after Fix It, it does not promise that F5 starts (a second, unknown cause there, #192)', async () => {
            const folder = extension('o', 0o644, machO(X86_64));
            env.installed[OPEN_VSX] = folder;
            env.errorChoice = 'Fix It';
            env.warningChoice = 'Learn More';

            await checkNetcoredbg('darwin');
            await waitFor(() => env.opened.length > 0);

            expect(fs.statSync(netcoredbgFile(folder)).mode & 0o111).not.toBe(0);
            expect(env.infos).toHaveLength(0);
            expect(env.warnings).toHaveLength(1);
            expect(env.warnings[0].message).toContain('executable now');
            expect(env.warnings[0].message).toContain('may still start nothing');
            expect(env.warnings[0].message).toContain(MICROSOFT);
            expect(env.warnings[0].message).not.toContain('Start debugging again');
            expect(env.warnings[0].items).toEqual(['Learn More']);
            expect(env.opened[0]).toContain('docs/troubleshooting.md');
        });

        onUnix('Learn More opens the troubleshooting page and changes nothing', async () => {
            const folder = extension('o', 0o644, machO(X86_64));
            env.installed[OPEN_VSX] = folder;
            env.errorChoice = 'Learn More';

            await checkNetcoredbg();

            expect(env.opened[0]).toContain('docs/troubleshooting.md');
            expect(fs.statSync(netcoredbgFile(folder)).mode & 0o777).toBe(0o644);
        });

        onUnix('dismissed: the file stays as it is', async () => {
            const folder = extension('o', 0o644, machO(X86_64));
            env.installed[OPEN_VSX] = folder;

            await checkNetcoredbg();

            expect(env.errors).toHaveLength(1);
            expect(fs.statSync(netcoredbgFile(folder)).mode & 0o777).toBe(0o644);
        });

        onUnix('an executable netcoredbg: nothing is shown', async () => {
            env.installed[OPEN_VSX] = extension('o', 0o755, machO(X86_64));
            await checkNetcoredbg();
            expect(env.errors).toHaveLength(0);
        });

        onUnix("Microsoft's C# extension is the debugger (both installed, in Microsoft's VS Code): the Open VSX one's files are not checked", async () => {
            env.installed[OPEN_VSX] = extension('o', 0o644, machO(X86_64));
            env.installed[MICROSOFT] = extension('m', 0o644, machO(X86_64));
            await checkNetcoredbg();
            expect(env.errors).toHaveLength(0);
        });

        it('no C# extension: nothing is shown', async () => {
            await checkNetcoredbg();
            expect(env.errors).toHaveLength(0);
        });

        onUnix('a coreclr start checks it; a start without debugging does not', async () => {
            env.installed[OPEN_VSX] = extension('o', 0o644, machO(X86_64));
            const provider = new NetcoredbgDebugConfigurationProvider();
            const config = { type: 'coreclr', request: 'launch', name: 'App' };

            expect(provider.resolveDebugConfiguration(undefined, { ...config, noDebug: true })).toEqual({ ...config, noDebug: true });
            expect(env.errors).toHaveLength(0);

            expect(provider.resolveDebugConfiguration(undefined, config)).toEqual(config);
            await waitFor(() => env.errors.length > 0);
            await checkNetcoredbg();
        });
    });
});
