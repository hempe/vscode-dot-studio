// F5 on a .NET Framework app the SDK builds for x86 by itself (#134): built and debugged for x64 in a folder of its own
const execFileMock = vi.fn();
vi.mock('child_process', () => ({
    execFile: (...args: unknown[]) => execFileMock(...args),
}));

import { describe, expect, it, vi } from "vitest";

import * as path from 'path';
import {
    STARTUP_PREBUILD_NO_DEBUG, X64_DEBUG_PROPERTIES, isOwnX64Folder, isX64DebugProgram, needsX64DebugBuild, normalProgramOf, parseGetProperty,
    withoutDebuggingStartup, x64DebugTargetPath,
} from '../../../../../services/debug/launch/x64Debug';

/** What MSBuild evaluates on Windows for an SDK-style net48 exe without PlatformTarget whose packages bring native files */
const SDK_X86 = {
    OutputType: 'Exe', PlatformTarget: 'x86', Prefer32Bit: 'false', _UsingDefaultPlatformTarget: 'true', _UsingDefaultRuntimeIdentifier: 'true',
};

describe('needsX64DebugBuild', () => {
    it('builds an exe the SDK made x86 by itself (packages with native files) for x64', () => {
        expect(needsX64DebugBuild(SDK_X86)).toBe(true);
        expect(needsX64DebugBuild({ ...SDK_X86, OutputType: 'WinExe' })).toBe(true);
    });

    it('leaves an exe the SDK left Any CPU (runs as x64 already) and an x64 one', () => {
        expect(needsX64DebugBuild({ ...SDK_X86, PlatformTarget: 'AnyCPU' })).toBe(false);
        expect(needsX64DebugBuild({ ...SDK_X86, PlatformTarget: 'x64', _UsingDefaultPlatformTarget: '' })).toBe(false);
    });

    it('leaves what the user chose: PlatformTarget x86 (project, Directory.Build.props, Platform x86), a RuntimeIdentifier, Prefer32Bit', () => {
        expect(needsX64DebugBuild({ ...SDK_X86, _UsingDefaultPlatformTarget: '' })).toBe(false);
        expect(needsX64DebugBuild({ ...SDK_X86, _UsingDefaultRuntimeIdentifier: '' })).toBe(false);
        expect(needsX64DebugBuild({ ...SDK_X86, Prefer32Bit: 'true' })).toBe(false);
    });

    it('leaves libraries and incomplete evaluations', () => {
        expect(needsX64DebugBuild({ ...SDK_X86, OutputType: 'Library' })).toBe(false);
        expect(needsX64DebugBuild({})).toBe(false);
    });
});

describe('the x64 program', () => {
    it('has a folder of its own: win-x64 below the normal output', () => {
        const normal = path.resolve('/repo/App/bin/Debug/net48/App.exe');
        expect(isOwnX64Folder(normal, path.resolve('/repo/App/bin/Debug/net48/win-x64/App.exe'))).toBe(true);
        // AppendRuntimeIdentifierToOutputPath false: the same folder, the builds would mix
        expect(isOwnX64Folder(normal, normal)).toBe(false);
    });

    it('is recognised in launch.json and leads back to the normal program', () => {
        expect(isX64DebugProgram('${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe')).toBe(true);
        expect(isX64DebugProgram('C:\\repo\\App\\bin\\Debug\\net48\\win-x64\\App.exe')).toBe(true);
        expect(isX64DebugProgram('${workspaceFolder}/App/bin/Debug/net48/App.exe')).toBe(false);
        expect(normalProgramOf('${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe')).toBe('${workspaceFolder}/App/bin/Debug/net48/App.exe');
        expect(normalProgramOf('C:\\repo\\App\\bin\\Debug\\net48\\win-x64\\App.exe')).toBe('C:\\repo\\App\\bin\\Debug\\net48\\App.exe');
    });
});

