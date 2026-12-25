# Credits: features from other Solution Explorers

Shinobi brings the good ideas of other MIT-licensed Solution Explorers for VS Code into one extension, in Visual Studio's way where Visual Studio has one. They are tested like the rest (unit tests, integration tests with the real `dotnet`, automated checks in the real VS Code).

This page lists what we took or are taking from each project, and its state.

Most entries are ideas built our own way. Where code was copied, the entry says so, the file names its source, and its MIT notice is in `THIRD_PARTY_NOTICES.txt` (that covers the copied code only).

The licences of everything the package contains: [Privacy and licences](privacy.md#licences).

States:

- **Done** (with the release it came in)
- **Planned**
- **On request** (built when someone asks for it)
- **Not planned** (with the reason)

## C# Solution Explorer (jomblebee)

[Jomblebee/csharp-solution-explorer](https://github.com/Jomblebee/csharp-solution-explorer), MIT.

Its Solution Explorer, Dependencies, NuGet manager, tests view, item templates, project commands, startup project and file nesting were already part of Shinobi.

| Feature | State | Ours |
|---|---|---|
| Project Properties editor: Application, Build, Package and Debug pages, where each value comes from, launch profile editing (their property scanner, writer and classification, the launchSettings.json reader and writer, ported with their tests) | Done, 1.1.0 | [Project Properties](project-properties.md) |
| Dependencies tree: nested project references (expand into their dependencies, as in Visual Studio) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md#dependencies) |
| Dependencies tree: a note when a package has a newer version | Done, 1.2.0 | [Solution Explorer](solution-explorer.md#dependencies) |
| Update to Latest Version on a package in the tree | On request: updating is the NuGet manager's job (Update... opens it at the package) | [Roadmap](roadmap.md#on-request) |
| Build options (parallel project builds, MSBuild node reuse) | Done, 1.2.0 | [Settings](settings.md) |
| Options tab (the settings grouped like Visual Studio's Tools > Options) | Done, 1.3.0: Visual Studio's page names in a tree, User or Workspace, where each value comes from, live with VS Code's settings | [Settings](settings.md#the-options-tab) |
| Test output verbosity | Done, 1.3.0 | [Tests](tests.md#output-verbosity) |
| Test Run Dashboard: only its time estimate, in the status bar during a run (VS Code's Testing view already shows the rest) | Done, 1.3.0 | [Tests](tests.md#time-left) |
| Code coverage | Done, 1.3.0: Run with Coverage with the collector the project references (coverlet, Microsoft's), the target frameworks merged, cleared when the code changes; a script's reports shown too | [Tests](tests.md#code-coverage) |
| Status bar: startup project and launch profile | Done, 1.3.0: one item (the profile after the project, as Visual Studio's start button), a click opens one picker | [Run & Debug](run-and-debug.md#startup-project) |
| Debugging in an external terminal with netcoredbg | Planned | |
| Own debugger when no C# extension is installed | Planned | |
| Own C# language server when no C# extension is installed | Planned | |
| Add Package... quick pick in the tree | On request: Visual Studio has none, Manage NuGet Packages covers it | [Roadmap](roadmap.md#on-request) |
| F5 ignoring `launch.json` | Not planned: F5 already starts the startup project, `launch.json` stays yours | |
| Test detection from source text | Not planned: tests come from the test platform, as in Visual Studio | |

## vscode-solution-explorer (Fernando Escolar)

[fernandoescolar/vscode-solution-explorer](https://github.com/fernandoescolar/vscode-solution-explorer), MIT, the Solution Explorer many VS Code users started with.

Most of what it does was already part of Shinobi: opening and finding solutions, the tree, file and folder commands, solution folders and items, projects, references, packages, the NuGet sources, build, run, test, pack and publish, Sync Namespaces, file nesting, drag and drop, the startup project. Project files are edited in place, keeping their formatting.

| Feature | State | Ours |
|---|---|---|
| Pasting a file into its own folder makes a copy (`Name - Copy.cs`, as in Visual Studio) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| Project icons by kind (web, test, library) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| wwwroot after Properties, with its own icon | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| Keys for Add New Item (Ctrl+Shift+A) and Add Existing Item (Shift+Alt+A) | Done, 1.2.0 | [Keyboard shortcuts](keyboard-shortcuts.md) |
| `.sln` syntax highlighting (their grammar, `syntaxes/sln.grammar.json`) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| Open in Solution Explorer from VS Code's Explorer | Done, 1.2.0 | [Solution Explorer](solution-explorer.md#opening-a-solution-or-project-file) |
| The C# language server follows the solution open in the Solution Explorer (`dotnet.defaultSolution`) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| Preview of the selected file on a single click (Visual Studio's Preview Selected Items) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| Add As Link (asked for in their issues) | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| Opening solution filters (`.slnf`), with Save As Solution Filter (asked for in their issues, #288) | Done, 1.3.0 | [Solution Explorer](solution-explorer.md#solution-filters) |
| Add New Item on the solution and solution folders (asked for in their issues, #226) | Done, 1.3.0 | [Solution Explorer](solution-explorer.md#the-tree) |
| Any MSBuild project in the solution shows with its files and builds (`.dcproj`, `.shproj`, `.wixproj`, ...; their #327); `.esproj` (the JavaScript project of the ASP.NET Core with React/Angular/Vue templates) and SDK-style `.sqlproj` with their own icons | Done, 1.3.0 | [Solution Explorer](solution-explorer.md#other-project-types) |
| Convert to Central Package Management (`Directory.Packages.props`) | Done, 1.3.0 | [NuGet](nuget.md#convert-to-central-package-management) |
| NuGet versions and completion in project files and `Directory.*.props`: completion of ids and versions, the newer version in the hover, outdated versions underlined (a decoration, not a warning), quick fix to the NuGet manager (their issues #337, #318, #316 checked) | Done, 1.3.0 | [NuGet](nuget.md#in-project-files) |
| Move projects and solution folders with Cut and Paste | Done, 1.2.0 | [Solution Explorer](solution-explorer.md#drag-and-drop) |
| Update... on a package in the tree | Done, 1.2.0 | [NuGet](nuget.md) |
| Refresh button | Done, 1.2.0 | [Solution Explorer](solution-explorer.md) |
| The tree follows the active solution configuration | Done, 1.3.0 | [Solution Explorer](solution-explorer.md#toolbar) |
| Pre-build and post-build events in Project Properties (asked for in their issues, #17) | Done, 1.3.0 | [Project Properties](project-properties.md#build-events) |
| The Solution Explorer inside VS Code's Explorer | Done, 1.3.0 | [Solution Explorer](solution-explorer.md#moving-the-solution-explorer) |
| F# compile order: Add Above/Below, Move Up/Down (asked for in their issues, #131, #270, #282) | Done, 1.3.0 | [Solution Explorer](solution-explorer.md#f-compile-order) |
| `dotnet` output on Windows with a non-UTF-8 code page | Done, 1.3.0: not affected, checked on a Windows runner (code page 437) with a project in `Projekt-測試-ü` | |
| Several solutions side by side in one tree | Not planned: Visual Studio has one solution open; Open Solution switches | [Solution Explorer](solution-explorer.md) |
| Custom terminal commands for each action | Not planned: Visual Studio has no such thing; build settings belong in `Directory.Build.props` and publish profiles | |
| Per-repository file templates (handlebars) | Not planned: custom item templates are `dotnet new` templates, as in Visual Studio | [Templates](templates.md) |

## Other Solution Explorers

Checked 2026-12-04, ideas only (no code taken):

| Feature | From | State | Ours |
|---|---|---|---|
| Entity Framework: Generate SQL Script..., Update Database to Migration... | [DotNav](https://github.com/nguyentuan0307/DotNav) (MIT) | Done, 1.3.0 | [Entity Framework](entity-framework.md) |
| Entity Framework: List Migrations, Bundle Migrations, Optimize DbContext | DotNav | Done, 1.5.0 | [Entity Framework](entity-framework.md) |
| Projects outside the opened folder as workspace folders | [VS Solution Explorer](https://github.com/Andrea-Bruno/vs-solution-explorer) (MIT, a fork of C# Solution Explorer) | On request | [Roadmap](roadmap.md#on-request) |
| NuGet manager: Update Patch / Update Minor / Update All, each update marked with its size | [lazydotnet](https://github.com/ckob/lazydotnet) (MIT) | Done, 1.9.0 | [NuGet](nuget.md#updates-by-size) |
| NuGet manager: fix a vulnerable transitive package by updating the package that brings it | [SharpLsp](https://github.com/Nimblesite/SharpLsp) (MIT) | Done, 1.9.0 | [NuGet](nuget.md#fixing-a-vulnerable-transitive-package) |
| Move a package many projects reference into `Directory.Build.props` | [SharpLsp](https://github.com/Nimblesite/SharpLsp) (MIT) | Done, 1.9.0 | [NuGet](nuget.md#move-shared-packages-to-directorybuildprops) |
