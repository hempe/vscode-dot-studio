# Probe: SharpDbg or clrdbg instead of netcoredbg (2.1), 2027-01-01

Branch `probe/2.1-sharpdbg` (from `origin/2.0`), a probe: never merged. Agent `sharpdbg`, Linux x64, Xvfb `:85`.

**Question.** Can SharpDbg (MattParkerDev/sharpdbg) or clrdbg (JaneySprings/clrdbg, DotRush's fork of it) replace Samsung's netcoredbg
for users without Microsoft's vsdbg (VSCodium / Open VSX, `muhammad-sammy.csharp`)? netcoredbg's gaps are issue #165.

**Answer: yes, both can, and the way in is small.** Both close every #165 gap that is the adapter's (hit counts, logpoints, string
members, `Nullable<T>` members, `[DebuggerDisplay]`, `[DebuggerTypeProxy]`, lambdas/LINQ/interpolation in Watch, Set Next Statement, a
clean "all exceptions" stop list), keep what netcoredbg already does (breakpoints in `.cs`, `.cshtml` and `.razor`, stepping, conditional
breakpoints, exception filters with conditions, exception message, Attach), and ran without a crash or hang here. The Open VSX C#
extension already starts another adapter when a `coreclr` configuration has `pipeTransport.debuggerPath`: no debug type of our own is
needed. **Recommendation: clrdbg** (details below).

Four adapter bugs turned up and each has a fix with a test and a before/after proof (section "Upstream: issue + PR"): clrdbg reads the
C# extension's `pipeTransport` as its own relay mode (F5 hangs; one line), and SharpDbg hangs a program started in VS Code's terminal,
sends no `terminated` after `terminate` (Stop needs two clicks, an MTP Debug Test never ends) and hides that its exception filters take
conditions. With clrdbg's one-line fix our chain's debug chapters pass as with netcoredbg; with SharpDbg's fixes they do too.

## In VS Code, in short

