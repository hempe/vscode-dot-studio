# Developer guide

This page explains how to build, test and change the extension. Other pages cover the rest:

- **Where things stand:** [Roadmap](docs/roadmap.md) (what's next, known bugs) and [History](docs/history.md) (what's done, with implementation notes).
- **Bugs and ideas:** [issues](https://github.com/hempe/vscode-dot-studio/issues).
- **Publishing a new version:** [RELEASING.md](RELEASING.md).
- **Contributing** (pull requests, translations): [CONTRIBUTING.md](CONTRIBUTING.md).

## Getting started

You need Node.js 20 or later, the .NET SDK 8 or later (9.0.200 for `.slnx`) and a C# extension in the VS Code you develop with.

```bash
npm install
npm run build:dev     # or: npm run watch
npm test
```

### Trying your changes

To try your changes, press **F5** in VS Code with the launch configuration below in `.vscode/launch.json`. The file is ignored by git, so everyone points it at their own solutions. It builds the extension and opens a second VS Code window, the Extension Development Host, on the sample solution in `scripts/screenshots/sample/`.

That solution is Contoso: a web app with Entity Framework and a `.resx`, a minimal API with a `.http` file, a Blazor WebAssembly app, a worker, three test frameworks and a tool manifest.

- [Its tour](scripts/screenshots/sample/TOUR.md), written from the chain's steps by `npm run generate:tour`, walks through every feature with it.
- Many Playwright checks and the screenshots start from a copy of it, so a project added there changes their trees.

The launch configuration:

```jsonc
{
    "version": "0.2.0",
    "configurations": [
        {
            "name": "Run Extension",
            "type": "extensionHost",
            "request": "launch",
            "args": ["--extensionDevelopmentPath=${workspaceFolder}", "${workspaceFolder}/scripts/screenshots/sample"],
            "outFiles": ["${workspaceFolder}/out/**/*.js"],
            "preLaunchTask": "${defaultBuildTask}"
        }
    ]
}
```

The sample is Contoso: a web app with Entity Framework and a `.resx`, a minimal API with a `.http` file, a Blazor WebAssembly app, a worker, three test frameworks and a tool manifest. [Its tour](scripts/screenshots/sample/TOUR.md) walks through every feature with it.

Many Playwright checks and the screenshots start from a copy of the sample, so a project added there changes their trees.

### Commands

These are the npm scripts and tools you use day to day.

| Command | |
|---|---|
| `npm run build:dev` | Development build of both bundles; judge it by the exit code, the webview half can fail while the extension half succeeds |
| `npm run watch` | The same, rebuilding on changes |
| `npm run build` | Production build (used when packaging) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint (`eslint.config.mjs`): unawaited promises, hooks rules, `var`, `prefer-const`; CI runs it |
| `npm test` | All unit tests (Vitest, `vitest.config.mts`); `npx vitest run path/to/file.test.ts` or `npx vitest run -t "name"` for one, `npm run test:watch` reruns on changes |
| `npm run test:fast` | The unit tests without the ones that run the real dotnet CLI or MSBuild (minutes faster; CI runs all). A file of only such tests is named `*.dotnet.test.ts` or `*.msbuild.test.ts`; a single one in another file is `withDotnet(...)` (or `describeWithDotnet`) from `src/test/unit/testSupport/dotnet.ts`, never an own `dotnet --version` probe (`src/test/unit/build/dotnetTestNames.test.ts` checks it) |
| `npm run build:server-extension` | Builds the refactorings that run inside the C# extension's language server, twice: `server-extension/Shinobi.Refactorings` (servers up to Roslyn 5.12) and `Shinobi.Refactorings.Roslyn513` (the same sources for Roslyn 5.13 and later, which changed the extension API); part of every build |
| `npm run test:server-extension` | The xunit tests of the refactorings' C# code (`server-extension/Shinobi.Refactorings.Tests`, an in-memory workspace; CI runs it on all three systems) |
| `npm run check:server-extension` | Loads the refactorings (`out/server-extension/Shinobi.Refactorings.dll` and the build for Roslyn 5.13 and later in `roslyn-5.13/`) into the real language server of the installed C# extension and asks every refactoring's handler on a small solution; prints the Roslyn version the server binds. Run `npm run build:server-extension` first; skipped when no C# extension is installed (`ROSLYN_SERVER` names a server). The workflow *C# extension check* runs it every night against the newest Microsoft C# extension (stable and pre-release) and the Open VSX one (`scripts/ci/fetch-csharp-server.mjs` downloads them) |
| `npm run test:coverage` | The tests with a coverage report in `coverage/` (ignored by git) |
| `npm run generate:menus` | Writes the context menus from `src/core/contextMenus.ts` into `package.json` and `docs/context-menus.md` (a test fails if you forget) |
| `npm run generate:tour` | Writes the Contoso tour `scripts/screenshots/sample/TOUR.md` from the chain's steps (their `tour` texts and images) and `src/test/e2e/chain/tour/*.md` (`chainTour.test.ts` fails if you forget) |
| `npm run generate:manifest` | Writes the other commands of `package.json` and their English titles in `package.nls.json` from the declarations in `src/activation/contributions/*.manifest.ts` (a test fails if you forget) |
| `npm run affected [base]` | The unit test files and Playwright checks a change needs, from `features.json` (see "Which tests a change needs" below); `-- --fast` without the dotnet/MSBuild tests, `-- --files a.ts b.ts` for given files |
| `npm run sort:l10n` | Sorts the translation files (`l10n/bundle.l10n*.json`, `package.nls*.json`) by key; kept sorted so that branches adding strings seldom conflict (a test fails when one is not sorted) |
| `node scripts/tools/lsp-probe.mjs <copy of the sample> [extension.dll]` | A minimal LSP client: starts the C# extension's Roslyn language server (`ROSLYN_SERVER`) on a copy of `scripts/screenshots/sample` and prints the code actions it offers in a file (`FILE`); see its header |

## Project structure

The sources are grouped by what they do; the services are split by area.

```
src/
├── extension.ts            # Entry point: registers the views, editors and providers, calls the parts in activation/
├── activation/             # The activation's parts: state stores, watchers, the startup and NuGet wiring, logging, the Solution Explorer's location; contributions/ the features' commands and tree nodes
├── features/               # Features loaded when first used (webpack chunks, see below): loaders.ts, the .http client, Endpoints Explorer
├── core/                   # Solution and Project models, solution folder editing, context menu definitions, logger, caches
├── handlers/               # .sln / .slnx file handlers
├── parsers/                # .sln, .slnx and project file parsers and text editors
├── services/               # Everything the commands do, by area:
│   ├── solution/           #   the active solution, its tree, expansion state, node ids, file nesting; actions/ holds the context-menu actions
│   ├── project/            #   project files: items/ (the evaluated items), references, framework, delete, user secrets
│   ├── build/              #   build tasks and configuration, pack, Configuration Manager, publish profiles
│   ├── debug/              #   F5: launch.json and launch profiles, startup profiles, attach, hot reload, dev certificate
│   ├── diagnostics/        #   Error List, analyzers, diagnostics filtering
│   ├── code/               #   namespace sync and rename, type rename, code cleanup
│   ├── nuget/              #   NuGet feeds, credentials, sources, advisories, package operations
│   ├── grpc/               #   gRPC and protobuf references
│   ├── entityFramework/    #   dotnet ef commands
│   ├── serviceReferences/  #   Connected Services (dotnet-svcutil)
│   ├── templates/          #   dotnet new templates, Add New Project / Item
│   ├── testing/            #   Test Explorer (Microsoft.Testing.Platform and VSTest)
│   └── shared/             #   settings, single-flight, debounce, versions, own-write tracking, extension checks
├── types/                  # Webview ⇄ extension message types
├── webview/                # React UIs (Solution Explorer, NuGet manager, Error List, template wizard, Publish, Configuration Manager) and their providers
├── test/unit/              # Unit tests (Vitest); test/unit/services mirrors the services folders (a few sit next to sources as *.spec.ts)
└── test/e2e/               # Playwright checks that drive the real VS Code (see below)
server-extension/           # C# refactorings loaded into the C# extension's Roslyn language server, their xunit tests
```

There are two webpack bundles: the extension (Node) and the webviews (browser). Webview code must not import `vscode` or Node modules, not even through shared files; a test builds the webview bundles to catch it.

[CLAUDE.md](CLAUDE.md) describes the architecture in more detail.

### Code loaded per feature

The activation loads only `out/extension.js`; the features used now and then load the first time they are used.

`out/extension.js` is about 670 KB (1.3 MB before the split). It holds the Solution Explorer's tree, the solution model, the build and F5 wiring, and the registration of every command, view and editor.

The features used now and then are chunks of their own in `out/chunks/`, loaded by webpack's `import()` on first use. They are the panels, the NuGet manager and the NuGet client, the Test Explorer, the refactorings, the `.resx` editor, Manage .NET Tools, Entity Framework, service references, code cleanup, attach, Hot Reload, the `.http` client and Endpoints Explorer.

`src/features/loaders.ts` has one loader per feature; the `.http` client and Endpoints Explorer load from their own `entry.ts` in `src/features/`. A feature that needs the extension's context gets it there as an argument (`feature(ctx => ...)`, `FeatureContext` in `src/features/featureContext.ts`), bound into what the loader returns. A load before the activation handed the context over fails at once.

The rules that keep it that way:

- **Use a feature through `src/features/loaders.ts`,** never through a static `import` from the startup code. One static import puts the feature, and everything it imports, back into `extension.js`.
  - `src/test/unit/build/webviewBundle.test.ts` builds the bundle and fails when a listed feature is in `extension.js`; `dependencyRules.test.ts` names the import that pulls it in.
  - Add a new feature to the list in `src/test/unit/build/lazyFeatures.ts`.
- **A new command is a contribution,** not a line in `src/extension.ts`. Steps:
  1. Add it, with its handler made from the activation's `CommandDeps`, to its feature's file in `src/activation/contributions/`.
  2. Declare it (English title, category, icon, `toggled`) in the feature's `*.manifest.ts` next to it.
  3. Run `npm run generate:manifest`; it writes `package.json`'s `contributes.commands` and `package.nls.json`.
  4. Add its translated title to each `package.nls.<language>.json` (the languages of `scripts/languages.js`).

  The contribution's type (`CommandContributions<RegistryIds<typeof ...Manifest>>`) makes the compiler insist on a handler for each declared command and refuse one that is not declared (except `shinobi.internal.*`). A command another file registers (a lazy feature's entry) is declared with `registeredIn`.

  `src/test/unit/activation/commandManifest.test.ts` fails when `package.json` or `package.nls.json` is out of date. Menus and key bindings of these commands are still written in `package.json` by hand.

  `activate()` registers them in one loop. `src/test/unit/activation/activate.test.ts` runs `activate()` with a fake VS Code and fails when:
  - a command of `package.json` is not registered exactly once;
  - something registered is not released with the extension;
  - the start-up wiring breaks (the tree shown without focus, F5's certificate check).
- **A tree node is a contributor too.** A node or mark a feature adds to the Solution Explorer's tree (a test project, Aspire orchestration, Connected Services, Dependencies' packages and analyzers) is a `TreeNodeContributor` (`src/services/solution/treeNodeContributors.ts`) in the feature's folder, listed in `src/activation/contributions/treeNodes.ts`.
  - `core/Project.ts` asks the registered ones (`core/projectContributors.ts`), and the expansion service asks them for the children of their nodes, so the model imports no feature.
  - A unit test that builds a tree with them calls `registerTreeNodeContributors()` as `activate()` does.
