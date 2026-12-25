// After Pack: the host tells where the package went (with Reveal / Copy Path), or why there is none
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mockWindow = vi.hoisted(() => ({ showWarningMessage: vi.fn(), showInformationMessage: vi.fn() }));
const mockCommands = vi.hoisted(() => ({ executeCommand: vi.fn() }));
const mockClipboard = vi.hoisted(() => ({ writeText: vi.fn() }));
vi.mock('vscode', () => ({
    window: mockWindow,
    commands: mockCommands,
    env: { clipboard: mockClipboard },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
}));

const mockBuild = { configuration: 'Release', platform: 'Any CPU' };
vi.mock('../../../../services/build/activeBuild', () => ({ activeProjectBuild: () => mockBuild }));

// `dotnet msbuild -getProperty:PackageOutputPath`: answered by the test, by default with the SDK's default for Release (plain text)
const sdkDefault = () => ({ stdout: 'bin\\Release/\n' });
const mockMsbuild: { answer: (args: string[]) => { stdout: string } | Error; calls: string[][] } = { answer: sdkDefault, calls: [] };
vi.mock('child_process', () => ({
    execFile: (_file: string, args: string[], _options: unknown, callback: (error: Error | null, result?: unknown) => void) => {
        mockMsbuild.calls.push(args);
        const result = mockMsbuild.answer(args);
        if (result instanceof Error) {
            callback(result);
        } else {
            callback(null, result);
        }
    },
}));

import { packStarted, reportPacked } from '../../../../services/build/pack';

