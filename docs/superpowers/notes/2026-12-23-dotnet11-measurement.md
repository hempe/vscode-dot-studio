# .NET 11 measurement (2.0 item ".NET 11 everywhere we test .NET 10"), 2026-12-23

Branch `test/2.0-dotnet11` (from 1.9). Work in progress; the final table is in the agent's report.

## How it was run

- Linux (local, Arch, Code - OSS unless noted): Microsoft's SDK 11.0.101 first in PATH and DOTNET_ROOT (runtimes 10.0.1, 11.0.1;
  no runtime 8), `PW_TFM=net11.0`, display :93.
- Windows: Playwright workflow run 51436559761, `os=windows-latest`, `tfm=net11.0` (commit 1, before the lib-debug-console change:
  check-debug-console*.mjs still wrote a net8.0 app there).

## Results so far

| Check | Linux net11 | Windows net11 |
|---|---|---|
| check-exception-settings | pass (netcoredbg part only: Code - OSS has no vsdbg) | pass |
| check-debug-console | fail run 1 (net8 app, no runtime 8: fixed in the check); run 2: integratedTerminal/externalTerminal not honoured (Code - OSS, netcoredbg) | pass (net8 app) |
| check-debug-console-open-vsx | fail run 1 (same net8 cause); run 2 pass | pass (net8 app) |
| check-debug-tests | pass | pass |
| check-f5-web-profile | pass | pass |
| check-attach | pass | pass |
| check-startup-profiles | fail twice: only one debug session (Shop.Cli's noDebug session missing) | pass |
| check-dotnet-watch | Hot Reload works; fail twice: "the browser was opened" (launchBrowser) | pass |
| check-blazor-wasm-debug | fail: Code - OSS has no Microsoft C# extension (blazorwasm type missing): environment | pass |
| check-aspire | pass (-f net11.0) | pass |
| check-aspire-orchestrator | pass | pass |
| check-template-wizards | fail run 1: Microsoft's SDK 11 classlib template offers only net11.0/netstandard (the check picked net8.0; fixed: netstandard2.1); run 2 pass | not run |
| check-scaffolding | fail run 1: Identity packages are 11.0.1 (the check expected 10.x; fixed); run 2 pass | not run |
| check-entity-framework | pass | not run |
| check-test-explorer | pass | not run |

## Linux, Microsoft's VS Code 1.151.1 (CODE_EXECUTABLE) and Microsoft's C# 11.10.7, net11

| Check | Result |
|---|---|
| check-exception-settings | pass (vsdbg and netcoredbg) |
| check-debug-console | pass (so the Code - OSS failures are netcoredbg ignoring `console`, a known upstream entry) |
| check-startup-profiles | pass |
| check-dotnet-watch | fail: only "the browser was opened" (launchBrowser) |
| check-blazor-wasm-debug | fail: "the profile's page opens in the default browser" (Ctrl+F5) and the hosted app's client breakpoint (Counter.razor) not hit; standalone F5/Continue and Open VSX parts pass |

## net10.0 baselines (same SDK 11.0.101)

- check-dotnet-watch (Microsoft's VS Code): the same single failure ("the browser was opened") on net10.0: not .NET 11's target but
  SDK 11's dotnet watch, which opens no browser at all here (by hand too: `dotnet watch --verbose run --launch-profile http` logs
  no browser launch, xdg-open never called, net10 and net11 apps). Roadmap "Upstream fixes we can contribute", draft
  docs/superpowers/upstream/dotnet-watch-11-no-browser-linux.md.
- check-startup-profiles (Code - OSS, netcoredbg): passes on net10.0, fails on net11.0 twice (one debug session instead of two);
  passes on net11.0 in Microsoft's VS Code and on Windows. Issue #184.
- check-blazor-wasm-debug: no net10 baseline possible with Microsoft's SDK 11 (its Blazor templates offer no `-f net10.0`). The two
  Linux net11 failures reproduced in a second run: issue #183.

## Other findings

- Microsoft's SDK 11.0.101 templates offer fewer frameworks than Arch's source-built SDK 11.0.101: classlib only net11.0 and
  netstandard2.x (Arch's also net10.0 and net8.0); blazorwasm no net10.0. check-template-wizards picked net8.0 (fixed: netstandard2.1).
- windows-latest already has SDK 11.0.101 installed (setup-dotnet: "already installed"), so dotnet there picked SDK 11 before this change.

## Follow-up (branch `fix/183-184-net11`, 2026-12-24): three of the failures were the checks, one is upstream and not .NET 11

- check-startup-profiles (#184): not netcoredbg and not the compound. Both sessions run (the debug toolbar's session list had
  "Web and Cli: Shop.Web" and "Web and Cli: Shop.Cli"), but the check read the Call Stack, a virtual list: below the paused
  Shop.Web session's threads and frames (six rows on screen) Shop.Cli's row was not in the page. Three of three runs with the F5
  part alone; the full check passed once on net11. The check now counts the toolbar's sessions.
- check-blazor-wasm-debug, Ctrl+F5 (#183): Ctrl+F5 opened the page, into lib.mjs's catch-all stand-in. The agent's shell had
  `BROWSER=true`, and lib.mjs took `dirname($BROWSER)` (".") as the check's own stand-in folder, so the check's `xdg-open` came
  after lib's. lib.mjs now takes BROWSER only when it names a file (`browserStandIn.mjs`).
- check-dotnet-watch, "the browser was opened": the same shells had `DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER=1`, which VS Code and its
  terminals inherited. By hand without it, SDK 11.0.101's dotnet watch opens `http://localhost:<port>` through `xdg-open` on Linux.
  The roadmap entry "dotnet watch (Microsoft's SDK 11.0.101) never opens the browser on Linux" and its draft are removed; lib.mjs
  starts VS Code without that variable.
- check-blazor-wasm-debug, the hosted client's breakpoint (#183): the C# extension opens the browser when the server's session
  starts, before the server listens (the check stops it in Program.cs first): the page is ERR_CONNECTION_REFUSED with net10.0
  (SDK 10.0.405) and net11.0 alike, and only Chromium's own reload of the error page loads the app. It came in time in some runs
  (net10.0 once, net11.0 once) and not in others; a reload over the DevTools protocol made the breakpoint hit at once. Upstream
  (roadmap "Upstream fixes we can contribute", draft `docs/superpowers/upstream/csharp-blazor-hosted-browser-before-server.md`);
  the check marks it XFAIL on exactly that page and reloads it.
