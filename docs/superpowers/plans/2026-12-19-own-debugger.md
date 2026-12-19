# Probe: our own .NET debugger (1.7 "our own C# layer", exploration), 2026-12-19

Branch `probe/own-debugger` (from `origin/1.5`). Prototype only, off unless a user setting names an adapter. Nothing of it is meant to ship as is.

**Verdict: yes, and it is a contained job (M to L), but on its own it buys less than it looks.** With a debug type of our own (`shinobi-dotnet`) that starts an open-source adapter, F5, Ctrl+F5, launch profiles, Attach to Process and Debug Test (VSTest and Microsoft.Testing.Platform) all ran in the real VS Code **with no C# extension installed**, with both netcoredbg and clrdbg. The existing checks passed unchanged (F5 web profile 9/9, Attach 24/24, Debug Tests 63/63, each with both adapters). Even Blazor WebAssembly's browser side stopped at a C# breakpoint with no C# extension: it never used the .NET debugger, only VS Code's built-in JavaScript debugger.

What we gain is control: Ctrl+F5 really without a debugger, the launch profile applied the way Microsoft's debugger applies it, exception filters with Edit Condition..., and the same debugger in VS Code, VSCodium and Cursor. What we do not gain: Hot Reload or Edit and Continue with the debugger attached (no open adapter applies code changes over DAP), and stepping into framework or decompiled sources. Users still need a C# extension for the language server, so the debugger alone does not remove the dependency.

Recommendation, in short:
1. **Now (S), whatever is decided:** contribute `breakpoints` for C#/Razor in package.json (without a C# extension F9 in a `.cs` file does nothing: VS Code only allows breakpoints in a language some debugger declares), and post the netcoredbg exception-filter ask (draft below): the Open VSX extension's users get Edit Condition... from it without anything of ours. Patching netcoredbg's messages ourselves only works for sessions that run through our own debug type.
2. **If we go on (1.7): clrdbg first, netcoredbg as the small fallback**, downloaded on first use (pinned version + SHA-256, like the Mono Debug fix), used when no C# extension provides `coreclr` or when the user picks it. See "What it would take".
3. Do **not** build Hot Reload on top of it yet; that is XL and depends on an upstream request either way.

## Set-up

