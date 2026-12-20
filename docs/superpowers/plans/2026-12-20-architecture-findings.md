# Architecture findings (2026-12-20)

Status: done: 1 (core model), 2 (extension.ts + loaders); next: 3 (webview providers + messages); not reached: 4, 5, 6, 7, 8

Builds on `2026-12-20-architecture-review.md` (map, coupling, test pyramid, 8-step plan). Read-only review at `571a7828`+ (branch `docs/architecture-review`). Each entry: area, file:line, what, why it matters, fix, size.

## 1. Core model (`core/Solution.ts`, `core/Project.ts`, `services/solution/solutionService.ts`)

### 1. The core cycle closes through exactly three model edges
- **area:** core model / debug / build
- **file:line:** `src/core/Solution.ts:9` (`DebugConfigService`), used at `:296`, `:299`, `:1055`, `:1077`; `src/services/debug/debugConfigService.ts:8-9` (`activeBuild`, `dotnetTaskProvider`); `src/services/build/activeBuild.ts:1,12` and `src/services/build/dotnetTaskProvider.ts:4,71,97` (`SolutionService.getActiveSolution()`); `src/services/solution/solutionService.ts` → `Solution`.
- **what:** `Solution` imports `DebugConfigService` for four things only: read the startup project (`:296`, `:1077`), read the launch.json framework (`:299`), and write the startup configuration in `setStartupProject` (`:1055`, plus `StartupChoice.chooseSingle` at `:1057`). `DebugConfigService` needs `activeProjectBuild` (one call, `debugConfigService.ts:354`), which reaches back to the global `SolutionService.getActiveSolution()` only to get `configurationModel` and `solutionPath` (`activeBuild.ts:12-17`).
- **why it matters:** this one edge pulls all of debug (Blazor, Aspire, monoDebug, dev cert, browsers: `debugConfigService.ts:1-25`, 25 imports) into everything that imports the model, the 131-file radius in the review.
- **fix (smallest cut):** take the three reads/one write out of `Solution`: (a) move `setStartupProject` (`Solution.ts:~1040-1068`) to a function in `services/debug` (`setStartupProject(solution, path, ask, profile)`); callers are 5: `startupStatusBar.ts:56`, `orchestrationCommand.ts:54,229`, `solutionFileActions.ts:327`, `StartupProjectsPanel.ts:156`; (b) `Solution` gets `startupReader: { project(): string|null; framework(): string|null }` injected by `SolutionService` (wired from `extension.ts`), replacing the import. Removing that single import breaks the 9-file cycle; `activeBuild`'s global read can stay for now.
- **size:** S–M

### 2. `Solution`'s startup-project "cache" is bypassed on every read
- **area:** core model
- **file:line:** `src/core/Solution.ts:70-71`, `:280-311` (`handleLaunchJsonChanged` → debounced `refreshLaunchJsonCache`), `:1073-1085` (`getStartupProject`)
- **what:** `getStartupProject()` calls `DebugConfigService.getStartupProject()` (a launch.json read) every time and overwrites the cache, so the launch.json watcher + debouncer only matter for `_cachedFramework`. Meanwhile 10 other call sites read `DebugConfigService.getStartupProject()` directly (`extension.ts:125,601,648`, `startWithHotReload.ts:99`, `startProfile.ts:219,242`, `efCommands.ts:226`, `startupStatusBar.ts:19`, `renameActions.ts:27`, `StartupProjectsPanel.ts:120`) and 3 go through `Solution` (`solutionTreeService.ts:36`, `frameworkDropdownService.ts:90`). Two owners of one state; which one a feature uses is arbitrary.
- **why it matters:** this is the "shared startup state" the review links to `f7532d43`; a change to how startup is stored has to find 13 readers in two APIs.
- **fix:** one owner: a `StartupState` (in `services/debug`) that holds the value, refreshes on the launch.json watcher (moved out of `Solution.ts:258-275`) and fires `onDidChange`; `Solution.getStartupProject` and the 10 direct reads call it. Delete `_cachedStartupProject`.
- **size:** M

### 3. `Project` asks the global solution for its own framework
- **area:** core model
- **file:line:** `src/core/Project.ts:35,789` → `src/services/project/projectFramework.ts:1,8,13`
- **what:** `Project.frameworkNames()` calls `activeFrameworkOf(this._projectPath)`, which goes to `SolutionService.getActiveSolution()`, looks the project up by path and asks the solution for the active framework. The project already gets closures from its owner (`Solution.ts:579-580`: `isUnloaded`, project paths).
- **why it matters:** second path of the core cycle (`Project → projectFramework → solutionService → Solution → Project`); a `Project` in a test needs the static `SolutionService` set up, and a project of a solution that is not the active one (temporary solution, during `switching`) reads the wrong solution's framework.
- **fix:** add a third constructor closure `activeFramework: () => string | null` passed from `Solution.ts:579` (`() => this.getActiveFramework()`); `frameworkNames` uses it and its own `frameworks`. `projectFramework.ts` stays for the other callers.
- **size:** S

