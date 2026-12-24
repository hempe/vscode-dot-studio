# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

VS Code extension providing a Visual Studio–style Solution Explorer (.sln and .slnx), NuGet package manager UI, and project/file operations for .NET. Needs a C# extension (`ms-dotnettools.csharp` or `muhammad-sammy.csharp`) for the `coreclr` debugger and C# rename; `package.json` can't require one of two, so `services/csharpExtensionCheck.ts` warns at activation if neither is installed. Activates on `workspaceContains:*.sln`.

## Commands

```bash
npm run build:dev        # webpack dev build (default VS Code build task)
npm run watch            # webpack watch
npm run build            # production build (used by vscode:prepublish)
npm run compile:extension  # build only the extension host bundle
npm run compile:webview    # build only the React webview bundles
npm run typecheck        # tsc --noEmit
npm run lint             # ESLint: no floating promises (write `void` when meant), hooks rules
npm test                 # jest (all tests)
npm run test:fast        # jest without the tests that run dotnet/MSBuild (*.dotnet.test.ts, *.msbuild.test.ts, withDotnet)
npm run affected origin/1.6  # the jest files and Playwright checks this branch's diff needs (features.json; -- --fast, -- --files a.ts)
npx jest path/to/file.test.ts          # single test file
npx jest -t "test name substring"      # single test by name
```

Tests live both next to sources (`*.spec.ts`) and under `src/test/unit/**` (`*.test.ts(x)`); Jest picks up both. Environment is `jsdom` for all tests. `jest.setup.js` mocks `acquireVsCodeApi` and silences `console.log/debug/info`. Extension-host tests mock `vscode` per file via `jest.mock('vscode', ...)` (no shared `__mocks__`). Fixture solutions are in `src/__fixtures__/`. The Playwright checks that drive the real VS Code are in `src/test/e2e/` (`check-*.mjs`, run with its `run.sh`, see its README); Jest, tsc and ESLint leave them alone.

TypeScript is `strict` with `noUnusedLocals`/`noUnusedParameters`, and webpack builds use `noEmitOnError` — unused variables break the build. `npm run build:dev` builds two configurations; judge it by its exit code, not by grepping for "compiled successfully" (the extension half can succeed while the webview half fails). Webview code runs in a browser: it must not reach `vscode` or Node modules, not even through shared files like `core/logger.ts`; `src/test/unit/build/webviewBundle.test.ts` builds the webview bundles to catch that.

### Running VS Code or Electron (agents and scripts)

Never start VS Code, Code - OSS or another Electron app on the user's desktop: a window pops up on their screen and a `code` command hands the folder to their running instance. Real-editor runs (screenshots, measurements, `@vscode/test-electron`, Playwright) go in their own Xvfb display with `DISPLAY` set explicitly for every launch (`scripts/screenshots/capture.sh` uses `:97`; take another free number such as `:93` when two runs overlap), `WAYLAND_DISPLAY` unset, their own `--user-data-dir` and `--extensions-dir` in `/tmp`, and a copy of the fixture in `/tmp` (not `src/__fixtures__`). Check with `/proc/<pid>/environ` that `DISPLAY` is not `:0.0`, and kill what you started when done.

## Architecture

Two separate webpack bundles (see `webpack.config.js`):
- **extension** (`target: node`, entry `src/extension.ts` → `out/extension.js`)
- **webview** (`target: web`, React, entries `src/webview/solution-view/index.tsx` and `src/webview/nuget-view/index.tsx` → `out/webview/<name>/`), compiled with `src/webview/tsconfig.json`. Webview code must not import `vscode` or Node modules.

