# Architecture review (2026-12-20)

Roadmap item: 1.9 "Architecture review first". Branch `docs/architecture-review` from `origin/1.5` at `571a7828`. Analysis only. No product code was changed.

The problem, in the user's words (2026-12-20): "on a small project agents are fast, but this project got to a point where agents are slow as they add little but need to verify it doesn't break existing things; regression must be prevented and there is so much stuff that could break existing code."

Goal: a change in one feature needs that feature's tests, not the whole suite.

## Summary

- **The code is one tangle at the module level.** Counting runtime imports only, 25 of the 43 source areas form a single cycle: from almost any area you can reach every other one. The core of it is a 9-file cycle: `Solution` → `debugConfigService` → `activeBuild` → `solutionService` → `Solution`. Another path runs `Project` → `projectFramework` → `solutionService` → `Solution` → `Project`. Because of this, jest's related-tests selection is wide: a change to `core/Project.ts`, `core/Solution.ts`, `solutionService.ts` or `debugConfigService.ts` selects 131 of the 438 test files.
- **The model knows its features.** `core/Project.ts` imports aspire, grpc, nuget, serviceReferences, testing, project items and tree code (31 imports). `core/Solution.ts` imports debug and build. A feature that adds a node type or a startup rule edits the core model, so every tree check is in scope.
- **Code files rarely conflict; the shared lists do.** Of the 141 merges since 2026-10-20, 66 had conflicts (all replayed with `git merge-tree`). The conflicted files were CHANGELOG.md (34 merges), docs/roadmap.md (20), both l10n bundles (18 each), the Playwright README (17) and docs/manual-testing.md (17). `extension.ts` conflicted 3 times and `package.json` twice.
- **The slow part of verification is the safety net, not the coupling itself.** Of the 38 bugs closed for 1.3.0/1.4.0 (#31–#72), 27 were found by Playwright checks, 6 by code review and 1 by a user. Each of the 33 fixes looked up also changed a jest test file (see section 3). So the bug could have been caught at jest speed; no test existed at the seam yet. About 28 of the 38 could have been caught by a unit or contract test. About 10 need the real editor, SDK or C# extension.
- **CI is mostly red for environment reasons.** Since 2026-11-20 there were 381 CI runs: 34 green, 66 failed, 280 cancelled. The same few tests fail over and over:
  - `findAspireCli › finds aspire on PATH` on Windows: 30 runs.
  - The EBUSY test of `centralPackageFiles`: 70 OS jobs (28 macOS, 22 Ubuntu, 20 Windows).
  - The machine-wide NuGet config tests on macOS: at least 23 runs.

  Neither an agent nor a person can read "red" as "I broke something".
- **Playwright has no map from feature to check.** There are 129 checks with a summed budget of 768 minutes. 72 of them drive the Solution Explorer tree, and all 129 import one 923-line `lib.mjs` (changed in 43 commits since 2026-10-20). `extension.ts` changed in 82 commits and has 0 related jest tests. `SolutionWebviewProvider.ts` changed in 37 and has 3. Changes there can only be checked by Playwright.

The plan (section 4) first makes the signal trustworthy and selection possible: hermetic CI, a dependency-rule test with a shrink-only baseline, a feature ownership map with an "affected tests" command. Then it cuts the seams one at a time: per-webview contracts, breaking the core cycle, feature modules with a host API, a contribution registry, and node contributors for `Project.ts`. Every step leaves the product working.

How the numbers were made (reproducible):
- Import graph: `npx madge@8 --ts-config tsconfig.json --exclude '(\.spec\.ts|\.test\.tsx?|/test/|__fixtures__)' --json src`. Run once with type-only and `import()` edges and once without (`.madgerc` with `detectiveOptions.ts.skipTypeImports/skipAsyncImports`). Then fan-in, fan-out and Tarjan SCC over files and over areas.
- jest radius: `npx jest --listTests --findRelatedTests <file>`.
- Conflicts: `git merge-tree --write-tree --name-only` of both parents of every merge since 2026-10-20.
- CI: `gh run list/view --log-failed`.
- Scripts: `~/.cache/shinobi-agents/arch-review/`.

## 1. Map

### Areas and size

There are 446 source modules (`.ts`/`.tsx`, tests and fixtures excluded) with 1,593 runtime static imports (1,686 with type-only imports).

| Area | Files | Imports into other areas (top) | Imported by areas |
|---|---|---|---|
| `services/nuget` | 42 | core 34, shared 17, solution 14, project 10, parsers 8 | 15 |
| `services/solution` (tree, actions, discovery, filters) | 34 | core 61, project 21, types 16 | 19 |
| `services/debug` | 33 | core 35, build 11, solution 10, parsers 9 | 10 |
| `services/project` (items, properties) | 23 | parsers 15, core 9, build 7, nuget 3 | 12 |
| `webview/providers` (extension-host side of every webview) | 23 | core 43, solution 30, types 18, nuget 17, debug 11 | 3 |
| `webview/nuget-view` | 22 | webview/shared 25, **services/nuget 12**, services/shared 4 | 4 |
| `core` (Solution, Project, i18n, logger, contextMenus, …) | 21 | **parsers 11, services/project 10, services/solution 9**, nuget 3, build 3 | 25 |
| `services/testing` | 20 | core 17, shared 5, build 4, solution 3 | 5 |
| `services/refactoring` | 19 | core 20, types 12, **webview/providers 1** | 5 |
| `types` (+ `types/commands`) | 22 | **services/nuget, services/solution, webview/nuget-view** | 32 |
| `parsers`, `handlers` | 21 | core 12, types 8 | 16 |
| `services/shared` | 16 | core 10, **solution 5, project 3, refactoring 1, nuget 1, testing 1** | 16 |
| `features/` (loaders, httpClient, endpoints) | 14 | loaders: providers 11, nuget 5, code 3 (all `import()`); httpClient, endpoints: core | 4 |
| other webviews (refactor, properties, config, options, publish, startup, resx, scaffold, template, error-list) | 2–16 each | webview/shared, types | 0 |
| `extension.ts` | 1 | 18 areas, 64 files | 0 |

Arrows in bold point "upwards": core into services, types into services or webview, services into webview, `shared` into feature folders.

### Hubs (fan-in, runtime imports)

| File | Imported by | jest files selected by `--findRelatedTests` (of 438) |
|---|---|---|
| `core/i18n.ts` | 132 | 244 |
| `core/logger.ts` | 101 | 231 |
| `webview/shared/i18n.ts` | 51 | 51 |
| `services/solution/solutionService.ts` | 47 (135 calls of `getActiveSolution`) | 131 |
| `services/project/items/projectItems.ts` | 28 | — |
| `services/nuget/types.ts` | 26 | 171 |
| `types/refactoring.ts` | 26 | — |
| `services/solution/nodeIdService.ts` | 23 | 163 |
| `types/nodeId.ts`, `types/index.ts` | 22, 20 | — |
| `parsers/projectKind.ts` | 20 | — |
| `parsers/projectFileParser.ts` | — | 164 |
| `core/contextMenus.ts` | 6 (Project, grpcNodes, solutionTreeService, SolutionWebviewProvider, nativeContextMenu, TreeNode) | 148 |
| `core/Solution.ts`, `core/Project.ts`, `services/debug/debugConfigService.ts` | 12, —, 17 | 131 each (same cycle) |

`i18n` and `logger` are leaf hubs: they import nothing of ours (`logger` only `util`). They are harmless as long as they stay leaves. The harmful hubs are the ones in the cycle below and `nuget/types.ts`. Through the shared message contract and `Project.ts`'s NuGet imports, `nuget/types.ts` reaches 171 test files.

Fan-out: `extension.ts` 64, `SolutionWebviewProvider.ts` 39, `core/Project.ts` 31, `services/testing/testExplorer.ts` 28, `core/Solution.ts` 25, `solutionActionService.ts` 24, `webview/nuget-view/App.tsx` 23.

Largest files: `webview/nuget-view/App.tsx` 1,420 lines, `services/testing/testExplorer.ts` 1,294, `core/Project.ts` 1,152, `core/Solution.ts` 1,108, `SolutionWebviewProvider.ts` 826, `solutionExpansionService.ts` 807, `core/contextMenus.ts` 752, `extension.ts` 724 (`activate()` alone is lines 93–687).

### Cycles

Area level (runtime imports): one strongly connected component of 25 areas: core, handlers, parsers, types, types/commands, webview/providers, webview/nuget-view, webview/shared and 17 `services/*` folders (all but entityFramework and options). What stays outside it: extension.ts, features/, the small webviews, entityFramework, options.

File level, runtime imports: 3 cycles.

1. **Core cycle, 9 files:** `core/Project.ts`, `core/Solution.ts`, `services/solution/solutionService.ts`, `services/debug/debugConfigService.ts`, `services/build/activeBuild.ts`, `services/build/dotnetTaskProvider.ts`, `services/project/projectFramework.ts`, `services/nuget/nugetV3Offer.ts`, `services/nuget/feedAuth.ts`. Edges:
   - `Solution → Project`, `Solution → debugConfigService`
   - `debugConfigService → activeBuild, dotnetTaskProvider`
   - `activeBuild, dotnetTaskProvider, projectFramework, feedAuth → solutionService`
   - `solutionService → Solution, nugetV3Offer → feedAuth`
   - `Project → projectFramework`
2. **CPM cycle, 3 files:** `services/nuget/centralPackageFiles.ts → services/shared/ownWrites.ts → services/nuget/centralPackageWatch.ts → centralPackageFiles.ts`.
3. **Contract cycle, 3 files:** `types/commands/backend.ts`, `types/commands/ui.ts` ↔ `webview/nuget-view/shared.ts`. The message contract imports `LocalNuGetPackage` from the NuGet webview's code, and that code imports the contract.

With type-only imports and `import()` counted, there is a fourth cycle of 10 files through `features/loaders.ts`. `loaders` loads `TemplateWizardPanel` and `ProjectPropertiesPanel`. These reach `templateService`, `newSolutionItem`, `compileOrderActions`, `namespaceService`, `runSyncNamespaces`, `activeFileCleanup` and `aspire/orchestrationCommand`, which call back into `loaders`.

### Seams that exist today

- Two bundles. Webview code must not reach `vscode` or Node. `webviewBundle.test.ts` (33 s, runs webpack) checks this. `opaqueNodeIds.test.ts` checks that webviews don't decode node ids.
- Per-feature chunks through `features/loaders.ts` (22 loaders). `webviewBundle.test.ts` checks that a listed feature is not in `extension.js`.
- Message contracts: the newer panels have one type file each (`types/publish.ts`, `types/projectProperties.ts`, `types/resx.ts`, `types/options.ts`, `types/startupProjects.ts`, `types/configurationManager.ts`, `types/dotnetTools.ts`, `types/scaffolding.ts`, `types/templateWizard.ts`, `types/errorList.ts`, `types/refactoring.ts`). The Solution Explorer and the NuGet manager share one union, `types/commands/backend.ts` (24 message types, both features mixed) and `ui.ts` (25), plus `project-action.ts` (84 actions, routed by the 89 `case`s of `solutionActionService.ts`).
- Context menus: `core/contextMenus.ts` plus `scripts/generate-context-menus.js`, which writes 86 of the 139 commands and the `webview/context` menus into `package.json`. A test keeps them in sync. The other 53 commands, all settings, views, custom editors and key bindings are edited by hand. 41 commands are registered in `extension.ts`.
- l10n: `core/i18n.ts` and `webview/shared/i18n.ts`. `i18nCoverage.test.ts` and `i18nLiterals.test.ts` scan the whole tree. The bundles have 1,591 keys and are not sorted: new keys are appended at the end.

## 2. Coupling hot spots

Since 2026-10-20 there were 988 non-merge commits; 529 of them touched product code under `src/`. The share below is of those 529.

| Hot spot | Couples | Evidence | Merge conflicts / regressions |
|---|---|---|---|
| `SolutionService` (static) | every feature that needs the open solution | 10 private static fields (`opening`, `openTail`, `latestOpening`, `temporaryRoot`, `closed`, `reopening`, `switchDepth`, `replacing`, …). 47 files import it, with 135 calls of `getActiveSolution`. 69 test files mention it and 53 `jest.mock` its path. | Part of the core cycle. `e1db01a5` had to add `SolutionService.switching` so `ProjectPropertiesPanel` would survive Open Solution. `f7532d43` (Set as Startup Project undone by a refresh) was a race on the shared startup state, found by `check-watchers-paths.mjs` on CI, a check about a different feature. |
| Other static and module state | NuGet, panels, debug, tests | 53 static non-readonly fields in 25 files. `nugetV3Service.ts` holds 7 static caches (request, package, service index, persistent cache, refresh queue, UI callbacks). Every panel has a static current instance. 31 module-level `let`s in 25 files (`templateService` 3, `monoVsTest` 2, `startProfile` 2, `devCertCheck` 2, `aspireHints` 2, …). | Test isolation depends on module reset. `689965b7` (package details waited forever with no sources) and `04e5fcec` (a failed lookup cached for 10 minutes) were cache-state bugs. |
| `core/Project.ts` knows features | tree ↔ aspire, grpc, nuget, serviceReferences, testing, project items | Imports `aspire/orchestration`, `grpc/grpcNodes`, `nuget/centralPackages`, `nuget/packageGraph`, `serviceReferences/connectedService`, `testing/testProjects`, 6 `project/items/*`, `solution/fileNesting`, `solution/showAllFiles`, `solution/projectDependencies`. Changed in 51 commits (9.6 %). 131 related jest files. | #45 (deleted files stay), #53 (Frameworks ignore Select Framework) and #57 (F5 keeps the old framework) were all fixed in `Project.ts`. |
| `core/Solution.ts` knows debug and build | solution model ↔ startup project, configurations | Imports `debugConfigService`, `startupChoice`, `buildConfiguration`, `configurationManager`, `frameworkChoice`, `dotnetSlnAdd`. 34 commits. | #32 (file replaced on disk) fix in `Solution.ts`; 1 merge conflict. |
| `extension.ts` | every feature (activation, 41 commands, watchers) | 64 imports from 18 areas. Changed in 82 commits (15.5 %). **0 related jest tests** (`--findRelatedTests`). | 3 merge conflicts. `bbdf3c38`: "#67's fix had stopped" the Solution Explorer showing at start. It was found by `check-finding-solutions` and `check-review-fixes-webviews` in the 1.4 gate. #50 (F5 did not check the dev certificate) was a missing call in activation wiring. |
| `package.json` + `package.nls*.json` | all features (commands, settings, menus, keys) | 2,810 lines, 139 commands, 148 `webview/context` and 110 `commandPalette` menu entries. Changed in 81 commits (15.3 %); `package.nls.json` in 40. | Conflicts: `package.json` 2, `package.nls.json` 6, `package.nls.zh-cn.json` 4. |
| l10n bundles | all features | 1,591 keys, appended at the end. Changed in 96 commits (18.1 %). | 18 conflicted merges each (en and zh-cn), the most of any code-adjacent file. |
| `core/contextMenus.ts` | tree, grpc, every node action | Imported by `Project.ts`, `grpcNodes.ts`, `solutionTreeService.ts`, `SolutionWebviewProvider.ts`, `nativeContextMenu.ts` and the webview's `TreeNode.tsx`. 41 commits (7.8 %). 148 related jest files. | 1 conflict (plus its generated `docs/context-menus.md`, 1). |
| `SolutionWebviewProvider.ts` | tree, NuGet, debug, diagnostics, new items | 39 imports (debug's framework dropdown and startup profile, diagnostics rollup, icon theme, filters, expansion, NuGet webview's `shared.ts`). 37 commits. 3 related jest files. | #55 (icon theme lost after a view switch) was fixed here. |
| `solutionActionService.ts` + `project-action.ts` | every context-menu feature | 89 `case`s. Imports 8 action modules, `features/loaders`, debug, build, templates, user secrets. 24 and 18 commits. | 4 conflicted merges, the most of any `.ts` file. |
| `types/commands/{backend,ui}.ts` | Solution Explorer ↔ NuGet manager | One union for two webviews. It imports `webview/nuget-view/shared.ts`, which is the contract cycle above. `ui.ts` imports `services/nuget/types` and `packageSourceMapping`. | 12 and 13 commits. #39 (a refused Add File left its row) needed a new `ui.ts` message. |
| Playwright `lib.mjs` | all 129 checks | 923 lines, 53 exports. 43 commits since 2026-10-20. | 4 conflicts. `cbe3a302`: a union merge of batches 8 and 11 broke its syntax. |
| Append-only docs | all features | CHANGELOG.md in 212 product commits (40 %), manual-testing.md 138, roadmap.md 104, Playwright README 98 commits. | 34, 17, 20 and 17 conflicted merges. These lists cause most of the merge cost. |

Cross-feature imports that should not exist (runtime, from the graph):

- Extension host into webview code:
  - `services/nuget/nugetManagerService.ts → webview/nuget-view/shared.ts`
  - `services/refactoring/typeRefactoring.ts → webview/providers/RefactoringPanel.ts` (a service imports a panel)
- Contract into implementation:
  - `types/commands/backend.ts`, `ui.ts → webview/nuget-view/shared.ts`
  - `types/commands/ui.ts → services/nuget/{types,packageSourceMapping}.ts`
  - `types/index.ts → services/solution/nodeIdService.ts`
- One webview into another: `webview/solution-view/components/SolutionTree.tsx` and `hooks/useVsCodeApi.ts → webview/nuget-view/shared.ts`.
- Webviews into extension-host folders (pure code, but living in the wrong place):
  - `webview/nuget-view/*`: 16 imports of `services/nuget/{types,versionRange,packageSourceMapping}`, `services/shared/versionUtils`, `services/tools/toolCommandLine`
  - `webview/properties-view → services/project/properties/propertyCatalog.ts`
  - `webview/solution-view → core/{contextMenus,dropRules,utils}.ts`
- Core into features: the 21 `core/Project.ts` imports and 12 `core/Solution.ts` imports listed above. Also `core/dependencyNodes.ts` and `core/solutionFolderEditor.ts → services/solution/nodeIdService.ts`.
- "Shared" into features:
  - `services/shared/ownWrites.ts → services/nuget/centralPackageWatch.ts` (the CPM cycle)
  - `services/shared/languageServerSolutionVsCode.ts → services/refactoring/csharpServer.ts` and `services/solution/{solutionDiscovery,solutionFilter,unloadedProjects}.ts`
- Features reaching for the global solution instead of receiving it: `services/build/activeBuild.ts`, `dotnetTaskProvider.ts`, `services/project/projectFramework.ts`, `services/nuget/feedAuth.ts → solutionService.ts`.
- Feature into feature: `services/project/properties/projectPropertiesService.ts → services/debug/launch/launchProfileEdits.ts`, and `services/project/{items/projectItemsService,properties/propertyOrigins}.ts → services/nuget/centralPackage*`.
- Services into the loader: `services/code/namespaceService.ts`, `services/solution/actions/referenceActions.ts`, `solutionActionService.ts → features/loaders.ts` (fine for the router, not for `namespaceService`).

What changes travel together (areas under `services/` and `webview/`, product commits): 272 commits touched one area, 111 two, 37 three, and 60 four or more. The most frequent pairs:

| Pair | Commits |
|---|---|
| `webview/providers` + `webview/solution-view` | 35 |
| `services/solution` + `webview/providers` | 28 |
| `services/nuget` + `webview/providers` | 27 |
| `webview/nuget-view` + `webview/providers` | 22 |
| `services/solution` + `webview/solution-view` | 18 |
| `services/nuget` + `webview/nuget-view` | 17 |

These are the extension-host and webview sides of the same feature, as expected. They argue for grouping by feature, not by layer.

## 3. Tests

### The pyramid today

| Layer | Count | Time | Runs |
|---|---|---|---|
| jest (unit + integration with real dotnet/MSBuild) | 438 files on 1.5. CI run 50516497028 (master): 392 suites, 3,928 tests | CI jest step: 321 s Linux, 416 s Windows, 566 s macOS. One small file locally: 1.6 s | every push |
| … of which call the real `dotnet` | 38 files spawn dotnet; only 17 are named `*.msbuild.test.ts` / `*.dotnet.test.ts` | the 31 files over 5 s take 799 s of the Linux run's worker time: `centralPackageFiles.msbuild` 98 s, `startupProfileLaunch` 86 s, `projectItemEdits.msbuild` 75 s, `testExplorer.dotnet` 70 s, `debugConfigService` 67 s, `grpcReferenceService` 53 s, `coverage.dotnet` 44 s, `webviewBundle` 33 s | |
| C# server tests (xunit) | about 170 | 14–26 s | every push |
| Playwright checks | 129 scripts (DEVELOPER.md says 115; the README misses 12) | `budgets.json` sums to 768 min (about twice the slowest pass, so roughly 6 h serial) | by hand, one job per check, Ubuntu + Windows |

185 test files each mock `vscode` on their own (`jest.mock('vscode', …)`), and 53 mock `solutionService` by its path.

### Which tests fail CI

Since 2026-11-20: 381 CI runs, 34 green, 66 failed, 280 cancelled (superseded). The failing jest tests in the 94 failed runs since 2026-10-20, counted once per run and OS:

| Test | Runs | Cause |
|---|---|---|
| `aspireAppHost.spec.ts › findAspireCli › finds aspire on PATH` | 30 (Windows) | Joins with the host's `path.delimiter` (`;` on Windows) and `path.join`, but passes `'linux'` as the platform. A simulated OS mixed with the real one. |
| `centralPackageFiles.test.ts › Windows: a file MSBuild is reading (EBUSY) is written once it is free…` | 28 macOS, 22 Ubuntu, 20 Windows | timing-dependent |
| `machine-wide NuGet config (#41) › Remove › …` | 23 + 12 + 2 (macOS) | the macOS machine-wide config path |
| `Sync with Active Document loads what it opens …` | 8 (Windows) | real MSBuild |
| `queryProperties with the real MSBuild …` | 7 (Windows) | real MSBuild |
| `a replaced solution file › reloads … after the grace time` | 4 + 2 | timers |

None of these is a product regression. They make CI useless as a signal, so every agent has to run things itself.

### Who found the 1.3.0/1.4.0 bugs (#31–#72), and what could have found them earlier

Origins (from each issue's text):

- 27 found by Playwright checks: #38–#47, #50–#58, #60–#65, #67, #69. Most came from the manual-testing automation batches and the 1.4 release gate (run 50408482202).
- 6 found in code review of PR #30: #32–#37.
- 2 found by the i18n literal test work: #48, #49.
- 1 found while writing docs: #31.
- 1 from a user: #71.
- 1 from an SDK change: #72.

Of the 33 fixes looked up (`git log --grep '#N'`), every one changed at least one jest test file. So almost every bug was within reach of jest; the test at that seam just did not exist.

| What would have caught it | Bugs | Examples |
|---|---|---|
| A plain unit test of the logic | 14: #31, #33, #34, #35, #36, #38, #41, #44, #46, #51, #53, #57, #61, #65 | launch.json merge kept user properties (#31); BOM in a `.slnf` (#35); `convertToCentral` ignored a refused `setProperty` (#36); drive letter case (#65, simulated `win32`) |
| A contract test at the provider ↔ webview seam (messages in, state out) | 5: #39, #40, #54, #62, #63 | a refused Add File needs a "cancel row" message (#39); the NuGet manager reopened with empty lists (#40) and showed details of the wrong tab (#62) |
| A test of model events and timing with fakes (watchers, notifications that never resolve, process trees) | 7: #32, #37, #43, #45, #50, #52, #58 | discovery awaited an unanswered notification (#52, #58); a deleted globbed file didn't re-evaluate (#45); F5 never called the dev-cert check (#50, activation wiring) |
| A static check | 2: #48, #49 | `i18nLiterals.test.ts` since extended |
| Only the real editor, SDK or C# extension | 10: #42, #47, #55, #56, #60, #64, #67, #69, #71, #72 | Quick Open closed by a focus change (#67); icon contrast (#56); Mono Debug unpublished (#60); C# extension 11.10.7 (#71); SDK 11 `dotnet watch` (#72) |

Real regressions, where something that worked broke, are few:

- `bbdf3c38`: #67's fix stopped the tree from showing at start. Found by `check-finding-solutions` and `check-review-fixes-webviews`.
- `f7532d43`: Set as Startup Project was undone by a refresh. Found by `check-watchers-paths` on CI.
- `8b129ae7`: Rename Symbol from the menu no longer offered the file rename after the paste fix.
- `689965b7`: package details with no sources waited forever. Found in review.
- `5353f84f`: a doubled sentence, caught by jest.

The first two crossed feature lines (activation wiring, the shared startup-project state), and only a Playwright check of another feature saw them.

### Feature → jest → Playwright, and what a change drags in today

jest counts are test files by source folder. Playwright counts group the checks by name; budgets are in minutes.

| Feature | Source | jest files | Playwright checks (budget) | A change here today also needs |
|---|---|---|---|---|
| Solution Explorer tree and model | `core/`, `parsers/`, `handlers/`, `services/solution`, `services/project`, `webview/solution-view`, `SolutionWebviewProvider` | about 166 | 36 (186) | everything: `Project.ts`/`Solution.ts` reach 131 jest files; 72 checks drive the tree |
| NuGet and CPM | `services/nuget`, `webview/nuget-view`, `NuGetCustomEditorProvider`, `providers/nuget` | about 61 | 19 (126) | tree jest and checks (`Project.ts` imports `centralPackages`/`packageGraph`; `nuget/types.ts` reaches 171 files through the shared contract); `services/project` (properties origins) |
| Test Explorer | `services/testing` | 21 | 12 (91) | `Project.ts` imports `testing/testProjects`, so tree checks; build (`activeBuild`) |
| Debug, F5, startup | `services/debug` | 35 | 16 (122) | `Solution.ts` imports `debugConfigService`: the core cycle, so the tree; `check-watchers-paths` caught a startup regression (`f7532d43`) |
| Build, configurations | `services/build` | 12 | 7 (37) | core cycle via `activeBuild`, `dotnetTaskProvider` |
| Refactorings | `services/refactoring`, `webview/refactor-view`, `server-extension` | 17 + about 170 C# | 20 (100) | little: the closest to a boundary already; one bad edge (`typeRefactoring → RefactoringPanel`) |
| Error List | `services/diagnostics`, `webview/error-list` | 7 | 5 (44) | build (diagnostics imports `services/build`) |
| Panels (properties, options, tools, resx, EF, scaffolding, templates, grpc, service references, publish, `.http`, endpoints) | the matching `services/*`, `webview/*`, `features/*` | about 45 | 14 (62) | properties → debug launch profiles and NuGet CPM; templates → solution, code, debug; grpc → project, nuget |
| Activation and wiring | `extension.ts`, `features/loaders.ts` | 0 related (only `webviewBundle`'s "loads in Node" and `loaders.test.ts`) | all 129 start through it | the whole Playwright run |
| Playwright `lib.mjs` | `scripts/spikes/playwright/lib.mjs` | — | all 129 | the whole Playwright run |

## 4. Proposal

Rule for every step: the product works and CI is green after each merge. Each step replaces a seam with a checked one next to the old code (strangler), and the old path is deleted only when nothing uses it. Nothing moves in one go.

### Step 1: Make the signal trustworthy (S, low risk)

1. Fix or quarantine the five recurring CI failures (table in section 3):
   - `findAspireCli`: use `path.posix`/`path.win32` that match the simulated platform, or have the function take a path module.
   - EBUSY test: fake timers and a fake `fs` instead of real timing.
   - macOS machine-wide NuGet config: give the test its own machine-wide config root.
   - The two Windows MSBuild tests: mark them `.msbuild` and give them a retry or a longer budget.
   
   A quarantined test gets an issue and an owner.
2. Name every test that spawns dotnet `*.msbuild.test.ts` or `*.dotnet.test.ts` (38 spawn it, 17 are named so; `startupProfileLaunch` at 86 s and `debugConfigService` at 67 s are not). Add `npm run test:fast` (jest with those ignored) for the inner loop. CI still runs everything.

Unlocks: red means broken. An agent's inner loop stops paying for 799 s of MSBuild-bound worker time.

### Step 2: Dependency rules as a test, with a shrink-only baseline (S–M, low risk)

Add `src/test/unit/build/dependencyRules.test.ts`. It parses imports with the TypeScript compiler API (no webpack, about 1–2 s) and fails on any edge that breaks a rule unless the edge is listed in `dependencyRules.baseline.json`. The test also fails when a baseline entry no longer exists, so the list can only shrink. Initial rules, each seeded with today's violations from section 2:

- `core/`, `parsers/`, `handlers/` import only `core/`, `parsers/`, `handlers/`, `types/` (baseline: 35 edges from `Project.ts`, `Solution.ts`, `dependencyNodes.ts`, `solutionFolderEditor.ts`).
- `types/` has no runtime imports outside `types/` (baseline: 5 edges). This extends the existing "webview-shared type files" test to all of `types/`.
- `services/*` never imports `webview/*` (baseline: 2).
- `webview/<a>` imports only `webview/<a>`, `webview/shared`, `types/` and an allowlist of pure modules (baseline: the 16 nuget-view, 2 properties-view and 4 solution-view edges, plus the cross-webview `nuget-view/shared` import).
- `services/shared/*` imports no feature folder (baseline: about 11 edges into solution, project, refactoring, nuget, testing).
- No new file cycles (baseline: the three cycles in section 1 by member list).

Unlocks: boundaries a change can't cross unnoticed, at unit-test speed. Every later step deletes baseline lines, and the test shows the progress.

### Step 3: Feature ownership map and "which tests for this diff" (M, low risk)

Add `scripts/features.json`. For each feature it lists the source globs, jest globs, Playwright checks, docs pages and the hub files it depends on. Then add `npm run affected -- <base>` (`scripts/affected.mjs`):

- jest: `jest --listTests --findRelatedTests <changed src files>` (exists today) plus the feature's jest globs.
- Playwright: the checks of every feature whose globs match. `extension.ts`, `features/loaders.ts`, `lib.mjs`, the core cycle and `contextMenus.ts` map to a fixed "smoke" set (about 6 checks, one per area: `check-activation`, `check-vs-basics`, `check-nuget-manager`, `check-test-explorer`, `check-startup-profiles`, `check-refactorings-load`), not the full run.
- A test fails when a check, a `src/` folder or a doc page belongs to no feature. This also closes the roadmap item "README lists every check".
- Each check gets a `// @features nuget, tree` header; the map can be generated from it.
- Later (probe first, M): record which source files each Playwright check really executes (V8 coverage of the extension host with source maps) and derive the check map from that instead of by hand.

CI: a pull request runs `affected` on Ubuntu (jest selection plus the selected Playwright checks). The full Playwright run stays before a release.

Unlocks: "a change in one feature needs that feature's tests" becomes a command. Until Steps 5–7 shrink the hubs, a change in a hub still selects a lot, but the command says so instead of an agent guessing.

### Step 4: One contract per webview, with contract tests (M, low–medium risk)

- Split `types/commands/backend.ts`/`ui.ts` into `types/contracts/solutionExplorer.ts` and `types/contracts/nuget.ts`. Move `LocalNuGetPackage` and the other shared shapes out of `webview/nuget-view/shared.ts` into the NuGet contract, and move `services/nuget/types.ts`'s webview-visible shapes there as type-only. This removes the contract cycle and 2 baseline edges. Keep the old file as re-exports until nothing imports it.
- Contract tests per provider. Drive `SolutionWebviewProvider` and `NuGetCustomEditorProvider` with a fake `WebviewView` and record what they post for a scripted sequence: resolve, the view hidden and shown again (#55), a refused new item (#39), a reload while open (#40, #62, #63). Drive the React app with recorded `ui` messages in jsdom (the `NuGetApp.test.tsx` style). Both sides then share one fixture file of messages, so a message added on one side and missing on the other fails at jest speed.
- The same pattern for the panels that already have a contract file (Publish, Properties, Options, Resx …). Their contract files already exist; only the recorded sequences are new.

Unlocks: the 5 webview-seam bugs of section 3 become jest-catchable, and `nuget/types.ts` stops selecting 171 test files.

### Step 5: Break the core cycle (M, medium risk)

Invert three edges:

- `Solution.ts → debugConfigService`: `Solution` stores and announces the startup project (it already has `onDidChange`). `debugConfigService` subscribes to it, so the model no longer imports debug.
- `activeBuild`, `dotnetTaskProvider`, `projectFramework`, `feedAuth → SolutionService.getActiveSolution()`: these take the solution (or a `() => Solution | null`) as a parameter or constructor argument, wired in `extension.ts`.
- `solutionService → nugetV3Offer`: the offer becomes a NuGet-side listener on `onDidChangeActiveSolution`.

Also break the CPM cycle: `ownWrites` takes a callback instead of importing `centralPackageWatch`.

Add a `SolutionHost` interface: `active()`, `onDidChangeActive`, `switching`. `SolutionService` implements it. New and moved code receives the host and does not import `SolutionService`. Tests pass a plain fake object instead of `jest.mock('…/solutionService')` by path (53 files do that today, and a move like `4185543c` touched 118 test files).

Unlocks: the 131-file radius of `Project.ts`/`Solution.ts`/`debugConfigService.ts` splits. Debug and build tests no longer pull the solution model, and the shared startup state (`f7532d43`) gets one owner with one event.

### Step 6: Feature modules with a host API (M per feature, low risk for the first ones)

Shape: `src/features/<name>/`:
- `index.ts`: the only import other code may use; `activate(host): Disposable[]` and `contributes` (see Step 7)
- `contract.ts`: its webview messages
- internal files

`FeatureHost` gives what features need from the core: `SolutionHost`, `t`, `logger`, storage, `extensionUri`, the Solution Explorer's node-action registry. `features/loaders.ts` already hands chunks their context. It becomes the place where `FeatureHost` is built, and the dependency rule says that `features/<x>` imports only its own folder, `features/<y>/index.ts`, the host API and the leaf modules (`core/i18n`, `core/logger`, `core/jsonc`, `parsers/*`).

Order, the most isolated first (they are already chunks):
1. `.http` client and Endpoints (already in `features/`).
2. Resx editor (`services/resx`: 2 files, fan-out 1).
3. Entity Framework, service references and gRPC.
4. Publish, scaffolding, templates.
5. Refactorings (cut `typeRefactoring → RefactoringPanel`).
6. Error List, Test Explorer.
7. NuGet.
8. Debug and build last.

Each move is one PR: move the files, re-export from the old path, switch the importers, delete the re-exports, delete the feature's baseline lines.

Unlocks: per-feature jest folders and Playwright groups that match `features.json` by construction.

### Step 7: Contribution registry instead of hand-edited `extension.ts` and `package.json` (M–L, medium risk)

- Each feature declares its commands, settings, menus, key bindings and views in `src/features/<name>/contributes.ts`, the way `core/contextMenus.ts` does for the tree. Extend `scripts/generate-context-menus.js` into `npm run generate:manifest`. It writes all generated contributions and their `package.nls*.json` keys, as it already does for 86 commands. Hand-written parts stay hand-written until moved.
- `extension.ts` registers stand-ins by looping over the features' `contributes` (command id → loader). A test checks that every command in `package.json` is registered by exactly one feature, and that every feature's commands exist in `package.json`.
- Extend `webviewBundle.test.ts`'s "loads in Node without a window" test (today the only test that touches activation) with a fake `vscode`. It asserts the activation wiring that broke before: the tree shows without focus at start (`bbdf3c38`) and F5 calls the dev-cert check (#50).

Unlocks: `extension.ts` (82 commits, 0 related tests) and `package.json` (81 commits) stop being edited by every feature. Activation gets a jest-speed test.

### Step 8: Node contributors so the model stops knowing features (L, highest risk: last)

`core/Project.ts` keeps the MSBuild model: items, references, properties, frameworks. The nodes that features add are supplied through a registry in `solutionTreeService`: Dependencies children (packages, analyzers, frameworks), Connected Services (WCF, gRPC), test project marks, the Aspire orchestration node. The interface is `(project, nodeId) => ProjectNode[]` plus the context-menu types they bring. This moves `Project.ts`'s 6 feature imports (aspire, grpc, two nuget, serviceReferences, testing) into the features. Do it one contributor per PR, with the tree's existing tests and the 36 tree checks as the guard.

Unlocks: adding a node type no longer edits `Project.ts` or `contextMenus.ts`. The tree checks are needed only when the tree itself changes.

### Playwright alongside (S–M)

- Split `lib.mjs` (923 lines, 53 exports) into `lib/core.mjs` (launch, profile, frames, menus, quick inputs) and per-feature helpers (`lib-nuget`, `lib-testing`, `lib-refactor`, `lib-debug-console`, some of which exist). Then a change in a feature's helper needs that feature's checks only.
- Split the mixed checks (`check-review-fixes-tree`, `-webviews`, `-batch8`, `check-vs-basics`, `check-port-tree-basics`, `check-cpm-review-fixes`) along `features.json`, so a feature's group is complete without them.
- When a Playwright check finds a bug, the fix adds the jest test at the seam first. This was done for all 33 fixes looked up; make it a rule in CONTRIBUTING/DEVELOPER.md.

### Order and what each step needs

| # | Step | Effort | Risk | Depends on | Unlocks |
|---|---|---|---|---|---|
| 1 | Hermetic CI, `test:fast` | S | low | — | trustworthy red/green |
| 2 | Dependency-rule test + baseline | S–M | low | — | boundaries that can't be crossed unnoticed |
| 3 | `features.json` + `npm run affected` + check tags | M | low | 2 (the same folder map) | per-diff test selection, PR Playwright subset |
| 4 | Per-webview contracts + contract tests | M | low–medium | 2 | webview-seam bugs at jest speed; `nuget/types` radius down |
| 5 | Break the core cycle, `SolutionHost` | M | medium | 2 | the 131-file radius splits; shared startup state has one owner |
| 6 | Feature modules + `FeatureHost` (per feature) | M each | low → medium | 5 | feature folders = test groups |
| 7 | Contribution registry, activation test | M–L | medium | 6 for the first features | `extension.ts`/`package.json` no longer shared |
| 8 | Node contributors for `Project.ts` | L | high | 5, 6 | model independent of features |

Steps 1–3 can start at once and in parallel. Steps 4 and 5 are independent of each other. Steps 6–8 go feature by feature, each in its own branch and pull request.

## 5. Quick wins (a day or less each)

1. **Fix `findAspireCli`'s test** (`src/services/debug/aspire/aspireAppHost.spec.ts:86`): use `path.posix` for the `'linux'` case. 30 red Windows runs.
2. **Make the EBUSY test of `centralPackageFiles.test.ts` deterministic** (fake timers or an injected `fs`). 70 red OS jobs.
3. **Isolate the machine-wide NuGet config tests on macOS** (#41's tests). At least 23 red macOS runs.
4. **Name the dotnet-bound tests and add `npm run test:fast`.** Of the 38 test files that spawn dotnet, rename the ones not yet named so to `*.msbuild.test.ts` / `*.dotnet.test.ts`, and add a jest config that ignores them for the inner loop.
5. **Sort the l10n bundles**, with a test that keeps them sorted (en and zh-cn by key). Appends at the end caused 18 conflicted merges each; sorted inserts land in different places. The same applies to `package.nls*.json` (6 and 4 conflicts).
6. **`CHANGELOG.md merge=union`** in `.gitattributes` (34 conflicted merges; the file is a list of one-line entries). Not for code or JSON: `cbe3a302` shows what union does to a script. Not for `manual-testing.md` either, where a deleted entry can come back.
7. **`dependencyRules.test.ts` with the baseline** from section 2 (Step 2 in its smallest form: the six rules, today's edges as the baseline).
8. **Break the contract cycle**: move `LocalNuGetPackage` and its sibling types from `webview/nuget-view/shared.ts` into `types/commands` (or `types/contracts/nuget.ts`) as type-only, so `backend.ts`/`ui.ts` stop importing webview code and `SolutionTree.tsx`/`useVsCodeApi.ts` stop importing the NuGet webview.
9. **`features.json` v0 and `npm run affected`** for jest (`--findRelatedTests`) and Playwright (by check name prefix, as grouped in section 3), with the smoke set for hub files. It is rough, but it already answers "which checks for this diff".
10. **Cut `services/refactoring/typeRefactoring.ts → webview/providers/RefactoringPanel.ts`**: pass the panel's opener in from `features/loaders.ts`, which already constructs both.