describe('reportPacked', () => {
    let dir: string;
    let project: string;
    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-packed-')));
        project = path.join(dir, 'Lib.csproj');
        fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />');
        mockMsbuild.calls = [];
        mockMsbuild.answer = sdkDefault;
        mockBuild.platform = 'Any CPU';
        mockWindow.showWarningMessage.mockReset();
        mockWindow.showInformationMessage.mockReset();
        mockCommands.executeCommand.mockReset();
        mockClipboard.writeText.mockReset();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const writePackage = (folder: string, name: string) => {
        fs.mkdirSync(folder, { recursive: true });
        const file = path.join(folder, name);
        fs.writeFileSync(file, '');
        return file;
    };

    // With a single -getProperty MSBuild prints the bare value, not JSON
    it('names the package written to the PackageOutputPath of the project', async () => {
        mockMsbuild.answer = () => ({ stdout: 'artifacts/\n' });
        packStarted(project);
        writePackage(path.join(dir, 'artifacts'), 'Lib.1.0.0.nupkg');

        await reportPacked(project);

        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith(
            `Packed Lib.1.0.0.nupkg into ${path.join(dir, 'artifacts')}`, 'Reveal in Explorer', 'Copy Path');
        expect(mockMsbuild.calls[0]).toEqual(expect.arrayContaining(['-getProperty:PackageOutputPath', '-property:Configuration=Release']));
    });

    it('asks for the PackageOutputPath of the active platform when it is not Any CPU', async () => {
        mockBuild.platform = 'x64';
        await reportPacked(project);
        expect(mockMsbuild.calls[0]).toContain('-property:Platform=x64');
    });

    it('finds the package of a non-Any CPU platform in the folder MSBuild names, also with the SDK\'s backslash (bin\\x64/Release/)', async () => {
        mockBuild.platform = 'x64';
        mockMsbuild.answer = () => ({ stdout: 'bin\\x64/Release/\n' });
        packStarted(project);
        writePackage(path.join(dir, 'bin', 'x64', 'Release'), 'Lib.1.0.0.nupkg');

        await reportPacked(project);

        expect(mockWindow.showWarningMessage).not.toHaveBeenCalled();
        expect(mockWindow.showInformationMessage.mock.calls[0][0]).toBe(`Packed Lib.1.0.0.nupkg into ${path.join(dir, 'bin', 'x64', 'Release')}`);
    });

    it('reads the value after any lines MSBuild prints before it', async () => {
        mockMsbuild.answer = () => ({ stdout: 'MSBuild version 17.0\r\nout/pkgs\r\n' });
        packStarted(project);
        writePackage(path.join(dir, 'out', 'pkgs'), 'Lib.1.0.0.nupkg');

        await reportPacked(project);

        expect(mockWindow.showInformationMessage.mock.calls[0][0]).toBe(`Packed Lib.1.0.0.nupkg into ${path.join(dir, 'out', 'pkgs')}`);
    });

    it('falls back to bin/<platform>/<configuration> for a non-Any CPU platform when MSBuild cannot tell', async () => {
        mockBuild.platform = 'x64';
        mockMsbuild.answer = () => new Error('dotnet not found');
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        packStarted(project);
        writePackage(path.join(dir, 'bin', 'x64', 'Release'), 'Lib.1.0.0.nupkg');

        await reportPacked(project);

        expect(mockWindow.showInformationMessage.mock.calls[0][0]).toBe(`Packed Lib.1.0.0.nupkg into ${path.join(dir, 'bin', 'x64', 'Release')}`);
    });

    it('looks in bin/<configuration> when MSBuild cannot tell the PackageOutputPath', async () => {
        mockMsbuild.answer = () => new Error('dotnet not found');
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        packStarted(project);
        writePackage(path.join(dir, 'bin', 'Release'), 'Lib.2.0.0.nupkg');

        await reportPacked(project);

        expect(mockWindow.showInformationMessage.mock.calls[0][0]).toBe(`Packed Lib.2.0.0.nupkg into ${path.join(dir, 'bin', 'Release')}`);
    });

    it('warns that the project may not be packable when Pack wrote no package', async () => {
        await reportPacked(project);

        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith(
            `Pack Lib wrote no package to ${path.join(dir, 'bin', 'Release')}. Is the project packable (<IsPackable>false</IsPackable>)?`);
        expect(mockWindow.showInformationMessage).not.toHaveBeenCalled();
    });

    it('does not report a package left over from an earlier Pack', async () => {
        const old = writePackage(path.join(dir, 'bin', 'Release'), 'Lib.0.1.0.nupkg');
        fs.utimesSync(old, 1000, 1000);
        packStarted(project);

        await reportPacked(project);

        expect(mockWindow.showWarningMessage).toHaveBeenCalled();
    });

    it('reveals the package in the file explorer when asked', async () => {
        packStarted(project);
        const file = writePackage(path.join(dir, 'bin', 'Release'), 'Lib.1.0.0.nupkg');
        mockWindow.showInformationMessage.mockResolvedValue('Reveal in Explorer');

        await reportPacked(project);

        expect(mockCommands.executeCommand).toHaveBeenCalledWith('revealFileInOS', { fsPath: file });
        expect(mockClipboard.writeText).not.toHaveBeenCalled();
    });

    it('copies the path of the package when asked', async () => {
        packStarted(project);
        const file = writePackage(path.join(dir, 'bin', 'Release'), 'Lib.1.0.0.nupkg');
        mockWindow.showInformationMessage.mockResolvedValue('Copy Path');

        await reportPacked(project);

        expect(mockClipboard.writeText).toHaveBeenCalledWith(file);
        expect(mockCommands.executeCommand).not.toHaveBeenCalled();
    });

    it('copies the path as Windows writes it, the drive letter in upper case (VS Code gives c:\\...; #65)', async () => {
        const windowsPath = (await import('../../../../core/windowsPath'));
        vi.spyOn(windowsPath, 'upperCaseDrive').mockImplementation(filePath => `spelled as Windows does: ${filePath}`);
        packStarted(project);
        const file = writePackage(path.join(dir, 'bin', 'Release'), 'Lib.1.0.0.nupkg');
        mockWindow.showInformationMessage.mockResolvedValue('Copy Path');

        await reportPacked(project);

        expect(mockClipboard.writeText).toHaveBeenCalledWith(`spelled as Windows does: ${file}`);
    });

    it('does nothing more when the message is closed', async () => {
        packStarted(project);
        writePackage(path.join(dir, 'bin', 'Release'), 'Lib.1.0.0.nupkg');
        mockWindow.showInformationMessage.mockResolvedValue(undefined);

        await reportPacked(project);

        expect(mockCommands.executeCommand).not.toHaveBeenCalled();
        expect(mockClipboard.writeText).not.toHaveBeenCalled();
    });
});
