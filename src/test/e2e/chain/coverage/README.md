# Coverage maps: where each old assertion went

The old checks (`src/test/e2e/check-*.mjs`) are deleted chapter by chapter once the chain covers them (1.9 plan, section 2). Before a
check goes, every one of its assertions gets a target here, so that nothing a check tested is lost on the way.

## The IDs

`../assertions.json` lists every assertion of the old checks and of their shared helpers (`lib*.mjs`, `*-lib.mjs`). An ID is
`<check>:<label>`:

- `<check>` is the file name without `check-` and `.mjs`: `drag-drop` for `check-drag-drop.mjs`, `lib-refactor` for `lib-refactor.mjs`.
- `<label>` is the first argument of `check(...)` as written: a string's text; a template literal's text with its `${...}` kept
  (`` check(`[${format}] the tab opens`, ...) `` is `configuration-grid:[${format}] the tab opens`); any other expression's source
  (a ternary stays a ternary). Runs of white space are one space.
- A label used again in the same file gets `#2`, `#3` in source order.
- A wrapper (a function that passes its parameter on as the label of `check`)
  counts where it is called, with the label given there.

`npm run generate:assertions` rewrites `assertions.json` from the files. It keeps the entries of deleted checks as they were (frozen),
so their IDs stay until each has a target. Run it whenever a check's labels change (also after a merge that brought such a change);
`src/test/unit/build/e2eAssertionCoverage.test.ts` fails while the inventory is stale.

An ID stands for the `check(...)` call in the source, not for one run of it: a call in a loop (`[${format}]` over `.slnx` and `.sln`,
`${theme}` over the themes) is one ID, and its target must cover every value the loop gives it (a list of targets where one is not
enough).

## The maps

One file per chapter, chapter part or side tour, named after it: `01.json`, `02.json`, ..., `04b.json` (the part `scenario/04b-*.mjs`),
`side-chinese.json` (the side tour `side/chinese.mjs`), so that two chapter agents never edit
the same file. Each maps old IDs to a target, or to a list of targets:

```json
{
  "drag-drop:Pages is the drop target": "step:2.4/drop-target",
  "project-rename:${format}: the five references follow": ["step:2.7/references-follow", "step:2.17/references-follow"],
  "nuget-manager:the version box keeps its value": "unit:src/test/unit/webview/nuget-view/VersionBox.test.tsx::keeps the typed version"
}
```

| Target | Meaning | Checked |
|---|---|---|
| `step:<step>/<slug>` | an assertion of a chain step (or `<step>/run`: the step ran through; `<step>/capture`: its image was written) | `list-ids.mjs` prints it |
| `step:<step>` | the step as a whole | `list-ids.mjs` prints the step |
| `unit:<file>::<test name>` | a unit test reaches it: it moves to a unit test (Vitest), not into the chain (unit test first) | the file exists and has a test of that title, or of that full name (describe titles and title, separated by spaces) |
| `dup:<old ID>` | the same assertion as another old one (which has its own target) | the other ID is in `assertions.json` |
| `dropped:<reason>` | not kept; only with the user's OK, and listed in the PR | a reason is given |

The test also fails when a key is no ID of `assertions.json` (a label changed after the mapping: map the new ID) and when an ID is mapped
in two files.
