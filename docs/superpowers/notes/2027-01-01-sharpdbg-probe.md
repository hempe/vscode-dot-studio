# Probe: SharpDbg or clrdbg instead of netcoredbg (2.1), 2027-01-01

Branch `probe/2.1-sharpdbg` (from `origin/2.0`), a probe: never merged. Agent `sharpdbg`, Linux x64, Xvfb `:85`.

**Question.** Can SharpDbg (MattParkerDev/sharpdbg) or clrdbg (JaneySprings/clrdbg, DotRush's fork of it) replace Samsung's netcoredbg
for users without Microsoft's vsdbg (VSCodium / Open VSX, `muhammad-sammy.csharp`)? netcoredbg's gaps are issue #165.

**Answer: yes, both can, and the way in is small.** Both close every #165 gap that is the adapter's (hit counts, logpoints, string
members, `Nullable<T>` members, `[DebuggerDisplay]`, `[DebuggerTypeProxy]`, lambdas/LINQ/interpolation in Watch, Set Next Statement, a
clean "all exceptions" stop list), keep what netcoredbg already does (breakpoints in `.cs`, `.cshtml` and `.razor`, stepping, conditional
breakpoints, exception filters with conditions, exception message, Attach), and ran without a crash or hang here. The Open VSX C#
extension already starts another adapter when a `coreclr` configuration has `pipeTransport.debuggerPath`: no debug type of our own is
needed. **Recommendation: clrdbg** (details at the end).

## In VS Code, in short