- **The activation's parts get their dependencies handed in.** The state stores are set up in `src/activation/state.ts`, the workspace watchers' handlers are functions in `src/activation/watchers.ts`, the startup wiring is in `startup.ts` and the NuGet wiring in `nuget.ts`. `startup.test.ts` and `nuget.test.ts` test them with fakes.
- **An editor tab (a form, wizard or window) is a `PanelHost`** (`src/webview/providers/panelHost.ts`). It makes the tab, posts, answers failed requests and disposes what is registered with it when the tab closes; `OpenPanels` keeps one tab per key. `panelHost.test.ts` fails when a `*Panel.ts` calls `createWebviewPanel` itself.
- **Commands register at activation, their code loads on the call.** An active extension whose contributed command is not registered answers "command not found".
  - The refactorings' command ids are in `services/refactoring/refactoringCommands.ts` for that (a test compares them with the refactorings).
  - The custom editors and the refactorings' code action provider are registered as small stand-ins that load the real one on the first call.
  - The Test Explorer loads right after the activation in a workspace with .NET files (not inside it).
  - NuGet in project files loads when a project or `Directory.*` file opens in an editor.
- **Packaging:** `.vscodeignore` lets `out/chunks/*.js` into the `.vsix` (a test checks it); without them every lazily loaded feature fails.

