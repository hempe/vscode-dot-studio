# Exception settings: probe (1.7 roadmap item 3), 2026-12-17

Check-first probe for "Exception settings". Nothing built. Measured in the real editors under Xvfb `:97`:

- Microsoft's VS Code 1.145.2 + `ms-dotnettools.csharp` 11.15.9 (vsdbg)
- Code - OSS 1.138.0 + `muhammad-sammy.csharp` 11.10.5 (netcoredbg)

DotRush's debugger was read from source only, not run.

**Verdict: buildable for both, but there is almost nothing to build.** All three debuggers can break on chosen exception types through the same DAP feature: the **condition on the "All Exceptions" / `all` filter** (`filterOptions[].condition`, a comma-separated list of type names, or `!` plus a list to exclude). The syntax is the same for vsdbg, netcoredbg and DotRush's clrdbg. VS Code already has the UI for it: **Breakpoints section → right-click "All Exceptions" → Edit Condition...**.

- **vsdbg:** works today, with nothing from us.
- **netcoredbg:** the condition works when sent, but netcoredbg doesn't announce `supportsCondition` on its filters. VS Code therefore shows "Edit Condition..." greyed out. The fix is two fields in netcoredbg's `initialize` response (upstream or in the fork).
- **`exceptionOptions`** (DAP's per-type tree, which a Visual Studio-style exception-tree window would need) works **only in vsdbg**. netcoredbg answers `supportsExceptionOptions: false` and ignores it; clrdbg doesn't read it.

So a Visual Studio-like Exception Settings window would be Microsoft-only, and it would duplicate what the Edit Condition box already does.

## How it was measured

- `scripts/spikes/playwright/probe-exception-settings.mjs` (`PROBE_DEBUGGER=ms|open-vsx`) starts the editor with `probe-exception-ext/` as the development extension. Shinobi is not loaded. Commands:
  - `TMPDIR=/tmp/pw-ms-exprobe CODE_EXECUTABLE=.vscode-test/vscode-linux-x64-1.145.2/code PROBE_DEBUGGER=ms ~/.heavy.sh xvfb-run -n 97 ... node probe-exception-settings.mjs`
  - `PROBE_DEBUGGER=open-vsx ...` for the second run
  - `PROBE_ONLY=<regex>` limits the scenarios.
- The probe app is `probe-exception-app/`, a net10.0 console app with these exceptions:
  1. `InvalidOperationException` thrown and caught in user code
  2. a custom `ProbeCustomException` thrown and caught in user code
  3. `FormatException` thrown and caught inside `Lib.Helper.ParseInternally` (Lib is built optimized without symbols, so it is non-user code)
  4. `NotSupportedException` thrown in a user lambda and swallowed by `Lib.Helper.Swallow` (user-unhandled)
  5. an unhandled `ArgumentNullException` from `ThrowIfNull`
- The extension runs one launch per scenario:
  - A `DebugAdapterTracker('*')` logs all DAP traffic to `dap.jsonl`.
  - `stopAtEntry` is on. At the entry stop it sends its own `setExceptionBreakpoints` with `session.customRequest`.
  - At each exception stop it asks `exceptionInfo` and `stackTrace`, then continues.
  - Results go to `results.json`, and the menu of each Breakpoints-section filter row is screenshotted.
- Scenario `inject`: no entry stop. The extension's request is sent at the moment VS Code sends its own `setExceptionBreakpoints`, which is how an extension of ours would have to do it.

## Findings per debugger

### Microsoft's debugger (vsdbg, ms-dotnettools.csharp 11.15.9)

`initialize` response (excerpt):

```json
"exceptionBreakpointFilters":[
 {"filter":"all","label":"All Exceptions","default":false,"supportsCondition":true,
  "conditionDescription":"Comma-separated list of exception types to break on, or if the list starts with '!', a list of exception types to ignore. ..."},
 {"filter":"user-unhandled","label":"User-Unhandled Exceptions","default":true,"supportsCondition":true, ...}],
"supportsExceptionOptions":true,"supportsExceptionFilterOptions":true,"supportsExceptionInfoRequest":true,
"supportsExceptionConditions":true, "supportsSetJMCProjectList":true, ...
```

What VS Code sends by default is `{"filters":[],"filterOptions":[{"filterId":"user-unhandled"}]}`, so User-Unhandled is checked by default.

Stops per scenario (`[breakMode]`, type; app exceptions numbered as above; the `[unhandled]` crash stop at the end always comes, in every scenario, and is not repeated below):

| `setExceptionBreakpoints` | justMyCode | stops |
|---|---|---|
| VS Code default (user-unhandled) | default (on) | NotSupported [userUnhandled] |
| `filters: []` | on | none |
| `filters: ["all"]` | on | IOE, Custom, NotSupported, ArgumentNull (first chance, External Code). **No** FormatException inside Lib, no runtime-internal ones |
| `filters: ["all"]` | **false** | + ArgumentException inside `EncodingTable` (runtime start), + FormatException inside CoreLib (Lib's call) |
| `filters: ["user-unhandled"]` | on | NotSupported [userUnhandled] |
| `filters: ["user-unhandled"]` | false | none (no user/non-user split without JMC) |
| `filterOptions: [{all, condition:"System.InvalidOperationException"}]` | on | **IOE only**. Response `{"breakpoints":[{"verified":true}]}` |
| condition `"!System.InvalidOperationException"` | on | Custom, NotSupported, ArgumentNull, but **not IOE** |
| condition `"ProbeCustomException, System.InvalidOperationException"` | on | IOE, Custom |
| condition `"ProbeCustomException System.InvalidOperationException"` (space) | on | everything. Response `verified:false, "Syntax error in condition. Unexpected character near column 21"`: the list must be comma-separated |
| `exceptionOptions: [CLR/IOE always]`, no filters | on | IOE, + NotSupported [userUnhandled] |
| `exceptionOptions: [CLR never, CLR/IOE always]` | on | **IOE only** |
| `exceptionOptions: [CLR always, CLR/IOE never]` | on | Custom, NotSupported (thrown and userUnhandled), ArgumentNull, but **not IOE** |
| `exceptionOptions: [CLR userUnhandled, CLR/IOE always]` | on | IOE, NotSupported [userUnhandled] |
| `exceptionOptions: [CLR/IOE never]` + `filters:["all"]` | on | only NotSupported [userUnhandled]: **with `exceptionOptions` the `filters` are ignored** |
| `exceptionOptions` path without the `CLR` root (`[{names:[IOE]}]`) | on | ignored |
| `exceptionOptions: [CLR/System.FormatException always]` | false | FormatException inside CoreLib (needs JMC off to see non-user throws) |

Notes on vsdbg:

- Breaking on one type works both ways, through the condition and through `exceptionOptions`.
- With `exceptionOptions`, unlisted types fall back to vsdbg's default (userUnhandled) unless a root `CLR` entry sets the default.
- The custom exception's id is its full name without a namespace here (`CLR/ProbeCustomException`). Types are matched by full name.
- `justMyCode` interplay:
  - With JMC on (the default), "All Exceptions" skips throws inside non-user code (the FormatException inside the optimized, symbol-less Lib, and runtime-internal ones).
  - With JMC off, they stop too, and "User-Unhandled" no longer stops at all.
  - The same holds with a condition. To catch `FormatException` thrown inside a library, the user needs `"justMyCode": false`.
- `exceptionInfo` example: `{"exceptionId":"CLR/System.NotSupportedException","breakMode":"userUnhandled","details":{"typeName":"NotSupportedException","fullTypeName":"System.NotSupportedException",...}}`.

### Open VSX C# (netcoredbg, muhammad-sammy.csharp 11.10.5)

`initialize` response (excerpt):

```json
"exceptionBreakpointFilters":[{"filter":"user-unhandled","label":"user-unhandled"},{"filter":"all","label":"all"}],
"supportsExceptionFilterOptions":true,"supportsExceptionInfoRequest":true,"supportsExceptionOptions":false
```

- The filters have no `supportsCondition`, `description` or `default`, and the labels are the raw ids.
- VS Code sends `{"filters":[],"filterOptions":[]}` by default, so nothing is checked: the program runs through user-unhandled exceptions, unlike with vsdbg.

| `setExceptionBreakpoints` | justMyCode | stops (plus the final `[unhandled]` stop) |
|---|---|---|
| default / `filters: []` | on | none |
| `filters: ["all"]` | on **and** false (same) | ArgumentException in `EncodingTable` (runtime start), IOE, Custom, FormatException in CoreLib, NotSupported, ArgumentNull. **JMC does not limit "all"**: throws in non-user code stop too, unlike vsdbg |
| `filters: ["user-unhandled"]` | on | NotSupported [userUnhandled] (same as vsdbg) |
| `filters: ["user-unhandled"]` | false | none (same as vsdbg) |
| `filterOptions: [{all, condition:"System.InvalidOperationException"}]` | on | **IOE only** |
| condition `"!System.InvalidOperationException"` | on | all except IOE |
| condition `"ProbeCustomException, System.InvalidOperationException"` (comma) | on | IOE, Custom |
| condition `"ProbeCustomException System.InvalidOperationException"` (space) | on | IOE, Custom (netcoredbg turns commas into spaces) |
| any `exceptionOptions` (always / never / with `CLR` root / without) | on | **ignored**: only the unhandled stop, or the same stops as `filters` alone |

From the source (Samsung/netcoredbg `src/protocols/vscodeprotocol.cpp`, master of 2026-06):

```cpp
json filter{{"filter", entry.first}, {"label",  entry.first}};     // no supportsCondition
capabilities["supportsExceptionOptions"] = false; // TODO add implementation
...
if (findCondition->second[0] == '!') { ... negativeCondition = true; }
std::replace(..., ',', ' ');   // condition: type names separated by commas or spaces
```

VS Code: "Edit Condition..." is in the filter's context menu but **disabled** (screenshot `2026-12-17-exception-settings-probe/netcoredbg-edit-condition-disabled.png`), because the filter does not say `supportsCondition`. The feature is in the adapter, but the editor offers no way to reach it.

### DotRush (clrdbg, source only)

- DotRush downloads `JaneySprings/clrdbg` (MIT, a fork of SharpDbg) as its .NET debugger (`ClrdbgInstaller.cs`, version 18.1.0).
- `DotNet.Debugging.Adapter/ExceptionsFilter.cs` declares `all` ("All Exceptions") and `user-unhandled` ("User-Unhandled Exceptions", default true). Both have `SupportsCondition = true` and the same condition text as vsdbg (comma-separated, `!` excludes).
- `SetExceptionBreakpointsHandler.cs` reads `filters` and `filterOptions` and never reads `exceptionOptions`.
- So it would behave like vsdbg for the condition, and like netcoredbg for `exceptionOptions` (not supported). Not run: to measure when DotRush (#27) comes back.

## What VS Code already gives

- **Breakpoints section:**
  - one checkbox per filter: "All Exceptions" / "User-Unhandled Exceptions" with vsdbg, "all" / "user-unhandled" with netcoredbg
  - **Edit Condition...** on each filter with `supportsCondition` (vsdbg: enabled, screenshot `vsdbg-edit-condition.png`; netcoredbg: disabled)
  - The condition is kept per workspace and sent as `filterOptions[].condition`. Measured: a condition string sent this way breaks only on the listed types, or on everything but them with `!`.
- **Command "Debug: Toggle Exception Breakpoints"** (`debug.toggleExceptionBreakpoints`): a quick pick of the filters. It has no conditions.
- **No extension API** to read or set exception filters or their conditions. `vscode.debug.addBreakpoints` takes only source and function breakpoints. An extension can only send its own `setExceptionBreakpoints` with `session.customRequest`.
  - Measured (`inject` scenario, both debuggers): sent when VS Code sends its own request, it arrives before `configurationDone`:

    ```
    initialize > launch > setFunctionBreakpoints > setExceptionBreakpoints > setExceptionBreakpoints(ours) > configurationDone
    ```

    It takes effect from the first line, and both debuggers broke only on IOE and Custom.
  - But it **replaces** VS Code's request, not adds to it. Ours dropped the user-unhandled filter VS Code had sent, and the NotSupported stop vanished. VS Code also re-sends its own state whenever the user ticks a box in the Breakpoints section, which silently drops ours.
  - So an extension-owned list fights the editor's own state.

## What a UI of ours could add, and the smallest useful thing

A Visual Studio-style window (a tree of ~200 CLR types with Thrown / User-unhandled checkboxes) would have these problems:

- It needs `exceptionOptions`, so it would be Microsoft's debugger only.
- It needs the injection above, which conflicts with the Breakpoints section.
- It duplicates a text box VS Code already has.
- The user dislikes that window.

**Not recommended.**

Smallest useful design, in order of value per effort:

1. **Docs** (S, half a day, zh-cn included). A "Break on specific exceptions" part in `docs/run-and-debug.md` (today it is one sentence, line 185), covering:
   - where the filters are, and that User-Unhandled is on by default with Microsoft's debugger and off with the Open VSX one
   - Edit Condition with the three forms (`System.InvalidOperationException`, `A, B`, `!System.Threading.Tasks.TaskCanceledException`): comma-separated, full type names
   - that throws inside libraries and the framework stop only with `"justMyCode": false` (Microsoft's debugger)
   - the netcoredbg gap

   One row in `visual-studio-comparison.md` ("Exception Settings window → Breakpoints section, Edit Condition"). This covers Visual Studio's main uses (break when X is thrown, ignore `TaskCanceledException`), with no code.
2. **netcoredbg: announce `supportsCondition`** (S upstream). A Samsung/netcoredbg PR adding `supportsCondition: true` and a `conditionDescription` to both filters in `AddCapabilitiesTo`, and readable labels ("All Exceptions" / "User-Unhandled Exceptions") while there. The fork (muhammad-sammy.csharp) picks it up with its next netcoredbg. With that, Edit Condition works in VSCodium too, and point 1 covers both debuggers. Upstream rule: check first for an open issue about it. Until then the docs say "Open VSX C#: the condition can't be edited yet".
3. **Optional, only on request: "Break When Thrown" from the exception stop** (M, 2–3 days with a Playwright check on both). When stopped on an exception, a command in the debug toolbar / Call Stack context offers "Break when System.X is thrown" and "Don't break on System.X" (`exceptionInfo` gives the full type name on both).
   - Because there's no API to edit the filter's condition, it would have to keep its own list and inject it in a tracker, merged with VS Code's last request (re-sent after each VS Code `setExceptionBreakpoints`), so ticking a box doesn't drop it.
   - Measured to work on both debuggers. The fragile part is the merge with VS Code's state, and the list is invisible in the Breakpoints section, so users see two places.
   - Park it under "On request" unless point 1 turns out not to be enough.

Recommendation for the roadmap entry: replace item 3 with point 1 (S) plus point 2 (an upstream PR, S), and move point 3 to "On request".

## Files

- `scripts/spikes/playwright/probe-exception-settings.mjs`: the driver
- `scripts/spikes/playwright/probe-exception-ext/`: the probe extension (tracker, scenarios)
- `scripts/spikes/playwright/probe-exception-app/`: the console app and the symbol-less library
- `docs/superpowers/plans/2026-12-17-exception-settings-probe/`: the two context-menu screenshots
- Raw outputs, not kept (they are in `/tmp`): `/tmp/pw-ms-exprobe/probe-exception-0OqiAH/out` and `-PjPla1/out` (vsdbg), `/tmp/probe-exception-Fy8X8y/out` and `-V3ZHbv/out` (netcoredbg), each with `results.json`, `dap.jsonl` and screenshots.
