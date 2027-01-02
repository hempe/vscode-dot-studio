# The chain

One VS Code per run works through the chapters in `scenario/` (and the side tours in `side/`). Each chapter continues from the state
the one before it left: the workspace, its build outputs, the user settings. This replaces the one-VS-Code-per-check runs of the
`check-*.mjs` files chapter by chapter (1.9 plan, `docs/superpowers/plans/2026-12-22-1.9-plan.md`, section 2).

## Running it

From `src/test/e2e`, in its own Xvfb display (never on the desktop; `run.sh` starts the display), after `npm run build:dev` in the
repository root:

```bash
PW_DISPLAY=94 PW_BUDGET=30 ./run.sh chain/run.mjs                 # every main chapter from 1
CHAPTERS=0 PW_DISPLAY=94 PW_BUDGET=30 ./run.sh chain/run.mjs      # the smoke chapter (also the default while it is the only chapter)
CHAIN_SELFTEST=1 PW_DISPLAY=94 PW_BUDGET=30 ./run.sh chain/run.mjs  # the runner's own test (exit 1 by design, see below)
```

`PW_BUDGET` is the time limit of the whole run in minutes (`run-check.mjs`); each step has its own budget besides.

| Variable | What it does |
|---|---|
| `CHAPTERS=2-4,S-chinese` | which chapters, in that order (default: every main chapter from 1; chapter 0 only when asked or when it is the only one). A lane name of `lanes.json` (`start`, `web`, `side`) stands for that lane's chapters; a number or range is always chapters (`3-10` is 3 to 10, not the lane `3-10`). A name that is neither ends the run with exit 1 and the valid names |
| `START=3` | from chapter 3 on: restores `checkpoint-2` from `CHAIN_CHECKPOINTS`, or runs chapters 1-2 first when no tarball is saved |
| `CAPTURE=compare` | steps with `capture` also write their image below `CHAIN_CAPTURE_DIR` (default `<out>/capture`) and diff it with the committed one (see "Captures") |
| `CAPTURE=1` | the release run: the images replace the committed ones in `docs/images` and `site/assets/images` (diffed first) |
| `VIDEO=1` | the site's tour video: the steps of `tour-video.mjs` recorded and joined into `site/assets/tour.mp4` (see "The tour video"); `CHAPTERS` defaults to the chapters that hold them |
| `CAPTURE_VSIX` | the `.vsix` a capture run installs (default: packed at the start with `vsce package`, about a minute) |
| `THEME` | the colour theme of every run (default `Default Dark Modern`) |
| `BUDGET_SCALE=2` | multiplies every step's budget (a slow machine) |
| `CHAIN_SELFTEST=1` | the smoke chapter's step that fails on purpose (0.4) and the one that hangs the window (0.6) |
| `CHAIN_CHECKPOINTS` | where checkpoint tarballs are kept (default `<tmp>/shinobi-chain-checkpoints`) |
| `CHAIN_OUT` | where `summary.json`, failure screenshots and logs go (default a new `<tmp>/shinobi-chain-out-*`) |
| `CHAIN_SCENARIO_DIR` | another folder with `scenario/` and `side/` (the runner's own tests of `START=`) |
| `CHAIN_DOTNET_ROOT` | a .NET SDK that chapter 7 puts first (PATH, DOTNET_ROOT) for VS Code, its terminals and the apps it starts: dotnet watch of a source-built SDK 11 crashes a net10 app (#132), Microsoft's SDK does not, installed with `dotnet-install.sh` into a folder of its own. Without it on a source-built SDK 11, the dotnet watch steps are XFAIL #132 |
| `CHAIN_NUGET_PACKAGES` | the packages folder the chapters with a HOME of their own share (default `/var/tmp/shinobi-chain-nuget-packages`, on disk: `/tmp` is often RAM; on Windows the temp folder); never the user's `~/.nuget/packages` |
| `CHAIN_SHOT_SLOW=10` | a screenshot (`slow-<step>-<n>.png` in `CHAIN_OUT`) of every wait still running after that many seconds: what the window showed while a step stood still |
| `CHAIN_WARM=1` | prototype, not for CI: a side tour from the same fixture with the same launch options as the one before reuses its VS Code (workspace reset by git, HOME put back, window reloaded; `keep`: no reload). What it cannot reset is said (`WARM-LEAK`) |
| `UNTIL=4.7` | stop after that step (passed or not; the chapter's checkpoint is not saved): work on one step without running the rest. A step that is not in the run's chapters stops the run before it starts |

On CI: `.github/workflows/chain.yml` runs it for every pull request into master and every push to master, on Linux and Windows, in
lanes (`lanes.json`, turned into the job matrix by `lanes.mjs`): a start job per system runs chapters 1-2 and keeps chapter 2's
checkpoint as an artifact, each lane downloads it and runs its chapters in a job of its own (`3,10`, `4,5,6`, `7`, `8`, `9,11`, the
side tours, and `S-open-vsx-csharp` in a job that installs only the Open VSX C# extension). A new main chapter needs a lane in
`lanes.json` (`chainLanes.test.ts` fails without one); a new side tour goes to the lane with `rest: true` until the lanes are re-packed.
Every lane runs on the SDK's framework (`appFramework()`, net11.0 on CI), like the checks, chapter 7 and the debug lane too (on a machine
whose runtime 11 netcoredbg can't debug, `appFramework()` takes the newest one below it). The workflows' `tfm` input (`-f tfm=net10.0`)
sets `PW_TFM` for every job of a run; a lane with a `PW_TFM` of its own in `lanes.json` would make chapter 2 itself first (another
framework is another checkpoint key). On Windows the
screen is 1920x1080 (at 1024x768 the Solution Explorer's toolbar hides buttons the steps click). Each lane keeps `CHAIN_OUT` as the
artifact `chain-<os>-<lane>`; a last job lists the failed assertions per lane and runs `chain:status` over all summaries. By hand
(`workflow_dispatch`, or from a branch before the file is on master: `gh workflow run playwright.yml --ref <branch> -f checks=chain -f
os=windows-latest`) it runs the lanes for one system, or with `chapters` (`checks=chain:3,7`, `checks=chain:web`, or several entries
`checks="chain:start chain:7"`, joined) one job with those (one per C# extension when their lanes install different ones, `csharp` in `lanes.json`). DEVELOPER.md, "CI", has the rest.

A run of nothing is no pass: CHAPTERS with a name that is no chapter and no lane fails the plan job (and `run.mjs`) with the valid
names, `chain` mixed with check files in `checks` fails the list job, and a run in which no assertion passed, failed or showed its known
issue (`nothingRan` in `summary.json`) exits 1.

The output has one line per event: `CHAPTER`, `STEP`, `PASS`/`FAIL`/`NOT RUN` per assertion, `RESET`, `RESTART`, `RESTORE`,
`CHECKPOINT`, then `SUMMARY` and the path of `summary.json` (step, assertion, result, seconds, detail, screenshot). The exit code is 1
when any assertion failed or the run stopped.

## Writing a chapter

One file per chapter, `scenario/NN-name.mjs` (a chapter may be split into `02a-`, `02b-`: the runner joins them in file order). The
module shape is checked by `runner/scenario.mjs` (and its unit test, `src/test/unit/e2e/chainRunner.test.ts`) before anything starts:

```js
export default {
    id: 2, title: 'Solution Explorer',
    from: 'checkpoint-1',          // a fixture (a fresh workspace, runner/fixtures.mjs), fixture:<path> or the checkpoint of an earlier chapter
    leaves: 'Contoso built, Debug|Any CPU, no CPM',   // what the next chapter may rely on
    launch: { csharp: true },      // optional: launch()'s options (lib.mjs); a chapter with other options restarts VS Code (keys below)
    editors: ['src/Shop.Core/Order.cs'],              // optional: reopened after a reset
    only: ['linux'], needs: ['docker'],               // optional (also per step): where it runs, see "Marked per system and need"
    steps: [{
        id: '2.4', title: 'Show All Files shows excluded files', budget: 60,       // seconds
        tour: { do: 'Click **Show All Files**.', expect: 'Old/Old.cs appears greyed.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
        run: async ctx => { /* ... */ },
        expect: [{ id: '2.4/excluded-greyed', check: async ctx => ({ ok: true, detail: '...' }) }],
        capture: { file: 'docs/images/show-all-files.png', crop: 'tree', shows: ctx => [/* locators */] },   // optional, see "Captures"
        detour: false,             // true: the workspace goes back to the mark before this step afterwards
        cleanup: '2.2',            // a clean-up step: the first step of the scene it undoes (see "What happens on a failure")
    }],
};
```

**Any fixture by its path.** `from: 'fixture:central-packages/cpm'` starts from a copy of `src/__fixtures__/central-packages/cpm`
(without `bin` and `obj`, retargeted to `appFramework()` as every copy), shaped by the chapter's optional `fixture`:

```js
from: 'fixture:service-references',
fixture: {
    folder: "R&D/John's Projects",           // the copy's folder (default the fixture's last part); parts allowed; the title bar shows its name
    settings: { 'shinobi.solutionExplorer.fileNesting': 'off' },   // .vscode/settings.json
    files: { 'nuget.config': '<configuration>...</configuration>' },   // extra files
    rename: { 'Old.sln': null, 'a/b.slnx': 'b.slnx' },                  // deleted (null) or moved before VS Code starts
},
```

The named fixtures of `runner/fixtures.mjs` stay for the side tours that have them; a new side tour uses `fixture:<path>` and never
edits `fixtures.mjs`. The fixture folder's contents and the options are part of a checkpoint's key.

**Launch options** (`launch`, checked by `runner/scenario.mjs`: an unknown key fails the scenario): launch()'s `csharp`
(`true`, `'open-vsx'`, `'pre-release'`), `microsoftOnly`, `monoDebug`, `userSettings`, `args`, `env` (names to strings: a proxy,
`PATH` with only one SDK; never HOME and the NuGet folders, `checkIsolation.test.ts`), `workspaceTrust` (Restricted Mode), and the
runner's own:

| Key | What it does |
|---|---|
| `ownHome: true` | a HOME of the run's own (`ownHomeEnv`): the user's NuGet.Config is never read; the packages folder is shared |
| `locale: 'zh-cn'` | VS Code in that display language, a code of `scripts/languages.js` (the language pack set up first, `lib/language.mjs`) |
| `install: [ids]` | extensions from the gallery in the run's extensions folder, once |
| `vsix: true` or a path | the extension installed from a `.vsix` as a user installs it, not the development copy (`true`: the build under test, packed once per run with `vsce package`, about a minute) |
| `executable: 'env:VSCODIUM_EXECUTABLE'` or a path | another editor built like VS Code (VSCodium) instead of `CODE_EXECUTABLE` / Code - OSS; its CLI (`bin/codium`) installs a `vsix`. Pair `env:<NAME>` with `needs: ['env:<NAME>']` |
| `noFolder: true` | an empty window: no folder opened (the fixture's folder is still made, for marks) |
| `extensionCopy: 'without-refactorings'` | the extension started from a copy of the repository whose refactoring assemblies (`Shinobi.Refactorings.dll`) are renamed, so the refactorings cannot load (`lib-refactor.mjs`'s `extensionWithoutRefactorings`, made once per workspace copy in its work folder) |
| `offline: true` | the window's network off: every host but localhost resolves to nothing (`--host-resolver-rules`, as check-tree-icons.mjs); the extension host's own requests and `dotnet` are not cut off (check-offline-feeds' network namespace is `needs: ['netns']` and its own start) |

**Marked per system and need.** `only: ['linux']` (systems `linux`, `windows`, `macos`) and `needs: [...]` on a step or a whole
chapter or side tour: where it does not run, each of its assertions is `NOT RUN` with the reason in its detail (`only linux`, `needs
docker (docker info failed)`), the step is not run and nothing is marked; a skipped side tour does not start VS Code. Needs (probed once
per run, `runner/needs.mjs`): `docker`, `podman`, `mono`, `xdotool`, `netns` (a network namespace, `unshare -rn`), `sdk:<major>`,
`runtime:<major>`, `cmd:<name>` (on PATH), `env:<NAME>` (set). An `only` stands for an old check's platform guard: `chain:status`
counts `only <os>` as passed and lists the ID for the integrator, who checks that the old check skipped there too.

**Assertions recorded from inside a step** (a check moved in nearly as it was): in `run`, `ctx.record('<slug>', ok, detail)` for each
of its `check(label, ok, detail)` calls, and the step declares them with `expect: recorded(['<slug>', ...])` (`steps-lib.mjs`; the runner
makes the IDs `<step>/<slug>`, so `list-ids.mjs` sees them without VS Code). A slug recorded more than once (a loop over `.sln` and
`.slnx`, over themes) passes only when every record passed. When `run` throws or runs out of its budget, what it recorded so far keeps
its own result and the rest is `NOT RUN`; a slug the run never recorded fails ("not recorded"), and one it recorded that the step does not
declare fails too (a typo). Plain `expect` entries can stand beside them.

- Fixtures (`runner/fixtures.mjs`): `empty` (a folder Start), `contoso` (the sample), and for side tours that need a folder of their
  own `any-project-types`, `fsharp-order`, `shop-folder` (Shop.Core and Shop.Web without a solution), `entity-framework-6`,
  `code-coverage` and `test-frameworks`. The folder's name is the one
  capture.sh used (it shows in the title bar and the images). Build outputs are never part of a mark (`.git/info/exclude`).
- Helpers the chapters share (rows, Collapse All, capture.sh's start of a scene, Quick Open) are in `steps-lib.mjs`, through `ctx` only.
- IDs: steps `<chapter>.<n>`, side tours `S-<name>.<n>`, assertions `<step>/<slug>`. Never renumber; a deleted ID is not reused.
  The slugs `run`, `pose` and `capture` belong to the runner (`2.4/run`: the step ran through within its budget; `2.4/pose` and
  `2.4/capture`: see "Captures").
- `ctx` (see `runner/steps.mjs`): `win`, `app`, `tree()` (the Solution Explorer frame), `ws`, `at(...path)` (a path in the
  workspace), `L` (`lib.mjs`), `state` (shared by the chapter's steps), `note(text)`, `waitFor(condition, seconds)`, `pause(ms, why)` (see "Where the time goes"),
  `file(path, expected, seconds)`, `pose(options)` and `hold(seconds)` (see "Captures"), `cue(name)` (see "The tour video"), `record(slug, ok, detail)` (above).
- Never sleep a fixed time and then assert: wait for the condition with a deadline (`ctx.waitFor`, a locator's `waitFor`). Never read
  a file the extension wrote once: `ctx.file` waits for the expected content (Windows writes files empty first).
- `win`, `app` and the frames are guarded: once the step is over (budget used up, or reset) every use throws, so a step still running
  in the background cannot click into the next one.
- A chapter imports neither `lib.mjs` nor Playwright at the top level: `list-ids.mjs` imports every chapter under Vitest, without VS Code,
  to check the assertion targets (`src/test/unit/build/e2eAssertionCoverage.test.ts`). Reach them through `ctx.L` and `ctx.win`.
- After changing a check's labels or a chapter's steps, run `npm run generate:assertions` (`npm run affected` picks the coverage test).
- A step's `tour` (`do`, `expect`, optional `doc`: a `docs/` page) is its text in the Contoso tour: `npm run generate:tour` (`tour.mjs`)
  writes `scripts/screenshots/sample/TOUR.md` from the chapters' steps in their order (the smoke chapter left out, the side tours after
  the main chapters), with the image of each step's `capture` linked; `tour/intro.md` (the sample) and `tour/not-in-the-chain.md` (the
  hand-written tour's walks no step makes yet; a walk goes from there once steps do it) are kept by hand. After changing a step's title,
  tour text, order or image, run it: `src/test/unit/build/chainTour.test.ts` fails when `TOUR.md` is stale.
- A chapter's first steps should not depend on its editors or panels being open: after a restart VS Code starts with the workspace and
  settings of the last mark, and only the chapter's `editors` are reopened.

## Where the time goes

Every run measures where its time goes (`runner/timing.mjs`, on by default, locally and on CI).

**In the log.**
- Each line ends with ` @<seconds>` since the run started. A long gap between two lines is time nobody reported.
- `WARN  <step>: locator.waitFor hidden ran into its limit (8000 ms) after 8 s at <chapter line> -> <callee>`: a locator wait or a
  Playwright action (`innerText`, `click`...) waited its whole timeout. Usually a `.catch(() => {})` swallowed it, so the step passed
  and only lost time. Fix it where it says: wait only when there is something to wait for, or give the read a short timeout.
- At the end, `TIMING`: per chapter the step seconds by kind, then the top 15 time sinks. CI writes the same into the job's summary.

**The kinds** (each second of a step counts once, for the outermost wait):

| Kind | What |
|---|---|
| `launch` | a VS Code a step starts itself (ownWindow, `L.launch`) |
| `reload` | Developer: Reload Window and the wait until the tree is back |
| `pause` | a fixed pause (`waitForTimeout`, `ctx.pause`) outside a polling wait |
| `poll-ok`, `poll-timeout` | a polling wait (`ctx.waitFor`, `ctx.file`, a locator's `waitFor`, lib's `waitForToast`, `modal`, `quickItems`...) that ended in success, or ran to its limit. A `poll-timeout` is a "nothing happens" check or a miss |
| `settle` | `settle` and `expandPath`: the tree's quiet waits |
| `action`, `action-timeout` | Playwright actions and reads; `action-timeout`: one that waited its whole timeout |
| `csharp` | `csharpSettled`: the C# server loading the solution |
| `dotnet` | dotnet commands a step runs (`runIn`, `runAt`, `runWith`) |
| `rest` | none of these: node code, file reads |

The runner's own work between steps: `fixture` (the copy), `launch` (VS Code started), `stop`, `mark` (the commit after a step), `reset`
(after a failed step or a detour), `restart`, `restore`, `checkpoint`.

**The top sinks** list a call site's waits of one kind summed over the run: seconds, count, kind, the limit in ms, and where (the
chapter's line, then the helper that waited). `summary.json` has it all under `timing` (per step: `kinds`, `rest` and `sites`).

**Keeping it visible.** `src/test/unit/e2e/chainWaits.test.ts` counts raw `waitForTimeout` calls and swallowed waits
(`.waitFor(...).catch(() => {})`) per file of the chain and its helpers. Those counts may only go down. New code uses:
- a wait for the condition (`ctx.waitFor`, a locator's `waitFor`);
- `absentFor(ctx, present, ms)` from `steps-lib.mjs` for "nothing happens" (default `ABSENT_MS`, 2 s);
- `ctx.pause(ms, why)` for a pause with nothing to wait for.

## What happens on a failure

After every step that passes, the workspace is committed and tagged `after-<step>` (the workspace copy is a git repository), and the
user settings are copied to `.git/chain/after-<step>.settings.json`. When a step fails, or after a `detour`:

1. the window is calmed: Escape, a dialog answered with Cancel (or the like), debugging stopped, all editors closed without saving;
2. the processes the step started below VS Code are killed (dotnet run, watch, test hosts, terminal shells);
3. `git reset --hard` and `git clean -fd` to the last mark (not `-x`: `bin` and `obj` stay), the settings written back;
4. the chapter's `editors` are reopened, and the next step runs.

**A clean-up step** puts the sample back after a scene. It says where its scene began: `cleanup: '<step>'`, the ID of the scene's first
step (an earlier step of the same chapter). When it fails (or hangs):

- the workspace and settings go to the mark that scene step started from, the state the clean-up aims at, not to the clean-up's own
  start. That start still has what the clean-up should have removed: a failed 7.8 kept `Contoso.slnLaunch.user` and the "Startup"
  profile, and 7.41-7.44 failed after it;
- the processes started below VS Code since the scene's first step are killed;
- the `RESET` line says so (`RESET to after-7.2 (a clean-up: the state before 7.3)`), and the next reset goes back there too.

What a reset cannot do: build outputs (`bin`, `obj`) are not part of a mark, so a clean-up's "built again" or "restored" is left to the
steps after it; servers the step code started itself (feeds, proxies) are not below VS Code. Every step titled "Clean-up" names its
scene, except those that only close views (6.5, 7.16, 7.22) or stop such servers; the unit test (`chainRunner.test.ts`) checks the main
chapters. A detour and `cleanup` exclude each other.

A step that used up its budget while the window no longer answers (a hang), or a VS Code that closed or crashed, is a restart: VS Code
is stopped and killed with its process tree, the workspace reset to the last mark, VS Code started again with the mark's settings.

The failure's screenshot (Electron's own capture of the window when the page does not answer) and a copy of the window's logs are in
`CHAIN_OUT`.

VS Code is started with `MSBUILDDISABLENODEREUSE=1` so that no MSBuild node keeps files in `obj` open during a reset. On Windows the
reset is unverified until CI runs the chain there; when `git reset`/`clean` fails, the runner falls back to a restart.

## Checkpoints

At the end of each chapter the workspace is tagged `checkpoint-<id>`, and for a main chapter saved as a tarball (the workspace with its
`.git` and the settings, without `bin` and `obj`) in `CHAIN_CHECKPOINTS` as `checkpoint-<id>-<key>.tgz`. The key is a hash of the
scenario files of every chapter up to it, of the fixture and of the framework the copies get (`appFramework()`: `PW_TFM` or the SDK's), so a changed chapter or another framework never starts from a stale checkpoint. `START=N`
restores `checkpoint-<N-1>` from there; the first build after a restore rebuilds `bin` and `obj`.

## Captures

The screenshots and GIFs of the docs and the site come from the steps (1.9: they replaced `scripts/screenshots/capture.sh`, the
xdotool script with pixel positions that took them before, chapter by chapter; it was deleted with CM5). A step's image is a photograph of the state its assertions have just proved: it is taken only after `run` and every
`expect` passed (`runner/capture.mjs`, the pure rules in `runner/capture-rules.mjs`, tested by `src/test/unit/e2e/chainCapture.test.ts`).

```js
capture: {
    file: 'docs/images/context-menu.png',   // docs/images/ or site/assets/images/, .png or .gif
    crop: 'tree+editor',                     // named regions (element boxes, their union); default the whole window
    box: { x: 48, y: 36, width: 1130, height: 964 },   // or a fixed part of the window where no element box fits (not with crop)
    shows: async ctx => [{ name: 'the Add submenu', locator: ctx.win.locator('.context-view .monaco-menu').nth(1) }],
    allow: ['menu'],                         // overlays the image may show: toast, hover, menu, quickinput, dialog, debug
    panel: 'closed',                         // or 'open'; unchecked when left out
    volatile: async ctx => [locator],        // left out of the diff (download counts, durations, ports), not out of the image
    gif: { until: '2.6' },                   // a .gif: recorded from this step to the end of that one (default: this step only)
    scale: 480,                              // a .gif's width (default 960 for the whole window, full size for a crop)
}
```

| Mode | What a step with `capture` does | Writes |
|---|---|---|
| normal (CI, agents) | `<step>/pose` only: what `shows` names is visible, no overlay that `allow` does not name (toasts, hovers, the Solution Explorer's problems hint, menus, the quick input, dialogs, the debug toolbar), the panel as declared | nothing |
| `CAPTURE=compare` | the pose (also the window: 1600x1000), the image, the diff with the committed one | `<out>/capture/docs/images/...`, the list in `summary.json` |
| `CAPTURE=1` | the same; the committed image is replaced after the diff | `docs/images/`, `site/assets/images/` |

A failed pose fails the step in every run, CI too: a change that would spoil an image shows when it is made.

Before the pose is judged the runner moves the pointer off everything (`pointerAway` in `runner/capture.mjs`, as `pointer: 'away'`),
unless `allow` names a hover, a menu, the quick input or a dialog (the step put the pointer there on purpose). A hover the pointer left
behind is no longer a matter of where the step's last click was: on Windows CI one stayed even after the pointer moved, and Escape did
not close it (the focus was in a webview). `mouseAway` then closes it with a mousedown on the window's document, which VS Code's hover
service takes as a click outside the hover.

**A capture run** (both modes, Linux in Xvfb, as `capture.sh`): the window at 0,0 and 1600x1000 (`run.sh`'s screen), the extension
installed from a `.vsix` (no "Extension Development Host" in the title), the C# extension loaded, the side bar 423 px wide. Every chain
run uses `capture.sh`'s profile (`chainProfile` in `runner/session.mjs`: no minimap, a solid cursor, no git, `window.title`
`${rootName}`, no tips, test results not opened, `THEME`). The workspace is under `/tmp` (no home folder in any image): run it with
`TMPDIR` unset or `/tmp`.

```bash
CAPTURE=compare CHAPTERS=0 PW_DISPLAY=97 PW_BUDGET=40 ./run.sh chain/run.mjs
```

**The diff** (`magick compare -metric AE -fuzz 3%`, the `volatile` boxes painted black in both images first): `same` at or under 0.5%
of the pixels (the probe measured 0.02-0.31% for retakes of an unchanged view, 1-2% for a real change), `CHANGED` over it or at another
size, `NEW` without a committed image, `FAILED` when the step failed while its GIF was recorded. A GIF is compared by its first and its
last frame. The output ends with a `CAPTURES` list, `summary.json` has `capture.images` and `capture.changed`; a diff never fails the run,
it is the list a person looks at.

**`ctx.pose(options)`** arranges what an image shows, by locators instead of capture.sh's pixel positions: `pointer: 'away'` (off the
Solution Explorer first, so its rows get their mouseleave, then to 1000,900), `hover: locator`, `menu: { row, path, x }` (a tree row's
context menu opened on its name, or at window x `x` on the row's line, and left open, the pointer on each label of `path` so the submenu
opens), `panel: 'closed'` (by the
panel's own button), `sidebarWidth: n`, `toasts: 'clear'` (a notification the image does not show, such as the C# extension's hint in a
run without one).

**GIFs** are recorded with ffmpeg from the run's own X display (x11grab, 15 fps, no pointer: Playwright's input does not move the X
pointer), written as `capture.sh` did (8 fps, 960 px, 128 colours, bayer). While recording:

- every input call (click, press, type, fill, hover, drag, mouse click) is followed by capture.sh's pacing (its pacing.sh): the screen settles (small
  grabs of the display 0.1 s apart until three in a row are the same, at most 4 s), then 0.2 s; `keyboard.type` types 30 ms per key;
- `ctx.hold(s)` is a pause for the viewer (a result to read), always its full time, and nothing outside a recording;
- a `ctx.waitFor` or `ctx.file` that waits longer than 4 s (a build, a restore) is cut out of the GIF but for its last 0.2 s, so a
  step needs no code for it (capture.sh's `record_pause`).

A step with a GIF must reach its state by the visible path (menus, clicks, keys), not a command that skips what the viewer should see.

## Chapters 1 and 2 and their side tours (CM1)

`scenario/01-from-nothing.mjs` starts in an empty folder: the empty state, Create New Project... (a console project), Add New Item on
the solution. `scenario/02-solution-explorer.mjs` starts from a fresh Contoso (not checkpoint-1: its images show the sample) with the
C# extension, and carries the images of capture.sh's chapter 2 scenes: add-new-item-solution.png (2.3), new-project.gif (2.6),
context-menu.png (2.8), solution-explorer.gif (2.10), the site's hero.png (2.11), sync-namespaces.gif (2.13), show-all-files.gif
(2.16), drag-and-drop.gif (2.19), explorer-location.png (2.21). A scene that changed the sample has a setup step before its image and a
clean-up step after it, so later steps see the plain sample. The side tours `side/any-project-types.mjs`, `side/temporary-solution.mjs`
and `side/fsharp-order.mjs` take the images of a folder of their own. A release run of these:

```bash
CAPTURE=1 CHAPTERS=1-2,S-any-project-types,S-temporary-solution,S-fsharp-order PW_DISPLAY=97 PW_BUDGET=90 ./run.sh chain/run.mjs
```

`src/test/unit/build/docsImagesCaptured.test.ts` checks that every image of the README, the docs and the site has exactly one source:
one step's `capture.file` (the smoke chapter does not count).

The Solution Explorer's old checks (migration package P2) are side tours on a fresh Contoso without the C# extension, as the checks
ran, so they run in a lane of their own instead of lengthening chapter 2, which every lane waits for: `side/tree-review.mjs` (review
fixes, hover, the real X pointer's hover as a Linux step, trackActiveItem), `side/tree-basics.mjs` (Visual Studio basics, file nesting,
nested projects), `side/tree-port.mjs` (the ported tree basics and project menus, .slnx and .sln), `side/tree-menus.mjs` (the menus
audit, Dependencies, linked files), `side/tree-items.mjs` (Exclude/Include, Show All Files, the Explorer location) and
`side/tree-solutions.mjs` (the Configuration Manager and startup tabs follow Open Solution... to a second solution). A second VS Code
start of an old check is a **Developer: Reload Window** there (the state it checks is kept in the workspace's storage either way).

The start, odd paths and drag and drop checks (migration package P1) are side tours in two lanes: `start-and-paths` (with
`side/any-project-types.mjs` and `side/temporary-solution.mjs`, up to S-find) and `paths` (S-odd-paths, S-two-solutions,
S-global-json, S-sdk8; split off when the one lane ran past its 40 minutes on Linux):

- `side/templates.mjs` (S-templates): the template wizards on a fresh Contoso.
- `side/namespaces.mjs` (S-namespaces): namespaces that follow a move, with the C# extension.
- `side/drag-drop.mjs` (S-drag-drop): drag and drop, project rename, solution filters and the .sln grammar, on the .slnx and a .sln.
- `side/find.mjs` (S-find): how the extension finds and opens a solution.
- `side/odd-paths.mjs` (S-odd-paths): a workspace path with shell syntax, a quote, non-ASCII and glob characters.
- `side/two-solutions.mjs` (S-two-solutions): the C# language server follows the Solution Explorer between two solutions.
- `side/global-json.mjs` (S-global-json): New Project and Add New Item with a global.json pinning SDK 8.
- `side/sdk8.mjs` (S-sdk8): a folder that allows only SDK 8.

## Chapters 3 and 7 (CM2)

`scenario/03-building.mjs` and `scenario/07-run-and-debug.mjs` start from chapter 2's checkpoint (Contoso as the sample) with the C#
extension. Chapter 3 carries error-list.png (3.2), configuration-manager.gif (3.7), solution-filter.png (3.10), the site's solution.png
(3.11) and unload-reload.gif (3.15); chapter 7 startup-project.png (7.2), the site's startup.png (7.5), startup-projects.gif (7.7),
attach-to-process.gif (7.10), hot-reload.gif (7.13) and inline-values.png (7.15); the site's hotreload.gif came with CM3 (7.19, see
below). Chapter 7 starts Shop.Web for Attach to Process outside VS Code (port 5181) and stops it again; the
apps are net10.0 (netcoredbg cannot debug a .NET 11 app here). A release run of these:

```bash
CAPTURE=1 CHAIN_DOTNET_ROOT=<Microsoft's SDK> CHAPTERS=3,7 PW_DISPLAY=97 PW_BUDGET=60 ./run.sh chain/run.mjs
```

The old build checks (migration package P3) continue chapter 3 in parts after it, each moved in nearly as the check was:
`scenario/03b-error-list.mjs` (the rest of the Error List), `scenario/03c-solution-filters.mjs` (the rest of the solution filters, with the
C# server's side), `scenario/03d-configuration-manager.mjs` (the rest of the Configuration Manager), `scenario/03e-unload-language-server.mjs`
(an unloaded project gone for the C# server too), `scenario/03f-emit-generated.mjs` (`shinobi.build.emitGeneratedFiles` off),
`scenario/03g-configuration-grid.mjs` (the grid against `dotnet build`, on the .slnx and a .sln) and `scenario/03h-error-list-tasks.mjs`
(build tasks of your own in tasks.json count as builds for the Error List); chapter 10 goes on in `scenario/10b-external-changes.mjs`
(files, folders and Directory.Build.props changed outside VS Code). The side tour `side/configurations.mjs` (S-configurations) has
solution configurations, platforms and a project's frameworks on solutions of its own (a copy of `src/__fixtures__/configurations`); it
runs in its lane `configurations`. A side tour for a project whose evaluation fails (a global.json pinning a missing SDK, two starts with
`launch.env`) is planned as `side/failed-evaluation.mjs` (S-failed-evaluation), in the project feature's `chain` (where check-failed-evaluation.mjs is).

The run and debug checks (migration package P8) continue chapter 7 in `scenario/07b-status-bar.mjs` (the startup project in the status
bar, a class library as startup project), `scenario/07c-startup-tab.mjs` (Configure Startup Projects through the tab, shared profiles),
`scenario/07d-f5-web.mjs` (F5 on a web project with its launch profile) and `scenario/07e-attach.mjs` (Attach to Process). Their side
tours need other C# extensions or starts of their own, so they run in two lanes: `debug` (Microsoft's C# extension and the Open VSX one)
has `side/debug-console.mjs` (S-debug-console, where the console goes with vsdbg), `side/exceptions-vsdbg.mjs`
(S-exceptions-vsdbg, Exception Settings with vsdbg), `side/blazor.mjs` (S-blazor, Blazor WebAssembly debugging in the browser),
`side/startup-profiles.mjs` (S-startup-profiles, several startup projects; Linux only, as the old check), `side/inline-values.mjs`
(S-inline-values) and `side/dotnet-watch.mjs` (S-dotnet-watch, Hot Reload without the C# extension); vsdbg runs only in Microsoft's VS
Code (`CODE_EXECUTABLE`), so their Microsoft steps are NOT RUN on a local Code - OSS and get their evidence from CI on Linux and Windows.
`open-vsx-csharp` (only the Open VSX extension) has `side/debug-console-open-vsx.mjs` (S-debug-console-open-vsx, with #192's netcoredbg
steps), `side/exceptions-netcoredbg.mjs` (S-exceptions-netcoredbg) and `side/exceptions-chinese.mjs` (S-exceptions-chinese, the tab in
VS Code in Chinese, `launch.locale`). The steps of these side tours are in `helpers/p8-*.mjs`.

## Chapters 4 and 8 (CM3)

`scenario/04-nuget.mjs` and `scenario/08-web-and-data.mjs` start from chapter 2's checkpoint with the C# extension and nuget.org, each
with a HOME of its own (`launch: { ownHome: true }`, `ownHomeEnv` in `runner/fixtures.mjs`): VS Code, its terminals and the commands a
step runs (`homeEnv`/`runIn` in `steps-lib.mjs`) never read the user's NuGet.Config, so the NuGet manager lists nuget.org only; the
packages folder (`CHAIN_NUGET_PACKAGES`, default `/var/tmp/shinobi-chain-nuget-packages`) is shared by the runs. Chapter 4 carries dependencies.png (4.2), nuget.gif (4.3),
nuget-block-updates.png (4.4), the site's nuget.png (4.5), nuget-in-project-files.gif (4.7), the site's csproj.gif (4.8),
dotnet-tools.png (4.10), convert-cpm.gif (4.11) and central-packages.gif (4.14); chapter 8 publish.png (8.2), publish-container.png
(8.3), resx-editor.png (8.4), http-files.png (8.5, Shop.Api outside VS Code on port 5280), scaffolding.png (8.7), grpc.gif (8.8, the
proto file from github.com), entity-framework-add-migration.png (8.11), entity-framework.gif (8.12) and
entity-framework-update-database.png (8.13). The side tour `side/ef6.mjs` (fixture `entity-framework-6`, the folder Shop6) carries
entity-framework-6-enable-migrations.png. Chapter 7's 7.18-7.20 carry the site's hotreload.gif: the page in VS Code's own
browser beside Index.cshtml (Simple Browser: Show, which Code - OSS 1.138 opens in its integrated browser, a page of its own that the
steps read through Electron; on the desktop the command is not in the Command Palette: the step binds a key to it in the profile). The
versions nuget.org offers change, so the NuGet images change with them. A release run of these:

```bash
CAPTURE=1 CHAIN_DOTNET_ROOT=<Microsoft's SDK> CHAPTERS=4,7,8,S-ef6 PW_DISPLAY=97 PW_BUDGET=120 ./run.sh chain/run.mjs
```

The old Publish, scaffolding and Entity Framework checks (migration package P10) are moved in nearly as they were, each `check(...)` a
`rec` of its label (`helpers/p10.mjs`: the slug is made from the label, so a step declares, records and maps the same text):
`scenario/08c-publish.mjs` goes on with chapter 8 (8.35-8.45: folder profiles through the form, a profile made in Visual Studio, FTP,
Delete existing files only inside the solution's folder, Azure App Service against chapter 8's stand-in, which moved into
`helpers/p10.mjs`). The side tours each have a folder of their own, because the Entity Framework forms remember their choices per
solution in the workspace state: `side/entity-framework.mjs` (S-entity-framework: every EF Core form, dotnet-ef installed through the
question), `side/ef-library-startup.mjs` (S-ef-library-startup: a library as the startup project, #135), `side/reverse-engineer.mjs`
(S-reverse-engineer: Reverse Engineer from a SQLite database, Refresh from Database), `side/scaffolding.mjs` (S-scaffolding: every
scaffolder, Identity, a new DbContext with PostgreSQL and SQL Server, a net8.0 project, which needs the ASP.NET Core 8 runtime) and
`side/scaffolding-more.mjs` (S-scaffolding-more: Razor View, the minimal API endpoints, Razor Components); `side/ef6.mjs` goes on
with S-ef6.3-S-ef6.7 (Enable Migrations' Run, Add Migration, the script, a project with both Entity Frameworks).

The NuGet checks (migration package P4) continue chapter 4 in parts, each moved in nearly as the check was:

- `scenario/04c-nuget-more.mjs`: include prerelease, updates from the tree, transitive packages, NuGet in project files.
- `scenario/04d-nuget-manager.mjs`: the NuGet manager on Contoso with a .NET Framework project, other versions to consolidate and
  vulnerable packages.
- `scenario/04e-nuget-sources.mjs`: the Sources tab against local feeds and a machine-wide config (on Windows CI in Program Files).
- `scenario/04f-dotnet-tools.mjs`: Manage .NET Tools against a local feed that needs credentials.

Two side tours run in their own lane `nuget`:

- `side/feeds.mjs` (S-feeds): local feeds on the central packages fixture: Directory.Packages.props' hints, Block Updates, NuGet config
  offers, private feed icons.
- `side/advisories.mjs` (S-advisories): vulnerability data from a local feed on a solution shaped like Acme.

Central package management and company networks (migration package P5): `scenario/04b-cpm.mjs` goes on with chapter 4's conversion to
central package management. Its side tours run in two lanes:

- `cpm`: `side/cpm.mjs` (S-cpm), central package management on the central packages fixture.
- `company-networks`:
  - `side/proxy.mjs` (S-proxy): the NuGet manager behind a proxy that wants credentials.
  - `side/proxy-env.mjs` (S-proxy-env): the same with the proxy in VS Code's environment.
  - `side/offline.mjs` (S-offline): the window offline and feeds that hang, answer slowly or refuse.
  - `side/company-feeds.mjs` (S-company-feeds): company feeds and their credentials against local feeds.
  - `side/feeds-german.mjs` (S-feeds-german): VS Code and the .NET CLI in German.

## Chapters 5, 6 and 9 (CM4)

`scenario/05-project-settings.mjs`, `scenario/06-tests.mjs` and `scenario/09-refactorings.mjs` start from chapter 2's checkpoint with the
C# extension (6 and 9 with a HOME of their own). Chapter 5 carries project-properties.png (5.2), build-events.png (5.3), the site's
properties.png (5.4) and options.png (5.8): the Directory.Build.props and build events of those images are written by detour steps, so
the workspace is the plain sample again after each. Chapter 6 carries tests.png (6.2) and the site's tests.gif (6.4). Chapter 9 runs
Code Cleanup and the refactorings of the Ctrl+. menu on Contoso (the checks used the refactorings fixture, the images show Contoso):
code-cleanup.gif (9.3), change-signature.gif (9.5), extract-class.gif (9.7), extract-superclass.gif (9.9), extract-interface.gif
(9.11), pull-members-up.gif (9.13), move-type-to-namespace.gif (9.15), extract-partial.gif (9.17), push-members-down.gif (9.19),
use-base-type.gif (9.21), convert-abstract-class.gif (9.23) and the site's refactor.gif (9.25). Each GIF has a setup step before it
(the sample's C# files back, the scene's own version of a file, the file open with the cursor on the name) and is a detour itself. The
side tours `side/code-coverage.mjs` (fixture `code-coverage`, the folder Coverage) carry code-coverage.gif and the site's coverage.png,
`side/test-frameworks.mjs` (fixture `test-frameworks`) tests-missing-runtime.png: MSTestMtp gets net9.0, whose runtime is not installed
here (where it is, the step makes the built project ask for .NET 99.0, and the image would show that). A release run of these:

```bash
CAPTURE=1 CHAPTERS=5,6,9,S-code-coverage,S-test-frameworks PW_DISPLAY=97 PW_BUDGET=120 ./run.sh chain/run.mjs
```

The project settings checks (migration package P6) continue chapter 5 in parts, each moved in nearly as the check was. Chapter 5 runs in
a lane of its own (`5`).

- `scenario/05b-options.mjs`: the rest of the Options tab.
- `scenario/05c-project-properties.mjs`: the rest of Project Properties on Shop.Web.
- `scenario/05d-project-properties-more.mjs`: more projects (multi-target, WPF and others) in Project Properties.
- `scenario/05e-project-properties-fields.mjs`: every field of every page, on a solution written into the workspace.
- `scenario/05f-file-properties.mjs` and `scenario/05g-file-properties-more.mjs`: File Properties.
- `scenario/05h-resx-editor.mjs`: the resource editor, a large file included.

Once a Properties webview has the focus, Ctrl+Shift+P no longer reaches the workbench. `helpers/p6.mjs` (`unstick`, `command`,
`freshP6`) moves the focus to the side bar's pane header first.

## capture.sh's last scenes (CM5)

The scenes 1.7 and 1.8 added to capture.sh became steps of the chapters that reach their state, and capture.sh went (with its
`scenes.sh`, `pacing.sh` and `budgets.json`): chapter 3 error-list-status-bar.png (3.17, the item's tooltip) and the project platforms of
the Configuration Manager, configuration-manager-project-platform.png, -new-project-platform.png, -edit-project-platforms.png and
-edit-platforms.png (3.18-3.21, clean-up 3.22); chapter 4 a folder of packages as a source, nuget-local-folder.png and nuget-sources.png
(4.19-4.22: three packages packed from `fixtures/contoso-packages`'s icons, a nuget.config with `<clear />`); chapter 5 file-properties.png
(5.10, F4 on Labels.resx); chapter 7 exception-settings.png (7.21, the search and the ticked type; 7.22 unticks it, the choice is the
workspace's); chapter 8 publish-azure.png and publish-azure-published.png (8.17-8.19, against a stand-in for Azure Resource Manager and
Kudu and a stand-in `az`, whose addresses the chapter's `launch.env` gives VS Code: the port is fixed per run), scaffolding-list.png and
scaffolding-api-endpoints.png (8.20-8.22), openapi-add.png and openapi-connected-services.png (8.23-8.25, the catalog document served by
the run on Shop.Api's port 5280), service-reference-config.png (8.26-8.27), the three ef-reverse-engineer-*.png (8.28-8.31, a SQLite
database made with `node:sqlite`, efcpt installed for the repository) and dev-cert.gif (8.32-8.34, the https profile; chapter 8 has a
HOME of its own, so the certificate store is never the user's). Chapter 3's 3.7 keeps "Create new project platforms" ticked as 1.7 does
and 3.8 puts the project files back; 8.7 opens its scaffolder with Add.

The release run, every image of the README, the docs and the site:

```bash
CAPTURE=1 CHAIN_DOTNET_ROOT=<Microsoft's SDK> CHAPTERS=1-9,S-any-project-types,S-temporary-solution,S-fsharp-order,S-ef6,S-code-coverage,S-test-frameworks PW_DISPLAY=97 PW_BUDGET=300 ./run.sh chain/run.mjs
```

## The tour video

`site/assets/tour.mp4` (2-3 minutes, H.264 1280x800, no sound) shows the main workflow on Contoso, recorded by the chain like the GIFs, so
every release retakes it. `tour-video.mjs` lists its steps in the order of the video, each with a caption: Contoso open in the Solution
Explorer (2.1), a build with an error in the Error List (3.4) and the fix (3.5), a NuGet package installed from Browse (4.62), Run
Tests and the failure's peek (6.4), a breakpoint hit with the values inline (7.15), a Hot Reload of a page under dotnet watch (7.19),
Add Migration (8.12).

```bash
VIDEO=1 CHAIN_DOTNET_ROOT=<Microsoft's SDK> PW_DISPLAY=97 PW_BUDGET=100 ./run.sh chain/run.mjs
```

The run takes the chapters that hold the listed steps (2, 3, 4, 6, 7, 8; about 25 minutes) and runs every step of them as always; only
the listed ones are recorded (`runner/video.mjs`, with capture.mjs's recorder: x11grab of the run's display at 25 fps, the pacing after
each input, `ctx.hold`, and waits longer than 4 s cut but for their last 0.2 s). Each clip starts `before` seconds before its step
(default 0.5) and keeps the last view `after` seconds once the step's checks passed (default 1.5); a step whose clip should start
later or end earlier calls `ctx.cue(name)` there and its entry says `from: name` or `to: name` (3.4 and 3.5 start after closing the
last step's editors; 3.5 ends once the Error List is open, before its setting is switched). The clips are encoded alike (H.264, CRF 28, 25 fps) and joined in the list's order without encoding again. Like a capture
run it installs the extension from a `.vsix` and films the 1600x1000 window; not together with `CAPTURE` (one recording at a time).

It writes `site/assets/tour.mp4`, `tour.vtt` (a caption per step, the entry's `caption`), `tour.jpg` (the poster: the last frame of the
entry with `poster: true`) and the list of the steps with their start times in `site/index.html` (between its `tour-video steps`
markers). A run in which a listed step failed writes what it has below `<out>/video` only, and its `VIDEO` line names the missing clips.
The output ends with the video's length and size (aim: under 15 MB) and each clip's seconds. Watch it before committing: a hover left
open, a dialog over what the step shows or a long still view is fixed in the step (`ctx.pose`, a `hold`), not cut out of the video.
`src/test/unit/e2e/chainVideo.test.ts` checks the list against the chain's steps and the rules of `runner/video-rules.mjs`.

## Chapters 10 and 11, the Chinese and the C# extension side tours

`scenario/10-incidents.mjs` (from chapter 2's checkpoint) is what happens to a solution besides the work: Shop.Worker removed from the
solution and brought back by a git checkout of Contoso.slnx (10.1-10.2), a branch switch that changes Contoso.slnx (10.3: the workspace
copy is the runner's git repository; the step makes a branch of its own and is back on the runner's before it ends), Contoso.slnx
replaced by `sed -i`, by a temp file renamed over it, deleted and written again 0.4 s later (10.4), deleted for good and back (10.5),
.vscode/launch.json written from outside moving the startup mark (10.6) and a name wider than the view (10.7). It covers every assertion of
check-solution-file-replaced.mjs and check-long-name.mjs (both kept until the old checks go); the old check-watchers-paths.mjs's folders and .sln edits
(S-odd-paths.13-.18), check-attach-non-ascii.mjs, check-failed-evaluation.mjs and check-unload-language-server.mjs need a workspace or starts of their own.

`scenario/11-ui-sweep.mjs` (from chapter 2's checkpoint) opens every view once and looks at it the way check-accessibility.mjs and
check-ui-polish.mjs do: axe, Tab without a trap and with the focus shown, a dropdown by its keys, the tree's ARIA and keys, High Contrast
Dark and Light (11.2, 11.18), and lib-ui-polish.mjs's audit in four colour themes, the third-party Fili.VSCode2026 Dark installed into the
run's extensions folder (`launch.install`); 11.19 compares the views' button rows. ui-polish's other views follow on Contoso as detours
(11.20-11.25: .NET Tools, Configure Service Reference, Reverse Engineer, Endpoints Explorer, a .http response, the refactoring forms), and
11.26 compares their button rows too. `scenario/11b-review-fixes.mjs` goes on with check-review-fixes-webviews.mjs and
check-review-fixes-batch8.mjs (11.100-11.112, each a detour that writes what its old check's own copy of Contoso had; 11.104 reloads the
window on a broken Contoso.slnx and runs last).

`side/refactorings.mjs` (S-refactorings) starts from `fixture:refactorings` (Zoo.*) and runs the refactor-* checks one after another:
each check's first step closes the editors and puts the fixture back as at the start (`backToStart` in `helpers/p12.mjs`) with the
check's own extra files, then one step per part of the old check. `side/refactorings-unavailable.mjs` (S-refactorings-unavailable) and
`side/chinese-unavailable.mjs` (S-chinese-unavailable, in Chinese) start the extension from a copy without its refactoring assemblies
(`launch.extensionCopy: 'without-refactorings'`): the warning that the refactorings cannot run, its Report Issue, Ctrl+. with the
server's own entries only. Chapter 9 took check-code-cleanup.mjs (9.27-9.39),
check-refactorings-load.mjs (9.40), check-rename-symbol-file.mjs (9.41) and check-refactor-real-solution.mjs's Contoso part (9.42).

The language tours, one per language of `scripts/languages.js` (`side/chinese.mjs` S-chinese, `side/german.mjs` S-german, `side/spanish.mjs` S-spanish, `side/portuguese.mjs` S-portuguese), are one
tour (`language-tour.mjs`, `languageTour(code)`) that starts VS Code in that language (`launch.locale`: its language pack, for Chinese
MS-CEINTL.vscode-language-pack-zh-hans, in the run's extensions folder, VS Code started once to register it, `lib/language.mjs`) and walks
check-chinese.mjs's parts and the interface half of check-refactorings-chinese.mjs, the expected texts read from the language's files by
their keys (a text left English fails, except the language's `sameAsEnglish`). `PW_LANG_SHOTS=<folder>` keeps a screenshot of each screen
for a person who reads the language. A new language adds its file in `side/` and its tour to the `languages` lane (`i18nCoverage.test.ts`
checks both). `side/microsoft-csharp.mjs`
(S-microsoft-csharp) and `side/open-vsx-csharp.mjs` (S-open-vsx-csharp) are one tour (`csharp-tour.mjs`) with one C# extension each:
the solution loads, the Error List is live for open files (lib-error-list-live.mjs's first half), the enhanced refactorings load into the
server. Locally Microsoft's C# extension comes from `PW_MS_EXTENSIONS` (a folder with ms-dotnettools.csharp and its runtime extension)
or `~/.vscode/extensions`; debugging with vsdbg needs Microsoft's VS Code and stays in chapter 7 on CI. None of them has an image.

```bash
CHAPTERS=10,11,S-chinese,S-open-vsx-csharp PW_DISPLAY=97 PW_BUDGET=60 ./run.sh chain/run.mjs
PW_MS_EXTENSIONS=<folder> CHAPTERS=S-microsoft-csharp PW_DISPLAY=97 PW_BUDGET=30 ./run.sh chain/run.mjs
```

## Web requests and references (P9)

Package P9 moved its checks into side tours, one per fixture or window of the old checks (lift and shift: each part a step, each
`check()` a `ctx.record`; helpers in `helpers/p9.mjs`, among them the .http test server): `side/endpoints.mjs` (S-endpoints: .http
files and Endpoints Explorer on `fixture:endpoints`, check-http-client.mjs's first window and check-http-first-lens.mjs's solution round),
`side/http-no-solution.mjs` (S-http-no-solution: a folder without a solution, with the real REST Client installed for its hint) and
`side/http-no-dotnet.mjs` (S-http-no-dotnet: a folder without .NET, also the first-lens round there), `side/grpc.mjs` (S-grpc: each of
check-grpc.mjs's fresh copies is the side tour's start again, `backToStart`), `side/openapi.mjs` (S-openapi),
`side/service-references.mjs` (S-service-references) and `side/service-reference-config.mjs` (S-service-reference-config). The local
servers are started by each side tour's first step and stopped by its last.

## Tests and .NET Framework (P7)

Chapter 6 has three more parts after 6.1-6.5 (helpers in `helpers/p7.mjs`):

- `scenario/06b-test-explorer.mjs` (6.6-6.16): Run Test on single tests, Run Tests from the Solution Explorer, a double-click on a failed
  test, a project mapped to Release, xUnit v3 theory rows (Rows.Tests added to Contoso.slnx), a project that does not build, Cancel during
  a slow build, `shinobi.tests.discoverAfterBuild` on and off, Run All on test projects that are restored only (bin deleted, Reload
  Window). All detours but the first three.
- `scenario/06c-debug-tests.mjs` (6.20-6.29): Debug Test from the gutter, the Testing view and the Solution Explorer, Run Tests and
  Debug Tests on the solution, a folder and a file (6.20 writes Extra/ and More/ into Shop.Core.XUnit2Tests, 6.29 deletes them).
- `scenario/06d-run-settings.mjs` (6.40-6.44): a run settings file named by RunSettingsFilePath, on RunSettings/ added to Contoso.slnx
  (6.44 takes it out again).

`side/test-frameworks.mjs` (S-test-frameworks) also carries check-test-frameworks.mjs, check-test-explorer-project-changes.mjs and
check-test-build-props.mjs (the fixture copied into BuildProps/); `side/code-coverage.mjs` the rest of check-code-coverage.mjs.
`side/netfx.mjs` (S-netfx, `fixture:net-framework`) is the .NET Framework tour: the tree, Build and the NuGet manager on the .slnx and
the .sln, F5 under Mono (`only: linux`, `needs: mono`) and with the clr debugger (`only: windows`), net472 test projects and a
multi-targeted test project (helpers in `helpers/p7-netfx.mjs`). Its launch differs per system: Microsoft's C# extension on Windows
(`microsoftOnly`), Mono Debug on Linux (`monoDebug`). `side/netfx-no-mono.mjs` (S-netfx-no-mono) starts without Mono Debug and installs
it from Open VSX (Linux, `needs: mono, env:CODE_EXECUTABLE`). `side/netfx-mono-hidden.mjs` (S-netfx-mono-hidden) starts a VS Code whose PATH has
every folder with a `mono` swapped for links to the rest of it: both net472 test projects are listed and Run All says Mono is needed (n/a
on Windows).

## Editors of single files

`side/editorconfig.mjs` (S-editorconfig): the EditorConfig designer (#167) on a copy of `src/__fixtures__/test-solution` with an
`.editorconfig` of its own: the four tabs, a Whitespace checkbox, a Code Style value and severity, Undo, Visual Studio's naming rules
written on the first change, an Analyzers severity and Open in Text Editor. A new side tour, so it runs in the lane with `rest: true`.

## Packages of the migration (1.9): who edits what

The old checks move into the chain in packages P1-P12 (the migration plan, `docs/superpowers/plans/2026-12-25-chain-migration.md`
on branch `docs/2.0-chain-migration-plan`), each on its own branch `test/1.9-chain-p<N>-<name>` made from the integration branch
`test/1.9-chain`, which the package merges into itself at least once a day; the integrator merges the packages.

- **Frozen since P0** (2026-12-26): `steps-lib.mjs`, `runner/*`, `run.mjs`, `list-ids.mjs`, `status.mjs`, `port.mjs`, `lanes.mjs`. A
  package never edits them. It asks the integrator for a runner change (one small commit on `test/1.9-chain`, which every package then
  merges); a helper that two packages need moves into `steps-lib.mjs` in the integrator's merge. Until then a package keeps its helpers
  in `helpers/p<N>.mjs`.
- **A package owns** its new chapter parts `scenario/<NN><letter>-<name>.mjs`, its side tours `side/<name>.mjs` (starting from
  `fixture:<path>`), their coverage files (`coverage/<NN><letter>.json`, `coverage/side-<name>.json`) and `helpers/p<N>.mjs`. An existing
  chapter file is edited only by the chapter's owner (1: P1, 2: P2, 3 and 10: P3, 4: P4, 5: P6, 6: P7, 7: P8, 8: P10, 9 and 11: P12);
  another package adds a part instead (P1 `02b-moves.mjs`, P5 `04b-cpm.mjs`, P9 `08b-requests.mjs`).
- **Step numbers:** an owner goes on with its chapter's numbers; a guest part takes its range: `2.200-2.299` (P1), `4.200-4.299` (P5),
  `8.200-8.299` (P9). Never renumber, never reuse.
- **Generated files** (`assertions.json`, `scripts/screenshots/sample/TOUR.md`): never merged by hand; on a conflict take either side and
  run `npm run generate:assertions` / `npm run generate:tour`. Packages do not change the old checks.
- **Integrator only:** `features.json`, `budgets.json`, `src/test/e2e/README.md`, `kept-checks.json`, `macos-checks.txt`, `lanes.json`,
  `.github/workflows/*`, `docs/README.md`, `DEVELOPER.md`, `docs/roadmap.md`, `docs/history.md`, and every `git rm` of a check.
  `features.json` already names every planned chapter and side tour (`"chain"` per feature), so a new part or side tour needs no edit.
- **Running:** only through `~/.heavy.sh`, only the package's own chapter (`CHAPTERS=4`, restored from `checkpoint-2` when
  `CHAIN_CHECKPOINTS` has it) or side tours, with `UNTIL=<step>` while working on one step; never the whole chain. No CI dispatch: the
  integrator dispatches `test/1.9-chain` on Windows and posts the failing steps back.
- **Migrated** means `chain:status` says READY for the check: every ID mapped, every `step:` target passed in a Linux run (the package's
  `summary.json`, kept under `~/.cache/shinobi-agents/chain-evidence/<sha>-linux.json`) and in the integrator's Windows run of the same
  steps. A target asserts the same thing as the old assertion (the same file content, row, message), not just the feature.
- **An assertion the old check made only under a condition** (the certificate not trusted yet, #114's lock, one debugger of two) is,
  when the condition does not hold, `ctx.notApplicable('<slug>', '<why>')`, never `ctx.record('<slug>', true, ...)`: the result is NOT RUN
  with "n/a: <why>", so nobody reads it as proven. `chain:status` counts it like an `only` step's not-run (listed under "Relies on only
  or n/a" for review), and a check is READY only when each of its IDs passed for real on at least one system ("Never passed").
- **A product bug with an open GitHub issue** that makes an assertion fail (on one system or all): `ctx.knownIssue('<slug>', <issue>,
  '<why>')` beside its `ctx.record`, only on the systems it concerns (`if (process.platform === 'win32')`). A failed record is then XFAIL
  "#<issue> <why>: <detail>" (not passed, not failed: the run stays green, the summary and the CI report list it); a passed one stays a
  pass with "known issue #N did not show", so a fix shows. `chain:status` treats XFAIL like an `only` step's not-run: the ID needs a real
  pass on another system to count.
- **A whole step that fails on a system for such a bug** (F5 under the Open VSX debugger on macOS, #192): `knownIssue: { on: ['macos'],
  issue: 192, why: '<what fails>' }` on the step. There its failures, and what did not run because the step failed, are XFAIL "#<issue>
  <why>: <detail>"; passes stay passes; the runner still resets after the step. Elsewhere it changes nothing.
- **A bug of one kind of .NET, not of a system**: `when: () => <boolean>` on the step's `knownIssue` as well; the mark applies only where
  it says true. The bugs of a source-built .NET SDK 11 (a Linux distribution's package) use `lib/sdk.mjs`: dotnet watch of a net10 app
  (#132, `WATCH_SOURCE_BUILT` in `helpers/p8.mjs` on 7.13, 7.18, 7.19 and the S-dotnet-watch steps that run the app) and the language
  server's source generators on net11 (#221, `generatorsNotLoaded221` in 3.23, 3.25 and 3.27). With Microsoft's SDK those steps count for real.

## Migrating a check: chain:status and chain:port

A check is migrated, and deleted, when every one of its IDs in `assertions.json` has a target in `coverage/*.json` and every `step:`
target passed in a chain run on Linux and on Windows (the migration plan, section 2). Two commands from the repository root:

```bash
npm run chain:status -- --linux <summary.json> --windows <summary.json>   # per check: IDs, mapped, passed on Linux, on Windows, READY
npm run chain:status -- --linux a.json --linux b.json --windows c.json --check drag-drop   # one check: each ID, its targets, what did not pass
npm run chain:status -- ... --ready      # only the names of the ready checks;  --json: everything as JSON
npm run chain:port -- check-x.mjs --chapter S-x --first 1 --out chain/side/x.mjs --coverage chain/coverage/side-x.json
```

`chain:status` (`status.mjs`) reads `summary.json` files (a local `CHAIN_OUT`, or the CI artifacts `chain-<os>`); `--linux` and
`--windows` may repeat (the lanes of one run): an assertion counts as passed on a system when any of its files passed it. `unit:` and
`dropped:` targets count as passed, `dup:` follows its ID, `step:<step>` needs every result of that step. A `not-run` of a step marked
`only: [os]` (detail `only linux`) counts as passed, and the ID is listed under "Relies on only": it counts only where the old check
skipped on that system too, which the integrator checks; a `needs` that was missing does not count.

`chain:port` (`port.mjs`) writes the skeleton of a lift and shift (not runnable as it is; the fallback that keeps the schedule): a step
per `part(...)` of the check (and a first one for the assertions outside the parts), each with the part's code as its `run`, every
`check(label, ok, detail)` turned into `ctx.record('<slug>', ok, detail)` and the step's `expect: recorded([...])`; a wrapper's call
(`checkEventually`, `verify`) gets a TODO comment with its slug. The check's setup outside the parts is copied into the header as
comments: it goes into the chapter's `from` and `launch` or a setup step. `--coverage` merges the entries (each ID exactly as
`assertions.json` has it, `#2` repeats and wrapper calls included) into a coverage file without overwriting a key already there; the TODO
list on stderr names the wrapper calls and the labels with `${...}` (one slug for every value of a loop: `ctx.record` ANDs the calls of
a slug, so check that the step covers every value). `--first` is the first step number (a guest part's reserved range, e.g. 200),
`--from` the chapter's start (default `contoso`), without `--out` the module goes to stdout.

## The smoke chapter

`scenario/00-smoke.mjs` is the runner's own check on Contoso (`scripts/screenshots/sample`): the tree shows the solution and its
projects, Build Solution builds them. With `CHAIN_SELFTEST=1` step 0.4 changes the workspace (a new file, a changed tracked file, an
unsaved editor, a process in a terminal) and fails on purpose; 0.5 checks that the reset undid all of it. Step 0.6 hangs the renderer;
0.7 checks that the restarted VS Code shows the solution. Expected: exit 1, exactly two failures (`0.4/fails-on-purpose` and
`0.6/run`, the budget used up), one `RESET` that kills the terminal's shell and the sleeper, one `RESTART`, and every assertion of
0.5 and 0.7 passing.

CM0's captures moved to the chapters that own their images: 0.8 (project-properties.png) to chapter 5 (5.2), 0.9-0.11
(context-menu.png, solution-explorer.gif) to chapter 2 (2.8-2.10).
