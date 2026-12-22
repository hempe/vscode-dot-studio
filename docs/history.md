# History

What has been built so far, by topic in the order it was built, with notes on how. What comes next is in the [roadmap](roadmap.md); what changed per release in the [changelog](../CHANGELOG.md).

## Stabilize
- [x] Fix the failing tests and the file nesting duplication
- [x] Reject .slnx files that `dotnet` rejects (folder names without `/`, duplicates, missing paths) and show the reason instead of an empty tree
- [x] Parse `launch.json` / `tasks.json` as JSONC and edit them without dropping other configurations or comments
- [x] Warn when the solution is .slnx but `muhammad-sammy.csharp` runs OmniSharp (its default), which cannot load .slnx; offer to set `"dotnet.server.useOmnisharp": false` (Roslyn language server)
- [x] Add existing projects into solution folders ("Add Existing Project…" on a solution folder; a project file picked as solution item is added as a project); projects added at the solution root stay there instead of getting folders that mirror their directories

## Look like VS Code
- [x] Files and folders in the Solution Explorer use the user's file icon theme (`workbench.iconTheme`, e.g. Seti, Material Icon Theme, vscode-icons); `@iconify` stays as the fallback, for dependency nodes, and for solutions/projects the theme has no dedicated icon for

## Errors in the Problems Panel and the Solution Explorer
**Goal**: An equivalent of Visual Studio's Error List, and of the [Solution Error Visualizer](https://marketplace.visualstudio.com/items?itemName=VisualStudioPlatformTeam.SolutionErrorVisualizer) extension showing in the tree where errors, warnings and infos are. The tree markers are a must-have.

