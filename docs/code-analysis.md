# Code analysis

For teams that come from ReSharper or Rider. JetBrains lists over 2,500 code inspections across the languages ReSharper covers; for C#, ReSharper 2026.3 has 1,075 inspections of its own plus 1,287 that report errors (syntax, unresolved symbols, compiler errors).

The C# language server (Roslyn, in either C# extension) reports, only part of them on by default:

- **CS:** the compiler's diagnostics
- **CA:** the .NET SDK's code-quality rules (a few hundred)
- **IDE:** the SDK's code-style rules

More analysis comes from analyzer packages. They work the same in Visual Studio, VS Code and `dotnet build`, so everyone on the team and the CI see the same warnings.

This page covers turning more rules on, choosing their severities, and where the results show here. It does not add rules of its own.

## Where the results show

Open files show results live; the rest of the solution shows them after a build.

- **Open files, live:** the C# language server runs the analyzers of the project (the SDK's and those of its packages) on the files open in the editor: squiggles, the Problems panel, the [Error List](error-list.md) and the markers in the [Solution Explorer](solution-explorer.md#errors-in-the-tree). Infos and suggestions (the `···` under a name) show in the Error List under **Messages**.
- **All files, at a build:** a build (Ctrl+Shift+B, Build on a project) runs the analyzers of every project; rules at `warning` or `error` show in the Error List, also for files that are not open. Rules at `suggestion` or `silent` do not come from a build.
- **Code-style (IDE) rules are not part of the build** unless `EnforceCodeStyleInBuild` is on (see below); without it they show only for open files.
- **Background analysis:** the C# extension analyzes only open files by default (`dotnet.backgroundAnalysis.analyzerDiagnosticsScope`: `openFiles`). `fullSolution` analyzes every file of every project in the background, which is heavy on big solutions; a build gives the same list for the whole solution.
- **Analyzer packages** show under the project's Dependencies > **Analyzers** in the Solution Explorer once restored.

## Analyzer packages

Add them like any package: the [NuGet manager](nuget.md), or `dotnet add package`.

Analyzer packages are development dependencies: NuGet writes `PrivateAssets="all"`, so they do not flow to projects or packages that reference yours.

For all projects at once, put them in `Directory.Build.props` (example below) or, under Central Package Management, as a `GlobalPackageReference` in `Directory.Packages.props`.

