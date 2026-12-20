# Architecture findings (2026-12-20)

Status: done: 1 (core model), 2 (extension.ts + loaders), 3 (providers + messages), 4 (nuget), 5 (debug), 6 (solution file formats), 7 (React webviews), 8 (Playwright lib.mjs); all areas reached (time-boxed; each area has more to find)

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

## 3. Webview providers and message contracts

### 13. One `BackendCmd` union for two webviews; neither switch is exhaustive
- **area:** message contracts
- **file:line:** `src/types/commands/backend.ts:8-172` (24 commands: 15 NuGet, 9 Solution Explorer); `src/webview/providers/SolutionWebviewProvider.ts:346-491` (8 cases, `default: log.debug('Unknown message command')`); `src/webview/providers/NuGetCustomEditorProvider.ts:138-228` (16 cases, `default: log.warn`)
- **what:** both providers take `message: BackendCmd`, so the type system allows the Solution Explorer to send `installPackage` and the NuGet editor to send `moveNodes`; each `default` swallows the other half. No `never` check exists in any provider (`grep ': never\|assertNever' src/webview/providers` = 0), so a new command added to the union and forgotten in the provider compiles and is logged at debug level only.
- **why it matters:** CLAUDE.md's rule "add the type and handle it on both sides" is not checked by anything; a forgotten handler is a silent no-op that only Playwright can find. Changing a NuGet command recompiles/re-tests the Solution Explorer's contract.
- **fix:** split into `SolutionBackendCmd` and `NuGetBackendCmd` (`BackendCmd` = their union for back-compat), type each provider's handler with its own, and end each switch with `default: assertNever(message)`. Same for `UICmd` (`ui.ts`).
- **size:** S

### 14. The messaging helper and a model type live in a webview folder and are imported by the extension host
- **area:** message contracts / bundle boundary
- **file:line:** `src/webview/nuget-view/shared.ts:1-5,71-73` (`sendToUi(webview: vscode.Webview, cmd)`, `sendToBackend`, `LocalNuGetPackage`); imported by host code `SolutionWebviewProvider.ts:16`, `NuGetCustomEditorProvider.ts:12`, `providers/solution/newItemHandlers.ts:9`, `providers/nuget/nugetMessageHandlers.ts:7`, and `services/nuget/nugetManagerService.ts:18` (a service importing a webview file); and by the *Solution Explorer* webview `solution-view/hooks/useVsCodeApi.ts:4`, `solution-view/components/SolutionTree.tsx:11`. Four test files mock it by path.
- **what:** one file is both sides of the boundary (it `import type * as vscode` and imports `services/nuget/types`); the Solution Explorer webview depends on the NuGet webview's folder.
- **why it matters:** a NuGet webview change is in scope for Solution Explorer tests and for host tests; the "webview must not reach vscode/Node" rule is held only by `import type`.
- **fix:** move `sendToUi` to `src/webview/providers/post.ts` (host), `sendToBackend` to `src/webview/shared/backend.ts` (browser), `LocalNuGetPackage` to `services/nuget/types.ts`; leave re-exports in `shared.ts` for one release.
- **size:** S

### 15. Two contract styles, no validation of incoming messages
- **area:** message contracts
- **file:line:** Solution/NuGet use `src/types/commands/{backend,ui}.ts`; the 12 other webviews use one file each (`src/types/{configurationManager,errorList,options,templateWizard,projectProperties,refactoring,scaffolding,startupProjects,dotnetTools,publish,resx}.ts`); every listener casts the raw message (`(request: XRequest) =>` at `ConfigurationManagerPanel.ts:57`, `DotnetToolsPanel.ts:66`, `StartupProjectsPanel.ts:56`, `PublishPanel.ts:65`, `ProjectPropertiesPanel.ts:138`, `OptionsPanel.ts:99`, `ErrorListViewProvider.ts:38`, `TemplateWizardPanel.ts:38`, `ResxEditorProvider.ts:55`, `RefactoringPanel.ts:40`, `ScaffoldWizardPanel.ts:144`).
- **what:** the per-feature style (`types/<feature>.ts` with `Request`/`Message`) is the better one (it is what plan step 4 asks for); the two oldest webviews do not follow it. Nothing checks at runtime that `type` is known.
- **why it matters:** plan step 4 (contract tests per webview) needs one shape to write one test helper.
- **fix:** move Solution/NuGet to `types/solutionExplorer.ts` and `types/nuget.ts` in the same `Request`/`Message` form (follows from 13); a shared `contractTest(requests, handler)` jest helper that sends every `type` of the union and fails on the `default` branch.
- **size:** M