**Solution Explorer markers**:
- [x] Mark files with errors, warnings and infos (icon/colour and count, like VS Code's explorer decorations)
- [x] Roll the most severe state up to nested parent files, folders, projects, solution folders and the solution
- [x] Update live as diagnostics change
- [x] Build output (`$msCompile`) is the primary source, as in Visual Studio where the markers are only reliable after a (re)build; live language-server errors for open files come on top. Optionally mention `dotnet.backgroundAnalysis.compilerDiagnosticsScope: fullSolution` for live errors in all files

**Build**:
- [x] Run Build/Rebuild/Clean/Restore as VS Code tasks with the `$msCompile` problem matcher instead of `terminal.sendText`
- [x] Errors and warnings link to file and line
- [x] Build solution from the command palette / a key binding (Ctrl+Shift+B)

**Error List** (like Visual Studio's; the Problems panel never shows hints, which is how Roslyn reports suggestions):
- [x] Native "Error List" view in the panel: errors, warnings and messages (infos and suggestions), grouped by project and file
- [x] Toggle errors, warnings and messages; click an entry to jump to its file and line (now a table, see [Error List like Visual Studio](#error-list-like-visual-studio))
- [x] Error count badge on the view

**Implementation Notes**:
- Source is `vscode.languages.getDiagnostics()` / `onDidChangeDiagnostics`, which merges `$msCompile` build output and the C# language server; this depends on the build tasks above
- Aggregate per file path in the extension host and send counts per node to the webview; the webview only renders them

## Error List like Visual Studio
- [x] A table instead of a tree: severity, Code, Description, Project, File, Line
- [x] Sort by any column; search box; filter Code, Project and File by their values (like Visual Studio's column filters); codes link to their documentation
- [x] The Errors / Warnings / Messages toggles are shared settings (`shinobi.diagnostics.showErrors`, `showWarnings`, `showInfos`) that also decide which markers the Solution Explorer shows

## Run & Debug Web Apps (F5)
**Goal**: F5 on an ASP.NET project behaves like Visual Studio.

- [x] Use the selected `launchSettings.json` profile: `applicationUrl`, `environmentVariables`, `commandLineArgs` (via the C# debugger's `launchSettingsProfile`; only `commandName: "Project"` profiles)
- [x] Open the browser when the app is ready (`serverReadyAction`, driven by `launchBrowser`)
- [x] Offer "Set as Startup Project" only on projects that can be started (`OutputType` Exe/WinExe, or the Web, Worker or Aspire AppHost SDK; not class libraries or test projects)
- [x] Choose the launch profile: "Set as Startup Project" asks when there are several; on the startup project "Set Launch Profile..." changes it
- [x] Resolve the output path through MSBuild (`TargetPath`) instead of hardcoding `bin/Debug/<tfm>/` (respects `OutputPath`, `AssemblyName`, artifacts layout)
- [x] Debug/Release switch in the Solution Explorer title bar, for builds and F5 (configurations from the solution file; kept per user; the active one shows next to the view title)
- [x] Follow changes to `launchSettings.json`: a removed or renamed profile falls back to another, and "Set Launch Profile..." appears once there are several

## Connected Services (SOAP)
**Goal**: The "Add Service Reference / Connected Service" workflow for WCF/SOAP clients.

- [x] "Add Service Reference…" on a project or its Connected Services folder: WSDL URL or file, name, namespace
- [x] Generate the client into `Connected Services/<Name>/` (Visual Studio's `ConnectedService.json` and `WCFMetadata` item) and add the current `System.ServiceModel.Http`/`Primitives` packages
- [x] "Update Service Reference" and "Remove Service Reference" on the reference folder, also for references Visual Studio created; updating regenerates for the project's current target framework
- [x] Detect a missing `dotnet-svcutil` and offer to install it for the repository (tool manifest) or globally

**Implementation Notes**:
- Visual Studio's WCF Web Service Reference provider is a UI over `dotnet-svcutil`, which runs on Linux
- `dotnet-svcutil` 8.0.0 needs .NET 9; it runs with `DOTNET_ROLL_FORWARD=Major` on newer runtimes
- Generating runs `dotnet-svcutil --update` on a params file made from `ConnectedService.json` in a temporary folder under `obj/`; svcutil's own package edits (`System.ServiceModel.*` `4.10.*`) are undone

## New Project & New Item Templates
- [x] "Add New Project" wizard on the solution or a solution folder: pick a template (search, categories, recently used first), then name, location (next to the other projects) and the template's own settings (framework preselected from the solution, authentication, HTTPS, controllers, …), Create adds it to the solution (folder)
- [x] "Add New Item" wizard on projects and folders: Class, Interface, Record, Enum, Struct built in; controllers, Razor items, test classes, config files and your own `dotnet new` item templates, with their settings
- [x] Generate namespaces from `RootNamespace` and the folder structure (folder names made valid identifiers, `Connected Services` → `Connected_Services`)
- [x] Rename nested dependent files together with their parent (Form1.cs → Form1.Designer.cs, Form1.resx; Index.cshtml → Index.cshtml.cs)

## Test Integration
**Goal**: Test discovery and execution through the VS Code Test Explorer.

- [x] `vscode.TestController` with project → namespace → class → test (→ parameterized cases) hierarchy, linked to file and line
- [x] Discover Microsoft.Testing.Platform tests (xUnit v3, MSTest runner, TUnit, NUnit runner); run and debug single tests, classes or whole projects; re-discover after builds
- [x] Show results (failure message, stack trace, expected/actual where the framework reports them) and output

**Implementation Notes**:
- Microsoft.Testing.Platform's server mode: the test app (`dotnet <TargetPath> --server --client-port <port>`) connects to the extension and speaks JSON-RPC (`testing/discoverTests`, `testing/runTests`, `testing/testUpdates/tests`), which brings file and line of every test
- Debugging starts the test app in the C# debugger with the same arguments

## Private NuGet Feeds
- [x] Clear message when a private feed rejects its credentials (expired token): where the credentials are (file and line), what to do for popular feeds (Azure DevOps, GitHub, GitLab, JFrog, MyGet), and a way to enter a new token; credentials are found like NuGet finds them and a new token works without restarting

## Visual Studio Basics
**Goal**: The everyday Solution Explorer and Debug commands of Visual Studio that were still missing.

- [x] Collapse All in the Solution Explorer title bar
- [x] Sync with Active Document: select the open file in the tree (title bar button, like Visual Studio's)
- [x] "Add Existing Item..." on projects and folders: copy files into the project
- [x] "Debug > Start New Instance" and "Debug > Start Without Debugging" on projects that can be started, without making them the startup project
- [x] Start without debugging (Ctrl+F5) for the startup project
- [x] "Run Tests" and "Debug Tests" on test projects, folders and files
- [x] "Open in Terminal" and "Copy Full Path" on the solution, projects, folders and files; "Edit Project File" on projects
- [x] Analyzers under Dependencies: the analyzer and source generator assemblies of a project; generators list the files they generated (from the last build), which open read-only
- [x] Packages under Dependencies expand to the packages they depend on (transitive packages), as many levels deep as they go
- [x] NuGet manager: the Installed tab lists the transitive packages in their own section, with the packages that bring them in; Install makes one a direct reference

## Nice to Have
- [x] Test Explorer for classic VSTest projects (xUnit v2, NUnit/MSTest with the VSTest adapters)
- [x] Manage user secrets (`dotnet user-secrets`) from the project context menu

## Publish
**Goal**: Visual Studio's Publish page for the Folder target: profiles in `Properties/PublishProfiles/*.pubxml`, compatible with Visual Studio.

- [x] "Publish..." on a project: a Publish tab with the existing profiles, Publish button and summary (location, configuration, framework, deployment mode, runtime), new profile, rename and delete; Folder target with configuration, framework, runtime identifier, self-contained, single file, ReadyToRun

## Polish
**Goal**: Behave like a finished extension in the small things.

- [x] No notifications for what the tree already shows (file created, project added, framework changed, ...), like Visual Studio
- [x] Delete moves files and folders to the trash, like VS Code's explorer, instead of deleting them permanently
- [x] Publishing metadata: `CHANGELOG.md`, description, categories, keywords and a `.vscodeignore` that packages only the bundles
- [x] Document Attach to Process (the C# extension's attach configuration) and database tools (the SQL Server (mssql) extension) for people coming from Visual Studio

## Diagnosability
- [x] A "Shinobi .NET Studio" Output channel with all logs and VS Code's log levels (Developer: Set Log Level), so problems can be reported
- [x] Troubleshooting page: empty tree, OmniSharp, tests not appearing, rejected feed credentials, where the logs are

## Finding Solutions
- [x] Solutions in subfolders (`src/App.sln`): the extension starts for them and finds them, like Visual Studio opens any solution

## Tree Keyboard & Screenshots
- [x] Type-to-find in the Solution Explorer (typing jumps to the next matching node), Home and End
- [x] Screenshots of the Solution Explorer, Error List, NuGet manager, Test Explorer and Publish tab in the README and docs, captured by a script (`scripts/screenshots/capture.sh`)

## Starting Fresh & Multi-Select
- [x] Create a new solution with its first project in an empty folder, like Visual Studio's "Create a new project"
- [x] Select several nodes in the Solution Explorer (Ctrl/Shift+click) to delete, cut, copy or build them together

## Scale
- [x] Multi-root workspaces: a solution in any workspace folder, not only the first
- [x] Measure and improve loading and refreshing on large solutions: with 300 projects, loading takes about 0.4 s and a refresh with 50 expanded projects 35 ms (was 2 s); test projects are evaluated and built a few at a time

## Visual Studio Basics, Part 2
**Goal**: The larger everyday features of Visual Studio that are still missing.

- [x] Open and switch solutions: "Open Solution..." (the workspace's solutions, or any via Browse), the choice is remembered, like Visual Studio's File > Open > Solution
- [x] Open Launch Settings on projects that can be started: opens `Properties/launchSettings.json`, created with the profiles `dotnet new` writes when missing (shorter than Visual Studio's Properties > Debug > Open debug launch profiles UI)
- [x] Convert .sln to .slnx: opening a .sln offers to convert it (`dotnet sln migrate`), then to delete the .sln, and opens the .slnx; "Don't Ask Again" per solution
- [x] Unload / Reload Project: an unloaded project stays in the tree greyed out as "(unloaded)" and is skipped by solution builds (through a solution filter) until it is reloaded; remembered per workspace, like Visual Studio's per-user setting
- [x] Pack on class libraries: builds the NuGet package (`dotnet pack`) for the active configuration with the project's package metadata (PackageId, Version, Authors, ...) and shows where the `.nupkg` went
- [x] Configuration Manager like Visual Studio's (solution context menu, title-bar menu or command palette): an editor tab with the active configuration and platform, Edit Configurations... and Edit Platforms... (add with "Copy settings from", rename, remove; renaming keeps each project's own names), and a grid with each project's configuration, platform and Build; written to the .sln sections or the .slnx elements (only deviations from the default) at once; Select Solution Platform... in the title bar, the view title shows `Debug | x64`; solution builds pass `--configuration` and `-property:Platform` (MSBuild skips projects with Build off), single-project builds, F5, Pack and the analyzers use the project's mapped values. Limits: the project dropdowns list what the project file declares, single-project builds run even with Build off

## Code Cleanup & Refactoring
**Goal**: Visual Studio's project-wide fixes and the refactorings you reach for daily. Fixes at a spot in the code (Ctrl+.) come from the C# extension's Roslyn server and aren't duplicated.

- [x] Code Cleanup, like Visual Studio's Analyze > Code Cleanup (Ctrl+K, Ctrl+E), on the solution, a project, a folder or a file in the tree and on the open file: three `dotnet format` steps (whitespace; unused usings, IDE0005, with `--severity hidden` on SDK 10 and newer, on older SDKs only when `.editorconfig` raises IDE0005; the code style fixes at the severity of the `shinobi.codeCleanup.severity` setting, default `warn`) with progress, Cancel and a summary. `dotnet format` does not sort usings: the language server's "Sort Usings" quick action (Ctrl+.) does
- [x] Fix all occurrences of a diagnostic (e.g. IDE0090) in the document, project or solution: covered by the C# extension ("Fix All: ..." next to each fix), not duplicated
- [x] Sync Namespaces on a project or folder, like Visual Studio's: for each C# file the language server's "Change namespace to '...'" action is applied (it also fixes references in other files), one file at a time with progress; needs the C# extension and IDE0130 reporting (`dotnet_diagnostic.IDE0130.severity` and `dotnet_style_namespace_match_folder` in `.editorconfig`)
- [x] Refactorings: the C# extension's Roslyn server (`muhammad-sammy.csharp` 2.160.9, asked over LSP on 2026-10-20) already offers and applies what the team uses daily: file-scoped namespaces, primary constructor (and remove fields), Extract interface (no dialog: a new interface in the same file with the public members), Move type to its own file, Extract method, plus Introduce local/parameter, Inline temporary variable, Use implicit type. Not offered by the server: Change Signature, Move to namespace, Pull members up (all built later, see [Refactorings inside the C# server](#refactorings-inside-the-c-server-done-2026-11-04-released-in-030))
- Menu group names are two digits now (`01_group`): VS Code sorts group names as text, so the tenth group of the project menu used to sort after the first

## Run & Debug, Part 2
**Goal**: The run and debug features that Visual Studio has beyond F5 on one project.

- [x] Several startup projects like Visual Studio's "Configure Startup Projects": an editor tab with the single/multiple choice, a table of the projects with Action (None, Start, Start without debugging), launch profile and order, and "Share profile"; the profiles are Visual Studio's `.slnLaunch` files (shared, or the user file), so colleagues in Visual Studio get the same; "Select Startup Profile..." in the title bar. While a profile is active `.vscode/launch.json` holds a compound `Startup` (`stopAll`, one solution build as `preLaunchTask`), so F5 starts all, Ctrl+F5 runs all without the debugger and Stop ends all; unloaded projects are left out. The `.slnLaunch.user` file name and the launch profile key (`DebugTarget`) are not verified against Visual Studio
- [x] Attach to Process: "Attach to Process..." lists the running .NET processes with project name, pid and listening ports (Linux `ps`/`ss`, macOS `ps`/`lsof`, Windows PowerShell/`netstat`), solution projects first, and attaches the C# debugger
- [x] HTTPS development certificate: before a project with an `https://` launch profile starts, an untrusted or missing certificate is reported once per session (Trust Certificate, Not Now, Don't Ask Again; `shinobi.debug.checkDevCertificate`), "Trust HTTPS Development Certificate" in the palette; trusting on Linux is partial and the message says so
- [x] Hot Reload: "Start with Hot Reload" (project Debug submenu, palette) runs `dotnet watch run` in a "<project> (watch)" terminal with the project's launch profile. Without a debugger: with netcoredbg attached `dotnet watch` reports "Assembly updates cannot be applied while a debugger is attached" and stops applying changes (tried on SDK 10), so debugging and hot reload cannot be combined with this C# extension

## Solution Explorer, Part 2
**Goal**: The second round for the Solution Explorer: the tree shows what the projects contain, and nodes move by dragging.

- [x] The tree follows the project's items like Visual Studio: `dotnet msbuild -getItem` per project (one process per project at a time, further requests during a run give one more run; cached, evaluated again when the project file or a `Directory.Build.*` file changes) is laid over the disk listing; `<Compile Remove>` / `DefaultItemExcludes` hide files, linked files appear under their link path with a link badge, a multi-targeted project shows what its first framework contains; Show All Files (title bar, remembered per solution) shows the excluded files and `bin`/`obj` greyed out. Without the .NET SDK the tree shows the disk
- [x] Exclude From Project / Include In Project on files and folders of SDK-style projects: writes or deletes `Remove` items (`Dir\**` for folders, per item type, MSBuild-escaped) and `Include` items for files left out by the defaults; warns when other items still decide it, refuses folders that hold a project, asks before including more than 200 files
- [x] Drag & drop like Visual Studio: files and folders into folders and projects (the copy key copies: Ctrl, on macOS Ctrl, Cmd or Option), projects and solution folders into solution folders or to the root, solution items between solution folders, several selected nodes at once; the webview and the extension check the same rules (`core/dropRules.ts` works on node types and parent chains of opaque ids; the extension builds them again from the solution and refuses anything it does not know). `.sln` moves change `NestedProjects` and `SolutionItems` lines, `.slnx` moves rename folder `Name`s and move `<Project>`/`<File>` elements, keeping the formatting. Moved C# files get one namespace question per drop (Update All / Review Each / Skip); Cut/Paste and folder renames ask the same way now
- Decided against: search in the Solution Explorer, the analyzers' rule lists, a Project Properties form and a Launch Profiles editor (see Not Planned in the roadmap)

## NuGet, Part 2
**Goal**: The NuGet manager, the Dependencies tree and the Updates/Consolidate tabs work with Central Package Management.

- [x] Central Package Management (`Directory.Packages.props`): the project evaluation that already runs per project (`ProjectItemsService`) also reads `PackageReference`, `PackageVersion`, `GlobalPackageReference` and the CPM properties, so the tree and the NuGet manager show the version MSBuild uses and where it comes from (`override`, `global`); unknown versions are never offered as updates. Install, update, bulk update and uninstall edit `Directory.Packages.props` (or the props file it imports that defines the entry) and the project files as text edits that keep the formatting; new items never go into an `ItemGroup` with a `Condition`, and the files of one change are written all-or-nothing (the others get their old content back when one fails). A change that reaches projects that were not selected is confirmed first, with Set for This Project Only (`VersionOverride`) as the alternative; global packages are updated, removed for all projects or opted out per project (`GlobalPackageReference Remove`); a `PackageVersion` left unused is removed only when the user says so; Consolidate sets the central version and removes the overrides. `Directory.Packages.props` and its imports are watched (props files outside the workspace are checked when the NuGet manager gets focus); projects without CPM keep using the `dotnet` CLI. A multi-targeted project is evaluated for its first target framework only (see the known bugs in the roadmap)

## Connected Services, Part 2
**Goal**: gRPC references next to the WCF ones, like Visual Studio's "Add Connected Service > gRPC".

- [x] gRPC references from `.proto` files without `dotnet-grpc`: Add Service Reference asks WCF Web Service or gRPC first (the WCF flow is unchanged), gRPC takes a `.proto` file or a URL (downloaded into `Protos/`) and Client, Server or Both (Both first in web projects), writes the `<Protobuf>` item `dotnet-grpc` writes (`Link` for files outside the project, `<SourceUrl>` for URLs, formatting kept, placed unconditionally after the last unconditional `Protobuf` item) and adds the packages through the Central Package Management aware installs (NuGet, Part 2) (Grpc.Tools as a private development dependency; packages already there, or brought by `Grpc.AspNetCore`, left alone). Downloads are checked: a web page (HTML) or an empty answer is refused, 5 MB limit, one timeout for the whole download, cancel from the notification, https to http redirects refused, credentials redacted in messages and the output. A half-done Add (item written, packages failed) is finished by adding the same reference again. The project evaluation keeps `GrpcServices`, `Link` and `SourceUrl`, so Connected Services lists every `Protobuf` item, also without a `Connected Services` folder on disk; Update downloads URL references again and replaces the file only when it changed, Remove takes the item out and keeps the file
- Dropped: OpenAPI clients (`<OpenApiReference>` and `dotnet openapi` are deprecated in .NET 10; see Not Planned in the roadmap)

## Known bugs fixed in October 2026
**Goal**: The bugs found along the way, fixed before the code review of October 2026.

- [x] A failed MSBuild evaluation (a timeout, a half-saved project file) was cached as "no item list" until the project changed again: it is now retried after 5 s, 30 s and 2 min, and after that whenever a folder of the project is expanded; a success clears it
- [x] Exclude From Project / Include In Project on a file or folder in the folder of a nested project, from the outer project's tree, edited the nested project's file: file and folder ids in a nested project's folder carry the project whose tree shows them (other ids unchanged), and Exclude/Include and the folder expansion use it
- [x] Item matching in the project file found only self-closing items: block-form items (`<Compile Remove="Old.cs"></Compile>`, items with metadata children) are found now, so Include In Project deletes such a `Remove` and Exclude From Project sees it (a `Remove` with child elements is an MSBuild error, MSB4162)
- [x] After a new item list the expanded folders are read again parents first (by depth), not in the order they were first expanded
- [x] The bin/obj casing tests (`folderLayout.test.ts`) run the Windows, macOS and Linux branches on every system (`process.platform` overridden)
- [x] After a drop the target (a collapsed solution folder, folder or project) opens and the moved nodes are selected, also when their ids change (`.slnx` folders without `Id`) and when a moved file only shows after its project's next evaluation; the drag & drop GIF was captured again
- [x] No grey hover highlight stays behind after a drag & drop: the cause was Chromium moving `:hover` to the drag's start position right after the drop (a `mouseover` without movement), so the highlight is a class the tree sets from mouse events
- [x] Central packages: an edit in the NuGet manager evaluated each affected project twice (measured: 9 MSBuild runs for 5 projects, the watchers reacting to the extension's own write while the restore ran); files the extension writes are recorded with their stamp and the watchers skip them, so the re-evaluation after the restore is the only one
- [x] Delete on a linked file warns that it deletes the real file outside the project (with its path and the projects that then miss it) and offers Remove Link; the new Remove Link command removes only the item from the project file (links from wildcards or props files are left alone with a message)
- [x] The Test Explorer finds the tests of multi-targeted test projects (`<TargetFrameworks>`) and builds and runs them for one framework: the one picked with Select Framework when the project targets it, `net472` included, otherwise the highest .NET version an installed runtime supports; the output says which framework and why. Outside Windows .NET Framework VSTest projects run under Mono through the .NET Framework `vstest.console.exe` of the `Microsoft.TestPlatform.Portable` package (downloaded on the first run; without Mono the Testing view says so), since the SDK has no .NET Framework test host there; Debug Tests on them is refused with a message (the C# debugger cannot attach to Mono); Microsoft.Testing.Platform apps targeting `net472` start as their own `.exe` (with `mono` outside Windows)
- [x] Run All Tests on a solution that was never built builds the test projects, discovers their tests and reports the results: such projects show *not built yet* in the Testing view, a result for a test the tree doesn't have discovers the project again, and results that still have no test are listed in the Test Results output instead of being dropped (not checked in VS Code)
- [x] F5 on a startup profile started only the first project entry of `launch.json` (VS Code selects the first entry for a new folder), without the compound's build, so the project's dll could be missing: the project entries are hidden (`presentation.hidden`) and the `Startup` compound is listed first (`order` 1), so VS Code selects it and F5 builds once and starts the projects; writing the profile again upgrades a `launch.json` written by 0.1.1 and a selected project entry gives way to `Startup` (not checked in VS Code)
- Checked, not reproducible: "Show All Files is read from a global that is set to the new solution only after it has loaded". Opening a second solution reads no folder before `ShowAllFiles.setSolution`, which runs right after the solution is ready (measured with the real `SolutionService`: 0 folder reads while it loaded); comes back with a repro

## Limitations we could fix
**Goal**: Small limitations, no design needed.

- [x] The Test Explorer uses a project's `.runsettings` file (`RunSettingsFilePath`, read in the test project evaluation): VSTest gets everything but data collectors and loggers (`DesignMode` stays ours), and VSTest projects sharing the file run in one session so `MaxCpuCount` runs their assemblies in parallel (3.7 s instead of 7.1 s for two assemblies of 3 s each; .NET Framework projects run under Mono get a session of their own); MSTest and NUnit runner apps (VSTest bridge) get `--settings` with a cleaned copy and the file's environment variables on the process; xUnit v3/TUnit don't read run settings; a missing or invalid file is skipped with a line in the test output; coverage stays a script (not checked in VS Code)
- [x] gRPC references: when the project has an older `Google.Protobuf` than the new packages need (NU1605 at restore), it asks and raises it to the lowest version they need, through the Central Package Management aware installs; kept, the reference is added without its packages and the message says what to raise
- [x] gRPC references: a case-only duplicate (`a.proto` / `A.PROTO`) was already refused on Windows and macOS (`pathKey`); a test now proves it

## Limitations we wanted to fix
**Goal**: Valuable for the team's daily work; fixed before the code review of October 2026.

- [x] Central packages: a version written as `$(Property)` changes the property's definition (`Directory.Build.props`, `Directory.Packages.props` or a file they import, checked against MSBuild's evaluated version) instead of a literal on the edited package; when other packages follow the property, or it cannot be changed, the NuGet manager asks (Change Property / Set Package Only) and names the packages and projects reached; Consolidate too (not checked in VS Code)
- [x] Include In Project writes the item type MSBuild would give the file without the exclude (`Content` for Razor and web files in web projects, `EmbeddedResource` for `.resx`, `Compile` for `.cs`) with the SDK's `CopyToOutputDirectory`/`CopyToPublishDirectory`, so the files are compiled and published (checked with a real publish; not checked in VS Code)
- [x] Dropping a project onto another project's Dependencies (or Projects under it) adds a project reference; itself, an existing reference and a circular one are refused (`dotnet add reference` would write the circle), incompatible frameworks show the SDK's message (not checked in VS Code)
- Checked, not reproducible: "Building a single project does not clear stale build errors that an earlier solution build reported for other projects". In VS Code 1.136.1 every `$msCompile` task run clears the build problems of earlier runs, the other projects' included (measured with the extension's own build tasks); comes back with a repro

## More known bugs fixed
- [x] Deleting the `.slnLaunch` file (or choosing Single) when no single startup project was set before the profile left `launch.json` without a `Startup` entry: the first project of the solution that can be started becomes the startup project, with a message (not checked in VS Code)
- [x] A project without packages, project references and assemblies had no Dependencies node: every project shows it (old-style projects too), and its menu has Add Service Reference... (not checked in VS Code)
- [x] A solution-level `.nuget/NuGet.Config` is read by Visual Studio but not by `dotnet restore` (NU1101 for private feeds, no credential prompt): the extension offers to move or copy it to `nuget.config` when the solution opens and after a failed restore or build, and the NuGet manager reads its feeds and credentials like Visual Studio (found with `Acme.Packager`)
- [x] The Solution Explorer has a toolbar row above the tree (configuration, framework or startup profile, Start Debugging, Start Without Debugging, Sync, Show All Files, Collapse All) instead of seven icons in the view title, which VS Code hides in a narrow view such as the secondary side bar; the title bar keeps Start Debugging and the `...` menu; the search box is put off (Not Planned)
- [x] Dependencies > Frameworks (`Microsoft.NETCore.App`, `Microsoft.AspNetCore.App`, as in Visual Studio) from the `FrameworkReference` items of the evaluation, implicit ones included; an explicit `<FrameworkReference>` shows too
- [x] Files a project links from outside its own directory count in the error and warning markers of the project and of the folder that shows them
- [x] `.sln` and `.slnx` edits from the code review: Add and Rename Solution Folder refuse a name a sibling has (any case); Remove of a solution folder takes projects of every type (a SQL project too) and their configuration lines, whatever the case of the GUIDs in the file (all GUIDs are read in upper case); the `.slnx` editor ignores XML comments (a project moved to the root no longer lands in a trailing comment); a `.sln` project with an absolute path outside the solution folder loads, and one project that cannot be read no longer fails the whole solution
- [x] From the code review: a new file or folder no longer leaves its temporary node in the stored expansion state; `GetPathOfFileAbove` without quotes (the form Microsoft's Central Package Management page shows) is followed to find version properties; a failed Test Explorer build puts its first errors into the test message and the log instead of pointing at the Problems panel, and Cancel stops the running build; the New Project and Add New Item wizards read templates and options from the SDK that `dotnet new` runs in the solution's folder (`global.json`), not the newest one
- [x] A file moved (renamed) on disk into a folder that is not shown keeps its old timestamps: a folder that changed since the evaluation and has entries the item list lacks now evaluates again too, so the file shows
- [x] Moving an open solution folder of a `.slnx` file without an `Id` by drag & drop keeps it and the open folders in it open (their ids come from their path, so they are opened again by name)
- [x] A Solution Explorer view that VS Code resolves again (view moved, location setting switched) no longer leaves the old active-editor listener behind, and the provider forgets the disposed view
- [x] NuGet from the code review: feeds over `http://` work, redirects are followed (the credentials stay with the host they were meant for), an answer has a size limit (64 MB) and a total time (2 minutes); a folder of packages as a source no longer holds package lookups for six seconds (the manager browses feeds, not folders) and disabled or folder sources no longer use up one of the three searched places; icons and READMEs are read from nuget.org only when it is one of the sources, so the ids of private packages are not sent there
- [x] Opening the NuGet manager runs `dotnet list package` once per project instead of four times (an answer is shared for 3 seconds while the project and its restore result are unchanged); writes of the startup configuration (launch.json, tasks.json) run one after the other in the order they were asked for, so a slow earlier choice no longer overwrites a later one
- [x] A test app or vstest.console that ends before it connected (a crash on start) is reported at once, with its output, instead of after the 30 second connect timeout (not for runs in the debugger, which report no exit)
- [x] Add and Update Service Reference undo only what svcutil added to the project file (its WCF packages and tool reference): an edit saved meanwhile, a package installed from the NuGet manager, stays
- [x] The Configuration Manager and Configure Startup Projects tabs follow the solution when another one is opened; the Solution Explorer and NuGet manager webviews no longer allow `unsafe-eval` (their bundles never needed it)
- [x] NuGet response cache: the background refresh of a stale entry waited a minute again on every stale read (steady use never refreshed), stored under a key without the token (a private feed's entry was never replaced and was served stale for a day), and stored error answers; it now waits 5 seconds once, replaces the entry readers use and only with a good answer. An answer on its way when Refresh clears the caches is no longer stored afterwards
- [x] NuGet requests: callers asking for the same URL within milliseconds each missed the memory cache while the disk cache was read and each made a request; the lookup is now shared from the first call on
- [x] Solution Explorer: moving the mouse over the tree and switching editors no longer render every row (the hover highlight is set on the row's element, the unused active-file state is gone)

## Smaller additions
- [x] NuGet manager marks vulnerable packages (worst severity, advisory links) and deprecated ones (reasons, suggested replacement) from `dotnet list package --vulnerable|--deprecated`, with Vulnerable and Deprecated filters in Installed
- [x] EF Core migrations from the context menu: Add Migration, Update Database and Remove Last Migration on projects that reference Entity Framework Core, running `dotnet ef` in a task with the startup project and DbContext chosen, and an offer to install `dotnet-ef`
- [x] NuGet package sources like Visual Studio, opt-in (`shinobi.nuget.packageSources`): a Sources tab to add, remove, enable and disable feeds (`dotnet nuget`), Package Source Mapping in the package details and respected by Browse; Browse no longer keeps the lowest version of a package that several sources have
- [x] Code review of the whole code base (2026-10-24 to 26): nine areas, each reviewed and adversarially verified, triaged in the triage; every Tier 1 and Tier 2 finding fixed in 0.1.2 and 0.1.3, the rest sorted into manual checks (Windows, Remote) or Not Planned
- [x] [Visual Studio comparison](visual-studio-comparison.md): feature by feature what is supported, what works differently, what is not planned (and why) and what is planned; replaces Coming from Visual Studio

## Refactorings inside the C# server (done 2026-11-04, released in 0.3.0)
The C# extension's Roslyn server loads extra assemblies given with `--extension`. The C# extension collects them from two places (read in its `dist/extension.js`, 2.160.9): the `contributes.csharpExtensionLoadPaths` of every installed VS Code extension (an array of paths relative to that extension, so ours can ship one without touching anyone's settings), and its setting `dotnet.server.extensionPaths`. A small .NET assembly of ours, compiled against the Roslyn packages and shipping nothing of Roslyn, adds `CodeRefactoringProvider`s that appear in `Ctrl+.` next to the server's own, with its semantic model, in the server's process (net10.0 here), for projects of any target framework (the server reads source and reference metadata; `net4x` projects go through its `BuildHost-net472`).
**Spike done (2026-11-02):** a net10.0 library of 11 KB with one provider ("Extract interface IOrder (all public members)"), started by hand with `Microsoft.CodeAnalysis.LanguageServer --stdio --extension <dll>` on the Contoso sample and asked over LSP: the server loads it, `textDocument/codeAction` on a class name lists our action between its own, and `codeAction/resolve` gives the right edit. Not yet tried: through the C# extension in VS Code itself (the `contributes` route), and the Microsoft build. The spike compiled against the server's own `.roslyn/*.dll`; a release needs the public Roslyn packages of a version the server still binds (see the second item).
What the server offers already, by the same probe: at a class name *Extract interface...* (resolves without a dialog to an `interface` for all public members above the class and `: IName` on it, in the same file), *Extract base class...*, *Generate constructor*, *Add DebuggerDisplay*; at members *Encapsulate field*, *Generate Equals and GetHashCode*, *Wrap parameters*, *Add null check*, *Replace property with method*, *Introduce field*. Not offered in any of those places: Change Signature, Move to Namespace, Pull Members Up / Push Down (the last needs a type with a base). So the candidates are those, and what the existing ones lack (a member picker, a target file).

- [x] Spike: the server loads a provider from `--extension` and offers it (see above); Extract interface is not the gap, it exists
- [x] Through the C# extension (2026-11-03): `contributes.csharpExtensionLoadPaths` in our `package.json` points at `out/server-extension/Shinobi.Refactorings.dll`; VS Code in its own Xvfb display on the Contoso sample shows "Shinobi: Extract interface IOrder (all public members)" in `Ctrl+.` on a class. Still to try: Microsoft's C# extension
- [x] The way in (2026-11-03): the server's message handlers (`IExtensionDocumentMessageHandler`, activated with `server/_vs_activateExtension`, called with `textDocument/_vs_dipatchExtensionMessage`, both reachable through the C# extension's `exports.experimental.sendServerRequest` with a RequestType-shaped first argument, a plain string kills the server). The extension registers a code action provider, the handler answers with the type's members and later the edits, a form in the editor area (`RefactoringPanel`, `refactor-view`) asks the choices; Extract Interface with member picker, name and new file is built on it (docs/enhanced-refactorings.md); the compile-time interfaces come from the `Microsoft.CodeAnalysis.ExternalAccess.Extensions` package on the dotnet-tools feed (`server-extension/NuGet.config`)
- [x] Extract Members to Partial Class (2026-11-03): the shared pieces now exist as `TypeRefactoring` (code action, form, server request, edits, save, project refresh; configured by a spec per refactoring), `MembersForm` (name, targets, member list with kinds, theme-coloured preview) and `MemberInfo`; the server side is a pair of handlers per refactoring (`...InfoHandler` lists, `...Handler` builds the edits, same result shape)
- [x] Extract Superclass (2026-11-03): member picker with per-member "make abstract", dependency warning with "Move them too", `private` -> `protected` for what stays in use (also accessors), partial classes when no other part names a base class, refusals with the reason (nested, base class without a parameterless constructor, `: base(args)`); the server's own *Extract base class...* produced a garbled whole-file edit on the user's `sealed partial` ResourceManager. The shared validator (`RefactoringValidator`: the edits applied to a fork of the solution, compiled, only NEW errors count) runs for all three refactorings and refuses to apply; the C# logic has xunit tests (`server-extension/Shinobi.Refactorings.Tests`, an in-memory workspace, run in CI and in the release build by `npm run test:server-extension`)
- [x] Extract Method (checked) and Extract Local Function (checked) (2026-11-03): the server's own edit is requested (`textDocument/codeAction` + `codeAction/resolve` through the C# extension's server API), our handler (`CheckEditsHandler`, `ExtractMethodRepair`) applies it to a fork of the solution, compiles, and for CS0177 on an `out` parameter of the new method inserts `x = default;` as its first statement, recompiles, and refuses (dialog with the errors) what stays uncompilable (ref/out in async or lambdas); repaired in the user's Acme.Core.Localisation `ResourceManager.TryTranslate` case and checked in VS Code; xunit tests with the server's edits written out
- [x] Pull Members Up (2026-11-03): on a member or the class name, targets are base classes and interfaces of the solution's source (other file or project: the edits go there, `others` in the handler result; the validator compiles every touched project), per-member abstract for class targets, interface signatures for interface targets, dependency warning with "Pull them up too", clash refusal, usings added to the target's file; xunit tests (same file, other file with usings, abstract, abstract with another derived class refused, interface, clash, dependency); not done: `NotImplementedException` stubs for other derived classes (they are refused with the compiler's list), generic targets
- [x] Use Base Type Where Possible (2026-11-03): `UseBaseTypeEngine` finds the uses of a type with `SymbolFinder` (parameters, locals, private fields; not returns, properties or generic arguments), checks every use of the variable against what the new type has (member access, null checks, assignments; a flow into a place of the type depends on that place changing too, fixed point), then compiles on a fork and bisects away what does not compile; a checkbox of Extract Interface and Extract Superclass and an action of its own (cheap list for the lightbulb, counting handler when it runs); the xunit project covers both extracts, the standalone action, refusals and the overload clash
- [x] Push Members Down (2026-11-03): on a member or the class name, the directly derived classes of the solution's source (other files and projects through `others`), members copied to the end of each derived class, `private` members that pushed members use become `protected`, an option that leaves abstract declarations (the derived classes get overrides, the class becomes abstract), a warning with "Push it down too" for members that stay and use a pushed one; users through the base type, a derived class that was not chosen and implemented interfaces are found by the compile on a fork (CS1061, CS0534, CS0535)
- [x] Convert Abstract Class ↔ Interface (2026-11-04): on the name of an abstract class or an interface, the type keeps its name, the implementers of the solution's source lose or gain `override` and their base list is put right, members with a body only as default interface members (a checkbox), state, constructors, non-public members and other base classes are refused with the reasons, the result is compiled before it is applied; the form's texts, the action titles and the commands are in Simplified Chinese as well
- [x] Extract Class (2026-11-04): on a class's name, the chosen methods, properties and fields move to a new class (new file or same file), the type keeps a `private readonly` field of it (a field initializer, or created in the constructors with `this` when the moved members use what stays, which they reach through an `_owner` reference), uses inside the type go through the field, moved members that were reachable from outside stay as forwarding members, private members the new class could not reach have to move too ("Move it too"), static-only moves make a static class; compiled before it is applied; Simplified Chinese included
- [x] Move Type to Namespace (2026-11-04): on a type's name (class, struct, record, interface, enum), a form with the target namespace (the solution's namespaces suggested, found when the refactoring runs), the namespace declaration renamed or the type moved to a block of its own, usings for what the type used from its old namespace, `SymbolFinder` over the solution for the places that use it (and the extension methods of a static class): a using where the new namespace is not visible, the qualifier replaced in qualified names, a using of the emptied old namespace renamed or removed; compiled in every touched project before it is applied; Simplified Chinese included
- [x] Extract Interface: generic constraints (2026-11-04): the interface of a generic type gets the type's `where` clauses and the new file the usings they need (without them `TKey? Key` or a type that wants `T : class` did not compile)
- [x] Change Signature (2026-11-04): on a method, constructor or local function (declaration or call), a form with the parameter list (move, rename, retype, remove and restore, add with a default value or the value the calls pass); `ChangeSignatureEngine` collects the family (overridden, overriding, implemented, implementing methods through `SymbolFinder`; a library member refuses), rewrites every parameter list, argument list and `<param>` tag in one `ReplaceNodes` pass per file (nested calls work, the text edits come from a diff of the result), names the arguments behind a left-out parameter, finds `new(...)` itself (the reference finder does not report it) and renames the uses of a renamed parameter; compiled before it is applied
- [x] File ↔ type rename sync (2026-11-04): file to type from our Solution Explorer was done (`typeRename.ts`); from VS Code's Explorer a `workspace.onDidRenameFiles` hook (`renameSync.ts`) reuses the type rename (our own renames are skipped); type to file: F2 in C# files runs `shinobi.renameSymbol`, which runs `editor.action.rename` and then offers the file the new name when it matched the old one (a symbol rename raises no event; the context menu and the palette rename are VS Code's own and do not ask)
- [x] Packaging: `npm run build` first builds `server-extension/Shinobi.Refactorings` into `out/server-extension` (11 KB, compiled against Roslyn 5.0.0, nothing of Roslyn shipped; the server's 5.12.0.0 satisfies it); `.vscodeignore` lets the dll into the `.vsix`; CI and the release already have the .NET SDK
- Not planned (decision 2026-11-04): Move Types into Matching Files (the C# server already offers *Move type to TypeName.cs* for each type) and Safe Delete
- Found while using them on Acme.Core (2026-11-04, all fixed): usings of attributes on moved members (`[Obsolete]` needs `System`; the name in an attribute resolves to the constructor), a new type or file whose name exists already (now refused with a message), the compile check on a project built for several frameworks (every copy of the file gets the edits), a symbol seen from another project is not the same object (methods are matched by name, arity and containing type), the forwarding member of an `[Obsolete]` member, the modifiers of a partial class' new part, a renamed file in a multi-targeted project (the language server reads the project again), `launchSettings.json` with a byte order mark, Windows path separators in the tests

## Project Properties (done 2026-11-30, released in 1.1.0)
**Goal**: Visual Studio's project Properties pages in an editor tab, with where each value comes from. Part 1 of the port of [C# Solution Explorer](https://github.com/Jomblebee/csharp-solution-explorer) (jomblebee, MIT); the scanner and writer of the project file, the launch profile edits and the first catalog are ported from it, the rest is ours.

- [x] Properties (Alt+Enter, the project's context menu, **.NET: Project Properties**): one tab per project with the pages Application, Build, Package and Debug, VS's group titles, and the framework picker for multi-targeted projects
- [x] Origins from MSBuild's real import chain: the `Directory.Build.props` MSBuild imported (`DirectoryBuildPropsPath`) and the files it imports, the last unconditional definition wins; `Directory.Build.targets` (and its imports) shown as Overridden; before MSBuild answers, the nearest `Directory.Build.props`; values evaluated for the active solution configuration
- [x] Badges Set here, Inherited, Default, Conditional, Not verified and Overridden; Override here, Edit anyway, Clear, Show in project file and links to the defining files
- [x] Writes keep the file's formatting (masked text model: comments, CDATA, indentation, line endings); through a `WorkspaceEdit` when the project file is open (unsaved, undo; the tab says the values are outdated until the file is saved and evaluated again), straight to disk otherwise; refusals with the reason and the line
- [x] Debug page: launch profiles of `launchSettings.json` with add, rename, duplicate and delete in the page, the profile's fields and environment variables as `KEY=value` lines; the file's comments, order, `$schema` and unknown keys stay
- [x] Strings in English and Simplified Chinese; unit tests of every layer, and `scripts/spikes/playwright/check-project-properties.mjs` drives the real editor

## Solution filters and Visual Studio's Unload/Reload (done 2026-12-10, for 1.3.0)

- [x] Opening `.slnf` solution filters (vscode-solution-explorer's #288): Open Solution... and Browse..., Open in Solution Explorer, a `.slnf` opened without a folder; the projects outside the filter unloaded and hidden; funnel and "name (n of m projects)" on the solution; changes stay in the session, remembered per filter, dropped when the file changes
- [x] Show/Hide Unloaded Projects, Save As Solution Filter..., Load Direct Dependencies, Load Entire Dependency Tree
- [x] Unload and Reload on several selected projects; Reload asks to save an unsaved project file; Unload closes the project's editors and asks once to save changed ones
- [x] Strings in English and Simplified Chinese; unit tests, and `scripts/spikes/playwright/check-solution-filters.mjs` drives the real editor

## The Solution Explorer inside VS Code's Explorer (done 2026-12-11, for 1.3.0)

- [x] `shinobi.solutionExplorer.location: "explorer"` (from vscode-solution-explorer): the view moved into VS Code's Explorer with `vscode.moveViews`; `sidebar` moves it back into its own container, which also fixed `secondary-sidebar` (the move needs the container's full id, `workbench.view.extension.<id>`)
- [x] The commands per location in `services/solution/solutionExplorerLocation.ts` (unit tests); `scripts/spikes/playwright/check-explorer-location.mjs` drives the real editor through all four moves

## Released in 1.3.0 (done 2026-12-16)

What the roadmap's Next list held for 1.3, as it was done; what changed for users is in the [changelog](../CHANGELOG.md).

- [x] From the code review, checked on the other systems (1.3.0): the Windows glob/path handling of the `.sln` and `launch.json` watchers (A1-12; also folders named with `[ ] { }`, which the watchers missed on every system; `check-watchers-paths.mjs`), the solution filter (A1-13; filters written with backslashes; `check-solution-filter-paths.mjs`), a deleted and recreated solution or project file (A1-14; a replaced file reloads, one that stays gone closes the solution; `check-solution-file-replaced.mjs`), the non-atomic project rename (A1-15; all or nothing now; `check-project-rename.mjs`), Attach to Process with non-ASCII paths (A5-12; the Windows process list garbled them; `check-attach-non-ascii.mjs`); all in CI on Linux and Windows
- [x] Automated checks in the real editor: `scripts/spikes/playwright` drives VS Code through `_electron.launch` (the Solution Explorer's webview as a frame, the C# extension in the profile, an own Xvfb display) with about 80 checks, run on Linux and Windows by the Playwright checks workflow as the release gate; the entries of [manual-testing.md](manual-testing.md) they cover are under its Automated section
- [x] The ports of [C# Solution Explorer](https://github.com/Jomblebee/csharp-solution-explorer) (jomblebee, MIT) and [vscode-solution-explorer](https://github.com/fernandoescolar/vscode-solution-explorer) (Fernando Escolar, MIT): everything we lacked, each tested (unit, integration with real `dotnet`, Playwright) and credited in [Credits](credits.md), except their own language server and debugger (see DotRush below); their open issues and closed bugs were checked for the features taken over (2026-12-11)
- [x] The Solution Explorer inside VS Code's Explorer (S)
- [x] Status bar: startup project and launch profile (S)
- [x] Test output verbosity (S)
- [x] Add New Item on the solution and solution folders (S, their #226)
- [x] Pre-build and post-build events in Project Properties (S-M)
- [x] Entity Framework, from [DotNav](https://github.com/nguyentuan0307/DotNav) (MIT): **Generate SQL Script...** (`dotnet ef migrations script`, from one migration to another, idempotent as an option, for deployments) and **Update Database to Migration...** (pick a migration, also an earlier one to roll back); Visual Studio has them as `Script-Migration` and `Update-Database -Migration` in the Package Manager Console
- [x] Any MSBuild project (`*proj`) in the solution shows with its files and builds, no per-type features (their #327; covers `.dcproj`, `.shproj`, `.wixproj`); extras only for `.esproj` (icon, the npm build in the build output) and SDK-style `.sqlproj` (icon). Not `.njsproj` (replaced by `.esproj`)
- [x] F# compile order: Add Above/Below, Move Up/Down (M)
- [x] The tree follows the active solution configuration (S; not Visual Studio's classic behaviour — Microsoft's docs say Solution Explorer ignores item conditions — but used in the team's projects, decided 2026-12-11)
- [x] Convert to Central Package Management (M)
- [x] NuGet versions and completion in project files and `Directory.*.props` (M): completion of ids and versions from the solution's `nuget.config` feeds (with credentials, like the NuGet manager), hover "4.3.0 available", an outdated version gets a yellow wavy underline as an editor decoration (not a diagnostic: no Problems/Error List noise), quick fix opens the NuGet manager at the package (decided 2026-12-11)
- [x] Options tab (M, once most settings exist)
- [x] Test run time estimate in the status bar, instead of jomblebee's Test Run Dashboard (S)
- [x] Code coverage (L; decided 2026-12-11): a third run profile "Run with Coverage" next to Run and Debug (normal runs stay as fast). The collector is what the test project already references, nothing new: `coverlet.collector` → `dotnet test <project> --collect:"XPlat Code Coverage" --settings <the solution's .runsettings>` in VSTest mode into a temp results folder (as the team's `run-coverage.ps1` in Cirrus.Core does: xunit.v3 + xunit.runner.visualstudio + coverlet.collector, exclusions in `.runsettings`), `--filter` for a selection; Microsoft.Testing.Extensions.CodeCoverage → MTP `--coverage --coverage-output-format cobertura`; coverlet.MTP → `--coverlet`; nothing referenced → Microsoft's built-in VSTest collector (`--collect "Code Coverage;Format=Cobertura"`), for an MTP project one offer to add Microsoft.Testing.Extensions.CodeCoverage (never silently). Cobertura of all target frameworks merged as a union (a line hit on either framework counts, like ReportGenerator in the script), shown with VS Code's coverage API. Coverage is cleared on every build/rebuild/clean, debug or run start (F5, Ctrl+F5, Hot Reload), normal test run, and when files change on disk (pull, branch switch); not on editing. Also shows `TestResults/**/coverage.cobertura.xml` written by a script run by hand (setting with the glob, default that path)
- [x] `dotnet` output on Windows with a non-UTF-8 code page: checked 2026-12-11 without a Chinese Windows, not affected as far as the SDK goes. Builds, tests and runs go through VS Code's terminals, which decode the console's code page. Where we read `dotnet` output through a pipe, the SDK (7.0.3xx and later) writes UTF-8 when its UI language is not English on Windows 10 1909 or later (`UILanguageOverride` in dotnet/sdk); `DOTNET_CLI_FORCE_UTF8_ENCODING` only matters before Windows 10 1909 and the .NET 10 SDK no longer reads it, so we don't set it. The template list already gets `DOTNET_CLI_UI_LANGUAGE`. Tried on CI's windows-latest (English Windows, code page 437, which cannot show CJK): `nonAsciiPath.msbuild.test.ts` runs our item, property and target-path queries on a project in `Projekt-測試-ü` and gets every path and value back exactly (CI run 48850896362). Not affected
- [x] Delete without a trash (WSL, Remote-SSH, containers; their #298, #155) (Delete only showed an error, and Delete Project had already removed the project from the solution; now it asks to delete permanently, as VS Code's Explorer does)
- [x] CPU after a branch switch (their #297) (a test fires 1002 watcher events at a project with its folders open: 2 MSBuild runs, 2 parses of the project file, the tree redraws once; only the Configuration Manager and Configure Startup Projects tabs, when open, sent their state once per event, now once per burst)
- [x] A rename that only changes case on Windows and macOS (their #238): works, checked on Windows CI with the 1.2 work
- [x] MSBuild worker processes left after our background `dotnet msbuild` runs and the Test Explorer's builds (the analyzer query of a project with several project references left 2 worker nodes idling for 15 minutes; all background queries now pass `-nodeReuse:false`, as Visual Studio's design-time builds leave none; the Test Explorer's builds are builds the user started and follow `shinobi.build.reuseNodes`)
- [x] After both ports: go through the open issues of both projects (and their closed bugs) for the features we took over, so a bug of theirs does not come along (first Project Properties: jomblebee's launch profile and property editing issues). Done 2026-12-11, every Done row of [credits.md](credits.md) against their issues and PRs: one of their bugs had come along, in F# projects Paste, drag and drop and Delete on several files did not update the `.fsproj` (vscode-solution-explorer #273, #284; our #26, fixed in 1.3.0); the rest not affected (Project Properties: nothing reported upstream), `.vcxproj` items outside the project folder stay a documented limitation
- [x] More GIFs of the refactoring forms: every form has one (Change Signature, Extract Class, Extract Superclass, Extract Interface, Pull Members Up, Push Members Down, Move Type to Namespace, Extract Members to Partial Class, Use Base Type Where Possible, Convert Abstract Class ↔ Interface; `scripts/screenshots/capture.sh`, scenes `gif-*`: the clicks do not reach the form's webview under Xvfb, the keys do)
- [x] Error List: fixed errors leave at once (decided 2026-12-15 for 1.4, shipped in 1.3.0): for open files the language server's live results replace the build's entries, as Visual Studio's "Build + IntelliSense"; checked with both C# extensions and F# with Ionide, Playwright on Linux and Windows. Hot Reload while debugging, the other item decided for 1.4, is not possible (probe 2026-12-15) and is under On request

## Released in 1.4.0 (2026-12-19)

The stable release after the 1.3.0 pre-release: no new features, the fixes for what came up in 1.3 (each in the [changelog](../CHANGELOG.md#140), with its issue) and the tests that came with them.

- [x] The bugs reported on 1.3.0 fixed, test first: the refactorings while the language server loads (#71), Ctrl+P at startup (#67), dotnet watch in Release with SDK 11 (#72, a workaround for dotnet/sdk#57358), projects a filter leaves out after Reload Window (#64), Install Mono Debug from Open VSX (#60), the "No solution found" notification (#52, #58), the user's own properties of the `Startup` configuration kept (#31), and the smaller ones of the changelog
- [x] Entries of [manual-testing.md](manual-testing.md) automated in 16 batches of Playwright checks (branches `test/1.4-batch-*`); what they found was fixed or filed (#59 and #66 moved to 1.5)
- [x] The release gate: the full Playwright run on Linux and Windows; Debug Test of VSTest tests on GitHub's Ubuntu runner shipped as a known issue (#68)

## Released in 1.5.0 (pre-release, done 2026-12-22)

The first feature release after 1.4 (1.5 and the planned 1.7 became one release on 2026-12-18). What changed for users is in the [changelog](../CHANGELOG.md#150); what was left out is in the [roadmap](roadmap.md) (1.6, 1.7, On request).

Features, each through its ship gate (its Playwright check on Linux and Windows, docs, zh-cn):

- [x] **Test Explorer follows test project changes without a build** ([#9](https://github.com/hempe/vscode-dot-studio/issues/9); done 2026-12-17, [tests.md](tests.md#when-a-test-project-changes), `check-test-explorer-project-changes.mjs`): a framework taken out or added, a new test package, a project added to or removed from the solution, `Directory.Build.props`; a missing runtime named plainly ("net9.0: the .NET 9.0 runtime is not installed"); an unreadable project file keeps its tests with the reason (#77)
- [x] **.NET Aspire** (done 2026-12-17, [run-and-debug.md](run-and-debug.md#net-aspire), `check-aspire.mjs`): F5/Ctrl+F5 on an AppHost open the dashboard logged in; with Microsoft's C# and Aspire extensions the `Startup` configuration is the Aspire extension's, so breakpoints hit in the services; with Microsoft's C# extension alone the Aspire extension is suggested once; a missing Aspire CLI (ASPIRE009) gets a warning with the install command. The checks install the templates and the CLI per run and run in CI
- [x] **Add > .NET Aspire Orchestrator Support...** (done 2026-12-19, [run-and-debug.md](run-and-debug.md#add-net-aspire-orchestrator-support), `check-aspire-orchestrator.mjs`): AppHost and ServiceDefaults from `dotnet new`, added to the solution, the project registered by Aspire version, `AddServiceDefaults()` / `MapDefaultEndpoints()` in a top-level `Program.cs`, the AppHost made the startup project
- [x] **Container publish** (done 2026-12-17, [publish.md](publish.md#container-registry), `check-container-publish.mjs`): Visual Studio's container registry profiles built by the .NET SDK (no Dockerfile): pushed, loaded into Docker or Podman, or saved as a `.tar.gz`; Dockerfile profiles say why they can't publish here
- [x] **`.resx` editor** (done 2026-12-17, [resx-editor.md](resx-editor.md), `check-resx-editor.mjs`): name, neutral value, a column per culture file and comment; add, rename and remove across the culture files, Add Language, missing translations marked; text edits that keep the rest of the XML; the reasons for a broken file in the user's language (2026-12-19). A culture file changed by an Undo after a save is saved with the opened file (#112); the tab's dirty state for culture edits is #106 (1.6)
- [x] **Blazor WebAssembly: start and debug like Visual Studio** (done 2026-12-17, CI fixes 2026-12-19, [run-and-debug.md](run-and-debug.md#blazor-webassembly), `check-blazor-wasm-debug.mjs`): a standalone app can be the startup project; F5 debugs the browser's code through the `blazorwasm` debug type in the first Chromium-based browser installed; Ctrl+F5 without the debugger; with the Open VSX extension, .NET 11 apps without a debugging proxy start without the browser debugger and say why (#78); Stop ends .NET 11's development server on Linux and macOS (#80)
- [x] **Break on specific exceptions, documented** (done 2026-12-17, [run-and-debug.md](run-and-debug.md#break-on-specific-exceptions)): Edit Condition... on All Exceptions with a type, a list or `!Type`; Visual Studio's Exception Settings window is 1.7's
- [x] **Inline values while debugging with both C# extensions** (done 2026-12-17, [run-and-debug.md](run-and-debug.md#variable-values-in-the-editor), `check-inline-values.mjs`): our own inline values provider; `shinobi.debug.inlineValues` turns it off
- [x] **A hint after a new `.editorconfig`** (done 2026-12-17, [code-analysis.md](code-analysis.md#from-ctrl-configure-severity), `check-inline-values.mjs`): Restart Language Server, for the Configure severity bug in the C# extensions
- [x] **Manage .NET Tools...** (done 2026-12-19, [dotnet-tools.md](dotnet-tools.md), `check-dotnet-tools.mjs`): Browse, Installed and Updates for .NET tools with the NuGet manager's lists; install for the repository (tool manifest) or globally; Restore Tools after a clone; Entity Framework's `dotnet-ef`, `dotnet-svcutil` and the scaffolder use the same install
- [x] **Scaffolding** (done 2026-12-19, [scaffolding.md](scaffolding.md), `check-scaffolding.mjs`): Add > New Scaffolded Item... with MVC and API controllers, Razor Pages (empty and with Entity Framework) and Identity, through `dotnet aspnet-codegenerator`; analyzer projects' classes left out of the model list (#113). The MVC View, Minimal API and Razor Component scaffolders are 1.7's
- [x] **Code loaded per feature** (done 2026-12-19, DEVELOPER.md "Code loaded per feature", `webviewBundle.test.ts`): activation only where .NET is (no `onStartupFinished`), the start bundle about half (670 KB instead of 1.3 MB), activation 24 ms instead of 60 ms with a solution; the features in `out/chunks/` loaded on first use
- [x] **Endpoints Explorer and `.http` files** (done 2026-12-19, [http-files.md](http-files.md), `check-http-client.mjs`): Send request in Visual Studio's `.http` dialect (variables, environments, secrets from user secrets, named requests, dynamic variables), Endpoints Explorer with Generate Request; works without a solution. Left out, now On request: the Debug link, `AzureKeyVault` and `Encrypted` secrets, completion of variables
- [x] **Entity Framework, the rest** (done 2026-12-19, [entity-framework.md](entity-framework.md), `check-entity-framework.mjs`): List Migrations, Bundle Migrations..., Optimize DbContext; `dotnet-ef` installed through the .NET tools install, in the project's EF Core major version; a restore first on a fresh clone (#108); `--output-dir CompiledModels` for a DbContext in a sub-namespace (#109)
- [x] **NuGet manager details** (done 2026-12-19, [nuget.md](nuget.md#tabs), `check-nuget-block-updates.mjs`, `check-nuget-sources.mjs`): Block Updates / Allow Updates written as an exact version where the version is (project file, each framework's version, `Directory.Packages.props`, `VersionOverride`), as Visual Studio reads it; a range with an upper bound keeps updates inside it; the Package source dropdown on Installed too; a floating version is refused (code review)

Alongside:

- [x] **Out of scope, with reasons** (done 2026-12-17): Parallel Stacks / Tasks windows, IntelliTrace, Snapshot Debugger, Live Unit Testing, the Settings designer and T4's Run Custom Tool under Not Planned in the roadmap and in [visual-studio-comparison.md](visual-studio-comparison.md)
- [x] **"More code analysis" docs** (done 2026-12-17, [code-analysis.md](code-analysis.md)): analyzer packages, `AnalysisMode`, `EnforceCodeStyleInBuild`, severities in `.editorconfig`
- [x] **Two quick checks** (done 2026-12-17): Configure severity works with both C# extensions (it fails while the `.editorconfig` is newer than the server's load: the hint above); inline values needed `"debug.inlineValues": "on"` with the Open VSX extension and did not show with Microsoft's (our provider above)
- [x] **ReSharper next to our extension** (done 2026-12-19, [troubleshooting.md](troubleshooting.md#using-with-resharper-for-vs-code), `check-resharper.mjs`): side by side everything works; with the C# extension off the warning names what stops working and opens its page
- [x] **A failed Start with dotnet watch keeps its output** ([#66](https://github.com/hempe/vscode-dot-studio/issues/66); done 2026-12-19): a shell wrapper per OS (`/bin/sh -c`, `powershell.exe -EncodedCommand`) keeps the terminal and the reason after a failure; Ctrl+C and Ctrl+R work as before
- [x] **A changed `Directory.Packages.props` re-evaluates only the projects it applies to** ([#59](https://github.com/hempe/vscode-dot-studio/issues/59); done 2026-12-19), with tests for the import chain
- [x] **New project files under `build/`, `packages/` and the like refresh the tree** ([#75](https://github.com/hempe/vscode-dot-studio/issues/75) and its follow-up; done 2026-12-19, `check-watch-build-folder.mjs`)
- [x] **The `.resx` editor's reasons for a broken file in the user's language** (done 2026-12-19): codes from `resxDocument.ts`, sentences with zh-cn entries in the extension host
- [x] **Visual Studio's Add submenu** (done 2026-12-20, [context-menus.md](context-menus.md)): the Add entries of the solution, solution folders, projects and folders in one submenu with Visual Studio's labels

Before the release:

- [x] **Docs** (done 2026-12-22): each feature has its page (tests.md; run-and-debug.md for Aspire, Blazor, inline values and exceptions; publish.md, resx-editor.md, code-analysis.md, dotnet-tools.md, scaffolding.md, entity-framework.md, http-files.md, nuget.md; troubleshooting.md for ReSharper) and its README store-page line
- [x] **`scripts/spikes/playwright/README.md` lists every check** (done 2026-12-22, 130 checks): the 11 missing ones added and a merge conflict left in it resolved; `src/test/unit/build/playwrightReadme.test.ts` fails when a check is missing
- [x] **Test audits of the 1.5 areas** (done 2026-12-21, branches `test/audit-*`): every menu entry, button, option, message and error path of the new features driven through the UI; what they found fixed, or filed for 1.6
- [x] **Full Playwright run on Linux and Windows** of the 1.5 branch (done 2026-12-22: run 50849233668, 261 jobs, and the re-runs of what failed, the last 50930418282): all green except two intermittent failures, filed for 1.6 (#105 check-resharper, #114 check-dotnet-watch on Windows)
- [x] **Code review of the 1.5 changes** (done 2026-12-21, `docs/superpowers/plans/2026-12-22-review-1.5.md`): seven should-fix findings fixed, one filed (#106), the nits left for 1.6
- [x] **The Contoso tour** (done 2026-12-22, `scripts/screenshots/sample/TOUR.md`): walking it found #108, #109 and #112, the 1.5 screenshots #111 and #113; all fixed
