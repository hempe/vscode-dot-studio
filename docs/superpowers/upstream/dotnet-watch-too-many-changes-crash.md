# Draft: dotnet watch crashes on a file added to wwwroot ("Unexpected true - file HotReloadMSBuildWorkspace.cs line 158")

Not posted (upstream problems stay on our list until 2.0; docs/roadmap.md, "Upstream fixes we can contribute"). Where it would go:
dotnet/sdk (dotnet watch passes the change) and dotnet/roslyn (the assertion). An open issue with the same stack exists:
[dotnet/sdk#55335](https://github.com/dotnet/sdk/issues/55335) ("'dotnet watch' crashes while being modified by CoPilot", July 2026,
no answer, no repro). The post would be a comment there with the repro and the cause below, and then the pull request.

## What happens

`dotnet watch` of SDK 10.0.405 (Windows, GitHub's `windows-latest` runner) on an ASP.NET Core app (Shop.Web of our sample,
`scripts/screenshots/sample`) ends with exit code 1, and the app with it:

```
dotnet watch ⚠ The file watcher observing '...\Shop.Web\' encountered an error: Too many changes at once in directory: ...\Shop.Web\.
...
dotnet watch ⌚ File added: ...\Shop.Web\wwwroot\late.txt
dotnet watch ❌ An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158
   at Microsoft.CodeAnalysis.Contract.Fail(String message, Int32 lineNumber, String filePath)
   at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(IEnumerable`1 changedFiles, CancellationToken cancellationToken)
   at Microsoft.DotNet.Watch.ManagedCodeWorkspace.UpdateFileContentAsync(IReadOnlyList`1 changedFiles, CancellationToken cancellationToken)
   at Microsoft.DotNet.Watch.HotReloadDotNetWatcher.<>c__DisplayClass13_3.<<WatchAsync>g__CaptureChangedFilesSnapshot|8>d.MoveNext()
--- End of stack trace from previous location ---
   at Microsoft.DotNet.Watch.HotReloadDotNetWatcher.WatchAsync(CancellationToken shutdownCancellationToken)
   at Microsoft.DotNet.Watch.HotReloadDotNetWatcher.WatchAsync(CancellationToken shutdownCancellationToken)
   at Microsoft.DotNet.Watch.Program.RunAsync()
```

Seen in our CI runs 51406055635 and 51434298936 (`src/test/e2e/check-external-wwwroot.mjs`). The same rounds under F5 and under
`dotnet run` pass: the app is fine, only `dotnet watch` dies. A user of ours ([#140](https://github.com/hempe/vscode-dot-studio/issues/140))
saw Visual Studio's Hot Reload crash the same way when a UI build replaced `wwwroot`.

## Repro (what the check does)

1. Start `dotnet watch` on an ASP.NET Core project (any project with `wwwroot`; static web assets on).
2. A "frontend build" replaces `wwwroot`: delete the folder, then move another folder (300 files: `css/site.css`, `js/site.js`,
   `favicon.ico`, `ui/version.txt`, `assets/chunk-<n>.js`) into its place with one rename. Three times: the second right after the
   first, the third 1.5 s later.
3. Write one new file into the new `wwwroot` (`late.txt`).

On Windows the watcher overflows during step 2 ("Too many changes at once"); at step 3 `dotnet watch` reports "File added" and
crashes. On Linux (inotify, SDK 10.0.405 and 10.0.116) it runs on: the moved-in folder is not reported file by file, nothing overflows,
and `late.txt` is reported as "File updated". The check also adds one file to `wwwroot` before the rounds, to see on Windows whether
one added file is enough: it is (see "One added file is enough").

## Cause (read in the sources, tag `v10.0.405` of dotnet/sdk, `main` of dotnet/roslyn)

`HotReloadMSBuildWorkspace.UpdateFileContentAsync` (dotnet/roslyn,
`src/Features/ExternalAccess/HotReload/Api/HotReloadMSBuildWorkspace.cs`) refuses additions:

```csharp
foreach (var (path, change) in changedFiles)
{
    // when a file is added we reevaluate the project:
    Contract.ThrowIfTrue(change == HotReloadFileChangeKind.Add);   // line 158
```

The contract is that `dotnet watch` re-evaluates the projects for an added file instead of passing it here. In dotnet/sdk
(`src/Dotnet.Watch/Watch/HotReload/HotReloadDotNetWatcher.cs`) `AnalyzeFileChanges` keeps it for every added file except one:

```csharp
if (changedFile.Kind is ChangeKind.Add)
{
    if (MatchesStaticWebAssetFilePattern(evaluationResult, filePath, out var staticWebAssetUrl))
    {
        changedFiles[i] = changedFile with { Item = changedFile.Item with { StaticWebAssetRelativeUrl = staticWebAssetUrl } };
    }
    else
    {
        evaluationRequired = true;   // re-evaluate: fine
        return;
    }
}
```

An added static web asset (anything matching a discovery pattern: `wwwroot/**`, scoped CSS) stays an `Add` and needs no
re-evaluation, so `CaptureChangedFilesSnapshot` then calls `workspace.UpdateFileContentAsync(changedFiles, ...)` with it, and
`ManagedCodeWorkspace.UpdateFileContentAsync` hands every change, `Add` included, to Roslyn's workspace: the assertion fires and
`dotnet watch` ends ("An unexpected error occurred"). The same code is on `main` of both repositories today.

The watcher's overflow is not the cause but the circumstance (confirmed on Windows, below): an `Add` survives to this point only when the file is not
in the last evaluation (`evaluationResult.Files`, which turns `Add` into `Update`) and the batch has no build file in it. After a
whole `wwwroot` was swapped, every file in it is new to the evaluation.

## Proposed fix

In dotnet/sdk, `ManagedCodeWorkspace.UpdateFileContentAsync` (or `CaptureChangedFilesSnapshot` before it) passes Roslyn only the
changes Roslyn's workspace can have documents for: drop the `Add` of a file that was kept as a static web asset (it is not a
document of any project; the static asset path applies it), e.g.

```csharp
var solution = await _workspace.UpdateFileContentAsync(
    changedFiles.Where(static f => f.Kind != ChangeKind.Add).Select(static f => (f.Item.FilePath, f.Kind.Convert())),
    cancellationToken);
```

and a test in `test/dotnet-watch.Tests` that adds a file to `wwwroot` of a running web app (the existing static asset tests update
files only). Optionally, in dotnet/roslyn, `UpdateFileContentAsync` skips an `Add` with a log line instead of throwing, so a
caller's slip ends one update, not the whole session.

## One added file is enough (Windows CI run 51439775004, SDK 10.0.405)

The check's watch part writes one file, `wwwroot/early.txt`, into the sample's untouched `wwwroot` 10 s after the app first answers,
before any rounds. `dotnet watch` crashed on it with the same exception, and its output had no "Too many changes at once" before it:

```
XFAIL [dotnet watch] a single file added to wwwroot, before the rounds: dotnet watch crashed on an added file (Roslyn: Unexpected
true in HotReloadMSBuildWorkspace.UpdateFileContentAsync, dotnet/sdk#55335), without "Too many changes at once" before it
```

So the minimal repro is: `dotnet watch` on any web app on Windows, then create a new file in `wwwroot` (a new `.css` or `.js` while
working is enough). In the same run, `dotnet watch` started again then went through the three rounds and `late.txt` without a crash
(`late.txt` reported as "File updated", static asset changes applied): whether an added file comes through as `Add` or as
`Update` depends on how the events fall into a snapshot, so the crash is likely but not certain each time. On Linux both were
reported as updates in our runs.

## Our side

- `check-external-wwwroot.mjs` reports exactly this crash as `XFAIL` (known upstream crash, named, with this entry) and does not
  fail on it; any other end of `dotnet watch` still fails (`src/test/e2e/upstream-crashes.mjs`, unit tested).
- docs/run-and-debug.md (Hot Reload) says what it looks like and that starting `dotnet watch` again is the way back.
- Offering a restart from the terminal when `dotnet watch` ends is a 1.8 item on our side ([#152](https://github.com/hempe/vscode-dot-studio/issues/152)).
