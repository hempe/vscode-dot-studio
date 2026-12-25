# Visual Studio comparison

What this extension does compared with Visual Studio 2022, feature by feature: what is supported, what works differently, what is not planned (and why), and what is still to come. Where each window and menu entry is: [Coming from Visual Studio](coming-from-visual-studio.md).

The goal is the daily work of a team that builds modern .NET (SDK-style projects, web apps, libraries, tests, NuGet feeds) without Windows or Visual Studio. Visual Studio features that VS Code or the C# extension already cover are not rebuilt here.

**Status** (the last column of each table):

| Mark | Meaning |
|---|---|
| ✅ | supported |
| ≈ | works differently (see the note) |
| ➖ | the editor or the C# extension does it |
| ❌ | not planned (a GitHub issue changes that where it says so) |
| 🔜 | planned |

## Solution and projects

The Solution Explorer, project files, references and the project-level dialogs.

| Visual Studio | Here | |
|---|---|---|
| Solution Explorer with `.sln` and `.slnx` | The same tree for both formats; edits keep the file's formatting. Offers to convert `.sln` to `.slnx` | ✅ |
| Solution folders and solution items | Add, rename, remove, move by drag and drop | ✅ |
| Add New Project / New Item | Wizards over `dotnet new`: templates, options, your own item templates; the SDK `global.json` picks is used. C#, F# and Visual Basic projects with Visual Studio's language filter; built-in C#, F# and Visual Basic items | ≈ |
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
| Help > Send Feedback > Report a Problem | **.NET: Report Issue...** collects the versions, the .NET SDKs and the newest log lines into a GitHub issue that you review and edit before your browser opens it; no recording of steps, no screenshots, nothing sent by the extension itself. See [Report Issue](troubleshooting.md#report-issue) | ≈ |
| Launch Profiles editor | The Debug page of the Properties tab: add, rename, duplicate, delete and edit profiles; Open Launch Settings opens the file | ✅ |
| Properties window with Build Action and Copy to Output Directory per file | [File Properties](file-properties.md) (F4 or Properties on a file): Build Action, Copy to Output Directory, Custom Tool, Custom Tool Namespace, written as Visual Studio writes them. A tab for the file you press F4 on, not a window that follows the selection | ≈ |
| File > Recent Projects and Solutions, the start window's recent list | [Recent Projects and Solutions...](solution-explorer.md#recent-projects-and-solutions) in the toolbar's `...` menu and the command palette, and the list in an empty Solution Explorer: solutions, filters and projects, newest first; Pin to Top, open in a new window, **×** takes one off. VS Code's File > Open Recent reopens folders, not a solution of a folder | ✅ |
| Solution filters (`.slnf`) | Opened from Open Solution, Open in Solution Explorer or without a folder: the other projects unloaded and hidden, the funnel and "(n of m projects)" on the solution, Show/Hide Unloaded Projects, Save As Solution Filter..., Load Direct Dependencies / Load Entire Dependency Tree; builds and the C# language server get the loaded projects only | ✅ |
| Old-style (non-SDK) projects, `packages.config`, ASP.NET on IIS Express | SDK-style `net4x` projects load, build and run with Mono; the old format is not supported | ❌ |
| Manage User Secrets | Opens `secrets.json` in your profile, adds a `UserSecretsId` first | ✅ |
| Pack, Publish | Pack on libraries; Publish with Folder, container registry and Azure App Service profiles (see below) | ✅ |

## Build, run and debug

Building, starting, debugging and publishing.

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
| Edit and Continue | Not available with either C# extension's debugger (only Visual Studio and C# Dev Kit have it) | ❌ |
| Parallel Stacks, Parallel Tasks | Not in either C# extension's debugger; the Call Stack section lists every thread, and `dotnet-dump analyze` has `parallelstacks` for a dump | ❌ |
| IntelliTrace (step back, historical debugging) | Visual Studio Enterprise only; neither debugger records history | ❌ |
| Snapshot Debugger | Deprecated by Microsoft and gone from the latest Visual Studio 2022; dotnet-monitor and ProcDump are what it points to | ❌ |
| Diagnostic Tools, profiler | The `dotnet-trace`, `dotnet-counters` and `dotnet-gcdump` tools; a Diagnostic Tools window is planned after 2.0 | 🔜 |
| Attach to Process | A picker of the running .NET programs | ✅ |
| .NET Framework projects | SDK-style `net48` projects build, run and debug with Mono on Linux and macOS; WinForms and WPF designers need Windows | ≈ |
| HTTPS development certificate prompt | Offers to trust it when an `https://` profile starts | ✅ |
| Publish: Folder, Azure App Service, container registry, FTP, IIS Web Deploy | Folder and container registry profiles (.NET SDK container build: registry, image name, tag, base image, runtime; also to a `.tar.gz` file) shared with Visual Studio; Azure App Service profiles (Zip Deploy and Web Deploy, slots, imported ones) publish with zip deploy to an existing app, and New profile picks the subscription and the app ([Publish](publish.md#azure-app-service)); creating an app, Dockerfile-built container profiles, FTP and IIS are listed and publish from Visual Studio | ≈ |
| Remote debugging over SSH | Not a Visual Studio feature for .NET either (it attaches over SSH) | ❌ |
| Docker launch profiles | Not yet; planned after 2.0 | 🔜 |

## NuGet

The NuGet package manager and package sources.

| Visual Studio | Here | |
|---|---|---|
| Browse, Installed, Updates, Consolidate | All four, for a project or for the solution; Install, Update and Uninstall for several projects at once | ✅ |
| Transitive packages | A collapsible section with what brings each in; Install on one pins it | ✅ |
| Central Package Management | `Directory.Packages.props` edited in place: `PackageVersion`, `VersionOverride`, `GlobalPackageReference` (with opt-outs), versions written as properties, imported props files; Set for This Project Only; a confirmation before a change reaches other projects. Pinned transitive packages (`CentralPackageTransitivePinningEnabled`) get no update offer | ✅ |
| Vulnerable and deprecated packages | Labels with severity and advisory links, the replacement for a deprecated one, filters in Installed | ✅ |
| Package source dropdown | All or one source, plus Refresh | ✅ |
| Package Sources options page, Package Source Mapping | Opt-in (`shinobi.nuget.packageSources`): a Sources tab, mapping respected by Browse; the details show the mapping and are asked only from the mapped sources either way | ✅ |
| Private feeds | The `NuGet.Config` files NuGet reads; a token prompt when a feed rejects, the token kept in VS Code's Secret Storage (clear-text passwords move there on request); the Azure Artifacts Credential Provider and other credential plugins, with Sign In when they have no saved sign-in; DPAPI-encrypted passwords on Windows | ≈ |
| Local folders as sources | Used by restore and browsed in the manager like a feed (`.nupkg` files directly in the folder or the `<id>/<version>/` layout, also `C:\` and UNC paths): Browse, Installed, Updates and Consolidate, with versions, description, icon and README from the package; Browse... on the Sources tab ([NuGet](nuget.md#local-folders-as-package-sources)) | ✅ |
| Package Manager Console | The `dotnet` CLI in the terminal | ❌ |
| Projects that target several frameworks, with different packages each | Partly, since 1.9: the NuGet manager shows a line per target framework for packages in the project file with conditional `ItemGroup`s and edits each one. Not yet under Central Package Management, in `Choose` blocks or with versions written as properties. See [Packages per target framework](nuget.md#packages-per-target-framework) | ≈ |
| `packages.config` | Not supported | ❌ |

## Tests

Test Explorer, run settings and coverage.

| Visual Studio | Here | |
|---|---|---|
| Test Explorer | VS Code's Testing view for xUnit, NUnit, MSTest and TUnit on Microsoft.Testing.Platform and VSTest; run and debug from the gutter and from the tree; follows edits of the test project files before a build, names a missing .NET runtime | ≈ |
| Run settings (`.runsettings`) | Used when MSBuild names the file (`RunSettingsFilePath`), with its environment variables and, for VSTest, parallelism; see [Tests](tests.md#run-settings) | ✅ |
| Code coverage | **Run with Coverage** in VS Code's Testing view, with the collector the project references (coverlet or Microsoft's); covered and missed lines in the Test Coverage view and the editor gutter, and Cobertura files a coverage script writes show there too; see [Tests](tests.md#code-coverage) | ≈ |
| One build for the whole selection | One build per test project | ≈ |
| Live Unit Testing | Visual Studio Enterprise only; `dotnet watch test` in a terminal reruns a project's tests on every save | ❌ |

## Editing and refactoring

The code editor, refactorings and file editors.

| Visual Studio | Here | |
|---|---|---|
| IntelliSense, live errors, Go to Definition, Find References, refactorings | The C# extension's Roslyn server | ➖ |
| Code analysis: CA and IDE rules, analyzer packages, `.editorconfig` severities, Configure severity from Ctrl+. | The C# extension's Roslyn server for open files and the build for all; see [Code analysis](code-analysis.md) | ➖ |
| Code Cleanup | `dotnet format` with `.editorconfig`; no Visual Studio cleanup profiles, no sorting of usings | ≈ |
| Sync Namespaces | Changes namespaces to match the folders and updates references | ✅ |
| Remove Unused References | [Remove Unused References](remove-unused-references.md): the same dialog (Remove or Keep per reference, Apply) from the compiler's used assemblies; analyzer, test runner and other build-only packages start with Keep and say why | ✅ |
| Edit > Paste Special > Paste JSON As Classes / Paste XML As Classes | The same output, from the editor's context menu (Paste Special) or the command palette, in C# files; not in Visual Basic files. See [Paste JSON / XML As Classes](paste-as-classes.md) | ✅ |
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

Service references, Entity Framework, scaffolding and databases.

| Visual Studio | Here | |
|---|---|---|
| Connected Services: WCF Web Service | Add, Update and Remove a service reference with `dotnet-svcutil`, files in `Connected Services/` | ✅ |
| Connected Services: gRPC | `.proto` file or URL as a `<Protobuf>` item with the gRPC packages; Update and Remove | ✅ |
| Configure Service Reference dialog | Configure Service Reference... on the reference: address (URL or WSDL file), namespace, message contracts, collection and dictionary types, type reuse (all or selected referenced packages and projects), access level, synchronous operations; regenerates with `dotnet-svcutil` ([Connected Services](connected-services.md#wcf-configure)) | ✅ |
| Connected Services: OpenAPI | Add Service Reference... > OpenAPI: Visual Studio's dialog (URL or file, namespace, class name, C# or TypeScript, NSwag options), the `<OpenApiReference>` item and NSwag's packages; Update (says what changed), Configure, View Generated Code, Remove. Not Kiota, which Visual Studio's Connected Services do not offer either ([Connected Services](connected-services.md#openapi)) | ✅ |
| Entity Framework migrations (Package Manager Console) | Add Migration, List Migrations, Update Database (also to a migration), Generate SQL Script, Bundle Migrations, Remove Last Migration, Optimize DbContext, Drop Database (and, beyond Visual Studio, Check Pending Model Changes and DbContext Info) in the project's Entity Framework submenu, each in a form with the Package Manager Console's parameters (startup project, DbContext project, DbContext, connection string) and the command line it runs, over `dotnet ef` ([Entity Framework](entity-framework.md#the-forms)); Entity Framework 6 in SDK-style projects: Enable Migrations, Add Migration, List Migrations, Update Database and Generate SQL Script with the package's `ef6` ([Entity Framework 6](entity-framework.md#entity-framework-6)) | ✅ |
| Reverse engineering a database (`Scaffold-DbContext`, EF Core Power Tools) | Entity Framework > Reverse Engineer...: EF Core Power Tools' wizard (SQL Server, SQLite, PostgreSQL; tables, views, stored procedures, functions; its options) with its engine `efcpt` and its `efpt.config.json`, and Refresh from Database ([Entity Framework](entity-framework.md#reverse-engineer-database-first)) | ✅ |
| Scaffolding ("New Scaffolded Item") | Add > New Scaffolded Item... on web projects and their folders: MVC and API controllers (empty, read/write, Entity Framework), Razor views (with MVC), minimal API endpoints (with and without Entity Framework), Razor pages (empty, Entity Framework CRUD), Razor components (empty, Entity Framework CRUD, with Blazor) and Identity, with `dotnet aspnet-codegenerator`; not MVC Area, Blazor Identity, Entra ID ([Scaffolding](scaffolding.md)) | ✅ |
| SQL Server Object Explorer | Microsoft's SQL Server extension in VS Code | ➖ |

## Planned, and what changes it

What may still come, and what decides it.

- **Planned** (after 2.0, [the roadmap](roadmap.md#23-and-later-features-on-the-cleaner-base)): Docker launch profiles; Publish with IIS Web Deploy and FTP; the Diagnostic Tools window.
- **To be built when someone opens an issue:** the rest of per-framework packages for multi-targeted projects ([#116](https://github.com/hempe/vscode-dot-studio/issues/116): Central Package Management, `Choose` blocks, versions as properties), Solution Explorer search, refactorings the Roslyn server lacks, accessibility of the views.
- **Not possible today:**
  - Edit and Continue and Hot Reload with the debugger attached (with either C# extension's debugger; only Visual Studio and C# Dev Kit have it);
  - running Windows-only workloads (WinForms and WPF designers, IIS Web Deploy) off Windows.

## How the pieces fit together

What works differently from Visual Studio, and why (the C# extension, the startup project in `.vscode/`, errors as of the last build, ...), and where Visual Studio's menus and windows are here: [Coming from Visual Studio](coming-from-visual-studio.md).
