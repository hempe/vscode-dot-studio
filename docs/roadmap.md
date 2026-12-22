# Roadmap

What is left to do, in the order that makes sense. What has been built is in the [history](history.md), what changed per release in the [changelog](../CHANGELOG.md), and what still needs a check in VS Code itself in [manual-testing.md](manual-testing.md).

- **Bugs and small improvements** are [GitHub issues](https://github.com/hempe/vscode-dot-studio/issues) (labels `bug`, `enhancement`, `good first issue`, `help wanted`, `translation`); **Known bugs** below lists the open bugs with the version they affect and the one planned to fix them.
- **Next** is what we do next, in order.
- **On request** is built when someone opens an issue on GitHub (or when the team needs it): ideas, bigger pieces that are parked, and what depends on something outside our hands.
- **Not planned** is what we decided against; a change request brings it back.

Before every pull request into master this page is brought up to date: finished items ticked with where and when, finished versions moved to the [history](history.md), Known bugs matched with the open issues.

## Known bugs

Bugs are [GitHub issues labelled bug](https://github.com/hempe/vscode-dot-studio/issues?q=is%3Aissue+is%3Aopen+label%3Abug), each with the version it affects; the ones still to confirm are labelled `needs-repro`. All open ones are planned for 1.6 (as of 2026-12-22).

- [ ] **Windows: your own build tasks can report a path cut to its file name** ([#70](https://github.com/hempe/vscode-dot-studio/issues/70), affects 1.3.0, planned 1.6): a task of your own in `tasks.json` with `$msCompile` reports `\Order.cs` instead of the full path, so the entry is listed under Miscellaneous Files and a double-click opens nothing. `ForceNoAlign` and `-tl:off` did not stop it. The likely cause is ConPTY breaking the lines of the task's terminal (not confirmed, and possibly VS Code's to fix: then it moves to Upstream fixes). The extension's own Build commands don't have it.
- [ ] Debug Test of VSTest tests doesn't stop at a breakpoint on GitHub's Ubuntu runner ([#68](https://github.com/hempe/vscode-dot-studio/issues/68), affects 1.3.0, CI only, planned 1.6): the test host runs to the end without waiting for the debugger. Only seen there so far (check-multi-target-tests, check-run-settings; an expected failure in CI), not reproduced in an Ubuntu 26.04 container with the same SDK and C# extension. Next: log `startDebugging`'s answer for the attach and how long it took.
- [ ] Select Framework from the Command Palette without a solution opens an empty pick ([#86](https://github.com/hempe/vscode-dot-studio/issues/86), affects 1.4.0, planned 1.6): it should say "Open a solution first."
- [ ] NuGet: the package details cache ignores which sources were asked ([#100](https://github.com/hempe/vscode-dot-studio/issues/100), `needs-repro`, affects 1.4.0, planned 1.6): keyed on the package id alone (`nugetV3Service.ts`), so a lookup on one source and one on all can get each other's answer (wrong feed names in Updates and Consolidate)
- [ ] A solution file with an upper-case extension (`App.SLN`, `App.SLNX`) fails to load ([#101](https://github.com/hempe/vscode-dot-studio/issues/101), affects 1.4.0, planned 1.6): `createSolutionFileHandler` compares the extension case-sensitively
- [ ] The Error List does nothing when only a `.sln` file is open, without its folder ([#103](https://github.com/hempe/vscode-dot-studio/issues/103), affects 1.4.0, planned 1.6): the decided fix is that opening a solution file opens the solution's folder, as Visual Studio opens the solution
- [ ] Properties tabs: a value typed, confirmed and cleared quickly is not saved as cleared ([#104](https://github.com/hempe/vscode-dot-studio/issues/104), affects 1.4.0 (project Properties), planned 1.6)
- [ ] Resource editor: edits of culture columns don't mark the tab dirty, aren't undone with it and can be left unsaved on close ([#106](https://github.com/hempe/vscode-dot-studio/issues/106), affects 1.5.0, planned 1.6; from the 1.5 code review): needs a custom-editor model change. A culture file that an Undo or Redo changes after a save is saved with the opened file since [#112](https://github.com/hempe/vscode-dot-studio/issues/112) (fixed in 1.5)
- [x] check-resharper: F5 next to an unconfigured ReSharper sometimes doesn't start the app ([#105](https://github.com/hempe/vscode-dot-studio/issues/105), CI only): the check pressed F5 before Set as Startup Project's `launch.json` was there (logged in CI), so VS Code asked the C# extension for a configuration (its "Required assets" question); it now waits for the Startup configuration and for VS Code to show it (1.6)
- [ ] check-dotnet-watch on Windows CI: after a rude edit the app sometimes doesn't come back within the budget ([#114](https://github.com/hempe/vscode-dot-studio/issues/114), CI only, planned 1.6). Measured 2026-12-22: the restart takes 4-5 s on Windows CI (9-11 s on Linux), so not slowness; in 2 of 6 Windows runs dotnet watch's rebuild failed with 2 errors in Shop.Generators (the sample's source generator; the line ends "...process.", likely a file in use) and then waited for "Fix the error to continue". The check now prints the whole terminal's error lines when it happens; next: read them and report to dotnet/sdk if dotnet watch holds the generator's assembly

Fixed on the `1.5` branch, still open on GitHub until 1.5 is merged into master: [#59](https://github.com/hempe/vscode-dot-studio/issues/59), [#66](https://github.com/hempe/vscode-dot-studio/issues/66), [#75](https://github.com/hempe/vscode-dot-studio/issues/75), [#77](https://github.com/hempe/vscode-dot-studio/issues/77), [#78](https://github.com/hempe/vscode-dot-studio/issues/78), [#79](https://github.com/hempe/vscode-dot-studio/issues/79), [#80](https://github.com/hempe/vscode-dot-studio/issues/80), [#81](https://github.com/hempe/vscode-dot-studio/issues/81), [#82](https://github.com/hempe/vscode-dot-studio/issues/82), [#83](https://github.com/hempe/vscode-dot-studio/issues/83), [#84](https://github.com/hempe/vscode-dot-studio/issues/84), [#85](https://github.com/hempe/vscode-dot-studio/issues/85), [#87](https://github.com/hempe/vscode-dot-studio/issues/87), [#107](https://github.com/hempe/vscode-dot-studio/issues/107), [#108](https://github.com/hempe/vscode-dot-studio/issues/108), [#109](https://github.com/hempe/vscode-dot-studio/issues/109), [#110](https://github.com/hempe/vscode-dot-studio/issues/110), [#111](https://github.com/hempe/vscode-dot-studio/issues/111), [#112](https://github.com/hempe/vscode-dot-studio/issues/112), [#113](https://github.com/hempe/vscode-dot-studio/issues/113).

## Next

The small improvements (the rest are [issues labelled enhancement](https://github.com/hempe/vscode-dot-studio/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement)); automating the remaining entries of [manual-testing.md](manual-testing.md) is part of 1.6's tests:

- [ ] NuGet manager: Update and Consolidate restore the whole solution once when more than one project changed; a project of the solution that cannot restore for its own reasons then shows as a failed update. To check on Acme.Core, and restore only the projects that changed if it gets in the way

## 1.4.0 (stable, 2026-12-19)

Done: 1.3 plus the fixes for the bugs found in it, see the [history](history.md#released-in-140-2026-12-19) and the [changelog](../CHANGELOG.md).

## Versions

Odd minor versions bring features and go out as pre-releases; even ones are bug fixes only and go out as stable (decided 2026-12-17). Each feature passes the ship gate (its Playwright check on Linux and Windows, docs and image, zh-cn) before the next starts; what is not through the gate does not ship. 1.5 and 1.7 became one release, 1.5 (decided 2026-12-18); 1.7 was planned again on 2026-12-20 (below); 1.6 is bug fixes, like 1.4.

Release rhythm (decided 2026-12-20): a pre-release goes out, then at least one or two days for bug reports, then the even stable release with the fixes, then again one or two days before the next pre-release. So: 1.5 (pre-release) → wait → 1.6 (stable: 1.5's fixes) → wait → 1.7 (pre-release) → wait → 1.8 (stable) → 1.9 (pre-release: architecture and tests) → 1.10 (stable) → 2.0 (stable, the public release) → features again from 2.1. Work on the next odd version goes on in parallel on its own branch; it only ships after the even release before it.

## 1.5.0 (pre-release)

Every feature and every step before the release is done, see the [history](history.md#released-in-150-pre-release-done-2026-12-22). Left before it ships:

- [ ] `src/test/e2e/README.md` lists every check (missing on 2026-12-19: check-add-new-item-solution, check-code-coverage, check-container-publish, check-explorer-location, check-http-client, check-inline-values, check-long-name, check-rename-symbol-file, check-status-bar-startup, check-test-explorer-project-changes, check-test-time-estimate, check-tree-configuration); a test that fails when one is missing
- [ ] Manual checks only a person can do: the 1.5 entries of [manual-testing.md](manual-testing.md) (Visual Studio opening our container profiles, container publish to Docker Hub and with Podman only, the Aspire install command on Windows, Blazor WebAssembly in Edge or Chrome on Windows and macOS, ReSharper set up with a JetBrains account, ...); they don't hold the pre-release, a person ticks or removes them
- [ ] Screenshots and GIFs, last (the full capture run is in progress, 2026-12-22): `capture.sh` has the 1.5 scenes `resx-editor`, `http-files`, `dotnet-tools`, `scaffolding`, `publish-container`, `nuget-block-updates` and `inline-values` (`tests-missing-runtime.png` exists too). No scene yet for Blazor WebAssembly debugging (run-and-debug.md "Blazor WebAssembly"), Aspire (the dashboard, F5 through the Aspire extension), the `.editorconfig` hint (code-analysis.md "From Ctrl+.") and the Testing view's "not built yet" after a project change (tests.md "When a test project changes")
- [ ] The release: the PR into master, the GitHub release (pre-release), Open VSX, the Marketplace

## 1.6 (stable: 1.5's fixes and tests, planned 2026-12-20)

Like 1.4 after 1.3: no new features. 1.6.0 is 1.5 plus the fixes for what comes up in it, and the tests that make the next fix cheaper. The `1.6` branch is made from the `v1.5.0` tag when the first fix for a released bug comes; until 1.5.0 is out, fixes go into 1.5. Released one or two days after 1.5.0 at the earliest, once its reports are in.

**First, before any other 1.6 branch** (asked 2026-12-21; every open branch touches these files, so right after 1.5.0 is merged)

- [x] **No more `scripts/spikes/`**: the Playwright checks are no spike any more (129 checks, `lib.mjs`, budgets, the runner, CI) and move with `git mv` to `src/test/e2e/`, next to `src/test/unit/`; the finished Roslyn spike's `lsp.mjs` (an LSP client for probing the C# server) moves to `scripts/tools/lsp-probe.mjs`, its README's result is in `docs/history.md` already. Every reference follows: the Playwright workflows, `.gitignore`, `capture.sh`, CLAUDE.md, DEVELOPER.md, the docs pages, the website, the fixture READMEs, comments in `src/`. Spikes from now on live on `probe/...` branches only, their results in `docs/`

**Fixes**

- [ ] **Every bug reported on 1.5.0** (GitHub issues labelled bug, "affects 1.5.0"): fixed test first, a check where the bug was in the UI, its CHANGELOG line with the issue link
- [ ] **What the 1.5 round left open**: findings of the audits and the code review that were not fixed before 1.5.0, and the open bugs it didn't reach (Known bugs above: #68 VSTest Debug Test on Ubuntu, #70 Windows build tasks' cut paths, #86, #100, #101, #103, #104, #106, and the CI flakes #105, #114)
- [ ] **What you find in the Contoso tour** (scripts/screenshots/sample/TOUR.md) that wasn't fixed before 1.5.0

**Tests (the larger part, as in 1.4)**

- [ ] **No flaky check**: the full Playwright run green three times in a row on Linux and Windows (debug-console on Linux and run-settings on Windows failed now and then in 1.5); a check that fails now and then gets its cause found, not a retry
- [ ] **Full-surface audits for every area not audited in 1.5**: Solution Explorer, NuGet manager, refactorings, project Properties, Publish, Configuration Manager, Error List, Test Explorer, templates: every menu entry, button, option, message and error path driven through the UI and its result asserted (the 1.5 audit rules)
- [ ] **docs/manual-testing.md down to what really needs a person** (another account, real hardware, Visual Studio on Windows): every entry a check can do becomes one
- [ ] **Coverage of the 1.5 code**: line and branch coverage measured for what 1.5 added (whole project at 1.4: 88% lines, 81% branches), the gaps in error paths closed with unit tests
- [ ] **GIFs without the dead time** (asked 2026-12-22): the scenes wait about 4 seconds before each action (e.g. central-packages.gif), which makes them slow to watch; wait for the UI to be ready instead of fixed pauses, then a pause of about 200 ms before the next action (at most half a second), enough to see what changed; longer only where the result itself takes a moment to read (a dialog with text), and then measured, not guessed
- [x] **A time budget per screenshot scene** (asked 2026-12-22): `scripts/screenshots/capture.sh` has only the queue's overall limit, so one hanging scene holds the whole 90-minute run; give each scene a budget (like the Playwright checks' `budgets.json`), and on expiry a screenshot of the window, the scene's last step, kill it and go on with the next scene, listing the failed ones at the end so only they are taken again
- [ ] **Faster CI** ([#74](https://github.com/hempe/vscode-dot-studio/issues/74)): Jest sharded across runners and the slowest tests found, so a push gets its unit results in a few minutes

**The architecture review's quick wins** (report: `docs/superpowers/plans/2026-12-20-architecture-review.md` on branch `docs/architecture-review`; a day or less each; the larger steps stay in 1.9)

- [ ] **CI that means something**: of 381 runs since 2026-11-20, 66 failed, almost all on three unstable tests (`findAspireCli` mixing the host's path delimiter with a simulated Linux on Windows, fixed in 1.5 on 2026-12-22; the `centralPackageFiles` EBUSY test, the macOS machine-wide NuGet config tests); fixed so a red run is a real failure
- [ ] **Wait for the thing, never for a fixed time** (asked 2026-12-22; the cause of most flaky failures so far: 150 ms for a 100 ms debounce on macOS, Windows files read while still empty, F5 before `launch.json` was written in #105). Counted on 1.6: 75 sleep-then-check waits in 44 unit test files (fake timers in only 18), 988 `waitForTimeout` in 129 Playwright files against 363 condition waits. Not every fixed wait is wrong: the pause inside a polling loop ("check, wait, check again until a deadline") stays. Fix the others:
  - **Unit tests:** every sleep followed by an assertion waits for the condition (a small `until(() => …, timeout)` helper) or uses fake timers; `ConfigurationManagerPanel.test.ts` and `StartupProjectsPanel.test.ts` were fixed in 1.5, the rest (`ResxEditorProvider`, `Project.items`, `Project.newFiles.msbuild`, `hover`, `icons.contrast` and the others the count finds) follow
  - **Playwright:** every `waitForTimeout` followed by a single `check` becomes a wait for the state (`waitFor`, `waitForFileContent`, a polling helper in `lib.mjs`); pauses inside polling loops and the short pauses that let VS Code settle before an input stay, each with a comment saying why
  - **A guard test** (like the README and bundle tests) that fails on a new "fixed wait, then one assertion" in unit tests and checks, with an allow-comment for the deliberate cases, so it doesn't creep back
- [x] **Tests that need dotnet are named so**, so a fast run (`npm run test:fast`) can leave them out (done 2026-12-22: whole files `*.dotnet.test.ts` / `*.msbuild.test.ts`, single tests `withDotnet` from `testSupport/dotnet.ts`; `dotnetTestNames.test.ts` keeps it so)
- [x] **Fewer merge conflicts in lists**: the l10n bundles kept sorted (a test checks it; done 2026-12-22: `npm run sort:l10n`, `l10nSorted.test.ts`, also `package.nls*.json`), `merge=union` for `CHANGELOG.md` (only there; DEVELOPER.md, "Merging", says why)
- [x] **A dependency-rule test** that only lets today's forbidden imports shrink (seeded with the current ones), like the webview-bundle test (done 2026-12-22: `dependencyRules.test.ts`, 8 rules plus the lazy features, a baseline of 87 imports)
- [ ] **A first feature map** (`features.json`: which files belong to which feature) and `npm run affected`: the jest files and Playwright checks a diff needs, plus a small smoke set for the hub files
- [ ] **Two cycles cut**: the message contract and `webview/nuget-view/shared.ts`, and `typeRefactoring` → `RefactoringPanel`

**Small follow-ups found along the way**

- [ ] **The website brought up to 1.6** (1.5 was a pre-release and left `site/` as it was): its own images in `site/assets/images` (the `site-*` scenes of `capture.sh`, whose click positions are from before 1.5's taller side bar), the numbers (tests, checks), the 1.5 and 1.6 features
- [ ] **Error List in a folder without .NET files**: Show Error List still does nothing there (only the no-folder case got a message in #103); say why, as for the no-folder case
- [ ] **Activation with an upper-case solution file**: the `workspaceContains:**/*.sln` activation globs are case-sensitive on Linux, so a folder with only `App.SLN` doesn't start the extension by itself (#101 made it load once running)

**Release**

- [ ] The same steps as every release: CHANGELOG, docs, screenshots last, the PR into master, the GitHub release (stable), Open VSX, the Marketplace

## 1.7: the next Visual Studio parity step (decided 2026-12-20)

1.5 brought most of Visual Studio's day-to-day tools; 1.7 closes the gaps a Visual Studio user still notices. Work starts after 1.5.0 has shipped.

Goal:

1. [ ] **Properties per file** (M): Visual Studio's Properties window (F4) for a file in the Solution Explorer: Build Action, Copy to Output Directory, Custom Tool and the other item metadata Visual Studio shows, written into the project file like Visual Studio does (an `Update` item for globbed files, the item's own metadata otherwise); today only Edit Project File or Exclude / Include From Project
2. [ ] **Exception Settings window** (M, probe 2026-12-17 `docs/superpowers/plans/2026-12-17-exception-settings-probe.md` on branch `probe/exception-settings`): Visual Studio's list of exception types to break on (thrown / user-unhandled), plus Break when this type is thrown / Don't break on this type from an exception stop; today the Breakpoints section's filters with a condition
3. [ ] **Configure Service Reference** (S-M): change a WCF reference's address and options (namespace, collection types, reuse types) like Visual Studio's dialog, instead of editing `ConnectedService.json`

3b. [ ] **Error List in the status bar** (S; asked 2026-12-21): a status bar entry with the Error List's error and warning counts (build errors and the language server's live ones, so it can differ from Problems' counter), a click opens the Error List; a setting turns it off

3c. [ ] **The scaffolders Visual Studio has and we don't** (S-M; decided 2026-12-21): MVC View, Minimal API (endpoints, with and without Entity Framework) and Razor Component (Blazor) in Add > New Scaffolded Item..., with the folder and namespace of the clicked node like the others and each one run through the UI in check-scaffolding

Stretch goal:

4b. [ ] **Entity Framework like EF Core Power Tools** (M-L; decided 2026-12-20): Visual Studio itself has only the Package Manager Console for these; ErikEJ's free EF Core Power Tools extension gives them a UI, and we do the same. Reverse Engineer (database-first): a wizard for the connection and provider, the tables and views, and the options (namespace, folder, data annotations, pluralisation), saved in a `efpt.config.json` compatible with Power Tools so a team mixing Visual Studio and VS Code shares one configuration, re-run from the project menu; plus Drop Database as an entry of the Entity Framework submenu (Bundle Migrations and Optimize DbContext are there since 1.5). Check whether Power Tools' cross-platform CLI (`efcpt`) can do the generation

Stretch-stretch goal:

5. [ ] **Packages per target framework** (L, hard and error prone, see "Per-framework packages" under On request): evaluate every framework of a multi-targeted project and show each framework's packages in the tree, the NuGet manager and the update confirmation; edits respect the conditions

Before 1.7.0 ships: the same steps as for 1.5 (docs, every feature's whole surface in a check through the UI, the UI polish check in the default themes and Fili.VSCode2026 Dark, full Playwright run on Linux and Windows, code review, manual checks, screenshots last).

## 1.9: architecture and tests (decided 2026-12-20)

A big testing pre-release, no new features: the architecture review's plan and all 29 findings of the deep review (`docs/superpowers/plans/2026-12-20-architecture-review.md` and `2026-12-20-architecture-findings.md` (branch `docs/architecture-review`)), so that a change in one feature needs that feature's tests, not the whole suite. It starts early, as soon as 1.7's features are built. Every step leaves the product working (no big bang) and is covered by tests before the next one; the full Playwright run on Linux and Windows stays green after each. 1.10 (stable) follows with its fixes, then 2.0.

**The plan's steps** (the 1.6 quick wins come first: trustworthy CI, the dependency-rule test, `features.json` and `npm run affected`)

- [ ] **Break the core cycle** (#1, #3): `Solution` no longer imports `DebugConfigService`; `setStartupProject` moves into `services/debug`, `Solution` gets a startup reader; `Project` stops asking the global solution for its framework
- [ ] **One owner of the startup project** (#2, #9, #21, #23): a `StartupState` read once and cached, changed in one place, one "startup changed" event instead of six hand-wired refreshes; no synchronous re-parse of `launch.json`/`tasks.json` per read
- [ ] **Launch configuration as a pure function** (#22): `launchConfigurationFor(inputs)` decides Aspire / .NET Framework / Blazor / coreclr without I/O; the two slowest tests (86 s, 67 s) become unit tests
- [ ] **One message contract per webview** (#13, #14, #15, #26): `BackendCmd` split per webview, exhaustive switches (`assertNever`), incoming messages validated, the shared messaging helper out of the webview folder, one listener hook in the React apps; contract tests at each seam
- [ ] **A panel base** (#16, #17): the nine panels' singleton and lifecycle code in one place, disposables registered
- [ ] **Activation that can be tested** (#8, #10, #11, #12): `activate()` split into registrations with explicit dependencies instead of nine static singletons set up in order and static fields written with `??=`; a contribution registry instead of editing `extension.ts` and `package.json` by hand; an activation test
- [ ] **The solution model's lifetime** (#4, #5, #6, #7): watchers and project subscriptions disposed with what they belong to, project initialisation awaited instead of polled every 100 ms, `SolutionService`'s 11 static fields behind an instance
- [ ] **Features own their tree nodes** (plan step 8): `Project.ts` stops importing Aspire, gRPC, NuGet, service references and testing; features contribute their nodes
- [ ] **Solution file edits behind the handler** (#24): `.sln` and `.slnx` edits through `ISolutionFileHandler` instead of `isSlnx` branches in every edit
- [ ] **NuGet caches** (#19, #20): one cache with one invalidation (Refresh and source edits clear all of it), failures as results with a reason instead of `null`
- [ ] **The NuGet manager's state** (#27, #28): `nuget-view/App.tsx` (1,420 lines, 31 `useState`) on one reducer; the tabs styled once
- [ ] **Playwright helpers split** (#29): `lib.mjs` (923 lines, used by 124 of 129 checks) split by concern behind a re-exporting `lib.mjs`; importing it no longer starts the watchdog

**Tests**

- [ ] Each step: unit and contract tests first for what it moves, then the move; `npm run affected` proves the narrower test selection works (a change in one feature selects that feature's tests)
- [ ] The test pyramid after 1.9: what the review found only Playwright or users caught (about 28 of 38 bugs could have been unit or contract tests) has fast tests; Playwright keeps what needs the real editor, SDK or C# extension
- [ ] **Chained Playwright checks, one run per system** (asked 2026-12-21; design 2026-12-22: `docs/superpowers/plans/2026-12-22-chained-e2e-design.md` on branch `docs/architecture-review`, a main chain in 11 chapters from an empty folder to the UI sweep, side tours for other VS Code starts, checkpoints, assertion IDs so nothing is lost): today each of the 129 checks starts from nothing (copy the sample, start VS Code, wait for the C# server, restore and build) in its own CI job, 258 jobs that take about an hour behind GitHub's ~20 parallel jobs, most of it setup. Instead one VS Code per system works through the steps like a working day (open the solution, build, packages, refactorings, debugging, publish...), each step building on the one before. Needed so it doesn't become a row of dominoes: a failed step is recorded, the workspace goes back to a known point (a git reset of the copy) and the chain goes on; steps that change the machine (trusting the dev certificate, Docker, tool installs, another C# extension) are placed on purpose or in a short chain of their own; a result per step in the summary; a single step can still run on its own (its prerequisites set up first) for work on one feature. Measured before and after: run time per system and runner minutes
  - The scenario is written once and both are made from it (asked 2026-12-22): the steps (what to click, what should happen) produce `TOUR.md` for people and drive the chained run, so the manual tour is always tested and the test always readable. Starting point: the walk-through of `TOUR.md` the 1.5 tour agent wrote (branch `probe/chained-tour`)
  - Screenshots and GIFs from the chain (asked 2026-12-22, instead of running `capture.sh` in parallel shards): the chain already reaches every feature in a real state, so it takes the README and docs images on its way (Playwright screenshots, recorded frames for the GIFs), replacing `capture.sh`'s second automation with xdotool and pixel positions (which 1.5's 22 px taller side bar broke for almost every scene); only images that changed need a look
- [ ] Measured before and after: jest files a change in `Project.ts`/`Solution.ts` selects (131 of 438 today), CI time, the share of red CI runs that are real failures

Bugs the review found go into 1.6: #100 (the NuGet details cache key), #101 (`App.SLN` in upper case).

## After 2.0: features on the cleaner base

- [ ] **Docker launch profiles** (moved from 1.7 on 2026-12-22, "we don't ship half features"): started on branch `feature/1.7-docker-profiles` (F5/Ctrl+F5 in the container like Visual Studio's fast mode with netcoredbg, ports, environment, HTTPS, browser; Docker tested). Still to do before it ships: Podman actually run (the team uses it), `.dcproj` docker-compose projects, Stop keeping the container like Visual Studio. Was: **Docker launch profiles** (M): the `Docker` profile of `launchSettings.json` and `.dcproj` docker-compose projects: F5 builds the image and runs and debugs the app in the container like Visual Studio (asked for in vscode-solution-explorer's #85 and #76); Podman as the engine where Docker is not installed (the team runs Podman)

The features planned for 1.9 until 2026-12-20, built after the public release (2.1 and later), faster on the new architecture:

1. [ ] **Publish to Azure App Service** (M-L), plus IIS Web Deploy and FTP: Visual Studio's most used publish targets for web apps (today Folder and container registry); the publish profile (`.pubxml`) Visual Studio writes, sign-in through the Azure account VS Code already has (or `az`), the app picked from a list
2. [ ] **Diagnostic Tools window** (L): what Visual Studio shows beside every F5 session: live CPU, memory, GC and exceptions of the running app (`dotnet-counters`), a memory snapshot (`dotnet-gcdump`) and a CPU trace (`dotnet-trace`) at a click, with a readable view of the result
3. [ ] **OpenAPI client under Connected Services** (M): Visual Studio's Add > Service Reference > OpenAPI (from a URL or file), generated with NSwag or Kiota (Microsoft deprecated `dotnet openapi` in .NET 10), Update and Remove like the WCF references

Stretch:

4. [ ] **Parallel Stacks** (M): every thread and task as a graph while stopped, built from the debugger's threads and stacks
5. [ ] **Code Cleanup like Visual Studio** (S-M): cleanup profiles and sorting usings (today `dotnet format` with `.editorconfig`)
6. [ ] **One build for all selected tests** (S-M) instead of one per test project
7. [ ] **Local folders as NuGet sources browsed in the manager** (S)

Later:

- [ ] **Our own C# layer** (L+L; the three probes of 2026-12-19 on branches `probe/own-roslyn-ls`, `probe/own-debugger`, `probe/dotrush-2`, reports in their `docs/superpowers/plans/2026-12-19-*.md`): our own Roslyn language server and debugger (clrdbg first, netcoredbg as fallback) as an opt-in next to the C# extensions; Razor's HTML side; what it removes (the menu entries we can't hide, the second test runner, the unreadable project context, the `codeActions.exclude` workaround). Not Visual Studio parity by itself, but the way to it for:
- [ ] **Edit and Continue / Hot Reload while debugging** (XL): no C# extension's debugger can; our own debugger could, through a Hot Reload request over DAP (netcoredbg applies deltas only over MI today; see "Upstream fixes we can contribute")
- [ ] **DotRush** as a third choice: stays On request (Razor, its own Test Explorer, .NET 11 generators block it; the refactorings run in its server since the 2026-12-19 probe)
- Wait for an issue: Go to Base for members, Value Tracking (through our server extension), live source-generator output, test-data inlay hints. Skip: postfix templates, smart completion, `.DotSettings`, JetBrains annotations, ReSharper Build

Skipped (Visual Studio Enterprise only, deprecated, or covered by VS Code and its extensions): IntelliTrace, Live Unit Testing, Snapshot Debugger, the Task List, T4 templates, the Settings designer, `packages.config`.

## 2.0: the public release (decided 2026-12-20)

2.0 is the version we tell people about: it comes after 1.9 and 1.10, is a stable (even) release, and is the one the outreach points to. Nothing new for its own sake: what's in 2.0 is what someone trying it for the first time, on their own, notices. Done when every item below is ticked; the release gets the same steps as 1.5 and 1.7 before it.

**Works everywhere it says it does**

- [ ] **The full Playwright run green on Linux and Windows**, three runs in a row without a flaky failure (today a few checks fail now and then: debug-console on Linux, run-settings on Windows); every check within its time budget
- [ ] **macOS**: unit CI runs there already; the Playwright checks on a macOS runner at least once before the release (keys are Cmd there: the checks' key presses and our key bindings' `mac` variants), the fixes it finds, and the README saying what's tested on which system
- [ ] **Big solutions**: a generated solution with 500 projects and 20,000 files opens, expands, searches and builds without the tree or the NuGet manager getting slow; measured before and after (the tree's rendering is On request today); limits written in the docs
- [ ] **Both C# extensions and the editors we name** (VS Code, VSCodium, Cursor, Windsurf): a check run in each, or the README says which ones are tested

**First run, on its own**

- [ ] **Someone new gets to F5 without the docs**: install the extension, open a folder with a solution and press F5. Each missing piece says what's missing and offers the fix: no .NET SDK (and which version the `global.json` asks for), no C# extension or a turned-off one, an untrusted dev certificate, a solution that doesn't restore (feed credentials). A check per case, on a clean profile and a machine without .NET
- [ ] **Open a folder without a solution**: the Solution Explorer offers to create one or open the project files it finds (today: what does it say?)
- [ ] **A short walkthrough** (VS Code's Getting Started walkthrough contribution): Solution Explorer, F5, NuGet, Test Explorer, the Visual Studio keys, in every language we ship

**Docs and website**

- [ ] **Every feature on a docs page with a current image**, the screenshots retaken last; the README stays the store page
- [ ] **"Coming from Visual Studio"**: one page mapping what Visual Studio users reach for to where it is here (menus, keys, windows), and what's different or missing (from `docs/visual-studio-comparison.md`)
- [ ] **The website** (`site/`) brought up to date with 2.0: the feature list, the numbers (tests, checks), the languages
- [ ] **Privacy and licences**: a page saying what the extension sends where (nothing of its own; NuGet feeds, nuget.org's API, the .NET tools it runs) and the third-party licences of what we ship

**More languages**

- [ ] **More languages** (M per language once the pipeline exists): today English and Simplified Chinese (`zh-cn`). For 2.0: German (`de`), Spanish (`es`) and Portuguese (`pt-br`, the code VS Code's language pack uses). Each needs `package.nls.<lang>.json`, `l10n/bundle.l10n.<lang>.json`, the i18n coverage test extended to every language, the Chinese-UI Playwright check generalised to any language pack, and a native-speaker review of the terms against Visual Studio's own translation of that language (menus and dialogs should read like VS in that language). Not planned for 2.0: French and the other languages VS Code has packs for; On request

**Feedback and support**

- [ ] **Issue templates** for a feature request (with "what does Visual Studio do") next to the bug template, and GitHub Discussions (already on) linked from the README for questions
- [ ] **Bug reports with what's needed**: a command that collects the versions (VS Code, the extension, the C# extension, the .NET SDKs) and the log into a new issue's text, so a report doesn't need three rounds of questions
- [ ] **The On request issues** (#88 to #99 and newer) triaged by their votes before 2.0: the most asked-for go into 2.0 or the version after

**Release**

- [ ] **The Marketplace upload automated** like Open VSX's (today by hand): needs a Marketplace token as a GitHub secret, your decision
- [ ] **Outreach** with 2.0 (see the reach plan: sharing, not selling; plain and checkable): the drafts need your OK

## Upstream fixes we can contribute

Problems in the C# extensions, their debuggers or the language server that our users meet. Not ours to fix in this repository, but ours to fix upstream with a pull request (decided 2026-12-17: "it can be our problem, and a nice one to fix for the project"). Each starts with a reproduction and an issue; posting needs the user's OK.

- [ ] **vscrui's tab panels colour all their text with the badge foreground** (found 2026-12-20, [#82](https://github.com/hempe/vscode-dot-studio/issues/82)): themes with dark badge text make the whole tab area black on dark; we override it in our webview shell (1.5) — an upstream fix would use `--vscode-foreground` for the panel and keep the badge colour for the count badge only

- [ ] **dotnet watch (SDK 11.0.101) crashes in any configuration but Debug** ([dotnet/sdk#57358](https://github.com/dotnet/sdk/issues/57358), open; found by the 1.4 gate, 2026-12-19): it logs "browser tools not supported" (`LogEvents.BrowserToolsNotSupportedByProjectSettings`, event id 1021) without a `MessageDescriptor` for it, and `MessageDescriptor.GetDescriptor` throws KeyNotFoundException. Start with dotnet watch in Release ends at once (docs/run-and-debug.md). The fix upstream: a descriptor for the event (or a lookup that falls back). The extension works around it since 1.4.0 ([#72](https://github.com/hempe/vscode-dot-studio/issues/72): `-property:EnableHotReloadInRuntimeConfigDevFile=true` outside Debug, `BROWSER_TOOLS_PROPERTY` in `hotReloadCommand.ts`); take that out when dotnet/sdk#57358 is fixed
- [ ] **.NET 11's Blazor Gateway outlives `dotnet run`** (dotnet/aspnetcore, package `Microsoft.AspNetCore.Components.Gateway` 11.0.1; [#80](https://github.com/hempe/vscode-dot-studio/issues/80), 2026-12-19): on Linux, when `dotnet run` is killed (Stop under Microsoft's C# extension's WebAssembly debugger), `blazor-gateway.dll` keeps running with the app's port; .NET 10's `blazor-devserver.dll` exits with it. The fix upstream: the Gateway exits with its parent, as the DevServer does. Check for an open issue first. Our workaround since 1.5: `orphanedDevServer.ts` stops it when the debugging session ends
- [ ] **netcoredbg ignores `console`** (Samsung/netcoredbg, used by the Open VSX C# extension `muhammad-sammy.csharp`; found for [#20](https://github.com/hempe/vscode-dot-studio/issues/20), 2026-12-17): with `shinobi.debug.console` set to `externalTerminal` or `integratedTerminal` the app's input and output still go to the Debug Console and no console window opens, on Windows and Linux (Microsoft's debugger honours it). Likely needs DAP `runInTerminal` support in netcoredbg's launch, or the fork passing it through; `check-debug-console-open-vsx.mjs` asserts today's behaviour and flips when it is fixed
- [ ] **netcoredbg: exception filters do not announce `supportsCondition`** (Samsung/netcoredbg `vscodeprotocol.cpp`; probe 2026-12-17): its "all" and "user-unhandled" filters take a condition (types, `!Type`) but VS Code greys out Edit Condition... because the filters don't say so; also readable labels ("All Exceptions", "User-Unhandled Exceptions"). Check for an open issue first; small
- [ ] **netcoredbg: a Hot Reload request over DAP** (the path to Edit and Continue with an open debugger; see "Hot Reload with the debugger attached" below): netcoredbg applies deltas only over MI today
- [ ] **Configure severity writes nothing after a new `.editorconfig`** (Roslyn's nested code action, both C# extensions; found 2026-12-17, `docs/code-analysis.md`): Ctrl+. > Configure severity fails ("Failed to make an edit for completion" in the C# log) while the `.editorconfig` is newer than the server's load of the solution, until the language server restarts. Our workaround: a hint with a Restart Language Server button when an `.editorconfig` appears (1.5)
- [ ] **No inline variable values with Microsoft's C# extension** (found 2026-12-17, `docs/run-and-debug.md`): with `debug.inlineValues` on, the Open VSX extension shows them and Microsoft's shows none. Cause (found 2026-12-17, not an empty provider): Microsoft's debugger names variables with their type (`count [int]` in the `variables` response), so VS Code's lookup by name finds none; neither C# extension has an inline values provider. Fix upstream: a provider in the C# extensions (or plain names from the debugger, which is closed source). Our workaround: our own provider (1.5)
- [ ] **Microsoft's Aspire extension should accept `muhammad-sammy.csharp`** (`microsoft/aspire`, extension `microsoft-aspire.aspire-vscode`; probe 2026-12-17, `docs/superpowers/plans/2026-12-17-aspire-probe.md` on branch `probe/aspire`): it offers its `project` launch type, which starts each service of an AppHost in a debug session, only when the extension ID `ms-dotnettools.csharp` is installed. With the Open VSX C# extension, whose debugger also takes `coreclr` configurations, it runs everything without a debugger, so service breakpoints never hit in VSCodium and the other Open VSX editors. Its Open VSX listing is also stale (1.0.2 from January 2026 against 1.26.0 on the Marketplace). Check for an open issue first; small on our side. Without it, service debugging with the Open VSX extension would need our own server for DCP's IDE execution protocol (L, on request only)
- [x] **`dotnet.codeActions.exclude`**: in the Open VSX C# extension since 11.10.3 (muhammadsammy/free-vscode-csharp#118); offered to Microsoft's as [dotnet/vscode-csharp#10053](https://github.com/dotnet/vscode-csharp/pull/10053) (issue #10052), waiting for review
- [ ] **`dotnet ef dbcontext optimize` writes to `/<SubNamespace>` without `--output-dir`** (dotnet/efcore, dotnet-ef 10.0.13; found walking the Contoso tour, [#109](https://github.com/hempe/vscode-dot-studio/issues/109), 2026-12-21): a DbContext in `Shop.Web.Data` (root namespace `Shop.Web`) failed with *Access to the path '/Data' is denied*; we pass `--output-dir CompiledModels` since 1.5. To report upstream with a minimal repro.
- [ ] **Roslyn's `solution/open` never unloads a project** (dotnet/roslyn's LanguageServerProjectSystem, both C# extensions; found by the 1.4 gate, [#64](https://github.com/hempe/vscode-dot-studio/issues/64), 2026-12-19): after `Contoso.slnx`, opening a filter of two of its projects only logs `Loading ...slnf...`; a file of a project the filter leaves out keeps that project's context and its warnings in Problems. It should unload the projects the new solution lacks. In the C# extension a restart reopens the solution it opened first and `dotnet.openSolution` takes no path; one that took a path would let us switch without Reload Window.
- [ ] **Mono Debug is archived upstream** (microsoft/vscode-mono-debug, archived and unpublished from the Marketplace on 2026-11-16; [#60](https://github.com/hempe/vscode-dot-studio/issues/60)): it can't get fixes there any more; we install its last version, 0.16.3, from Open VSX (SHA-256 pinned). If it ever stops working with a newer VS Code or Mono, the option is bundling its MIT-licensed debug adapter in our extension
- DotRush's asks (an extension-message request for our refactorings, a setting to turn off its Test Explorer, Sync Namespaces, project file watching, launch profile variables, its picker and status bar item, hiding code actions): parked with DotRush under On request

## On request

Ideas and small things, one line each. Those with an issue: 👍 or comment there if you want it; we build what is asked for.

- [ ] [#88](https://github.com/hempe/vscode-dot-studio/issues/88) Azure Functions in .NET Aspire Orchestrator Support (S-M; decided 2026-12-20): Visual Studio offers it on Functions projects too; registered with `builder.AddAzureFunctionsProject<...>()`, the `Aspire.Hosting.Azure.Functions` package and an Azure Storage resource
- [ ] **Parked (decided 2026-12-17; not in 1.5, see After 2.0):** [DotRush](https://github.com/JaneySprings/DotRush) (MIT: its own Roslyn language server and an open-source debugger, clrdbg) as a third choice next to the two C# extensions, before any language server or debugger of our own ([#27](https://github.com/hempe/vscode-dot-studio/issues/27), branch `dotrush`, nothing of it in releases yet):
  - **Probe done 2026-12-16** (results in `docs/superpowers/plans/2026-12-11-dotrush-dropin-check.md` on the `dotrush` branch): with small fixes on that branch it works as a backend in VS Code and VSCodium (the solution loads, errors in the tree and the Error List, F5 with the launch profile and breakpoints, Ctrl+F5, Attach to Process, debugging tests). In the way for C# web apps: no Razor (its owner declined it), our refactorings cannot run in its server, Sync Namespaces gets no edits, its own Test Explorer cannot be turned off (every test twice)
  - Not posted yet: the upstream asks listed in the probe's results (an extension-message request so our refactorings can run, a setting to turn off its Test Explorer, Sync Namespaces, project file watching, launch profile variables, its own picker and status bar item, and a setting to hide code actions as `dotnet.codeActions.exclude` does in the other two; posting needs the user's OK)
  - Soft dependency only, never `extensionDependencies` (decided 2026-12-11): each feature asks which C# extension is active what it can do, and menus hide what is missing
- [ ] AltGr+L on keyboard layouts where it types a character (Polish `ł`; code review A7-5): on Windows AltGr is Ctrl+Alt, so our Ctrl+Alt+L (Visual Studio's Solution Explorer binding) may take it. Check with the Polish layout added in Windows' language settings (no such keyboard needed) if someone with such a layout reports it; they can rebind the key meanwhile
- [ ] [#89](https://github.com/hempe/vscode-dot-studio/issues/89) Update to Latest Version on a package in the Solution Explorer (from C# Solution Explorer, 2026-12-08): updating is the NuGet manager's job, Update... on a package opens it at the package, as in Visual Studio
- [ ] [#90](https://github.com/hempe/vscode-dot-studio/issues/90) Projects outside the opened folder become workspace folders (or Open Solution as Multi-Root Workspace), so search, source control and the language server see them (from [VS Solution Explorer](https://github.com/Andrea-Bruno/vs-solution-explorer), MIT): only for solutions that span several repositories
- [ ] [#91](https://github.com/hempe/vscode-dot-studio/issues/91) Add Package... as a quick pick on a project's Packages node (search as you type, then a version; from C# Solution Explorer, 2026-11-29): Visual Studio has no such shortcut and Manage NuGet Packages covers it
- [ ] Solution Explorer rendering: hover no longer renders the tree, but a selection, diagnostics or tree message still renders every row (no `React.memo`, no virtualization): measure on a solution with thousands of rows before changing it (A3-8)
- [ ] Freeze of the whole PC while updating a package in Acme.Core (2026-10-30, memory pressure): the NuGet manager refresh storm, the repeated `dotnet nuget list source` and the restore per project are fixed, the cause is not proven (the C# language server reloaded the projects after every edit); if it happens again, watch which process grows (`htop`, or start VS Code with `systemd-run --user --scope -p MemoryMax=8G`) and look at `Shinobi .NET Studio.log`
- [ ] [#92](https://github.com/hempe/vscode-dot-studio/issues/92) NuGet manager: mark an installed package that matches no `packageSourceMapping` pattern on any source in the list (the NU1100 case; the details already warn), not only in the details
- [ ] [#93](https://github.com/hempe/vscode-dot-studio/issues/93) Solution Explorer hint over a node with problems: "1 error" and "3 infos" as separate links that narrow the Error List by severity too; the first problems listed in the hint if the space allows
- [ ] [#94](https://github.com/hempe/vscode-dot-studio/issues/94) Accessibility pass for High Contrast themes and forced colors: hover as an outline change instead of a background tint, real borders on buttons and tabs, status marks (vulnerable, deprecated, pinned) as icons rather than coloured text; check the toolbar menus, the NuGet manager and the badges
- [ ] [#95](https://github.com/hempe/vscode-dot-studio/issues/95) Optional vulnerability script (a setting): a script gets the installed packages as JSON on stdin and prints findings (`packageId`, `version`, `severity`, advisory id, title, url), merged with `dotnet list package --vulnerable`, for an internal feed or a corporate scanner; only if someone asks
- [ ] [#96](https://github.com/hempe/vscode-dot-studio/issues/96) Scroll bars: the thumb fades in and out like VS Code's instead of showing while the mouse is over the area
- [ ] [#97](https://github.com/hempe/vscode-dot-studio/issues/97) Docs: a "Tidying up VS Code" page on hiding what our views replace (Run and Debug, Problems), with the right-click steps and a shared profile (VS Code has no setting for it)
- [ ] Hot Reload with the debugger attached (was 1.4; probe 2026-12-15, `docs/superpowers/plans/2026-12-15-hot-reload-debug-probe.md` on branch `probe/hot-reload-debug`): not possible with either C# extension's debugger (the runtime refuses `dotnet watch`'s updates while one is attached, and after an applied update none can attach until a restart); only C# Dev Kit makes Microsoft's debugger apply changes. The real path is Edit and Continue in an open debugger: netcoredbg applies deltas only over MI, so it needs a hot-reload request in its DAP, the fork passing it through and Roslyn's deltas from us (XL, with the DotRush / own-debugger item). Until then the command says what it is: **Start with dotnet watch (Hot Reload)** (renamed 2026-12-17)
- [ ] [#98](https://github.com/hempe/vscode-dot-studio/issues/98) Start Without Debugging (Ctrl+F5) with Hot Reload, as in Visual Studio, where Ctrl+F5 has Hot Reload on: a setting that runs Ctrl+F5 under `dotnet watch` instead of a separate command; changes how Ctrl+F5 behaves (a rebuild on save, a restart after an edit it cannot apply), so only on request
- [ ] [#99](https://github.com/hempe/vscode-dot-studio/issues/99) Go to external sources, first look at what the C# extension has: its Roslyn server already navigates into metadata-as-source, decompiled code and SourceLink or embedded sources, switched by `dotnet.navigation.navigateToDecompiledSources` and `dotnet.navigation.navigateToSourceLinkAndEmbeddedSources` (both on by default in the Open VSX build 2.160.9; its command `csharp.showDecompilationTerms` shows the decompiler's terms). Nothing to build for the navigation itself; the gap is the UX: say what you landed in (a SourceLink file, embedded source, decompiled, metadata signatures only), and make it reachable from the Solution Explorer: Go to Definition from the package and assembly nodes under Dependencies (an assembly's types, a package's assemblies), so a library can be browsed without a call site
- [ ] `.http` files, what 1.5 left out ([http-files.md](http-files.md)): the Debug link above a request (Visual Studio starts the project in the debugger and sends it), the `AzureKeyVault` and `Encrypted` (Windows DPAPI) secret providers, completion of variable names
- [ ] Debugger extras that matter day to day (inline variable values in the editor while stopped came in 1.5): dependent breakpoints (a breakpoint that is only armed after another one was hit), a better attach picker (we have one: see Attach to Process). Smart step into and set next statement need the engine to support them: netcoredbg has no smart step into and I do not know of set next statement there, so both depend on the netcoredbg-or-own-debugger question (parked, see the language server and debugger below); check netcoredbg's current feature list before promising either

### Per-framework packages (hard and error prone, so last)

**Goal** (hard and error prone: the team hand-writes these project files for a reason, so this comes last and only if it proves necessary; the read-only display of each framework's packages is the safe part, editing around conditions the risky one): Projects that reference different packages per target framework (`net10.0` and `net8.0` in one `.csproj`, or conditions in `Directory.Build.props` and `Directory.Packages.props`), which the team writes by hand because Visual Studio's UI cannot express them, are shown and edited correctly instead of only for the first framework. To start with real examples of what the team writes.
- Design basis (from another NuGet manager's multi-targeting): each target framework is its own row with its own current version, picker and update target computed within its own major line (the `net9.0` row proposes 9.x although 10.x exists; crossing a line asks first and names it), a framework without the package gets a row offering to add it there alone, and one unconditional reference that should move for a single framework is an explicit split into one conditional group per framework with the others left where they were. Plain `dotnet add package` without `--framework` rewrites every conditional group to one version, which is why the edits have to be ours
- [ ] Evaluate multi-targeted projects per target framework (today only the first one is evaluated) and show each framework's packages in the tree, the NuGet manager and the update confirmation
- [ ] Edits respect conditions: update the `PackageVersion` or `PackageReference` that applies to the framework (or all of them, after a confirmation naming them) instead of the first match; a new conditional entry can be written for a chosen framework
- [ ] Packages declared in an imported props file without Central Package Management (`Directory.Build.props` with a `PackageReference`, e.g. one analyzer for every project): update and remove edit that file after a confirmation naming the projects it reaches (the `dotnet` CLI refuses: "Cannot edit items in imported files"); seen with `Acme.RuleSet` in the test projects of Acme.Core, where Update Selected now fails for each of them with that message, also offering "Set for This Project Only"; the machinery for `Directory.Packages.props` exists
- [ ] Consolidate and Updates ignore version differences that are on purpose between target frameworks or projects (e.g. `NeinLinq` 2.2.1 for `net471` and 7.4.0 for `net10.0`)
- [ ] Never offer an orphan removal of a version that another framework still uses (today any multi-targeted project suppresses the prompt)
- [ ] Docs, GIF and manual-testing entries for the conditional cases

### Our own C# language server and debugger (parked since 2026-11-02)

Parked (2026-11-02): maintaining our own client and server is more than we want to carry; this list stays as the record of what the Open VSX extension costs us, and as the case if an extension like our refactorings is not enough.
The extension needs a C# extension for the language server and the debugger (`coreclr`). The one from Open VSX (`muhammad-sammy.csharp`, the Roslyn language server with netcoredbg) has limits we run into; they are the reasons to bundle our own (the how is below). Found so far (2026-11), with what was checked:
- **Debugger is netcoredbg, not Microsoft's:** a project started with "Start without debugging" (`noDebug: true`) is attached to the debugger anyway and gets no breakpoints (see Known bugs); no Hot Reload with the debugger attached and no Edit and Continue (`dotnet watch` refuses assembly updates while a debugger is attached); it cannot attach to Mono or .NET Framework processes (only `coreclr`).
- **The language context of a multi-targeted file can only be switched by its command:** the context (project and target framework a file is analysed in: `#if` regions, diagnostics, IntelliSense) is kept per file in memory and starts on the first framework. The only way in is the undocumented command `csharp.changeProjectContext(document, { projectName, tfm })` (read from `dist/extension.js` of 2.160.9; matches the label `Project (tfm)`), there is no way to read the current context, to set it for a project or to have it persist. Select Framework drives it for the open files and for each file as its editor comes to the front.
- **Its own context switch and ours do not know of each other:** choosing a context in the C# extension's status item or with *Change Project Context* does not update our Select Framework dropdown (the extension only fires an event for itself, nothing we can subscribe to or read), and our dropdown can only push.
- **Menu entries we cannot remove:** the extension adds *Run Tests in Context* and *Debug Tests in Context* (`dotnet.test.runTestsInContext`, `dotnet.test.debugTestsInContext`) and *Change Project Context* to the editor's context menu, with fixed `when` clauses and no setting; they go through its own test runner, so *Debug Tests in Context* does nothing with our Test Explorer, while *Debug Test at Cursor* (VS Code's, through our controller) works. Only its test code lens has a setting (`dotnet.codeLens.enableTestsCodeLens`). Checked in its `package.json` (2.160.9).
- **A switched context does not always bring the preprocessor symbols along (reported, not investigated):** with the context on `net472`, `NET471_OR_GREATER` is not defined in the hover/greyed regions; going to `net471` and then `net472` defines it. It may be the language server's workspace state after a switch, or our call; to check with a language server we control.
- **The project load follows every project file edit:** each `dotnet add package` makes the server reload the project (and the projects that reference it), run `dotnet restore` and start a new build host process ("Completed (re)load of N project(s)" in its log, several seconds each, six in a row for one update); on a 50-project solution this is part of the load that froze a PC during a package update (cause not proven, see the freeze item under On request).
- **How, if it comes back:** bundle our own debugger ([netcoredbg](https://github.com/Samsung/netcoredbg), MIT, prebuilt releases for Linux, Windows and macOS) and run the Roslyn and Razor language servers ourselves, with completion, diagnostics, navigation, code actions and formatting wired to the editor. The debugger alone is a contained job but gains little while the language server still comes from the C# extension
- **Not ours to change:** release cadence and which Microsoft features the Open VSX build leaves out; a bug in the server is fixed there, not here.

## Not Planned
- Accessibility of the Solution Explorer and the other views (ARIA tree roles, keyboard multi-select, links that cannot be focused, colour-only markers): to be done when someone opens an issue (A3-9, A3-10)
- An expand that arrives while the tree is being rebuilt can show collapsed for a moment; it is remembered and the next rebuild opens it (A2-12)
- Central Package Management: the Updates tab does not offer updates of pinned transitive packages (`CentralPackageTransitivePinningEnabled`; they have a `PackageVersion` but no reference); update them in `Directory.Packages.props`
- gRPC references: the Connected Services node of a project without that folder becomes the folder once a WCF reference creates it, and shows collapsed that once
- A Test Explorer run builds each test project on its own, one after the other (Visual Studio builds the selection once); a failed build reports its first errors in the test message and the whole output is in the Test Results
- The NuGet manager takes the package sources and their credentials from the solution's folder (like Visual Studio's manager); a `NuGet.Config` in a project's own subfolder is used by restore and builds but not by the manager's Browse, Updates and package details
- ASP.NET (IIS Express) and old-style project files on .NET Framework 4.x: SDK-style `net4x` projects load, build, use the NuGet manager, run their tests and run and debug with Mono on Linux and macOS, see [Troubleshooting](troubleshooting.md#known-limitations)
- `packages.config` and old-style project files
- Code navigation features that the C# extension already provides (Go to Definition, Find References, symbol search)
- Task List (`// TODO` comments)
- Visual Studio's Git integration (also git status in the Solution Explorer): VS Code's Source Control view and Explorer cover it
- Publish targets other than a folder and a container registry (the container registry came in 1.5): Azure App Service, IIS Web Deploy and FTP are planned after 2.0 (above); profiles for them are listed but publish from Visual Studio
- `dotnet-svcutil` limits, not ours to fix: updating a reference Visual Studio created changes the generator version in every type of `Reference.cs` (svcutil 8.0.0 instead of Visual Studio's 2.0.2), and it cannot read .NET Framework assembly references (`<Reference Include="System.ServiceModel" />`; remove them when porting before updating a reference)
- Exclude From Project and Include In Project on old-style (non-SDK) projects, and Exclude for linked files: SDK-style projects only
- Drag & drop from VS Code's Explorer or the file manager into the Solution Explorer: a webview gets no file paths from such drops
- Central Package Management props files imported through a property (`$(SomeDir)/x.props`) or a wildcard, or located outside the opened folder, are not watched live (only imports written with a literal path, `$(MSBuildThisFileDirectory)` or `GetPathOfFileAbove` are, and outside files are re-checked when the NuGet manager gets focus): VS Code's file watching cannot see them; edit, then change a project file or reopen the NuGet manager
- Search in the Solution Explorer (Visual Studio's Ctrl+;): Ctrl+P and Sync with Active Document cover it; to be built if someone opens an issue for it
- Types and members under a `.cs` file in the Solution Explorer (Visual Studio expands a file into its classes and their members; idea from the extension csharp-dev-tools, 2026-11-04): VS Code's Outline view and breadcrumbs show the same for the open file, so it is to be built if someone opens an issue for it. It would ask the C# server for the document symbols of a file when the node is expanded and open the file at the symbol on a click
- The diagnostic rules of each analyzer under Dependencies > Analyzers: `.editorconfig` sets their severities
- Move Types into Matching Files and Safe Delete (Rider's): the C# server already offers *Move type to TypeName.cs* for each type, and the editor's Find All References covers the checking half of Safe Delete
- Encrypted NuGet credentials (`Password` is Windows DPAPI): on Linux the Azure Artifacts Credential Provider covers restore and build, and the NuGet manager explains rejected tokens; to be built if someone opens an issue
- Remote debugging on devices over SSH (`pipeTransport` launch configurations): not a Visual Studio feature for .NET (Visual Studio only attaches to running processes over SSH)
- Parallel Stacks and Parallel Tasks windows (Visual Studio's debugger): neither C# extension's debugger offers them and VS Code's debug UI has no place for them; the Call Stack section lists every thread with its frames, and `dotnet-dump analyze` has `parallelstacks` for the merged view from a dump
- IntelliTrace (historical debugging, step back): Visual Studio Enterprise only, built into its Windows debugger; neither C# extension's debugger records history, so there is nothing to show
- Snapshot Debugger: Microsoft deprecated it and dropped it from the latest Visual Studio 2022 versions (it points to dotnet-monitor and ProcDump instead), and it needs Azure and Visual Studio Enterprise
- Live Unit Testing: Visual Studio Enterprise only; `dotnet watch test` in a terminal reruns a project's tests on every save, and Run with Coverage shows covered lines
- The Settings designer (`Settings.settings` with its generated `Settings.Designer.cs`): .NET Framework-era application settings; modern .NET uses `appsettings.json` and Options, and the generator (`SettingsSingleFileGenerator`) exists only in Visual Studio. The XML and the generated file can be edited as text
- T4 templates' "Run Custom Tool" (`TextTemplatingFileGenerator`, legacy): Visual Studio's T4 host is Windows only; the open source reimplementation runs anywhere: `dotnet tool install -g dotnet-t4`, then `t4 -o Output.cs Template.tt`, or the `T4.BuildTools` package to transform at build time (with its own `T4Transform` items); templates that reach into Visual Studio through the host (`EnvDTE`) do not run there