describe('withoutDebuggingStartup (Ctrl+F5 stays as it was)', () => {
    const startup = { name: 'Startup', type: 'clr', program: '${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe', preLaunchTask: 'StartupPreBuild' };

    it('starts the normal program after the normal build', () => {
        expect(withoutDebuggingStartup({ ...startup, noDebug: true }, true)).toEqual({
            ...startup, noDebug: true, program: '${workspaceFolder}/App/bin/Debug/net48/App.exe', preLaunchTask: STARTUP_PREBUILD_NO_DEBUG,
        });
    });

    it('leaves F5, a configuration without the x64 build and one without the task alone', () => {
        expect(withoutDebuggingStartup(startup, true)).toBeUndefined();
        expect(withoutDebuggingStartup({ ...startup, noDebug: true, program: '${workspaceFolder}/App/bin/Debug/net48/App.exe' }, true)).toBeUndefined();
        expect(withoutDebuggingStartup({ ...startup, noDebug: true }, false)).toBeUndefined();
        expect(withoutDebuggingStartup({ ...startup, noDebug: true, preLaunchTask: 'my build' }, true)).toBeUndefined();
    });
});

describe('parseGetProperty', () => {
    it('reads one property (its value) and several (JSON)', () => {
        expect(parseGetProperty('C:\\App\\bin\\App.exe\r\n', ['TargetPath'])).toEqual({ TargetPath: 'C:\\App\\bin\\App.exe' });
        expect(parseGetProperty('{\n  "Properties": {\n    "OutputType": "Exe",\n    "PlatformTarget": "x86"\n  }\n}\n', ['OutputType', 'PlatformTarget', 'Prefer32Bit']))
            .toEqual({ OutputType: 'Exe', PlatformTarget: 'x86', Prefer32Bit: '' });
        expect(parseGetProperty('error MSB1009', ['A', 'B'])).toEqual({});
    });
});

describe('x64DebugTargetPath', () => {
    const project = path.resolve('/repo/App/App.csproj');
    const normal = path.resolve('/repo/App/bin/Debug/net48/App.exe');
    const x64 = path.resolve('/repo/App/bin/Debug/net48/win-x64/App.exe');
    const answer = (rule: Record<string, string>, x64Path = x64) => {
        execFileMock.mockReset();
        execFileMock.mockImplementation((_file: string, args: string[], _options: unknown, callback: (error: unknown, result: { stdout: string; stderr: string }) => void) => {
            const stdout = args.includes('-restore')
                ? JSON.stringify({ Properties: { ...rule, TargetPath: normal } })
                : `${x64Path}\n`;
            callback(null, { stdout, stderr: '' });
        });
    };

    it('evaluates the SDK\'s choice after ResolvePackageAssets, then the x64 build\'s TargetPath', async () => {
        answer(SDK_X86);
        expect(await x64DebugTargetPath(project, 'Debug', 'net48')).toBe(x64);
        const [rule, path64] = execFileMock.mock.calls.map(call => call[1] as string[]);
        expect(rule).toEqual(expect.arrayContaining(['msbuild', project, '-restore', '-target:ResolvePackageAssets', '-getProperty:_UsingDefaultPlatformTarget',
            '-property:Configuration=Debug', '-property:TargetFramework=net48']));
        expect(rule).not.toEqual(expect.arrayContaining([...X64_DEBUG_PROPERTIES]));
        expect(path64).toEqual(expect.arrayContaining(['-getProperty:TargetPath', ...X64_DEBUG_PROPERTIES, '-property:Configuration=Debug']));
    });

    it('is undefined for what it leaves, without a second evaluation', async () => {
        answer({ ...SDK_X86, _UsingDefaultPlatformTarget: '' });
        expect(await x64DebugTargetPath(project, 'Debug', 'net48', 'x86')).toBeUndefined();
        expect(execFileMock).toHaveBeenCalledTimes(1);
        expect(execFileMock.mock.calls[0][1]).toContain('-property:Platform=x86');
    });

    it('is undefined when the x64 build would share the normal folder, or MSBuild fails', async () => {
        answer(SDK_X86, normal);
        expect(await x64DebugTargetPath(project, 'Debug', 'net48')).toBeUndefined();
        execFileMock.mockReset();
        execFileMock.mockImplementation((_file: string, _args: string[], _options: unknown, callback: (error: unknown) => void) => callback(new Error('dotnet not found')));
        expect(await x64DebugTargetPath(project, 'Debug', 'net48')).toBeUndefined();
    });
});
