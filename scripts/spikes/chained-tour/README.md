# Chained tour walk (probe)

`walk.mjs` walks [scripts/screenshots/sample/TOUR.md](../../screenshots/sample/TOUR.md), the manual tour of the 1.5 features on the Contoso
sample, in the real VS Code (Code - OSS through Playwright, as `../playwright`): for each step it does the clicks the tour says and checks
that what the tour says happens. Written 2026-12-21/22 to verify the tour before the user's polish pass; kept as the seed of 1.9's chained
Playwright check (one VS Code working through steps in order instead of one job per check). Today each section still starts its own VS Code
on a fresh copy of the sample (`prepareWorkspace()`), so sections don't depend on each other.

Run (Linux, an Xvfb display of its own; `npm run build:dev` first, `npm ci` in `../playwright` once):

```bash
TMPDIR=/tmp/chained-tour PW_SHOTS=/tmp/chained-tour/shots PARTS=tests,nuget ./run.sh   # WALK_DISPLAY (default 86), WALK_TIMEOUT
```

It prints PASS/FAIL/NOTE lines like the checks (exit code 1 on a FAIL). Sections (`PARTS` names) and the tour steps they check:

| Part | Tour section | Checks |
|---|---|---|
| `tests` | Test Explorer (#9, #77) | refresh builds and discovers the three test projects, FailsOnPurpose fails; `net8.0` added: *not built yet* item without a build, removed again; `net9.0` (Shop.Core too) with no .NET 9 runtime: *the .NET 9.0 runtime is not installed*; a broken `<PropertyGroup` : *The project file cannot be read:*, tests stay, recovers |
| `nuget` | NuGet: Block Updates, Package source on Installed | the solution's manager, Installed's Package source (nuget.org keeps every package), Updates lists EF Core Sqlite, Block Updates writes `[10.0.13]` and a lock, Allow Updates writes it back |
| `tools` | Manage .NET Tools | menu entry next to Manage NuGet Packages..., manifest named, dotnet-ef 10.0.13 for the repository, global tools listed, `dotnet ef` command, Updates and the Version list (10.0.x), csharpier installed into and removed from the manifest |
| `ef` | Entity Framework | List Migrations (Pending) on a fresh copy (restore first, #108), Update Database creates shop.db, Add Migration, Update Database to Migration (forward, back asks), Remove Last Migration, Generate SQL Script (unsaved editor), Bundle Migrations (save dialog default, `./efbundle` applies), Optimize DbContext (`CompiledModels/`, #109) |
| `scaffold` | Scaffolding | Add > New Folder, Razor Pages CRUD for Customer (SQLite fixed, tool and package questions, the ten files, Index opens, Shop.Web builds), MVC Controller with views (name, files), a second run refuses to overwrite |
| `aspire` | .NET Aspire Orchestrator Support | own HOME/DOTNET_CLI_HOME; templates offered, Contoso.AppHost/ServiceDefaults, AppHost.cs, references, Program.cs lines, startup project, Aspire CLI offer; Shop.Web second; F5 opens the dashboard logged in (stand-in xdg-open), Products page; the tour's WithReference wiring lists the products |
| `http` | .http files and Endpoints Explorer | Start New Instance, environment status bar and picker, Send request lenses, response view, file/request variables, `{{nope}}` in Problems and underlined, Endpoints Explorer (collapsed, four endpoints, Shop.Web without), click opens code, + appends `@name=string` without a host line |
| `csdebug` | Variable values, Break on specific exceptions, .editorconfig hint | Open VSX C# (netcoredbg): inline values at Quote.cs's return; the exception filters (only noted: netcoredbg greys out Edit Condition); Ctrl+. > Suppress or configure issues > Configure CS0168 severity -> Error, the unsaved `.editorconfig`, the hint |
| `resx` | The .resx editor | table and de column, SoldOut missing / filter, translation saved with Labels.resx, rename and Undo (also Undo after a save, #112), Add Language fr, `?culture=de` in the running app (`dotnet run`) |
| `container` | Container publish | Shop.Api > Publish > Container registry as .tar.gz, ContainerProfile.pubxml, Saved, the archive tagged shop-api:latest |
| `blazor` | Blazor WebAssembly | Set as Startup Project, useVSDbg off (Open VSX), F5: dev server and browser (Brave here), the page driven over its DevTools endpoint (Cart > Add apples), the breakpoint in AddApples, Stop ends app and browser |
| `watch` | dotnet watch keeps its output (#66) | the `global.json` with SDK 9.0.999: the terminal stays with the SDK message and the exit line |
| `perfeature` | Code loaded per feature | empty folder: not running; `test.http`: lenses and running; Contoso: activation time |
| `older` | The older features, briefly | solution folders, status bar `Shop.Web: http`, nesting, the Add submenus, the two warnings only, Sync Namespaces on Discounts |
| `lensprobe`, `lens2probe` | (probes) | Send request lenses with and without the C# extension, around a debug session |

Not automated (or only noted): Visual Studio comparisons and "Look for" remarks (nothing jumps, a teammate in Visual Studio sees the block,
same dialog fields as Visual Studio); Break on specific exceptions and Microsoft's debugger (needs Microsoft's VS Code and C# extension,
CODE_EXECUTABLE); the Aspire dashboard's resources and traces (only its login URL and the apps' answers); the container push to a local
registry (podman); Ctrl+F5 in the default browser; the after-a-clone Restore Tools message (needs a user without the cached dotnet-ef);
Configure Startup Projects with Shop.Api and Shop.Web; Extract Interface. Linux only (Xvfb, the xdg-open stand-in, `ps`, `tar`).
