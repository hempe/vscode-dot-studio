const stopDebugging = vi.fn(() => Promise.resolve());
const showErrorMessage = vi.fn();
vi.mock('vscode', () => ({
    debug: { stopDebugging: (...args: unknown[]) => stopDebugging(...(args as [])) },
    window: { showErrorMessage: (...args: unknown[]) => showErrorMessage(...(args as [])) },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    ClrArchitectureTrackerFactory, ClrStartupProvider, chosenClrRefusal, clrDebugRefusal, clrDebugRefusalFor, clrDebugRefusalMessage, readClrImageKind, windowsArchitecture,
} from '../../../../services/debug/clrArchitecture';

const I386 = 0x014c;
const AMD64 = 0x8664;
const ARM64 = 0xaa64;
const ILONLY = 0x1;
const REQUIRED32 = 0x2;
const PREFERRED32 = 0x20000;

/**
 * A minimal managed PE image as the C# compiler writes it: DOS header, PE signature, COFF header, optional header
 * (PE32 or PE32+) with 16 data directories, one section (.text) holding the CLI header
 */
function peImage(machine: number, corFlags: number, plus = machine !== I386): Buffer {
    const image = Buffer.alloc(0x400);
    image.writeUInt16LE(0x5a4d, 0);
    const pe = 0x80;
    image.writeUInt32LE(pe, 0x3c);
    image.writeUInt32LE(0x00004550, pe);
    const coff = pe + 4;
    image.writeUInt16LE(machine, coff);
    image.writeUInt16LE(1, coff + 2);
    const optionalSize = plus ? 240 : 224;
    image.writeUInt16LE(optionalSize, coff + 16);
    const optional = coff + 20;
    image.writeUInt16LE(plus ? 0x20b : 0x10b, optional);
    const directories = optional + (plus ? 112 : 96);
    image.writeUInt32LE(16, directories - 4);
    // The CLI header at RVA 0x2008, in .text (RVA 0x2000, file offset 0x200)
    image.writeUInt32LE(0x2008, directories + 14 * 8);
    image.writeUInt32LE(72, directories + 14 * 8 + 4);
    const section = optional + optionalSize;
    image.write('.text', section, 'latin1');
    image.writeUInt32LE(0x100, section + 8);
    image.writeUInt32LE(0x2000, section + 12);
    image.writeUInt32LE(0x200, section + 16);
    image.writeUInt32LE(0x200, section + 20);
    const cli = 0x200 + 8;
    image.writeUInt32LE(72, cli);
    image.writeUInt32LE(corFlags, cli + 16);
    return image;
}

describe('readClrImageKind', () => {
    it('reads Any CPU (an SDK-style net4x exe without PlatformTarget and Prefer32Bit, the SDK default)', () => {
        expect(readClrImageKind(peImage(I386, ILONLY))).toBe('anycpu');
    });

    it('reads Any CPU with Prefer32Bit (an explicit <Prefer32Bit>true</Prefer32Bit>, or an old-style project file)', () => {
        expect(readClrImageKind(peImage(I386, ILONLY | REQUIRED32 | PREFERRED32))).toBe('anycpu32');
    });

    it('reads x86 (PlatformTarget x86, or the SDK default for a net4x exe whose packages bring native files)', () => {
        expect(readClrImageKind(peImage(I386, ILONLY | REQUIRED32))).toBe('x86');
    });

    it('reads x64 and ARM64', () => {
        expect(readClrImageKind(peImage(AMD64, ILONLY))).toBe('x64');
        expect(readClrImageKind(peImage(ARM64, ILONLY))).toBe('arm64');
    });

    it('is undefined for files that are not managed PE images', () => {
        expect(readClrImageKind(Buffer.from('not an exe'))).toBeUndefined();
        expect(readClrImageKind(Buffer.alloc(0))).toBeUndefined();
        const native = peImage(AMD64, ILONLY);
        native.writeUInt32LE(0, 0x80 + 24 + 112 + 14 * 8); // no CLI header
        expect(readClrImageKind(native)).toBeUndefined();
        const truncated = peImage(I386, ILONLY).subarray(0, 0x150);
        expect(readClrImageKind(truncated)).toBeUndefined();
    });
});

describe('clrDebugRefusal', () => {
    it('debugs Any CPU and x64 on x64 Windows', () => {
        expect(clrDebugRefusal('anycpu', 'x64')).toBeUndefined();
        expect(clrDebugRefusal('x64', 'x64')).toBeUndefined();
    });

    it('refuses 32-bit processes: x86 and Any CPU with Prefer32Bit', () => {
        expect(clrDebugRefusal('x86', 'x64')).toBe('x86');
        expect(clrDebugRefusal('anycpu32', 'x64')).toBe('prefer32');
        expect(clrDebugRefusal('anycpu32', 'arm64')).toBe('prefer32');
    });

    it('refuses ARM64 processes: Any CPU runs as one on ARM64 Windows, x64 is emulated there and debugs', () => {
        expect(clrDebugRefusal('anycpu', 'arm64')).toBe('arm64');
        expect(clrDebugRefusal('arm64', 'arm64')).toBe('arm64');
        expect(clrDebugRefusal('x64', 'arm64')).toBeUndefined();
    });
});

describe('windowsArchitecture', () => {
    it('is the machine\'s, also for an emulated process', () => {
        expect(windowsArchitecture({ PROCESSOR_ARCHITECTURE: 'AMD64' })).toBe('x64');
        expect(windowsArchitecture({ PROCESSOR_ARCHITECTURE: 'ARM64' })).toBe('arm64');
        expect(windowsArchitecture({ PROCESSOR_ARCHITECTURE: 'AMD64', PROCESSOR_ARCHITEW6432: 'ARM64' })).toBe('arm64');
        expect(windowsArchitecture({ PROCESSOR_ARCHITECTURE: 'x86', PROCESSOR_ARCHITEW6432: 'AMD64' })).toBe('x64');
        expect(windowsArchitecture({})).toBe('x64');
    });
});

describe('clrDebugRefusalMessage', () => {
    it('says why and what to change in the project', () => {
        expect(clrDebugRefusalMessage('x86', 'App.exe')).toMatch(/^App\.exe runs as a 32-bit \(x86\) process.*x64 processes only.*<PlatformTarget>x64<\/PlatformTarget>.*Ctrl\+F5/);
        expect(clrDebugRefusalMessage('prefer32', 'App.exe')).toMatch(/^App\.exe is built for Any CPU with Prefer32Bit.*<Prefer32Bit>false<\/Prefer32Bit>/);
        expect(clrDebugRefusalMessage('arm64', 'App.exe')).toMatch(/^App\.exe runs as an ARM64 process.*<PlatformTarget>x64<\/PlatformTarget>/);
    });
});

describe('ClrArchitectureTrackerFactory', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clr-arch-'));
        stopDebugging.mockClear();
        showErrorMessage.mockClear();
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    const session = (configuration: Record<string, unknown>) => (({
        configuration
    }) as any);
    const exe = (name: string, image: Buffer) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, image);
        return file;
    };

    // The message comes after the retry's promise settles: a few turns of the microtask queue
    const settled = async () => { for (let i = 0; i < 10; i++) { await Promise.resolve(); } };

    it('stops a 32-bit program with the message instead of the debugger\'s', async () => {
        const program = exe('App.exe', peImage(I386, ILONLY | REQUIRED32 | PREFERRED32));
        const target = session({ type: 'clr', request: 'launch', program });
        new ClrArchitectureTrackerFactory().createDebugAdapterTracker(target);
        await settled();
        expect(stopDebugging).toHaveBeenCalledWith(target);
        expect(showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^App\.exe is built for Any CPU with Prefer32Bit/));
    });

    describe('an x86 program of the Startup configuration (the SDK may have made it x86 since Startup was written)', () => {
        const startup = (program: string) => (({
            configuration: { name: 'Startup', type: 'clr', request: 'launch', program, preLaunchTask: 'StartupPreBuild' },
            workspaceFolder: { uri: { fsPath: dir } }
        }) as any);

        it('writes Startup again and starts it for x64 without a message', async () => {
            const retry = vi.fn(async () => true);
            const target = startup(exe('App.exe', peImage(I386, ILONLY | REQUIRED32)));
            new ClrArchitectureTrackerFactory(retry).createDebugAdapterTracker(target);
            await settled();
            expect(stopDebugging).toHaveBeenCalledWith(target);
            expect(retry).toHaveBeenCalledWith(target.workspaceFolder);
            expect(showErrorMessage).not.toHaveBeenCalled();
        });

        it('says why when F5 does not build it for x64 (x86 is the user\'s)', async () => {
            const retry = vi.fn(async () => false);
            new ClrArchitectureTrackerFactory(retry).createDebugAdapterTracker(startup(exe('App.exe', peImage(I386, ILONLY | REQUIRED32))));
            await settled();
            expect(showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^App\.exe runs as a 32-bit \(x86\) process/));
        });

        it('does not try again for Prefer32Bit, for an x64 build that is still x86, or for other configurations', async () => {
            const retry = vi.fn(async () => true);
            const factory = new ClrArchitectureTrackerFactory(retry);
            factory.createDebugAdapterTracker(startup(exe('App.exe', peImage(I386, ILONLY | REQUIRED32 | PREFERRED32))));
            fs.mkdirSync(path.join(dir, 'win-x64'));
            factory.createDebugAdapterTracker(startup(exe(path.join('win-x64', 'App.exe'), peImage(I386, ILONLY | REQUIRED32))));
            factory.createDebugAdapterTracker(session({ name: 'Mine', type: 'clr', request: 'launch', program: exe('Other.exe', peImage(I386, ILONLY | REQUIRED32)) }));
            await settled();
            expect(retry).not.toHaveBeenCalled();
            expect(showErrorMessage).toHaveBeenCalledTimes(3);
        });
    });

    it('lets an Any CPU program start (on x64 Windows)', () => {
        const program = exe('App.exe', peImage(I386, ILONLY));
        expect(clrDebugRefusalFor(program, 'x64')).toBeUndefined();
        expect(clrDebugRefusalFor(program, 'arm64')).toBe('arm64');
    });

    it('leaves Start Without Debugging, attach and missing programs alone', () => {
        const program = exe('App.exe', peImage(I386, ILONLY | REQUIRED32));
        const factory = new ClrArchitectureTrackerFactory();
        factory.createDebugAdapterTracker(session({ type: 'clr', request: 'launch', program, noDebug: true }));
        factory.createDebugAdapterTracker(session({ type: 'clr', request: 'attach', processId: 1 }));
        factory.createDebugAdapterTracker(session({ type: 'clr', request: 'launch', program: path.join(dir, 'Missing.exe') }));
        expect(stopDebugging).not.toHaveBeenCalled();
        expect(showErrorMessage).not.toHaveBeenCalled();
    });
});

