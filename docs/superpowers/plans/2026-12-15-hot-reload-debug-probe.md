# Probe: Hot Reload while debugging (roadmap 1.4, item 2)

Date: 2026-12-15. Branch `probe/hot-reload-debug` (from `origin/1.3`). Nothing of the feature is built.

**Verdict: not 1.4, and not 1.5 either as a feature.** Running `dotnet watch` and attaching the debugger to its app cannot give Hot Reload while debugging, with either C# extension. The .NET runtime blocks it in both directions: with a debugger attached it refuses the update, and once an update has been applied no debugger can attach. For 1.5 the only item is the docs: say plainly how Hot Reload works (the sentence is below) and correct the run-and-debug page, which says vsdbg was "not tried". The feature goes to "On request / later", to look at again when a debugger the C# extensions use applies code changes itself over DAP (see "What would make it possible").

## Setup

- Linux (Manjaro), .NET SDK 10.0.114, `net10.0`. The sample is `scripts/screenshots/sample` copied to `/tmp/hr-probe/<backend>-<time>/ws`, with a `/probe` endpoint (`app.MapGet("/probe", () => ProbeEndpoint.Value())`). Edits replace `src/Shop.Web/ProbeEndpoint.cs` on disk:
  - v1: `return $"v1:{b}"` on line 9.
  - v2, v2b (body edits that can be hot reloaded): a new line 9 `var c = b * 10;`, and `return $"v2:{c}"` moves to line 10.
  - v3 (rude edit): the class gets a base class (`ProbeEndpoint : System.Attribute`), with the same body as v2.
- vsdbg: VS Code 1.145.2 (Microsoft build, `.vscode-test`) with `ms-dotnettools.csharp` 11.10.7 (installed into `/tmp/hr-probe/ms-ext`, vsdbg in its `.debugger`). No C# Dev Kit.
- netcoredbg: VSCodium 1.143.1 with `muhammad-sammy.csharp` 11.10.5 (netcoredbg 3.2.0-1).
- `dotnet watch --non-interactive run --project … --launch-profile http`, the same command as our Start with Hot Reload. S4 uses `--no-hot-reload`.
- The attach goes through the VS Code API, as a feature would do it: `vscode.debug.startDebugging(folder, { type: 'coreclr', request: 'attach', processId })`. The app process is the apphost `bin/Debug/net10.0/Shop.Web`; its parent is `dotnet run --no-build -e …`, which `dotnet watch` starts. Breakpoints are VS Code's (`vscode.debug.addBreakpoints`), so a re-attached session gets them as well.
- Everything ran under Xvfb `:98` with its own `--user-data-dir` and `--extensions-dir` in `/tmp`. The scripts kill what they started.

### Scripts (`scripts/spikes/playwright/`, named `probe-*` so CI does not run them)

| Script | What it does |
|---|---|
| `probe-hot-reload-ext/` | A probe extension loaded with `--extensionDevelopmentPath`. It runs the scenarios S1–S5 and writes JSON lines: dotnet watch's output, the DAP `attach`/`setBreakpoints` answers, `stopped`/`breakpoint`/`terminated` events, the top stack frame of every stop, and what `GET /probe` returned. |
| `probe-hot-reload-run.mjs vsdbg\|netcoredbg` | Copies the sample, links the C# extension, starts VS Code or VSCodium with the probe extension and prints the log. Run with `unset WAYLAND_DISPLAY; ~/.heavy.sh xvfb-run -n 98 -s '-screen 0 1600x1000x24' node probe-hot-reload-run.mjs vsdbg`. `HR_PROBE_SCENARIOS=S3,S5` picks scenarios. |
| `probe-hot-reload-reattach.mjs` | netcoredbg over plain DAP, without an editor, against a console app: attach, detach, attach again, under `dotnet run`, under `dotnet watch`, and under `dotnet watch` with an applied update in between. |
| `probe-hot-reload-orphan.mjs` | Console app: does the old app end when `dotnet watch` restarts it (`--no-hot-reload` with a body edit, and Hot Reload with a rude edit), with and without netcoredbg attached? |

The logs are in `/tmp/hr-probe/` (local): `vsdbg-1797367818977/probe.jsonl`, `netcoredbg-1797367454814/probe.jsonl` (all scenarios), `netcoredbg-1797368078446/probe.jsonl` (S3 and S5 again, after the harness fix below), `reattach.txt`, `reattach2.txt`, `orphan.txt`.

Harness note: in the first netcoredbg run, S3 and S5 polled `/probe` to see whether the app was up. After the attach, that poll stopped at the breakpoint itself and made "ready" look 60 s late. The rerun waits on `/` (the Index page) instead. The numbers below come from the fixed runs.

## Results

### S1: dotnet watch with Hot Reload, debugger attached, body edit

