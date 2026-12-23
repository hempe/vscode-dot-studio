const stopDebugging = jest.fn(() => Promise.resolve());
const showErrorMessage = jest.fn();
jest.mock('vscode', () => ({
    debug: { stopDebugging: (...args: unknown[]) => stopDebugging(...(args as [])) },
    window: { showErrorMessage: (...args: unknown[]) => showErrorMessage(...(args as [])) },
}), { virtual: true });

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    ClrArchitectureTrackerFactory, clrDebugRefusal, clrDebugRefusalFor, clrDebugRefusalMessage, readClrImageKind, windowsArchitecture,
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
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const session = (configuration: Record<string, unknown>) => ({ configuration }) as any;
    const exe = (name: string, image: Buffer) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, image);
        return file;
    };

    it('stops a 32-bit program with the message instead of the debugger\'s', () => {
        const program = exe('App.exe', peImage(I386, ILONLY | REQUIRED32 | PREFERRED32));
        const target = session({ type: 'clr', request: 'launch', program });
        new ClrArchitectureTrackerFactory().createDebugAdapterTracker(target);
        expect(stopDebugging).toHaveBeenCalledWith(target);
        expect(showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^App\.exe is built for Any CPU with Prefer32Bit/));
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
