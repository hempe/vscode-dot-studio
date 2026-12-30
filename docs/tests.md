# Tests

Test projects of the solution show in VS Code's **Testing** view (the flask icon), grouped like Visual Studio's Test Explorer: project > namespace > class > test > parameterized cases. Tests in the editor get ▷ icons in the gutter.

## Supported test projects

Two kinds of test projects are supported:

| Kind | Frameworks | How it runs |
|---|---|---|
| **Microsoft.Testing.Platform** | xUnit v3, MSTest runner, TUnit, NUnit runner | The test app is started in server mode and reports its tests and results |
| **VSTest** (classic) | xUnit v2, NUnit and MSTest with their VSTest adapters (`Microsoft.NET.Test.Sdk`) | Through the SDK's `vstest.console`, like Visual Studio |

Which kind a project is, MSBuild decides (`IsTestingPlatformApplication`).

### Multi-targeted test projects

A multi-targeted test project (`<TargetFrameworks>`) is tested for every target framework, as in Visual Studio. The Testing view shows one item per framework (`MyTests (net8.0)`, `MyTests (net10.0)`), each with its own discovery, run and results.

- **Running:** Run Tests on the project runs all of them. Their builds run one after the other.
- **Select Framework** (which framework F5 starts) doesn't matter for tests.
- **A missing runtime:** a framework whose runtime isn't installed says which runtime is missing on its item (see [A missing .NET runtime](#a-missing-net-runtime)).
- **The log:** the **Shinobi .NET Studio** output lists the framework each item tests.

## .NET Framework test projects (net472, net48, ...)

.NET Framework test projects run on Windows directly and on Linux and macOS under Mono.

### On Windows

On Windows they run like any other test project; Microsoft.Testing.Platform apps (xUnit v3 `net472`) are started as their own `.exe`.

