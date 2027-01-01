# Shinobi .NET Studio Documentation

A Visual Studio-style workflow in VS Code and VSCodium: a Visual Studio-style Solution Explorer, NuGet Package Manager, Error List, Test Explorer, templates and Publish for .NET.

One page per area:

| Page | What it covers |
|---|---|
| [Getting started](#getting-started) | Install, the walkthrough, open a solution, build, run, test |
| [Coming from Visual Studio](coming-from-visual-studio.md) | Where Visual Studio's menus, windows and keys are here, what works differently and what is missing |
| [Visual Studio comparison](visual-studio-comparison.md) | Feature by feature: what is supported, what works differently, what is not planned and why |
| [Solution Explorer](solution-explorer.md) | The tree, toolbar, keys, Dependencies, errors in the tree |
| [Context menus](context-menus.md) | Every right-click menu of the Solution Explorer and the Error List, command by command |
| [Keyboard shortcuts](keyboard-shortcuts.md) | This extension's keys, and Visual Studio's keys in VS Code |
| [Project Properties](project-properties.md) | The Properties tab of a project: Application, Build, Package and Debug (launch profiles), where each value comes from, Override here and Clear |
| [File Properties](file-properties.md) | The Properties of a file (F4): Build Action, Copy to Output Directory, Custom Tool, Custom Tool Namespace, written into the project file as Visual Studio does |
| [Run & Debug](run-and-debug.md) | Startup project, several startup projects, launch profiles, Debug/Release, F5, Ctrl+F5, Start New Instance, Blazor WebAssembly, .NET Aspire, Attach to Process, Hot Reload, HTTPS development certificate, break on specific exceptions, variable values in the editor |
| [Error List](error-list.md) | Errors, warnings and messages as a table |
| [Code analysis](code-analysis.md) | More rules than the built-in ones (analyzer packages, `AnalysisMode`, `EnforceCodeStyleInBuild`), severities in `.editorconfig` and from Ctrl+., where the results show |
| [Tests](tests.md) | The Test Explorer for Microsoft.Testing.Platform and VSTest projects: run, debug, run settings, code coverage, following project file changes, missing runtimes |
| [NuGet](nuget.md) | Browse, Installed (with transitive packages), Updates, Consolidate, private feeds |
| [.NET Tools](dotnet-tools.md) | Manage .NET Tools: Browse, Installed and Updates for the repository's tool manifest (`dotnet-tools.json`) and your global tools; Restore Tools after a clone |
| [Templates](templates.md) | Add New Project and Add New Item |
| [Configuration Manager](configuration-manager.md) | Solution configurations and platforms, and what each project builds in; the .NET SDK the solution builds with (`global.json`) |
| [Code Cleanup](code-cleanup.md) | Format, remove unused usings and apply `.editorconfig` fixes on a file, folder, project or solution |
| [Enhanced refactorings](enhanced-refactorings.md) | Extract Interface, Extract Members to Partial Class, Extract Superclass, Extract Class, Pull Members Up, Push Members Down, Use Base Type, Convert Abstract Class ↔ Interface, Move Type to Namespace and checked Extract Method, added to the C# language server's refactorings; hide the ones you never use; Generate TypeScript Interface from C# types |
| [Paste JSON / XML As Classes](paste-as-classes.md) | Visual Studio's Paste Special: the clipboard's JSON or XML as C# classes at the cursor, with Visual Studio's output |
| [Sync Namespaces](sync-namespaces.md) | Change the namespaces of a project's or folder's C# files to match their folders |
| [Remove Unused References](remove-unused-references.md) | The package and project references a project's code does not use, removed from the project file after a list with Remove or Keep for each |
| [Publish](publish.md) | The Publish tab: Folder, container registry and Azure App Service profiles |
| [Scaffolding](scaffolding.md) | Add New Scaffolded Item: MVC and API controllers, Razor views, minimal API endpoints, Razor pages and Razor components with Entity Framework (create, read, update, delete) and Identity, with `dotnet aspnet-codegenerator` |
| [Entity Framework](entity-framework.md) | Migrations (Add, List, Update Database to the last or a picked migration, Generate SQL Script, Bundle, Remove), Check Pending Model Changes, DbContext Info, Optimize DbContext and Drop Database from a project's context menu, each in a form with the Package Manager Console's parameters and the command line; EF Core with `dotnet ef`, EF6 with the package's `ef6` (Enable Migrations too); Reverse Engineer (database-first) and Refresh from Database like EF Core Power Tools, with its `efpt.config.json` |
| [Resource editor (.resx)](resx-editor.md) | `.resx` files as a table of name, neutral value, a column per culture file and comment: add, rename (in all culture files), remove, missing translations, the generated `Designer.cs` |
| [EditorConfig designer](editorconfig-designer.md) | `.editorconfig` files in Visual Studio's designer: the Whitespace, Code Style, Naming Style and Analyzers tabs, each option with its value, severity and the file it comes from; changes written where Visual Studio writes them |
| [.http files and Endpoints Explorer](http-files.md) | Send the requests of `.http` files in Visual Studio's format (variables, environments in `http-client.env.json`, request variables, `{{$…}}` functions), the response beside the editor; the endpoints of web projects and Generate Request |
| [Connected Services](connected-services.md) | WCF/SOAP service references, gRPC references and OpenAPI references |
| [Settings](settings.md) | This extension's settings, the Options tab (Visual Studio's Tools > Options pages for them) and the C# extension defaults it changes |
| [Tidying up VS Code](tidying-up-vs-code.md) | Hide the VS Code views ours replace (Problems, the Explorer, Run and Debug's Start dropdown), move views, and keep and share that layout in a profile |
| [Accessibility](accessibility.md) | Keyboard only, screen readers and High Contrast themes: what the views support |
| [Troubleshooting](troubleshooting.md) | The log, common problems, reporting a bug |

## Getting started

From installing to the first build, run and test.

### What you need

The extension runs on top of an editor, the .NET SDK and a C# extension:

- **VS Code** 1.106 or later, or **VSCodium** or **Positron** (other Open VSX editors are not tested)
- The **.NET SDK** 8.0 or later; .slnx solutions need 9.0.200 or later
- A **C# extension**: [C#](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) (`ms-dotnettools.csharp`) in VS Code, or [the open source fork](https://open-vsx.org/extension/muhammad-sammy/csharp) (`muhammad-sammy.csharp`) in VSCodium and other Open VSX editors (Microsoft's C# extension and its debugger are licensed only for Visual Studio Code and Visual Studio).
  - It provides C# editing (IntelliSense, live errors, navigation, refactorings) and the debugger; this extension provides the Visual Studio parts around them.
  - C# Dev Kit is not needed.
- Or, instead of a C# extension (from 2.1, not published yet): **vscode-roslyn-host** (`csharp-language-server`), the same Roslyn language server and the netcoredbg debugger as a small extension with no Microsoft C# tooling. See [With vscode-roslyn-host](#with-vscode-roslyn-host).

When one of these is missing, the extension says so when the solution opens, and F5 says it again instead of failing in its build: no .NET SDK, a `global.json` that asks for an SDK that is not installed (with the version and its download page), no C# extension or a turned-off one. See [Troubleshooting](troubleshooting.md#a-new-machine-whats-missing).

#### With vscode-roslyn-host

The extension uses it when no C# extension is turned on. With Microsoft's C# extension or the Open VSX one turned on, the host keeps its own server off, and that C# extension is used as before.

What changes with it:

- **F5, Debug Test, Attach to Process** use its debugger (SharpDbg, or netcoredbg by its setting). `launch.json` keeps `"type": "coreclr"`, so the same file works for a team that also uses the C# extensions.
- **The solution** the Solution Explorer opens is loaded in its language server without a question. Unloaded projects are left out.
- **Our refactorings** load into its language server.
- **Blazor WebAssembly**: F5 debugs the app and its code in the browser with the host's Blazor debugger. `launch.json` keeps `"type": "blazorwasm"`. The host brings its own debugging proxy, so .NET 11 apps need none in the app.
- **.NET Framework** tests and apps: as without a C# extension (the `clr` debugger is Microsoft's).

Settings of the host you may want (the rest are in [its README](https://github.com/hempe/vscode-roslyn-host#readme)):

- `csharpLanguageServer.server.diagnosticsScope`: `openFiles` (the default) or `fullSolution`, the server's errors and warnings for the whole solution in the Problems panel and the Error List. It is heavy on big solutions. Microsoft's `dotnet.backgroundAnalysis.*DiagnosticsScope` settings work too.
- `csharpLanguageServer.debug.debugger`: which debugger F5 uses, SharpDbg (the default) or netcoredbg.

### The walkthrough
On the first install VS Code opens the extension's walkthrough on its Welcome page (in the background when you are typing in an editor). Five steps, each with a button that does it: open a solution in the Solution Explorer, set the startup project and press F5, manage NuGet packages, run tests in the Test Explorer, and Visual Studio's keys. Open it again with **.NET: Getting Started** or **Welcome: Open Walkthrough...** in the command palette, or the **Getting started** link of the Solution Explorer while no solution is open. VS Code ticks a step once you have done it (opened the view, run the command); the setting `workbench.welcomePage.walkthroughs.openOnInstall` turns the opening on install off for every extension.

### Tested systems

Every change is tested on **Linux and Windows**: the unit tests and every check that drives the real VS Code through its UI (about 150 of them, `src/test/e2e`).

**Editors and C# extensions.** Tested:

- **VS Code** (Microsoft's, the current release) **with Microsoft's C# extension**: every check, on Linux and Windows (GitHub's CI).
- **VS Code with the Open VSX C# extension** (`muhammad-sammy.csharp`, netcoredbg): a job of its own on CI runs the checks for what differs with it: the solution loads, the Error List, our refactorings in its language server, F5 with breakpoints, the Debug Console and Exception Settings. On our machines most checks run in Code - OSS (Arch Linux's build of VS Code) with this extension.
- **VSCodium** (the newest release) **with `muhammad-sammy.csharp`**: one check (`check-vscodium.mjs`), on Linux and Windows. It installs both from the `.vsix` as a user does, then: the warning when the C# extension is missing or turned off, the Solution Explorer, the NuGet manager, F5 stopping at a breakpoint, the live Error List.
- **Positron**: the same check, on Linux, on our machines only (not on CI).

Not tested: other editors that install from Open VSX.

Microsoft's C# extension is not tested outside Microsoft's VS Code: its license allows it only there.

On **macOS** (Apple silicon): Tested too, but not on every release. Last full run: none yet.

The unit tests run there too, and a set of those checks for what macOS does differently:

- **the keys:** Cmd where VS Code has it, Cmd+Backspace for Delete in the Solution Explorer
- **paths:** the temp folder is a link there
- **the keychain:** the HTTPS development certificate
- **the debugger, terminals and processes**
- **plus a smoke set**

The other checks are not run on macOS (GitHub has too few macOS runners for all of them); the features they cover are the same code on every system.

The set (`src/test/e2e/macos-checks.txt`): activation, attach, dev-cert, dotnet-watch.

The other checks moved into the chain (`src/test/e2e/chain`), the checks of the Solution Explorer's tree and of the solution's watchers among them (its side tours S-tree-*, S-fsharp-order and S-odd-paths).

Known on macOS, from those runs (both need a try on a real Mac):

- **Breakpoints after Attach to Process and in Debug Test:** with Microsoft's C# extension, F5 stops at breakpoints, but after **Attach to Process** and in **Debug Test** the breakpoint was not hit ([#196](https://github.com/hempe/vscode-dot-studio/issues/196)).
- **netcoredbg without the execute permission:** the Open VSX C# extension installs its debugger (netcoredbg) without the execute permission on Apple silicon. The extension says so and offers Fix It, but F5 still started nothing on the runner after that ([#192](https://github.com/hempe/vscode-dot-studio/issues/192)).

### Open a solution

Open the folder of your repository. The extension opens a `.sln` or `.slnx` directly in it.

- **Solutions only in subfolders** (`src/App.sln`): the Solution Explorer offers **Open Solution...** instead of choosing one for you ([Opening solutions](solution-explorer.md#opening-solutions)).
- **Several solutions:** you pick one, once; the choice is remembered. **.NET: Open Solution...** (also in the Solution Explorer's `...` menu) switches to another.

The **Solution Explorer** appears in the activity bar. Move it to the secondary side bar or into VS Code's Explorer with the `shinobi.solutionExplorer.location` setting.

No solution yet? **.NET: Create New Project...** creates one with its first project, like Visual Studio's "Create a new project". See [Templates](templates.md#create-a-new-project-a-new-solution).

### Build, run, test

The daily loop, each step with its page:

1. **Build:** Ctrl+Shift+B builds the solution; right-click a project for Build, Rebuild and Clean. Errors show in the [Error List](error-list.md) and as red and yellow markers in the tree.
2. **Run:** right-click a web or console project > **Set as Startup Project**, then F5 to debug or Ctrl+F5 to run without the debugger. See [Run & Debug](run-and-debug.md).
3. **Test:** test projects appear in VS Code's Testing view after a build; right-click a test project, folder or file > **Run Tests**. See [Tests](tests.md).
4. **Packages:** right-click a project > **Manage NuGet Packages...**. See [NuGet](nuget.md).

### Trying it out

The repository's sample solution, Contoso (`scripts/screenshots/sample`), has a project for each feature; [its tour](../scripts/screenshots/sample/TOUR.md) says where to click and what should happen, feature by feature.

## Project

How the project is planned, credited and built.

- [Roadmap](roadmap.md): what's next, known bugs and limitations
- [History](history.md): what's done, by topic in the order it was built
- [Credits](credits.md): features from other Solution Explorers (C# Solution Explorer, vscode-solution-explorer) and their state
- [Privacy and licences](privacy.md): what the extension sends where (no telemetry), what the tools it runs may send, and the licences of the third-party code it ships
- [Developer guide](../DEVELOPER.md): build, run and test the extension; [Manual testing](manual-testing.md) lists what still needs a check in VS Code itself
