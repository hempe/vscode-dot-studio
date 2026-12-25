# The chain replaces the Playwright checks: migration plan (1.9)

Written 2026-12-25. The user's decision: the chain (`src/test/e2e/chain`) replaces the separate Playwright checks as the way the product is
tested in the real VS Code, one run per system (Linux and Windows on every pull request into master; macOS one full run at the gate), and
CI runs the chain instead of one job per check. **Target: 1.9** (changed 2026-12-25 from 2.0: 1.9 ships by 2026-12-29), so the cut line is
**2026-12-28 12:00**; the final 1.9 gate runs 2026-12-28/29. What is not migrated by the cut keeps its old checks (section 5).

Design: `docs/superpowers/plans/2026-12-22-chained-e2e-design.md` (branch `docs/architecture-review`). Runner and chapter rules:
`src/test/e2e/chain/README.md`, the coverage maps: `src/test/e2e/chain/coverage/README.md`.

## 0. Where we are (2026-12-25)

| | origin/1.9 | with the two chain branches |
|---|---|---|
| Old checks (`check-*.mjs`) | 166 files (5 of them thin wrappers of `lib-debug-console.mjs` / `lib-error-list-live.mjs`) | same |
| Assertion IDs in `assertions.json` | 4,006 (the roadmap's 3,897 is from 12-24; `check-long-day`, `check-offline-feeds` and others came since) | 3,924 on that branch (older inventory) |
| IDs with a chain target | 211 | 354 (`test/chain-chapters-10-11`) |
| Chain | chapters 0-9, 6 side tours | + chapters 10 (incidents), 11 (UI sweep), side tours S-chinese, S-microsoft-csharp, S-open-vsx-csharp; `appFramework()` in the chain; `chain.yml`; `TOUR.md` generated |
| CI | `playwright.yml` by hand, one job per check and system (332 jobs for both) | `chain.yml` by hand: Linux 37 min (526 passed, 17 failed), Windows 44 min (519/23), run 51665817193; reset works on Windows |

Unmerged and needed first: `origin/test/chain-tour-and-ci` (TOUR.md generator `chain/tour.mjs` + `chainTour.test.ts`, `chain.yml`,
`playwright.yml`'s `checks=chain`, the CI fixes: `--password-store=basic`, 1920x1080 on Windows, the pose's pointer, steps 2.9/5.8/7.5/7.7)
and `origin/test/chain-chapters-10-11` (contains the first; another agent still works on it: P0 merges it when that agent pushes its last
commit, and that agent's open items move into P3 and P12 below).

## 1. Inventory

Every check of `assertions.json` on origin/1.9 with its assertion IDs, the IDs already mapped on `test/chain-chapters-10-11`, the package
that migrates it (section 3), where it goes (a main chapter number or a side tour `S-...`), what the chain needs for it that it does not
have yet, and whether (part of) it stays a separate check. The tables are generated (`inventory.mjs` in
`~/.cache/shinobi-agents/chain-migration-planner/`, from the check-to-package map in that file); the integrator rewrites them with real
numbers as packages land (`npm run chain:status`, section 2).

### Kinds of need

- **Main chapter on Contoso** (no new need): the check already runs on the sample; its assertions become steps (or extra `expect`s of
  existing steps) in the chapter of its feature.
- **`.sln` and `.slnx`** (a check that loops over both formats, `[${format}]` IDs): a detour step converts the workspace to `.sln`
  (`toSln`), runs the same assertions, and the reset puts the `.slnx` back. One ID covers both values (coverage README): the target list
  names both steps.
- **A fixture of its own** (`src/__fixtures__/...`): a side tour. Today each fixture is an entry in `runner/fixtures.mjs` (a shared
  file); P0 makes it generic (`from: 'fixture:central-packages/cpm'`, optional `folder` name and user settings), so packages never edit
  `fixtures.mjs`.
- **Another VS Code start** (locale, other C# extension, VSCodium, ReSharper, Restricted Mode, an empty window, a proxy, the network off,
  PATH with only SDK 8, no Mono on PATH): a side tour with `launch` options. P0 adds the missing ones: `launch.env` per side tour (exists
  for chapter 8), `launch.executable` (VSCodium), `launch.vsix` (install a `.vsix` into the run's extensions folder; capture runs do it
  already), `launch.noFolder` (an empty window), `launch.offline` (lib's network-off switch).
- **Machine changes** (Docker containers, the dev certificate's trust, Aspire's DCP, tool installs): short side chains that start from a
  fixture, run last, and are marked with what they need (`needs: ['docker']`): a side tour whose need is missing reports `NOT RUN` with
  the reason, exactly as the old check skipped (`platform !== 'linux'` and the like stay as they are).
- **OS-specific assertions** (X pointer, Mono, the `clr` debugger, Windows paths): a step with `only: ['linux']` (P0); on the other
  systems its assertions are `NOT RUN (only linux)`, which counts as passed for an ID whose old check skipped there too, and as missing
  otherwise.

### Stays a separate check (decided in this plan; the user can overrule)

| Check | Why |
|---|---|
| `check-update-path.mjs` | installs an older released `.vsix` into an isolated VS Code and updates it: two extension versions and user data across an update; the chain always runs the build under test |
| `check-long-day.mjs` | leak measurement over one window for a whole day; the chain restarts VS Code per chapter with other launch options, so no window lives the whole day. Follow-up (2.0): a memory step at the end of each long chapter |
| `probe-*.mjs`, `upstream-crashes.mjs` | not checks (measurements and upstream repros); unchanged |

Everything else has a target. Package P11's checks (Docker, Aspire, dev-cert trust, VSCodium, ReSharper, Restricted Mode, activation,
broken extension, pre-release C#) are **planned to stay separate in 1.9** (tier C, section 5) and move with 2.0: they change the machine
or start another editor, the old checks already isolate that well, and each would be a side tour of one check.

### Per package

"Checks" counts the entries of `assertions.json`: the check files and the helper libraries with assertions of their own (`lib-debug-console`, `lib-error-list-live`, `lib-refactor`, `lib-external-changes`, `expect`, `lib/report`); the five wrapper checks have no IDs of their own. "Mapped today": on `test/chain-chapters-10-11`.

| Package | Checks | Assertion IDs | Mapped today | Left |
|---|---:|---:|---:|---:|
| P0 Foundation | 2 | 2 | 0 | 2 |
| P1 Start, paths, drag and drop | 23 | 393 | 23 | 370 |
| P2 Solution Explorer tree | 18 | 384 | 22 | 362 |
| P3 Building, configurations, incidents | 18 | 323 | 69 | 254 |
| P4 NuGet manager and tools | 11 | 326 | 22 | 304 |
| P5 Central packages and company networks | 14 | 350 | 13 | 337 |
| P6 Project settings and resx | 8 | 328 | 32 | 296 |
| P7 Tests and .NET Framework | 16 | 247 | 24 | 223 |
| P8 Run and debug | 11 | 360 | 22 | 338 |
| P9 Web requests and references | 6 | 298 | 8 | 290 |
| P10 Publish, scaffolding, EF | 7 | 318 | 17 | 301 |
| P11 Machine-changing and other-editor side chains | 16 | 327 | 3 | 324 |
| P12 Refactorings, Chinese, UI sweep | 17 | 350 | 99 | 251 |
| **Total** | 167 | 4006 | 354 | 3652 |

#### P0 Foundation

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| expect | 1 | 0 | (helper) |  |  |
| lib/report | 1 | 0 | (helper) |  |  |

#### P1 Start, paths, drag and drop

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| add-new-item-solution | 16 | 5 | 1, 2 |  |  |
| any-project-types | 13 | 0 | S-any-project-types | .sln variant (detour) |  |
| attach-non-ascii | 5 | 0 | S-odd-paths | folder `Prüfung-测试` |  |
| dependencies-fresh | 5 | 0 | 1 |  |  |
| drag-drop | 24 | 0 | 02b |  |  |
| drag-drop-namespaces | 12 | 2 | 02b |  |  |
| drag-drop-solution-nodes | 12 | 0 | 02b (detour on a .sln) | .sln and .slnx |  |
| drag-opens-target | 14 | 0 | 02b (detour on a .sln) | .sln and .slnx |  |
| finding-solutions | 46 | 7 | 1, S-temporary-solution, S-find (folders of its own) | several folders, each its own window: side tour with a fixture per part |  |
| global-json | 16 | 0 | S-global-json | fixture with global.json pinning SDK 8 (installed on CI) |  |
| language-server-follows | 8 | 0 | S-two-solutions | fixture: a folder with two solutions |  |
| linked-folder | 12 | 0 | S-odd-paths | the workspace opened through a symlink (ln -s, Windows junction) |  |
| namespace-after-move | 24 | 0 | 02b |  |  |
| open-solution-file | 35 | 0 | 1, 10 | opening a .sln/.slnx from the Explorer, second solution |  |
| open-without-solution | 22 | 6 | 1, S-temporary-solution |  |  |
| project-rename | 15 | 0 | 02b (detour on a .sln) | .sln and .slnx |  |
| sdk8 | 10 | 0 | S-sdk8 | VS Code started with only SDK 8 on PATH (launch.env, like CHAIN_DOTNET_ROOT) |  |
| shell-quoting | 24 | 0 | S-odd-paths | fixture in `R&D/John's Projects` (fixture folder name option) |  |
| sln-grammar | 5 | 0 | 2 (detour on a .sln) | .sln copy |  |
| solution-filter-paths | 10 | 0 | 3 (detour) | .sln and .slnx |  |
| sync-namespaces | 24 | 3 | 02b |  |  |
| template-wizards | 31 | 0 | 1 |  |  |
| watchers-paths | 10 | 0 | S-odd-paths | glob-character folder names; Windows paths |  |

#### P2 Solution Explorer tree

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| dependencies | 14 | 0 | 2 |  |  |
| exclude-include | 32 | 3 | 2 |  |  |
| explorer-location | 33 | 7 | 2 |  |  |
| file-nesting | 10 | 0 | 2 |  |  |
| fsharp-order | 20 | 5 | S-fsharp-order |  |  |
| hover | 7 | 0 | 2 |  |  |
| hover-real-mouse | 5 | 0 | 2 (Linux only) | xdotool on the run's X display | Linux only (the X pointer): step marked linux |
| linked-files | 25 | 0 | 2 | Shared/Shared.cs linked (setup step) |  |
| long-name | 2 | 2 | 10 |  |  |
| nested-projects | 12 | 0 | 2 |  |  |
| port-tree-basics | 35 | 0 | 2 |  |  |
| project-menus | 25 | 0 | 2 |  |  |
| review-fixes-tree | 50 | 0 | 2 |  |  |
| show-all-files | 17 | 5 | 2 |  |  |
| tabs-follow-solution | 9 | 0 | 10 | a second solution |  |
| tracking | 6 | 0 | 2 |  |  |
| tree-menus-audit | 33 | 0 | 2 |  |  |
| vs-basics | 49 | 0 | 2 |  |  |

#### P3 Building, configurations, incidents

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| configuration-grid | 75 | 0 | 3 (detour on a .sln) | .sln and .slnx |  |
| configuration-manager | 18 | 6 | 3 |  |  |
| emit-generated | 3 | 2 | 4 |  |  |
| error-list | 48 | 10 | 3 |  |  |
| error-list-live-fsharp | 7 | 0 | S-fsharp-order | an F# project that warns (step writes it) |  |
| error-list-status-bar | 9 | 8 | 3 |  |  |
| external-changes | 4 | 0 | 10 |  |  |
| external-wwwroot | 11 | 0 | 10 | a build step that deletes wwwroot (fixture files written by the step) |  |
| failed-evaluation | 5 | 0 | 10 | fixture project-items with a global.json pinning a missing SDK |  |
| framework-context | 13 | 0 | S-configurations | a solution written by the step (Fw.slnx, net471) |  |
| lib-error-list-live | 25 | 15 | 3, S-microsoft-csharp, S-open-vsx-csharp | tasks.json variant (detour) |  |
| lib-external-changes | 1 | 0 | 10 |  |  |
| solution-file-replaced | 16 | 16 | 10 |  |  |
| solution-filters | 47 | 12 | 3 |  |  |
| solution-platform | 17 | 0 | S-configurations | fixture configurations |  |
| tree-configuration | 11 | 0 | S-configurations | fixture tree-configuration |  |
| unload-language-server | 11 | 0 | 3 |  |  |
| watch-build-folder | 2 | 0 | 10 |  |  |

#### P4 NuGet manager and tools

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| dotnet-tools | 68 | 3 | 4 | local feed with credentials (startFeed) |  |
| include-prerelease | 2 | 0 | 4 |  |  |
| nuget-advisories | 26 | 0 | S-advisories | local feed with vulnerability data, Acme-shaped solution |  |
| nuget-block-updates | 49 | 1 | 4, S-cpm |  |  |
| nuget-config-offers | 27 | 0 | S-feeds | throwaway HOME (ownHome) and a solution with its own NuGet config |  |
| nuget-in-project-files | 24 | 11 | 4 |  |  |
| nuget-manager | 27 | 1 | 4 |  |  |
| nuget-private-icons | 20 | 0 | S-feeds | local private feed (startFeed) |  |
| nuget-sources | 60 | 0 | 4 |  |  |
| nuget-update-from-tree | 6 | 0 | 4 |  |  |
| transitive-packages | 17 | 6 | 4 |  |  |

#### P5 Central packages and company networks

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| convert-cpm | 19 | 11 | 4 |  |  |
| cpm-consolidate | 17 | 0 | S-cpm | fixture central-packages/cpm + local feed |  |
| cpm-display | 32 | 2 | S-cpm | same |  |
| cpm-evaluations | 7 | 0 | S-cpm | same |  |
| cpm-global-uninstall | 21 | 0 | S-cpm | same |  |
| cpm-install-update | 26 | 0 | S-cpm | same |  |
| cpm-review-fixes | 16 | 0 | S-cpm | same |  |
| cpm-version-property | 12 | 0 | S-cpm | same |  |
| cpm-watching | 13 | 0 | S-cpm | same |  |
| nuget-credential-provider | 29 | 0 | S-feeds | fake credential plugin (lib/fakeCredentialPlugin.mjs) |  |
| nuget-feeds | 81 | 0 | S-feeds | local feeds (startFeed), configs per folder |  |
| nuget-proxy | 20 | 0 | S-proxy | VS Code started with HTTP(S)_PROXY to a proxy with a password (launch.env) |  |
| offline-feeds | 44 | 0 | S-offline | feeds that hang, error, refuse TLS; the window offline |  |
| tree-icons | 13 | 0 | S-offline | the window's network off |  |

#### P6 Project settings and resx

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| file-properties | 40 | 0 | 5 |  |  |
| file-properties-more | 26 | 1 | 5 | two projects added (setup step) |  |
| options-tab | 35 | 10 | 5 |  |  |
| project-properties | 41 | 19 | 5 |  |  |
| project-properties-fields | 47 | 0 | 5 |  |  |
| project-properties-more | 40 | 0 | 5 | Shop.Wpf etc. added (setup step) |  |
| resx-editor | 92 | 2 | 8 (resx steps), 5 |  |  |
| resx-editor-large | 7 | 0 | 5 | a 3000-entry resx written by the step |  |

#### P7 Tests and .NET Framework

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| broken-build | 17 | 0 | 6 |  |  |
| code-coverage | 17 | 8 | S-code-coverage |  |  |
| debug-tests | 27 | 0 | 6 |  |  |
| discover-after-build | 10 | 0 | 6 |  |  |
| multi-target-tests | 8 | 0 | S-netfx | net472 (Mono on Linux/macOS, the Framework on Windows) |  |
| net-framework | 12 | 0 | S-netfx | fixture net-framework |  |
| net-framework-clr | 16 | 0 | S-netfx (Windows) | the clr debugger (Microsoft's C# extension) | Windows only: step marked |
| net-framework-mono | 17 | 0 | S-netfx (Linux) | Mono installed | Linux and macOS only: step marked |
| net-framework-mono-install | 8 | 0 | S-netfx-no-mono (Linux) | VS Code started without Mono on PATH | Linux only |
| net472-tests | 15 | 0 | S-netfx | same |  |
| run-settings | 13 | 0 | 6 | Directory.Build.props with RunSettingsFilePath (detour) |  |
| test-build-props | 4 | 0 | S-test-frameworks | fixture test-build-props |  |
| test-explorer | 33 | 10 | 6 |  |  |
| test-explorer-project-changes | 22 | 3 | S-test-frameworks |  |  |
| test-frameworks | 21 | 0 | S-test-frameworks |  |  |
| test-time-estimate | 7 | 3 | 6 |  |  |

#### P8 Run and debug

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| attach | 22 | 1 | 7 |  |  |
| blazor-wasm-debug | 23 | 0 | S-blazor | a Blazor WebAssembly app (dotnet new), the browser |  |
| dotnet-watch | 69 | 6 | 7 | net48 part: S-netfx |  |
| exception-settings | 49 | 3 | 7 |  |  |
| f5-web-profile | 9 | 0 | 7 |  |  |
| inline-values | 13 | 0 | 7 |  |  |
| lib-debug-console | 29 | 0 | 7, S-open-vsx-csharp |  |  |
| netcoredbg-exec | 10 | 0 | S-open-vsx-csharp | the Open VSX C# extension from a .vsix | the macOS part needs a Mac (CI macOS) |
| startup-profiles | 93 | 0 | 7 |  |  |
| startup-projects-tab | 26 | 6 | 7 |  |  |
| status-bar-startup | 17 | 6 | 7 |  |  |

#### P9 Web requests and references

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| grpc | 53 | 6 | 8, S-grpc | fixture grpc copies |  |
| http-client | 100 | 1 | 8, S-endpoints | fixture endpoints (TodoApi) |  |
| http-first-lens | 2 | 0 | 8 |  |  |
| openapi | 39 | 0 | 8 | fixture openapi (or steps on Contoso, as 8.23-8.25) |  |
| service-reference-config | 75 | 1 | 8 | fixture service-reference-config |  |
| service-references | 29 | 0 | S-service-references | fixture service-references + SoapClient |  |

#### P10 Publish, scaffolding, EF

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| ef-library-startup | 15 | 0 | S-entity-framework | same |  |
| ef-reverse-engineer | 34 | 2 | 8 | fixture reverse-engineer |  |
| ef6 | 23 | 3 | S-ef6 |  |  |
| entity-framework | 98 | 1 | 8, S-entity-framework | same |  |
| publish | 62 | 7 | 8 |  |  |
| scaffolding | 51 | 1 | S-entity-framework | fixture entity-framework |  |
| scaffolding-more | 35 | 3 | S-entity-framework | same |  |

#### P11 Machine-changing and other-editor side chains

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| activation | 15 | 0 | S-fresh-profile | an empty window and a folder without .NET, fresh profile |  |
| aspire | 27 | 0 | S-aspire | Aspire templates/workload, DCP, dev certificate |  |
| aspire-orchestrator | 32 | 0 | S-aspire | same |  |
| container-publish | 45 | 3 | S-docker | Docker or Podman | Linux only on CI |
| dev-cert | 45 | 0 | 8 (own HOME), S-dev-cert-trust | the trust step changes the machine (Windows store, Linux own HOME) | Windows trust dialog |
| ef-reverse-engineer-servers | 15 | 0 | S-db-servers | same | Linux only on CI |
| ef-servers | 16 | 0 | S-db-servers | Docker: SQL Server and PostgreSQL containers | Linux only on CI (Docker with Linux containers) |
| ef-transitive | 17 | 0 | S-db-servers | same |  |
| ef6-servers | 18 | 0 | S-db-servers | same; Windows: LocalDB |  |
| long-day | 6 | 0 | - |  | stays: leak measurement needs one window for the whole day; the chain restarts VS Code per chapter (12: a leak step at the end of each long chapter is a follow-up) |
| refactor-prerelease-csharp | 7 | 0 | S-microsoft-csharp-prerelease | Microsoft's pre-release C# extension |  |
| refactorings-unavailable | 2 | 0 | S-broken-extension | a copy of the extension without its refactoring assemblies |  |
| resharper | 12 | 0 | S-resharper | ReSharper for VS Code installed |  |
| restricted-mode | 12 | 0 | S-restricted | an untrusted workspace, install from .vsix |  |
| update-path | 28 | 0 | - |  | stays: installs an older released .vsix and updates it (two extension versions, user data across the update) |
| vscodium | 30 | 0 | S-vscodium | VSCodium (launch.executable), install from .vsix |  |

#### P12 Refactorings, Chinese, UI sweep

| Check | IDs | Mapped | Goes to | What the chain needs for it | Stays separate |
|---|---:|---:|---|---|---|
| accessibility | 49 | 27 | 11 |  |  |
| chinese | 31 | 31 | S-chinese |  |  |
| code-cleanup | 40 | 2 | 9 |  |  |
| lib-refactor | 11 | 0 | 9 |  |  |
| refactor-convert-type | 17 | 7 | 9 |  |  |
| refactor-fix-all | 8 | 0 | 9 |  |  |
| refactor-forms | 25 | 12 | 9 |  |  |
| refactor-pull-up | 28 | 4 | 9 |  |  |
| refactor-push-down | 24 | 4 | 9 |  |  |
| refactor-real-solution | 15 | 0 | 9 |  |  |
| refactor-use-base-type | 21 | 8 | 9 |  |  |
| refactorings-chinese | 14 | 3 | S-chinese |  |  |
| refactorings-load | 6 | 1 | 9 |  |  |
| rename-symbol-file | 5 | 0 | 9 |  |  |
| review-fixes-batch8 | 29 | 0 | 2, 4, 8 |  |  |
| review-fixes-webviews | 23 | 0 | 11, 4 |  |  |
| ui-polish | 4 | 0 | 11 |  |  |


## 2. When a check counts as migrated

**The rule.** A check is migrated, and is deleted, when

1. every one of its assertion IDs in `assertions.json` has a target in `chain/coverage/*.json`: `step:<step>/<slug>` (or a list of them,
   one per value of a loop), `jest:<file>::<test>` (a unit test that exists), `dup:<other ID>`, or `dropped:<reason>` with the user's OK
   (collected in one list, section 5), and
2. every `step:` target of those IDs **passed** in a chain run on **Linux** (local, through `~/.heavy.sh`) and on **Windows** (CI) of the
   same commit, or of a later one where the chapter files of those steps did not change. `NOT RUN (only <os>)` counts only for an ID whose
   old check skipped on that system too.

A target must assert the same thing as the old assertion, not just touch the feature: the step's `expect` checks the same value (the
same file content, the same row, the same message). The integrator reviews one in ten mappings of each package before deleting its checks.

**`npm run chain:status`** (new, P0: `src/test/e2e/chain/status.mjs`) reads `assertions.json`, the coverage maps and one or more
`summary.json` (`--linux <file> --windows <file>`; a CI artifact `chain-<os>` or a local `CHAIN_OUT`) and prints per check: IDs,
mapped, passed on Linux, passed on Windows, **ready** (both 100 %). The integrator deletes the ready ones; their entries in
`assertions.json` stay frozen (as the inventory already does for deleted checks). Evidence summaries are kept in
`~/.cache/shinobi-agents/chain-evidence/<sha>-<os>.json` and the CI run id goes into the commit message that deletes the checks.

**What the existing tests do then**

| Test / file | Today | After |
|---|---|---|
| `src/test/unit/build/e2eAssertionCoverage.test.ts` | every ID of a deleted check has a target; targets exist | same rules (they are the migration's guard). Added by P0: a coverage file may be named after a chapter part (`04b.json`) or side tour. Whether an `only` step matches the old check's platform guard is judged by `chain:status` and the integrator's review, not by this test |
| `src/test/unit/build/featureMap.test.ts`, `features.json`, `scripts/affected.js` | every check belongs to a feature; `npm run affected` prints checks | features get `"chain": ["4", "S-cpm"]` (chapters and side tours); the test also requires every chapter and side tour file to belong to a feature; `npm run affected` prints a `CHAPTERS=...` line next to the remaining checks; the smoke set becomes chapters `0,2`. P0 adds every planned chain file glob up front (`src/test/e2e/chain/scenario/04*`, `side/cpm*`...) so packages never edit `features.json`; a deleted check's entries are removed by the integrator in the same commit |
| `src/test/unit/build/docsImagesCaptured.test.ts` | every image has exactly one step that writes it | unchanged. Packages add no captures (the images are all written already); a step that changes a captured view breaks its pose, which shows at once |
| `src/test/unit/build/playwrightReadme.test.ts` | `src/test/e2e/README.md` lists every check | unchanged for the checks left; P0 adds: every check left is in `src/test/e2e/kept-checks.json` with a reason (`stays: ...` or `not migrated in 1.9 (Pn)`), and the chain README lists every chapter and side tour file |
| `budgets.json` | minutes per check | a deleted check's entry goes with it (integrator); P0 adds a test that every key names an existing check. The chain's time limits: each step's `budget`, each CI lane's `PW_BUDGET` in `chain/lanes.json` (P0, measured) |
| `macos-checks.txt`, `docs/README.md` "Tested systems" | 20 checks on macOS | at the gate: macOS runs the chain's lanes (by hand); the file lists only kept checks that need macOS; the docs paragraph says chain + kept checks per system |
| `chainTour.test.ts` (from `test/chain-tour-and-ci`) | `TOUR.md` matches the scenario | unchanged; `tour/not-in-the-chain.md` shrinks as walks get steps |
| `checkIsolation.test.ts` | every check and the chain get their own HOME | P0 extends it to the new launch options (proxy env, own HOME per side tour) |
| `noFixedWaits.test.ts` | no fixed sleeps | applies to the chain files as well (P0 checks that it does) |

## 3. Work packages

Thirteen packages: P0 first, then P1-P12 in parallel (at most 6 agents at once, the machine's limit). Sizes are the IDs left to map
(section 1). Each package works on its own branch `test/1.9-chain-p<N>-<name>` from the integration branch `test/1.9-chain` (made by
P0 from origin/1.9 plus the two chain branches), merges `test/1.9-chain` into itself at least daily, and is merged by the integrator.

### Rules that keep the packages apart

- **Files a package owns:** new chapter parts `scenario/<NN><letter>-<name>.mjs` (the runner joins `02a`, `02b` in file order), its side
  tours `side/<name>.mjs`, their coverage files (`coverage/02b.json`, `coverage/side-cpm.json`), its helpers `chain/helpers/p<N>.mjs`.
- **Existing chapter files** are edited only by the chapter's owner package (1: P1, 2: P2, 3 and 10: P3, 4: P4, 5: P6, 6: P7, 7: P8,
  8: P10, 9 and 11: P12); another package adds a part file instead (P1: `02b-moves.mjs`; P5: `04b-cpm.mjs`; P9: `08b-requests.mjs`).
- **Step IDs:** an owner continues its chapter's numbers; a guest part takes a range: `2.200-2.299` (P1), `4.200-4.299` (P5),
  `8.200-8.299` (P9). Never renumber (README).
- **Frozen after P0:** `steps-lib.mjs`, `runner/*`, `run.mjs`, `fixtures.mjs`. A package that needs a runner change asks the integrator
  (one small commit on `test/1.9-chain`); a helper two packages need moves into `steps-lib.mjs` in the integrator's merge.
- **Generated files** (`assertions.json`, `scripts/screenshots/sample/TOUR.md`): never merged by hand. On a conflict take either side,
  run `npm run generate:assertions` / `npm run generate:tour`, commit. Packages do not change old checks, so `assertions.json` normally
  does not change in a package at all.
- **Integrator-only files:** `features.json` (after P0), `budgets.json`, `src/test/e2e/README.md`, `kept-checks.json`,
  `macos-checks.txt`, `chain/lanes.json`, `.github/workflows/*`, `docs/README.md`, `DEVELOPER.md`, `docs/roadmap.md`, `docs/history.md`,
  and every `git rm` of a check.
- **Lift and shift is allowed:** an old check's code may move into a step nearly as it is. P0's `ctx.record(slug, ok, detail)` records an
  assertion from inside `run` and `recorded([...slugs])` declares them as the step's `expect` (so `list-ids.mjs` still sees every ID
  without VS Code); P0's `npm run chain:port -- check-x.mjs` writes the skeleton: steps per section of the check, its `check(...)` calls
  as `ctx.record`, the coverage entries. Merging into existing steps on Contoso (one build instead of five) is better where cheap; the
  port is the fallback that keeps the schedule.
- **Running:** chain runs only through `~/.heavy.sh` (one VS Code + C# server + MSBuild is 4-7 GB); a package runs its own chapter from
  the checkpoint (`CHAPTERS=4 START=4`) or its side tours, with `UNTIL=<step>` (P0) to stop early, never the whole chain. Windows: no
  dispatch per package; the integrator dispatches `test/1.9-chain` (section 5) and posts the failing steps back to their package.

### P0 Foundation (first; one agent; 2026-12-25, done by 12-26 10:00)

1. `test/1.9-chain` from origin/1.9; merge `origin/test/chain-tour-and-ci`, then `origin/test/chain-chapters-10-11` once its agent
   pushed (coordinate through the main session). Typecheck, lint, the chain's jest tests, `CHAPTERS=0` and one chapter locally.
2. `PW_TFM` / `appFramework()` in the chain (on the 10-11 branch): check every chapter's paths follow it; `chain.yml` keeps
   `PW_TFM=net10.0` only for chapter 7 (netcoredbg), the rest on the SDK's version, like the checks.
3. Runner: generic fixtures (`fixture:<path>` with `folder`, `settings`, `rename`), `launch.env`/`executable`/`vsix`/`noFolder`/
   `offline` for side tours, `only: [os]` and `needs: [...]` on steps and side tours (`NOT RUN` with the reason), `ctx.record` +
   `recorded()`, `UNTIL=`. Jest tests in `chainRunner.test.ts` first.
4. `npm run chain:status` and `npm run chain:port` (section 2, 3), with tests.
5. Test changes of section 2 (`e2eAssertionCoverage`, `featureMap` + `affected`, `playwrightReadme` + `kept-checks.json`, budgets keys,
   `checkIsolation`); `features.json` globs for every planned chain file.
6. CI (section 4): `chain.yml` with lanes, on pull requests and pushes to master; the kept-checks lane; `lanes.json` from the CI run's
   step times. One Windows dispatch at the end of P0 (the baseline of failures each package inherits).

Size: no IDs of its own beyond `expect` and `lib/report` (2); about a day of tooling.

### P1-P12

| Pkg | Name | Checks | IDs left | Tier | Starts | Owns | Main work |
|---|---|---:|---:|---|---|---|---|
| P3 | Building, configurations, incidents | 18 | 254 | A | 12-25 | 03, 10, S-configurations | Error List, Configuration Manager/grid (.sln detour), filters, platforms; chapter 10's incidents (external changes, wwwroot, failed evaluation); the 10-11 branch's leftovers |
| P2 | Solution Explorer tree | 18 | 362 | A | 12-25 | 02 | tree basics, menus audit, review fixes, Show All Files, exclude/include, linked files, nesting, hover (Linux-only step), F# order |
| P8 | Run and debug | 11 | 338 | A | 12-25 | 07, S-blazor | startup profiles (93), Exception Settings, dotnet watch, attach, debug console (both C# extensions via S-open-vsx-csharp), inline values |
| P4 | NuGet manager and tools | 11 | 304 | A | 12-25 | 04, S-feeds (with P5: P4 creates it), S-advisories | manager, sources, block updates, in project files, transitive, dotnet tools with a credential feed |
| P12 | Refactorings, Chinese, UI sweep | 17 | 251 | A | 12-25 | 09, 11, S-chinese | refactor-* on Contoso or the refactorings fixture (S-refactorings), code cleanup, accessibility and polish (11), refactorings in Chinese, review-fixes-webviews/batch8 |
| P6 | Project settings and resx | 8 | 296 | B | 12-26 | 05 | Project Properties (every field), Options tab, File Properties, the resx editor (also large) |
| P7 | Tests and .NET Framework | 16 | 223 | B | 12-26 | 06, S-test-frameworks, S-code-coverage, S-netfx | Test Explorer, debug tests, run settings, broken build, the net472/Mono/clr side tour (OS-marked steps) |
| P10 | Publish, scaffolding, EF | 7 | 301 | B | 12-26 | 08, S-entity-framework, S-ef6 | publish (62), EF Core forms (98) and scaffolding on the entity-framework fixture, reverse engineer (SQLite) |
| P9 | Web requests and references | 6 | 290 | B | 12-26 | 08b, S-endpoints, S-grpc, S-service-references | .http and Endpoints Explorer (100), gRPC, OpenAPI, service references (WCF) |
| P1 | Start, paths, drag and drop | 23 | 370 | B | 12-27 | 01, 02b, S-odd-paths, S-two-solutions, S-global-json, S-sdk8, S-find | templates, finding/opening solutions, drag and drop and namespaces (.sln detours), odd folder names, linked folder |
| P5 | Central packages and company networks | 14 | 337 | B | 12-27 | 04b, S-cpm, S-proxy, S-offline | the nine cpm-* checks on one S-cpm side tour, feeds and credential plugin, proxy, offline feeds, tree icons offline |
| P11 | Machine-changing and other-editor side chains | 16 | 324 | C | if a slot is free after 12-27 | S-db-servers, S-docker, S-aspire, S-dev-cert-trust, S-vscodium, S-resharper, S-restricted, S-fresh-profile... | stays separate in 1.9 unless done; `update-path` and `long-day` stay in any case |

**Why this order.** Tier A first: chapters on Contoso that the chain already runs (cheapest per ID, most already mapped: P3 69, P12 99),
and the biggest CI cost (P8's startup-profiles and dotnet-watch, P2's 18 tree checks). Tier B needs fixtures and side tours (P0's generic
fixtures). Tier C changes the machine or starts other editors: the most environment-dependent, the least gained by chaining.

**Rough sizes in agent time:** a lift-and-shift port is 20-40 minutes per check plus runs; merging into existing steps is slower. A tier A
or B package is about 1.5-2 agent days. With six agents from 12-25 evening to 12-28 12:00 (about 2.6 days, minus P0's first half day and
the integrator's slot) there are about 13 agent days for about 20 package days: **expect tier A done, half of tier B, none of tier C**
(about 1,800-2,300 of the 3,652 IDs). The cut line handles the rest (section 5).

## 4. CI

- **`chain.yml` becomes the end-to-end gate:** `on: pull_request` and `push` into master, plus `workflow_dispatch` (system, chapters,
  budget). A matrix of systems (`ubuntu-latest`, `windows-latest`) by **lanes** (`chain/lanes.json`, P0, written from measured step
  times like `ci-chunks.mjs` packs checks): a `start` job per system runs chapters 1-2 and uploads `checkpoint-1`/`checkpoint-2` as an
  artifact; the lanes (`3,10`, `4,5`, `6,7`, `8`, `9,11`, side tours in packs of at most 40 minutes) download it and start with
  `START=`. Each job uploads its `CHAIN_OUT`; a last job merges the `summary.json` files and writes the step summary (failed steps,
  `chain:status` per check).
- **The kept checks run in the same workflow:** a lane calls `playwright-os.yml` (`workflow_call`) with `kept-checks.json`'s list, packed
  by `ci-chunks.mjs` into jobs of up to 60 minutes, so a check that was not migrated by the cut still gates the pull request.
- **macOS:** by hand only (`os=macos-latest`), lanes at most two at a time (`max-parallel: 2`, GitHub's scarce arm64 runners); one full
  run at the 1.9 gate. A failure there blocks the release only for features in today's `macos-checks.txt` set (keys, paths, keychain,
  debugger, processes) that passed on macOS before; known #196 does not.
- **`playwright.yml` stays** for single checks by hand (the kept ones, or an old check during the migration): `checks` empty means the
  kept list, not all 166.
- **Run time target per system:** wall time at most 60 minutes for a pull request (setup about 8, the `start` job about 10, the longest
  lane at most 40), at most 10 jobs per system (today 166), runner minutes at most half of today's full `playwright.yml` run. Measured
  on the 1.9 pull request and written into the roadmap's "Measured before and after".
- CI rules stay: no Linux dispatch (Linux runs locally); Windows dispatches by the integrator only, on `test/1.9-chain`, `gh run watch
  --interval 60` at most, the CI-WAIT hand-back.

## 5. Schedule to the 1.9 release (2026-12-29)

**Capacity.** Six agent slots (30 GB RAM, 15 GB zram); the integrator is the main session (no own slot, but it starts the heavy runs of
merges). Chain runs go through `~/.heavy.sh`: one at a time on the machine unless 8 GB are free, so local VS Code time is the bottleneck:
packages run their chapter or side tour only (5-15 minutes), never the whole chain. Windows comes only from CI: one dispatch of
`test/1.9-chain` takes about 50 minutes; at most four a day.

| When | What |
|---|---|
| 12-25 evening | P0 starts (merges, runner features, status/port scripts). P3, P2, P8, P4, P12 start on the 10-11 branch's state: mapping what the existing steps already cover (`dup:`/`step:` with no new code), then porting in their own files; they merge `test/1.9-chain` as soon as P0 pushes the runner features |
| 12-26 10:00 | P0 done: `test/1.9-chain` pushed with CI lanes; first Windows dispatch (baseline). P0's slot goes to P6, then P7 as the first tier A package finishes |
| 12-26 evening | Integrator: merge what is green on Linux, `generate:*`, Windows dispatch #2; failing Windows steps back to their packages; first deletions of ready checks; merge `test/1.9-chain` into 1.9 |
| 12-27 | Tier A packages finish; P10, P9 start as slots free; P1 and P5 start in the afternoon if slots free. Windows dispatches #3 (midday) and #4 (evening). The `dropped:` proposals of all packages go to the user in one list (evening) |
| 12-28 09:00 | Last Windows dispatch before the cut (#5) on everything merged by 08:00 |
| **12-28 12:00 cut** | Ready checks (`chain:status` 100 % on both) deleted; everything else stays. Packages still running stop and push; their merged steps stay in the chain (they test, and do no harm), their checks stay whole |
| 12-28 afternoon | Integrator: `kept-checks.json` (reason `not migrated in 1.9 (Pn)` per check), e2e README "Checks still separate", `docs/README.md` "Tested systems" (the chain plus N separate checks per system), `DEVELOPER.md`, `budgets.json`, `macos-checks.txt`, roadmap (the chain item back into 1.9 as done for what moved, the rest a 2.0 item listing the kept checks), history. Merge into 1.9; the 1.9 gate starts |
| 12-28/29 | 1.9 gate: full local Linux chain + kept checks; the pull request into master runs `chain.yml` (Linux, Windows) with the kept lane; macOS full run by hand. Failures fixed or, for a step mapped from a check that still exists, the check stays and its IDs are unmapped |
| 12-29 | Release |

**The cut line, exactly:** a check whose IDs are not all mapped and passing on Linux and Windows by 12-28 12:00 is not deleted. It stays
in `src/test/e2e`, in `kept-checks.json` with `not migrated in 1.9 (Pn)`, runs in the PR's kept lane and in `playwright.yml`, and the e2e
README and `docs/README.md` say which ones are still separate. Its partial mappings stay (the chain tests those assertions too); nothing
is deleted on the promise of a later fix. The rest of the migration is a 2.0 roadmap item listing those checks.

## Risks

- **Volume against time.** 3,652 IDs in about 2.6 days with six slots: the plan expects about half to two thirds migrated. The cut line
  keeps the product tested either way (kept checks still gate PRs); the risk is only that "one run per system" is partial in 1.9.
- **Local VS Code time is the bottleneck,** not agents: one heavy chain run at a time. Chapter-only runs, `UNTIL=`, and lift-and-shift
  (fewer reruns) are the answer; if queues pass 30 minutes, the integrator lowers the number of agents rather than raising heavy slots.
- **Windows evidence comes in batches** (about 50 minutes per dispatch, four a day): a Windows-only failure found at 12-28 09:00 cannot be
  fixed before the cut, so its checks stay. Today's Windows-only step failures (2.12/2.13 IDE0130, 4.13 EBUSY, 5.7-5.10, 6.2, 7.18/7.19)
  belong to P2, P4, P6, P7, P8 as first tasks.
- **Flakiness adds up** over a longer chain (today 17-29 failed steps per run on CI): the deletion rule needs a pass on both systems, so
  flaky steps block deletions; a step that fails twice in a row for an environment reason (nuget.org slow, a leftover MSBuild node) gets
  fixed by its package before more porting.
- **Weaker coverage hidden by a mapping:** a step that "covers" an ID without asserting the same thing. The 1-in-10 review, and `ctx.record`
  ports keep the old assertion's own code.
- **Shared-file conflicts:** ownership rules, guest step ranges, generated files regenerated; `steps-lib.mjs` and the runner frozen after
  P0. The agent still working on `test/chain-chapters-10-11` must push before P0 merges it (coordination through the main session).
- **CI length:** a lane over its budget ends the run; `lanes.json` from measurements, re-packed by the integrator after each Windows run.
- **The 1.9 gate is short** (12-28 afternoon to 12-29): a red PR run with many chain failures could hold the release. Fallback: the gate
  may revert the last deletions (the checks come back from git) rather than fix chain steps under time pressure.
- **Memory:** six agents plus a chain run near the 30 GB; `/tmp` is RAM (workspaces under `/var/tmp`, `CHAIN_NUGET_PACKAGES` on disk).

## Open questions for the user

1. P11 (Docker, Aspire, dev-cert trust, VSCodium, ReSharper, Restricted Mode, activation) stays separate in 1.9 and moves with 2.0: OK?
2. `check-update-path` and `check-long-day` stay separate checks for good (reasons above): OK?
3. `dropped:` mappings: one list on 12-27 evening for your OK; without it they stay mapped as nothing and the check stays.
4. macOS at the gate: blocking only for what `macos-checks.txt` covered (keys, paths, keychain, debugger, processes): OK?