All runs: Code - OSS 1.138, `muhammad-sammy.csharp` 11.10.5, our extension from this branch, the adapter swapped by
`shinobi.probe.debugAdapter` (`PW_DEBUG_ADAPTER`); net10.0 apps (the chain's `appFramework()` with the Open VSX extension here).

| Run | netcoredbg | SharpDbg | clrdbg (patched, see Integration) |
|---|---|---|---|
| Chain chapter 7 (F5 web with launch profile, Start New Instance, Attach to Process, startup profiles, Exception Settings window; 150 assertions) | 139 passed, 0 failed | 133 passed, 3 failed: 7.15 hang (`integratedTerminal`, fix 2), 7.32 a follow-on of it, 7.21 a toast in a capture. **With fixes 2+3: 140 passed, 1 failed** (7.72, an unrelated process of another agent in the Attach picker) | 139 passed, 0 failed |
| Chain chapter 6 up to 6.29 (Debug Test: MTP from the gutter, VSTest theory, Solution Explorer Debug Tests on project, folder, file, solution) | 152 passed, 0 failed (401 s) | 149 passed, 3 failed (1,597 s): VSTest works; **MTP stops at the breakpoint, but after Continue the session never ends** (6.21, 6.27; the `terminate` bug, fix 3). **With fixes 2+3: 152 passed, 0 failed (454 s)** | 152 passed, 0 failed (398 s) |
| S-sharpdbg-probe (the #165 gaps in the editor) | 16 passed, 9 failed: no `[DebuggerDisplay]`/`[DebuggerTypeProxy]`, `text.Length`, `maybe.Value`, LINQ fail; hit count ignored | 23 passed, 2 failed (the tour's REPL read-out of `$"..."` and its logpoint typing) | 22 passed, 3 failed (same two + the LINQ read-out, which works over DAP) |
| S-exceptions-netcoredbg (Exception Settings window, filters, conditions; its netcoredbg expectations kept, labels adapted) | (its own lane) | fixed build (2+3+4): 51 passed, 4 failed, all expected differences: User-Unhandled is on by default (2 in .2, 1 in .10: the tour expects netcoredbg's off) and Edit Condition... is offered (.10, fix 4 working) | 51 passed, 4 failed, the same four (clrdbg also defaults User-Unhandled on and offers Edit Condition...) |
| S-debug-console-open-vsx (where the console goes; netcoredbg expectations) | (its own lane) | fixed build (2+3+4): 43 passed, 7 failed, all expected differences: `integratedTerminal` and `externalTerminal` honoured (the app in a VS Code terminal / the external terminal, not redirected) where the tour expects netcoredbg's Debug Console. Before fix 2's refinement: 37/13, `externalTerminal` never started the app (.3) | 43 passed, 7 failed, the same seven expected differences |
| Unpatched clrdbg 18.3.0 | | | **F5 never stops** (S-sharpdbg-probe: 3 passed, 28 failed): it reads the C# extension's `pipeTransport` as its own relay mode |


## Feature table

works / partly / no. Same result on net10.0 and net11.0 unless a cell says otherwise. "DAP" = the checklist; "VS Code" = seen in the
editor (S-sharpdbg-probe side tour, chain chapter 7).

Legend: **works**, **partly**, **no**. netcoredbg = 3.2.0-1 (what `muhammad-sammy.csharp` 11.10.5 ships); SharpDbg = `c4a7c53`;
clrdbg = `546ecd1` (+ the one-line `pipeTransport` patch for the VS Code runs, see "Integration"). "VS Code" = also seen in the editor.

| Feature | netcoredbg | SharpDbg | clrdbg | Notes |
|---|---|---|---|---|
| F5 to a breakpoint, console app | works | works | works | VS Code: all three (S-sharpdbg-probe.1) |
| F5 to a breakpoint, ASP.NET Core (`IndexModel.OnGet`) | works | works | works | VS Code: chapter 7.60 (F5 Shop.Web, launch profile, port) and 7.15 (Start New Instance, breakpoint in `Quote.For`, inline values) |
| Breakpoint in a `.cshtml` (Razor Pages, `#line` mapping) | works | works | works | stop in `Pages/Index.cshtml:4`, frame `Pages_Index.ExecuteAsync` |
| Breakpoint in a `.razor` (Blazor Server) | works | works | works | stop in `Weather.razor:51` (`@code`), on a real HTTP request |
| Step into / over / out, also across `await` | works | works | works | SharpDbg names async frames `Main(string[] args)`, the others `MoveNext()` |
| Locals, hover | works | works | works | clrdbg writes the type into the name (`count [int]`, like vsdbg); our inline values strip it (1.5) |
| `Nullable<T>`: value | works | works | works | `maybe = 5`, `none = null`; not expandable in any of them, as in Visual Studio |
| `Nullable<T>` members (`maybe.Value`, `none.HasValue`) | **no** | works | works | netcoredbg: "The name 'maybe.Value' does not exist"; VS Code: same |
| A string's members (`text.Length`) | **partly** | works | works | netcoredbg: properties fail ("The name 'text.Length' does not exist"), methods work (`text.ToUpper()`); VS Code: same |
| Statics | works | works | works | all three: a "Static members" node under an object, and `Counter.Instances` in Watch. No "Statics" scope in any (Visual Studio has none either). #165's "no statics" is not true of netcoredbg 3.2 |
| `[DebuggerDisplay]` | **no** | works | works | `order = Order 42 (4 lines)`; netcoredbg `{Probe.Order}`; VS Code: same |
| `[DebuggerTypeProxy]`, collections as items | **no** | works | works | proxy members + "Raw View"; `List<int>` as `[0]..[3]` + Raw View. netcoredbg shows `_items`, `_size`, `_version`; VS Code: same |
| Watch: lambdas / LINQ, `$"..."`, `new[] {..}` | **no** | works | works | netcoredbg: "Parameter / Interpolation / ArrayInitializerExpression not implemented!" |
| Set Value | works | works | **partly** | clrdbg refuses strings ("Setting values of type 'STRING' is not supported"); ints work |
| Conditional breakpoint | works | works | works | |
| Hit count (`3`, `>= 3`, `% 4`) | **no** | works | works | netcoredbg does not announce it and stops at every hit (i = 0,1,2,3). VS Code (S-sharpdbg-probe.5, Hit Count 3 in the breakpoint widget): SharpDbg and clrdbg stopped with i = 2, netcoredbg with i = 0 |
| Logpoint | **no** | works | works | over DAP netcoredbg turns it into a plain breakpoint (stops in the loop); in VS Code it is not sent at all (netcoredbg doesn't announce `supportsLogPoints`): no stop, no output. clrdbg prefixes `[LogPoint]: `. The tour's logpoint step did not get its message typed into VS Code's box, so the editor check is open; DAP is clear |
| Run to Cursor | works | works | works | VS Code (S-sharpdbg-probe.3, Debug: Run to Cursor after the loop): all three stopped at the cursor line. #165's "Run to Cursor fails" did not show with netcoredbg 3.2.0 on Linux |
| Set Next Statement (`gotoTargets`/`goto`) | **no** | works | works | not announced by netcoredbg |
| Exception filters "all" / "user-unhandled" | **partly** | works | works | netcoredbg's "all" also stops at first-chance exceptions inside the framework with Just My Code on (an `ArgumentException` in CoreLib at start) and at one more rethrow; user-unhandled exact in all three |
| Specific type (filter condition `System.ArgumentException`, `!Type, Type`) | **partly** | works | works | netcoredbg: the framework stop above comes on top. VS Code "Edit Condition...": netcoredbg no (not announced), SharpDbg no (works when sent, not announced), clrdbg yes (`supportsCondition`) |
| Exception message (`exceptionInfo`, exception widget) | works | works | works | all three fill `details.message`; VS Code (S-sharpdbg-probe.4, the "all" filter ticked, Continue): the exception widget showed "IOE-MARK caught in user code" at the throw with all three |
| Unhandled exception: stop + message | works | works | works | |
| Attach to a running process (pause, frames, Disconnect leaves it running) | works | works | works | VS Code (our picker, 7.70-7.76: apphost and `dotnet Shop.Web.dll`, breakpoint stops a request, Disconnect leaves it running): all three |
| Debug Test (VSTest: test host waits, we attach; MTP: launch) | works | **partly** (fix 3) | works | chapter 6 (6.21-6.28) in VS Code. SharpDbg: VSTest works; MTP stops at the breakpoint but the session never ends after Continue (the `terminate` bug) |
| Stop (`terminate` → `terminated`) | works | **no** (fix 3) | works | SharpDbg never sends `terminated` after `terminate`: VS Code's first Stop does nothing visible, a Debug Test session (ended by one `stopDebugging`) never ends. Upstream fix 3 below |
| Ctrl+F5 (`noDebug`) | no | no | no | all three attach anyway (ATTACHED would be True); ours is unaffected: our `dotnet-run` adapter takes `noDebug` before any of them |
| `console: integratedTerminal` (`runInTerminal`) | **no** | **no** (hangs in VS Code; fix 2) | works | netcoredbg ignores it (output in the Debug Console, known). SharpDbg needs the app's process id in the `runInTerminal` response, which VS Code never sends (only `shellProcessId`): the app waits forever for ResumeStartup (VS Code, chapter 7.15: Start New Instance on Shop.Api; `launch.json` has `integratedTerminal` by our default `shinobi.debug.console`). Over DAP with a client that returns the pid it works. clrdbg runs its own small host in the terminal: works (VS Code: 7.15 passed with clrdbg in `integratedTerminal`; S-debug-console-open-vsx: the app in the VS Code terminal and in the external terminal) |
| .NET 11 app (Microsoft's runtime 11.0.1) | works | works | works | the distro's source-built runtime 11: no stop with netcoredbg or SharpDbg (local gap) |
| Launch to first stop (adapter start → stopped, DAP, 10 runs) | 74-97 ms | 288-392 ms | 228-336 ms | in VS Code F5 → paused (already built): 0.3 s netcoredbg, 0.5 s SharpDbg, 0.5 s clrdbg |
| Adapter memory at the first stop | 42-48 MB | 82-93 MB | 77-90 MB | |
| Stability | works | works | works | 30 sessions each (start/step/breakpoint kinds) + the full list on two frameworks: no crash, no hang, no app left behind |


## Platforms, size, licences

| | netcoredbg 3.2.0 | SharpDbg (c4a7c53 / NuGet 0.1.22) | clrdbg 18.3.0 |
|---|---|---|---|
| Binaries published | linux-x64, linux-arm64, osx-arm64, win-x64 (GitHub release). No osx-x64 since 3.2.0, no win-arm64, no musl | none: a NuGet tool (framework-dependent **net11.0**, `RollForward Major`); needs a .NET 11 runtime. Self-contained builds are ours to make (built here for linux-x64: 99 MB, 43 MB zipped, works) | self-contained zips for linux-x64/arm64, osx-x64/arm64, win-x64/arm64 (40-43 MB each, SHA-256 digests on the release), plus `universal` (6 MB, framework-dependent net10.0, `rollForward: major`: any machine with .NET 10+, including musl and linux-arm; dbgshim for 11 RIDs inside) |
| What the machine needs | nothing | .NET 11 runtime (or our self-contained build) | nothing (self-contained) or .NET 10+ (universal) |
| Debuggee runtimes seen working | .NET 10, 11 (Microsoft's runtime) | .NET 10, 11 | .NET 10, 11 |
| Licence | MIT (Samsung) | MIT (Matt Parker); bundles Roslyn + its expression compiler (MIT, repackaged as `MP.Microsoft.CodeAnalysis...ExpressionCompiler`), ICSharpCode.Decompiler (MIT), dbgshim and Microsoft.Diagnostics.NETCore.Client (MIT), ZLinq, NeoSmart.AsyncLock, Ardalis.GuardClauses (MIT); DAP schema (MIT/CC-BY docs) | MIT (Nikita Romanov; "based on SharpDbg", ATTRIBUTION.md); Roslyn expression compiler rebuilt from source (MIT), dbgshim (MIT), Microsoft.DiaSymReader (MIT), NLog (BSD-3-Clause), the .NET runtime in the self-contained zips (MIT) |
| Project | Samsung, no GitHub merges since 2019 | 1,028 commits, 131 since November, 374 stars, merges outside PRs (9 from 7 people) | 88 commits, 4 stars, releases every few weeks, merges outside PRs (4); DotRush's debugger |

## Integration route

**Least effort: the Open VSX C# extension's `pipeTransport`.** Its debug adapter factory (dist/extension.js) does, for a `coreclr`
session:

```js
typeof pipeTransport == "object"
  ? (debuggerPath = pipeTransport.debuggerPath ?? <its netcoredbg>, debuggerArgs = pipeTransport.debuggerArgs ?? ["--interpreter=vscode", "--"], ...pipeProgram/pipeArgs)
  : <its netcoredbg> --interpreter=vscode
```

So a `coreclr` configuration with
`"pipeTransport": { "debuggerPath": "/path/dotnet", "debuggerArgs": ["/path/clrdbg.dll"] }` (no `pipeProgram`) starts that adapter
locally over stdin/stdout. A user can do this in launch.json today, by hand; our extension can add it to every `coreclr` start:
`src/services/debug/ownDebugger/pipeTransportProbe.ts` on the probe branch (a `resolveDebugConfiguration` provider, 35 lines) adds it
when the undeclared user setting `shinobi.probe.debugAdapter` is a command line and the Open VSX extension is the `coreclr` debugger.
The type stays `coreclr`, so F5 / the Solution Explorer's starts, launch profiles, Attach to Process and Debug Test (VSTest and MTP)
go through the C# extension exactly as before; only the adapter process differs.

Side effects of `pipeTransport` in that extension (all handled or harmless):
- it no longer defaults `cwd` (the provider sets it);
- an attach without `processId` would list a *remote* machine's processes (the provider leaves those alone; our Attach to Process
  always passes `processId`);
- its dev-cert check is skipped (ours runs anyway, `DevCertDebugConfigurationProvider`);
- the `pipeTransport` object is passed on to the adapter in `launch`/`attach`; SharpDbg and clrdbg ignore it.

Not for Microsoft's C# extension: there `pipeTransport` means "vsdbg on a remote machine"; the provider only acts when the Open VSX
extension provides `coreclr` (`debuggerIsNetcoredbg()`), so vsdbg users are never switched.

**Alternative: our own debug type** (the 2026-12-19 probe, `probe/own-debugger`: `shinobi-dotnet`, a `coreclr` redirect, a DAP proxy).
Needed only if we want debugging with *no* C# extension at all or a DAP proxy of our own (message patches); more code (M), and it
races the C# extension for `coreclr`. Not needed for this question.

## What it would take to ship (clrdbg)

| Part | Size |
|---|---|
| **The switch.** A setting (e.g. `shinobi.debug.engine`: `auto` / `netcoredbg` / `clrdbg`), only where the Open VSX C# extension provides `coreclr`; `auto` = clrdbg. The probe's `PipeTransportProbe` (35 lines) becomes the product: it adds `pipeTransport { debuggerPath, debuggerArgs }` to every `coreclr` start; vsdbg users are never touched. Docs (run-and-debug.md, settings.md), all languages, unit tests | S |
| **clrdbg and `pipeTransport`.** clrdbg reads `pipeTransport` in the launch/attach arguments as its own relay mode (`PipeTransportDebugAgent`) and F5 hangs (seen in VS Code: no stop in 180 s; DAP: no stop). One line each in `LaunchConfiguration.cs`/`AttachConfiguration.cs` (`PipeTransport?.Program != null`; upstream fix 1 below, with tests) fixes it. Either upstream (clrdbg merges outside PRs: nevse's four) or we ship a patched build, or a 50-line stdio proxy of ours as `debuggerPath` that drops the field. SharpDbg and netcoredbg ignore the field | S (upstream) / S-M (proxy) |
| **Getting the adapter.** Download on first use into the extension's global storage: clrdbg's GitHub release zips carry SHA-256 digests (18.3.0: linux-x64/arm64, osx-x64/arm64, win-x64/arm64, 40-43 MB each self-contained; `universal` 6 MB needs a .NET 10+ runtime, `rollForward: major`). Pin version + digest per platform (we have the code for netcoredbg's download, `globalStorage/.../netcoredbg/3.1.2-1054`). Universal when `dotnet --list-runtimes` has 10+, else the self-contained zip. Progress, offline message, fallback to netcoredbg when the download fails | M |
| **Our netcoredbg special cases** become per adapter: `debuggerIsNetcoredbg()` (Ctrl+F5 redirect, launch profile application, Blazor WASM), the Exception Settings store (`'netcoredbg'` is anything without `supportsExceptionOptions`: with SharpDbg/clrdbg the note says netcoredbg, and the window assumes User-Unhandled off while both default it on, so "every type continuing when user-unhandled" still stopped at the first user-unhandled throw in S-exceptions-netcoredbg.2; read the filters' `default` from `initialize` instead), the #192 executable check | S |
| **Checks.** The existing debug chain parts run with `PW_DEBUG_ADAPTER` already (chapter 7, 6c, S-exceptions-*, S-debug-console-open-vsx); an `open-vsx-clrdbg` lane on Linux and Windows; S-sharpdbg-probe as the gap tour (its logpoint step does not get the message typed into VS Code's box yet, and its Debug Console read-outs of `$"..."` and LINQ come back empty: tour work, the DAP checklist shows both work) | M |
| **THIRD-PARTY-NOTICES**: clrdbg (MIT), SharpDbg (MIT, clrdbg's base), Roslyn (MIT), dbgshim/ClrMD bits (MIT), NLog (BSD-3), the .NET runtime in the self-contained zips (MIT) | S |
| Windows and macOS runs (none here) | M |

Total: **M** (about a week with the checks on two systems), if the clrdbg fix goes upstream. Hot Reload / Edit and Continue with the
debugger attached is not part of it (no open adapter applies deltas over DAP; SharpDbg #10 open).

## Risks

- **One maintainer each.** clrdbg: Nikita Romanov (JaneySprings, DotRush's author), 88 commits, 4 stars, releases 18.0 → 18.3 in
  ten weeks; it is DotRush's debugger, so it is used in VS Code-like editors every day. SharpDbg: Matt Parker, 1,028 commits (131 since
  November), 374 stars, no binary releases (NuGet tool only). Both MIT, both merge outside PRs. If clrdbg stalls, SharpDbg is the
  same engine family and drops in through the same setting.
- **SharpDbg as it is today** hangs `integratedTerminal` starts in VS Code and needs two Stops (fixes 2 and 3 below; our default
  `shinobi.debug.console` is `integratedTerminal`).
- **clrdbg's relay mode** collides with the C# extension's `pipeTransport` (above): the route depends on that one-line fix or a proxy.
- **SharpDbg needs .NET 11** (framework-dependent net11.0); most of our users have 8/10. A self-contained build works (built here:
  99 MB unpacked, 43 MB zipped, linux-x64) but then we build, sign and host the binaries per platform ourselves.
- **Breakpoints report "not verified" at first** in all three (pending until the module loads); VS Code shows them hollow until the
  `breakpoint` event. Not a change for users (netcoredbg does the same).
- **Adapter bugs become our reports.** SharpDbg's open issues (shared code in clrdbg): a breakpoint on a statement with a lambda stops in
  the lambda once per element (#76), stepIn enters `[DebuggerStepThrough]`/`[DebuggerHidden]` (#52), user-unhandled misses a catch in
  `[DebuggerNonUserCode]` user code (#49), symlinked source paths don't bind (#77, macOS `/var`).
- **Size.** 6 MB (universal) or ~40 MB (self-contained) per platform, downloaded, vs netcoredbg's 3.4 MB already inside the C# extension.
- **Framework code**: none of the three steps into framework/decompiled sources like vsdbg (SharpDbg decompiles only through a custom
  request). Unchanged from today.
- Not verified: Windows, macOS, Microsoft's VS Code with the Open VSX extension, Blazor WebAssembly (browser side is VS Code's JS
  debugger, unaffected), Aspire, .NET Framework (none of the three).

## Recommendation

**Ship clrdbg as the debugger for Open VSX C# extension users (2.1), through `pipeTransport`, with netcoredbg as the fallback and a
setting to choose.** It closes every adapter gap of #165 (hit counts, logpoints, string and `Nullable<T>` members, `[DebuggerDisplay]`,
`[DebuggerTypeProxy]`, LINQ in Watch, Set Next Statement, exception conditions with Edit Condition..., `integratedTerminal`), it has
release binaries for six platforms with SHA-256 digests (no .NET 11 needed), it announces `supportsCondition` on the exception filters, and it is
the one debugger of the three that VSCodium users already run daily (DotRush). #165's DAP-layer emulation (SharpLsp's TypeScript)
is then not needed; drop it from the plan.

First steps, in order:
1. Propose the one-line `pipeTransport` fix to clrdbg (after 2.0 ships, per AGENTS.md; draft: "ignore `pipeTransport` without
   `pipeProgram`: the Open VSX C# extension passes `{ debuggerPath, debuggerArgs }` when it starts another adapter"). Until then, a
   proxy or a patched build.
2. The setting + `PipeTransportProbe` as product code, the download, the per-adapter special cases; the debug chain lanes with clrdbg.
3. Keep SharpDbg as the second choice (same engine, faster-moving upstream; needs .NET 11 or our own self-contained builds) and
   offer it fixes 2-4 below: with them it passes our debug chapters too.

Not recommended: our own debug type (`shinobi-dotnet`, the 2026-12-19 probe) for this. It is only worth it to debug with **no** C#
extension installed, and it races the C# extension for `coreclr`.

## Upstream: issue + PR

Drafts only, nothing posted (AGENTS.md: upstream posts wait until 2.0 ships). Each fix is a branch in the local clone
(`~/.cache/shinobi-agents/sharpdbg/src/<repo>`) and a `git format-patch` file on the probe branch under
`scripts/probes/sharpdbg/upstream/<repo>/`. Repro: `scripts/probes/sharpdbg/check.mjs <adapter> net10.0 <scenario>` (the
adapter names `sharpdbg` (c4a7c53), `sharpdbg-fix` (all three SharpDbg fixes, branch `probe/both-fixes` `db93ccc`), `clrdbg`
(546ecd1), `clrdbg-patched` (fix 1) point at the builds in the work folder). SharpDbg's tests ran on Microsoft's .NET 11.0.1 runtime
(`DOTNET_ROOT=<work>/dotnet-ms <work>/src/sharpdbg/artifacts/bin/SharpDbg.Cli.Tests/debug/SharpDbg.Cli.Tests --filter-class ...`),
clrdbg's with `dotnet test --filter FullyQualifiedName~PipeTransportTests`.

### 1. clrdbg: a `pipeTransport` without `pipeProgram` is taken for the relay mode

**Repro (DAP, `pipefield`).** `initialize`, then `launch` with the usual arguments plus
`"pipeTransport": { "debuggerPath": "/some/adapter", "debuggerArgs": [] }` (what the Open VSX C# extension sends when it started
clrdbg through its `pipeTransport` setting), `setBreakpoints`, `configurationDone`. clrdbg 18.3.0 (`546ecd1`): the launch fails,
"Cannot start process because a file name has not been provided", no stop. SharpDbg and netcoredbg ignore the field and stop.
In VS Code: F5 never stops (S-sharpdbg-probe with unpatched clrdbg: 3 passed, 28 failed).

**Cause.** `DotNet.Debugging.Adapter/Configuration/LaunchConfiguration.cs:53` (`CreateDebugAgent`) and `:65`
(`VerifyMissingProperties`), `AttachConfiguration.cs:23`: `if (PipeTransport != null)` chooses `PipeTransportDebugAgent`, which
starts `PipeTransport.Program` (null).

**Fix.** Branch `fix/pipetransport-without-pipeprogram` (commit `0b0e4e4`, patch
`upstream/clrdbg/0001-Debug-here-when-pipeTransport-has-no-pipeProgram.patch`): `PipeTransport?.Program != null` in the three
places. Tests in `DotNet.Debugging.Tests/Handlers/PipeTransportTests.cs`: `LaunchWithPipeTransportWithoutPipeProgramIsDebuggedHereTest`,
`AttachWithPipeTransportWithoutPipeProgramIsDebuggedHereTest`.

**Proof.** `dotnet test --filter PipeTransportTests`: without the fix 2 failed / 5 passed (the two new ones: "Cannot start process
because a file name has not been provided"); with it 7/7. DAP `pipefield`: no → works. Chain chapter 7 with the fixed build:
139 passed, 0 failed (as netcoredbg); chapter 6: 152 passed, 0 failed; S-sharpdbg-probe: F5 stops (22 passed; its 3 failures are the
tour's own read-outs).

**Issue text (draft).**
> **Launch and attach fail when the configuration has a `pipeTransport` without `pipeProgram`**
>
> The Open VSX C# extension (`muhammad-sammy.csharp`) can start another debug adapter instead of netcoredbg: a `coreclr`
> configuration with `"pipeTransport": { "debuggerPath": "<clrdbg>", "debuggerArgs": [] }`. It then passes the whole configuration,
> `pipeTransport` included, in `launch`/`attach`. clrdbg takes any `pipeTransport` for its relay mode and tries to start
> `pipeProgram`, which is missing: "Cannot start process because a file name has not been provided".
>
> Repro: `launch` with `{ "program": "<app.dll>", "pipeTransport": { "debuggerPath": "/x", "debuggerArgs": [] } }`.
> Expected: debugged here, as without `pipeTransport`. Seen with 18.3.0 on Linux x64.

**PR text (draft).**
> **Debug here when pipeTransport has no pipeProgram**
>
> Relay through the pipe only when there is a program to relay to. A client that started clrdbg through its own `pipeTransport`
> setting (the Open VSX C# extension: `debuggerPath`/`debuggerArgs`) passes that object on, and launch and attach failed.
> Two tests in `PipeTransportTests` (launch and attach with `{ debuggerPath, debuggerArgs }` only); the existing pipe tests pass.

### 2. SharpDbg: `console: integratedTerminal` in VS Code leaves the program suspended

**Repro (DAP, `console-vscode`).** `launch` with `"console": "integratedTerminal"`; answer the adapter's `runInTerminal` as VS
Code does: run the command through a shell (`bash -c '<args>; true'`, the program is the shell's child) and reply
`{ "shellProcessId": <shell pid> }` without `processId` (VS Code's `debugSession.ts` never sets `processId`,
microsoft/vscode#61640). SharpDbg `c4a7c53`: `configurationDone` fails ("RunInTerminalRequest did not return a process ID ... Use
internalConsole instead"), no stop; the program stays suspended in the terminal ("The runtime has been configured to pause during
startup and is awaiting a Diagnostics IPC ResumeStartup command"). A client that does send `processId` (`console` scenario)
works, which is why SharpDbg's own tests never saw it. In VS Code: chain 7.15 (Start New Instance on Shop.Api, `launch.json`
with our default `integratedTerminal`) hung.

**Cause.** `src/SharpDbg.Application/DebugAdapter.cs:335` throws when `RunInTerminalResponse.ProcessId` is null, after the client
already started the program with `DOTNET_DefaultDiagnosticPortSuspend=1` (`:324`); `ManagedDebugger_RequestHandlers.cs:183-185`
needs that id for `StartAttach` and `DiagnosticClientResumeRuntime`.

**Fix.** Branch `fix/runinterminal-without-process-id` (commit `b9b6e15`, patch
`upstream/sharpdbg/0001-Find-the-runInTerminal-debuggee-by-a-startup-diagnos.patch`): a new `StartupDiagnosticPort`
(`src/SharpDbg.Infrastructure/StartupDiagnosticPort.cs`, a `ReversedDiagnosticsServer` on a socket/pipe of its own; the
`Microsoft.Diagnostics.NETCore.Client` internals it needs are publicized, as SharpDbg already does for Roslyn). The program gets
`DOTNET_DiagnosticPorts=<port>,connect,suspend` instead of `DOTNET_DefaultDiagnosticPortSuspend=1`; its runtime connects as it
starts and reports its process id; SharpDbg attaches to that process and resumes it over the same connection. A reported
`processId` that differs is logged. It also no longer waits for the `runInTerminal` response before the runtime connects: VS Code
answers an external terminal's request only when the terminal program ends (Linux, an xterm-like terminal runs as long as the program),
so waiting first deadlocked `externalTerminal` (seen in the chain's S-debug-console-open-vsx.3: the app never started its work, no
timeout). Tests: `LaunchTests.IntegratedTerminal_ClientReportsOnlyTheShellProcessId_StopsAtEntry` and
`LaunchTests.ExternalTerminal_ClientAnswersWhenTheTerminalCloses_StopsAtEntry`, with a test client (`Helpers/VsCodeTerminal.cs`) that
answers `runInTerminal` like VS Code (shell id only; for the external case only after the shell ended); `DebugProtocolHost` takes an
optional reverse-request handler.

**Proof.** LaunchTests on `main` with the two new tests: the integrated one fails ("RunInTerminalRequest did not return a process
ID"), the external one never finishes (killed after 400 s; its program sat suspended under the shell); with the fix 6/6. Whole
suite with all three SharpDbg fixes (`probe/both-fixes`, `db93ccc`): 167/169; `main`: 162/165. The failures are local and the same
on `main` (`AllExceptionsWithJmcDisabled_BreaksWhenHandledInExternalCode`, `StepIntoModuleWithoutSymbols_Decompiles`, and on some
runs `EvaluationWaitsOnAnotherThread_IsRejectedWithoutTimingOut`, upstream's #78). DAP `console-vscode`: no → works. Chain chapter 7 with the fixed build (fixes 2+3): 7.15 passed (stopped in `Quote.For`, inline values), 140 passed, 1 failed (7.72: another agent's `dotnet` process on this machine showed in the Attach picker, not the adapter); 7.32 and 7.21 passed too.
(Tests run on Microsoft's .NET 11.0.1 runtime: the distro's source-built runtime 11 can't be debugged here.)

**Issue text (draft).**
> **`console: integratedTerminal` hangs in VS Code: the program waits for ResumeStartup forever**
>
> VS Code answers `runInTerminal` with `shellProcessId` only, never `processId` (microsoft/vscode#61640). SharpDbg then fails
> `configurationDone` ("RunInTerminalRequest did not return a process ID"), but the terminal has already started the program with
> `DOTNET_DefaultDiagnosticPortSuspend=1`, so it stays paused at startup and the session shows nothing. The error message suggests
> `internalConsole`, but `integratedTerminal` is the default in many launch.json files (and the only way to type into a console
> app).
>
> Repro: a client that runs the `runInTerminal` args through a shell and replies `{ shellProcessId }`. Seen with `c4a7c53` on
> Linux x64 in VS Code 1.138 and over DAP.

**PR text (draft).**
> **Find the runInTerminal debuggee by a startup diagnostic port, not by the client's process id**
>
> Instead of relying on the process id in the `runInTerminal` response, SharpDbg listens on a diagnostic port of its own
> (`ReversedDiagnosticsServer`) and passes it to the program (`DOTNET_DiagnosticPorts=<port>,connect,suspend`). The runtime
> connects at startup and identifies itself; SharpDbg attaches (dbgshim startup registration, as before) and resumes it over that
> connection. It does not wait for the `runInTerminal` response first (VS Code answers an external terminal's request only when
> that terminal closes). Works with VS Code (no `processId`), with clients that send one, and for `externalTerminal`. Windows uses a named
> pipe, elsewhere a socket in the temp folder (short name: macOS limits socket paths to 104 bytes).
> New tests `IntegratedTerminal_ClientReportsOnlyTheShellProcessId_StopsAtEntry` and
> `ExternalTerminal_ClientAnswersWhenTheTerminalCloses_StopsAtEntry` with a VS Code-like test client; the rest of the suite is
> unchanged (the failures seen locally fail on `main` too).
> Not covered: Windows and macOS runs (Linux x64 only here).

### 3. SharpDbg: no `terminated` after `terminate` (Debug Test of an MTP project never ends; Stop needs two clicks)

**What the chain showed.** Chapter 6.21 and 6.27 (Debug Test of the xunit v3 project, Microsoft.Testing.Platform): the debugger
stops at the breakpoint, Continue, the test passes, but the session stays (toolbar with Pause) until the step's 400 s run out.
VSTest debugging (attach) ends normally.

**The cause is not MTP: SharpDbg never sends `terminated` after a `terminate` request.** Our test runner ends a Debug Test with one
`vscode.debug.stopDebugging` (`src/services/testing/testExplorer.ts`, `startInDebugger().kill`). VS Code's first Stop sends
`terminate` when the adapter announces `supportsTerminateRequest` and keeps the session until `terminated` arrives; only a second
Stop sends `disconnect`. SharpDbg's engine log of 6.21 (`--engineLogging`): `Continue`, the test run ends, `Terminate`, "Error
terminating process: Process was terminated (0x80131301)", then nothing. A user sees the same with the Stop button: the first click
does nothing visible.

**Repro (DAP, `terminate`).** Launch the probe app (`wait`: it keeps running), `terminate`: SharpDbg answers but sends no
`terminated` within 10 s; the same when the app is already exiting. netcoredbg and clrdbg send it after 10-30 ms. (The
`mtp-server` scenario, which drives the test app in server mode like our runner but lets it exit by itself, works with all three:
the process exit is reported when no `terminate` comes first.)

**Cause in the code.** `src/SharpDbg.Infrastructure/Debugger/ManagedDebugger_RequestHandlers.cs:707` `Terminate()` calls
`CorProcess.Terminate(0)` and then `Dispose()` (`ManagedDebugger.cs:756`), which unsubscribes from the runtime callbacks and drops
the queued events, the debuggee's `ExitProcess` among them; `HandleProcessExited` (`ManagedDebugger_EventHandlers.cs:27`), the only
place that raises `OnTerminated`, never runs. `DebugAdapter.cs:849` `HandleTerminateAsync` sends nothing itself.

**Fix.** Branch `fix/terminated-after-terminate` (commit `8bbebe6`, patch
`upstream/sharpdbg/0001-Send-terminated-after-a-terminate-request.patch`): `HandleTerminateAsync` sends `TerminatedEvent` once its
response is out (`DapRequestContext.OnResponseSent`). Test: `TerminateTests.Terminate_RunningDebuggee_SendsTerminatedEvent`.

**Proof.** The new test: without the fix "Timed out waiting for TerminatedEvent", with it passes. Whole suite 163/166 (main's
three local failures). DAP `terminate`: no → works (11-12 ms). Chain chapter 6 up to 6.29 with the fixed build (fixes 2+3): 152 passed, 0 failed in 454 s (6.21 and 6.27 end after Continue), against 149/3 in 1,597 s without it.

**Issue text (draft).**
> **No `terminated` event after a `terminate` request: VS Code's Stop needs two clicks**
>
> With `supportsTerminateRequest`, VS Code's Stop sends `terminate` and waits for `terminated` before it ends the session; only a
> second Stop sends `disconnect`. SharpDbg answers `terminate` but never sends `terminated`: `Terminate()` disposes the session,
> which drops the debuggee's ExitProcess callback, the only source of the event. Seen as a Debug Test session (ended by one
> `stopDebugging` call) that never ends, and as a Stop button that does nothing the first time.
> Repro: launch any app that keeps running, send `terminate`, wait for `terminated` (none in 10 s). c4a7c53, Linux x64.

**PR text (draft).**
> **Send terminated after a terminate request**
>
> `Terminate` ends the debugger's session before the runtime reports the exit, so nothing told the client the debuggee is gone.
> The terminate handler now sends `terminated` after its response. New test `TerminateTests`; the rest of the suite unchanged.

### 4. SharpDbg: the exception filters take conditions but don't say so

**Repro (DAP, `caps`).** `initialize`: `exceptionBreakpointFilters` = `all`, `user-unhandled` without `supportsCondition`, while
`setExceptionBreakpoints` with `filterOptions: [{ filterId: "all", condition: "System.ArgumentException" }]` stops only at that
type (checklist `exceptions.type (condition)`: works). VS Code greys out Edit Condition... on both filters, so our Exception Settings
window's per-type choices are the only way to use them.

**Cause.** `src/SharpDbg.Application/DebugAdapter.cs:374-375`: the filters are declared without `SupportsCondition`.

**Fix.** Branch `fix/exception-filter-conditions` (commit `26832a7`, patch
`upstream/sharpdbg/0001-Announce-conditions-on-the-exception-filters.patch`): `SupportsCondition = true` and a
`ConditionDescription` on both. Test: `CapabilitiesTests.Initialize_ExceptionFiltersAnnounceConditions`.

**Proof.** The new test fails without the fix, passes with it; `ExceptionTests` unchanged (19/20, the 20th is main's local
failure). DAP `caps`: `all(cond)`, `user-unhandled(cond)`. Chain S-exceptions-netcoredbg with the fixed build: Edit Condition... is offered on the filters (S-exceptions-netcoredbg.10 reads `{"listed":true,"disabled":false}`; unpatched SharpDbg greys it out like netcoredbg).

**Issue text (draft).**
> **Exception filters: announce `supportsCondition`**
>
> `all` and `user-unhandled` accept a condition in `filterOptions` (types, comma separated, `!` to exclude; `ExceptionTests` covers
> it) but the initialize response doesn't set `supportsCondition`, so VS Code greys out Edit Condition... on them.

**PR text (draft).**
> **Announce conditions on the exception filters**
>
> `supportsCondition` and a `conditionDescription` on both filters, and a test for the initialize response.

### Not bugs, noted for the upstream lists

- clrdbg refuses Set Value on strings ("Setting values of type 'STRING' is not supported"); SharpDbg and netcoredbg can. A missing
  feature, not filed as a bug here.
- All three ignore `noDebug` (Ctrl+F5 attaches anyway); our `dotnet-run` adapter handles Ctrl+F5 before them, so no user sees it.
- SharpDbg and clrdbg have `user-unhandled` on by default (`Default = true`, like vsdbg); netcoredbg off.

## How it was run

- **Adapters, built from source** with the local SDK 11.0.101 in an isolated HOME/NuGet folder (sources read first: no build-time
  scripts besides clrdbg's version check; packages from nuget.org only):
  - SharpDbg `c4a7c53` (2026-12-16; NuGet tool 0.1.22), `dotnet SharpDbg.Cli.dll --interpreter=vscode`, framework-dependent **net11.0**.
  - clrdbg `546ecd1` (2026-12-29; release 18.3.0), `dotnet clrdbg.dll` (the "universal" build: framework-dependent net10.0,
    `rollForward: major`); the release also has self-contained builds per platform (`clrdbg`, no argument).
  - netcoredbg 3.2.0-1 (the build `muhammad-sammy.csharp` 11.10.5 ships), `netcoredbg --interpreter=vscode`.
- **DAP checklist without an editor:** `scripts/probes/sharpdbg/check.mjs <adapter> <tfm>` drives each adapter over stdin/stdout the
  way VS Code does (same request shapes: `hitCondition` as typed, `logMessage`, `filterOptions` with conditions, Run to Cursor as VS
  Code's workbench does it: a temporary line breakpoint + continue). Apps: `scripts/probes/sharpdbg/Probe` (a console app with
  markers), the Contoso sample's Shop.Web (Razor Pages, `Pages/Index.cshtml`), a `dotnet new blazor --interactivity Server` app
  (`Components/Pages/Weather.razor`), the Contoso xunit v3 project (MTP); each built for **net10.0 and net11.0**. Scenarios: `caps first
  locals step bpkinds runto exceptions crash attach nodebug pipefield console console-vscode mtp mtp-server terminate razor blazor`;
  results per run in `results/<adapter>-<tfm>.json`, the logs in `logs/`. Stability: 10 rounds of `first step bpkinds` per adapter.
- **Chain helpers on the probe branch:** `scripts/probes/sharpdbg/run-chain.sh <label> <CHAPTERS> <adapter>` (one chain run on `:85`
  with that adapter), the probe side tour `src/test/e2e/chain/side/sharpdbg-probe.mjs`, `S-exceptions-netcoredbg`'s filter labels
  for the other adapters (`helpers/p8-exceptions.mjs`).
- **In VS Code** (Code - OSS 1.138 + `muhammad-sammy.csharp` 11.10.5, the chain on `:85`): the adapter swapped through the probe
  setting `shinobi.probe.debugAdapter` (see "Integration"), `PW_DEBUG_ADAPTER` for the chain runs.
- **net11.0 note:** on this machine the distro's source-built .NET 11 runtime can't be debugged by netcoredbg or SharpDbg (the app runs,
  `configurationDone` never leads to a stop). With Microsoft's .NET 11.0.1 runtime (dotnet-install into the work folder,
  `DEBUGGEE_DOTNET`) all three debug net11.0 apps. That is a local gap (like #132), not an adapter finding; the net11.0 results are
  with Microsoft's runtime. SharpDbg's own test suite runs there too (`DOTNET_ROOT` to it).
- **Not run:** Windows, macOS; Microsoft's VS Code; the chain's SDK-11 apps (`appFramework()` took net10.0 with the Open VSX
  extension). Two S-sharpdbg-probe checks are tour problems, not adapter results: its logpoint step does not get the message typed
  into VS Code's box, and its Debug Console read-outs of `$"..."` (and LINQ for clrdbg) come back empty; the DAP checklist covers both.

