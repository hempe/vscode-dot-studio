# Visual Studio comparison

What this extension does compared with Visual Studio 2022, feature by feature: what is supported, what works differently, what is not planned (and why), and what is still to come. The goal is the daily work of a team that builds modern .NET (SDK-style projects, web apps, libraries, tests, NuGet feeds) without Windows or Visual Studio; Visual Studio features that VS Code or the C# extension already cover are not rebuilt here.

**Status:** ✅ supported · ≈ works differently (see the note) · ➖ the editor or the C# extension does it · ❌ not planned (a GitHub issue changes that where it says so) · 🔜 planned

## Solution and projects

| Visual Studio | Here | |
|---|---|---|
| Solution Explorer with `.sln` and `.slnx` | The same tree for both formats; edits keep the file's formatting. Offers to convert `.sln` to `.slnx` | ✅ |
| Solution folders and solution items | Add, rename, remove, move by drag and drop | ✅ |
| Add New Project / New Item | Wizards over `dotnet new`: templates, options, your own item templates; the SDK `global.json` picks is used. C# templates only where a template has several languages, no F# or Visual Basic projects from the wizard yet ([#195](https://github.com/hempe/vscode-dot-studio/issues/195)) | ≈ |
| Add Existing Project / Item, Add Project Reference, Add Assembly Reference | All three, with a circle check for project references; drop a project onto Dependencies to reference it | ✅ |
| Dependencies node (Packages, Projects, Assemblies, Analyzers, Frameworks) | The same, with transitive packages expanding level by level and the source generators' output | ✅ |
| Files follow the project's items, Show All Files, Exclude From Project | From MSBuild's evaluation; linked files with a badge. SDK-style projects only | ✅ |
| Nested files (`Index.cshtml` › `.cs`), file icon themes | Visual Studio's nesting rules (Off / Default / Web); your VS Code file icon theme | ✅ |
| Unload / Reload Project | Remembered per workspace; the solution builds without it | ✅ |
| Other project types (`.sqlproj`, `.esproj`, `.shproj`, `.dcproj`, `.vcxproj`...) | Shown with their files and built with `dotnet build`, SQL and JavaScript projects with their own icons; none of their designers or type-specific commands (schema compare, publish to a database, npm scripts, Docker launch) | ≈ |
| Multiple startup projects, launch profiles | Set as Startup Project, profile choice, `.slnLaunch` profiles shared with Visual Studio. The choice lives in `.vscode/` | ≈ |
| Configuration Manager | Configurations, platforms and each project's mapping, written to `.sln` and `.slnx`; a project's own configurations and platforms with `<New...>` and `<Edit...>` in its dropdowns, written to the project file ([Configuration Manager](configuration-manager.md#a-projects-own-configurations-and-platforms)) | ✅ |
| Sync with Active Document, Collapse All | Both, in the toolbar and on keys | ✅ |
| Search in Solution Explorer (Ctrl+;) | Ctrl+P and Sync with Active Document cover it | ➖ |
| Types and members under a `.cs` file | VS Code's Outline view and breadcrumbs show them for the open file | ➖ |
| Project Properties pages | [Application, Build, Package and Debug pages](project-properties.md) for the common settings and the [pre-build and post-build events](project-properties.md#build-events), with where each value comes from (set here, inherited from `Directory.Build.props`, default, conditional, overridden by `Directory.Build.targets`); other properties through Edit Project File | ✅ |
| Tools > Options | The [Options tab](settings.md#the-options-tab) shows this extension's settings on Visual Studio's pages (Projects and Solutions, NuGet Package Manager, Test, ...), written to VS Code's user or workspace settings; VS Code's own options are in its Settings editor | ✅ |
| Launch Profiles editor | The Debug page of the Properties tab: add, rename, duplicate, delete and edit profiles; Open Launch Settings opens the file | ✅ |
| Properties window with Build Action and Copy to Output Directory per file | [File Properties](file-properties.md) (F4 or Properties on a file): Build Action, Copy to Output Directory, Custom Tool, Custom Tool Namespace, written as Visual Studio writes them. A tab for the file you press F4 on, not a window that follows the selection | ≈ |
| Solution filters (`.slnf`) | Opened from Open Solution, Open in Solution Explorer or without a folder: the other projects unloaded and hidden, the funnel and "(n of m projects)" on the solution, Show/Hide Unloaded Projects, Save As Solution Filter..., Load Direct Dependencies / Load Entire Dependency Tree; builds and the C# language server get the loaded projects only | ✅ |
| Old-style (non-SDK) projects, `packages.config`, ASP.NET on IIS Express | SDK-style `net4x` projects load, build and run with Mono; the old format is not supported | ❌ |
| Manage User Secrets | Opens `secrets.json` in your profile, adds a `UserSecretsId` first | ✅ |
| Pack, Publish | Pack on libraries; Publish with Folder, container registry and Azure App Service profiles (see below) | ✅ |

## Build, run and debug

| Visual Studio | Here | |
|---|---|---|
| Build, Rebuild, Clean, Ctrl+Shift+B | The same, from the tree, the toolbar and the keys; unloaded projects left out | ✅ |
| Error List | A sortable, filterable table; the Solution Explorer marks files, folders and projects. Errors come from the last build; for open files the language server's live results replace the build's, as in Visual Studio's "Build + IntelliSense"; its error and warning counts are in the status bar, a click opens it | ≈ |
| F5 / Ctrl+F5, Start New Instance | The same, through VS Code's Run and Debug with a `Startup` configuration | ✅ |
| Blazor WebAssembly: F5 debugs the app in the browser | The same for a standalone app and a Blazor Web App's server, in the first Chromium-based browser installed (Edge, Chrome, Chromium, Brave, Vivaldi, Opera); no browser dropdown. See [Blazor WebAssembly](run-and-debug.md#blazor-webassembly) | ≈ |
| .NET Aspire: F5 on the AppHost, the dashboard, breakpoints in the services | F5 and Ctrl+F5 start the AppHost and open the dashboard logged in; breakpoints in the services need Microsoft's C# extension with Microsoft's Aspire extension, otherwise only the AppHost is debugged. See [.NET Aspire](run-and-debug.md#net-aspire) | ≈ |
| .NET Aspire: Add > .NET Aspire Orchestrator Support on a web or worker project | The same: AppHost and ServiceDefaults from `dotnet new` (the templates offered for install), the project registered and referencing ServiceDefaults, the AppHost made the startup project. See [Add .NET Aspire Orchestrator Support](run-and-debug.md#add-net-aspire-orchestrator-support) | ✅ |
| Debugger (breakpoints, Watch, Call Stack) | VS Code's Run and Debug view with the C# extension's debugger; the Immediate window is the Debug Console; DataTips are the hover, and the stopped method's variable values also show at the end of the lines ([Variable values in the editor](run-and-debug.md#variable-values-in-the-editor)) | ➖ |
| Exception Settings window (Ctrl+Alt+E) | The same in an editor tab: Common Language Runtime Exceptions with the Break When Thrown checkbox, Continue When Unhandled in User Code in a type's context menu (Additional Actions column), search, Add, Remove, Restore to Default; Break When This Exception Type Is Thrown / Don't Break on This Exception Type from the Call Stack section while stopped on an exception (Visual Studio has them in the exception helper). Per workspace, applied to running sessions too, with both C# extensions. No other categories (C++, JavaScript, Managed Debugging Assistants) and no conditions per type (Except when thrown from module). See [Exception Settings](run-and-debug.md#exception-settings) | ≈ |
| Hot Reload | Start with dotnet watch (Hot Reload) runs `dotnet watch` without the debugger; with the debugger attached it is not possible with either debugger (the runtime refuses changes while one is attached) | ≈ |
| Edit and Continue | Not available with netcoredbg | ❌ |
| Parallel Stacks, Parallel Tasks | Not in either C# extension's debugger; the Call Stack section lists every thread, and `dotnet-dump analyze` has `parallelstacks` for a dump | ❌ |
| IntelliTrace (step back, historical debugging) | Visual Studio Enterprise only; neither debugger records history | ❌ |
| Snapshot Debugger | Deprecated by Microsoft and gone from the latest Visual Studio 2022; dotnet-monitor and ProcDump are what it points to | ❌ |
| Diagnostic Tools, profiler | The `dotnet-trace`, `dotnet-counters` and `dotnet-gcdump` tools | ❌ |
| Attach to Process | A picker of the running .NET programs | ✅ |
| .NET Framework projects | SDK-style `net48` projects build, run and debug with Mono on Linux and macOS; WinForms and WPF designers need Windows | ≈ |
| HTTPS development certificate prompt | Offers to trust it when an `https://` profile starts | ✅ |
| Publish: Folder, Azure App Service, container registry, FTP, IIS Web Deploy | Folder and container registry profiles (.NET SDK container build: registry, image name, tag, base image, runtime; also to a `.tar.gz` file) shared with Visual Studio; Azure App Service profiles (Zip Deploy and Web Deploy, slots, imported ones) publish with zip deploy to an existing app, and New profile picks the subscription and the app ([Publish](publish.md#azure-app-service)); creating an app, Dockerfile-built container profiles, FTP and IIS are listed and publish from Visual Studio | ≈ |
| Remote debugging over SSH | Not a Visual Studio feature for .NET either (it attaches over SSH) | ❌ |
| Docker launch profiles | Written by hand | ❌ |

## NuGet

| Visual Studio | Here | |
|---|---|---|
| Browse, Installed, Updates, Consolidate | All four, for a project or for the solution; Install, Update and Uninstall for several projects at once | ✅ |
| Transitive packages | A collapsible section with what brings each in; Install on one pins it | ✅ |
| Central Package Management | `Directory.Packages.props` edited in place: `PackageVersion`, `VersionOverride`, `GlobalPackageReference` (with opt-outs), versions written as properties, imported props files; Set for This Project Only; a confirmation before a change reaches other projects. Pinned transitive packages (`CentralPackageTransitivePinningEnabled`) get no update offer | ✅ |
| Vulnerable and deprecated packages | Labels with severity and advisory links, the replacement for a deprecated one, filters in Installed | ✅ |
| Package source dropdown | All or one source, plus Refresh | ✅ |
| Package Sources options page, Package Source Mapping | Opt-in (`shinobi.nuget.packageSources`): a Sources tab; mapping shown in the details and respected by Browse | ✅ |
| Private feeds | The `NuGet.Config` files NuGet reads, tokens as `ClearTextPassword` (a token prompt when a feed rejects); the Azure Artifacts Credential Provider for restore and the build, not for the manager's search ([#194](https://github.com/hempe/vscode-dot-studio/issues/194)); DPAPI-encrypted passwords are not read by the manager, on Windows either ([#193](https://github.com/hempe/vscode-dot-studio/issues/193)) | ≈ |
| Local folders as sources | Used by restore and browsed in the manager like a feed (`.nupkg` files directly in the folder or the `<id>/<version>/` layout, also `C:\` and UNC paths): Browse, Installed, Updates and Consolidate, with versions, description, icon and README from the package; Browse... on the Sources tab ([NuGet](nuget.md#local-folders-as-package-sources)) | ✅ |
| Package Manager Console | The `dotnet` CLI in the terminal | ❌ |
| Projects that target several frameworks, with different packages each | Only the first framework is evaluated | 🔜 |
| `packages.config` | Not supported | ❌ |

## Tests

| Visual Studio | Here | |
|---|---|---|
| Test Explorer | VS Code's Testing view for xUnit, NUnit, MSTest and TUnit on Microsoft.Testing.Platform and VSTest; run and debug from the gutter and from the tree; follows edits of the test project files before a build, names a missing .NET runtime | ≈ |
| Run settings (`.runsettings`) | Used when MSBuild names the file (`RunSettingsFilePath`), with its environment variables and, for VSTest, parallelism; see [Tests](tests.md#run-settings) | ✅ |
| Code coverage | **Run with Coverage** in VS Code's Testing view, with the collector the project references (coverlet or Microsoft's); covered and missed lines in the Test Coverage view and the editor gutter, and Cobertura files a coverage script writes show there too; see [Tests](tests.md#code-coverage) | ≈ |
| One build for the whole selection | One build per test project | ≈ |
| Live Unit Testing | Visual Studio Enterprise only; `dotnet watch test` in a terminal reruns a project's tests on every save | ❌ |

## Editing and refactoring

| Visual Studio | Here | |
|---|---|---|
| IntelliSense, live errors, Go to Definition, Find References, refactorings | The C# extension's Roslyn server | ➖ |
| Code analysis: CA and IDE rules, analyzer packages, `.editorconfig` severities, Configure severity from Ctrl+. | The C# extension's Roslyn server for open files and the build for all; see [Code analysis](code-analysis.md) | ➖ |
| Code Cleanup | `dotnet format` with `.editorconfig`; no Visual Studio cleanup profiles, no sorting of usings | ≈ |
| Sync Namespaces | Changes namespaces to match the folders and updates references | ✅ |
| Extract Interface dialog (members, name, new file, generic constraints) | [Refactorings](enhanced-refactorings.md): our own action next to the server's | ✅ |
| Move to namespace | [Move Type to Namespace](enhanced-refactorings.md#move-type-to-namespace): any namespace, with the usings of every place that uses the type | ✅ |
| Extract members to a partial class, Extract Superclass, Extract Class, Pull Members Up, Push Members Down, Use Base Type Where Possible, Convert Abstract Class ↔ Interface (Rider's) | [Refactorings](enhanced-refactorings.md), each compiled before it is applied | ✅ |
| Extract Method / Local Function | The server's own, plus a variant [checked by the compiler](enhanced-refactorings.md) that repairs unassigned `out` parameters | ✅ |
| Change Signature | [Change Signature](enhanced-refactorings.md#change-signature): reorder, add, remove, rename, retype; the callers, overrides, implementations and documentation follow | ✅ |
| Task List (`// TODO`) | VS Code's extensions for TODO comments | ❌ |
| `.resx` editor, Resource Explorer | [Resource editor](resx-editor.md): name, neutral value, a column per culture and comment; add, rename and remove across the culture files, missing translations. No images or files (in the XML), no placeholder check; `Designer.cs` comes from the build, not the editor | ≈ |
| Settings designer (`Settings.settings`) | Not offered: .NET Framework-era settings, modern .NET uses `appsettings.json`; its code generator exists only in Visual Studio, so the `.settings` file and `Settings.Designer.cs` are edited as text | ❌ |
| T4 templates, Run Custom Tool | Not offered (legacy): the open source `dotnet-t4` tool, or the `T4.BuildTools` package at build time, runs most templates; not those that use Visual Studio's host (`EnvDTE`) | ❌ |
| Git | VS Code's Source Control view | ➖ |
| `.http` files, Endpoints Explorer | Send request, environments, request variables in Visual Studio's format; Endpoints Explorer reads the C# files (no Debug link, no endpoints found at run time); see [.http files](http-files.md) | ✅ |

## Connected services and data

| Visual Studio | Here | |
|---|---|---|
| Connected Services: WCF Web Service | Add, Update and Remove a service reference with `dotnet-svcutil`, files in `Connected Services/` | ✅ |
| Connected Services: gRPC | `.proto` file or URL as a `<Protobuf>` item with the gRPC packages; Update and Remove | ✅ |
| Configure Service Reference dialog | Configure Service Reference... on the reference: address (URL or WSDL file), namespace, message contracts, collection and dictionary types, type reuse (all or selected referenced packages and projects), access level, synchronous operations; regenerates with `dotnet-svcutil` ([Connected Services](connected-services.md#wcf-configure)) | ✅ |
| Connected Services: OpenAPI | Add Service Reference... > OpenAPI: Visual Studio's dialog (URL or file, namespace, class name, C# or TypeScript, NSwag options), the `<OpenApiReference>` item and NSwag's packages; Update (says what changed), Configure, View Generated Code, Remove. Not Kiota, which Visual Studio's Connected Services do not offer either ([Connected Services](connected-services.md#openapi)) | ✅ |
| Entity Framework migrations (Package Manager Console) | Add Migration, List Migrations, Update Database (also to a migration), Generate SQL Script, Bundle Migrations, Remove Last Migration, Optimize DbContext, Drop Database in the project's Entity Framework submenu, each in a form with the Package Manager Console's parameters (startup project, DbContext project, DbContext, connection string) and the command line it runs, over `dotnet ef` ([Entity Framework](entity-framework.md#the-forms)); Entity Framework 6 in SDK-style projects: Enable Migrations, Add Migration, List Migrations, Update Database and Generate SQL Script with the package's `ef6` ([Entity Framework 6](entity-framework.md#entity-framework-6)) | ✅ |
| Reverse engineering a database (`Scaffold-DbContext`, EF Core Power Tools) | Entity Framework > Reverse Engineer...: EF Core Power Tools' wizard (SQL Server, SQLite, PostgreSQL; tables, views, stored procedures, functions; its options) with its engine `efcpt` and its `efpt.config.json`, and Refresh from Database ([Entity Framework](entity-framework.md#reverse-engineer-database-first)) | ✅ |
| Scaffolding ("New Scaffolded Item") | Add > New Scaffolded Item... on web projects and their folders: MVC and API controllers (empty, read/write, Entity Framework), Razor views (with MVC), minimal API endpoints (with and without Entity Framework), Razor pages (empty, Entity Framework CRUD), Razor components (empty, Entity Framework CRUD, with Blazor) and Identity, with `dotnet aspnet-codegenerator`; not MVC Area, Blazor Identity, Entra ID ([Scaffolding](scaffolding.md)) | ✅ |
| SQL Server Object Explorer | Microsoft's SQL Server extension in VS Code | ➖ |

## Planned, and what changes it

- **Planned:** per-framework packages for multi-targeted projects ([the roadmap](roadmap.md#per-framework-packages-hard-and-error-prone-so-last)), only if the team's real project files need it.
- **To be built when someone opens an issue:** Solution Explorer search, Docker profiles, Windows-encrypted NuGet credentials, refactorings the Roslyn server lacks, accessibility of the views.
- **Not possible today:** Edit and Continue and Hot Reload with the debugger attached (with either C# extension's debugger; only Visual Studio and C# Dev Kit have it); running Windows-only workloads (WinForms and WPF designers, IIS Web Deploy) off Windows.

## How the pieces fit together

What works differently from Visual Studio, and why:

- **Two extensions, not one IDE.** This extension is the Visual Studio layer: Solution Explorer, NuGet, Error List, Test Explorer, wizards, publish. Editing C# (IntelliSense, live errors, navigation, refactorings, Razor) and the debugger come from a C# extension: Microsoft's `ms-dotnettools.csharp`, or `muhammad-sammy.csharp` in VSCodium and other Open VSX editors. Some of its own features overlap with this extension; where it allows, this extension switches them off (see [Settings](settings.md)).
- **The startup project lives in `.vscode/`.** Visual Studio keeps the startup project and launch profile in `.vs/` per user. Here "Set as Startup Project" writes a `Startup` configuration to `.vscode/launch.json` and a `StartupPreBuild` task to `.vscode/tasks.json`. Commit them to give the team a default, or add them to `.gitignore` to keep the choice personal. F5 runs whatever configuration is selected in VS Code's Run and Debug view, `Startup` by default.
- **Run and Debug is VS Code's.** Variables, Watch, Call Stack and Breakpoints (including exception breakpoints, see [Break on specific exceptions](run-and-debug.md#break-on-specific-exceptions)) are VS Code's Run and Debug view; Visual Studio's Immediate window is the Debug Console. Diagnostic Tools and Edit and Continue aren't there. Hot Reload is **Start with dotnet watch (Hot Reload)** (`dotnet watch`, without the debugger); see [Run & Debug](run-and-debug.md).
- **Errors are reliable after a build.** As in Visual Studio, the Error List and the markers in the Solution Explorer come from the last build; for open files the C# language server's live results replace the build's (a fixed error leaves at once), other files keep the build's unless you set `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"`.
- **Generated code is from the last build.** Dependencies > Analyzers shows what the source generators wrote in the last build started by this extension, not live like Visual Studio. A project that was up to date before needs one Rebuild.
- **Tests run in VS Code's Testing view.** Microsoft.Testing.Platform and VSTest projects show there, with icons in the editor gutter. Use them (or Run Tests / Debug Tests in the Solution Explorer, see [Tests](tests.md)); the C# extension's "Run/Debug Tests in Context" menu items go through VSTest and fail for Microsoft.Testing.Platform projects without `Microsoft.NET.Test.Sdk`.
- **No Windows-only credentials.** Visual Studio encrypts NuGet passwords and publish passwords with Windows DPAPI, which nothing outside Windows can read, and which the NuGet manager does not read on Windows either ([#193](https://github.com/hempe/vscode-dot-studio/issues/193)). Store NuGet tokens as `ClearTextPassword` (the NuGet manager's "Enter New Token..." does that); the Azure Artifacts Credential Provider signs in restore and the build, but not the NuGet manager's search and update checks ([#194](https://github.com/hempe/vscode-dot-studio/issues/194)).
- **Publish is Folder, container registry and Azure App Service for now.** Profiles in `Properties/PublishProfiles/` are shared with Visual Studio; container images are built with the .NET SDK, not from a Dockerfile; Azure App Service profiles publish to an existing app with zip deploy (the Web Deploy ones too). FTP and IIS profiles are listed but publish from Visual Studio.
- **The tree follows the project's items.** Files a `<Compile Remove>` or `DefaultItemExcludes` leaves out are hidden, and linked files from other folders appear with a link badge. Show All Files greys the excluded ones out, and Exclude From Project writes the `Remove` items and Include In Project deletes them (or adds `Include` items with the item type for files the defaults leave out), like Visual Studio; see [Show All Files and linked files](solution-explorer.md#show-all-files-and-linked-files). Old-style projects (non-SDK) have no Exclude / Include entries. Unlike Visual Studio's classic Solution Explorer, which shows items with a `Condition` in every configuration, the tree shows the items and packages of the configuration chosen in the toolbar (see [Toolbar](solution-explorer.md#toolbar)).
- **Keyboard shortcuts are VS Code's**, except for the ones this extension adds like Visual Studio's: F2 rename, Delete, Ctrl+C/X/V in the tree, Ctrl+Shift+B build, Ctrl+F5 run without debugging, Ctrl+[, S sync with the active document, Ctrl+K, Ctrl+E and Ctrl+Alt+L. Debugging and navigation keys are mostly the same; [Keyboard shortcuts](keyboard-shortcuts.md) lists where Visual Studio's keys differ.
- **Sync Namespaces** on a project or folder changes the namespaces to match the folders and updates the references, through the C# language server; see [Sync Namespaces](sync-namespaces.md).
- **Code Cleanup** formats, removes unused usings and applies `.editorconfig` fixes like Visual Studio's, from the tree and with Ctrl+K, Ctrl+E, but reads no Visual Studio cleanup profiles and does not sort usings; see [Code Cleanup](code-cleanup.md).
- **`.editorconfig`.** The C# extension applies `.editorconfig` to C# code; for other files VS Code needs the EditorConfig extension.
- **Databases.** Visual Studio's SQL Server Object Explorer isn't part of this extension. In VS Code, Microsoft's SQL Server (mssql) extension (`ms-mssql.mssql`) connects to SQL Server and Azure SQL and runs queries; in VSCodium, look for a database client on Open VSX. Entity Framework migrations run with `dotnet ef` in the terminal.
- **Attach to Process** is a picker (**.NET: Attach to Process...**, palette and the arrow next to Start in the toolbar) that lists the running .NET programs; the launch configuration is the fallback. See [Run & Debug](run-and-debug.md#attach-to-process).
- **Not on Linux and macOS at all:** running .NET Framework projects natively (SDK-style ones that target `net48` load and build, and run and debug with Mono, see [Run & Debug](run-and-debug.md#net-framework-projects-on-linux-and-macos)), WinForms and WPF designers, IIS Web Deploy, and anything else that needs Windows.
