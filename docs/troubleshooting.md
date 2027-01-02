# Troubleshooting

## The log

Everything this extension does is logged to **Output > Shinobi .NET Studio** (or run **.NET: Show Log**). For more detail:

1. Run **Developer: Set Log Level...**.
2. Pick **Shinobi .NET Studio**.
3. Choose **Debug** or **Trace**; the level is kept until you change it.

The C# extension logs to its own channels (**C#**, **C# LSP Trace Logs**), and builds, tests and publishing write to the terminal.

## A new machine: what's missing

When a solution opens, the extension checks the pieces F5 needs and says what is missing, as Visual Studio does when it opens a solution:

- **"The .NET SDK was not found."** `dotnet` is not in the `PATH` VS Code started with, or it has runtimes only. **Download .NET SDK** opens dotnet.microsoft.com/download. After installing, restart VS Code (it reads `PATH` when it starts). Until then F5 and Ctrl+F5 do not start and show the same message in a dialog.
- **"global.json asks for the .NET SDK 9.0.100, which is not installed (installed: 8.0.404, 10.0.100)."** The solution's folder (or one above it) has a `global.json` that pins an SDK this machine does not have. **Download .NET SDK 9.0.100** opens the download page of that release; **Open global.json** opens the file, to change the version or add `"rollForward": "latestFeature"` (or `latestMajor`). F5 and Ctrl+F5 say it again in a dialog until it is fixed; once `dotnet` accepts the folder, they start without a restart.
- **No C# extension, or a turned-off one**: see "A C# extension is needed" below.
- **The HTTPS development certificate**: F5 on an `https` launch profile offers **Trust Certificate** (see [Run & Debug](run-and-debug.md#https-development-certificate)).
- **A restore that fails** (a package no feed has, a feed that does not answer or wants credentials): F5's build stops (VS Code asks Debug Anyway / Abort) and its terminal shows NuGet's error with the package and the feed: `NU1101` for a package no feed has (also in the [Error List](error-list.md)), `NU1301` for a feed that could not be read. When a feed answered 401 or 403, a message names it and offers **Enter Token...** (see NuGet below), as the NuGet manager does.
- **A folder without a solution**: with projects in it, the Solution Explorer opens them as a temporary solution named after the folder and marked **(not saved)**, which F5 builds and starts like a solution; without projects it offers **Create New Project...** and **Open Solution...** (see [Solution Explorer](solution-explorer.md#without-a-solution)).

## The Solution Explorer

Problems with opening a solution and with what the tree shows.

**It doesn't appear.** The extension starts when the folder you opened contains a `.sln` or `.slnx` file, at the top or in a subfolder. Only a solution directly in the opened folder opens by itself. Open one in a subfolder with **.NET: Open Solution...** (it then opens again next time), and one the list doesn't show with its **Browse...**.

**"No solution in this folder".** The opened folder has no solution directly in it. Use **Open Solution...** to pick one further down, or **Create New Project...** to start one.

**The wrong solution opens.** The last solution you picked or opened is remembered; **.NET: Open Solution...** switches.

**"Could not load App.slnx: ..."** The message says why. Common reasons:
- `.slnx` files need the .NET SDK 9.0.200 or later; check with `dotnet --version`.
- The `.slnx` has a folder name without `/` around it, the same folder twice, or a project path that doesn't exist. `dotnet sln list` shows what the SDK thinks of the file.

**Files are missing or extra.** The tree shows the files the project contains (what MSBuild evaluates, including linked files from other folders); `bin`, `obj` and similar folders are left out. A file the project excludes is hidden; turn on Show All Files (in the toolbar above the tree) to see it greyed out, and use Include In Project to put it back. The item list is read through MSBuild, so until it is known (or when it fails) the tree shows everything on disk.

**Packages under Dependencies don't expand.** They expand from the last restore (`obj/project.assets.json`); build or restore the project.

**Analyzers show no generated files.** They come from the last build started by this extension. Rebuild the project once (a project that was up to date doesn't recompile), and check that `shinobi.build.emitGeneratedFiles` is on.

## C# editing and debugging

Problems with IntelliSense, the refactorings and F5, most of them caused by the C# extension.

**No IntelliSense, or "OmniSharp only supports ... .sln" in the C# output.** OmniSharp, the old language server of `muhammad-sammy.csharp`, can't load `.slnx`. This extension makes the Roslyn language server the default (`"dotnet.server.useOmnisharp": false`); if you set `true` yourself, set it back to `false` and reload the window.

**"A C# extension is needed" / "F5 debugs with the debugger of a C# extension".** Install the C# extension; it provides the debugger:

- **VS Code:** `ms-dotnettools.csharp`.
- **VSCodium and other Open VSX editors**, where Microsoft's is not licensed: `muhammad-sammy.csharp`.

The first message comes when the solution opens. F5 without a C# extension does not start and asks again in a dialog with **Install ms-dotnettools.csharp** (VS Code's own "Configured debug type 'coreclr' is not supported" no longer shows). Ctrl+F5 runs the startup project without a C# extension (no debugger, its output in the Debug Console).

If it is installed but turned off, both say so and **Show ms-dotnettools.csharp** opens its page, where **Enable** turns it on.

With several VS Code profiles of which only some have it installed, the extension cannot tell whether this window's profile has it turned off or does not have it. VS Code does not tell an extension which profile its window uses. So the message says it is not turned on in this profile, and its page shows **Install** or **Enable**, whichever this profile needs.

The message shows only in a folder with a solution or project file (or once a C# file is opened). An `.xml` or `.http` file also starts this extension, and in a folder without .NET files it neither shows the message nor starts the C# extension.

**"Both C# extensions are turned on" / F5 uses the other debugger, or starts nothing.** With `ms-dotnettools.csharp` and `muhammad-sammy.csharp` both turned on, only one of them runs in a window: the one VS Code starts first. The other fails to start (its log says "command 'csharp.listProcess' already exists"). Which one comes first can change from one start to the next, for example when a C# file is open as the window opens. What you then see:

- **In Microsoft's VS Code**, when the Open VSX one wins, F5 runs its debugger (netcoredbg): the app's output goes to the Debug Console, and the launch profile's environment variables and arguments are not applied.
- **In VSCodium, Code - OSS and other editors**, when Microsoft's wins, F5 starts nothing. The Debug Console says "Unable to start debugging. .NET Debugging is supported only in Microsoft versions of VS Code".

This extension starts the C# extension for the editor first (Microsoft's in VS Code, the Open VSX one elsewhere), but VS Code can start the other one before it. So a message says once which one to keep. **Show** opens the page of the other one, where **Disable** turns it off. Then reload the window.

**"F5 can't start: the debugger of the C# extension muhammad-sammy.csharp (netcoredbg) is not executable" (macOS).** The Open VSX C# extension's macOS builds (11.10.5, Apple silicon and Intel) install their debugger without the execute permission, so F5 starts nothing and says nothing ([#192](https://github.com/hempe/vscode-dot-studio/issues/192)).

The debugger is `.debugger/netcoredbg/netcoredbg` in the extension's folder (`~/.vscode-oss/extensions/muhammad-sammy.csharp-<version>-darwin-arm64` in VSCodium).

This extension checks the file when it starts and before every F5 with that C# extension. To fix it:

- **Fix It** makes this one file executable (`chmod +x`, nothing else in that extension or anywhere else changes); then press F5 again.
- **By hand:** `chmod +x ~/.vscode-oss/extensions/muhammad-sammy.csharp-*/.debugger/netcoredbg/netcoredbg`.

An update of the C# extension installs the file again, so the message can come back after one. Its Linux builds are not affected; Windows has no execute permission.

**"The C# extension's debugger is executable now, but on macOS F5 may still start nothing" (after Fix It).** On GitHub's Apple silicon test machines F5 still started no debug session after Fix It, and VS Code showed no error: a second cause, not found yet without a real Mac ([#192](https://github.com/hempe/vscode-dot-studio/issues/192)).

What was ruled out from the .vsix:

- No other file of the debugger needs the execute permission: `libdbgshim.dylib` is a library, loaded without it, as on Linux; the `.dll` files are .NET assemblies.
- Both native files are built for arm64.
- Their code signatures match their contents (netcoredbg: ad hoc, from the linker; `libdbgshim.dylib`: Microsoft's).
- They link only macOS's own libraries.
- The .vsix gives them no quarantine attribute (its `__MACOSX` entries hold only `com.apple.provenance`).

If F5 starts nothing on your Mac after Fix It, please add to #192 what `~/.vscode-oss/extensions/muhammad-sammy.csharp-*/.debugger/netcoredbg/netcoredbg --version` prints, and the Debug Console and the C# output after F5. Where its licence allows it (Microsoft's VS Code), Microsoft's C# extension (`ms-dotnettools.csharp`) debugs on macOS.

**"... (netcoredbg) is built for Apple silicon and can't run on this Mac's Intel processor."** The same extension's build for Intel Macs (darwin-x64, 11.10.5) carries the Apple silicon debugger, which an Intel Mac can't run, with or without the execute permission. There is no fix on this side; Microsoft's C# extension (`ms-dotnettools.csharp`) has a debugger for Intel Macs, where its licence allows it (Microsoft's VS Code).

**"The refactorings of Shinobi .NET Studio cannot run in the language server of ..."** The language server cannot run the refactorings (Extract Interface, Pull Members Up and the others of [Refactorings](enhanced-refactorings.md)). There are two causes:

- **The C# extension was updated** to a version whose language server changed the interface the refactorings use.
- **The language server could not load them:** `Shinobi.Refactorings.dll` is missing or damaged in the extension's `out/server-extension` folder, for example removed by an antivirus. Reinstalling the extension restores it.

Ctrl+. still offers the server's own refactorings and the rest of the extension works; the message says it once per window. Update Shinobi .NET Studio, or go back to the previous C# extension version (Extensions view > the C# extension > Install Specific Version). **Report Issue** writes a GitHub issue with the versions and the reason filled in, which you review first ([Report Issue...](#report-issue)).

**F5 starts the wrong thing.** F5 runs the configuration selected in VS Code's Run and Debug view; select `Startup` there, or set the startup project again.

**Start with dotnet watch: a `net10.0` app ends at once with "Could not load file or assembly 'System.Runtime, Version=11.0.0.0'"** ([#132](https://github.com/hempe/vscode-dot-studio/issues/132)). This is a bug in the .NET SDK 11.0.101 of Linux distributions that build it from source: its Hot Reload agent for .NET 10 apps needs .NET 11. Such an SDK is, for example, Arch's `dotnet-sdk`; `dotnet --info` shows a RID such as `arch-x64` instead of `linux-x64`. Microsoft's SDK doesn't have it.

Use Microsoft's SDK, a `global.json` that pins SDK 10, or `<RollForward>LatestMajor</RollForward>` in the project; details in [Run & Debug](run-and-debug.md#hot-reload).

**CS8795 in the editor for a `[LoggerMessage]` method in a .NET 11 project, while the build is fine** ([#221](https://github.com/hempe/vscode-dot-studio/issues/221)). The same kind of SDK: a source-built SDK 11 (some Linux distributions' packages) builds .NET 11's source generators against libraries the C# language server, which runs on .NET 10, can't load. Microsoft's SDK 11 builds them so it can. Use Microsoft's SDK, or ignore the editor's error: building and running are not affected.

## Using with ReSharper for VS Code

JetBrains' [ReSharper for VS Code](https://marketplace.visualstudio.com/items?itemName=JetBrains.ReSharper-code) (`JetBrains.resharper-code`) brings its own language server, debugger, Solution Explorer and test runner. This section says how this extension works next to it.

- **Licence:** it is free only for non-commercial use (commercial use needs a ReSharper, dotUltimate or All Products Pack subscription).
- **Setup:** before it does anything it asks, in a tab of its own, for a region, the acceptance of the JetBrains User Agreement and then a JetBrains account or licence.

JetBrains recommend turning Microsoft's C# extension off while you use it. This extension needs a C# extension (`ms-dotnettools.csharp` or `muhammad-sammy.csharp`) for parts of what it does, so the two ways behave differently:

**Both on (the C# extension and ReSharper).** Everything of this extension keeps working.

- **F5** uses the C# extension's debugger (vsdbg). VS Code lets only one extension provide the `coreclr` debugger; once ReSharper is set up it reports that its own debugger is "blocked by another extension's active debugger".
- **ReSharper suggests turning the C# extension off;** with this extension, leave it on.
- **Doubles:** JetBrains point out that completion lists can then show items twice, and the editor's problems (and so the Error List for open files) can list one problem once from each language server.

**The C# extension turned off.** This extension says it once ("ReSharper for VS Code is installed without a C# extension..."; **Show ms-dotnettools.csharp** opens the extension's page, where **Enable** turns it back on). What stops working:

- the refactorings of [Refactorings](enhanced-refactorings.md) (they run in the C# extension's language server), the namespace updates after a move and Sync Namespaces, the rename of a type with its file, and Attach to Process;
- the Error List's live results: for open `.cs` files it keeps the last build's entries (ReSharper's own findings are listed next to them) until the next build.

F5, Ctrl+F5 and Debug Tests go to ReSharper's debugger, which works only after ReSharper's setup and with its licence; before that, F5 ends with VS Code's "Couldn't find a debug adapter descriptor for debug type 'coreclr'". Building, the Solution Explorer, the NuGet manager and running tests from the Test Explorer don't need a C# extension.

Once ReSharper is set up it adds its own Solution Explorer (in the Explorer side bar) and its own "ReSharper Tests" to the Testing view, next to this extension's; use one of each, or hide ReSharper's view from the Explorer's **...** menu.

Checked on 2026-12-19 with ReSharper 2026.3.2 and C# 11.10.7, without ReSharper's setup (a check must not accept JetBrains' agreement); what needs the setup is in [manual testing](manual-testing.md).

## Build errors

Errors that stay or don't show in the Error List.

**"Cannot create a file when that file already exists" (NuGet.targets) on the first build.** Two restores ran at once: the C# extension's, which starts right after the solution opens, and the build's. On Windows, with packages not downloaded yet, NuGet then fails to unpack a package. Builds wait for the C# extension's restore (see [Run & Debug](run-and-debug.md#builds-wait-for-the-c-extensions-restore)); if one still fails this way (a startup profile with several projects, a build you started outside the extension), build again: the packages are there by then.

**Fixed errors stay in the Error List.** Building a single project doesn't clear errors an earlier solution build reported for other projects; build the solution again (Ctrl+Shift+B).

**A WPF or Windows Forms project doesn't build on Linux or macOS (NETSDK1100).** "To build a project targeting Windows on this operating system, set the EnableWindowsTargeting property to true." The .NET SDK builds a project that targets Windows (`net10.0-windows`) on other systems only with that property. The rest of the solution is fine; only this project and the projects that reference it fail.

The extension notices it in two places and names the projects in a message:

- **When the solution opens:** projects whose file mentions Windows (a `-windows` target framework, `UseWPF`, `UseWindowsForms`) are asked of MSBuild, so the property set in a `Directory.Build.props` counts.
- **When a build reports NETSDK1100** in the Error List: then every project of the solution is asked of MSBuild, also one whose target framework comes from a props file. (The Error List shows NETSDK1100 once, for one project: VS Code keeps one problem per place, and the SDK reports it for every project at the same line of its own file.)

**Enable Windows Targeting** adds `<EnableWindowsTargeting>true</EnableWindowsTargeting>` to each named project file, after its target framework. Then build or restore again. The property changes nothing on Windows, so the project file can be committed as it is.

It goes into the project file rather than `Directory.Build.props`: only the projects that need it change, the change is in the file you'd look at, and a solution without a `Directory.Build.props` doesn't get a new file that every project imports. With many such projects you can move it to `Directory.Build.props` yourself.

The project then builds, but its app still runs only on Windows; F5 on it says so ([Run & Debug](run-and-debug.md#wpf-and-windows-forms-apps-on-linux-and-macos)). **Not Now** asks again next time the window opens; **Don't Ask Again** stops asking for these projects in this workspace. Never shown on Windows.

**Live errors only for open files.** That's the C# extension's default; `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"` analyzes all files.

## Tests

Problems with finding and running tests.

**Tests don't appear.** Tests are discovered from the built test app: build the project (or press refresh in the Testing view, which builds first). The log says which projects were found and whether they are Microsoft.Testing.Platform or VSTest projects. With `shinobi.tests.discoverAfterBuild` off, only refresh discovers.

**"testhost.dll was not found" from "Run/Debug Tests in Context".** That command belongs to the C# extension and needs `Microsoft.NET.Test.Sdk`; use this extension's Run Tests / Debug Tests, the gutter icons or the Testing view. See [Tests](tests.md#the-c-extensions-test-commands).

## NuGet

Problems with reaching package feeds and signing in to them.

**The NuGet manager says a feed did not answer or could not be reached.** The feed (or the network to it) is down, slow or blocked: a VPN that is off, a proxy that blocks it, a feed named by https without TLS. The note above the lists names the feed and the reason. What happens meanwhile:

- **Other feeds** keep working, and **Refresh** asks the feed again once it is back.
- **Installed** lists your packages at once meanwhile (their rows say *Loading details...* until the feeds answer).
- **Updates** says *Checking N package sources...* and shows the updates once they did.
- **Waiting installs:** an install or update waiting for such a feed can be stopped with **Cancel** (in its notification or next to Refresh): the project files stay as they were.
- **Without any network:** `dotnet restore` and builds that need packages not yet in the package cache fail with `NU1301` (the Error List shows it); packages already restored still build.

See [NuGet](nuget.md#private-feeds).

**Restore works in VS Code but not in a terminal outside it.** A token kept in VS Code's Secret Storage (**Enter New Token...**, **Move NuGet Feed Passwords to Secret Storage...**) is handed only to the `dotnet` processes, terminals and tasks VS Code starts. Outside VS Code, `dotnet` reads `NuGet.Config`: keep a token there, in the variable `NuGetPackageSourceCredentials_<source name>`, or use the Azure Artifacts Credential Provider. See [NuGet](nuget.md#tokens-in-vs-codes-secret-storage).

**A private feed says 401 / Unauthorized.** The message names the feed and where its credentials are; **Enter New Token...** keeps a new one in VS Code's Secret Storage.

- **Encrypted passwords:** an encrypted `Password` (Windows DPAPI) is read on Windows only, by the Windows user who saved it; elsewhere enter the token with **Enter New Token...**.
- **Azure Artifacts:** with the Azure Artifacts Credential Provider and no saved sign-in, the message says to sign in. **Sign In** lets the provider ask you (browser, dialog or device code). Running `dotnet restore --interactive` in a terminal once does the same for restore and, after it, for the manager.
- **Plain http feeds:** a feed whose URL is `http://` (on another machine) gets no credentials at all, also with `allowInsecureConnections`: the message says so; use the feed's `https://` URL.

See [NuGet](nuget.md#private-feeds).

## Service references

Problems with adding service references.

**"dotnet-svcutil is not installed".** Install it when asked (for the repository or globally). It needs .NET 9 or later. See [Connected Services](connected-services.md).

## A folder opened through a link

A folder can be opened through a symbolic link (`ln -s`), a junction, or a temp folder under macOS's `/var`, which is a link to `/private/var`. The build tools then resolve the link for some paths and not for others, and report the real path, while VS Code has the files open under the link.

Since 1.9 the extension's builds (Build, Rebuild, Ctrl+Shift+B, the Testing view's) run by the real path, and what the tools report is put under the folder you opened:

- the Error List lists problems in their project and file,
- the Solution Explorer marks their nodes,
- the Testing view's gutter icons show in the files you open.

Before, the problems were in "Miscellaneous Files" and the tests had no gutter icons. What the tools under the extension still don't do through a link:

- **Breakpoints don't stop.** VS Code gives the debugger the path you opened, the debugger knows the file by its real path. Seen with the Open VSX C# extension's debugger (netcoredbg) on Linux, where `sourceFileMap` in `launch.json` doesn't help either, and with Microsoft's on macOS.
- **A build that runs through the link** (`dotnet build` in a terminal inside the linked folder, a task of your own in `tasks.json`, F5's pre-build) can fail: CS0234 in a Blazor project's `_Imports.razor` ("The type or namespace name 'Layout' does not exist in the namespace ...", the Razor compiler's), or a restore error "The file ...nuget.g.props already exists" (MSBuild restores a project under both paths at once).

For these, open the real folder instead: **File > Open Folder...** and pick the folder the link points to (`realpath <folder>` in a terminal prints it; on macOS `/private/var/...` for `/var/...`).

## Reporting a problem

Questions ("how do I...?", "would it make sense to...?") go to [Discussions](https://github.com/hempe/vscode-dot-studio/discussions), bugs to [issues](https://github.com/hempe/vscode-dot-studio/issues/new?template=bug.md), and something you use in Visual Studio that is missing here to a [feature request](https://github.com/hempe/vscode-dot-studio/issues/new?template=feature_request.md), which asks what Visual Studio does.

### Report Issue...

**.NET: Report Issue...** (Command Palette) writes a bug report for you, like Visual Studio's Help > Send Feedback > Report a Problem:

1. It collects what a report needs: the versions of your editor (VS Code, VSCodium, Cursor...) and of Shinobi .NET Studio, the C# extension you have (and whether it is active) and the C# Dev Kit, the .NET SDKs (`dotnet --list-sdks`) and the one your workspace uses (`dotnet --version`, which follows `global.json`), the operating system, whether the solution is `.sln` or `.slnx` and how many projects it has, and the newest 50 lines of the **Shinobi .NET Studio** log.
2. When that text names your home folder (in paths such as `/home/<you>/...` or `C:\Users\<you>\...`), it asks whether to replace it with `~`, so your user name is not in the issue. **Keep** leaves the paths as they are.
3. The report opens in an editor tab. Read it and change or delete what you don't want to share; fill in what happened and the steps.
4. **Open Issue on GitHub** opens a new issue in your browser with the text as you left it. You submit it there (or not); the extension itself sends nothing. A report too long for a link goes to the clipboard and the issue says to paste it.

What it never collects: environment variables, settings, `NuGet.Config` or its credentials. Passwords, tokens, keys and the credentials in URLs that appear in log lines are replaced by `***` (also connection strings' passwords, Azure storage keys and shared access signatures, bearer tokens, JWTs and Azure DevOps personal access tokens). For more of the log, set the log level to **Debug** first (**Developer: Set Log Level...** > Shinobi .NET Studio), repeat what went wrong, then run Report Issue.

When a message of the extension has a **Report Issue** button (the refactorings that cannot load in the C# extension's language server), it runs the same command with what went wrong already filled in.

Without the command, open an issue at [github.com/hempe/vscode-dot-studio/issues](https://github.com/hempe/vscode-dot-studio/issues) with what you did and what happened, the **Shinobi .NET Studio** log at **Debug** level, `dotnet --info`, your editor and its version, and the C# extension you use.

## Known limitations

What the extension does not do, or does only in part.

- Encrypted NuGet passwords (Windows DPAPI) can be read on Windows only, by the user who saved them (NuGet itself can't read them elsewhere either). A token you enter in VS Code goes to VS Code's Secret Storage, not into a file ([NuGet: tokens in Secret Storage](nuget.md#tokens-in-vs-codes-secret-storage)).
- Publish: Folder, container registry and Azure App Service profiles publish; FTP and IIS (Web Deploy) profiles, container profiles built from a Dockerfile, and container profiles that deploy to Azure after the push are listed but published from Visual Studio ([Publish](publish.md)).
- .NET Framework 4.x: SDK-style projects that target it (`net48`, or `net48;net10.0`) show in the tree, build and use the NuGet manager like any other, on Linux too (the SDK supplies the reference assemblies). On Linux and macOS they run and debug with Mono and the Mono Debug extension ([Run & Debug](run-and-debug.md#net-framework-projects-on-linux-and-macos)); on Windows, and for ASP.NET on .NET Framework, use Visual Studio.
- Old-style (non-SDK) project files and `packages.config` aren't supported.

Planned features are in the [roadmap](roadmap.md).
