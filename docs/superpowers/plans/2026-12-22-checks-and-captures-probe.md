# Checks and captures as one thing: probe and plan (1.9, 2026-12-22)

Probe on `probe/1.9-checks-and-captures` (from `origin/1.9`, a75beb9a). Not for merging. The user's direction: **screen grabs become
tests, and tests become screen grabs.** The Playwright chain (`src/test/e2e/chain/`) takes over `scripts/screenshots/capture.sh`. This
doc gives the numbers that set the order and the size, and then the plan.

How it was made: by reading the repository and its git history. No VS Code ran; after the user's change of question, nothing needed a
run. Agents of 1.9 can rerun the measurement scripts: `~/.cache/shinobi-agents/probe-captures/scripts/rel.sh <repo>` (images and
capture.sh per release) and `diff.sh <rev1> <rev2> <out>` (pixel difference of the PNGs, `magick compare -metric AE -fuzz 3%`, run from
the repository).

## 1. What today's split costs

### capture.sh

| What | Number | Source |
|---|---|---|
| Size | 2,196 lines (helpers and setup ~330, 64 scenes), plus `pacing.sh` 55 and `scenes.sh` 94 | `wc -l` |
| Scenes | 54 in the default list (docs/images) + 10 `site-*` (site/assets/images; not in the default list, so the plan's table misses them) | line 34, lines 1881-2193 |
| Hard-coded pixel positions | ~220 lines (`click x y`, `mousemove`, `row_y`, `project_y`, menu offsets such as "Manage NuGet Packages 254, Publish 503") | grep |
| GIF recordings | 44 `record_start`; 4 scenes join parts with `record_pause` (central-packages, grpc, entity-framework, code-coverage) | grep |
| Commits to capture.sh | 47 since 2026-10-15 (9.5 weeks). About half added a scene for a new feature. The other half (~23) fixed it: positions after a UI change (toolbar, `TREE_TOP` 131/135, menu offsets, row clicks for the nine-project sample), scene isolation, budgets, pacing | `git log -- scripts/screenshots/capture.sh` |
| The last release (1.5) | 12 capture.sh commits (+252/-92 lines) and 14 image commits in two days (12-21/22): "tree 22 px lower", "new menu positions", "clicks the rows of the nine-project sample". The full run restarted once: 41 scenes after a restart that kept the first 13 | 0518c3d6, ab042e52, 005d956d, 4eb75afb |
| The release before (1.3) | "The run before stopped after 33 scenes and many images were wrong" (c97ad94d, +185/-114 lines) | commit message |
| Run time | 90+ min for a full run (memory, 2026-12-17). RELEASING.md step 3 still says "about half an hour", which is out of date | memory, RELEASING.md |

**Wrong images without an error** (from commit messages). This is the cost that matters most: capture.sh cannot tell a wrong state from
a right one.

- NuGet and Publish shot an empty editor area: the menu offset hit a separator, or Rebuild (c97ad94d).
- The show-all-files GIF showed no hidden files: the click at 386 was Preview Selected Items (c97ad94d).
- A tooltip was in error-list.png, and the "2 warnings" tooltip was over the tree (c97ad94d).
- A stray debug session showed in later scenes (1a4c0a83).
- Project Properties showed the wrong page (e687c2cb, "the click now hits it").
- Change Signature applied the server's Extract base class, and a "Do you want to save" question sat in every later scene (c97ad94d).
- A native Save dialog opened on the user's desktop (42e8cda2).

A checked state would have caught every one of them: an editor that is not empty, the hidden files listed, no hover, no debug toolbar,
the page title, no dialog.

### How often the images change

Every release run retakes every image. Changed files per release, counted with `git diff` between tags on `docs/images`:

| Releases | Images changed | New | Image commits | capture.sh commits |
|---|---|---|---|---|
| 0.1.0 → 0.2.0 | 23 of 23 | 0 | 9 | 4 |
| 0.2.0 → 0.2.1 | 23 of 23 | 0 | 1 | 1 |
| 0.2.1 → 0.3.0 | 0 | 0 | 0 | 0 |
| 0.3.0 → 1.0.0 | 1 | 1 | 1 | 1 |
| 1.0.0 → 1.1.0 | 2 | 2 | 1 | 3 |
| 1.1.0 → 1.2.0 | 26 of 26 | 0 | 1 | 0 |
| 1.2.0 → 1.3.0 | 48 of 48 (+10 site) | 22 | 8 | 11 |
| 1.3.0 → 1.4.0 | 0 | 0 | 0 | 0 |
| 1.4.0 → 1.5.0 | 56 of 56 | 8 | 14 | 12 |

**How much the pixels differ** (PNGs, `compare -metric AE -fuzz 3%`, share of pixels):

- From 1.1.0 to 1.2.0 the images were retaken with no change to capture.sh and few UI changes. Most PNGs differ by 0.02-0.31% (error-list 0.02%, project-properties 0.03%, new-project 0.02%, dependencies 0.16%, solution-explorer 0.31%). Where the content really changed it is 1-2% (context-menu 2.01%: menu entries; nuget 1.05% and tests 1.10%: download counts and durations, so these move in every run).
- From 1.4.0 to 1.5.0 (the sample grew, the tree moved 22 px): 0.26-1.96%, and one image changed size (any-project-types).

So a threshold around **0.5% at fuzz 3%** separates a retake from a change. The NuGet and test views need their volatile regions left out
of the comparison (see 3.2), or they are on the list in every run.

### Images nobody uses, and the plan's gaps

The scene mapping (section 2) found the following:

- No page references four of the PNGs: `docs/images/solution-explorer.png`, `new-project.png`, `new-project-configure.png` and
  `docs/images/nuget.png`. Only their GIF siblings are used; the site's `nuget.png` is `site/assets/images/nuget.png`. Delete them and
  their scenes' `shot` lines (the GIF scenes stay).
- `tests-missing-runtime.png` (docs/tests.md:106) is written by no scene. It was made by hand. `check-test-frameworks` reaches the state.
- `docs/roadmap.md:36` lists images that have no scene yet: Blazor WebAssembly debugging, Aspire, the `.editorconfig` hint, and "not
  built yet" after a project change. With the chain, they become `capture` attributes on steps that exist anyway.

### Duplicated setup

capture.sh copies the sample, builds it, restores tools, makes a profile, installs the .vsix and starts VS Code in Xvfb. `lib.mjs`
(1,000 lines) does the same for the checks, in another language and with other settings. Of the 64 scenes, about 24 photograph a state
that a check already builds exactly ("same state"). Nearly all of the other 40 are "near": a check reaches the view, but on another
fixture or with other data. Only one scene has nothing comparable: site-hotreload, whose Firefox window no check sees. In other words,
almost every scene repeats setup that a check already does.

## 2. Scenes against the checks, and corrections to the plan's table (section 4 of the 1.9 plan)

Full per-scene table: appendix A. Corrections:

1. **Chapter 9 needs `check-refactor-forms.mjs`.** It is the only check for Change Signature, Extract Class, Extract Partial and Move
   Type to Namespace, and the plan's chapter 9 list leaves it out. All of chapter 9's checks except refactor-real-solution and
   code-cleanup run on `src/__fixtures__/refactorings`, while the 11 GIFs show Contoso (Order, BulkDiscount, Discount, PriceCalculator).
   So chapter 9's capture steps must be written on Contoso. That is a real porting cost (L).
2. **gif-unload-reload** shows Ctrl+click on two projects, Unload, the unsaved-file question, Don't Save, then Reload. That state is
   built by `check-solution-filters` (chapter 3) and project-menus (chapter 2), not by chapter 10's checks. Move the image to chapter 3.
3. **Chapter 2 also needs these checks for its images:** `sync-namespaces`, `drag-drop-namespaces` and `drag-opens-target` (the
   drag-and-drop GIF), and `fsharp-order`, with its own folder. `context-menu` (Shop.Web > Add submenu open) is only passed through by
   ui-polish and chinese: a step must stop there.
4. **Chapter 4:** `dependencies` needs `emit-generated` and `transitive-packages`. The checks behind `gif-central-packages` and
   `nuget-block-updates` run on the cpm fixture with a local feed, while the images show Contoso on nuget.org. `dotnet-tools`: ui-polish
   (dotnet-ef on Contoso) matches better than check-dotnet-tools (local feed, demo-tool).
5. **Chapter 8:** grpc, entity-framework, http-files and scaffolding are "near" (own fixtures). `resx-editor` shows Contoso's
   Labels.resx, while ui-polish opens Strings.resx. `gif-grpc` needs github.com and nuget.org.
6. **Chapter 7:** `inline-values` shows Shop.Api's Quote.For under the debugger, while the check uses its own console app. Debug scenes
   use net10 (netcoredbg cannot debug .NET 11 here).
7. **Chapter 1:** no check searches "Razor Pages" in the wizard or reaches its Configure page. `any-project-types` and
   `temporary-solution` need a second folder.
8. **Missing from the table:** the 10 `site-*` scenes. Their chapters: hero → 2; solution → 3; nuget, csproj → 4; properties → 5; tests,
   coverage → 6; startup, hotreload → 7; refactor → 9.
9. **Outside the page:** only site-hotreload (Firefox). `gif-dev-cert` depends on the machine's certificate (S-machine; a throwaway HOME
   gives exactly the "untrusted" state, which is better than today's dependence on the machine).

**Context menus are not a risk on Linux.** capture.sh does not set `window.menuStyle`, and Code - OSS 1.138 on Linux has the custom
title bar, so its menus are already drawn in the page. `docs/images/context-menu.png` shows VS Code's own menu and submenu, not a GTK
menu. The checks set `window.menuStyle: custom` and get the same drawing, which a page screenshot contains. Confirm by eye in the first
CAPTURE run (CM0 below).

## 3. The plan

### 3.1 Principle

A step's image is a photograph of a state that the step's assertions have just proved. The image adds two signals: the **pose** (the
image shows what it claims) and the **diff** against the committed image. The same chapters run in CI (they assert) and in the release
run (they also write images). capture.sh shrinks one chapter at a time: each image has exactly one source at any time, and a jest test
enforces it.

### 3.2 What a capture guarantees (the image is an assertion)

1. **Taken only in a tested state.** Already the case: `steps.mjs` captures only after `run` and every `expect` passed.
2. **Pose checks, in every run (CI too, without CAPTURE).** Before the picture, the runner checks the step's `capture`. A failure is
   `<step>/pose` and fails the step in CI, so a change that would spoil an image is caught when it is made, not at the release.
   - The declared things are visible. `capture.shows: [locator...]` is the step's own proof that the view has content: the NuGet list
     has rows, the editor has a tab, the hidden files are listed.
   - Undeclared overlays are absent: toasts, hover/tooltip (`.monaco-hover`, `.custom-hover`), the debug toolbar, the quick input, a
     dialog, an open `.context-view` menu. Each is allowed only when the capture names it (`pose.menu`, `crop: quickinput`, ...).
   - The window has the capture size (1600x1000), and the panel is open or closed as declared.

   These are DOM checks and cost milliseconds, so they run everywhere. They would have caught every wrong image listed in section 1.
3. **Diff with the committed image (CAPTURE=1 and CAPTURE=compare).** The runner reports, per image, the share of changed pixels
   (fuzz 3%) leaving out `capture.volatile: [locator...]` (download counts, durations, timestamps, ports). Over the threshold
   (start: 0.5%, calibrate from two release runs of an unchanged build), the image goes on the `CHANGED` list in `summary.json` and the
   output. A changed size is always on the list. A GIF is compared by its first and last frame (it is re-encoded every time). A diff
   never fails the run: it is the list a person looks at. In CI no diff is taken: CI's screens (1024x768 and other fonts) differ.
4. **Deterministic content where it is visible:** fixed ports per scene (ASPNETCORE_URLS, as capture.sh's 5181/5280), the theme by
   setting, the clock nowhere in a crop, one profile (3.3, a).

**The three run modes:**

| Mode | Where | `capture` does | Writes |
|---|---|---|---|
| normal (default) | CI, agents | pose checks only (`<step>/pose`) | nothing |
| `CAPTURE=compare` | Linux, Xvfb, an agent changing a view | pose, image, diff | `<out>/capture/` and the CHANGED list; docs untouched |
| `CAPTURE=1` | the release run (Linux, Xvfb `:97`, 1600x1000) | pose, image, diff | `docs/images/`, `site/assets/images/`, the CHANGED list |

### 3.3 What the runner still needs, and how to get each

The runner has `capture.mjs` (48 lines: a page screenshot cropped to element boxes; a GIF is written as a PNG of its first step;
untested). It still needs:

a. **One capture profile for all runs.** Move capture.sh's settings into `launch()` for every run: no minimap, a solid cursor,
   `git.enabled: false`, `window.title: ${rootName}`, no tips, `testing.automaticallyOpenTestResults: neverOpen`, the theme from `THEME`
   (default Default Dark Modern). Then the tested state and the photographed state are the same. Only CAPTURE also needs:
   - the window at 0,0 and 1600x1000 (`BrowserWindow.setBounds`; `check-nuget-manager.mjs:53` already resizes this way);
   - the extension installed from a `.vsix` instead of `--extensionDevelopmentPath`, so the title bar does not say Extension Development
     Host. `launch({ extensionPath: null })` exists; run.mjs needs a `vsce package` and an install step;
   - the wider side bar (capture.sh drags the sash from 347 to 470): a `pose.sidebarWidth`, set through the sash or the layout state.
b. **Menus:** nothing to build on Linux (see section 2). The pose helper opens them through `L.contextMenu`, which exists.
c. **`ctx.pose(...)`, for the states between steps:** the pointer away (moved to 1000,900), hover on an element (a menu entry, to open
   its submenu), a menu open along a path and left open, the panel closed (by its close button, not the palette: c97ad94d), focus on
   the tree without toggling a row. It is the place for everything capture.sh did with coordinates, now done by locators.
d. **GIF recording** (Linux only, as capture.sh):
   - Record with ffmpeg x11grab of the run's own Xvfb display, from the step with `capture.gif` to the end of `gif.until`. The encoding is
     capture.sh's: 15 fps recorded; 8 fps, 960 px, palettegen 128 and bayer dither written. The crop box comes from the regions, taken
     when the recording stops.
   - Playwright's `recordVideo` is no substitute: it records the whole session from the launch, with no step range.
   - Frames from screenshots (the plan's first idea) are no substitute either: they lose the motion a viewer follows (the tree
     expanding, the menu opening).
e. **Pacing in GIFs:** Playwright acts as soon as a condition holds, which is faster than a viewer can follow. While recording:
   - After each input call, wait until the screen settles, then 200 ms. That is pacing.sh's rule; the "has the screen changed" test is a
     small page screenshot hash instead of ImageMagick. The hook is lib.mjs's existing instrumentation listener (`onApiCallEnd` for
     click/press/type/fill/dragTo).
   - `keyboard.type` gets a 30 ms delay.
   - `ctx.hold(s)` is the viewer pause, always its full time.
f. **Dead-time cut, which replaces `record_pause`:** every `ctx.waitFor` or `ctx.file` wait longer than 4 s while recording is noted as
   an interval. At the stop, ffmpeg `select` drops those intervals except their last 0.2 s. A build or a restore inside a GIF then needs
   no code in the step (the 4 joined scenes today).
g. **Second folders and planned restarts:** any-project-types, fsharp-order, code-coverage, temporary-solution and site-coverage run on
   another folder. Make them small side tours that start from their fixture (the runner has `from: <fixture>`; add a fixture list
   entry for each). Do not switch folders in the middle of the main chain. Chapter 1's Open Solution switch stays the one planned
   restart that the plan already foresees: the runner must treat the window reload as expected, not as a crash.
h. **Outputs:** `docs/images` and `site/assets/images`, PNG and GIF.
   - The site crops are zoomed parts at full size (`hero 1130x964+48+36`). Give them `crop` regions plus a `pad`, or an explicit `box`
     where an element box does not fit. A pixel box in one place, checked by the diff, is acceptable.
   - `scale` is for a GIF of part of the screen.
i. **Tests:**
   - `docsImagesCaptured.test.ts`: every image referenced from README.md, `docs/*.md` and `site/` is the `capture.file` of exactly one
     step or written by a remaining capture.sh scene, never by both and never by neither.
   - The capture.mjs unit tests: union boxes, the dead-time intervals turned into the ffmpeg select expression, the diff with volatile
     boxes left out.
j. **Volatile regions and network:** the release run uses nuget.org for the NuGet images (download counts are volatile, masked in the
   diff only, not in the image). CI keeps its local feeds. The pose checks hold either way.

### 3.4 Order

Captures ride on the chapters in the plan's order: a capture costs little while its step is being written (plan section 2, "Chapter agents
add `capture` attributes ... as they write them"). Change from the plan: **capture.sh is cut per chapter, not deleted all at once at
A-M8.** For each chapter:

1. The chapter is green and stable (the plan's gate).
2. One `CAPTURE=1` run of the chapter writes its images.
3. The user accepts the CHANGED list.
4. The chapter's scenes are deleted from capture.sh, and the jest test from 3.3 i now requires those images from the chain.

The release run is then `chain CAPTURE=1` for the ported chapters plus capture.sh for the rest. The rule "never two sources for one
image" still holds, and the strangler rule (old path deleted only when nothing uses it) holds per chapter. capture.sh gets shorter with
every milestone instead of being maintained in full until the end.

| Milestone | What | Scenes off capture.sh | Why here |
|---|---|---|---|
| **CM0** (with A-M1/A-M2, before the chapter agents add captures) | 3.3 a-f, h, i: profile, window size, .vsix, pose, `CAPTURE=compare`, diff, GIF recorder with pacing and the dead-time cut. Proven on 3 scenes of chapter 2 (context-menu: a menu open; gif-navigate: a GIF; project-properties: a webview, borrowed early as a detour step) against the committed images | 0 | Every chapter agent needs the mechanism to verify its captures; the three are the risky kinds |
| CM1 (= A-M3) | Chapters 1-2: new-project(+configure), gif-new-project, add-new-item-solution, solution-explorer, context-menu, gif-navigate, gif-sync-namespaces, gif-show-all-files, gif-drag-and-drop, explorer-location, site-hero; side tours for any-project-types, temporary-solution, gif-fsharp-order | 14 | Chapters exist first. The tree and menu offsets (`TREE_TOP`, `project_y`, menu offsets) broke most often (1.3, 1.5). Delete the 4 unused PNGs here |
| CM2 (= A-M4) | Chapters 7, 3 (+ unload-reload, moved): startup-project, gif-startup-projects, gif-attach-to-process, gif-hot-reload, inline-values, site-startup, site-hotreload; error-list, gif-configuration-manager, solution-filter, gif-unload-reload, site-solution | 12 | Row clicks in Configuration Manager and Startup Projects broke in 1.5; debug (net10), fixed ports |
| CM3 (= A-M5) | Chapters 4, 8: dependencies, gif-nuget, gif-central-packages, gif-nuget-in-project-files, gif-convert-cpm, dotnet-tools, nuget-block-updates, site-nuget, site-csproj; publish, publish-container, gif-grpc, gif-entity-framework, resx-editor, http-files, scaffolding | 16 | The menu-offset scenes (NuGet, Publish, EF) broke in 1.3 and 1.5; network; 3 of the 4 joined GIFs |
| CM4 (= A-M6) | Chapters 5, 6, 9: project-properties, build-events, options, site-properties; tests, gif-code-coverage (side tour), site-tests, site-coverage, tests-missing-runtime (new); 11 refactor GIFs, site-refactor | 21 | Chapter 9's images need Contoso steps (L) |
| **CM5: capture.sh deleted** (with A-M7) | S-machine: gif-dev-cert. With it go capture.sh, pacing.sh, scenes.sh and budgets.json, their jest tests (capturePacing, captureScenes), RELEASING.md step 3 rewritten | 1 | The last scene; it waits for the side tours. 1.9's goal: one CAPTURE=1 run writes every image |

64 scenes: 14 + 12 + 16 + 21 + 1 = 64. The four unused PNGs (solution-explorer.png, new-project.png, new-project-configure.png,
docs nuget.png) are deleted rather than ported.

### 3.5 Size per chapter

Assumed effort per scene:

| Kind of scene | Effort (agent hours, with a CAPTURE=compare check) |
|---|---|
| "Same state" PNG | ~0.5 h |
| "Near" (a Contoso variant of the check's step) | 1-2 h |
| GIF (the range, holds, a look at the result) | +0.5 h |
| Second folder, network or debugger | +1 h |

| Chapter | Scenes | Kind | Size |
|---|---|---|---|
| CM0 runner work | - | profile, pose, recorder, pacing, cut, diff, tests | **M-L** (~2-3 agent days, the one risky part: GIF pacing that looks like capture.sh's) |
| 1 | 3 + 2 side | 2 near (wizard on Razor Pages), 2 second folder | M |
| 2 | 8 + 1 side | 5 same, 3 near (drag-and-drop, sync-namespaces on Shop.Core, context-menu stop) | M |
| 3 | 5 | 4 same, unload-reload moved | S |
| 4 | 9 | network, CPM on Contoso instead of the cpm fixture, 2 joined GIFs | L |
| 5 | 4 | near (LangVersion via Directory.Build.props, build events pre-written) | S |
| 6 | 4 + 1 new | coverage side tour, test durations volatile | M |
| 7 | 7 | debugger, dotnet watch, ports, Firefox (site-hotreload) | L |
| 8 | 7 | own fixtures today, network (grpc), dotnet ef | L |
| 9 | 12 | all near: on Contoso instead of the refactorings fixture | L |
| S-machine | 1 | throwaway HOME | S |

That comes to roughly 60-80 agent hours on top of the chapters themselves. Against that: about 23 maintenance commits to capture.sh in
9.5 weeks, two days of fixes in the last release, and the wrong images that went unnoticed.

### 3.6 Risks and how each is handled

| Risk | Handling |
|---|---|
| The chain is not finished in 1.9 | The per-chapter cut (3.4): capture.sh keeps the chapters not yet ported. Each image has one source (jest test). No release goes without images |
| GIFs look different (faster, jumpier) than capture.sh's | Pacing from pacing.sh's rule (settle + 200 ms), `hold` for reading time, and the 3 CM0 prototypes judged by the user against today's GIFs before chapter agents copy the pattern |
| Steps written for asserting are too fast or reach the state by a shortcut (a command instead of the menu) | A step with `capture.gif` must use the visible path (menu, click); the pose check `capture.shows` proves the result. The review list covers the rest |
| Theme and fonts | One profile (3.3 a), `THEME` setting, the release run on the same Linux machine in Xvfb as today. Fonts are the machine's in both cases |
| Native menus | None on Linux (section 2); a check in CM0 by eye |
| Volatile content makes every image "changed" | `capture.volatile` regions left out of the diff, fixed ports, threshold calibrated from two runs |
| Images from another state than the docs describe (Contoso vs the checks' fixtures) | Captures always on Contoso; where a check uses its own fixture, the chapter gets a Contoso step for the image (this is the "near" cost in 3.5) |
| Network in the release run (nuget.org, github.com) | As today (capture.sh needs it too). CI stays on local feeds |
| Release run longer than 90 min | The main chain is estimated at 60-90 min (design doc), plus side tours. Captures add a little: a PNG takes milliseconds, a GIF adds about its own length. Measure at CM1, and run side tours in parallel (each its own display) if needed |
| Machine load | One VS Code per chain run, as capture.sh; side tours in parallel only within heavy.sh's slots |
| Windows and macOS images | Possible: page screenshots work everywhere; for GIFs, ffmpeg gdigrab/avfoundation or frames. Not needed: the docs show Linux, and CI screens are 1024x768. Not in 1.9 |

### 3.7 What it gives

- One place to maintain. The ~330 lines of capture.sh setup and ~220 pixel positions go away; locators replace coordinates.
- Images only from tested states, with a pose check in every CI run, so image breakage shows up when it is caused.
- A visual regression signal for free: the CHANGED list.
- Releases no longer need two days of scene fixes. The release run is the chain with CAPTURE=1.
- Unblocks the images that have no scene today: Blazor, Aspire, the `.editorconfig` hint and "not built yet" (roadmap 36). The Chinese
  UI images come from the S-chinese side tour.

## Appendix A: the 64 scenes and their checks

"Same" means a check builds that state and only the pose differs. "Near" means a check reaches the view, but on another fixture or with
other data. Chapter numbers are the ones this doc proposes.

| Scene | Image | Check(s) | Match | Needs | Ch. |
|---|---|---|---|---|---|
| solution-explorer | solution-explorer.png (unused) | vs-basics, ui-polish | near | - | 2 (delete) |
| dependencies | dependencies.png | emit-generated, transitive-packages | near (split) | build | 4 |
| context-menu | context-menu.png | ui-polish, chinese (pass through) | near | - | 2 |
| error-list | error-list.png | error-list, ui-polish | same | build | 3 |
| tests | tests.png | test-explorer | same | - | 6 |
| nuget | nuget.png (unused) | transitive-packages | same | nuget.org | 4 (delete) |
| new-project | new-project.png, new-project-configure.png (unused) | finding-solutions, review-fixes-webviews, ui-polish | near | - | 1 (delete) |
| publish | publish.png | publish, ui-polish | same | - | 8 |
| project-properties | project-properties.png | project-properties, ui-polish | near | Directory.Build.props | 5 |
| gif-navigate | solution-explorer.gif | vs-basics, file-nesting | same | - | 2 |
| gif-nuget | nuget.gif | transitive-packages | same | nuget.org | 4 |
| gif-new-project | new-project.gif | as new-project | near | - | 1 |
| gif-configuration-manager | configuration-manager.gif | configuration-manager | same | .slnx edit | 3 |
| gif-startup-projects | startup-projects.gif | startup-projects-tab, startup-profiles | same | launch.json, .slnLaunch | 7 |
| gif-attach-to-process | attach-to-process.gif | attach | same | dotnet run :5181 | 7 |
| gif-dev-cert | dev-cert.gif | dev-cert | near | untrusted certificate | S-machine |
| gif-hot-reload | hot-reload.gif | dotnet-watch | same | dotnet watch | 7 |
| gif-code-cleanup | code-cleanup.gif | code-cleanup | same | dotnet format | 9 |
| gif-sync-namespaces | sync-namespaces.gif | sync-namespaces | near | C# server | 2 |
| gif-show-all-files | show-all-files.gif | show-all-files, exclude-include | near (split) | csproj edit | 2 |
| gif-drag-and-drop | drag-and-drop.gif | drag-drop-namespaces, drag-opens-target | near (split) | C# server | 2 |
| gif-central-packages | central-packages.gif | cpm-display, cpm-install-update, cpm-consolidate | near (cpm fixture) | nuget.org, joined | 4 |
| gif-grpc | grpc.gif | grpc | near | github, nuget.org, joined | 8 |
| gif-change-signature | change-signature.gif | refactor-forms | near | C# server | 9 |
| gif-unload-reload | unload-reload.gif | solution-filters, project-menus | same (split) | .vs, settings | 3 |
| explorer-location | explorer-location.png | explorer-location | same | sash drag | 2 |
| startup-project | startup-project.png | status-bar-startup | same | - | 7 |
| add-new-item-solution | add-new-item-solution.png | add-new-item-solution | same | - | 1 |
| build-events | build-events.png | project-properties, project-properties-fields | near | csproj edit | 5 |
| options | options.png | options-tab | same | - | 5 |
| gif-nuget-in-project-files | nuget-in-project-files.gif | nuget-in-project-files | same | nuget.org | 4 |
| gif-convert-cpm | convert-cpm.gif | convert-cpm | same | nuget.org | 4 |
| gif-entity-framework | entity-framework.gif | entity-framework | near | dotnet ef, joined | 8 |
| gif-extract-class | extract-class.gif | refactor-forms, ui-polish | near | C# server | 9 |
| gif-extract-superclass | extract-superclass.gif | refactor-use-base-type | near | C# server | 9 |
| gif-extract-interface | extract-interface.gif | refactor-use-base-type, refactor-prerelease-csharp | near | C# server | 9 |
| gif-pull-members-up | pull-members-up.gif | refactor-pull-up, refactor-real-solution | near | C# server | 9 |
| gif-move-type-to-namespace | move-type-to-namespace.gif | refactor-forms | near | C# server | 9 |
| gif-extract-partial | extract-partial.gif | refactor-forms | near | C# server | 9 |
| gif-push-members-down | push-members-down.gif | refactor-push-down | near | C# server | 9 |
| gif-use-base-type | use-base-type.gif | refactor-real-solution (Contoso), refactor-use-base-type | near | C# server | 9 |
| gif-convert-abstract-class | convert-abstract-class.gif | refactor-convert-type | near | C# server | 9 |
| solution-filter | solution-filter.png | solution-filters | same | Shop.slnf | 3 |
| any-project-types | any-project-types.png | any-project-types | same | second folder | 1 (side) |
| gif-fsharp-order | fsharp-order.gif | fsharp-order | same | second folder | 2 (side) |
| gif-code-coverage | code-coverage.gif | code-coverage | same | second folder, joined | 6 (side) |
| resx-editor | resx-editor.png | resx-editor, ui-polish | near | - | 8 |
| http-files | http-files.png | http-client, ui-polish | near | Shop.Api :5280 | 8 |
| dotnet-tools | dotnet-tools.png | ui-polish, dotnet-tools | near | tool restore | 4 |
| scaffolding | scaffolding.png | ui-polish, scaffolding | near | - | 8 |
| publish-container | publish-container.png | container-publish | same | - | 8 |
| nuget-block-updates | nuget-block-updates.png | nuget-block-updates | near (cpm fixture) | nuget.org | 4 |
| inline-values | inline-values.png | inline-values | near (own app) | debugger (net10), Shop.Api | 7 |
| temporary-solution | temporary-solution.png | open-without-solution | near | second folder | 1 (side) |
| site-hero | site hero.png | ui-polish, chinese | near | - | 2 |
| site-solution | site solution.png | solution-filters | same | Shop.slnf | 3 |
| site-nuget | site nuget.png | ui-polish, nuget-manager | near | nuget.org | 4 |
| site-csproj | site csproj.gif | nuget-in-project-files | same | nuget.org | 4 |
| site-refactor | site refactor.gif | refactor-forms | near | C# server | 9 |
| site-startup | site startup.png | startup-projects-tab | same | - | 7 |
| site-properties | site properties.png | project-properties | near | props + csproj edit | 5 |
| site-hotreload | site hotreload.gif | dotnet-watch | near (Firefox not seen) | Firefox outside VS Code | 7 |
| site-tests | site tests.gif | test-explorer, test-time-estimate | near | - | 6 |
| site-coverage | site coverage.png | code-coverage | same | second folder | 6 (side) |

site-hotreload: the GIF recorder takes the whole Xvfb display, so a Firefox window placed beside VS Code is recorded as today. The
alternative is VS Code's Simple Browser (in the page). That is the user's choice; the recorder handles both.
