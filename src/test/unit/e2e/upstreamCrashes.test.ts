/**
 * src/test/e2e/upstream-crashes.mjs: tells a known crash of a tool under us (here dotnet watch) from any other failure, so a check can
 * report it as a known upstream crash instead of failing, and still fails on everything else. The module is ESM: it runs in node.
 */
import { execFileSync } from 'child_process';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/upstream-crashes.mjs')).href;

function knownWatchCrash(output: string): { name: string; entry: string } | null {
    const script = `import { knownWatchCrash } from ${JSON.stringify(moduleUrl)};
process.stdout.write(JSON.stringify(knownWatchCrash(${JSON.stringify(output)}) ?? null));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
}

// dotnet watch's output on Windows CI (run 51434298936, SDK 10.0.405), shortened, and our terminal's line after it
const CRASH = [
    'dotnet watch ⌚ File added: D:\\a\\_temp\\shinobi-pw-x\\Contoso\\src\\Shop.Web\\wwwroot\\late.txt',
    'dotnet watch ❌ An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158',
    '   at Microsoft.CodeAnalysis.Contract.Fail(String message, Int32 lineNumber, String filePath)',
    '   at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(IEnumerable`1 changedFiles, CancellationToken cancellationToken)',
    '   at Microsoft.DotNet.Watch.HotReloadDotNetWatcher.WatchAsync(CancellationToken shutdownCancellationToken)',
    '',
    'dotnet watch exited with code 1. Press any key to close the terminal.',
].join('\r\n');

describe('e2e upstream-crashes.mjs: knownWatchCrash', () => {
    it('names the dotnet watch crash on an added file and its roadmap entry', () => {
        const crash = knownWatchCrash(CRASH);
        expect(crash?.name).toMatch(/HotReloadMSBuildWorkspace/);
        expect(crash?.entry).toMatch(/Upstream fixes we can contribute/);
    });

    it('finds it when the terminal wrapped its long lines', () => {
        const wrapped = CRASH.replace('HotReloadMSBuildWorkspace.cs line 158', 'HotReloadMSBuildWork\nspace.cs line 158')
            .replace('Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync', 'Api.HotReloadMSBuildWorkspace.Update\nFileContentAsync');
        expect(knownWatchCrash(wrapped)).not.toBeNull();
    });

    it('is not the known crash while dotnet watch still runs (no exit line)', () => {
        expect(knownWatchCrash(CRASH.replace(/dotnet watch exited with code 1.*$/, ''))).toBeNull();
    });

    it('is not the known crash for another exception', () => {
        expect(knownWatchCrash(CRASH.replace(/Unexpected true - file HotReloadMSBuildWorkspace\.cs line 158/, 'Unexpected false - file Other.cs line 9')
            .replace(/HotReloadMSBuildWorkspace\.UpdateFileContentAsync/, 'Other.Run'))).toBeNull();
        expect(knownWatchCrash('System.Collections.Generic.KeyNotFoundException: The given key \'1021\' was not present in the dictionary.\n'
            + 'dotnet watch exited with code 1. Press any key to close the terminal.')).toBeNull();
    });

    it('is not the known crash for the same assertion in another method', () => {
        expect(knownWatchCrash(CRASH.replace('UpdateFileContentAsync', 'UpdateProjectGraphAsync'))).toBeNull();
    });

    it('is nothing for empty output', () => {
        expect(knownWatchCrash('')).toBeNull();
    });
});