### 16. Nine panels copy the same singleton/lifecycle code
- **area:** providers / duplication
- **file:line:** `ConfigurationManagerPanel.ts:24-90`, `DotnetToolsPanel.ts:33-80`, `StartupProjectsPanel.ts:24-72`, `OptionsPanel.ts:52-115`, `ProjectPropertiesPanel.ts:47-160`, `PublishPanel.ts:33-66` (per-key map), `RefactoringPanel.ts:11`, `TemplateWizardPanel.ts:21`, `ScaffoldWizardPanel.ts:142`
- **what:** each has `static extensionUri` (set by loaders, finding 11), `static current`, `show()` with `reveal` or create, `createWebviewPanel(..., { enableScripts, retainContextWhenHidden, localResourceRoots: [out/webview] })`, `onDidReceiveMessage(... handle().catch(post error))`, `onDidDispose(current = undefined; subscriptions.forEach(dispose))`, and (Configuration Manager, Startup Projects) the same "follow the active solution, debounce its `onDidChange`" block (`ConfigurationManagerPanel.ts:68-90`). Error handling differs: `ProjectPropertiesPanel.ts:138` uses `void this.handle(request)` (catch inside), the others `.catch` at the listener. All nine share one HTML shell named `TemplateWizardWebview` (`views/`).
- **why it matters:** a lifecycle fix (e.g. a leaked subscription) has to be made nine times; the shell's name hides that it is shared.
- **fix:** `abstract class SingletonPanel<Req, Msg>` (or a `createPanel({ viewType, title, entry, handle })` function) owning creation, reveal, `post`, error reply and dispose; `followActiveSolution(onChange)` helper; rename `TemplateWizardWebview` to `PanelWebview`. Migrate one panel per PR.
- **size:** M

### 17. Listener disposables thrown into `[]`
- **area:** providers / leaks
- **file:line:** `src/webview/providers/SolutionWebviewProvider.ts:158-162` (`onDidReceiveMessage(..., undefined, [])`), `:164` (`onDidChangeVisibility` return dropped); `NuGetCustomEditorProvider.ts:118-131` (same `[]`)
- **what:** the subscriptions go into a fresh array nobody disposes. They end with the webview today; the Solution view is resolved twice (sidebar and secondary sidebar, CLAUDE.md) and re-resolved after a move, and `:170-172` already had to fix the same leak for the active-editor listener.
- **fix:** collect them in a per-resolve `DisposableStore` disposed in `webviewView.onDidDispose`.
- **size:** S

## 4. NuGet services (`src/services/nuget`, 45 files, 7238 lines)