describe('ClrStartupProvider (Ctrl+F5 when F5 builds for x64)', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clr-startup-')); fs.mkdirSync(path.join(dir, '.vscode')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
    const folder = () => (({
        uri: { fsPath: dir },
        name: 'w',
        index: 0
    }) as any);
    const startup = { name: 'Startup', type: 'clr', request: 'launch', program: '${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe', preLaunchTask: 'StartupPreBuild' };
    const tasks = (labels: string[]) => fs.writeFileSync(path.join(dir, '.vscode', 'tasks.json'),
        `// comment\n${JSON.stringify({ version: '2.0.0', tasks: labels.map(label => ({ label })) })}`);

    it('starts the normal program after the normal build', () => {
        tasks(['StartupPreBuild', 'StartupPreBuild (without debugging)']);
        expect(new ClrStartupProvider().resolveDebugConfiguration(folder(), { ...startup, noDebug: true })).toMatchObject({
            program: '${workspaceFolder}/App/bin/Debug/net48/App.exe', preLaunchTask: 'StartupPreBuild (without debugging)',
        });
    });

    it('leaves F5, and Ctrl+F5 without the second task', () => {
        tasks(['StartupPreBuild', 'StartupPreBuild (without debugging)']);
        expect(new ClrStartupProvider().resolveDebugConfiguration(folder(), startup)).toEqual(startup);
        tasks(['StartupPreBuild']);
        expect(new ClrStartupProvider().resolveDebugConfiguration(folder(), { ...startup, noDebug: true })).toEqual({ ...startup, noDebug: true });
    });
});