|  | vsdbg | netcoredbg |
|---|---|---|
| Breakpoint at line 9 before the edit | verified, hit on line 9 (`v1:2`) | verified, hit on line 9 (`v1:2`) |
| dotnet watch on the edit (≈2 s after the save) | `The runtime failed to applying the change: Assembly updates cannot be applied while a debugger is attached.` then `Further changes won't be applied to this process.` | the same two lines |
| What runs after the edit | the old code: `/probe` still returns `v1:2`, also after a second edit (v2b) | the same |
| Breakpoints at the new lines 9 and 10 | **not verified**: "The source code is different from the original version. To allow this breakpoint to be hit: Add `"requireExactSource": false`…", no stop | **verified, and they stop in the old code**: on line 9 (old: `return`) and line 10 (old: `}`), while the editor shows the new text. The lines are wrong and nothing warns about it |
| dotnet watch restarts the app? | no. It gives up on the process; the app runs the old code until a rude edit or a restart | no |

So attaching to the app `dotnet watch` runs turns Hot Reload off for that process. This is the .NET runtime's rule (in-process `MetadataUpdater.ApplyUpdate` throws when a debugger is attached), not the debugger's: vsdbg and netcoredbg give the same message.

### S2: detach before the edit, let dotnet watch apply it, attach again

|  | vsdbg | netcoredbg |
|---|---|---|
| Edit with no debugger attached | `Hot reload succeeded.` and `/probe` returns `v2:20` | the same |
| Attach again to that process | **fails**: the `attach` answer is success, then the session ends at once (adapter "read error" 36 ms later) | **fails** the same way |
| Cause (`probe-hot-reload-reattach.mjs`, plain DAP) | (same runtime rule) | `configurationDone` fails with `0x80131c69` = `CORDBG_E_ASSEMBLY_UPDATES_APPLIED` ("The operation is not supported because assembly updates have been applied", dotnet/runtime `corerror.xml`). Control runs: attach, detach, attach again works under `dotnet run` and under `dotnet watch` as long as no update has been applied |
| Another edit after detaching | applied (`v2b:20`) | applied, 0.2 s after the save |

So "detach on save, let watch apply, re-attach" does not work either. After the first applied update, the process cannot be debugged at all until it restarts.

### S3: rude edit with the debugger attached, then attach to the new process automatically

|  | vsdbg | netcoredbg |
|---|---|---|
| dotnet watch | `Restart is needed to apply the changes.` The app shuts down cleanly, watch rebuilds and starts it again | the same |
| From the save to the new app process | 3.7 s | 3.9 s |
| From the new process to the attached session with its breakpoints sent | ≈0.3 s (the probe waits a fixed 2.5 s after `startDebugging`, so the logged `ms` ≈2.8 s is mostly that wait) | ≈0.3 s (breakpoint verified 0.4 s after the new process was seen) |
| Breakpoints at lines 9 and 10 in the new code | verified, hit on 9 and 10, `v3:20` | verified, hit on 9 and 10, `v3:20` |

This works with both backends, but it is a restart: the app's state is lost. It is the same as Restart (Ctrl+Shift+F5).

### S4: `dotnet watch --no-hot-reload` (every save restarts the app) with re-attach

Both backends: on the save, dotnet watch kills `dotnet run` (`Exited with error code 137`), but **the app process survives as an orphan** (parent pid 1), keeps port 5184, and the new app fails (`Hosting failed to start`, address in use, exit 134). The probe's re-attach then found no new app to attach to, and `/probe` kept answering `v1:2` from the orphan. `probe-hot-reload-orphan.mjs` shows that this happens **without a debugger too**:

```
== --no-hot-reload, body edit, no debugger
  old app 388246 (parent was dotnet run), after the edit app processes: 388246 (ppid 1), 388361 (ppid 388329)
  old app still alive: true, now a child of 1
== --no-hot-reload, body edit, netcoredbg attached
  old app still alive: true, now a child of 1
== Hot Reload, rude edit, no debugger
  old app still alive: false
== Hot Reload, rude edit, netcoredbg attached
  old app still alive: false
```

This is a `dotnet watch` problem on Linux with SDK 10.0.114, not ours. Our Start with Hot Reload does not use `--no-hot-reload`, so it is not affected.

### S5: rude edit while the app is stopped at a breakpoint

This is the usual moment to edit in Visual Studio. With both backends: `Restart is needed`, then dotnet watch waits about 6 s for the stopped app, kills `dotnet run` (137), and **the stopped app is left as an orphan** that holds the port. The new app fails with "address in use" (134), and the request that was stopped never gets an answer. A feature would have to end the debuggee itself, before dotnet watch restarts it.

### Alternatives: who can apply code changes under a debugger