#### When the extension activates

The extension activates where .NET is:

- `workspaceContains` for solution and project files;
- the language of a solution or project file opened without a folder (`sln`, our `slnf` for solution filters, VS Code's `xml` for `.slnx` and project files);
- a C# file's editor (`onLanguage:csharp`), so F5 and Ctrl+F5 work on a single `.cs` file (a file-based app, #170) also in a folder without a solution or project, or with no folder open;
- a `coreclr` or `dotnet-run` launch;
- VS Code's implicit events for our commands, views, editors and task type.

Not `onStartupFinished`: a window without .NET does not load the extension until one of its commands, views or editors is used.

`src/test/e2e/probe-activation.mjs` measures it in the real VS Code: the activation time of Developer: Show Running Extensions and the extension host's memory. It runs in a folder with a solution, a folder without .NET and an empty window (`NO_EXTENSION=1` for the same windows without the extension).

## Conventions

These rules apply to every change.

- **Like Visual Studio.** Features follow Visual Studio's behaviour, names and keys, so people coming from it feel at home. Ideas Visual Studio doesn't have go to "On request" in the roadmap unless they're small.
- **Documentation with the change.** A change users can notice updates its page in `docs/` in the same commit. Tests check that `docs/keyboard-shortcuts.md` lists every key binding and `docs/settings.md` every setting.
- **Manual checks.** What unit tests can't cover goes into [docs/manual-testing.md](docs/manual-testing.md); an entry leaves the list once a Playwright check covers it or someone tried it in VS Code.
- **Strict TypeScript.** TypeScript is strict, with `noUnusedLocals`/`noUnusedParameters`: unused variables break the build.
- **Import directions.** `src/test/unit/build/dependencyRules.test.ts` reads the imports of `src/` and fails on one that breaks a rule (see below).

### Import rules

`dependencyRules.test.ts` checks these rules:

- webviews import no `vscode`/Node, no extension-host folders and no other webview;
- the host imports no webview code;
- `types/` imports only `types/`;
- services, the model, parsers and handlers import no panel;
- `core/` and `services/shared/` import no feature services (and `core/` none of the features that add tree nodes, without a baseline);
- nothing the activation loads statically imports a feature of `lazyFeatures.ts`.

The imports that broke a rule when the test came (1.6) are in `dependencyRules.baseline.json`, which may only shrink. Fixing one fails the test until its line is taken out: `UPDATE_DEPENDENCY_BASELINE=1 npx vitest run dependencyRules` rewrites the file; check that the diff only removes lines.

## Which tests a change needs

`npm run affected [base]` prints the unit test files and Playwright checks a change needs, from the feature map in `features.json`.

### The feature map

`features.json` maps the repository to features: the Solution Explorer, NuGet, debug, refactorings, publish, ..., and `core` for the model, shared code and types. For each feature it lists the files that belong to it (globs), its unit test files (`unit`), and its Playwright checks with their helper libraries.

A file may be in several features. A glob that starts with `!` takes files out of the feature's other globs: the solution file editors are in `solution-file-edits`, not in the wide `src/handlers/**` and `src/parsers/**` of core.

### What `affected` selects

`npm run affected [base]` (`scripts/affected.js`) reads `git diff --name-only base...HEAD` (default base `origin/master`) plus uncommitted and new files. It prints the unit test files and checks to run, with the command lines:

- **A changed source file** selects the tests and checks of every feature it belongs to, including the `*.spec.ts` next to the sources.
- **A changed test file or check** selects itself; a helper of the checks (`lib-testing.mjs`) selects the checks of its feature.
- **A changed module of `src/test/e2e/lib/`** (the helpers `lib.mjs` re-exports: `tree.mjs`, `nuget.mjs`, `drag.mjs`, ...) selects the checks that use one of its helpers. That counts direct use, use through a helper library (`cpm-lib.mjs`), and use through another module of `lib/` (`menus.mjs` uses `tree.mjs`). A change in `nuget.mjs` selects 27 of the 146 checks, one in `drag.mjs` 5.
- **A hub file** (`hubs` in `features.json`: `Solution.ts`, `Project.ts`, `extension.ts`, the message types, `lib.mjs` itself (its list of re-exports), `package.json`, ...) adds a small smoke set: the solution and project model tests, the bundle and dependency tests, `check-activation`, and the chain's chapters 0 and 2.
- **A file of no feature** is listed as such.

### Keeping the map complete

`src/test/unit/build/featureMap.test.ts` fails when a file under `src/`, a unit test or a check belongs to no feature, or when a glob matches nothing (a renamed folder). Put a new file into its feature, or into `core`.

The full suite stays CI's job; `affected` is what to run before pushing.

## Checks in the real VS Code

`src/test/e2e` drives VS Code through its UI with Playwright: 115 checks (over 2,000 assertions) of the Solution Explorer, the NuGet manager, wizards, Publish and more. Each runs in its own Xvfb display (`./run.sh check-publish.mjs`).

Each check has a time budget in `budgets.json`, about twice its slowest passing run. A check that hangs is ended after it with `BUDGET EXCEEDED`, the last step it logged and a screenshot, instead of running until an outer time limit. `PW_BUDGET=<minutes>` overrides it for one run.

Its [README](src/test/e2e/README.md) lists what each check covers.

## CI

GitHub runs these workflows:

- the build (**CI**, `ci.yml`);
- a nightly **C# extension check** (`csharp-server.yml`);
- the **Playwright checks** not in the chain yet, by hand (`playwright.yml`, one system per `playwright-os.yml` run);
- **the chain**, the end-to-end gate (`chain.yml`);
- a **scheduled macOS chain** run for the latest release tag (`macos-chain.yml`);
- the **Release** when a GitHub Release is published (`release.yml`, see [RELEASING.md](RELEASING.md));
- the website on GitHub **Pages** when `site/` changes on master (`pages.yml`).

### Build (CI)

**CI** runs for only three reasons (decided 2026-12-22):

- a push to master;
- a pull request into master;
- by hand, for a system we don't have locally, before that pull request.

It runs typecheck, lint, the unit tests (Vitest), the xunit tests and the production build, then makes a `.vsix`. The systems:

| Run | Systems |
|---|---|
| Push to master | Linux and Windows (a push to master is its tested merge, and a master push went red three times only because no hosted macOS runner was acquired) |
| Pull request | Linux, Windows and macOS |
| By hand | the systems you pick |

On Linux and Windows, the unit tests run as three parallel jobs (`Tests 1/3` .. `Tests 3/3`, `vitest run --shard=i/3`). On macOS they run as one (`Tests 1/1`): GitHub's hosted macOS runners are scarce, and three macOS shards per run often got none. Next to them is a `Build` job per system (typecheck, lint, xunit, production build).

#### Test shards

The shards are split by running time, not by count: the sequencer of `vitest.config.mts` (`scripts/ci/testSequencer.mjs`, `scripts/ci/testShards.js`) reads the seconds of the slow files from `scripts/ci/test-durations.json`.

When the shards of a run drift apart by more than a minute, rewrite that file from a full run:

1. `npx vitest run --reporter=json --outputFile=vitest.json`
2. `node scripts/ci/test-durations.js vitest.json`

`npx vitest list --filesOnly --shard=1/3` shows a shard's files.

#### How the unit tests run

Vitest (`vitest.config.mts`) transpiles without type checking: type errors in tests show in `npm run typecheck`. It runs the files in reused worker processes, each file in a fresh VM context (`pool: 'vmForks'`), as Jest did.

Vitest's globalSetup (`scripts/ci/testHome.js`) gives the run a HOME, `DOTNET_CLI_HOME` and package cache of its own, so the user's `NuGet.Config`, packages and global tools stay out of reach. `src/test/unit/e2e/checkIsolation.test.ts` checks it, and that every Playwright check and the chain get the same from `lib.mjs`, through `src/test/e2e/lib/home.mjs`.

A test that reaches `dotnet` through the code under test (not only through its own calls) is slow too. A launch.json test mocks MSBuild's `TargetPath` with `src/test/unit/testSupport/targetPath.ts`.

#### Release branches

Release branches (1.6, 1.7, ...) have no build of their own. A merge into one is gated locally: typecheck, lint, the tests `npm run affected` selects, and the affected checks on Linux. Windows checks run through Playwright CI only when the change can behave differently there.

### C# extension check

**C# extension check** (every night): the refactorings in the language server of the newest Microsoft C# extension (stable and pre-release) and the Open VSX one.

### Playwright checks

**Playwright checks** (started by hand) run the checks not in the chain yet (`src/test/e2e/kept-checks.json`; `checks` set to `all` for every check, or name some), each as its own job on Ubuntu and Windows (`both`), or on macOS when you pick `macos-latest`.

On macOS, GitHub gives a run few (Apple silicon) runners and cancels a queued job that no runner takes within 15 minutes. So there the checks are packed into jobs of up to 60 budget minutes each (`src/test/e2e/ci-chunks.mjs`), and at most two of those jobs run at once. Such a job is named "checks N" and runs its checks one after the other; its log and summary have a `RESULT <check> passed|failed` line per check.

On macOS the checks press Cmd where VS Code has it (`src/test/e2e/keys.mjs`):

- `key()` turns the Windows/Linux spelling into the macOS one for every `win.keyboard.press`;
- `keyboard.pressAsWritten` keeps Ctrl for a terminal's program;
- `modifiers: ['ControlOrMeta']` is for a Ctrl+click.

The check's own HOME gets links to the runner's login keychain (`lib/home.mjs`, CI only).

### The chain

**The chain** (`.github/workflows/chain.yml`) is the end-to-end gate: every pull request into master and every push to master, on Linux and Windows; by hand for one system (macOS only that way). It runs the chained run (`src/test/e2e/chain`) in lanes:

- **Start job:** per system it runs chapters 1-2 and keeps chapter 2's checkpoint as an artifact (`checkpoints-<os>`).
- **Lanes:** `src/test/e2e/chain/lanes.json` (`3,10`, `4,5,6`, `7`, `8`, `9,11`, the side tours, the Open VSX C# extension's tour; `chain/lanes.mjs` turns it into the job matrix, a side tour no lane names goes to the lane with `rest: true`). Each downloads the checkpoint and runs its chapters in a job of its own, within its `budget` minutes per system.
- **Framework:** every lane follows the SDK's framework (`appFramework()`: net11.0 on CI), chapter 7 and the debugger tours too; a dispatch's `tfm` input (e.g. `-f tfm=net10.0`) sets `PW_TFM` for all of its jobs.
- **Kept checks:** beside the lanes, the checks not in the chain yet (`kept-checks.json`) run through `playwright-os.yml` in packs of up to 60 minutes (`ci-chunks.mjs`).
- **Summary:** a last job lists per lane its counts and failed assertions, and `chain:status` per check. Each lane's artifact `chain-<os>-<lane>` has `summary.json`, the failures' screenshots and window logs, and the output (`chain-output.txt`).

By hand: Actions > The chain > Run workflow once the file is on master (`chapters` set: one job with those; `kept`: the kept checks too). From a branch before that, Actions > Playwright checks with `checks` set to `chain` (the lanes) or `chain:3,7` (one job; lane names of `chain/lanes.json` work too, `chain:web`, and several `chain:` entries are joined; an unknown name fails the run instead of running nothing): `gh workflow run playwright.yml --ref <branch> -f checks=chain -f os=windows-latest`.

After a Windows run the integrator re-packs `lanes.json` from the lanes' minutes. Same rules as the rest: Linux runs locally, CI by hand is for Windows and macOS.

### Scheduled macOS chain

macOS runners are scarce, so a full macOS chain run often has lanes that never got a runner. **Scheduled macOS chain** (`macos-chain.yml`, three times a day) looks at the latest release tag (`v*`, pre-releases too):

- no full macOS chain run on its commit: it starts one;
- a run whose lanes were cancelled or skipped: it re-runs just those lanes in the same run (lanes that passed or failed stay);
- a run or re-run queued or running: it waits;
- every macOS lane of the run's latest attempt ended in success or failure: finished, nothing more for that tag.

After 10 re-run rounds it gives up. Its job summary names the tag, the runs it found, the lanes still missing and what it did; the rule is in `scripts/ci/macosChain.js`.

By hand: Actions > Scheduled macOS chain > Run workflow, or `gh workflow run macos-chain.yml` (`-f dry_run=true` only looks).

## Screenshots

The images of the README, the docs and the site come from the chained Playwright run (`src/test/e2e/chain`). Every image is the `capture` of the step that reaches its state, taken after the step's assertions passed.

- **`CAPTURE=compare`** writes them beside the committed ones and lists those that changed.
- **`CAPTURE=1`**, the release run, replaces the committed ones.
- **`THEME="Default Light Modern"`** takes them in another theme.

It runs on Linux in its own Xvfb display (`run.sh`) and installs the extension from a `.vsix`. It needs:

- ffmpeg and ImageMagick (Arch: `pacman -S xorg-server-xvfb ffmpeg imagemagick`);
- `code-oss` or `code`;
- a C# extension;
- a built extension.

How to run it and how a step declares its image: `src/test/e2e/chain/README.md`, "Captures". `src/test/unit/build/docsImagesCaptured.test.ts` checks that every image a page shows has exactly one step that writes it.

## Merging

Release and feature branches merge into each other often (1.5 into 1.6, master into both), and most conflicts are two branches adding lines at the same place of a list. Two things keep these away:

- **`CHANGELOG.md` merges as a union** (`.gitattributes`): when both sides added entries to the same section, git keeps both sides' lines instead of stopping with a conflict. Look at the result once: when both sides changed the *same* entry, both versions stay, one under the other, and one has to go by hand.
- **The translation files are sorted by key** (`npm run sort:l10n`, see above): a new key goes in its place, so two branches seldom add at the same spot.

### Why union is only for the changelog

Union never reports a conflict; it just keeps every line of both sides. Elsewhere that does harm:

- **In code** it means a silently wrong file (a statement twice, both versions of a changed line).
- **In the JSON files** (`package.json`, the l10n bundles, `src/test/e2e/budgets.json`) it also breaks the file. Two entries added at the end both lose or both get the comma the last entry needs. A key changed on both sides is there twice, which `JSON.parse` takes without a word (the last one wins).
- **`docs/roadmap.md` and `docs/history.md`** are edited in place (ticks, entries moved between sections), so a union would keep both the old and the new version of a line.

There a real conflict is the better outcome.

## Releasing

Publishing a new version is a GitHub Release plus a changelog entry; the accounts and tokens are a one-time setup. Everything, including what to do when a run fails, is in [RELEASING.md](RELEASING.md).
