# Coming from Visual Studio

Where the things you use in Visual Studio are in VS Code with this extension, and what works differently. For each feature's state (supported, works differently, not planned) see the [Visual Studio comparison](visual-studio-comparison.md); for every key, [Keyboard shortcuts](keyboard-shortcuts.md).

## Where the menus went

VS Code has no Build, Debug, Test or Tools menu for .NET. The commands Visual Studio has in its menu bar are in three places here:

- **The Solution Explorer's context menus**: right-click the solution, a project, a folder, a file or a reference. Most of Visual Studio's Project and Build menus are there, as they are on Visual Studio's own context menus. Every entry: [Context menus](context-menus.md).
- **The Solution Explorer's toolbar**: the solution configuration (Debug ▾), the framework or startup profile, Start ▷ (with Start Without Debugging, Start with dotnet watch and Attach to Process... on its arrow), and the tree's buttons. See [Toolbar](solution-explorer.md#toolbar).
- **The command palette** (Ctrl+Shift+P): type `.NET:` for this extension's commands (Open Solution..., Configuration Manager..., Exception Settings, Options..., ...).

## Windows and dialogs

| Visual Studio | Here | How to open it |
|---|---|---|
| Solution Explorer | The **Solution Explorer** view, in the activity bar; the setting `shinobi.solutionExplorer.location` moves it to the secondary side bar (on the right, as in Visual Studio) or into VS Code's Explorer. [Solution Explorer](solution-explorer.md) | Ctrl+Alt+L, or **.NET: Focus Solution Explorer** |
| File > Open > Project/Solution | Opening a folder finds its `.sln` or `.slnx`; **.NET: Open Solution...** switches to another. A `.csproj`, `.sln`, `.slnx` or `.slnf` in VS Code's Explorer has **Open in Solution Explorer** | Command palette, or the Solution Explorer's `...` menu |
| File > New > Project | **.NET: Create New Project...**; in an open solution, right-click it > **Add** > **New Project...**. [Templates](templates.md) | Command palette, solution context menu |
| Add > New Item / Existing Item | The same, on the solution, solution folders, projects and folders | Ctrl+Shift+A, Shift+Alt+A, or the **Add** submenu |
| Build > Build / Rebuild / Clean Solution | **Build**, **Rebuild**, **Clean** on the solution and on each project | Ctrl+Shift+B builds the solution (the default build task), or the context menus |
| Solution Configurations dropdown | The **Debug ▾** dropdown in the Solution Explorer toolbar: configuration and platform for builds, F5 and tests | Toolbar, or **.NET: Select Solution Configuration...** |
| Build > Configuration Manager | The **Configuration Manager** tab, written to the `.sln` or `.slnx`. [Configuration Manager](configuration-manager.md) | Right-click the solution, the Debug ▾ dropdown, or **.NET: Configuration Manager...** |
| Set as Startup Project | The same, on projects that can be started; the startup project is shown in the status bar, a click picks another. It is stored in `.vscode/launch.json` (see below). [Run & Debug](run-and-debug.md#startup-project) | Project context menu, status bar |
| Solution Properties > Configure Startup Projects | The **Configure Startup Projects** tab, with Visual Studio's `.slnLaunch` file. [Startup profiles](run-and-debug.md#startup-profiles-several-startup-projects) | Right-click the solution, or **.NET: Configure Startup Projects...** |
| Debug > Start Debugging / Start Without Debugging | F5 and Ctrl+F5; **Debug** > **Start New Instance** on a project. A Blazor WebAssembly app (standalone, or a Blazor Web App's server) is debugged in the browser as in Visual Studio, with a Chromium-based browser. [Blazor WebAssembly](run-and-debug.md#blazor-webassembly) | F5, Ctrl+F5, the ▷ Start button, the project's Debug submenu |
| Hot Reload | **Start with dotnet watch (Hot Reload)**, without the debugger; when `dotnet watch` crashes on a file added under `wwwroot` (a .NET SDK bug), a notification says so and **Start Again** starts it again. [Hot Reload](run-and-debug.md#hot-reload) | The arrow next to ▷ Start, a project's Debug submenu, or the command palette |
| Debug > Attach to Process (Ctrl+Alt+P) | A picker of the running .NET programs; no key. [Attach to Process](run-and-debug.md#attach-to-process) | **.NET: Attach to Process...**, or the arrow next to ▷ Start |
| Locals, Watch, Call Stack, Breakpoints, Immediate window | VS Code's **Run and Debug** view (Variables, Watch, Call Stack, Breakpoints) and the **Debug Console** for the Immediate window, from the C# extension's debugger | Ctrl+Shift+D, Ctrl+Shift+Y |
| Debug > Windows > Exception Settings | The **Exception Settings** tab: Common Language Runtime Exceptions with Break When Thrown. [Exception Settings](run-and-debug.md#exception-settings) | Ctrl+Alt+E, **.NET: Exception Settings**, or right-click in the Call Stack while debugging |
| Test Explorer | VS Code's **Testing** view (the flask icon) and ▷ icons in the editor gutter. [Tests](tests.md) | The Testing view, or **Run Tests** / **Debug Tests** on the solution, a project, folder or file |
| Error List | The **Error List** in the panel, next to Problems and Output; its counts are in the status bar. [Error List](error-list.md) | **.NET: Show Error List** (no key: VS Code's Ctrl+\\ splits the editor), or a click on the counts |
| Output window | VS Code's **Output** panel; this extension writes to **Shinobi .NET Studio** | **.NET: Show Log** |
| Manage NuGet Packages | The **NuGet Package Manager** tab: Browse, Installed, Updates, and Consolidate for the solution. [NuGet](nuget.md) | Right-click a project or the solution > **Manage NuGet Packages...**; **Update...** on a package in Dependencies |
| Tools > NuGet Package Manager > Package Manager Settings (Package Sources) | The `NuGet.Config` files NuGet reads; a **Sources** tab in the NuGet manager when `shinobi.nuget.packageSources` is on. [Package sources](nuget.md#package-sources-and-package-source-mapping) | NuGet manager |
| Package Manager Console | No console. Entity Framework's commands are in the project's **Entity Framework** submenu (below); everything else is the `dotnet` command in VS Code's terminal | **Open in Terminal** on the solution, a project or folder |
| Entity Framework in the Package Manager Console (`Add-Migration`, `Update-Database`, `Script-Migration`, ...) | The **Entity Framework** submenu of a project: a form per command with the console's parameters, run with `dotnet ef` (EF6: the package's `ef6`; for a .NET Framework project on Linux and macOS its `ef6.dll` on .NET, as Mono cannot run `ef6.exe`). [Entity Framework](entity-framework.md) | Project context menu |
| EF Core Power Tools > Reverse Engineer | **Entity Framework** > **Reverse Engineer...**, with Power Tools' engine and its `efpt.config.json` | Project context menu |
| Add > New Scaffolded Item | The same, on web projects and their folders, with `dotnet aspnet-codegenerator`. [Scaffolding](scaffolding.md) | **Add** submenu |
| Add > Connected Service / Service Reference | **Add** > **Service Reference...**: WCF Web Service (`dotnet-svcutil`, with **Configure Service Reference...**), gRPC or OpenAPI (NSwag). [Connected Services](connected-services.md) | Project context menu, or the project's Connected Services folder |
| Add > .NET Aspire Orchestrator Support | The same, on web and worker projects. [.NET Aspire](run-and-debug.md#add-net-aspire-orchestrator-support) | **Add** submenu |
| Manage User Secrets | The same: opens `secrets.json` in your profile | Project context menu |
| Project > Properties | The **Properties** tab: Application, Build (with build events), Package and Debug (launch profiles). [Project Properties](project-properties.md) | Alt+Enter on a project, **Properties** in its menu, or **.NET: Project Properties** |
| Properties window of a file (Build Action, Copy to Output Directory) | The **File Properties** tab for the file. [File Properties](file-properties.md) | F4 on a file, or **Properties** in its menu |
| Build > Publish | The **Publish** tab with Visual Studio's `.pubxml` profiles: Folder, container registry and Azure App Service (to an existing app, signed in with VS Code's Microsoft account or the Azure CLI). [Publish](publish.md) | Right-click a project > **Publish...** |
| Analyze > Code Cleanup | **Code Cleanup** on the solution, a project, folder or C# file, with `dotnet format`. [Code Cleanup](code-cleanup.md) | Ctrl+K, Ctrl+E in a C# file, or the context menus |
| Sync Namespaces | The same, on a project or folder. [Sync Namespaces](sync-namespaces.md) | Context menu |
| Quick Actions and Refactorings (Ctrl+.) | Ctrl+.: the C# extension's refactorings, and this extension's Extract Interface, Change Signature, Pull Members Up and the others Visual Studio and Rider have. [Enhanced refactorings](enhanced-refactorings.md) | Ctrl+. in a C# file |
| Rename (Ctrl+R, Ctrl+R) | **F2** in the editor; when the file is named after the type, it offers to rename the file too | F2 |
| Resource Explorer, `.resx` editor | A `.resx` opens as a table of names, values per culture and comments. [Resource editor](resx-editor.md) | Open the `.resx` |
| EditorConfig designer (open an `.editorconfig`) | An `.editorconfig` opens in the designer: Whitespace, Code Style, Naming Style, Analyzers. [EditorConfig designer](editorconfig-designer.md) | Open the `.editorconfig` |
| `.http` files, Endpoints Explorer | **Send request** above each request; **Endpoints Explorer** below the Solution Explorer. [.http files](http-files.md) | Open a `.http` file |
| Tools > Options | **.NET: Options...** shows this extension's settings on Visual Studio's Tools > Options pages; VS Code's own options are in its Settings editor (Ctrl+,). [Settings](settings.md) | Command palette, or the Solution Explorer's `...` menu |
| Git Changes | VS Code's **Source Control** view | Ctrl+Shift+G |
| SQL Server Object Explorer | Not part of this extension: Microsoft's SQL Server (mssql) extension | |

## Keys

Debugging and navigation keys are mostly the same as Visual Studio's (F5, F9, F10, F11, F12, Ctrl+.). This extension adds Visual Studio's keys where they don't clash with VS Code's: Ctrl+F5, Ctrl+Alt+E, Ctrl+Alt+L, Ctrl+K, Ctrl+E, Ctrl+[, S, and in the Solution Explorer F2, Delete, Ctrl+C/X/V, Ctrl+Shift+A, Shift+Alt+A, Alt+Enter and F4. Where they differ, for example Find All References (Shift+Alt+F12 instead of Shift+F12) or running tests (Ctrl+; A instead of Ctrl+R, A): [Visual Studio's keys in VS Code](keyboard-shortcuts.md#visual-studios-keys-in-vs-code).

## What works differently

- **Two extensions, not one IDE.** This extension is the Visual Studio layer: Solution Explorer, NuGet, Error List, Test Explorer, wizards, publish. Editing C# (IntelliSense, live errors, navigation, refactorings, Razor) and the debugger come from a C# extension: Microsoft's `ms-dotnettools.csharp`, or `muhammad-sammy.csharp` in VSCodium and other Open VSX editors. Some of its own features overlap with this extension; where it allows, this extension switches them off (see [Settings](settings.md)).
- **The startup project lives in `.vscode/`.** Visual Studio keeps the startup project and launch profile in `.vs/` per user. Here "Set as Startup Project" writes a `Startup` configuration to `.vscode/launch.json` and a `StartupPreBuild` task to `.vscode/tasks.json`. Commit them to give the team a default, or add them to `.gitignore` to keep the choice personal. F5 runs whatever configuration is selected in VS Code's Run and Debug view, `Startup` by default.
- **Run and Debug is VS Code's.** Variables, Watch, Call Stack and Breakpoints (including exception breakpoints, see [Break on specific exceptions](run-and-debug.md#break-on-specific-exceptions)) are VS Code's Run and Debug view; Visual Studio's Immediate window is the Debug Console. Diagnostic Tools and Edit and Continue aren't there. Hot Reload is **Start with dotnet watch (Hot Reload)** (`dotnet watch`, without the debugger); see [Run & Debug](run-and-debug.md).
- **Errors are reliable after a build.** As in Visual Studio, the Error List and the markers in the Solution Explorer come from the last build; for open files the C# language server's live results replace the build's (a fixed error leaves at once), other files keep the build's unless you set `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"`.
- **Generated code is from the last build.** Dependencies > Analyzers shows what the source generators wrote in the last build started by this extension, not live like Visual Studio. A project that was up to date before needs one Rebuild.
- **Tests run in VS Code's Testing view.** Microsoft.Testing.Platform and VSTest projects show there, with icons in the editor gutter. Use them (or Run Tests / Debug Tests in the Solution Explorer, see [Tests](tests.md)); the C# extension's "Run/Debug Tests in Context" menu items go through VSTest and fail for Microsoft.Testing.Platform projects without `Microsoft.NET.Test.Sdk`.
- **Windows-encrypted credentials only on Windows.** Visual Studio encrypts NuGet passwords and publish passwords with Windows DPAPI, which nothing outside Windows can read (the NuGet manager reads the NuGet ones on Windows, as NuGet does). Outside Windows the NuGet manager's "Enter New Token..." keeps NuGet tokens in VS Code's Secret Storage (the system's keychain), which the `dotnet` processes, terminals and tasks VS Code starts get; a `ClearTextPassword` in `NuGet.Config` or the `NuGetPackageSourceCredentials_<source>` environment variable work too, or use the Azure Artifacts Credential Provider, which signs in restore, the build and the NuGet manager ([NuGet](nuget.md#private-feeds)).
- **Publish is Folder, container registry and Azure App Service.** Profiles in `Properties/PublishProfiles/` are shared with Visual Studio; container images are built with the .NET SDK, not from a Dockerfile. Azure App Service profiles publish to an existing app with zip deploy, Visual Studio's Web Deploy ones too (Web Deploy's own options don't apply); no password is stored, the sign-in is VS Code's Microsoft account or the Azure CLI's. Creating an app, FTP and IIS profiles: from Visual Studio.
- **A solution opened through a linked folder** (a symbolic link, a junction, macOS's `/var`): builds, the Error List, the tree's markers and the Testing view follow the folder you opened, but breakpoints don't stop there (the debugger knows the files by their real path) and builds you start yourself through the link can fail. Open the real folder; see [Troubleshooting](troubleshooting.md#a-folder-opened-through-a-link).
- **The tree follows the project's items.** Files a `<Compile Remove>` or `DefaultItemExcludes` leaves out are hidden, and linked files from other folders appear with a link badge. Show All Files greys the excluded ones out, and Exclude From Project writes the `Remove` items and Include In Project deletes them (or adds `Include` items with the item type for files the defaults leave out), like Visual Studio; see [Show All Files and linked files](solution-explorer.md#show-all-files-and-linked-files). Old-style projects (non-SDK) have no Exclude / Include entries. Unlike Visual Studio's classic Solution Explorer, which shows items with a `Condition` in every configuration, the tree shows the items and packages of the configuration chosen in the toolbar (see [Toolbar](solution-explorer.md#toolbar)).
- **Code Cleanup** formats, removes unused usings and applies `.editorconfig` fixes like Visual Studio's, from the tree and with Ctrl+K, Ctrl+E, but reads no Visual Studio cleanup profiles and does not sort usings; see [Code Cleanup](code-cleanup.md).
- **`.editorconfig`.** The C# extension applies `.editorconfig` to C# code; for other files VS Code needs the EditorConfig extension. The file opens in Visual Studio's designer ([EditorConfig designer](editorconfig-designer.md)); its Analyzers tab lists the .NET SDK's rules, not those of analyzer packages.
- **Databases.** Visual Studio's SQL Server Object Explorer isn't part of this extension. In VS Code, Microsoft's SQL Server (mssql) extension (`ms-mssql.mssql`) connects to SQL Server and Azure SQL and runs queries; in VSCodium, look for a database client on Open VSX. Entity Framework's commands are in the project's Entity Framework submenu (above).
- **Searching the Solution Explorer** (Visual Studio's Ctrl+;) is VS Code's Ctrl+P (files by name) together with Sync with Active Document; typing in the tree jumps to the next node whose name starts with what you type.

## The debugger: which C# extension

The debugger comes from the C# extension, and the two have different ones:

- **Microsoft's** `ms-dotnettools.csharp` brings vsdbg, Visual Studio's debugger engine. Its licence allows it only in Microsoft's VS Code.
- **The Open VSX one** `muhammad-sammy.csharp` brings Samsung's open-source netcoredbg. It is the one in VSCodium, Cursor, Windsurf and other Open VSX editors.

What each does with Visual Studio's debugging features:

| Visual Studio feature | Microsoft's (vsdbg) | Open VSX (netcoredbg) |
|---|---|---|
| Conditional breakpoints | Yes | Yes |
| Function breakpoints (Breakpoints > **+** > Function Breakpoint) | Yes | Yes |
| Hit counts | Yes | No: it stops at every hit |
| Tracepoints (VS Code's logpoints) | Yes | No: it stops like a breakpoint and logs nothing |
| Data breakpoints (Break When Value Changes) | No | No |
| Set Next Statement (VS Code's **Jump to Cursor**) | Yes | No ("gotoTargets is not supported") |
| Run to Cursor | Yes | Yes |
| Exception breakpoints: all exceptions, user-unhandled | Yes | Yes |
| Exception Settings by type (this extension's [Exception Settings](run-and-debug.md#exception-settings) window) | Yes | Yes |
| Edit and Continue, Hot Reload under F5 | No: a change saved while debugging is not applied | No |
| Attach to Process | Yes | Yes |
| Values in the editor while stopped (inline values, this extension's provider) | Yes | Yes |
| Step Into Specific | No | No |

The gaps of netcoredbg are listed in [#165](https://github.com/hempe/vscode-dot-studio/issues/165) (hit counts, logpoints and more), with a plan to fill them in this extension. #165 also lists Run to Cursor; in this check it stopped at the line with both debuggers.

Hot Reload without the debugger works with both: **Start with dotnet watch (Hot Reload)**, see [Run & Debug](run-and-debug.md#hot-reload).

Checked on 2026-12-25 on Linux x64, with a .NET 10 console app, each feature set through VS Code's debugging API and the debugger's answer read: Microsoft's VS Code 1.151.1 with `ms-dotnettools.csharp` 11.10.7 (vsdbg 18.14.11104.3), and Code - OSS 1.138.0 with `muhammad-sammy.csharp` 11.10.5 (netcoredbg 3.2.0-1). The probe is on the branch `probe/2.0-debugger-table`.

## What is missing

Not here, with the reason and what to use instead in the [Visual Studio comparison](visual-studio-comparison.md):

- Edit and Continue, and Hot Reload with the debugger attached: F5 applies no code changes (neither C# extension's debugger can); Hot Reload is `dotnet watch` without the debugger
- Diagnostic Tools and the profiler (the `dotnet-trace`, `dotnet-counters` and `dotnet-gcdump` tools do the measuring; a Diagnostic Tools window is planned after 2.0), Parallel Stacks, IntelliTrace, Live Unit Testing
- Publish with FTP and IIS Web Deploy (planned after 2.0), creating an Azure App Service app, deployment slots in the Azure list, Azure Functions and container apps, and container profiles built from a Dockerfile: do those from Visual Studio (or the Azure portal)
- Docker launch profiles (planned after 2.0)
- The Package Manager Console (the `dotnet` command in the terminal; Entity Framework's commands are in the menu)
- Old-style (non-SDK) projects and `packages.config`; WinForms and WPF designers; running .NET Framework projects natively off Windows (SDK-style `net4x` projects run under Mono there)
- On macOS, breakpoints don't stop after Attach to Process or in Debug Test (seen on GitHub's macOS runners, F5 stops there; [#196](https://github.com/hempe/vscode-dot-studio/issues/196))
- Per-framework packages, partly: since 1.9 the NuGet manager shows and edits a line per target framework for packages in the project file with conditional `ItemGroup`s; not yet under Central Package Management, in `Choose` blocks or with versions written as properties ([Packages per target framework](nuget.md#packages-per-target-framework), [#116](https://github.com/hempe/vscode-dot-studio/issues/116))
- Search in the Solution Explorer, Task List, the Settings designer and T4 templates

Something you use every day missing from this page? [Open an issue](https://github.com/hempe/vscode-dot-studio/issues) and say what Visual Studio does.
