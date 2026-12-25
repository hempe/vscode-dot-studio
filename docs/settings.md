# Settings

This extension's own settings, and the C# extension settings it changes or that are worth knowing.

## This extension

Settings > Extensions > Shinobi .NET Studio, grouped as below, or the **Options** tab described next.

### The Options tab

**.NET: Options...** (or **Options...** in the Solution Explorer toolbar's `...` menu) opens this extension's settings in a tab, on the pages of Visual Studio's Tools > Options.

- **Left:** a tree of pages: Projects and Solutions > General and Build and Run, Debugging > General, Error List, NuGet Package Manager > General and Package Sources, Test > General, Text Editor > Code Cleanup and C# > Refactorings.
- **Right:** the page's options. Each option shows its title, its key, its description and a control by its kind: a checkbox, a dropdown (with the description of the value picked), a number or a text box.
- **Lists** (`shinobi.refactorings.disabled`) have **Edit in settings.json**.

![The Options tab on Projects and Solutions > General: Preview Selected Items unchecked in the user settings (the User badge), the other options at their defaults](images/options.png)

The tab is a view on VS Code's settings, not a second store. A change is written to `settings.json` at once. A change made in VS Code's Settings editor or in `settings.json` (or with a toolbar button such as Preview Selected Items) shows in the tab right away.

- **Settings to change: User / Workspace** at the top picks where a change is written: your user settings (the default) or the workspace's `.vscode/settings.json` (only with a folder open). A setting that VS Code keeps only in the user settings says so in Workspace and cannot be changed there.
- **A badge** next to each title says where the value comes from: **Default**, **User** or **Workspace**. In User, a value the workspace overrides says "The workspace settings override this value."
- **Reset** removes the value of the scope you are changing (it then inherits again); picking the value the scope would inherit anyway removes the entry too, instead of writing the default into `settings.json`.
- **Open in VS Code Settings** opens VS Code's Settings editor at that setting.

A new setting of the extension shows in the tab without further work: the page comes from its key (`shinobi.build.*` is Build and Run, `shinobi.nuget.*` NuGet Package Manager, ...).

### Solution Explorer

Where the Solution Explorer sits, how it nests and follows files, and what it offers when a solution opens.

| Setting | Default | |
|---|---|---|
| `shinobi.solutionExplorer.location` | `sidebar` | The Solution Explorer in its own container in the primary side bar (`sidebar`), in the secondary side bar (`secondary-sidebar`), in VS Code's Explorer as a section under the files (`explorer`), or `manual`: the extension never moves it, it stays where you drag it. The others move it when the value changes, not at every start. Endpoints Explorer, below it, moves with it |
| `shinobi.solutionExplorer.fileNesting` | `default` | Visual Studio's File Nesting: `off` (every file in its folder), `default` (code-behind, designer files, `appsettings.*.json`, resources, parts of a partial class: `Order.Lines.cs` under `Order.cs`) or `web` (also `site.ts` > `site.js` > `site.min.js`, `.map` files, `.scss` > `.css`) |
| `shinobi.solutionExplorer.trackActiveItem` | `false` | Select the active editor's file in the tree whenever you switch files, like Visual Studio's "Track Active Item in Solution Explorer". It doesn't move the keyboard focus. Without it, use Sync with Active Document (Ctrl+[, S) |
| `shinobi.solutionExplorer.previewSelectedItems` | `true` | Show the file the Solution Explorer's focus is on (a click, the arrow keys) in the preview tab while the focus stays in the tree, like Visual Studio's "Preview Selected Items"; the toolbar button turns it on and off |
| `shinobi.solution.openFolderOfFile` | `true` | A solution file (`.sln`, `.slnx`, `.slnf`) or project file opened in VS Code (a double-click in the file manager, `code App.sln`, File > Open File...) opens that solution in the Solution Explorer on the file's folder, also when the folder has several: a window without a folder reopens on it (with unsaved files it asks first); a window with another folder or solution stays as it is and a new window opens, as Visual Studio opens a new instance. Off: the file opens as text, and without a folder the Error List and Solution Explorer say they need one |
| `shinobi.solution.recentCount` | `10` | How many solutions, solution filters and projects [Recent Projects and Solutions...](solution-explorer.md#recent-projects-and-solutions) lists, newest first, like Visual Studio's "Items shown in recently used lists". Pinned entries come first and are not counted. `0` keeps no list |
| `shinobi.solution.offerSlnxConversion` | `true` | Offer to convert a `.sln` to `.slnx` when it opens ("Don't Ask Again" turns it off for one solution) |
| `shinobi.solution.offerNugetConfigMove` | `true` | When a solution has a Visual Studio-era `.nuget/NuGet.Config` and no `nuget.config` next to it, offer to move it there (`dotnet restore` does not read the `.nuget` folder; "Don't Ask Again" turns it off for one solution) |

### Refactorings

Which of this extension's refactorings the Ctrl+. menu offers.

| Setting | Default | |
|---|---|---|
| `shinobi.refactorings.disabled` | `[]` | Refactorings of this extension that are not offered in the lightbulb and the Refactor menu (Ctrl+.), picked from a list: `extractInterface`, `extractPartial`, `extractSuperclass`, `extractClass`, `extractMethodChecked`, `extractLocalFunctionChecked`, `pullUp`, `pushDown`, `useBaseType`, `convertType`, `moveTypeNamespace`, `changeSignature`. The commands stay registered, so a key binding to one still works; the change applies at once |

### Error List

Which diagnostics the Error List and the Solution Explorer show.

| Setting | Default | |
|---|---|---|
| `shinobi.diagnostics.showErrors` | `true` | Errors in the Error List and the Solution Explorer (the Error List's Errors toggle) |
| `shinobi.diagnostics.showWarnings` | `true` | Warnings, likewise (Warnings toggle) |
| `shinobi.diagnostics.showInfos` | `false` | Infos and suggestions, Visual Studio's "Messages" (Messages toggle); replaces `shinobi.solutionExplorer.diagnostics.showInfos` |
| `shinobi.errorList.statusBar` | `true` | The Error List's error and warning counts in the status bar; a click shows the Error List |

### Run & Debug

How F5 and Ctrl+F5 start a program and what shows while debugging.

| Setting | Default | |
|---|---|---|
| `shinobi.debug.console` | `integratedTerminal` | Where the program started by F5, Ctrl+F5, Start New Instance and startup profiles reads and writes the console: `integratedTerminal` (a VS Code terminal), `externalTerminal` (a console window of its own, like Visual Studio's console applications) or `internalConsole` (the Debug Console, which has no input). Applies to the next start. The Open VSX C# extension's debugger ignores it (always the Debug Console) |
| `shinobi.debug.inlineValues` | `true` | While debugging C#, show the values of the stopped method's local variables and parameters at the end of the lines up to the stopped line (`count = 42`), with both C# extensions ([Variable values in the editor](run-and-debug.md#variable-values-in-the-editor)). VS Code's `debug.inlineValues` set to `off` turns them off for every language. Off: only what the C# extension shows |
| `shinobi.debug.hotReloadOnStartWithoutDebugging` | `false` | Start Without Debugging (Ctrl+F5, the toolbar, a project's **Debug** menu) runs the project under `dotnet watch`, as Visual Studio applies Hot Reload to runs without the debugger ([Hot Reload on Ctrl+F5](run-and-debug.md#hot-reload-on-ctrlf5)). A startup profile with several projects and .NET Framework projects start as usual. Off: Ctrl+F5 runs `dotnet run` |
| `shinobi.debug.checkDevCertificate` | `true` | When a project with an `https://` launch profile starts, check once per session whether the HTTPS development certificate is trusted and offer to trust it. Off: nothing is checked (the *Trust HTTPS Development Certificate* command still works) |

### Build

How the builds the extension starts run MSBuild.

| Setting | Default | |
|---|---|---|
| `shinobi.build.emitGeneratedFiles` | `true` | Builds started by this extension write what source generators produce, so Dependencies > Analyzers can show it. Off: builds write nothing extra, and generators show no files |
| `shinobi.build.fastUpToDateCheck` | `true` | Visual Studio's fast up-to-date check: F5, Ctrl+F5, Build and Start New Instance skip `dotnet build` while nothing the build reads changed since it last succeeded; off: every start and Build runs `dotnet build`. See [Run & Debug](run-and-debug.md#fast-up-to-date-check) |
| `shinobi.build.maxCpuCount` | (empty: MSBuild's default, one per core) | How many projects build at the same time (`-maxCpuCount`), like Visual Studio's "Maximum number of parallel project builds"; for every build the extension starts (Build, Rebuild, Clean, Pack, Publish, before F5 and before tests) |
| `shinobi.build.reuseNodes` | `true` | Keep MSBuild's worker processes for the next build (`-nodeReuse`), as Visual Studio does; off: they end with each build. The MSBuild queries the extension runs by itself (what a project contains, its analyzers, test projects) never keep them, nor does the build before a test run (so **Cancel** in the Testing view reaches every process of the build) |

### Code Cleanup

Which `.editorconfig` rules Code Cleanup fixes.

| Setting | Default | |
|---|---|---|
| `shinobi.codeCleanup.severity` | `warn` | Which code style rules of the `.editorconfig` Code Cleanup fixes, by the severity the rule has there: `info` (suggestions, warnings and errors), `warn` (warnings and errors) or `error` (errors only) |
| `shinobi.editorConfig.openInDesigner` | `true` | Open an `.editorconfig` of a .NET workspace in the [EditorConfig designer](editorconfig-designer.md), as Visual Studio does. Off: it opens as text; the designer stays in Reopen Editor With... |

### Tests

When tests are discovered, where coverage comes from and how much a run writes.

| Setting | Default | |
|---|---|---|
| `shinobi.tests.discoverAfterBuild` | `true` | Discover tests again after every build. Turn it off for very large solutions and use the Test Explorer's refresh button |
| `shinobi.tests.coverageReports` | `**/TestResults/**/coverage.cobertura.xml` | Cobertura files written by a coverage script run by hand (a glob in the workspace): when they appear or change, VS Code's Test Coverage view and the editors show them, merged. Empty: not watched. See [Code coverage](tests.md#code-coverage) |
| `shinobi.tests.verbosity` | `minimal` | How much a test run writes to the Test Results output, like `dotnet test --verbosity`: `quiet`, `minimal`, `normal`, `detailed` or `diagnostic`. It sets the MSBuild verbosity of the build before the run (`minimal` is the build's default) and which log messages of Microsoft.Testing.Platform test apps show (`quiet` hides information, `detailed` adds debug, `diagnostic` adds trace). Build errors and failed tests always show |

### NuGet

What the NuGet Package Manager shows and offers.

| Setting | Default | |
|---|---|---|
| `shinobi.nuget.includePrerelease` | `false` | Open the NuGet Package Manager with "Include prerelease" checked; completion of versions in project files lists prerelease versions too |
| `shinobi.nuget.checkForUpdates` | `true` | Dependencies > Packages notes when a package has a newer stable version ("4.3.0 available"), as the NuGet manager's Updates tab finds it; the package sources are asked when Packages opens. In project files and `Directory.*.props` an outdated version is underlined and its hover names the newer one ([NuGet](nuget.md#in-project-files)). Off: nothing is asked |
| `shinobi.nuget.offerV3Migration` | `true` | When a solution's `NuGet.Config` lists nuget.org by its old address (`https://www.nuget.org/api/v2/`, or `.../api/v3/` without `index.json`), offer to change it to `https://api.nuget.org/v3/index.json`; the V2 feed has no vulnerability data ("Don't Ask Again" turns it off for one solution), see [NuGet](nuget.md#vulnerable-and-deprecated-packages) |
| `shinobi.nuget.packageSources` | `false` | Manage package sources in the NuGet manager like Visual Studio: a Sources tab to add, remove, enable and disable feeds, and Package Source Mapping in Browse (the package details show and follow the mapping either way), see [NuGet](nuget.md#package-sources-and-package-source-mapping) |

## C# extension defaults this extension changes

These belong to the C# extension. This extension only changes their **default**; a value you set yourself (user or workspace settings) wins.

| Setting | New default | Why |
|---|---|---|
| `dotnet.server.useOmnisharp` | `false` | `muhammad-sammy.csharp` starts OmniSharp by default, which is in maintenance mode and can't load .slnx solutions. `false` makes it start the Roslyn language server it ships with, the one Visual Studio uses. Microsoft's C# extension already defaults to it. Set `true` to keep OmniSharp; for .slnx solutions you are then offered to switch back |
| `dotnet.codeLens.enableTestsCodeLens` | `false` | The "Run Test \| Debug Test" code lenses run tests through VSTest, which fails for Microsoft.Testing.Platform projects without `Microsoft.NET.Test.Sdk`. The Test Explorer's gutter icons cover them. Set `true` to get the lenses back |

## Useful C# extension settings

Not changed by this extension, but often wanted:

- `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"`: live errors for all files, not only open ones (slower on big solutions).
- `"dotnet.codeActions.exclude"` (`muhammad-sammy.csharp` 11.10.3 and later; Microsoft's C# extension does not have it): hides code actions by title, for example the server's own *Extract interface...*, *Extract base class...*, *Extract method* and *Extract local function* next to ours. The exact value is in [Refactorings](enhanced-refactorings.md#hiding-the-c-servers-own-duplicates).