### 18. Package details are cached by id only, whatever sources were asked
- **area:** nuget / caching (likely bug)
- **file:line:** `src/services/nuget/nugetV3Service.ts:182-201` (`cacheKey = \`${packageId}\``, 10 min); caller `packageBrowseService.ts:105-117` (`getPackageDetails(packageId, source?)` passes `[source]` or all configured sources)
- **what:** a lookup with one source (`PackageBrowseService.getPackageDetails(id, source)`, tested at `packageBrowseService.test.ts:223`, `packageBrowseMapping.test.ts:83`) and a lookup with all sources share one entry: whichever ran first answers the other for 10 minutes. Same for two solutions with different `nuget.config` in one session (the source list differs, the key does not). Also case-sensitive (`Serilog` vs `serilog` are two entries), while NuGet ids are not.
- **why it matters:** wrong `sourceNames`/`sourceVersions` in the feed filter of Updates/Consolidate (#11 territory) after switching solution or source; not reproducible in a fresh session, so it looks flaky.
- **fix:** key = `packageId.toLowerCase() + '|' + sources.map(s => s.url).join(',')`; test: two calls with different source lists both hit the network.
- **size:** S

### 19. Six cache implementations with their own TTLs and invalidation
- **area:** nuget / caching
- **file:line:** `nugetV3Service.ts:35` (`requestCache`, generation counter `:38`), `:41` (`PersistentCache`, disk), `:175` (`packageCache`, 10 min), `:359` (`serviceIndexCache: Promise<any>`, 10 min, keyed by URL without the token, so a tokenless in-flight request is shared with a token one); `lookupCache.ts:6` (`LookupCache`, found/failed TTLs, used by `projectFileNuGet.ts:66`); `packageGraph.ts:256,277` (module-level, by mtime, unbounded); `packageBrowseService.ts:153` (`sourcesCache`)
- **what:** `clearCaches()` (`nugetV3Service.ts:86-93`) clears four of them; `LookupCache` instances, `sourcesCache` and the graph caches are not reached by Refresh (`NuGetCustomEditorProvider.ts:157`) or by a source change (`sourceManagement.ts:91,106,128`). So after "Refresh" the project-file hover/underline (`projectFileNuGet`) can still show the old answer until its own TTL.
- **why it matters:** each cache is a separate stale-data bug class; tests for any of them must reset static state of `NuGetV3Service` (all fields are `static`).
- **fix:** let `LookupCache` (already generic, with found/failed TTLs) be the one in-memory cache; give it a shared `generation` from a small `nugetCaches.ts` (`invalidateAll()`, `onDidInvalidate`) that Refresh and source edits call; `PackageBrowseService.sourcesCache` and `LookupCache` subscribe. Type `serviceIndexCache` (`ServiceIndex` interface) and key it with the token.
- **size:** M

### 20. Failures collapse into `null`
- **area:** nuget / error handling
- **file:line:** `nugetV3Service.ts:203-217` (every source failed → `return null`), `:277` (`getDetailsFromSource` → `null`), `packageBrowseService.ts:105-125`
- **what:** "not on any feed", "feed unreachable" and "401" all reach the UI as `null`; the reason only goes to the log (`unreachable.shouldWarn`, #12). The webview cannot tell the user the feed is down vs. the package does not exist.
- **why it matters:** the Azure DevOps feed (target use case) fails with an expired token as "no versions"; `setFeedSources`/expired-token messaging (`extension.ts:192`) is a side channel for the same fact.
- **fix:** return `{ package: NuGetPackage | null; failures: { source: string; reason: string }[] }` from `NuGetV3Service.getPackageDetails` internally; keep the public `PackageBrowseService.getPackageDetails` signature and add a variant for the NuGet editor.
- **size:** M

(Checked and fine: the NuGet editor's refreshes are coalesced per webview, one running and one queued, `NuGetCustomEditorProvider.ts:249-279`; the request cache ignores answers from before a clear via `cacheGeneration`, `nugetV3Service.ts:44-56`.)

## 5. Debug (`src/services/debug`)

### 21. The startup project is re-derived from two JSON files on every read, synchronously
- **area:** debug / startup state
- **file:line:** `src/services/debug/debugConfigService.ts:52-60` (`getStartupProject`, `getActiveFramework`) → `:109-140` (`readStartupBuild`: `readStartupConfig(launch.json)`, `fs.existsSync` + `readFileSync` + `parseJsonc(tasks.json)`, finds the `StartupPreBuild` task's `args[1]`)
- **what:** the source of truth for "which project is startup" is the second argument of a build task in `tasks.json`, gated by a configuration type in `launch.json`. Each of the 13 readers (finding 2) re-reads and parses both files; `solutionTreeService.ts:36` does it on every tree build, `getActiveFramework` does it a second time. A user who edits the `StartupPreBuild` args by hand changes the startup project.
- **why it matters:** sync disk I/O on the extension host per tree render; the format is the contract between ~10 features and only `debugConfigService.test.ts` (one of the slow dotnet-spawning tests, 67 s per the review) covers it.
- **fix:** with finding 2's `StartupState`: read once per launch.json/tasks.json change (the watcher exists in `Solution.ts:258-275`; add tasks.json) and serve the cached `{ projectPath, framework }`; `readStartupBuild` becomes a pure `parseStartupBuild(launchText, tasksText, workspacePath)` with a fast unit test.
- **size:** S (parse split) + M (with finding 2)

### 22. `launchConfiguration` mixes I/O and the per-kind decision
- **area:** debug / launch config generation
- **file:line:** `src/services/debug/debugConfigService.ts:338-425` (`launchConfiguration`): `determineTargetFramework` (`launch/targetFramework.ts:1`, `execFile` MSBuild), `activeProjectBuild` (global solution, `:354`), `isAspireAppHostFile` + `installedExtensions()` (`:358`), `isNetFramework` + `process.platform` (`:370`), `blazorKind` (reads project files, `:426`), `findChromiumBrowser`, `debuggerIsNetcoredbg`; then five return shapes (`:361`, `:397`, `:422`, ...)
- **what:** the choice "Aspire launcher / .NET Framework on Windows (clr) / mono / Blazor with browser / Blazor without proxy / plain coreclr" is interleaved with the lookups, so testing one branch needs an MSBuild run or many mocks. Those are the dotnet-spawning tests the review lists (`startupProfileLaunch` 86 s, `debugConfigService` 67 s, `debugConfigService.startProject`, `debugConfigService.blazor`).
- **why it matters:** the slowest part of the inner loop; every new launch kind (Aspire, hot reload, MAUI later) adds a branch here and pays the same test cost.
- **fix:** gather a `LaunchInputs` record (`framework, configuration, platform, isAppHost, launcher, isNetFramework, platformOs, blazorKind, browser, netcoredbg`) in one async function, and make `launchConfigurationFor(inputs, projectPath, workspacePath, profile, ...)` pure; most of the tests move to the pure function (milliseconds), one MSBuild test keeps `determineTargetFramework` honest.
- **size:** M

### 23. `DebugConfigService` is a static facade re-exporting `launch/`
- **area:** debug / structure
- **file:line:** `src/services/debug/debugConfigService.ts:42-48` (`static readonly extractTargetFrameworks = ...`, `removeStartupProfileConfiguration`, `hasStartupProfileConfiguration`), 25 imports (`:1-25`), 10 `any` (e.g. `:126` `task: any`, `:569` `config: any`)
- **what:** callers reach `launch/` helpers through the class, so importing one helper pulls Blazor, Aspire, monoDebug, devCert, browser lookup and build into the importer's graph. `launch.json` writes are serialized (`:149-162`, `serialized`), which is correct, but only writes from this class go through it: `startupProfiles/startProfile.ts` and `renameActions.ts:27-28` read in between without it.
- **why it matters:** the class is the third file of the 131-file cycle radius; the re-exports make the radius larger than the code that needs it.
- **fix:** callers import `launch/targetFramework` and `launch/launchFiles` directly (3 statics); then split the class into `startupConfiguration.ts` (read/write Startup + serialization) and `launchConfiguration.ts` (finding 22).
- **size:** S (re-exports) / M (split)

## 6. Solution file formats (`src/handlers`, `src/parsers/solution*`, `src/core/solutionFolderEditor.ts`)

### 24. The handler abstraction stops at read/parse; every edit branches on `isSlnx`
- **area:** solution file formats
- **file:line:** `src/handlers/ISolutionFileHandler.ts` (only `filePath`, `fileType`, `read`, `write`, `parse`); branches: `src/core/Solution.ts:434,728,753,828,880` (7 `isSlnx` uses), `src/core/solutionFolderEditor.ts:72,190,255,312,...` (8), plus `type: 'sln' | 'slnx'` parameters in `services/build/configurationManager/configurationManager.ts:7-14` and `parsers/projectRename.ts` (`renameProjectInSln` / `renameProjectInSlnx`, chosen at `Solution.ts:880-882`)
- **what:** the two editors are not at the same level. `SolutionXFileEditor` (`parsers/solutionXFileEditor.ts:31-198`) is semantic: `addFolder`, `removeFolder`, `renameFolder`, `addFile`, `removeFile`, `moveProject`, `moveFolder`, `moveFile`, `addProject`. `SolutionFileEditor` (`parsers/solutionFileEditor.ts:15-331`) is line primitives (`addNestedProjectEntry`, `removeProjectByGuid`, `removeProjectConfigurationLines`, ...), and the .sln semantics are composed in `core/solutionFolderEditor.ts` (512 lines), e.g. remove folder at `:190-228` is 1 slnx call vs. 6 sln primitives.
- **why it matters:** every new solution edit (e.g. 1.5's items/folders work) is written twice in two layers and two folders, and the `.sln` half needs the solution host (`SolutionEditHost`, `solutionFolderEditor.ts:26`) to test; the `.slnx` half is a pure string function.
- **fix:** an `ISolutionEditor` with the nine semantic operations (+ `renameProject`, `readConfigurationModel`/`render`), implemented by `SolutionXFileEditor` as is and by a new `SlnEditor` that holds what `solutionFolderEditor.ts` composes today; `createSolutionFileHandler` returns `{ handler, editor }`. The 15 branches become one call each. Do one operation per PR with its existing tests as the net.
- **size:** M–L

### 25. Extension checks are case-sensitive in the handler factory
- **area:** solution file formats (Windows bug risk)
- **file:line:** `src/handlers/createSolutionFileHandler.ts:13-19` (`endsWith('.sln')` / `endsWith('.slnx')`, else throws), `src/core/utils.ts:1-6` (`sln()`), `src/handlers/SolutionXFileHandler.ts:21`; contrast `services/shared/csharpExtensionCheck.ts:171` (`toLowerCase().endsWith('.slnx')`) and `slnxMigration.ts:52` (`/\.sln$/i`)
- **what:** `App.SLN` (common in old VS-made repos on Windows, where the file system is case-insensitive) is not a solution for `sln()` and makes `createSolutionFileHandler` throw; other places accept it. Four checks, three behaviours.
- **fix:** one `solutionFileType(path): '.sln' | '.slnx' | undefined` (case-insensitive) used by the factory, `utils.sln` and the handler; test with upper-case names. Unverified on Windows.
- **size:** S

## 7. React webviews (`src/webview/*-view`, 13 apps)

### 26. Fifteen hand-written message listeners, two per app in the two big ones
- **area:** webviews / messaging
- **file:line:** `window.addEventListener('message', ...)` in `configuration-view/App.tsx:31`, `error-list/App.tsx:118`, `nuget-view/App.tsx:357`, `nuget-view/components/ProjectList.tsx:47`, `nuget-view/ToolsApp.tsx:82`, `options-view/App.tsx:211`, `properties-view/App.tsx:122`, `publish-view/App.tsx:330`, `refactor-view/App.tsx:36`, `resx-view/App.tsx:192`, `scaffold-wizard/App.tsx:75`, `solution-view/components/SolutionTree.tsx:106`, `solution-view/hooks/useVsCodeApi.ts:267`, `startup-view/App.tsx:83`, `template-wizard/App.tsx:153`
- **what:** each reads `event.data` untyped and switches on `type`; the Solution Explorer has two listeners for the same stream (`useVsCodeApi.ts` with a `default: log.debug('Unknown message command')` at `:262`, and `SolutionTree.tsx` for `selectNode` etc.), the NuGet view too (`App.tsx` and `ProjectList.tsx`). Startup (`mount.tsx` exists and is used by 12 entries, so the shell is already shared; the messaging is not).
- **why it matters:** the webview half of finding 13: a message the host adds is handled by whichever listener remembers it; there is no single place a contract test could drive.
- **fix:** `shared/useHostMessages<M extends { type: string }>(handlers: { [K in M['type']]?: (m: Extract<M, { type: K }>) => void })`, typed with the feature's `Message` union; migrate the two-listener apps first.
- **size:** S (hook) + S per app

### 27. `nuget-view/App.tsx`: 1420 lines, 31 `useState`, the reducer is spread over setters
- **area:** webviews / state
- **file:line:** `src/webview/nuget-view/App.tsx` (31 `useState`, 17 message cases ending at `:357`, paired flags such as `setConsolidateLoading(false); setConsolidateLoaded(true)` at `:350-352`, inline `<style>` at `:1380-1390`); `solution-view` 23 `useState`, `refactor-view` 30; `useReducer` is used nowhere (0 in all apps)
- **what:** each incoming message updates several independent `useState`s; the combinations (loading/loaded/error per tab) are implicit. Testing a message's effect needs a full render (`NuGetApp.test.tsx` mocks `nuget-view/shared` to do it).
- **why it matters:** the NuGet view is the most bug-reported webview (#11, #40 in the plan's list); state bugs there are found by Playwright, not jest.
- **fix:** a pure `nugetReducer(state, message)` (start with the 17 host messages; local UI state can stay `useState`), unit-tested without React; `App.tsx` dispatches. Split the file by tab (Browse/Installed/Updates/Consolidate) after that.
- **size:** M

### 28. Tabs styled three times, one CSS block copied
- **area:** webviews / shared components
- **file:line:** `nuget-view/App.tsx:1382-1386` and `nuget-view/ToolsApp.tsx:347` (same `.nuget-panels [role="tab"]` rules), `properties-view/App.tsx:217` (`pp-tabs`), `scaffold-wizard/App.tsx:108` (own `tablist`); `shared/` has `Select`, `MenuButton`, `Codicon`, `LoadingBar` but no `Tabs`
- **what:** three tab implementations with their own keyboard handling and styles; a VS-parity fix (focus, arrow keys) has to be done three times.
- **fix:** `shared/Tabs.tsx` (role/aria + arrow keys) and move the NuGet CSS into it; adopt in ToolsApp first (it already copies App's).
- **size:** S

## 8. Playwright helpers (`scripts/spikes/playwright/lib.mjs`, 923 lines, imported by 124 of 129 checks)

### 29. Importing `lib.mjs` starts the watchdog; split by concern behind a re-exporting `lib.mjs`
- **area:** Playwright
- **file:line:** `scripts/spikes/playwright/lib.mjs:20-64` (module side effects at import: `electron._instrumentation.addListener`, a 10 s `setInterval`, a `process.on('message')` budget handler), then ~70 exports in these groups (line ranges): workspace/fixtures `:67-127, :425-449, :762-800, :835-850` (`prepareWorkspace`, `prepareFixture`, `isolateHome` used by 21 checks, `writeSln` 6, `toSln` 5, `linkCSharp`, `linkMonoDebug`); launch `:128-216` (`launch`, `installExtension` 4); tree `:217-380, :802-834` (`rows`, `expandPath` 71 checks, `rowInfo`, `settle`, `renameRow`, `contextMenuOn`); menus/quick input/dialogs `:536-735` (`contextMenu` 53, `runCommand` 44, `pickQuick`, `waitForToast` 37, `modal`, `terminalText`); i18n `:397-424` (`zh`, `chinese`, 2 checks each); feeds/servers `:481-535, :851-883` (`startFeed` 6, `startServer` 3, `runAndFetch` 2); drag `:884-923` (`dragRow` 2, `recordDragEvents` 3); reporting `:279-285, :736-761` (`check` 124, `part` 111, `screenshotFailure`).
- **what:** one file for seven concerns, and its import has side effects, so a pure helper (`zh`, `samePath`, `DOTNET_IN_TERMINAL`) cannot be unit-tested or reused (e.g. by `run-check.mjs`) without the watchdog. Six side libraries already exist (`cpm-lib.mjs`, `lib-debug-console.mjs`, `lib-error-list-live.mjs`, `lib-nuget-advisories.mjs`, `lib-refactor.mjs`, `lib-testing.mjs`), so the split pattern is established, but at the feature level, not for the generic helpers.
- **why it matters:** the Playwright README is the 4th most conflicted file (17 merges) and `lib.mjs` grows with every check; a helper change (e.g. `expandPath`) has an unbounded blast radius (71 checks) and no fast test.
- **fix:** move into `pw/watchdog.mjs` (side effects, imported once by `launch`), `pw/workspace.mjs`, `pw/launch.mjs`, `pw/tree.mjs`, `pw/ui.mjs` (menus, quick input, toasts, dialogs), `pw/feeds.mjs`, `pw/drag.mjs`, `pw/report.mjs`, `pw/i18n.mjs`; `lib.mjs` becomes `export * from './pw/...'` so no check changes. Then a node test for the pure parts (`zh`, `samePath`, `callSite`, `DOTNET_IN_TERMINAL`). Feature helpers with ≤3 users (`dragRow`, `startServer`, `runAndFetch`, `chinese`) can move to the feature's `lib-*.mjs`.
- **size:** S–M (mechanical; one commit, the re-export keeps it safe)

## Top 5 (value for the "a change needs only its feature's tests" goal, per effort)

1. **#1** cut `Solution → DebugConfigService` (S–M): one import removal breaks the 9-file core cycle.
2. **#13** split `BackendCmd` per webview + `assertNever` (S): forgotten handlers become compile errors; prerequisite of contract tests (plan step 4).
3. **#2/#21/#9** one `StartupState` owner (M): 13 readers in two APIs, sync re-parse of launch.json + tasks.json per read, six hand-wired refresh paths.
4. **#22** pure `launchConfigurationFor(inputs)` (M): moves the slowest dotnet-spawning tests (86 s + 67 s) to millisecond unit tests.
5. **#18** package-details cache keyed by id only (S): likely a real stale-data bug in the feed filter; quick to fix with a test.