- **The debugger applies the change (Edit and Continue through ICorDebug `ApplyChanges`).** This is how Visual Studio does it, and the only way around the runtime rule above.
  - **Microsoft's C# extension alone: no.** The `package.json` and `dist/extension.js` of `ms-dotnettools.csharp` 11.10.7 have no Hot Reload setting, command or code (`grep -i hotreload` finds nothing). vsdbg ships `Microsoft.VisualStudio.HotReload.RemoteContracts.dll`, but what drives it is **C# Dev Kit**: VS Code's docs say "With the C# Dev Kit extension installed, the debugger allows you to apply C# code changes while debugging", with the setting `csharp.experimental.debug.hotReload` (plus `csharp.debug.hotReloadOnSave`), .NET 8+ on Linux and macOS, only `.cs` files in ASP.NET Core, and "applying code changes without debugging is also not supported" (https://code.visualstudio.com/docs/csharp/debugging). We cannot depend on Dev Kit (its licence, and Microsoft's VS Code only). Visual Studio's own docs also list *Attach to Process* among the scenarios Hot Reload does not support (https://learn.microsoft.com/visualstudio/debugger/hot-reload).
  - **netcoredbg: the engine can, but not over the VS Code protocol.** netcoredbg 3.2 has the code (`HotReloadApplyDeltas` → `ICorDebugModule2::ApplyChanges`, then updated breakpoints and line maps), but only through its MI interpreter: `-gdb-set enable-hot-reload 1`, which must be set before a *launch* (on attach it returns `CORDBG_E_CANNOT_BE_ON_ATTACH`), and `-apply-deltas <dll> <metadata delta> <IL delta> <PDB delta> <line updates>` with delta files that something else has to produce (Samsung's Tizen tooling). `src/protocols/vscodeprotocol.cpp` has no such request, and the fork's `coreclr` adapter speaks the VS Code protocol. Checked in the binary (`strings`) and in the Samsung/netcoredbg source (last commit 2026-06-24).
- **`DOTNET_MODIFIABLE_ASSEMBLIES=debug` plus in-process delta application under a debugger.** This is exactly what `dotnet watch` already does (its startup hook `Microsoft.Extensions.DotNetDeltaApplier` shows up in the debugger's module list). The runtime refuses it whenever a debugger is attached (S1), and refuses a debugger after it has been used (S2). It is not an option with any debugger.

### What would make it possible (all outside our code; XL)

netcoredbg would need a DAP request for `apply-deltas` and a launch option for `enable-hot-reload` (an upstream change at Samsung), and the fork `muhammad-sammy.csharp` would need to pass them through. We would then produce the deltas from the saved files with Roslyn's hot reload service (`WatchHotReloadService`, what `dotnet watch` uses), in our Roslyn server extension or in a process of its own, send them to the debugger on save, and handle rude edits with a restart. This is the DotRush and own-debugger question in the roadmap. It is not a 1.4 or 1.5 item.

## Recommended design

Do not build "F5 = `dotnet watch` + attach". The only things it can do are already there:

- Hot-reloadable edits are refused as soon as the debugger is attached (S1), and the app silently keeps running the old code. With netcoredbg, breakpoints then stop on wrong lines of the old code.
- Rude edits restart the app, and attaching again works in about 4 s (S3). But that is Restart (Ctrl+Shift+F5) with extra steps, and it breaks when the app is stopped at a breakpoint during the edit (S5: orphan, port in use).

An automatic "restart debugging on save" (S3/S4 done properly: end the debuggee ourselves before restarting, because of the orphans in S4 and S5) would be about M (3–5 days with Playwright on Linux and Windows, docs and zh). Its value is low: Ctrl+Shift+F5 does the same in one key, and it is not Hot Reload, since the state is lost. Following "skip low-value VS features", leave it until someone asks in an issue.

### Effort and risks of what is recommended

- **Docs only, S (≤ half a day):** the README sentence below, `docs/run-and-debug.md` "The difference from Visual Studio" (it says vsdbg was "not tried"; now measured: the same refusal, and attaching after an applied update fails with `CORDBG_E_ASSEMBLY_UPDATES_APPLIED` on both), `docs/visual-studio-comparison.md` (the row "with the debugger attached it is not possible with netcoredbg" becomes "with either debugger"), and the roadmap Known bugs entry "Hot Reload with the debugger attached … revisit if … Microsoft's, in Microsoft's C# extension" (Microsoft's C# extension alone cannot either; only Dev Kit can). No new strings in the extension, so no zh entries.
- Risks of the watch+attach design, if anyone takes it up again: the stale code runs with no warning (S1), the breakpoints in stale code are on wrong lines with netcoredbg (S1), the debugger cannot come back after an applied update (S2), orphans keep the port (S4, S5), and it gets nothing from vsdbg without Dev Kit.

## Ship gate

- 1.4: **no**. No design passes the gate. Watch+attach fails on both backends for a reason in the runtime, and nothing in the probe was a bug of ours that we could fix.
- 1.5: **only the docs**, with this README sentence (replaces the line under "Debug > Start with Hot Reload"):

  > **Hot Reload:** Debug > Start with Hot Reload runs the project with `dotnet watch`, without the debugger: saved code changes apply to the running app, but breakpoints do not stop. While you debug (F5), code changes are not applied; restart with Ctrl+Shift+F5. The .NET runtime does not apply changes while a debugger is attached, and only Visual Studio and Microsoft's C# Dev Kit can make the debugger apply them (Edit and Continue).

- Roadmap: move "Hot Reload while debugging" from 1.4 to "On request / later", linked to the netcoredbg DAP request and the DotRush and own-debugger item, with a pointer to this probe.
