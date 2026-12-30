import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isAddedFileCrash, readWatchEnd } from '../../../../../services/debug/hotReload/watchEnd';

/** dotnet watch's output when it crashed on a file added to wwwroot (Windows CI, SDK 10.0.405; dotnet/sdk#55335) */
const ADDED_FILE_CRASH = [
    'dotnet watch ⌚ File added: D:\\a\\Shop.Web\\wwwroot\\late.txt',
    'dotnet watch ❌ An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158',
    '   at Microsoft.CodeAnalysis.Contract.Fail(String message, Int32 lineNumber, String filePath)',
    '   at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(IEnumerable`1 changedFiles, CancellationToken cancellationToken)',
    '   at Microsoft.DotNet.Watch.ManagedCodeWorkspace.UpdateFileContentAsync(IReadOnlyList`1 changedFiles, CancellationToken cancellationToken)',
    '   at Microsoft.DotNet.Watch.Program.RunAsync()',
    '',
].join('\r\n');

describe('watchEnd (#152: how a run of dotnet watch ended)', () => {
    describe('isAddedFileCrash', () => {
        it('recognises dotnet watch\'s crash on a file added under wwwroot', () => {
            expect(isAddedFileCrash(ADDED_FILE_CRASH)).toBe(true);
        });

        it('also when the line was wrapped or has another line number (another SDK build)', () => {
            const wrapped = ADDED_FILE_CRASH.replace('HotReloadMSBuildWorkspace.cs line 158', 'HotReloadMSBuil\ndWorkspace.cs line\n 171');
            expect(isAddedFileCrash(wrapped)).toBe(true);
        });

        it.each([
            ['nothing', ''],
            ['another crash of dotnet watch (dotnet/sdk#57358)', 'dotnet watch ❌ An unexpected error occurred: System.Collections.Generic.KeyNotFoundException: The given key \'1021\' was not present in the dictionary.'],
            ['no SDK for global.json', 'A compatible .NET SDK was not found.\nRequested SDK version: 99.0.100'],
            ['the same assertion elsewhere in Roslyn', 'System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158\n   at Microsoft.CodeAnalysis.Other.Method()'],
            ['only the method in a stack', 'at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(...)'],
        ])('other ends are not it: %s', (_name, stderr) => {
            expect(isAddedFileCrash(stderr)).toBe(false);
        });
    });

    describe('readWatchEnd', () => {
        let runFolder: string;
        beforeEach(() => { runFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-watch-end-')); });
        afterEach(() => { fs.rmSync(runFolder, { recursive: true, force: true }); });

        it('nothing while it runs, after a normal end or a stop (no exit file)', () => {
            fs.writeFileSync(path.join(runFolder, 'stderr.txt'), 'some output');
            expect(readWatchEnd(runFolder)).toBeUndefined();
        });

        it('the exit code and the copy of stderr', () => {
            fs.writeFileSync(path.join(runFolder, 'stderr.txt'), ADDED_FILE_CRASH);
            fs.writeFileSync(path.join(runFolder, 'exit'), '1');
            expect(readWatchEnd(runFolder)).toEqual({ code: 1, stderr: ADDED_FILE_CRASH });
        });

        it('a negative code (Windows) and no copy of stderr', () => {
            fs.writeFileSync(path.join(runFolder, 'exit'), '-2147450725\n');
            expect(readWatchEnd(runFolder)).toEqual({ code: -2147450725, stderr: '' });
        });

        it('an empty or unreadable exit file is no end yet', () => {
            fs.writeFileSync(path.join(runFolder, 'exit'), '');
            expect(readWatchEnd(runFolder)).toBeUndefined();
            fs.writeFileSync(path.join(runFolder, 'exit'), 'x');
            expect(readWatchEnd(runFolder)).toBeUndefined();
            expect(readWatchEnd(path.join(runFolder, 'gone'))).toBeUndefined();
        });
    });
});
