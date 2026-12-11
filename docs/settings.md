# Settings

## This extension

Settings > Extensions > Shinobi .NET Studio, grouped as below.

### Solution Explorer

| Setting | Default | |
|---|---|---|
| `shinobi.solutionExplorer.location` | `sidebar` | The Solution Explorer in its own container in the primary side bar (`sidebar`), in the secondary side bar (`secondary-sidebar`), in VS Code's Explorer as a section under the files (`explorer`), or `manual`: it is not moved on activation, it stays where you drag it |
| `shinobi.solutionExplorer.fileNesting` | `default` | Visual Studio's File Nesting: `off` (every file in its folder), `default` (code-behind, designer files, `appsettings.*.json`, resources, parts of a partial class: `Order.Lines.cs` under `Order.cs`) or `web` (also `site.ts` > `site.js` > `site.min.js`, `.map` files, `.scss` > `.css`) |
| `shinobi.solutionExplorer.trackActiveItem` | `false` | Select the active editor's file in the tree whenever you switch files, like Visual Studio's "Track Active Item in Solution Explorer". It doesn't move the keyboard focus. Without it, use Sync with Active Document (Ctrl+[, S) |
| `shinobi.solutionExplorer.previewSelectedItems` | `true` | Show the file the Solution Explorer's focus is on (a click, the arrow keys) in the preview tab while the focus stays in the tree, like Visual Studio's "Preview Selected Items"; the toolbar button turns it on and off |
| `shinobi.solution.offerSlnxConversion` | `true` | Offer to convert a `.sln` to `.slnx` when it opens ("Don't Ask Again" turns it off for one solution) |
| `shinobi.solution.offerNugetConfigMove` | `true` | When a solution has a Visual Studio-era `.nuget/NuGet.Config` and no `nuget.config` next to it, offer to move it there (`dotnet restore` does not read the `.nuget` folder; "Don't Ask Again" turns it off for one solution) |

### Refactorings

| Setting | Default | |
|---|---|---|
| `shinobi.refactorings.disabled` | `[]` | Refactorings of this extension that are not offered in the lightbulb and the Refactor menu (Ctrl+.), picked from a list: `extractInterface`, `extractPartial`, `extractSuperclass`, `extractClass`, `extractMethodChecked`, `extractLocalFunctionChecked`, `pullUp`, `pushDown`, `useBaseType`, `convertType`, `moveTypeNamespace`, `changeSignature`. The commands stay registered, so a key binding to one still works; the change applies at once |

### Error List

| Setting | Default | |
|---|---|---|
| `shinobi.diagnostics.showErrors` | `true` | Errors in the Error List and the Solution Explorer (the Error List's Errors toggle) |
| `shinobi.diagnostics.showWarnings` | `true` | Warnings, likewise (Warnings toggle) |
| `shinobi.diagnostics.showInfos` | `false` | Infos and suggestions, Visual Studio's "Messages" (Messages toggle); replaces `shinobi.solutionExplorer.diagnostics.showInfos` |

### Run & Debug

| Setting | Default | |
|---|---|---|
| `shinobi.debug.console` | `integratedTerminal` | Where the program started by F5, Ctrl+F5, Start New Instance and startup profiles reads and writes the console: `integratedTerminal` (a VS Code terminal), `externalTerminal` (a console window of its own, like Visual Studio's console applications) or `internalConsole` (the Debug Console, which has no input). Applies to the next start |
| `shinobi.debug.checkDevCertificate` | `true` | When a project with an `https://` launch profile starts, check once per session whether the HTTPS development certificate is trusted and offer to trust it. Off: nothing is checked (the *Trust HTTPS Development Certificate* command still works) |

### Build

| Setting | Default | |
|---|---|---|
| `shinobi.build.emitGeneratedFiles` | `true` | Builds started by this extension write what source generators produce, so Dependencies > Analyzers can show it. Off: builds write nothing extra, and generators show no files |
| `shinobi.build.maxCpuCount` | (empty: MSBuild's default, one per core) | How many projects build at the same time (`-maxCpuCount`), like Visual Studio's "Maximum number of parallel project builds"; for every build the extension starts (Build, Rebuild, Clean, Pack, Publish, before F5 and before tests) |
| `shinobi.build.reuseNodes` | `true` | Keep MSBuild's worker processes for the next build (`-nodeReuse`), as Visual Studio does; off: they end with each build. The MSBuild queries the extension runs by itself (what a project contains, its analyzers, test projects) never keep them |

### Code Cleanup

| Setting | Default | |
|---|---|---|
| `shinobi.codeCleanup.severity` | `warn` | Which code style rules of the `.editorconfig` Code Cleanup fixes, by the severity the rule has there: `info` (suggestions, warnings and errors), `warn` (warnings and errors) or `error` (errors only) |

### Tests

| Setting | Default | |
|---|---|---|
| `shinobi.tests.discoverAfterBuild` | `true` | Discover tests again after every build. Turn it off for very large solutions and use the Test Explorer's refresh button |
| `shinobi.tests.verbosity` | `minimal` | How much a test run writes to the Test Results output, like `dotnet test --verbosity`: `quiet`, `minimal`, `normal`, `detailed` or `diagnostic`. It sets the MSBuild verbosity of the build before the run (`minimal` is the build's default) and which log messages of Microsoft.Testing.Platform test apps show (`quiet` hides information, `detailed` adds debug, `diagnostic` adds trace). Build errors and failed tests always show |

### NuGet

| Setting | Default | |
|---|---|---|
| `shinobi.nuget.includePrerelease` | `false` | Open the NuGet Package Manager with "Include prerelease" checked |
| `shinobi.nuget.checkForUpdates` | `true` | Dependencies > Packages notes when a package has a newer stable version ("4.3.0 available"), as the NuGet manager's Updates tab finds it; the package sources are asked when Packages opens. Off: nothing is asked |
| `shinobi.nuget.offerV3Migration` | `true` | When a solution's `NuGet.Config` lists nuget.org by its old address (`https://www.nuget.org/api/v2/`, or `.../api/v3/` without `index.json`), offer to change it to `https://api.nuget.org/v3/index.json`; the V2 feed has no vulnerability data ("Don't Ask Again" turns it off for one solution), see [NuGet](nuget.md#vulnerable-and-deprecated-packages) |
| `shinobi.nuget.packageSources` | `false` | Manage package sources in the NuGet manager like Visual Studio: a Sources tab to add, remove, enable and disable feeds, and Package Source Mapping in the package details and Browse, see [NuGet](nuget.md#package-sources-and-package-source-mapping) |

## C# extension defaults this extension changes

These belong to the C# extension. This extension only changes their **default**; a value you set yourself (user or workspace settings) wins.

| Setting | New default | Why |
|---|---|---|
| `dotnet.server.useOmnisharp` | `false` | `muhammad-sammy.csharp` starts OmniSharp by default, which is in maintenance mode and can't load .slnx solutions. `false` makes it start the Roslyn language server it ships with, the one Visual Studio uses. Microsoft's C# extension already defaults to it. Set `true` to keep OmniSharp; for .slnx solutions you are then offered to switch back |
| `dotnet.codeLens.enableTestsCodeLens` | `false` | The "Run Test \| Debug Test" code lenses run tests through VSTest, which fails for Microsoft.Testing.Platform projects without `Microsoft.NET.Test.Sdk`. The Test Explorer's gutter icons cover them. Set `true` to get the lenses back |

## Useful C# extension settings

- `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"`: live errors for all files, not only open ones (slower on big solutions).
