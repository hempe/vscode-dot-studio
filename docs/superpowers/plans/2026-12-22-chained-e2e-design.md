# Chained end-to-end run: design (1.9)

Decided 2026-12-22 as the starting point for 1.9's "chained Playwright checks, one run per system".

## Problem

130 Playwright checks, each starting from nothing (copy a fixture, start VS Code, wait for the C# server, restore, build) in its own CI job: 260 jobs, about an hour of wall time behind GitHub's ~20 parallel jobs, about 5 hours of check time per system, most of it setup. Each check also tests one feature in a fresh window, while the regressions the architecture review found crossed features in one session.

## The main chain: "a working day with .NET"

One VS Code per system, starting in an empty folder, working through chapters; each chapter continues from the state the one before left. Today's checks become steps.

| # | Chapter | From today's checks (examples) |
|---|---|---|
| 1 | From nothing | open-without-solution, template-wizards, any-project-types, add-new-item-solution: New Project makes the solution; Web API, console, library, Blazor, worker, gRPC, F#, sqlproj added |
| 2 | Solution Explorer | vs-basics, port-tree-basics, file-nesting, show-all-files, drag-drop*, project-rename, sync-namespaces, linked-files, exclude-include, tracking, tabs-follow-solution, tree-icons |
| 3 | Building | broken-build (break, Error List live, fix), error-list*, configuration-manager, configuration-grid, solution-platform, solution-filters, global-json, tree-configuration |
| 4 | Packages | nuget-manager, nuget-sources, nuget-block-updates, nuget-advisories, nuget-in-project-files, convert-cpm, cpm-*, transitive-packages, dotnet-tools |
| 5 | Project settings | project-properties*, options-tab, framework-context, multi-target-tests, test-build-props |
| 6 | Tests | test-explorer*, test-frameworks, debug-tests, code-coverage (run with coverage, the coverage view and gutter), run-settings, test-time-estimate |
| 7 | Run and debug | startup-profiles, f5-web-profile, status-bar-startup, attach, debug-console, inline-values, exception settings (1.7), dotnet-watch |
| 8 | The web stack | Endpoints Explorer → Generate Request → .http → send (http-client, explorer-location), grpc, service-references, scaffolding, entity-framework, resx-editor, aspire-orchestrator, publish, container-publish |
| 9 | Refactorings | refactor-*, rename-symbol-file, refactorings-load |
| 10 | Incidents and clean-up | unload/reload, remove a project, solution-file-replaced (git checkout), failed-evaluation, watchers-paths, long-name, attach-non-ascii |
| 11 | UI polish sweep | ui-polish: every view exists by now, one pass through the four themes |

## Side tours (need another VS Code start)

Each starts from a checkpoint of the main chain, in parallel jobs: Microsoft's C# extension (vsdbg) vs Open VSX; VSCodium; ReSharper; Restricted Mode / virtual workspace; the Chinese UI (chinese, refactorings-chinese); .NET Framework / Mono (net-framework*, net472-tests); a fresh profile (activation); machine-changing steps (dev-cert trust, Docker).

## What keeps it from becoming dominoes

1. **Checkpoints:** the workspace is a git repository; after each chapter a commit. A failed step is recorded, the workspace goes back to the last checkpoint (and the editors are reopened), the chain goes on.
2. **Per step:** a time budget, a screenshot and the log on failure, a result line in the summary ("6.4 coverage shows covered lines: FAIL").
3. **Start at a chapter:** checkpoints are kept as CI artifacts (and locally); a run can start at chapter N in minutes, for work on one feature and to reproduce a failure.
4. **Restart only when needed:** VS Code restarts after a hang or crash, otherwise one session.

## Migration without losing anything

1. Every assertion of today's checks gets an ID; a mapping file says which chain step covers it. A test fails if an ID is not covered by either an old check or a step.
2. Chapter by chapter (strangler): chapter 1 + 2 first, run next to the old checks; an old check is deleted only when all its IDs are covered.
3. The scenario is data (steps with action and expected result): both the chain and `TOUR.md` (the manual tour for people) are made from it, so the tour is always tested and the test always readable. Starting point: the walk-through of TOUR.md from the 1.5 tour (branch `probe/chained-tour`).

## Expected effect (to be measured)

Today: 260 jobs, ~1 h wall time, ~5 h check time per system. After: ~8-10 jobs per system; the main chain perhaps 60-90 min, side tours 10-20 min in parallel. Wall time similar or shorter, runner time about 80 % less, and the session as users have it.

## Risks

- A step can hide another step's bug (state from before): partly wanted (realistic), partly risky; checkpoints limit it.
- A failure at step 300 is harder to reproduce: start-at-chapter.
- Flakiness adds up over a long chain: per-step budgets and checkpoint resets are required, not optional.

## Screenshots as step attributes (added 2026-12-22)

`capture.sh` (xdotool, pixel positions) goes away; a step can carry a capture:

```
step 8.3 "Send the request in Shop.Api.http"
  action:  click Send Request over GET /api/products
  expect:  the response tab shows 200 and the product list
  capture: docs/images/http-files.png (crop: editor + response)
```

- Normal runs (CI, agents): the step runs and asserts; no image is written.
- Release run (`CAPTURE=1`): the same chain also writes the images to `docs/images/`; a GIF is a range of steps marked as one recording (Playwright frames or video).
- Side tours carry captures too (e.g. the Chinese UI image comes from the Chinese side tour).
- Visual check for free: each capture is compared with the committed image, and the steps whose view changed visibly are listed (a small visual regression check, and the list of images to look at).

So tests, the manual tour (`TOUR.md`) and the screenshots are made from one scenario: a main chain plus a few side tours, no separate screenshot run.