describe('chosenClrRefusal (an x86 or Prefer32Bit the user chose, from the evaluated project)', () => {
    const exe = { OutputType: 'Exe', PlatformTarget: '', Prefer32Bit: 'false', _UsingDefaultPlatformTarget: 'true', _UsingDefaultRuntimeIdentifier: 'true' };

    it('refuses an explicit PlatformTarget x86 (the project, a Directory.Build.props, the solution platform)', () => {
        expect(chosenClrRefusal({ ...exe, PlatformTarget: 'x86', _UsingDefaultPlatformTarget: '' })).toBe('x86');
    });

    it('refuses x86 from a RuntimeIdentifier the user set (win-x86)', () => {
        expect(chosenClrRefusal({ ...exe, PlatformTarget: 'x86', _UsingDefaultRuntimeIdentifier: '' })).toBe('x86');
    });

    it('refuses Prefer32Bit on Any CPU, set or the SDK\'s default PlatformTarget', () => {
        expect(chosenClrRefusal({ ...exe, PlatformTarget: 'AnyCPU', Prefer32Bit: 'true', _UsingDefaultPlatformTarget: '' })).toBe('prefer32');
        expect(chosenClrRefusal({ ...exe, PlatformTarget: 'x86', Prefer32Bit: 'true' })).toBe('prefer32');
    });

    it('leaves the SDK\'s own x86 (decided in the build: F5 builds it for x64), x64, and libraries alone', () => {
        expect(chosenClrRefusal({ ...exe, PlatformTarget: 'x86' })).toBeUndefined();
        expect(chosenClrRefusal({ ...exe, PlatformTarget: 'x64', Prefer32Bit: 'true', _UsingDefaultPlatformTarget: '' })).toBeUndefined();
        expect(chosenClrRefusal({ ...exe, OutputType: 'Library', PlatformTarget: 'x86', _UsingDefaultPlatformTarget: '' })).toBeUndefined();
        expect(chosenClrRefusal({})).toBeUndefined();
    });
});

