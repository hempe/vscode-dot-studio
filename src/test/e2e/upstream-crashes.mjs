// Known crashes of tools under us (docs/roadmap.md, "Upstream fixes we can contribute"): a check that meets exactly one of them reports
// it (XFAIL, named, with its entry) instead of failing; any other failure still fails. No imports: unit tested on its own
// (src/test/unit/e2e/upstreamCrashes.test.ts).

const ENTRY = 'docs/roadmap.md, "Upstream fixes we can contribute": dotnet watch crashes on a file added to wwwroot'
    + ' (docs/superpowers/upstream/dotnet-watch-too-many-changes-crash.md)';

/**
 * dotnet watch (SDK 10.0.4xx) ended with Roslyn's assertion that no file was added
 * (`InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line N` in
 * `HotReloadMSBuildWorkspace.UpdateFileContentAsync`, dotnet/sdk#55335), and our terminal said it exited. `output` is the terminal's
 * text; its long lines may be wrapped, so whitespace is left out before matching. Returns { name, entry } or null.
 */
export function knownWatchCrash(output) {
    const text = String(output ?? '').replace(/\s+/g, '');
    const crashed = /InvalidOperationException:Unexpectedtrue-fileHotReloadMSBuildWorkspace\.csline\d+/.test(text)
        && text.includes('HotReloadMSBuildWorkspace.UpdateFileContentAsync');
    const exited = /dotnetwatchexitedwithcode-?\d+/.test(text);
    if (!crashed || !exited) return null;
    return { name: 'Crash of dotnet watch on an added file (Roslyn: Unexpected true in HotReloadMSBuildWorkspace.UpdateFileContentAsync, dotnet/sdk#55335)', entry: ENTRY };
}