### 4. `retarget` leaves the old watcher's listeners in `_disposables`
- **area:** core model / lifecycle
- **file:line:** `src/core/Solution.ts:180-191` (`retarget`), `:245-257` (`setupFileWatcher`)
- **what:** `retarget` disposes `_fileWatcher` and calls `setupFileWatcher` again, which pushes three new listener disposables and the new watcher into `_disposables`; the old watcher and its three listeners stay in the array (disposed twice at the end). Each Save As of a temporary solution grows the list by 4.
- **why it matters:** small leak, but it shows the pattern "one `_disposables` bag for things with different lifetimes"; the same holds for `Project.ts:1086-1103`, where folder watchers are only ever added (`_folderWatchers.set`, no `delete` anywhere) and released at `dispose`.
- **fix:** keep the per-file watcher in its own `vscode.Disposable.from(watcher, ...listeners)` field and dispose/replace that one.
- **size:** S

### 5. Project subscriptions are not tied to the project's removal
- **area:** core model / lifecycle
- **file:line:** `src/core/Solution.ts:583-587` vs `:560-565`
- **what:** `project.onDidChange(...)` and `project.onDidChangeFrameworks(...)` return disposables that are dropped. A project removed by an incremental reload (`:564 project.dispose()`) only stops firing because `Project.dispose` disposes its emitters (`Project.ts:1139-1140`). Any future listener that outlives the emitter (or a `Project` kept by a pending evaluation that fires after dispose: there is no `_disposed` guard in `Project`, unlike `Solution.ts:114`) forwards into a solution that no longer lists it.
- **fix:** store the two disposables with the project (a `Map<string, Disposable>`) and dispose them with it; add a `_disposed` guard to `Project`'s timers/evaluation callbacks (`Project.ts:331,970,981`).
- **size:** S

### 6. Project initialization is a 100 ms poll
- **area:** core model
- **file:line:** `src/core/Solution.ts:607-616` (`waitForProjectInitialization`)
- **what:** for every project the solution polls `project.isInitialized` every 100 ms for up to 5 s instead of awaiting a promise. A project that takes longer than 5 s is silently treated as ready.
- **why it matters:** tests with fake projects pay real wall-clock (fake timers needed), and the 5 s cliff is an untested branch on big solutions.
- **fix:** `Project` exposes `readonly ready: Promise<void>` resolved at the end of its init; `Solution` awaits `Promise.all`.
- **size:** S