describe('ClrStartupProvider before the build (F5 on a process the debugger cannot debug: no session, no debugger error)', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clr-before-')); showErrorMessage.mockClear(); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
    const folder = () => (({
        uri: { fsPath: dir },
        name: 'w',
        index: 0
    }) as any);
    const build = { projectPath: '/s/App/App.csproj', configuration: 'Debug', framework: 'net48' };
    const startup = { name: 'Startup', type: 'clr', request: 'launch', program: '/s/App/bin/Debug/net48/App.exe', preLaunchTask: 'StartupPreBuild' };
    const provider = (evaluate: Mock, platform: NodeJS.Platform = 'win32') =>
        new ClrStartupProvider({ startupBuild: () => build, evaluate, platform, host: () => 'x64' });

    it('evaluates the startup project and stops with our message, before the pre-launch build', async () => {
        const evaluate = vi.fn(async () => 'x86' as const);
        await expect(provider(evaluate).resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...startup })).resolves.toBeUndefined();
        expect(evaluate).toHaveBeenCalledWith(build);
        expect(showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^App\.exe runs as a 32-bit \(x86\) process/));
    });

    it('starts what the evaluation lets through, and when it fails (the debug adapter tracker is the fallback)', async () => {
        await expect(provider(vi.fn(async () => undefined)).resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...startup })).resolves.toEqual(startup);
        await expect(provider(vi.fn(async () => { throw new Error('msbuild'); })).resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...startup })).resolves.toEqual(startup);
        expect(showErrorMessage).not.toHaveBeenCalled();
    });

    it('leaves Ctrl+F5, the x64 build, other systems and configurations it cannot place alone', async () => {
        const evaluate = vi.fn(async () => 'x86' as const);
        const configs = [
            { ...startup, noDebug: true },
            { ...startup, program: '/s/App/bin/Debug/net48/win-x64/App.exe' },
            { ...startup, preLaunchTask: 'my build' },
            { ...startup, request: 'attach' },
        ];
        for (const config of configs) {
            await expect(provider(evaluate).resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...config })).resolves.toEqual(config);
        }
        await expect(provider(evaluate, 'linux').resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...startup })).resolves.toEqual(startup);
        expect(evaluate).not.toHaveBeenCalled();
        expect(showErrorMessage).not.toHaveBeenCalled();
    });

    it('reads the program itself when nothing builds it before the start (Debug > Start New Instance built it already)', async () => {
        const program = path.join(dir, 'App.exe');
        fs.writeFileSync(program, peImage(I386, ILONLY | REQUIRED32 | PREFERRED32));
        const evaluate = vi.fn();
        const config = { name: 'App', type: 'clr', request: 'launch', program };
        await expect(provider(evaluate).resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...config })).resolves.toBeUndefined();
        expect(showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^App\.exe is built for Any CPU with Prefer32Bit/));
        fs.writeFileSync(program, peImage(I386, ILONLY));
        await expect(provider(evaluate).resolveDebugConfigurationWithSubstitutedVariables(folder(), { ...config })).resolves.toEqual(config);
        expect(evaluate).not.toHaveBeenCalled();
    });
});