All runs: Code - OSS 1.138, `muhammad-sammy.csharp` 11.10.5, our extension from this branch, the adapter swapped by
`shinobi.probe.debugAdapter` (`PW_DEBUG_ADAPTER`); net10.0 apps (the chain's `appFramework()` with the Open VSX extension here).

| Run | netcoredbg | SharpDbg | clrdbg (patched, see Integration) |
|---|---|---|---|
| Chain chapter 7 (F5 web with launch profile, Start New Instance, Attach to Process, startup profiles, Exception Settings window; 150 assertions) | 139 passed, 0 failed | 133 passed, 3 failed: 7.15 hang (`integratedTerminal`, below), 7.32 a follow-on of it (the build terminal of 7.15 still on screen), 7.21 a toast in a capture | 139 passed, 0 failed |
| Chain chapter 6 up to 6.29 (Debug Test: MTP from the gutter, VSTest theory, Solution Explorer Debug Tests on project, folder, file, solution) | CH6-N | VSTest works; **MTP stops at the breakpoint, but after Continue the session never ends** (6.21, 6.27: tests passed, debugger still attached after 400 s) | CH6-C |
| S-sharpdbg-probe (the #165 gaps in the editor) | 16 passed, 9 failed: no `[DebuggerDisplay]`/`[DebuggerTypeProxy]`, `text.Length`, `maybe.Value`, LINQ fail; hit count ignored | 23 passed, 2 failed (the tour's REPL read-out of `$"..."` and its logpoint typing) | 22 passed, 3 failed (same two + the LINQ read-out, which works over DAP) |
| S-exceptions-netcoredbg (Exception Settings window, filters, conditions) | (its own lane) | EXC-S | EXC-C |
| S-debug-console-open-vsx (where the console goes) | (its own lane) | CON-S | CON-C |
| Unpatched clrdbg 18.3.0 | | | **F5 never stops** (S-sharpdbg-probe: 3 passed, 28 failed): it reads the C# extension's `pipeTransport` as its own relay mode |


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
  (`Components/Pages/Weather.razor`); each built for **net10.0 and net11.0**.
- **In VS Code** (Code - OSS 1.138 + `muhammad-sammy.csharp` 11.10.5, the chain on `:85`): the adapter swapped through the probe
  setting `shinobi.probe.debugAdapter` (see "Integration"), `PW_DEBUG_ADAPTER` for the chain runs.
- **net11.0 note:** on this machine the distro's source-built .NET 11 runtime can't be debugged by netcoredbg or SharpDbg (the app runs,
  `configurationDone` never leads to a stop). With Microsoft's .NET 11.0.1 runtime (dotnet-install into the work folder,
  `DEBUGGEE_DOTNET`) all three debug net11.0 apps. That is a local gap (like #132), not an adapter finding; the net11.0 rows below are
  with Microsoft's runtime.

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
| Debug Test (VSTest: test host waits, we attach; MTP: launch) | DEBUGTEST-N | **partly** | DEBUGTEST-C | chapter 6 (6.21-6.28) in VS Code. SharpDbg: VSTest works; MTP stops at the breakpoint but the session never ends after Continue |
| Ctrl+F5 (`noDebug`) | no | no | no | all three attach anyway (ATTACHED would be True); ours is unaffected: our `dotnet-run` adapter takes `noDebug` before any of them |
| `console: integratedTerminal` (`runInTerminal`) | **no** | **no** (hangs in VS Code) | works | netcoredbg ignores it (output in the Debug Console, known). SharpDbg needs the app's process id in the `runInTerminal` response, which VS Code never sends (only `shellProcessId`): the app waits forever for ResumeStartup (VS Code, chapter 7.15: Start New Instance on Shop.Api; `launch.json` has `integratedTerminal` by our default `shinobi.debug.console`). Over DAP with a client that returns the pid it works. clrdbg runs its own small host in the terminal: works (VS Code: 7.15 passed with clrdbg in `integratedTerminal`) |
| .NET 11 app (Microsoft's runtime 11.0.1) | works | works | works | the distro's source-built runtime 11: no stop with netcoredbg or SharpDbg (local gap) |
| Launch to first stop (adapter start → stopped, DAP, 10 runs) | 74-97 ms | 288-392 ms | 228-336 ms | in VS Code F5 → paused (already built): 0.3 s netcoredbg, 0.5 s SharpDbg, 0.5 s clrdbg |
| Adapter memory at the first stop | 42-48 MB | 82-93 MB | 77-90 MB | |
| Stability | works | works | works | 30 sessions each (start/step/breakpoint kinds) + the full list on two frameworks: no crash, no hang, no app left behind |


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
| **clrdbg and `pipeTransport`.** clrdbg reads `pipeTransport` in the launch/attach arguments as its own relay mode (`PipeTransportDebugAgent`) and F5 hangs (seen in VS Code: no stop in 180 s; DAP: no stop). One line each in `LaunchConfiguration.cs`/`AttachConfiguration.cs` (`PipeTransport?.Program != null`; `scripts/probes/sharpdbg/clrdbg-pipetransport.patch`) fixes it. Either upstream (clrdbg merges outside PRs: nevse's four) or we ship a patched build, or a 50-line stdio proxy of ours as `debuggerPath` that drops the field. SharpDbg and netcoredbg ignore the field | S (upstream) / S-M (proxy) |
| **Getting the adapter.** Download on first use into the extension's global storage: clrdbg's GitHub release zips carry SHA-256 digests (18.3.0: linux-x64/arm64, osx-x64/arm64, win-x64/arm64, 40-43 MB each self-contained; `universal` 6 MB needs a .NET 10+ runtime, `rollForward: major`). Pin version + digest per platform (we have the code for netcoredbg's download, `globalStorage/.../netcoredbg/3.1.2-1054`). Universal when `dotnet --list-runtimes` has 10+, else the self-contained zip. Progress, offline message, fallback to netcoredbg when the download fails | M |
| **Our netcoredbg special cases** become per adapter: `debuggerIsNetcoredbg()` (Ctrl+F5 redirect, launch profile application, Blazor WASM), the Exception Settings store (`'netcoredbg'` is anything without `supportsExceptionOptions`: with SharpDbg/clrdbg the note says netcoredbg), the #192 executable check | S |
| **Checks.** The existing debug chain parts run with `PW_DEBUG_ADAPTER` already (chapter 7, 6c, S-exceptions-*, S-debug-console-open-vsx); an `open-vsx-clrdbg` lane on Linux and Windows; S-sharpdbg-probe as the gap tour (its steps 3 and 5 still need work, see below) | M |
| **THIRD-PARTY-NOTICES**: clrdbg (MIT), SharpDbg (MIT, clrdbg's base), Roslyn (MIT), dbgshim/ClrMD bits (MIT), NLog (BSD-3), the .NET runtime in the self-contained zips (MIT) | S |
| Windows and macOS runs (none here) | M |

Total: **M** (about a week with the checks on two systems), if the clrdbg fix goes upstream. Hot Reload / Edit and Continue with the
debugger attached is not part of it (no open adapter applies deltas over DAP; SharpDbg #10 open).

## Risks

- **One maintainer each.** clrdbg: Nikita Romanov (JaneySprings, DotRush's author), 88 commits, 4 stars, releases 18.0 → 18.3 in
  ten weeks; it is DotRush's debugger, so it is used in VS Code-like editors every day. SharpDbg: Matt Parker, 1,028 commits (131 since
  November), 374 stars, no binary releases (NuGet tool only). Both MIT, both merge outside PRs. If clrdbg stalls, SharpDbg is the
  same engine family and drops in through the same setting.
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
3. Keep SharpDbg as the second choice (same engine, faster-moving upstream; needs .NET 11 or our own self-contained builds).

Not recommended: our own debug type (`shinobi-dotnet`, the 2026-12-19 probe) for this. It is only worth it to debug with **no** C#
extension installed, and it races the C# extension for `coreclr`.