Debugging these tests (**Debug Tests** in the Solution Explorer, VS Code's **Debug Test** in the Testing view and the gutter) uses the `clr` debugger of Microsoft's C# extension (`ms-dotnettools.csharp`), Visual Studio's debugger for .NET Framework: `coreclr` cannot debug a .NET Framework process. The Open VSX C# extension (`muhammad-sammy.csharp`) has no `clr` debugger; with it, debugging says so and does not start.

### On Linux and macOS

On Linux and macOS they run under [Mono](https://www.mono-project.com/) (the `mono` command must work):

- **VSTest projects:** the .NET SDK for Linux and macOS has no .NET Framework test host, so `dotnet test` fails there (`Cannot open assembly '.../TestHostNetFramework/testhost.net472.exe'`). The Test Explorer instead runs the tests through the .NET Framework `vstest.console.exe` of the `Microsoft.TestPlatform.Portable` package under Mono. The first run downloads that package (about 13 MB) into the NuGet packages folder and copies its runner to the temp folder.
- **Microsoft.Testing.Platform apps** that target .NET Framework (xUnit v3 `net472`) are started as their own `.exe`: on Windows directly, elsewhere with `mono`; no download is needed.
- **Without Mono** the project shows why in the Testing view and in the run output (`.NET Framework test projects need Mono outside Windows ...`); install Mono. The other frameworks of the project are tested without it.
- **Debugging** .NET Framework tests is not supported outside Windows: the C# debugger (`coreclr`) cannot attach to Mono processes. **Debug Tests** (and **Debug Test** in the Testing view) says so; run them instead, or debug them on a modern framework.
- **Building** needs no Developer Pack: the SDK references `Microsoft.NETFramework.ReferenceAssemblies` by itself.

## Running and debugging

Tests run and debug from three places:

- In the **Testing view**: ▷ runs, the bug icon debugs a test, class, namespace or project; the refresh button builds and discovers again.
- In the **editor gutter**: the ▷ on a test's line runs that test and shows its result; the one on the class declaration's line runs the whole class and shows its overall state. A class whose declaration can't be found in its tests' file has no gutter icon (run it from the Testing view). VS Code's **Test: Run Test at Cursor** (Ctrl+; C) and **Debug Test at Cursor** (Ctrl+; Ctrl+C) work too.
- In the **Solution Explorer**: right-click the solution, a test project, or a folder or file in it > **Run Tests** / **Debug Tests**. The Testing view opens with the results.

### Building before a run

Each run saves your open edits and builds the project first, as in Visual Studio. It builds in the configuration and platform the active solution configuration builds it in ([Configuration Manager](configuration-manager.md): a test project set to Release under Debug is built and tested in Release, one set to x64 as x64).

A project that does not build marks its tests errored with the build's first error lines (`Foo.cs(3,31): error CS1026: ) expected`).

### Cancelling a run

**Cancel** (the Testing view's stop button, also for a run started from the Solution Explorer) ends the build with everything it started (tools of `Exec` tasks, MSBuild's worker processes), as Ctrl+C in a terminal does. The tests the run had not reached show as skipped.

That build keeps no MSBuild worker processes for the next one, whatever `shinobi.build.reuseNodes` says: a tool that ran in a worker process of an earlier build would outlive Cancel.

### Test results

Results show the failure message, the stack trace and, where the framework reports them, expected and actual values; the message links to the failing line.

**Theories and parameterized tests**: every row the framework lists before the run (`[InlineData]`, serializable `[MemberData]`, NUnit `[TestCase]`, MSTest `[DataRow]`) is its own entry below its test, with its own result and message. The test shows failed when one of its rows failed.

Rows xUnit finds only while running (a `[MemberData]` whose data is not serializable) are one entry, as in Visual Studio. It fails when one of them fails, and each failing row's message starts with the row's name: `HasArea(shape: Shape -1): Assert.True() Failure`.

### Debugging tests

**Debugging** stops at breakpoints in tests and in the code they test. For VSTest projects, VSTest starts the test host paused and the debugger attaches to it; the tests run once the debugger has its breakpoints.

### Time left

While tests run, the status bar shows how far the run is and about how long it still takes: `Tests: 48/120 · about 1 min left` (`less than a minute left`, `about 1 h 5 min left`). The item goes when the run ends or is cancelled.

How the estimate is made:

- **From earlier runs:** the estimate adds up how long each test still to run took last time. The durations are kept per workspace and updated at the end of every run.
- **In the first run**, before tests have durations, it follows the pace of the run since its first result, so the build doesn't count. Until there is any basis it says `estimating…`.
- **VSTest projects:** while one runs it says `running…`. VSTest reports results in batches, so its count says little about the time left.
- **Debug runs** don't show it (time at a breakpoint is no test time).

The tests' count, failures and durations are in VS Code's Testing view and Test Results as before.

## Run settings

A project's `.runsettings` file is used when MSBuild names it in `RunSettingsFilePath` (in the project file or, for every project, in `Directory.Build.props`), the way `dotnet test` and Visual Studio find it:

| Kind | What is used |
|---|---|
| **VSTest** | Everything in the file except data collectors and loggers: `RunConfiguration` (`MaxCpuCount`, `EnvironmentVariables`, `TestSessionTimeout`...), `TestRunParameters` and the sections of the adapters (`NUnit`, `MSTest`, `xUnit`). VSTest projects that use the same file run in one VSTest session, so `MaxCpuCount` runs their test assemblies in parallel (.NET Framework projects run under Mono outside Windows get a session of their own) |
| **Microsoft.Testing.Platform** | MSTest and NUnit runner projects get the file (`--settings`) and its environment variables; xUnit v3 and TUnit do not read run settings files. `MaxCpuCount` does not apply there (the platform says so in the test output) |

Data collectors in the file run only with **Run with Coverage** (see [Code coverage](#code-coverage)). A file that is missing or not a run settings file is skipped with a line in the test output.

## Code coverage

**Run with Coverage** is the third run profile next to Run and Debug. It is in the Testing view (the ▷ menu of a test, class or project, or **Test: Run All Tests with Coverage**), and in the editor gutter's menu. Normal runs stay as fast as before; only this profile collects coverage.

When the run ends, VS Code shows the coverage: the **Test Coverage** view lists the files with their covered lines and branches, and the editors mark covered and missed lines in the gutter (**Test: Toggle Inline Coverage** for more).

![Run Tests with Coverage on a test project built for net8.0 and net10.0: the Test Coverage view lists Calculator.cs, the gutter marks Add, Subtract and Multiply covered (Multiply is tested on net10.0 only) and Divide missed; a build clears the coverage](images/code-coverage.gif)

### Which coverage collector is used

The collector is the one the test project already references; nothing is added without asking:

| The project references | Kind | How its coverage is collected |
|---|---|---|
| `coverlet.collector` | VSTest | `dotnet test <project> --collect "XPlat Code Coverage" --settings <run settings>` into a temporary results folder, as a coverage script does |
| `coverlet.collector` and `Microsoft.NET.Test.Sdk` (xUnit v3 with `xunit.runner.visualstudio`) | Microsoft.Testing.Platform | The same `dotnet test` through VSTest, as the team's coverage script runs it; the results are matched to the tests by their names |
| nothing for coverage | VSTest | Microsoft's collector that comes with `Microsoft.NET.Test.Sdk`: `--collect "Code Coverage;Format=Cobertura"` |
| `Microsoft.Testing.Extensions.CodeCoverage` (MSTest brings it) | Microsoft.Testing.Platform | `--coverage --coverage-output-format cobertura`, in the same server-mode run as Run |
| `coverlet.MTP` | Microsoft.Testing.Platform | `--coverlet --coverlet-output-format cobertura` |
| nothing for coverage | Microsoft.Testing.Platform | One question for the projects of the run: **Add Microsoft.Testing.Extensions.CodeCoverage** (the newest version made for the project's Microsoft.Testing.Platform major version: another major version crashes the test app) or **Run without coverage**; Cancel skips them |

### Coverage runs in detail

How coverage runs treat run settings, selections, several frameworks, clearing and script reports:

- **Run settings:** VSTest projects get their `RunSettingsFilePath` file, else the `.runsettings` next to the solution (or the only `*.runsettings` there), with its data collector settings: coverlet's `Exclude`, `Include`, `ExcludeByFile`, `ExcludeByAttribute` and so on work as in a script. The file's `Format` must include `cobertura` (coverlet's default).
- **A selection** (a test, a class) runs with `--filter "FullyQualifiedName=..."` on VSTest projects; the results come from the run's TRX file and show per test, as in a normal run.
- **Several target frameworks and projects:** the reports of all of them are merged as a union, as ReportGenerator does: a line run on any framework is covered (code tested only under `net10.0` shows covered).
- **Clearing:** coverage that no longer fits the code goes away (VS Code's **Test: Clear Coverage**). This happens on every build, rebuild and clean (the Solution Explorer, Ctrl+Shift+B), when debugging or running starts (F5, Ctrl+F5, Start with dotnet watch (Hot Reload), Debug Tests), at a normal test run, and when source files change on disk (a pull, a branch switch). Editing and saving in the editor does not clear it.
- **Coverage from a script:** Cobertura files a coverage script writes (for example `dotnet test --collect "XPlat Code Coverage" --results-directory ./TestResults` followed by ReportGenerator) show in the same view when they appear.
  - `shinobi.tests.coverageReports` is their glob (`*` within a name, `**` for any folders, `?` for one character; default `**/TestResults/**/coverage.cobertura.xml`; empty turns it off).
  - The reports of one script run are merged and shown as the test run *Coverage from TestResults*. The same clearing applies.

## When tests appear

After every build started by this extension (Ctrl+Shift+B, the context menu, F5) and when the solution loads, for projects that were built. The refresh button builds first.

### Test projects that were never built

A test project that was never built shows *not built yet: Run or refresh builds it* next to its name. **Run All Tests** (or Run/Debug on the project) builds such projects, discovers their tests and then runs them, so the first run on a freshly cloned solution reports its results and fills the tree.

- **A result for an unknown test:** if a result arrives for a test the tree doesn't have, the project is discovered again. Results that still have no test are listed in the Test Results output instead of being dropped.
- **Discovery fails:** a project whose discovery fails (a target framework whose .NET runtime is not installed, .NET Framework tests outside Windows without Mono) says why next to its name, *Discovering tests failed: ...* with the first line of the reason, and in full on the row below it.

### When a test project changes

The Testing view follows the project files without a build: an edit in VS Code or in another editor, a pull, a branch switch. Once the changes stop (a second without a new one, so a branch switch that touches many files is looked at once), MSBuild reads the changed test projects again, the others keep what they have:

- **A framework taken out of `TargetFrameworks`:** its item goes. A framework added gets an item that says *not built yet* until a build or Run; the frameworks that are built keep their tests.
- **A test package added** (or `IsTestProject`, `MSTest.Sdk`): the project is listed, *not built yet* until a build restores the package; then its tests appear. A project that loses its test packages leaves the view.
- **A test project added to or removed from the solution** comes and goes with it.
- **`Directory.Build.props` / `Directory.Build.targets`:** the test projects below the file are read again.
- **A project file MSBuild cannot read** (a saved typo in the XML, an SDK that `global.json` asks for and that isn't installed, a missing import): the project stays in the view with its tests. Its item says *The project file cannot be read:* with MSBuild's first error line; the whole error is in the log (Output > Shinobi .NET Studio). Running them meanwhile fails at the build with the same error. Once the file is fixed and saved, the item recovers.
- **MSBuild takes longer than 60 seconds:** the item says *MSBuild did not answer within 60 seconds.* instead.
- **`dotnet` itself can't be started:** the item says *dotnet was not found: is the .NET SDK installed and on the PATH?*

Discovering tests needs the built test app, so nothing new is discovered before a build; an edit that only changes the source files shows after the next build, as before. Visual Studio's Test Explorer also finds tests from the build.

What it needs and what it leaves out:

- Reading a project again runs MSBuild (`dotnet msbuild`) on it, so it needs the .NET SDK the project uses, as a build does. The project is not built or restored.
- Only project files (`*.csproj`, `*.fsproj`, `*.vbproj`, any `*.*proj`) and `Directory.Build.props` / `Directory.Build.targets` count. `Directory.Packages.props`, `global.json`, `.runsettings` and imported files with other names do not: after a change there, press the Testing view's refresh button, which builds and discovers again.
- VS Code reports changes only for files inside the opened folder. A project the solution references from outside it (`..\Shared\Shared.Tests.csproj`) is read again after a build, not after an edit.

### A missing .NET runtime

A framework whose runtime isn't installed (a `net9.0` target on a machine with .NET 8 and 10) cannot run its tests. The item says which runtime is missing next to its name, *net9.0: the .NET 9.0 runtime is not installed*, and so does a run of its tests.

`dotnet`'s own message (with the frameworks it found and the download link) stays in the Test Results output and the log. ASP.NET Core and Windows Desktop runtimes are named the same way (*the ASP.NET Core 8.0 runtime*, *the .NET Desktop 8.0 runtime*).

To fix it, install that runtime (or the SDK of that version), or take the framework out of `TargetFrameworks`; `dotnet --list-runtimes` shows what is installed. The Testing view follows either without a reload: a removed framework's item goes at once, an installed runtime is used at the next refresh or run.

![The Testing view: MSTestMtp (net9.0) says net9.0: the .NET 9.0 runtime is not installed](images/tests-missing-runtime.png)

## Output verbosity

`shinobi.tests.verbosity` (`quiet`, `minimal`, `normal`, `detailed`, `diagnostic`; default `minimal`) works like `dotnet test --verbosity`. It sets the MSBuild verbosity of the build before each run, and which log messages of Microsoft.Testing.Platform test apps reach the Test Results output:

| Level | Test app log messages |
|---|---|
| `quiet` | hides information messages |
| `detailed` | adds debug messages |
| `diagnostic` | adds trace messages |

Build errors and failed tests show at every level. VSTest runs write no log of their own, so only the build changes for them.

## The C# extension's test commands

The C# extension has its own test commands, which go through VSTest and fail for Microsoft.Testing.Platform projects without `Microsoft.NET.Test.Sdk` ("testhost.dll was not found"). This extension hides its "Run Test | Debug Test" code lenses by default (`"dotnet.codeLens.enableTestsCodeLens": true` brings them back). Its **Run/Debug Tests in Context** menu items can't be hidden by another extension; use the commands above instead.