| Package | Rules | |
|---|---|---|
| [Roslynator.Analyzers](https://www.nuget.org/packages/Roslynator.Analyzers) | RCS1xxx: simplifications, redundant code, naming, async, LINQ, many with a code fix (Ctrl+.) | 5.1.0 |
| [Roslynator.Formatting.Analyzers](https://www.nuget.org/packages/Roslynator.Formatting.Analyzers) | RCS0xxx: blank lines, line breaks, wrapping | 5.1.0 |
| [Meziantou.Analyzer](https://www.nuget.org/packages/Meziantou.Analyzer) | About 240 rules (MA0001 onward): `StringComparison` and culture, forwarding `CancellationToken`, async misuse, performance, regex timeouts, logging parameters | 3.0.357 |
| [xunit.analyzers](https://www.nuget.org/packages/xunit.analyzers) | xUnit1xxx–xUnit3xxx: misused `[Fact]`/`[Theory]`, assertions written the wrong way round | comes with `xunit` and `xunit.v3` |
| [MSTest.Analyzers](https://www.nuget.org/packages/MSTest.Analyzers) | MSTESTxxxx: test class and method layout, assertions | comes with `MSTest` (and `MSTest.Sdk`) |
| [NUnit.Analyzers](https://www.nuget.org/packages/NUnit.Analyzers) | NUnit1xxx–NUnit4xxx: test case arguments, classic to constraint asserts | added by `dotnet new nunit`; add it to NUnit projects created otherwise |

Versions as of December 2026. The test-framework analyzers are usually there already: check Dependencies > Analyzers of a test project.

The Roslynator extension for VS Code (refactorings and fixes without the package) needs the legacy OmniSharp server; with the Roslyn server of either C# extension use the packages.

## Turning on more of the SDK's rules

MSBuild properties, in the project file or in `Directory.Build.props` next to the solution (all projects below it):

| Property | What it does |
|---|---|
| `AnalysisLevel` | Which release's rule set: `latest`, `10`, `preview`, ... Default: the project's target framework. With a mode: `latest-recommended` |
| `AnalysisMode` | How many CA rules are on: `None`, `Default`, `Minimum`, `Recommended`, `All`. Per category: `AnalysisModeSecurity`, `AnalysisModePerformance`, `AnalysisModeStyle`, ... |
| `EnforceCodeStyleInBuild` | `true`: IDE rules set to `warning` or `error` in `.editorconfig` also run in the build (a handful stay editor only) |
| `TreatWarningsAsErrors` | `true`: every warning fails the build. `WarningsAsErrors` takes a list of IDs instead (`CS8602;CA2016`); `CodeAnalysisTreatWarningsAsErrors` `false` exempts the CA rules |

See [Code analysis properties](https://learn.microsoft.com/dotnet/core/project-sdk/msbuild-props#code-analysis-properties) and [Predefined configurations](https://learn.microsoft.com/dotnet/fundamentals/code-analysis/predefined-configurations).

When the squiggles of open files do not follow a change of these properties, run **.NET: Restart Language Server**; a build always uses the current ones.

### Example

`Directory.Build.props` next to the solution:

```xml
<Project>
  <PropertyGroup>
    <!-- The SDK's CA rules: the recommended set of the SDK's newest rule set -->
    <AnalysisLevel>latest-recommended</AnalysisLevel>
    <!-- IDE (code-style) rules at warning or error in .editorconfig also run in the build -->
    <EnforceCodeStyleInBuild>true</EnforceCodeStyleInBuild>
    <!-- Warnings fail the build in CI only (Azure Pipelines sets TF_BUILD, GitHub Actions sets CI) -->
    <TreatWarningsAsErrors Condition="'$(TF_BUILD)' == 'true' or '$(CI)' == 'true'">true</TreatWarningsAsErrors>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Roslynator.Analyzers" Version="5.1.0" PrivateAssets="all" />
    <PackageReference Include="Meziantou.Analyzer" Version="3.0.357" PrivateAssets="all" />
  </ItemGroup>
</Project>
```

Under Central Package Management the two packages go into `Directory.Packages.props` instead, without the `PackageReference` lines:

```xml
<ItemGroup>
  <GlobalPackageReference Include="Roslynator.Analyzers" Version="5.1.0" />
  <GlobalPackageReference Include="Meziantou.Analyzer" Version="3.0.357" />
</ItemGroup>
```

## Severities in .editorconfig

Each rule's severity is set in `.editorconfig` (the file next to the solution applies to everything below it):

```ini
[*.cs]
# one rule
dotnet_diagnostic.CA2016.severity = warning
dotnet_diagnostic.RCS1090.severity = none
# a whole category
dotnet_analyzer_diagnostic.category-Performance.severity = warning
```

Severities:

- **`error`**
- **`warning`**
- **`suggestion`:** Messages in the Error List, `···` in the editor
- **`silent`:** only the Ctrl+. fix
- **`none`:** off

With an `AnalysisMode` property set, bulk settings in `.editorconfig` (a category, all rules) are ignored; lines for single rules still apply. See [Configuration options](https://learn.microsoft.com/dotnet/fundamentals/code-analysis/configuration-options).

### From Ctrl+. ("Configure severity")

As in Visual Studio, Ctrl+. on a diagnostic has **Suppress or configure issues**. It opens a list:

- **Configure CS0219 severity -> None / Silent / Suggestion / Warning / Error**
- for analyzer and code-style rules also the rule's category (**Configure severity for all 'Style' analyzers -> ...**) and all analyzers
- the suppressions (**Suppress CS0219 -> in Source**, in a suppression file, as an attribute)

Picking a severity writes the rule into the `.editorconfig` in the solution's folder, creating the file when there is none, and opens it:

```ini
[*.cs]

# CS0219: Variable is assigned but its value is never used
dotnet_diagnostic.CS0219.severity = error
```

The squiggles and the Error List follow. The list is a flat quick pick where Visual Studio has nested menus.

Checked in December 2026 with both C# extensions, Microsoft's (`ms-dotnettools.csharp` 11.10.7, in VS Code) and the Open VSX one (`muhammad-sammy.csharp` 11.10.5, in Code - OSS and in VS Code), on a compiler warning (CS0219) and a code-style diagnostic (IDE0005).

**Known issue (in the C# extensions, both):** Configure severity fails (nothing is written) while the `.editorconfig` it writes to is newer than the language server's load of the solution. That happens:

- **after the action created the file itself:** the first Configure works, the next ones fail;
- **after any `.editorconfig` was added** while the solution was open.

The C# log (Output > C#) then says `[roslyn.client.nestedCodeAction] Failed to make an edit for completion`. **.NET: Restart Language Server** fixes it: after the restart every Configure severity is added to the file. An `.editorconfig` that was there when the solution opened never has the problem.

So when an `.editorconfig` appears in the solution's folder or below it while the solution is open (written by Configure severity, Add New Item, a pull or by hand), the extension says once per window: "Configure severity in Ctrl+. works again after the C# language server restarts."

Its **Restart Language Server** button runs .NET: Restart Language Server (the C# extension's `dotnet.restartServer`), after which the server loads the solution again. The message does not come without a C# extension that has it.

To hide a refactoring you never use from Ctrl+. (not a diagnostic), see [Hiding refactorings you never use](enhanced-refactorings.md#hiding-refactorings-you-never-use).