### 7. `SolutionService` is 11 static mutable fields
- **area:** core model / shared state
- **file:line:** `src/services/solution/solutionService.ts:34-58`
- **what:** `activeSolution`, `opening`, `openTail`, `openRequests`, `latestOpening`, `activeSolutionListeners`, `lastLoadError`, `temporaryRoot`, `temporaryHome`, `closed`, `reopening`, `switchDepth`, `replacing`: all static. Every test that touches it shares them across the file; no reset exists besides `dispose`.
- **why it matters:** the switching/reopen state machine (`:190-410`) is the part with the most bugs (#32 file replaced on disk) and cannot be instantiated twice in a test; features read it as a global (finding 1, 3), which is what makes the cycle.
- **fix:** make it a class instance created in `extension.ts` with a static `SolutionService.current` facade kept for existing callers; new code receives the instance.
- **size:** M

## 2. Activation (`src/extension.ts`, `src/features/loaders.ts`)

### 8. Nine static singletons initialized by hand, order-dependent
- **area:** activation / shared state
- **file:line:** `src/extension.ts:168-185` (`BuildConfiguration`, `StartupChoice`, `SlnxMigration`, `LegacyConfigOffer`, `NuGetV3Offer`, `FrameworkChoice`, `SolutionDiscovery`, `UnloadedProjects`, `ShowAllFiles` `.initialize(context.workspaceState)`), plus `setExtensionStoragePath`, `initializeMonoVsTest`, `initializeTemplates`, `SolutionService.setTemporaryRoot`, `ProjectItemsService.instance.useBuild(activeProjectBuild)` (`:170`)
- **what:** each is a static class holding a `Memento`; nothing enforces that `initialize` ran before first use, and `activate` calls `openFileWithoutFolder` (`:181`) between them, before `UnloadedProjects.initialize` (`:182`). `ProjectItemsService.useBuild(activeProjectBuild)` is the hidden wire that makes every project evaluation read the global solution (finding 1).
- **why it matters:** order bugs only show in the real editor; every unit test of a consumer has to remember the right `initialize` calls (or mock the static); adding a feature means editing this block (one of the `extension.ts` merge conflicts).
- **fix:** a `services/state.ts` that builds them from `context` in one function (`initState(context)`) and is the only caller; first step of the registry in plan step 7. No behaviour change.
- **size:** S

### 9. "Startup changed → refreshStartup + refresh tree" wired five times
- **area:** activation
- **file:line:** `src/extension.ts:463-466` (`BuildConfiguration.onDidChange`), `:471-474` (`StartupChoice.onDidChange`), `:612-620` (`UnloadedProjects.onDidChange`), `:645-655` (launchSettings watcher), `:124-129` and `:573-582` (`DebugConfigService.refreshStartupConfiguration` on extension / settings change)
- **what:** six sources each call `refreshStartup()` or `DebugConfigService.refreshStartupConfiguration()` and then `solutionWebviewProvider.refresh()` and sometimes `startupStatusBar.refresh()` (only the launchSettings path refreshes the status bar, `:654`). Nothing debounces them: a configuration switch that also changes unloaded state rewrites launch.json twice.
- **why it matters:** inconsistent (status bar not refreshed on `BuildConfiguration`/`StartupChoice` change, unless it listens itself) and untestable: the wiring is inside `activate()`; the startup state has no owner (finding 2).
- **fix:** one `StartupState.invalidate(reason)` (debounced) that the six sources call, and that fires one `onDidChange` the tree and status bar subscribe to; lives with finding 2's owner.
- **size:** M

### 10. `activate()` is 600 lines of closures; nothing in it is testable
- **area:** activation
- **file:line:** `src/extension.ts:~100-690` (41 `registerCommand`, 26 `context.subscriptions.push`, 3 `SolutionService.onDidChangeActiveSolution` subscribers at `:213,246,255`, 4 global file watchers at `:625,626,643,661`)
- **what:** handlers (`handleFileChange :135`, `handleLaunchSettingsChange :644`, `handleBuildPropsChange :662`, `reevaluateAllProjects :283`, the lazy `loadTestExplorer :199` and `nugetEditorProvider :293`) are closures over local variables (`testExplorer`, `solutionWebviewProvider`), so no test can call them; the only coverage is Playwright.
- **why it matters:** `handleBuildPropsChange` decides between `reevaluateProjectsUsing` and `reevaluateAllProjects` (#59) and `OwnWrites` skipping: behaviour with real bugs, reachable only through a real file watcher.
- **fix:** move each watcher block into `services/watchers/<name>.ts` exporting `register(context, deps)` with the handler as an exported function; `activate` calls them. Start with `buildPropsWatcher` and `launchSettingsWatcher` (both pure decisions + calls).
- **size:** M (S per block)

### 11. Feature context is passed by writing static fields with `??=`
- **area:** loaders
- **file:line:** `src/features/loaders.ts:34-115` (10 `X.extensionUri ??= context.extensionUri` / `.state ??= ...` / `.manifest ??=` / `.nls ??=`)
- **what:** each lazy feature is a class with static `extensionUri`/`state` that the loader sets on first load; if `initFeatures` has not run (`context` undefined, `:14`) the fields stay unset and the panel fails later with an undefined URI, not at the load.
- **why it matters:** tests of panels set statics by hand; a feature loaded before `initFeatures` (it is called at `extension.ts:189`, after `openFileWithoutFolder` and the temp-folder cleanup) silently lacks context.
- **fix:** `lazy` takes `(ctx: ExtensionContext) => Promise<T>` and throws if `context` is missing; features take a `FeatureContext` argument (`create(ctx)`) instead of statics. Can be done feature by feature.
- **size:** S per feature

### 12. Watcher listeners not registered as disposables
- **area:** activation / leaks
- **file:line:** `src/extension.ts:629-635`, `:656-658`, `:675-677` (12 `onDidX(...)` whose return values are dropped)
- **what:** the listeners only die because the watchers are pushed into `context.subscriptions` at `:680-683`. Harmless today; a watcher that is ever re-created (as `Solution.retarget` does, finding 4) would leak its listeners.
- **fix:** pass `context.subscriptions` as the third argument (as `Solution.ts:252-254` does), or comes free with finding 10.
- **size:** S
