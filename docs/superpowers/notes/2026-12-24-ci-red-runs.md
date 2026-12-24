# CI red runs since 2026-12-20: what each one was

For the 1.8 roadmap item "CI that means something" (a red run is a real failure). Every GitHub Actions run created from 2026-12-20 to 2026-12-24 00:00 UTC whose result was *failure* or *cancelled* (CI, Playwright checks with its per-system Playwright OS jobs; the release and C# extension check workflows had no red run in that time), read with `gh run list`, `gh run view --json jobs`, the jobs' annotations and the logs of every failed Playwright job (`gh api .../actions/jobs/<id>/logs`). The scripts and raw data are in `~/.cache/shinobi-agents/ci-red-runs/` (not in git).

## Classes

- **product**: a real failure of the extension (a bug a user could meet, or a regression); the issue if there was one, and the commit that fixed it
- **check**: the test or check was wrong (a wait, a path compared with the drive letter's case, a fixture, a budget, a menu path that changed on purpose); the commit that fixed the check
- **upstream**: a known bug of a tool under us (dotnet watch on Windows #114, dotnet watch's crash on a file added to wwwroot); the check now marks it XFAIL
- **infra**: the runner, not the code: no hosted macOS runner acquired, or a job that ran into the 16-minute job limit and kept no log
- **unknown**: not explained yet (four checks that failed once and passed on the re-run; #185 was here until its drag logs explained it)
- **superseded** / **by hand**: not a failure: a run cancelled by a newer push to the same branch (`cancel-in-progress`, while release branches still had CI on push, before 2026-12-22), or cancelled by hand

A run with several failing jobs counts once, in its most serious class (product > unknown > check > upstream > infra).

## Numbers

221 completed runs; 76 green, 145 red (88 failure, 57 cancelled).

| | Red runs | Share of red runs | Share of the 101 failing runs |
|---|---|---|---|
| superseded (a newer push) | 43 | 30% | - |
| cancelled by hand | 1 | 1% | - |
| **product** | 20 | 14% | **20%** |
| check | 58 | 40% | 57% |
| upstream (XFAIL now) | 8 | 6% | 8% |
| infra | 11 | 8% | 11% |
| unknown | 4 | 3% | 4% |

By workflow: CI 96 red runs (43 superseded, 35 check, 10 infra, 8 product), Playwright checks 49 (23 check, 12 product, 8 upstream, 4 unknown, 1 infra, 1 by hand).

**The runs of 1.7 and 1.8** (branches `1.7`, `release/1.7-gate`, `fix/1.7-*`, `test/1.7-*`, `feature/1.7-*`, `fix/1.8-*`, and the 1.8 fix branches `fix/134-net4x-anycpu`, `fix/140-external-changes`): 33 failing runs: **13 product (39%)**, 11 check (33%), 6 upstream (18%), 2 unknown (6%), 1 infra (3%). The 1.5 and 1.6 lines before them: 68 failing runs, 7 product (10%), 47 check (69%), 2 upstream, 10 infra, 2 unknown. Most of the 1.5/1.6 check failures are one cause repeated on every push: `findAspireCli`'s test on Windows (in 27 CI runs, 95db5c2d), the Playwright README test after the move (6), captureScenes on Windows (7).

So: one red run in five (two in five on 1.7/1.8) was a real failure of the product; the rest were wrong checks (all fixed but one), known upstream bugs (XFAIL now), the runner, or not yet explained.

## Still open, and what fixes them

| What | Class | Fix |
|---|---|---|
| check-aspire.mjs on Windows ran into the 16-minute job limit three times (51186640461, 51203784118, 51436801649) and the cancelled jobs kept no log; the third run already had the step's own 11-minute limit (9082e562), so that limit did not end the step | infra | **On this branch** (`playwright-os.yml`): the check writes into `pw-shots/check-output.txt`, which the step shows with `tail` (a process left behind holds that file, not the step's output; the file is in the artifact also after a cancel); on Windows a watchdog kills the process tree with `taskkill /T` one minute after the step's limit; the job limit is the budget + 10 instead of + 8, so the watchdog and the upload fit before it. Unverified on Windows: one dispatch of check-aspire.mjs on windows-latest shows it |
| A master push went red three times only because no hosted macOS runner was acquired (51134752423, 51140436070, 51415546721; PR runs had the same) | infra | f87f513b (macOS Jest in one job) reduced the macOS jobs; **on this branch** (`ci.yml`) macOS runs only for pull requests and by hand, not for the push to master that merges an already tested pull request. A PR run without a macOS runner stays red: re-run it (GitHub's own retries are already in "not acquired ... after multiple attempts") |
| check-drag-drop and check-drag-drop-namespaces on Windows: a drop sometimes never reaches the extension (6 runs, 1.6 and 1.7) | product + check | #185, **on branch `fix/185-windows-drag`**: the webview's drag log (run 51475308966) showed two causes. Product: the extension's selection of what a drop moved came seconds later on Windows and replaced rows clicked since, so the next drag moved only one file (now ignored when the user selected since the drop). Check: the target rested at the tree's bottom edge at 1024x720, Chromium's drag autoscroll moved the tree and the drop missed (`startRowDrag` now puts the target in the tree's middle). Both checks 5/5 green on Windows in run 51476808452 |
| check-ui-polish on Windows (1.7 run 51445313762): NuGet manager / Updates in Dark Modern, a `div` 715 px wide in a 678 px box | product | **On branch `ci/1.8-one-off-fails`**: not reproduced in 5 runs (51485340842, before the fix), but the cause is in the code: the row under the filter of Updates and Consolidate (package source, Include prerelease, Refresh, Select all) had no `flex-wrap`, unlike Installed and Browse, so with the lists not loaded yet (9 texts in that run, 128 later) or a long feed name it ran past a 678 px editor. Both rows wrap now (jest test in NuGetApp.test.tsx); check-ui-polish green on Windows with the fix (51489619409) |
| check-error-list-live (CS0168 not listed right after opening), check-global-json (the wizard did not open), check-multi-target-tests (Debug Test on net8.0 did not stop, like #68), check-resx-editor (Revert File left the culture file changed): each failed once in 51445313762 and passed in the re-run 51454993613 | product + check | Run 5 times each on Windows (51485340842, origin/1.8's code): **check-error-list-live and check-resx-editor 5/5, not reproduced** (resx: #158's fix a4244fb8 was already in). **check-multi-target-tests failed 2/5** (product): the debugger attached, but the test ran past its breakpoint; `startDebugging` resolves on the attach's answer and VS Code sends the breakpoints and configurationDone after it, while VSTest let the test host run as soon as it heard "attached". The attach now waits for configurationDone's answer (at most 15 s; `attachReady.ts`, jest test). **check-global-json failed 1/5** (check): Enter after a fixed pause in the Command Palette ran *Configure Startup Projects...* instead of *Create New Project...*; it uses `runCommand` now, which waits for the right row. Both 5/5 on Windows with the fixes (51489614469); check-debug-tests, check-run-settings and check-net472-tests (the same attach) green there (51489619409). All on branch `ci/1.8-one-off-fails` |
| check-net-framework-clr on Windows (51408576923): `writeFileSync` of `Legacy.App.csproj` failed with EBUSY (the language server or MSBuild held it) | check | the check is on 1.7, not on 1.8 (#134 is not merged into 1.8 yet): write the project file with a retry on EBUSY/EPERM for up to 30 s, like `waitForFileContent` does for reads; do it on 1.7 or when #134 comes to 1.8 |
| check-dotnet-watch on Windows (#114) and check-external-wwwroot (dotnet watch's crash on a new wwwroot file) | upstream | XFAIL since cac7e017, 2a5aa734 and 3d7f7018; the upstream drafts are in "Upstream fixes we can contribute". Nothing left for CI |

No red run since 2026-12-20 failed on a download or the network (npm, NuGet, VS Code, the C# extension): no retry is added, because there was no such failure to retry.

## Every red run

Superseded runs are listed too (class *superseded*), so the table has every red run; "Job(s)" names up to four jobs, more are counted.

| Date (UTC) | Run | Workflow | Branch | Run result | Job(s) | Class | Cause | Fixed by |
|---|---|---|---|---|---|---|---|---|
| 2026-12-20 18:49 | 50665457006 | Playwright checks | 1.5 | failure | check-shell-quoting.mjs (Windows) | product | NuGet Uninstall failed and the log gave no reason (#83) | f13f0a80 |
| 2026-12-20 18:49 | 50665457006 | Playwright checks | 1.5 | failure | check-activation.mjs (Linux) | check | VS Code 1.151 opens Running Extensions in a modal overlay that blocked the Command Palette | 17183801 |
| 2026-12-20 18:49 | 50665457006 | Playwright checks | 1.5 | failure | check-entity-framework.mjs (Windows) | check | command lines matched case-sensitively (Windows shows dotnet.EXE) | ad991ada |
| 2026-12-20 18:49 | 50665457006 | Playwright checks | 1.5 | failure | check-dotnet-tools.mjs (Windows) | check | manifest path compared with the drive letter's case | a21397bf |
| 2026-12-20 18:49 | 50665457006 | Playwright checks | 1.5 | failure | check-dependencies.mjs (Windows) | check | drag measured rows before they were scrolled into view | 1513ce89 |
| 2026-12-20 18:49 | 50665457006 | Playwright checks | 1.5 | failure | check-activation.mjs (Windows) | check | VS Code 1.151 modal overlay blocked the Command Palette | 17183801 |
| 2026-12-20 18:53 | 50665970092 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 19:16 | 50668377231 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 19:17 | 50668533144 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 19:20 | 50668826739 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 19:21 | 50669001196 | Playwright checks | fix/aspire-cli-tool | failure | check-aspire-orchestrator.mjs (Windows) | product | Aspire CLI as a global tool: the aspire.cmd shim was not found, its folder never went onto PATH | 1e147b42 |
| 2026-12-20 19:37 | 50670658313 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 19:37 | 50670671674 | Playwright checks | fix/aspire-cli-tool | failure | check-aspire-orchestrator.mjs (Windows) | product | same (aspire.cmd shim) | 1e147b42 |
| 2026-12-20 19:38 | 50670760541 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 19:58 | 50672716522 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:01 | 50673101958 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 20:23 | 50675417750 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:23 | 50675468298 | CI | 1.5 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 20:23 | 50675468298 | CI | 1.5 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:32 | 50676418589 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:34 | 50676624584 | CI | 1.5 | cancelled | Package, Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:45 | 50677692668 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:50 | 50678212776 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 20:56 | 50678902558 | CI | 1.5 | cancelled | Package, Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 21:05 | 50679810755 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 21:09 | 50680234913 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 21:10 | 50680435961 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 21:17 | 50681108245 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-20 21:19 | 50681340407 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 21:35 | 50683022008 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 21:37 | 50683317586 | Playwright checks | test/audit-ui | failure | check-ui-polish.mjs (Windows) | product | UI audit: NuGet Updates and Project Properties overflow in a 1024x720 window | fa4ca9dd |
| 2026-12-20 21:37 | 50683317586 | Playwright checks | test/audit-ui | failure | check-ui-polish.mjs (Linux) | product | UI audit: NuGet manager buttons 25/26 px high | fa4ca9dd |
| 2026-12-20 21:46 | 50684251520 | Playwright checks | test/audit-misc | failure | check-resx-editor.mjs (Linux) | product | culture column edits did not mark the tab dirty (#106) | 31a7645a |
| 2026-12-20 21:46 | 50684251520 | Playwright checks | test/audit-misc | failure | check-resx-editor.mjs (Windows) | check | browser stand-in is Linux-only (the part is skipped on Windows now) | a09998fa |
| 2026-12-20 21:46 | 50684251520 | Playwright checks | test/audit-misc | failure | check-aspire-orchestrator.mjs (Windows) | check | menu labels read from the main menu, not the opened submenu | 7ba05ce3 |
| 2026-12-20 21:49 | 50684510207 | Playwright checks | fix/scaffold-identity-ui | failure | check-scaffolding.mjs (Windows) | check | Add New Item's tab heading has a backslash on Windows | 07e6871c |
| 2026-12-20 21:57 | 50685361451 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-20 22:50 | 50690903336 | CI | fix/framework-picker-empty-states | failure | (no job started) | check | GitHub: "a workflow file issue" in the pull request's merge, no job started | PR #102 closed without merging |
| 2026-12-21 15:03 | 50829113259 | CI | 1.5 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 15:03 | 50829113259 | CI | 1.5 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 15:07 | 50830041918 | Playwright checks | fix/scaffold-identity-ui | failure | check-scaffolding.mjs (Windows) | check | read the generated file while Windows was still writing it | c5222c9c |
| 2026-12-21 15:12 | 50831064791 | Playwright checks | test/audit-misc | failure | check-resx-editor.mjs (Windows) | check | Add Language's file read before its text was there | 42b7b1f1 |
| 2026-12-21 15:12 | 50831064791 | Playwright checks | test/audit-misc | failure | check-aspire-orchestrator.mjs (Windows) | check | entry looked for before the project was read | 42b7b1f1 |
| 2026-12-21 15:16 | 50831890558 | CI | 1.5 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 15:16 | 50831890558 | CI | 1.5 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 15:21 | 50832791420 | Playwright checks | test/audit-misc | failure | check-aspire-orchestrator.mjs (Windows) | check | submenu did not open by hovering (budget used up) | 14bf9be2 |
| 2026-12-21 15:27 | 50834052659 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 15:31 | 50834950351 | Playwright checks | test/audit-misc | failure | check-aspire-orchestrator.mjs (Windows) | check | submenu did not open by hovering | 14bf9be2 |
| 2026-12-21 15:34 | 50835396779 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 15:34 | 50835396779 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-21 15:39 | 50836361151 | Playwright checks | test/audit-misc | failure | check-aspire-orchestrator.mjs (Windows) | check | submenu did not open by hovering | 14bf9be2 |
| 2026-12-21 15:59 | 50840354235 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 16:01 | 50840894952 | Playwright checks | fix/check-for-dev-cert | failure | check-aspire.mjs (Linux), check-startup-profiles.mjs (Linux) | check | browser stand-in shadowed the check's own xdg-open recording | 8786fbd0 |
| 2026-12-21 16:05 | 50841705793 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 16:08 | 50842354740 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 16:16 | 50843903945 | Playwright checks | 1.5 | failure | check-aspire.mjs (Linux), check-startup-profiles.mjs (Linux) | check | browser stand-in shadowed the check's own xdg-open recording | 8786fbd0 |
| 2026-12-21 16:43 | 50849213108 | CI | 1.5 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 16:43 | 50849213108 | CI | 1.5 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-nuget-manager.mjs (Linux) | product | narrow NuGet list: id and description squeezed into 13 px | 3e263a25 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-dependencies-fresh.mjs (Linux), check-dependencies-fresh.mjs (Windows) | check | Add Service Reference... moved into the Add submenu | b3d8b97c |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-fsharp-order.mjs (Linux) | check | the stand-in blocked gio trash (Delete failed) | 8786fbd0 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-linked-files.mjs (Linux), check-review-fixes-tree.mjs (Linux), check-vs-basics.mjs (Linux) | check | the stand-in blocked gio trash | 8786fbd0 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-nuget-block-updates.mjs (Windows), check-ui-polish.mjs (Linux) | check | budget too small after the audit's additions | 26b1c3a5 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-resharper.mjs (Windows) | check | F5 before launch.json (#105); budget | fa4fdd71 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-ui-polish.mjs (Windows) | check | budget too small | 26b1c3a5 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-resharper.mjs (Linux) | check | F5 pressed before launch.json existed (#105) | fa4fdd71 |
| 2026-12-21 16:43 | 50849233668 | Playwright checks | 1.5 | failure | check-show-all-files.mjs (Linux) | check | Open Solution... typed after fixed pauses | 71047dce |
| 2026-12-21 16:53 | 50851335963 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 16:57 | 50852018409 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 16:57 | 50852018409 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-21 20:24 | 50891185974 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 20:24 | 50891185974 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-21 20:41 | 50894435353 | Playwright checks | fix/full-run-1.5 | failure | check-resharper.mjs (Windows) | check | ReSharper's setup tab took the front back | 03ddcd93 |
| 2026-12-21 20:58 | 50897547094 | Playwright checks | fix/full-run-1.5 | failure | check-resharper.mjs (Linux) | check | F5 before launch.json (#105) | fa4fdd71 |
| 2026-12-21 21:07 | 50899287416 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 21:30 | 50903775925 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 21:32 | 50904099112 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 21:36 | 50904906732 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 21:37 | 50905099836 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 21:38 | 50905219879 | CI | 1.7 | failure | Test (Linux), Test (macOS) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-21 21:38 | 50905219879 | CI | 1.7 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 22:06 | 50910551632 | Playwright checks | feature/1.7-configure-service-reference | failure | check-service-reference-config.mjs (Windows) | check | toasts covered the form's buttons in 1024x720 | a7d0ccd4 |
| 2026-12-21 22:20 | 50913081040 | CI | 1.7 | cancelled | Test (Linux) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-21 22:20 | 50913081040 | CI | 1.7 | cancelled | Package, Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 22:30 | 50914995003 | CI | 1.7 | failure | Test (Linux), Test (macOS) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-21 22:30 | 50914995003 | CI | 1.7 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 22:35 | 50915907937 | Playwright checks | feature/1.7-exception-settings | failure | check-ui-polish.mjs (Windows) | product | Exception Settings overflowed a narrow tab (838 px in 668) | 6b035de6 |
| 2026-12-21 22:35 | 50915907937 | Playwright checks | feature/1.7-exception-settings | failure | check-exception-settings.mjs (Windows) | check | right-click on a row's middle, outside a narrow tab | 6b035de6 |
| 2026-12-21 22:35 | 50915907937 | Playwright checks | feature/1.7-exception-settings | failure | check-exception-settings.mjs (Linux) | check | settings changed while stops took the focus | c97e7e2d |
| 2026-12-21 22:56 | 50919639188 | Playwright checks | feature/1.7-docker-profiles | failure | check-docker-profile.mjs (Linux) | product | unfinished Docker profiles feature on its own branch (parked until after 2.0, never shipped) | ac53d9cd (parked) |
| 2026-12-21 22:56 | 50919675901 | CI | 1.7 | cancelled | Test (Linux) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-21 22:56 | 50919675901 | CI | 1.7 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 22:56 | 50919675901 | CI | 1.7 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 23:04 | 50921078247 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 23:12 | 50922527448 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 23:13 | 50922648052 | CI | 1.7 | failure | Test (Linux) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-21 23:13 | 50922648052 | CI | 1.7 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 23:13 | 50922648052 | CI | 1.7 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-21 23:17 | 50923368461 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-21 23:20 | 50923949819 | Playwright checks | feature/1.7-exception-settings | failure | check-exception-settings.mjs (Linux) | check | settings changed while stops took the focus | c97e7e2d |
| 2026-12-21 23:23 | 50924450295 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 23:29 | 50925600110 | Playwright checks | feature/contoso-tour | failure | check-nuget-feeds.mjs (Windows) | check | build filter path with a lower-case drive letter, read half-written | 2e3a3b76 |
| 2026-12-21 23:29 | 50925600110 | Playwright checks | feature/contoso-tour | failure | check-dotnet-watch.mjs (Windows) | upstream | #114: dotnet watch holds the source generator's dll, the rude edit's restart fails | cac7e017 (XFAIL) |
| 2026-12-21 23:58 | 50930419684 | CI | 1.5 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-21 23:58 | 50930419684 | CI | 1.5 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 00:11 | 50932481970 | Playwright checks | feature/1.7-ef-power-tools | failure | check-entity-framework.mjs (Windows) | check | submenu did not open (pickMenu) | 952f3b26 |
| 2026-12-22 00:11 | 50932481970 | Playwright checks | feature/1.7-ef-power-tools | failure | check-ef-reverse-engineer.mjs (Linux) | check | VS Code's keyring question on a Linux runner without a keyring | 952f3b26 |
| 2026-12-22 00:12 | 50932611050 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-22 00:12 | 50932611050 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 16:21 | 51108282475 | CI | 1.5 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-22 16:32 | 51110699409 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 16:34 | 51111242227 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 16:36 | 51111596736 | CI | 1.6 | cancelled | Package, Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 16:45 | 51113693939 | CI | 1.6 | cancelled | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-22 16:45 | 51113693939 | CI | 1.6 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 16:57 | 51116362376 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 16:58 | 51116594005 | CI | 1.5 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:00 | 51117018175 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:01 | 51117164948 | CI | 1.7 | failure | Test (Linux) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-22 17:01 | 51117164948 | CI | 1.7 | failure | Test (Windows) | check | findAspireCli test: another platform's PATH resolved with the host's delimiter and join (Windows runner) | 95db5c2d |
| 2026-12-22 17:01 | 51117164948 | CI | 1.7 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 17:03 | 51117645419 | CI | 1.6 | cancelled | Test (Linux) | check | Playwright README test still read scripts/spikes/playwright after the move (ENOENT) | da64aedf |
| 2026-12-22 17:03 | 51117645419 | CI | 1.6 | cancelled | Package, Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:13 | 51119972218 | CI | 1.6 | cancelled | Test (Linux) | check | Playwright README test still read scripts/spikes/playwright after the move (ENOENT) | da64aedf |
| 2026-12-22 17:13 | 51119972218 | CI | 1.6 | cancelled | Package, Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:21 | 51121751126 | CI | 1.7 | failure | Test (Linux), Test (Windows) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-22 17:21 | 51121751126 | CI | 1.7 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 17:23 | 51122135584 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:23 | 51122144766 | Playwright checks | test/1.6-infra | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-22 17:23 | 51122156865 | Playwright checks | test/1.6-infra | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-22 17:23 | 51122172959 | Playwright checks | test/1.6-infra | failure | check-resharper.mjs (Linux) | check | #105: F5 before launch.json | fa4fdd71 |
| 2026-12-22 17:24 | 51122271024 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:34 | 51124494116 | CI | 1.5 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:34 | 51124621912 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 17:35 | 51124722450 | CI | 1.5 | failure | Test (macOS) | check | fixed 150 ms pause before reading the debounced refresh (slow runner) | 36e9ebda |
| 2026-12-22 17:35 | 51124844099 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:37 | 51125264470 | CI | 1.6 | failure | Test (Linux), Test (Windows), Test (macOS) | check | Playwright README test still read scripts/spikes/playwright after the move (ENOENT) | da64aedf |
| 2026-12-22 17:43 | 51126433170 | CI | 1.7 | failure | Test (Linux), Test (Windows), Test (macOS) | product | Options: shinobi.errorList.statusBar landed on the Other page | b390eddd |
| 2026-12-22 17:53 | 51128775646 | CI | 1.6 | cancelled | Test (Linux) | check | Playwright README test still read scripts/spikes/playwright after the move (ENOENT) | da64aedf |
| 2026-12-22 17:53 | 51128775646 | CI | 1.6 | cancelled | Test (Windows) | check | captureScenes test ran where capture.sh does not (Windows; macOS bash 3.2) | 73d9ef75, f85a1163 |
| 2026-12-22 17:53 | 51128775646 | CI | 1.6 | cancelled | Package, Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 17:55 | 51129189356 | Playwright checks | fix/review-1.7 | failure | check-ef-reverse-engineer.mjs (Linux), check-service-reference-config.mjs (Linux) | check | no context menu after the right-click | 37d601cc |
| 2026-12-22 18:04 | 51131019723 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 18:05 | 51131191237 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 18:07 | 51131675294 | CI | 1.6 | cancelled | Package, Test (Linux), Test (Windows), Test (macOS) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 18:08 | 51131892271 | CI | 1.6 | failure | Test (Windows) | check | captureScenes test ran where capture.sh does not (Windows; macOS bash 3.2) | 73d9ef75, f85a1163 |
| 2026-12-22 18:08 | 51131892271 | CI | 1.6 | failure | Test (Linux) | check | Playwright README test still read scripts/spikes/playwright after the move (ENOENT) | da64aedf |
| 2026-12-22 18:12 | 51132825675 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 18:17 | 51133971244 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 18:20 | 51134491963 | CI | 1.7 | cancelled | Package, Test (Linux), Test (Windows) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 18:20 | 51134565092 | CI | 1.9 | cancelled | Package, Test (Linux), Test (Windows) | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 18:21 | 51134752423 | CI | master | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 18:22 | 51135015281 | CI | 1.5 | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 18:25 | 51135682571 | CI | 1.6 | failure | Test (Linux) | check | Playwright README test still read scripts/spikes/playwright after the move (ENOENT) | da64aedf |
| 2026-12-22 18:25 | 51135682571 | CI | 1.6 | failure | Test (Windows) | check | captureScenes test ran where capture.sh does not (Windows; macOS bash 3.2) | 73d9ef75, f85a1163 |
| 2026-12-22 18:26 | 51135880576 | CI | 1.7 | failure | Test (Windows) | check | captureScenes test ran where capture.sh does not (Windows; macOS bash 3.2) | 73d9ef75, f85a1163 |
| 2026-12-22 18:27 | 51136073035 | CI | 1.9 | failure | Test (Windows) | check | captureScenes test ran on Windows | 73d9ef75 |
| 2026-12-22 18:38 | 51138561664 | CI | 1.6 | failure | Test (Windows) | check | captureScenes test ran where capture.sh does not (Windows; macOS bash 3.2) | 73d9ef75, f85a1163 |
| 2026-12-22 18:47 | 51140436070 | CI | master | failure | Test (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-nuget-block-updates.mjs (Windows) | product | NuGet Updates regression | 784df1f4 |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-nuget-block-updates.mjs (Linux) | product | NuGet Updates: a package's own version not first (regression of b05ea39e) | 784df1f4 |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-drag-drop.mjs (Windows) | product | #185: the late selection after a drop replaced the user's (one file moved of three) | fix/185-windows-drag |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-drag-opens-target.mjs (Windows) | check | drag started after the target scrolled | 77e89778 |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-error-list.mjs (Windows) | check | panel badge read at 1024 px where the tab is in the ... (innerText without a timeout) | f39def93 |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-22 22:28 | 51186640461 | Playwright checks | 1.6 | failure | check-aspire.mjs (Windows) | infra | hang into the 16-min job limit, no log kept | this branch (9082e562's step limit was not enough, see 51436801649) |
| 2026-12-22 22:28 | 51186641333 | CI | 1.6 | cancelled | Jest 2/3 (Windows) | check | user-secrets test wrote to ~/.microsoft, Windows reads %APPDATA% | aed654bb |
| 2026-12-22 22:28 | 51186641333 | CI | 1.6 | cancelled | 5 jobs | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 22:35 | 51187935044 | CI | 1.6 | cancelled | 13 jobs | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 23:16 | 51195557576 | CI | 1.6 | cancelled | Build (macOS), Jest 2/3 (macOS), Jest 3/3 (macOS), Package | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-22 23:31 | 51198428820 | CI | 1.6 | failure | Jest 2/3 (macOS) | check | captureScenes test ran where capture.sh does not (Windows; macOS bash 3.2) | 73d9ef75, f85a1163 |
| 2026-12-22 23:31 | 51198428820 | CI | 1.6 | failure | Build (macOS), Jest 1/3 (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-22 23:53 | 51202304848 | CI | 1.6 | failure | Jest 2/3 (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-23 00:02 | 51203784118 | Playwright checks | 1.6 | failure | check-drag-drop.mjs (Windows) | product | #185 (late selection after a drop) | fix/185-windows-drag |
| 2026-12-23 00:02 | 51203784118 | Playwright checks | 1.6 | failure | check-error-list.mjs (Windows) | check | panel badge read (innerText without a timeout) | f39def93 |
| 2026-12-23 00:02 | 51203784118 | Playwright checks | 1.6 | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-23 00:02 | 51203784118 | Playwright checks | 1.6 | failure | check-aspire.mjs (Windows) | infra | hang into the 16-min job limit, no log kept | this branch |
| 2026-12-23 00:11 | 51205409560 | Playwright checks | 1.6 | cancelled | list | by-hand | cancelled by hand | - |
| 2026-12-23 00:11 | 51205474463 | CI | 1.6 | failure | Build (macOS), Jest 1/3 (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-23 00:11 | 51205485618 | Playwright checks | 1.6 | failure | check-drag-drop.mjs (Windows) | product | #185 (late selection after a drop) | fix/185-windows-drag |
| 2026-12-23 00:47 | 51211833215 | CI | 1.6 | cancelled | Build (macOS), Jest 2/3 (macOS), Package | superseded | a newer push to the same branch (concurrency cancel-in-progress) | - |
| 2026-12-23 00:47 | 51211865151 | Playwright checks | fix/aspire-check-1.6 | failure | check-error-list.mjs (Windows) | check | panel badge read (innerText without a timeout) | f39def93 |
| 2026-12-23 01:00 | 51213970628 | CI | 1.6 | failure | Jest 2/3 (macOS), Jest 3/3 (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-23 17:39 | 51396821451 | CI | changelog-1.6.0-date | failure | Build (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-23 18:24 | 51406055635 | Playwright checks | fix/140-external-changes | failure | check-external-changes.mjs (Windows) | check | second build read the terminal while the first still ran | cf3e97ed, 14550520 |
| 2026-12-23 18:24 | 51406055635 | Playwright checks | fix/140-external-changes | failure | check-external-wwwroot.mjs (Windows) | upstream | dotnet watch crashes on a file added to wwwroot | 3d7f7018 (XFAIL) |
| 2026-12-23 18:36 | 51408576923 | Playwright checks | fix/134-net4x-anycpu | failure | check-net-framework-clr.mjs (Windows) | check | writeFileSync of Legacy.App.csproj: EBUSY (held by another process) | open (check on 1.7) |
| 2026-12-23 18:46 | 51410564334 | Playwright checks | 1.7 | failure | check-entity-framework.mjs (Windows) | check | efbundle.exe path compared with the drive letter's case | cf3e97ed |
| 2026-12-23 18:59 | 51413118738 | Playwright checks | fix/134-net4x-anycpu | failure | check-net-framework-clr.mjs (Windows) | product | #134 in progress: x86/Prefer32Bit got the debugger's own error | 1fc76fde |
| 2026-12-23 19:11 | 51415546721 | CI | master | failure | Build (macOS), Jest 1/1 (macOS) | infra | no hosted macOS runner acquired (capacity) | f87f513b (one macOS Jest job); this branch (no macOS on push) |
| 2026-12-23 20:13 | 51428063327 | Playwright checks | fix/1.7-windows-checks | failure | check-external-changes.mjs (Windows) | check | second build while the first still ran | 14550520 |
| 2026-12-23 20:13 | 51428063327 | Playwright checks | fix/1.7-windows-checks | failure | check-external-wwwroot.mjs (Windows) | check | Show All Files moved into the toolbar's ... menu (#141) | b543bfc4 |
| 2026-12-23 20:20 | 51429330157 | Playwright checks | fix/134-net4x-anycpu | failure | check-net-framework-clr.mjs (Windows) | product | #134 in progress: native packages not restarted as x64 | d74e4067 |
| 2026-12-23 20:30 | 51431289004 | Playwright checks | fix/1.7-windows-checks | failure | check-external-wwwroot.mjs (Windows) | check | 'More' button name matched two buttons | 48170601 |
| 2026-12-23 20:31 | 51431532078 | Playwright checks | fix/1.8-windows-ci | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 (runs to catch its message) | cac7e017 (XFAIL) |
| 2026-12-23 20:31 | 51431538452 | Playwright checks | fix/1.8-windows-ci | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-23 20:31 | 51431544682 | Playwright checks | fix/1.8-windows-ci | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-23 20:45 | 51434168885 | Playwright checks | fix/1.8-windows-ci | failure | check-dotnet-watch.mjs (Windows) | upstream | #114 | cac7e017 (XFAIL) |
| 2026-12-23 20:46 | 51434298936 | Playwright checks | test/1.7-toolbar-overflow-checks | failure | check-external-wwwroot.mjs (Windows) | upstream | dotnet watch crashes on a file added to wwwroot | 3d7f7018 (XFAIL) |
| 2026-12-23 20:59 | 51436801649 | Playwright checks | fix/1.8-windows-ci | cancelled | check-aspire.mjs (Windows) | infra | hang into the 16-min job limit although the step had its own 11-min limit; no log kept | this branch |
| 2026-12-23 21:24 | 51441515232 | Playwright checks | fix/1.8-windows-ci | failure | check-dotnet-watch.mjs (Windows) | upstream | #114: Ctrl+R's rebuild meets the same lock | 2a5aa734 |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-configuration-grid.mjs (Windows) | product | closing New/Edit Project Platform broke the tab ("destroy is not a function") | fdcc019d |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-drag-drop-namespaces.mjs (Windows), check-drag-drop.mjs (Windows) | product | #185: drag-drop: late selection after a drop (product); namespaces: drop at the tree's edge, autoscroll (check) | fix/185-windows-drag |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-global-json.mjs (Windows) | check | pinned: Enter in the palette ran Configure Startup Projects... (found in 51485340842) | ci/1.8-one-off-fails (runCommand) |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-error-list-live.mjs (Windows) | unknown | CS0168 not listed yet right after opening; passed on the re-run 51454993613 | not reproduced (5/5 in 51485340842) |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-multi-target-tests.mjs (Windows) | product | Debug Test: VSTest ran the test before the breakpoints were sent (found in 51485340842) | ci/1.8-one-off-fails (attachReady.ts) |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-resx-editor.mjs (Windows) | unknown | Revert File left the culture file changed; passed on the re-run (#158 suspected) | not reproduced (5/5 in 51485340842; a4244fb8 fixes #158) |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-ui-polish.mjs (Windows) | product | NuGet Updates: the row under the filter did not wrap (715 px in a 678 px box) | ci/1.8-one-off-fails (flex-wrap) |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-nuget-feeds.mjs (Windows) | check | picked folder compared with the drive letter's case | 75636911 |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-openapi.mjs (Windows) | check | picked file compared with the drive letter's case | 75636911 |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-publish.mjs (Windows) | check | command line scrolled out of the terminal's view | 952e9601 |
| 2026-12-23 21:44 | 51445313762 | Playwright checks | 1.7 | failure | check-solution-platform.mjs (Windows) | check | fixture: App had no x64 rule in the .slnx | 75636911 |
| 2026-12-23 22:37 | 51454993613 | Playwright checks | release/1.7-gate | failure | check-drag-drop-namespaces.mjs (Windows), check-drag-drop.mjs (Windows) | product | #185: drag-drop: late selection after a drop (product); namespaces: drop at the tree's edge, autoscroll (check) | fix/185-windows-drag |
| 2026-12-23 22:37 | 51454993613 | Playwright checks | release/1.7-gate | failure | check-publish.mjs (Windows) | check | command line scrolled out of view | 952e9601 |
| 2026-12-23 22:37 | 51454993613 | Playwright checks | release/1.7-gate | failure | check-nuget-feeds.mjs (Windows) | check | semver part: a solution only in a subfolder no longer opens by itself (#142) | 03824488 |
| 2026-12-23 22:50 | 51457246842 | Playwright checks | release/1.7-gate | failure | check-drag-drop-namespaces.mjs (Windows), check-drag-drop.mjs (Windows) | product | #185: drag-drop: late selection after a drop (product); namespaces: drop at the tree's edge, autoscroll (check) | fix/185-windows-drag |
| 2026-12-23 22:55 | 51458040148 | Playwright checks | release/1.7-gate | failure | check-nuget-feeds.mjs (Windows) | check | Open Solution... shows a quick pick of the subfolders' solutions | 64db3de6 |
| 2026-12-24 01:45 | 51485340842 | Playwright checks | ci/1.8-one-off-fails | failure | check-multi-target-tests.mjs (Windows) #4, #5 | product | Debug Test: the test ran before the breakpoints were sent (5 runs of each one-off failure) | ci/1.8-one-off-fails (attachReady.ts) |
| 2026-12-24 01:45 | 51485340842 | Playwright checks | ci/1.8-one-off-fails | failure | check-global-json.mjs (Windows) #3 | check | Enter in the palette ran Configure Startup Projects... | ci/1.8-one-off-fails (runCommand) |