- Code - OSS 1.13x (Electron 42, Arch) driven by Playwright, Xvfb `:89`, own `--user-data-dir` / `--extensions-dir` under `~/.cache/shinobi-agents/own-debugger/tmp`, Contoso sample copied there. Linux x64, .NET SDK 10.0.114 (runtime 10.0.14).
- "No C# extension": the run's extensions folder empty (`PW_CSHARP=none`). "With": `muhammad-sammy.csharp` 11.10.5 (its debugger is netcoredbg 3.2.0-1, the same build as below). Microsoft's C# extension (vsdbg) was **not** run here (not installed on this machine, and vsdbg may not run in Code - OSS); its column comes from the earlier probes (`probe/exception-settings`, `probe/hot-reload-debug`, `dotrush`) and the roadmap, marked as such.
- Adapters (Linux x64, downloaded from GitHub releases and NuGet, SHA-256 checked against GitHub's asset digests):
  - **netcoredbg** 3.2.0-1092 (Samsung, C++), `netcoredbg --interpreter=vscode`
  - **clrdbg** 18.2.1 (JaneySprings, DotRush's author; C#, a fork of SharpDbg with the Roslyn expression compiler rebuilt from source), self-contained build, `clrdbg`
  - **SharpDbg** 0.1.22 (MattParkerDev, C#, the upstream of clrdbg; NuGet tool, needs the .NET 11 runtime), `dotnet SharpDbg.Cli.dll --interpreter=vscode`

### What is on the branch

| File | What |
|---|---|
| `src/services/debug/ownDebugger/ownDebugger.ts` | The probe: setting `shinobi.probe.ownDebugger` (undeclared on purpose, a command line as an array). A `coreclr` configuration provider (registered first) turns every `coreclr` launch/attach into `shinobi-dotnet`, and a `noDebug` launch into our existing `dotnet-run` adapter; a `shinobi-dotnet` provider applies the launch profile after variable substitution (the configuration's own `args`/`env` win, as with Microsoft's); the adapter factory starts the adapter through `AdapterProxy`, an inline DAP proxy that can rewrite messages (it gives netcoredbg's exception filters labels and `supportsCondition`). |
| `src/extension.ts`, `attachToProcess.ts` | Registration; Attach to Process no longer refuses when the probe names an adapter. |
| `package.json`, `package.nls*.json` | The `shinobi-dotnet` debugger (hidden) and a top-level `breakpoints` contribution for `csharp`, `razor`, `aspnetcorerazor`. |
| `scripts/spikes/playwright/lib.mjs` | `PW_OWN_DEBUGGER` (adapter command) and `PW_CSHARP=none\|open-vsx` let every existing check run under the probe. |
| `scripts/spikes/playwright/check-own-debugger.mjs` | Console app from Run and Debug: breakpoint in an async method, Variables, inline values, F10, the Breakpoints section's exception filters and Edit Condition..., `noDebug`, `console: integratedTerminal` with input. |
| `scripts/spikes/playwright/check-own-debugger-blazor.mjs` | Blazor WebAssembly: the app runs outside VS Code, VS Code starts only a `pwa-chrome` launch (Brave) with the debugging proxy's `inspectUri`; a breakpoint in a `.cs` file the browser runs. |
| `scripts/spikes/own-debugger/dap.mjs`, `Probe/` | A small DAP client that runs scenarios against each adapter without an editor (`caps`, `basics`, `nodebug`, `attach`, `console`, `condloop`, `sourcelink`), and its console app; the DAP numbers below come from it. |
| `scripts/spikes/own-debugger/runchecks.sh` | Runs Playwright checks with an adapter (`runchecks.sh clrdbg none check-attach.mjs`). |

The downloaded adapters, the logs and screenshots were in the agent's TMPDIR and are deleted.

How to try it: build (`npm run build:dev`), then in the user settings
`"shinobi.probe.ownDebugger": ["/path/netcoredbg/netcoredbg", "--interpreter=vscode"]` or `["/path/clrdbg/clrdbg"]`; checks:
`PW_OWN_DEBUGGER='["/path/clrdbg"]' PW_CSHARP=none PW_DISPLAY=89 ./run.sh check-attach.mjs`.

## Results per capability

Legend: **works**, **no** (doesn't), **?** (not shown either way). "In VS Code" = seen in the real editor; "DAP" = seen with the DAP driver only.

| Capability | netcoredbg (ours) | clrdbg (ours) | SharpDbg (DAP + VS Code, not wired further) | netcoredbg as shipped by the Open VSX extension | vsdbg (Microsoft's; earlier probes) |
|---|---|---|---|---|---|
| F5 on the startup project with its launch profile (port, environment) | works (in VS Code, 9/9; we apply the profile) | works (9/9; we apply the profile) | ? | no: ignores `launchSettingsProfile`, port 5000 in Production (our `RunWithoutDebuggerProvider` fixes it since 1.4) | works |
| Ctrl+F5 really without a debugger | works, by us (`dotnet-run` adapter; netcoredbg itself ignores `noDebug`: DAP showed `ATTACHED=True`; Samsung/netcoredbg#131 open since 2023) | works, by us (clrdbg also ignores `noDebug`) | no (ignores `noDebug`) | works since our 1.x fix (same `dotnet-run` adapter); the roadmap bug is the adapter's, not ours | works (honours `noDebug`) |
| Breakpoints, async methods, step over/out across `await` | works (DAP and VS Code) | works | works | works | works |
| Conditional breakpoints | works (1000 hits: 0.7 s) | works (1000 hits: 1.6 s; first condition compiles in ~0.1 s) | works (1.3 s) | works | works |
| Hit counts, logpoints | no (not announced; a logpoint became a plain breakpoint over DAP) | works | works | no | works |
| Variables, Watch, hover | works; names plain (`count`) | works; names with type (`count [int]`, like vsdbg) | works; names plain | works | works (`count [int]`) |
| Evaluate: method calls, nullable | works (`order.Total()`, `order.Discount`) | works | works | works | works |
| Evaluate: lambdas, LINQ, string interpolation | **no** (`Parameter not implemented!`, `Interpolation not implemented!`) | works (`order.Lines.Where(x => x > 2).Count()` = 2, `$"{order.Id}-{i}"`) | works | no | works |
| `[DebuggerDisplay]` | no (`{Probe.Order}`) | works (`Order 42 (4 lines)`) | works | no | works |
| Set variable | works | works | works | works | works |
| Set Next Statement (`gotoTargets`) | no | announced, not tried | announced, not tried | no | works |
| Inline values (our 1.5 provider) | works in VS Code (`count = 20`) | works in VS Code (our provider strips `[int]`) | works in VS Code | works | works (with our provider) |
| Exception filters: labels | `all` / `user-unhandled` raw; with our proxy "All Exceptions" / "User-Unhandled Exceptions" | readable | readable | raw | readable |
| Exception filters: Edit Condition... (types, `!Type`) | works **with our proxy** (VS Code offered it; the condition `System.ArgumentException` stopped only there over DAP) | works (announced `supportsCondition`) | condition works over DAP, not announced (greyed out like netcoredbg) | greyed out | works |
| Exception info (type, message, stack) | works | works | works | works | works |
| Attach to Process (our picker) | works (24/24; Disconnect leaves the app running) | works (24/24) | works over DAP | works | works |
| Debug Test, Microsoft.Testing.Platform (xUnit v3) | works (63/63 for the whole check) | works (63/63) | ? | works | works |
| Debug Test, VSTest (test host waits, we attach) | works | works | ? | works | works |
| `console: integratedTerminal` / `externalTerminal` | **no** (output and input stay in the Debug Console; no `runInTerminal`) | works in VS Code: the app's output in the terminal, a line typed there read by `Console.ReadLine` (clrdbg runs a small host of its own in the terminal and relays) | **no, hangs**: the app waits forever for the diagnostics port's ResumeStartup (`DOTNET_DiagnosticPorts=""`) | no (roadmap: upstream fix) | works |
| Hot Reload / Edit and Continue with the debugger attached | no (deltas only over MI `-apply-deltas`, not DAP) | no (no code for it) | no (its #10 open: "custom command, then the deltas on the IDE side") | no | no without C# Dev Kit (runtime refuses `dotnet watch`'s updates while a debugger is attached; probe 2026-12-15) |
| Blazor WebAssembly, browser side | not needed: VS Code's JavaScript debugger with `inspectUri` stopped in `Greeter.cs` in Brave **with no C# extension** (in VS Code); needs our `breakpoints` contribution | same | same | the C# extension's `blazorwasm` type (same mechanism) | same |
| Step into framework / SourceLink / decompiled sources | no (framework frames have no source) | no in this test (SourceLink resolver exists; framework frames had no source, +2.5 s start with symbol servers on) | decompiles, but only through a custom request (SharpIDE), not standard DAP | no | works (symbol servers + SourceLink) |
| .NET Framework / Mono | no (CoreCLR only) | no (CoreCLR; mobile/Mono-Android remote code exists) | no (its #61) | no | `clr` on Windows only |
| Platforms with prebuilt releases | linux x64/arm64, macOS arm64, Windows x64 (no macOS x64 since 3.2.0, no Windows arm64, no musl) | linux x64/arm64, macOS x64/arm64, Windows x64/arm64; universal build adds musl and arm | any (framework-dependent, .NET 11) | as netcoredbg (and the Open VSX extension gives Intel Macs the arm64 build: its `runtimeDependencies` map darwin x86_64 to `netcoredbg-osx-arm64.zip`) | all |
| Licence | MIT (bundles Roslyn scripting, dbgshim: MIT) | MIT (bundles the .NET runtime, Roslyn EE sources, dbgshim: MIT) | MIT | MIT | Microsoft's VS Code only |

Timings (DAP driver, Linux x64, the probe app): adapter start to `initialize` 5 ms (netcoredbg), 100 ms (clrdbg), 90 ms (SharpDbg); `configurationDone` to the first breakpoint 70 / 130 / 200 ms; in VS Code F5 to the paused line about 3 s with every adapter (build not included). Adapter memory at a breakpoint: 65 MB (netcoredbg), 134 MB (clrdbg), 139 MB (SharpDbg).

### With the Open VSX C# extension installed (conflicts)

`muhammad-sammy.csharp` 11.10.5 linked in, probe on: `check-own-debugger.mjs` with clrdbg (10 passed) and netcoredbg (9 passed), `check-f5-web-profile.mjs` with clrdbg (9/9). In every run our redirect took the `coreclr` session (log: "Probe: Startup (launch) through our own debugger"; clrdbg's `count [int]` naming and readable filters in the Variables and Breakpoints sections), and the extension's own `coreclr` provider did not get in the way. The failures in these runs are the check's, not the debugger's: the Call Stack section left the stopped thread collapsed (the DAP driver shows the frames for all three adapters), and in one run a breakpoint from the first part was still set when the terminal part ran (the app stopped before `ReadLine`); netcoredbg's `console` failure is the known one.

Two things a product has to decide, not seen as bugs here:
- **Who wins `coreclr`** is the order in which the providers were registered (ours came first because the solution activates us before a debug session activates the C# extension). That is luck, not a rule. A product should write `shinobi-dotnet` into the configurations it creates when our debugger is the choice, or redirect only by an explicit setting, so Microsoft's vsdbg is never replaced without asking.
- **Two `breakpoints` contributions** for C# (ours and the C# extension's) are harmless: VS Code merges them.

### Not verified

- macOS and Windows (nothing run there). clrdbg fixed a Windows start-up hang on 2026-12-10 (its #8); netcoredbg's Windows build is what the Open VSX extension users run today.
- Microsoft's VS Code with the C# extension installed and the probe on (only the Open VSX one was installed).
- Multiple startup projects (compound) through the probe: each part is a `coreclr` configuration, so it should be redirected the same way; not run.
- Aspire AppHost: with no Aspire extension it is a `coreclr` launch (redirected); service debugging needs DCP's IDE protocol either way (roadmap).

## What we gain, what we lose

Gain:
- One debugger in every editor (VS Code, VSCodium, Cursor, Windsurf) instead of "vsdbg in Microsoft's VS Code, netcoredbg elsewhere"; no licence question.
- The fixes we carry today for netcoredbg (Ctrl+F5, launch profiles) become ours by design; with clrdbg also `console`, logpoints, `DebuggerDisplay`, lambdas in Watch.
- Debugging works without any C# extension (for people who use another language server, e.g. DotRush or none).
- A place to put debugger features of our own later (a DAP proxy we own: message patches, custom requests such as Hot Reload).

Lose or risk:
- vsdbg is better at framework code (symbols, SourceLink), Set Next Statement and is maintained by Microsoft. Users of Microsoft's VS Code with its C# extension should keep it by default.
- Two debuggers registered for C#: if ours takes `coreclr` while Microsoft's extension is installed, users lose vsdbg without asking. The probe redirects every `coreclr` session; a product needs a rule (below).
- clrdbg is one person's project, 4 GitHub stars, 3 releases in two months (18.0.0 on 2026-10-18 to 18.2.1 on 2026-12-10), built for DotRush; SharpDbg (its upstream) has 356 stars and 22 NuGet versions but needs .NET 11 and has a hanging `runInTerminal`. netcoredbg is Samsung's, slow (one or two releases a year) but used widely (nvim-dap, the Open VSX extension, Tizen).
- Size: netcoredbg 3.4 MB per platform compressed (9 MB unpacked); clrdbg 40 to 43 MB per platform self-contained (99 MB unpacked), or 6 MB universal (16 MB) if the machine has .NET 10 or later (`rollForward: major`; a .NET 8-only machine cannot start it). Our VSIX is 1.6 MB today.
- Support load: debugger bugs reported to us that are the adapter's.

## What it would take to ship

| Part | Size |
|---|---|
| Which debugger runs: setting `shinobi.debug.engine` = `auto` (a C# extension's `coreclr` if installed, else ours) / `csharpExtension` / `clrdbg` / `netcoredbg`; with `auto` and no C# extension, the C# extension warning says the debugger is ours. Our configurations stay `coreclr` (launch.json stays portable); the redirect only happens when ours is chosen | S |
| Download on first use: pinned version + SHA-256 per platform (code exists for Mono Debug), into the extension's global storage, progress and offline message, the universal clrdbg when `dotnet --list-runtimes` has 10+ else the self-contained one; or bundle netcoredbg in platform VSIXes (CI and release change) | M |
| The proxy (already in the probe): message patches per adapter, logging, a clear error when the adapter is missing or fails to start | S |
| Breakpoints contribution and the `coreclr` checks that assume a C# extension (Attach to Process, `debuggerIsNetcoredbg`, the C# extension warning, Blazor's `ensureWasmDebuggingWithoutVsdbg`) | S |
| Blazor WebAssembly without the C# extension: our own compound of the server (our debugger, or `dotnet-run` for a standalone app) and a `pwa-chrome`/`pwa-msedge` launch with `inspectUri` (shown working here) | M |
| Docs (run-and-debug.md, settings.md, a comparison table like the one above), zh-cn, `THIRD-PARTY-NOTICES`, Playwright checks in CI with the adapter (the existing ones already run with `PW_OWN_DEBUGGER`) | M |
| macOS and Windows runs (CI has Windows; macOS by hand) | M |
| Hot Reload / Edit and Continue with the debugger attached: an `applyDeltas` request in the adapter (upstream), deltas from Roslyn's hot reload service in a process of ours, the update sent at save | XL, separate decision |

Total for a debugger choice without Hot Reload: **L** (about 1.5 to 2 weeks with the checks on three OSes).

Maintenance: follow the adapter's releases (bump version + hashes, run the debug checks); netcoredbg changes slowly, clrdbg fast. Expect issues "breakpoint not hit" that are the adapter's; we would forward them upstream.

## Upstream asks (drafts, nothing posted)

1. **netcoredbg, exception filters** (Samsung/netcoredbg, `src/protocols/vscodeprotocol.cpp`, `AddCapabilitiesTo`): "The `all` and `user-unhandled` exception filters accept a condition in `setExceptionBreakpoints.filterOptions` (a comma-separated list of exception types, or `!` to exclude), but the `initialize` response doesn't set `supportsCondition` on them, so VS Code greys out Edit Condition.... Could the filters announce `supportsCondition: true`, a `conditionDescription`, and readable labels ("All Exceptions", "User-Unhandled Exceptions")? Verified with 3.2.0-1092: sending the condition works." (No open issue found.)
2. **netcoredbg, `runInTerminal`** for `console: integratedTerminal|externalTerminal` (no issue found; #131 for `noDebug` is open since 2023).
3. **netcoredbg, a DAP request for Hot Reload** that maps to the existing `HotReloadApplyDeltas` (MI `-apply-deltas` takes the dll name and the metadata, IL and PDB deltas plus line updates): about 40 lines in `vscodeprotocol.cpp`; DAP has no standard request (microsoft/debug-adapter-protocol#398), so a custom one.
4. **SharpDbg / clrdbg**: `noDebug` (all three ignore it); SharpDbg's `runInTerminal` hang (`DOTNET_DefaultDiagnosticPortSuspend=1` with an empty `DOTNET_DiagnosticPorts`); `supportsCondition` on SharpDbg's filters.
5. **muhammad-sammy.csharp**: Intel Macs get `netcoredbg-osx-arm64.zip` (its `runtimeDependencies`, darwin x86_64 and arm64 both point there; netcoredbg 3.2.0 has no osx-x64 build, 3.1.3 had one). To confirm on an Intel Mac first.

## Answers to the brief's questions

- **Can the extension bring its own debugger?** Yes: a debug type of ours with a descriptor factory that starts the adapter over stdio, and a `coreclr` provider that redirects our configurations, works even when nobody contributes `coreclr`. VS Code needs a `breakpoints` contribution for C# from some extension, or F9 does nothing.
- **Start Without Debugging: whose bug?** The adapter's: netcoredbg, clrdbg and SharpDbg all ignore `noDebug` (DAP spec: "launch the program without enabling debugging"); vsdbg honours it. Our `dotnet-run` adapter is the right fix with any of them.
- **Exception Settings and inline values on any adapter?** Both are adapter-neutral: the filter condition works on all three, and our proxy can make netcoredbg offer it; our inline values provider handles both naming styles (`count`, `count [int]`).
- **Hot Reload with the debugger attached?** Not with any open adapter today; the engine part exists only in netcoredbg (MI). XL.
- **Blazor WebAssembly?** The browser side is VS Code's JavaScript debugger plus the app's debugging proxy; it worked here with no C# extension. Only the orchestration (start server + browser) would be ours.
