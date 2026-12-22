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
| `CHAPTERS=2-4,S-chinese` | which chapters, in that order (default: every main chapter from 1; chapter 0 only when asked or when it is the only one) |
| `START=3` | from chapter 3 on: restores `checkpoint-2` from `CHAIN_CHECKPOINTS`, or runs chapters 1-2 first when no tarball is saved |
| `CAPTURE=1` | steps with `capture` write their image below `CHAIN_CAPTURE_DIR` (default `<out>/capture`); nothing goes to `docs/images` yet |
| `BUDGET_SCALE=2` | multiplies every step's budget (a slow machine) |
| `CHAIN_SELFTEST=1` | the smoke chapter's step that fails on purpose (0.4) and the one that hangs the window (0.6) |
| `CHAIN_CHECKPOINTS` | where checkpoint tarballs are kept (default `<tmp>/shinobi-chain-checkpoints`) |
| `CHAIN_OUT` | where `summary.json`, failure screenshots and logs go (default a new `<tmp>/shinobi-chain-out-*`) |
| `CHAIN_SCENARIO_DIR` | another folder with `scenario/` and `side/` (the runner's own tests of `START=`) |

The output has one line per event: `CHAPTER`, `STEP`, `PASS`/`FAIL`/`NOT RUN` per assertion, `RESET`, `RESTART`, `RESTORE`,
`CHECKPOINT`, then `SUMMARY` and the path of `summary.json` (step, assertion, result, seconds, detail, screenshot). The exit code is 1
when any assertion failed or the run stopped.

## Writing a chapter

One file per chapter, `scenario/NN-name.mjs` (a chapter may be split into `02a-`, `02b-`: the runner joins them in file order). The
module shape is checked by `runner/scenario.mjs` (and its jest test, `src/test/unit/e2e/chainRunner.test.ts`) before anything starts:

```js
export default {
    id: 2, title: 'Solution Explorer',
    from: 'checkpoint-1',          // 'empty', 'contoso' (a fresh workspace) or the checkpoint of an earlier chapter
    leaves: 'Contoso built, Debug|Any CPU, no CPM',   // what the next chapter may rely on
    launch: { csharp: true },      // optional: launch()'s options (lib.mjs); a chapter with other options restarts VS Code
    editors: ['src/Shop.Core/Order.cs'],              // optional: reopened after a reset
    steps: [{
        id: '2.4', title: 'Show All Files shows excluded files', budget: 60,       // seconds
        tour: { do: 'Click **Show All Files**.', expect: 'Old/Old.cs appears greyed.', doc: 'docs/solution-explorer.md#show-all-files' },
        run: async ctx => { /* ... */ },
        expect: [{ id: '2.4/excluded-greyed', check: async ctx => ({ ok: true, detail: '...' }) }],
        capture: { file: 'docs/images/show-all-files.png', crop: 'tree' },        // optional
        detour: false,             // true: the workspace goes back to the mark before this step afterwards
    }],
};
```

- IDs: steps `<chapter>.<n>`, side tours `S-<name>.<n>`, assertions `<step>/<slug>`. Never renumber; a deleted ID is not reused.
  The slugs `run` and `capture` belong to the runner (`2.4/run`: the step ran through within its budget).
- `ctx` (see `runner/steps.mjs`): `win`, `app`, `tree()` (the Solution Explorer frame), `ws`, `at(...path)` (a path in the
  workspace), `L` (`lib.mjs`), `state` (shared by the chapter's steps), `note(text)`, `waitFor(condition, seconds)` and
  `file(path, expected, seconds)`.
- Never sleep a fixed time and then assert: wait for the condition with a deadline (`ctx.waitFor`, a locator's `waitFor`). Never read
  a file the extension wrote once: `ctx.file` waits for the expected content (Windows writes files empty first).
- `win`, `app` and the frames are guarded: once the step is over (budget used up, or reset) every use throws, so a step still running
  in the background cannot click into the next one.
- A chapter imports neither `lib.mjs` nor Playwright at the top level: `list-ids.mjs` imports every chapter under jest, without VS Code,
  to check the assertion targets (`src/test/unit/build/e2eAssertionCoverage.test.ts`). Reach them through `ctx.L` and `ctx.win`.
- After changing a check's labels or a chapter's steps, run `npm run generate:assertions` (`npm run affected` picks the coverage test).
- A chapter's first steps should not depend on its editors or panels being open: after a restart VS Code starts with the workspace and
  settings of the last mark, and only the chapter's `editors` are reopened.

## What happens on a failure

After every step that passes, the workspace is committed and tagged `after-<step>` (the workspace copy is a git repository), and the
user settings are copied to `.git/chain/after-<step>.settings.json`. When a step fails, or after a `detour`:

1. the window is calmed: Escape, a dialog answered with Cancel (or the like), debugging stopped, all editors closed without saving;
2. the processes the step started below VS Code are killed (dotnet run, watch, test hosts, terminal shells);
3. `git reset --hard` and `git clean -fd` to the last mark (not `-x`: `bin` and `obj` stay), the settings written back;
4. the chapter's `editors` are reopened, and the next step runs.

A step that used up its budget while the window no longer answers (a hang), or a VS Code that closed or crashed, is a restart: VS Code
is stopped and killed with its process tree, the workspace reset to the last mark, VS Code started again with the mark's settings.

The failure's screenshot (Electron's own capture of the window when the page does not answer) and a copy of the window's logs are in
`CHAIN_OUT`.

VS Code is started with `MSBUILDDISABLENODEREUSE=1` so that no MSBuild node keeps files in `obj` open during a reset. On Windows the
reset is unverified until CI runs the chain there; when `git reset`/`clean` fails, the runner falls back to a restart.

## Checkpoints

At the end of each chapter the workspace is tagged `checkpoint-<id>`, and for a main chapter saved as a tarball (the workspace with its
`.git` and the settings, without `bin` and `obj`) in `CHAIN_CHECKPOINTS` as `checkpoint-<id>-<key>.tgz`. The key is a hash of the
scenario files of every chapter up to it and of the fixture, so a changed chapter never starts from a stale checkpoint. `START=N`
restores `checkpoint-<N-1>` from there; the first build after a restore rebuilds `bin` and `obj`.

## The smoke chapter

`scenario/00-smoke.mjs` is the runner's own check on Contoso (`scripts/screenshots/sample`): the tree shows the solution and its
projects, Build Solution builds them. With `CHAIN_SELFTEST=1` step 0.4 changes the workspace (a new file, a changed tracked file, an
unsaved editor, a process in a terminal) and fails on purpose; 0.5 checks that the reset undid all of it. Step 0.6 hangs the renderer;
0.7 checks that the restarted VS Code shows the solution. Expected: exit 1, exactly two failures (`0.4/fails-on-purpose` and
`0.6/run`, the budget used up), one `RESET` that kills the terminal's shell and the sleeper, one `RESTART`, and every assertion of
0.5 and 0.7 passing.