The extension bundle is split: activation loads only `out/extension.js` (tree, solution model, build/F5, command registration); rarely used features are webpack chunks in `out/chunks/` loaded by `import()` on first use. Reach them through the loaders in `src/features/loaders.ts` (which hand them the extension's context as an argument, `FeatureContext`, never through static fields), never through a static import from startup code; register commands and providers at activation with stand-ins that load the code on the call. `src/test/unit/build/webviewBundle.test.ts` fails when a listed feature lands in `extension.js` (add new ones to `src/test/unit/build/lazyFeatures.ts`); `.vscodeignore` packs `out/chunks/*.js`. Activation is only where .NET is (no `onStartupFinished`); see DEVELOPER.md, "Code loaded per feature".

### Extension host

- `src/extension.ts` registers the Solution Explorer webview view provider (twice: sidebar and secondary-sidebar, selected via `shinobi.solutionExplorer.location`) and the providers; its parts are in `src/activation/`: `state.ts` (the state stores, set up once), `startup.ts` (what makes the Startup configuration stale, the startup status bar), `nuget.ts` (the NuGet custom editor `*.nuget` / `shinobi.nugetPackageManager`, NuGet in project files, the newer versions under Dependencies > Packages), `watchers.ts` (file watchers for `*.sln*`, project files, `launchSettings.json`, `Directory.*.props`, handlers with their dependencies handed in), `solutionExplorerLocation.ts`, `logging.ts`, and `contributions/` (the features' commands, one file per feature, registered in one loop: a new command goes there, not into `extension.ts`, with its declaration (title, category, icon) in the feature's `*.manifest.ts`; `npm run generate:manifest` writes `package.json`'s commands and their English titles in `package.nls.json` from those, a test fails when they are out of sync). `src/test/unit/activation/activate.test.ts` runs `activate()` with a fake VS Code.
- `SolutionService` owns the single active `Solution` (`discoverAndInitializeSolution`, `getActiveSolution`, `dispose`): a static front of `SolutionService.current`, a `SolutionSession` (`services/solution/solutionSession.ts`) that holds the state (the opening queue, a temporary solution, a solution closed because its file was deleted); a test can make its own session.
- `core/Solution.ts` is the in-memory solution model: parses the solution file, holds `Project` instances (`core/Project.ts`), watches its files, and fires `onDidChange` (also when the startup project changes). The startup project has one owner, `services/debug/startupState.ts`: it caches what `.vscode/launch.json` and `tasks.json` say (watched), is read back after every write of `DebugConfigService`, and `startupState.invalidate(reason)` is how a change elsewhere (solution configuration, unloaded projects, settings) gets the Startup configuration written again; read the startup project there, not from the files. All solution-file mutations (add/remove projects, solution folders, solution items) go through it.
- `src/handlers/` abstracts the solution file format: `createSolutionFileHandler(path)` returns `SolutionFileHandler` (.sln, via `parsers/solutionFileParser.ts`) or `SolutionXFileHandler` (.slnx, via `parsers/solutionXFileParser.ts`) implementing `ISolutionFileHandler` (read/write/parse → `SolutionFile`, and `editor`). Every solution-file edit goes through the handler's `ISolutionEditor` (`handlers/ISolutionEditor.ts`: add/remove/rename/move folders, solution items and projects, rename a project; text in, text out, no `isSlnx` branch in the callers): `handlers/SlnEditor.ts` composes the .sln line edits of `parsers/solutionFileEditor.ts`, `handlers/SlnxEditor.ts` calls `parsers/solutionXFileEditor.ts` (text edits that preserve formatting; .slnx folders are flat, with hierarchy encoded in `Name="/a/b/"`, and items without an `Id` get deterministic GUIDs derived from their path). `core/solutionFolderEditor.ts` decides what may be done (names, a folder into itself) and calls the editor; `src/test/unit/handlers/solutionEditor.contract.test.ts` makes each edit on both formats of one fixture and compares the results.
- `services/solution/solutionTreeService.ts` converts the `Solution` model into `ProjectNode` trees for the UI; the nodes and marks features add (test projects, Aspire, Connected Services/gRPC, packages, analyzers) come from `TreeNodeContributor`s registered in `activation/contributions/treeNodes.ts` (`core/Project.ts` imports none of those features); `solution/fileNesting.ts` applies VS-style file nesting; `solution/solutionExpansionService.ts` persists expanded nodes.
- `services/solution/solutionActionService.ts` routes context-menu actions to `services/solution/actions/` (files and clipboard, solution file edits, renames, references, drag and drop, multi-select; build/rebuild/clean stay in the router). dotnet CLI commands for these run in VS Code terminals; NuGet services under `services/nuget/` use `child_process.exec` and the NuGet V3 API (`nugetV3Service.ts`, cached with `core/persistentCache.ts`).
- Logging: use `logger('Name')` from `core/logger.ts` (webview has its own in `webview/shared/logger.ts`).
- Import directions are checked by `src/test/unit/build/dependencyRules.test.ts` (webview ↛ host/vscode/Node/other webviews, host ↛ webview code, `types/` ↛ implementation, services/core ↛ panels, `core/` and `services/shared/` ↛ feature services, startup code ↛ lazy features). Today's violations are in `dependencyRules.baseline.json`, which may only shrink: never add a line, fix the import.
- `features.json` maps every file under `src/`, jest test and Playwright check to a feature (`core` for the model and shared code); `featureMap.test.ts` fails on a new file outside it, so put new files into their feature's globs. `npm run affected` uses it to pick tests (DEVELOPER.md, "Which tests a change needs").

### Webview ⇄ extension messaging

Each webview has one contract file in `src/types/`: a union of what its page sends, a union of what it is sent (discriminated by `type`), and the schema of the first:
- Solution Explorer: `types/commands/backend.ts` (`SolutionBackendCmd`, `solutionBackendSchema`; the `projectAction` sub-actions and their schema in `commands/project-action.ts`) and `types/commands/ui.ts` (`SolutionUiCmd`); sent with `sendToSolutionBackend` (`webview/shared/backend.ts`) and `sendToSolutionUi` (`providers/post.ts`).
- NuGet manager: `types/nugetManager.ts` (`NuGetBackendCmd`, `NuGetUiCmd`, `nugetBackendSchema`); `sendToNuGetBackend` / `sendToNuGetUi`.
- The tabs, the Error List and the resource editor: `types/<feature>.ts` (`XRequest`, `XMessage`, `xRequests`), e.g. `types/publish.ts`, `types/efForm.ts`.

What a page sends is checked where it arrives: the schema (`types/messageSchema.ts`, `MessageSchema<XRequest>`, an entry per type and a check per field, both compile errors when missing) drops an unknown type or a field of the wrong kind with a log line, so a handler never sees one. The tabs pass it to `PanelHost.onRequest(schema, handle)`, the others wrap their listener in `receive(schema, ...)`. Providers switch on `type` with `default: assertNever(message, ...)`, so a type without a case does not compile. Pages receive through `useHostMessages<XMessage>({...})` (`webview/shared/useHostMessages.ts`), which needs a handler for every type. HTML shells are in `providers/views/`. When adding a message, add it to the union, the schema and both sides; the contract tests (`src/test/unit/helpers/contractTest.ts`: `contractTest` for the two providers, `requestContract` and `pageContract` in each page's App test) take one message of every type.

The editor tabs (`providers/*Panel.ts`: Properties, Publish, Options, the wizards, ...) are built on `providers/panelHost.ts`: `PanelHost` makes the tab in the form shell (`views/PanelWebview.ts`), answers its requests (`onRequest`; a failure is shown on the page) and disposes what is `register`ed when the tab closes; `OpenPanels` keeps one tab per key, `followActiveSolution` follows Open Solution. `panelHost.test.ts` fails when a panel makes its tab by hand.

### Solution Explorer context menus

Context menus are native VS Code menus (`webview/context`), not rendered by React. `src/core/contextMenus.ts` is the single source: commands (`shinobi.solutionExplorer.<action>`), per-node-type menus, and key bindings. After editing it run `npm run generate:menus` to rewrite the matching `package.json` contributions and the menu reference `docs/context-menus.md` (unit tests fail if either is out of sync). Every command needs a `description`, which is what the reference shows. Tree rows carry `data-vscode-context` (`nodeType`, `nodeId`); `providers/nativeContextMenu.ts` registers the commands and routes them to `SolutionWebviewProvider.runNodeAction`. Key bindings get no node argument and act on the focused node, which the webview reports via `treeFocusChanged` (also sets the `shinobi.solutionExplorer.focusedNodeType` context key; empty while renaming so keys reach the input). Rename is handed back to the webview with `startRename`.

### Documentation

User documentation is in `docs/` (index: `docs/README.md`), one page per area. `README.md` is the store page (features with screenshots from `docs/images/`, captured by `scripts/screenshots/capture.sh`, links into `docs/`); the roadmap is `docs/roadmap.md`, finished work moves to `docs/history.md`; bugs (label `bug`, the only list of known bugs) and small improvements are GitHub issues, how to build and run is `DEVELOPER.md`, and how to release (version from the GitHub Release tag, the store accounts and tokens) is `RELEASING.md`. The README must stay a store page: features and how to use them, no roadmap or contributor material (those go in `DEVELOPER.md` and `docs/`). A change a user can notice updates its page in the same commit (`docs/context-menus.md` is generated, see above; tests check that `docs/keyboard-shortcuts.md` lists every key binding and `docs/settings.md` every setting in `package.json`). `docs/manual-testing.md` lists only checks still to do in VS Code by a person; delete an entry once a Playwright check covers it or the user confirms it (never tick it, and never delete one on your own judgement).

### Translations (keep them in step)

The extension speaks German (`de`), Brazilian Portuguese (`pt-br`) and Simplified Chinese (`zh-cn`) when VS Code does; English is the source, and `scripts/languages.js` lists the languages (tests and `check-language.mjs` take them from there). **Every new or changed user-visible text gets its entry in every language in the same commit**, like documentation. A test (`src/test/unit/core/i18nCoverage.test.ts`) fails when one is missing, or its placeholders or ending "..." differ from the English. German and Brazilian Portuguese follow Visual Studio's UI in that language (`docs/superpowers/notes/de-glossary.md`, `pt-br-glossary.md`). The files are sorted by key (fewer merge conflicts): put a new key in its place or run `npm run sort:l10n` (`l10nSorted.test.ts` checks; `generate:menus` keeps `package.nls.json` sorted). Two files per language, by where the text is shown:
- **Manifest** (`package.json`: command titles, settings, enum labels, views): write `"%key%"` and add the key to `package.nls.json` and each `package.nls.<language>.json` (`command.<id>.title`, `config.<setting>.markdownDescription`). `npm run generate:menus` and `npm run generate:manifest` write the keys (English) of the generated commands and menus; the translations are added by hand.
- **Extension host** (messages, quick picks, prompts, progress titles, dialog labels): `t('English text {0}', arg)` from `core/i18n.ts`; the English text is the key, add it to `l10n/bundle.l10n.json` (same text) and each `l10n/bundle.l10n.<language>.json`. Wrap whole sentences with arguments, not fragments; a plural is two keys (`'{0} place'` / `'{0} places'`).
- **Webviews** (React): `t(...)` from `webview/shared/i18n.ts` (the webview must not import `core/i18n`); the keys go into the same `l10n/bundle.l10n*.json` as the extension host's: the HTML shells put the bundle of VS Code's language into the page (`webviewL10n()` in `core/i18n.ts`). A count is two keys: `t(n === 1 ? '{0} error' : '{0} errors', n)`.

The C# server's own messages (refusals, summaries from `server-extension`) stay English. Words that are code (`override`, `abstract`, type and file names) are not translated.

### Node IDs

Tree nodes are identified by `NodeIdString` (branded string, `src/types/nodeId.ts`). `services/solution/nodeIdService.ts` encodes a typed JSON object (`{type: 'solution'|'project'|'folder'|'file'|'solutionFolder'|..., path, ...}`) as base64url (older gzipped IDs still parse). The webview treats IDs as opaque strings (`webview/shared/nodeIdUtils.ts` is browser-safe and does not decode); only the extension host encodes/decodes them via `nodeIdService`, and a test fails if webview code imports it or decodes IDs.
