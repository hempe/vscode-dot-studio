# Run & Debug

## Startup project

The startup project is the project F5 and Ctrl+F5 start by default. Right-click a project > **Set as Startup Project**. The startup project is shown in **bold**.

As in Visual Studio, any loaded project can be the startup project, class libraries and test projects too. Before version 1.7.0 only projects that can be started were offered. A data-access library is the startup project the [Entity Framework commands](entity-framework.md#startup-project) use.

### A class library as startup project

F5, Ctrl+F5 and Start with dotnet watch on a class library build nothing and say what Visual Studio says: *A project with an Output Type of Class Library cannot be started directly. In order to debug this project, add an executable project to this solution which references the library project. Set the executable project as the startup project.*

A test project on Microsoft.Testing.Platform builds an executable and starts. Launch settings and the Debug submenu are on projects that can be started only.

### The startup project in the status bar

The status bar shows it too, at the left, like the start button of Visual Studio's toolbar:

- **The startup project:** `▷ Shop.Web`.
- **A project with several launch profiles:** with the launch profile (`▷ Shop.Web: https`).
- **[Several projects start](#startup-profiles-several-startup-projects):** the startup profile's name.
- **A class library as startup project:** shows the same way (`▷ Shop.Data`), as Visual Studio's start button does, and is in the list as the current one.
- **No startup project:** it says **Set Startup Project**.
- **No solution open, or none of its projects can be started** (and none is the startup project): it is hidden.

Click it to choose another:

- the projects that can be started (the current one marked),
- **Launch Profile...** when the startup project has several,
- **Startup Profile...** when the solution has `.slnLaunch` profiles.

The same choice is **.NET: Set Startup Project...** in the command palette.

To hide it, right-click the status bar and untick **Startup Project**.

![The startup project in the status bar (Shop.Web: http, at the left) and its picker: the projects that can start and Launch Profile...](images/startup-project.png)

### What Set as Startup Project writes

Setting it writes two entries, keeping your other configurations and comments:
- a `Startup` configuration in `.vscode/launch.json` (the program, its working folder, the launch profile, the browser), and
- a `StartupPreBuild` task in `.vscode/tasks.json` that builds the project before each start.

The extension writes both again when the startup project, its launch profile or framework, the active configuration or a setting they use changes.

#### What a rewrite keeps

A rewrite changes only the properties the extension writes itself:

| Entry | The extension's own properties |
|---|---|
| `Startup` | `name`, `type`, `request`, `program`, `args`, `launchSettingsProfile`, `cwd`, `console`, `stopAtEntry`, `preLaunchTask`, `serverReadyAction`, `checkForDevCert`, and `env` for the `mono` debugger |
| `StartupPreBuild` | `label`, `command`, `type`, `args`, `options`, `presentation`, `problemMatcher` |

- **The extension's own properties:** it removes one of them the new entry doesn't need (`args` once a launch profile is chosen). A change you make to one of them is undone by the next rewrite.
- **Properties you add yourself**, such as `"justMyCode": false`, `symbolOptions`, `requireExactSource`, `env`, `logging`, `sourceFileMap` or a task's `dependsOn`, stay, comments included, as Visual Studio keeps its debugging options. This is since version 1.4.0; earlier versions wrote the whole entry again and dropped them.
- **While a [startup profile](#startup-profiles-several-startup-projects) is active**, the `Startup` configuration is removed. It is written anew when you go back to a single startup project, so what you added to it is gone then.

#### Sharing the choice with the team

Commit them to give the team a default startup project, or add them to `.gitignore` to keep the choice personal (Visual Studio keeps it in `.vs/`, per user).

## Launch profiles

Profiles from `Properties/launchSettings.json` with `"commandName": "Project"` apply when the app starts: `applicationUrl`, `environmentVariables`, `commandLineArgs`. With `launchBrowser`, the browser opens at `launchUrl` once the app logs "Now listening on".

How the profile reaches the app depends on the C# extension:

- **Microsoft's C# extension** reads the profile named in `launchSettingsProfile` itself.
- **The Open VSX C# extension** (`muhammad-sammy.csharp`, debugger netcoredbg) does not, so with it the extension puts the profile into the launch when it starts: `applicationUrl` as `ASPNETCORE_URLS`, the `environmentVariables`, and `commandLineArgs` when the configuration has no `args` of its own. The configuration's own `env` wins over the profile's.

Ways to edit and choose profiles:

- **Properties** (Alt+Enter) on a project, page **Debug**, edits the profiles as a form: add, rename, duplicate and delete them, and change their URLs, arguments and environment variables, keeping the file's comments and formatting. See [Project Properties](project-properties.md#debug-launch-profiles).
- **Open Launch Settings** on a project that can be started opens its `Properties/launchSettings.json`. A project without one gets it first, with the profiles `dotnet new` writes: `http` and `https` with free ports for web projects, one profile named after the project for the others. Visual Studio hides this file behind Properties > Debug > "Open debug launch profiles UI".
- **Set as Startup Project** asks for the profile when there are several.
- **Set Launch Profile...** on the startup project picks another one.
- Edits to `launchSettings.json` are picked up; a removed or renamed profile falls back to another.

### Executable profiles

A profile with `"commandName": "Executable"` starts another program instead of the project's own output, as in Visual Studio. Typical uses: a host app that loads your plug-in, `dotnet` with arguments, or the built app with different arguments.

```json
"Tool": {
  "commandName": "Executable",
  "executablePath": "$(TargetDir)Shop.Cli",
  "commandLineArgs": "--import orders.csv",
  "workingDirectory": "$(ProjectDir)data",
  "environmentVariables": { "SHOP_MODE": "import" }
}
```

- **F5** builds the project, then starts `executablePath` with the debugger attached. Breakpoints work in .NET code it runs.
- **Ctrl+F5** and Start Without Debugging start it without the debugger.
- **The startup profile picker** (Set as Startup Project, Set Launch Profile...) lists Executable profiles next to the others, with their program. Startup profiles with several projects use them too.

How the values are read:

- `$(TargetDir)`, `$(TargetPath)`, `$(TargetFileName)`, `$(TargetName)`, `$(ProjectDir)`, `$(ProjectPath)`, `$(ProjectName)`, `$(Configuration)`, `$(Platform)` and `$(TargetFramework)` are replaced in the path, the arguments, the working directory and the environment. `%NAME%` is replaced by the environment variable. Other `$(...)` stay as written.
- A relative `executablePath` is taken from the project folder. A name without a folder (`dotnet`) is looked up on `PATH`.
- Without `workingDirectory`, the program starts in its own folder (in the project folder for a name on `PATH`).

**Start with dotnet watch** runs the project itself, so it leaves an Executable profile out.

IIS Express, Docker and similar profiles don't apply.

## Starting

These are the ways to start a project, with or without the debugger.

| | |
|---|---|
| **F5** | Debugs the configuration selected in VS Code's Run and Debug view, the `Startup` configuration by default. Also ▷ in the Solution Explorer's toolbar |
| **Ctrl+F5** | Runs the startup project without the debugger. Also in the Solution Explorer's toolbar. With Hot Reload on, under `dotnet watch` (see [Hot Reload on Ctrl+F5](#hot-reload-on-ctrlf5)) |
| **Debug > Start New Instance** | On any project that can be started: builds it and starts it in the debugger next to what already runs, without making it the startup project |
| **Debug > Start Without Debugging** | The same without the debugger |
| **Debug > Start with dotnet watch (Hot Reload)** | Runs the project with `dotnet watch`: code changes apply while it runs, see [Hot Reload](#hot-reload) |

**Where the console goes.** The program's input and output are in a VS Code terminal. The setting `shinobi.debug.console` (see [Settings](settings.md#run--debug)) switches that:

| `shinobi.debug.console` | Where input and output go |
|---|---|
| `integratedTerminal` (default) | a VS Code terminal |
| `externalTerminal` | a console window of its own, as in Visual Studio's console applications |
| `internalConsole` | the Debug Console (which has no input) |

- **When it applies:** at the next start. The `Startup` configuration in `launch.json` is rewritten when you change it, and the startup profiles use it when they start. A configuration you wrote yourself keeps its own `console`.
- **With Microsoft's C# extension**, `externalTerminal` on Windows gives the program a console window of its own, and breakpoints and Stop work as usual.
- **The Open VSX C# extension** (`muhammad-sammy.csharp`, VSCodium and other editors) ignores `console`: its debugger, netcoredbg, always shows the output in the Debug Console, without input, whatever the setting says.

Start New Instance uses the project's first launch profile and newest framework; on the startup project, its chosen profile and framework. If the build fails, nothing starts.

### Start Without Debugging with the Open VSX C# extension

The debugger of the Open VSX C# extension (`muhammad-sammy.csharp`, used in VSCodium and other Open VSX editors), netcoredbg, ignores "without debugging" and would attach anyway. So Ctrl+F5, Start Without Debugging and the projects of a startup profile set to Start without debugging are started by the extension itself:

- the program runs without a debugger, with its launch profile's arguments, environment and URLs;
- its output goes to the Debug Console (the browser still opens when the app reports its URL);
- Stop (Shift+F5, or stopping the startup profile) ends it.

Console input does not reach such a program; for an app that reads from the keyboard use F5. With Microsoft's C# extension, its debugger runs without debugging itself.

**Keep one C# extension.** With both turned on, only one runs in a window, and which one can change with every start; a message says which one to keep for your editor (see [Troubleshooting](troubleshooting.md#c-editing-and-debugging)).

## Fast up-to-date check

Like Visual Studio, the extension skips the build before a start when nothing changed since the last successful build. F5 then starts at once, also in a large solution, where `dotnet build` alone needs seconds to find out it has nothing to do (since 1.9.0).

It applies to:
- **F5** and **Ctrl+F5** on the `Startup` configuration (its `StartupPreBuild` task),
- **Build** on the solution or a project in the Solution Explorer, and **Build Selection**,
- **Debug > Start New Instance** and **Start Without Debugging**.

**Rebuild**, **Clean**, a startup profile with several projects and the tasks you run yourself (Ctrl+Shift+B, **Tasks: Run Task**) always run `dotnet build`.

### How it decides

A build is up to date when the same build (same project, configuration, framework and options) succeeded before and, for the project and every project it references:
- no file in the project's folder changed, was added or removed (`bin`, `obj`, `node_modules` and folders starting with `.` are left out),
- no `Directory.Build.props`/`.targets`, `Directory.Packages.props`, `global.json` or `NuGet.config` in a folder above changed, appeared or went away,
- no file the project imports, or an item outside its folder (`<Compile Include="..\Shared\*.cs" />`), changed,
- the restore output (`obj/project.assets.json`) is the same as after the last build (the restore that `dotnet build` runs first does not count),
- the output in `bin` is still what the build wrote (a `dotnet clean` or another build there counts),
- the installed .NET SDKs are the same.

A file counts as changed when its size or time differs. A file saved while the build runs makes the next start build again.

### When it builds anyway

When the extension can't tell, it builds: correctness comes first. This is so for a project that
- imports a file or has an item whose path uses an MSBuild property other than `$(MSBuildThisFileDirectory)`, `$(MSBuildProjectDirectory)` or `$(ProjectDir)` (for example `$(SolutionDir)`),
- moves its output out of `bin` and `obj` (`BaseOutputPath`, `UseArtifactsOutput`, `ArtifactsPath`, ...),
- is not a C#, F# or Visual Basic project,

and for a solution with unloaded projects (it builds through a solution filter).

Files an app writes into its project folder while it runs don't count when they are a database or a log (`.db`, `.sqlite`, `.log`, `.mdf`, with their `-wal`/`-shm` companions) and no MSBuild file of the project names them (by name, `*.db`, or their folder). The SDK makes them items that no build copies, as Visual Studio's check knows from MSBuild. Other files the app writes there (a `logs/log.txt`) make the next start build again; write them elsewhere, for example under `bin`, to keep the gain.

### Seeing why

When a build is skipped, the status bar says *Build skipped: Shop.Web is up to date*. The reason for each project is in **Output > Shinobi .NET Studio**, as in Visual Studio's build output:

```
Fast up-to-date check of Shop.Web.csproj (12 ms): building
  Shop.Web is up to date
  Shop.Core is not up to date: Pricing/Discount.cs changed
```

To turn it off, set `shinobi.build.fastUpToDateCheck` to `false` (see [Settings](settings.md#build)); Visual Studio's switch is *Don't call MSBuild if a project appears to be up to date*.

## Builds wait for the C# extension's restore

Right after a solution opens, the C# extension loads it and restores its NuGet packages (`dotnet restore`). A build started during that restore restores the same projects at the same time. On Windows, with packages not downloaded yet, that can fail with *Cannot create a file when that file already exists* (see [Troubleshooting](troubleshooting.md#build-errors)).

Visual Studio does not build while it restores, and neither does the extension (since 1.9.0):

- **What waits:** F5 and Ctrl+F5, Ctrl+Shift+B, **Build**, **Rebuild** and **Restore** in the Solution Explorer, **Debug > Start New Instance** and **Start Without Debugging**.
- **Right after the window opens:** the C# extension takes a moment to find the solution before it loads it. A build started then waits too (at most 15 seconds when it finds none).
- **What you see:** the status bar says what the build waits for:
  - *Waiting for the C# extension to load the solution…*
  - *Waiting for the C# extension's restore…*
  - *Waiting for the C# extension to load the projects again…* (the reload after the restore, or after a project file changed)
- **When the build starts:** when the restore is done and the C# extension has loaded the projects again after it (a few seconds; at most 20 seconds). That reload writes files in the `obj` folders, and on Windows a build running at the same time can fail.
- **After a project file changes:** the C# extension loads that project again, which also writes files in `obj`. A build started while it does (for example right after a change on the **Properties** tab) waits until that reload is done (at most 20 seconds).
- **At most 30 seconds in all**, apart from a restore: the load and the reloads together. A restore that runs holds the build until it ends.
- **Not waiting:** click the status bar item and the build starts at once. After 5 minutes the build starts anyway.
- **Nothing running:** the build starts right away; there is no wait.

Ctrl+Shift+B is the extension's key in a .NET workspace for that: it waits, then runs VS Code's Run Build Task as before. **Terminal > Run Build Task...** and **Tasks: Run Task** don't wait.

It needs the C# extension's Roslyn language server (Microsoft's or the Open VSX one); OmniSharp does not restore by itself. A startup profile with several projects does not wait either: VS Code runs its build before the extension is asked.

## A single .cs file (file-based apps)

Since .NET 10 a single C# file runs without a project: `dotnet run app.cs`. Packages, the SDK and MSBuild properties come from `#:` lines at its top (`#:package Humanizer@2.14.1`, `#:sdk Microsoft.NET.Sdk.Web`, `#:property LangVersion=preview`). The extension starts such a file from its editor:

| | |
|---|---|
| **F5** | Builds the file (`dotnet build app.cs`) and starts it in the C# extension's debugger. Breakpoints in the file stop. |
| **Ctrl+F5** | Runs `dotnet run app.cs` in a terminal of its own, without the debugger. The program can read input there. |

Both are also in the editor title's Run menu (▷): **Run C# File** and **Debug C# File**. Visual Studio has nothing like it (Microsoft documents only the command line).

**Which files.** A `.cs` file is started this way when both hold:
- it is a program: a `#!` first line, a `#:` line, or statements before its first class or namespace (top-level statements);
- no project owns it: no `.csproj`, `.fsproj` or `.vbproj` in its folder or a folder above it (up to the workspace folder), and it is not in the folder of a project of the open solution.

Everywhere else, F5 and Ctrl+F5 start the startup project as before. That includes other editors and the Solution Explorer: the keys go to the file only while its editor has the focus. It works with a solution open (a `tools/report.cs` next to your projects), in a folder with no solution or project at all, and for a file opened on its own (`code app.cs`, a window without a folder).

**How it runs.**
- The program starts in the file's folder, as `dotnet run app.cs` there would.
- Open files are saved first.
- It builds in Debug, or in Release when the solution's configuration is Release.
- Build errors go to the Problems panel and the Error List, and nothing starts.
- The program and its build stay where the .NET SDK keeps file-based apps, outside your folder. MSBuild names the program for F5 (`TargetPath`); the extension does not guess the path.
- F5 passes no arguments. For arguments run `dotnet run app.cs -- first second` in a terminal.
- Where F5's console goes follows `shinobi.debug.console`, as for projects (see [Starting](#starting)).

**What it needs.**
- The .NET 10 SDK or later in the file's folder. A `global.json` there or above can choose an older SDK; then F5 and Ctrl+F5 start nothing and say so, naming the SDK and the `global.json`: *Running app.cs on its own needs the .NET 10 SDK or later; its folder uses the .NET SDK 8.0.134, chosen by /src/global.json.*
- For F5, a C# extension. Either one debugs the file:

| C# extension | F5 | Ctrl+F5 |
|---|---|---|
| Microsoft's (`ms-dotnettools.csharp`, debugger vsdbg; in Microsoft's VS Code) | Stops at breakpoints; input and output where `shinobi.debug.console` says | Runs in a terminal |
| Open VSX (`muhammad-sammy.csharp`, debugger netcoredbg; VSCodium and other editors) | Stops at breakpoints; output in the Debug Console, without input | Runs in a terminal, with input |

Ctrl+F5 needs no C# extension, only the SDK.

## Blazor WebAssembly

As in Visual Studio, F5 on a Blazor WebAssembly app starts the app, opens a browser and debugs the app's code that runs in the browser: breakpoints in the `@code` of `.razor` components and in the client's `.cs` files hit, with the call stack and variables, next to the server's.

- **A standalone app** (`dotnet new blazorwasm`, SDK `Microsoft.NET.Sdk.BlazorWebAssembly`) can be the startup project. F5 runs its development server with the chosen launch profile and opens the profile's page (`applicationUrl` with `launchUrl`).
- **A Blazor Web App** with WebAssembly or Auto interactivity (`dotnet new blazor -int WebAssembly`): make the server project the startup project (the one that references `Microsoft.AspNetCore.Components.WebAssembly.Server`; its `.Client` project cannot be one, the server serves it). F5 debugs the server and its client in the browser at once. Components that are prerendered run on the server first, so a breakpoint in one can hit in the server too.

The `Startup` entry in `launch.json` uses the C# extension's `blazorwasm` debug type (`"hosted": true` for a Blazor Web App's server). Both C# extensions have it.

**The browser** must be based on Chromium, because the debugger reaches the app's .NET code through the Chrome DevTools protocol. Firefox and Safari cannot be used.

- **Which one:** the first one installed is used, in this order: Edge, Chrome, Chromium, Brave, Vivaldi, Opera.
- **How it starts:** Edge and Chrome the C# extension starts itself; any other goes in as the JavaScript debugger's `runtimeExecutable` (in `browserConfig`).
- **Its profile:** the browser starts with a profile of its own, without your bookmarks and extensions, and closes when debugging stops.
- **Its start:** the debugger waits up to a minute for the browser (`"timeout": 60000`; the C# extension's own default is 30 s). A browser that starts its new profile while the app builds can take longer than 30 s on a slow machine.
- **None installed:** F5 starts only the app (a Blazor Web App's server in the debugger) and a message says that the browser's code is not debugged.

**Ctrl+F5** and Start Without Debugging run the app without the debugger and open its page in your default browser, as for other web projects.

**Stop** ends the app, as in Visual Studio. On Linux and macOS, a standalone .NET 11 app's development server (the Gateway) outlives the debugging that Microsoft's C# extension stops; the extension stops it then, so the next F5 gets the port.

**With the Open VSX C# extension** (`muhammad-sammy.csharp`), the extension sets `csharp.wasm.debug.useVSDbg` to `false` in the workspace settings when you make a Blazor WebAssembly app the startup project and the setting has no value yet. With `false` it uses the app's debugging proxy (`/_framework/debug/ws-proxy`), and breakpoints hit.

That C# extension has no Microsoft debugger (vsdbg), which its default way of debugging WebAssembly in .NET 9 and later needs. With the default, the app did not start.

#### Blazor apps from the .NET 11 templates

The .NET 11 templates no longer add that proxy:

- **A standalone app** is served by `Microsoft.AspNetCore.Components.Gateway` instead of `Microsoft.AspNetCore.Components.WebAssembly.DevServer`.
- **A Blazor Web App's server** no longer calls `app.UseWebAssemblyDebugging()`. It is obsolete in .NET 11; Microsoft's C# extension debugs the browser's code through its own debugger instead.

What F5 does with such an app:

- **With the Open VSX C# extension**, F5 starts the app without debugging its WebAssembly code (a Blazor Web App's server still in the debugger) and a message says so. Apps that still reference the DevServer package or call `UseWebAssemblyDebugging` keep debugging in the browser.
- **With Microsoft's C# extension**, both kinds of app are debugged.

**What it needs:** a C# extension (either one; its `blazorwasm` debug type and VS Code's built-in JavaScript debugger do the work), the .NET SDK of the app, and a Chromium-based browser installed where the extension looks for it:

| | Where the browser is looked for |
|---|---|
| Windows | `Program Files`, `Program Files (x86)` and your `AppData\Local` (Edge is always there, so Edge is used) |
| macOS | `/Applications/<name>.app` (not `~/Applications`) |
| Linux | `PATH`, by the names `microsoft-edge`, `google-chrome`, `chromium`, `chromium-browser`, `brave`, `brave-browser`, `vivaldi`, `opera` (with `-stable` for Edge, Chrome and Vivaldi). A Flatpak browser is not found under those names |

The `Startup` configuration is written with the browser found when you set the startup project (and at each later rewrite, see [Startup project](#startup-project)); a browser installed later is used after Set as Startup Project again. The same applies to Start New Instance and to Blazor projects in a [startup profile](#startup-profiles-several-startup-projects).

**Differences from Visual Studio:** there is no browser dropdown in the toolbar; the order above decides. To use another installed Chromium-based browser, edit `browser` / `browserConfig.runtimeExecutable` in the `Startup` entry (a later rewrite puts the found one back). Hot Reload of the browser's code while debugging is not available (see [Hot Reload](#hot-reload)).

**When it doesn't work:**

- *No Chromium-based browser (Edge, Chrome, Chromium, Brave, Vivaldi or Opera) was found. F5 starts ... without debugging its WebAssembly code*: install one of them (on Linux, on `PATH` under one of the names above), then Set as Startup Project again. The message comes once per project and session.
- **Breakpoints in the client stay hollow (unbound):** with the Open VSX C# extension, check that `csharp.wasm.debug.useVSDbg` is `false` (the extension sets it only when you had not set it yourself, in the user or workspace settings).
- **The browser opens but stays blank, or on the wrong page:** the page is the launch profile's `applicationUrl` with its `launchUrl`; check the profile (Properties > Debug) and that no other program uses its port.
- **A Blazor Web App's server is debugged but not its client:** the server must reference `Microsoft.AspNetCore.Components.WebAssembly.Server` in its own project file (a reference that comes only from `Directory.Build.props` is not seen), and the client project must use the `Microsoft.NET.Sdk.BlazorWebAssembly` SDK.

## Startup profiles (several startup projects)

A startup profile starts several projects with one F5, like Visual Studio's "Multiple startup projects". Each project has an action: **Start** (with the debugger), **Start without debugging**, or none; they start in the profile's order.

Profiles use Visual Studio's own file (Visual Studio 2022 17.11 and later): `<Solution>.slnLaunch` next to the solution. Commit it and colleagues in Visual Studio and in VS Code share the same profiles. Profiles you keep for yourself go in `<Solution>.slnLaunch.user` (Visual Studio's name for its unshared file is not confirmed yet).

![Configure Startup Projects](images/startup-projects.gif)

### Configure Startup Projects

Right-click the solution > **Configure Startup Projects...** (also in the command palette) opens the tab, like Visual Studio's Solution Properties > Configure Startup Projects:

- **Single startup project** and a dropdown of the loaded projects, libraries too, as in Visual Studio: the same as **Set as Startup Project**, applied when you pick one. Choosing the radio goes back to the single startup project.
- **Multiple startup projects** shows the profiles of the solution above a table with every project of the solution (default action None):
  - **Action**: None, Start or Start without debugging.
  - **Launch profile**: the profiles of the project's `launchSettings.json` that run the project; `(default)` leaves the choice to the extension (the first one).
  - **Order**: the arrows move a project up or down; projects start in the order of the table.
- Select a profile in the list to edit it, **New profile** starts one (named `Startup`, `Startup 2`, ...), **Delete** removes the selected one. A rename is a change of the **Profile name**.
- **Share profile** puts the profile into the `.slnLaunch` file next to the solution (for source control, Visual Studio reads it); unticked it goes to the `.slnLaunch.user` file. Changing the box moves the profile between the two files.
- **Apply** writes the file and makes the profile the one F5 starts. Nothing is saved before: "Unsaved changes" shows until you apply, and Apply stays disabled while the name is empty or another profile has it. If a profile file cannot be read (half edited, a merge conflict), the tab says so and writes nothing to it.

Keys of a profile that this extension does not know stay as they are when you apply.

### Choosing what F5 starts

**Select Startup Profile...** chooses what F5 starts: `Single: <project>` (the startup project) or a profile; profiles of the `.user` file are marked "user file". It is in:

- the Solution Explorer toolbar's Debug dropdown and framework dropdown,
- the status bar's startup picker (there once a `.slnLaunch` file exists),
- the command palette.

The active profile's name shows next to the view title instead of the framework (`Debug · Feature Profile`). **Set as Startup Project** on a project goes back to a single startup project. The choice is kept per workspace.

| | |
|---|---|
| **F5** | Builds the solution once, then starts every project of the profile: **Start** ones in the debugger, **Start without debugging** ones without it |
| **Ctrl+F5** | The same, every project without the debugger |
| **Stop** (Shift+F5, the toolbar) | Stops every project of the profile. A project that ends on its own leaves the others running |

The Run and Debug view lists one session per project. Each project uses its newest framework and the launch profile set in the file (`DebugTarget`), else its first one (the startup project keeps its own).

Projects that are [unloaded](solution-explorer.md#unload-and-reload-projects) are left out of the build, so they are not started either; they start again once reloaded.

### The .slnLaunch file format

The file format (a JSON array of profiles, paths relative to the solution), if you prefer to edit it by hand or want to see what the tab writes:

```json
[
  {
    "Name": "Feature Profile",
    "Projects": [
      { "Path": "src\\Shop.Web\\Shop.Web.csproj", "Action": "Start" },
      { "Path": "src\\Shop.Worker\\Shop.Worker.csproj", "Action": "StartWithoutDebugging" }
    ]
  }
]
```

### How a startup profile runs

How it works: the profile is written to `.vscode/launch.json` as one configuration per project (named `<profile>: <project>`) and a compound named `Startup`. The compound lists them, builds the solution first (`StartupPreBuild` in `tasks.json`) and stops them together (`stopAll`).

The project configurations are hidden in the Run and Debug view (`"presentation": {"hidden": true}`) and the compound is listed first (`"order": 1`), so VS Code selects `Startup` and F5 builds before it starts the projects. A configuration selected there before, such as a project entry written by version 0.1.1, gives way to `Startup` once the profile is written again.

The compound replaces the single `Startup` configuration while the profile is active, and is rewritten when the profile, the configuration or a launch profile changes.

Limits:
- Projects the solution does not have are skipped, with a warning. Adding or removing a project in the solution file updates the launches.
- A failed build stops the start with VS Code's own prompt, as for a single startup project.
- A profile that starts no project makes F5 fall back to the next entry of the Run and Debug view; Ctrl+F5 says so.
- If the `.slnLaunch` file cannot be read (for example half edited), F5 keeps starting what it started before.
- If the file or the profile is gone (or Single is chosen), F5 starts the single startup project again. When no startup project was set before the profile, the first project of the solution that can be started becomes the startup project, and a message says so (Visual Studio takes the first project of the solution file).

## Debug / Release

The Debug dropdown (Solution Configuration) in the Solution Explorer's toolbar switches the solution configuration for builds, F5 and tests, with the configurations the solution file defines. The active configuration (and framework, or the [startup profile](#startup-profiles-several-startup-projects)) shows next to the view title and is kept per workspace.

Solutions with several platforms (Any CPU, x64) add **Select Solution Platform...** to that menu, and the view title shows both (`Debug | x64`). Which configuration and platform each project builds in, and whether it builds, is set in the [Configuration Manager](configuration-manager.md); F5 and the build before it use the project's mapped values.

**Select Framework** in the toolbar (Command Palette: **.NET: Select Framework**) lists every target framework any project of the solution has (not only the startup project's) and picks one for the solution. The chosen framework applies to:

- **F5:** it uses it when the startup project targets it (otherwise the startup project keeps its own).
- **The Dependencies tree:** it shows it for the projects that target it.
- **The C# language context** of those projects' files follows, so `#if` regions, diagnostics and IntelliSense of a `net472;net10.0` library go by the framework you picked. It needs the C# extension's *Select project context*, which is switched for you: open files at once, other files as you open them.

**Auto** leaves everything to the defaults. A project that does not target the chosen framework is not changed. Without a solution, Select Framework says *Open a solution first.*; when no project of the solution names a target framework, it says so instead of opening an empty list.

The program path comes from MSBuild, so `OutputPath`, `AssemblyName` and the artifacts layout work.

## .NET Framework projects on Windows

On Windows, SDK-style projects that target .NET Framework (`net48`, `net472`, ...) are debugged with the `clr` debugger of Microsoft's C# extension (`ms-dotnettools.csharp`); the `Startup` configuration has the type `clr` and points at the `.exe`. That debugger [debugs x64 processes only](https://github.com/dotnet/vscode-csharp/blob/main/docs/debugger/Desktop-.NET-Framework.md), where Visual Studio's debugs 32-bit ones too. Which process an `.exe` becomes is decided by its build:

| The project | The process (x64 Windows) | F5 |
|---|---|---|
| No `PlatformTarget`, no `Prefer32Bit` (the SDK's default: Any CPU, `Prefer32Bit` false) | x64 | debugs |
| No `PlatformTarget`, and NuGet packages with native files (the SDK then builds a .NET Framework app for x86 by itself) | 32-bit | debugs as x64 automatically (see below) |
| `<PlatformTarget>x64</PlatformTarget>` | x64 | debugs |
| `<Prefer32Bit>true</Prefer32Bit>` (Any CPU) | 32-bit | does not start, says why |
| `<PlatformTarget>x86</PlatformTarget>` (in the project, a `Directory.Build.props`, or the solution platform x86), or a `RuntimeIdentifier` `win-x86` | 32-bit | does not start, says why |

**x64 without changing the project** (since 1.8.0). When nothing set a platform and the SDK chose x86 itself, F5 on the startup project (and **Debug > Start New Instance**) builds the app for x64 into a folder of its own and debugs that.

1. The build gets `-property:RuntimeIdentifier=win-x64`, which makes it x64 and brings the packages' x64 native files.
2. It puts the app in `bin/<configuration>/<framework>/win-x64/` (`obj/.../win-x64/` for the intermediate files), so it never mixes with the normal build.
3. The `Startup` configuration points at that `.exe`, and its `StartupPreBuild` task in `tasks.json` builds it.

Nothing is written into the project or a `Directory.Build.*` file. Build, the normal output and Ctrl+F5 stay as they were: Ctrl+F5 starts the normal build through the task `StartupPreBuild (without debugging)`.

#### How the extension decides on the x64 build

The extension finds out with MSBuild when it writes the `Startup` configuration (Set as Startup Project, a changed configuration or framework, a saved change of the startup project's file). It restores the project and asks for `PlatformTarget` after the SDK's choice. It treats a platform as yours when `PlatformTarget`, `Prefer32Bit` true or a `RuntimeIdentifier` came from anything but the SDK's own inference.

- **Switching between F5 and a normal build** makes the next build restore the project again (each asks for other native files).
- **When F5 still meets an x86 build that the SDK chose** (a `Directory.Build.props` changed meanwhile), it writes `Startup` again and, when that now builds for x64, starts once more without a message.
- **`AppendRuntimeIdentifierToOutputPath` false:** the x64 build would land in the normal folder, so it is not made.
- **A startup profile with several projects** starts its projects as they are built.

#### When F5 refuses to start

On ARM64 Windows an Any CPU app runs as an ARM64 process, which the debugger does not debug either; `<PlatformTarget>x64</PlatformTarget>` runs it as x64.

When F5 would start a process the debugger cannot debug, it does not start, and a message says what to set in the project file instead of the debugger's own error (*The .NET debugger can only debug x64 processes.*) (since 1.8.0).

- **An x86 or `Prefer32Bit` you chose:** F5 on the startup project asks MSBuild for the project's `PlatformTarget` and `Prefer32Bit` (about a second) and stops before the build.
- **Anything only the build shows** (a `Directory.Build.props` changed, ARM64) is found in the built `.exe` as the debugger starts, and then the debugger's error can show beside the message.

Ctrl+F5 (Start Without Debugging) runs such apps as they are.

## .NET Framework projects on Linux and macOS

SDK-style projects that target .NET Framework (`net48`, `net472`, ...) run and debug with Mono: install Mono (the `mono` command must work) and Microsoft's Mono Debug extension (`ms-vscode.mono-debug`).

It is meant for console, worker and desktop-style programs. ASP.NET on .NET Framework (IIS Express) and old-style project files are not supported; on Windows, use Visual Studio for .NET Framework. Test projects of .NET Framework do run in the Test Explorer, see [Tests](tests.md).

### Installing Mono Debug

Microsoft archived Mono Debug and unpublished it from the VS Code Marketplace in November 2026. [Open VSX](https://open-vsx.org/extension/ms-vscode/mono-debug) still has its last version, 0.16.3, built from Microsoft's repository.

1. Press **Install ms-vscode.mono-debug** in the notification. VSCodium installs it from Open VSX directly.
2. When installing by ID fails (Microsoft's VS Code), the extension downloads that 0.16.3 `.vsix` from Open VSX, checks its SHA-256 against the one it knows, and installs it (since version 1.4.0).
3. The start then goes on.

Without a network connection, download the `.vsix` from the Open VSX page yourself and install it with **Extensions: Install from VSIX...**.

### Starting a .NET Framework project with Mono

The `Startup` configuration then has the type `mono` and points at the `.exe`. The launch profile's `commandLineArgs` and `environmentVariables` go into its `args` and `env`. Mono Debug does not read `launchSettings.json`, and has no `applicationUrl` or browser launch.

- **Something missing:** Ctrl+F5, Start New Instance and Start Without Debugging tell what is missing before they start; with plain F5, VS Code reports the missing debug type.
- **A multi-targeted project** (`net48;net10.0`): F5 picks the newest framework, Select Framework switches to `net48`.
- **The startup project's `TargetFrameworks` edited:** F5 follows without a reload (the framework chosen with Select Framework if the project still targets it, else the newest).

## WPF and Windows Forms apps on Linux and macOS

A project that targets Windows (`net10.0-windows`: WPF, Windows Forms, other Windows APIs) builds on Linux and macOS only with `EnableWindowsTargeting`. Without it, its restore and build fail with NETSDK1100. When you open such a solution, a message names these projects and offers **Enable Windows Targeting**, see [Troubleshooting](troubleshooting.md#build-errors).

With the property set, the project builds, but its app still runs only on Windows: it needs the Windows Desktop runtime, which exists only there.

- **F5, Ctrl+F5 and Start with dotnet watch** on such a startup project don't build or start anything. A dialog says "Shop.Wpf runs only on Windows." instead of letting the app end at once with "framework not found".
- **A project that also targets a cross-platform framework** (`net10.0;net10.0-windows`) starts with that one. Only when you pick the Windows framework with Select Framework is it refused.
- **On Windows** nothing changes.

## Attach to Process

Visual Studio's Debug > Attach to Process: run **.NET: Attach to Process...** from the command palette, or from the arrow next to Start in the Solution Explorer's toolbar. A picker lists the running .NET programs, and picking one attaches the C# extension's debugger (`coreclr`) to it. The picker opens at once and shows "Listing the running processes..." until the list is there; on Windows the list comes from PowerShell, whose first run after Windows starts can take several seconds.

![Attach to Process](images/attach-to-process.gif)

Each entry reads like `Shop.Web (pid 1234) :5181`: the program, its process id and the TCP ports it listens on. The description is the project of the open solution it belongs to; the second line is the command line. Programs of the solution's projects come first, the others follow by name. Type a project name, a port or a pid to filter.

What counts as a .NET program:
- `dotnet App.dll` (also `dotnet exec`, and the test hosts `dotnet test` starts),
- apphosts (`Shop.Web`, `Shop.Web.exe`) that sit in a project's `bin` folder, or have their `.dll` and `.runtimeconfig.json` beside them.

The dotnet command line tool itself (`dotnet build`, `dotnet run`, `dotnet watch`), MSBuild, the compiler servers and the language servers are left out. A program is matched to a project by its name (the assembly name against the project's name) or by living in the project's `bin` folder.

The processes come from `ps` (Linux, macOS) or PowerShell's `Get-CimInstance Win32_Process` (Windows), the ports from `ss` (or `lsof`) on Linux, `lsof` on macOS and `netstat` on Windows. A missing port tool only means no ports in the list.

Limits:
- Only `coreclr` (.NET and .NET Core). Mono and .NET Framework processes cannot be attached.
- It needs a C# extension for the debugger; without one, the command points to the extension to install.
- Only processes on this machine are listed, not remote ones.
- Starting the app first is up to you (Ctrl+F5, `dotnet run`, a terminal); the picker says so when nothing runs.

Without the picker, a launch configuration in `.vscode/launch.json` does the same with VS Code's own process list:

```jsonc
{
    "name": "Attach",
    "type": "coreclr",
    "request": "attach",
    "processId": "${command:pickProcess}"
}
```

## Hot Reload

Right-click a project that can be started > **Debug > Start with dotnet watch (Hot Reload)**, or run **.NET: Start with dotnet watch (Hot Reload)** from the command palette (the startup project; without one it asks which project). It runs

```
dotnet watch run --project <project> --launch-profile <profile> --non-interactive --configuration <configuration> --framework <framework>
```

in a terminal named `<project> (watch)`, with the same launch profile and framework as Start New Instance (the startup project's chosen ones, else the first profile and the newest framework) and the active solution configuration. A project without a launch profile runs with `--no-launch-profile`. `dotnet watch` builds the project itself and opens the browser when the profile has `launchBrowser`.

![Start with dotnet watch (Hot Reload)](images/hot-reload.gif)

- **Save a file and the running app changes.** C# code and Razor pages and views: `dotnet watch` applies the change to the running process (the terminal says "Hot reload succeeded", or with SDK 10.0.4xx "C# and Razor changes applied"); state in memory stays. Reload the page to see a server-side change.
- **Changes it cannot apply restart the app** ("rude edits", e.g. a new field in a struct, a changed method signature in some cases): the terminal says "Restart is needed to apply the changes", the app stops and starts again with a new process.
- **Start it again** for the same project to restart it: the old terminal is closed first.
- **Stop it by closing the terminal** (the trash icon of the terminal, or Ctrl+C in it). That stops `dotnet watch` and the app.
- **No debugger.** Breakpoints do not hit in an app started this way.
- .NET Framework projects (`net48`, also with Mono) are not supported by `dotnet watch`: a message says so; use Start Without Debugging.
- The HTTPS development certificate is checked as with the other ways of starting (see below).

### Hot Reload on Ctrl+F5

Visual Studio applies Hot Reload to runs without the debugger too: Ctrl+F5 starts the app, and saved edits reach it. Turn on the setting `shinobi.debug.hotReloadOnStartWithoutDebugging` (Options > Debugging > General: *Enable Hot Reload when starting without debugging*) to get the same here. It is off by default, because it changes what Ctrl+F5 does.

With the setting on, Start Without Debugging runs the project as **Start with dotnet watch (Hot Reload)** does:

- **Ctrl+F5**, the toolbar's **Start Without Debugging** and a project's **Debug > Start Without Debugging** run it under `dotnet watch`, in the terminal `<project> (watch)`.
- Saved edits are applied to the running app; an edit it cannot apply restarts it (see the list above).
- Stop it by closing the terminal. Shift+F5 does not stop it: no debug session runs.
- Pressing Ctrl+F5 again restarts it.

What still starts as before:

- **A startup profile with several projects** (Configure Startup Projects): Ctrl+F5 starts the profile's projects without the debugger, as without the setting.
- **.NET Framework projects**, which `dotnet watch` cannot run: they start with Start Without Debugging as usual, without a message.
- **F5** always debugs.

### When dotnet watch fails

**When `dotnet watch` fails** (it exits with an error, e.g. a `global.json` asking for an SDK that is not installed, or a project it cannot load), its terminal stays open with the output and says "dotnet watch exited with code N. Press any key to close the terminal." On Windows a negative code is also shown in hex, e.g. `-2147450725 (0x8000809B)`: dotnet found no SDK matching `global.json`.

The terminal runs `dotnet watch` through `/bin/sh` on Linux and macOS and through Windows PowerShell (`powershell.exe`, no profile) on Windows. `dotnet watch` keeps the terminal as its console, so its keys (Ctrl+R) work.

The known problems of `dotnet watch` itself, and what the extension does about them:

#### Configurations other than Debug (KeyNotFoundException)

**In a configuration other than Debug** the command line also has `-property:EnableHotReloadInRuntimeConfigDevFile=true` ([#72](https://github.com/hempe/vscode-dot-studio/issues/72)).

Without it `dotnet watch` of SDK 11.0.101 ends at once with "An unexpected error occurred: System.Collections.Generic.KeyNotFoundException: The given key '1021' was not present in the dictionary" (a bug in `dotnet watch`, [dotnet/sdk#57358](https://github.com/dotnet/sdk/issues/57358)). VS Code then closes the terminal with only "terminated with exit code: 1".

The property is what Debug builds get by default. It leaves `<App>.runtimeconfig.dev.json` in `bin/<Configuration>`, which the next normal build removes and `dotnet publish` never takes. SDK 10 does not know it. Pinning an SDK 10 with a `global.json` avoids the bug as well.

#### A net10.0 app that cannot load System.Runtime 11

**A `net10.0` app that ends at once with "Could not load file or assembly 'System.Runtime, Version=11.0.0.0'"** and "Exited with error code 134", while `dotnet watch` waits for a file to change ([#132](https://github.com/hempe/vscode-dot-studio/issues/132)).

The .NET SDK 11.0.101 of a Linux distribution (built from source, e.g. Arch's `dotnet-sdk` package) has a Hot Reload agent for .NET 10 apps that needs .NET 11. Microsoft's own SDK 11.0.101 does not have the bug, and `net11.0` apps and SDK 10 are not affected.

Any one of these avoids it:

- **Microsoft's SDK** ([dotnet-install.sh](https://learn.microsoft.com/dotnet/core/tools/dotnet-install-script)) first on `PATH`, with `DOTNET_ROOT` pointing to it, before VS Code starts.
- **A `global.json` that pins SDK 10.** On Arch a web project then also needs the package `aspnet-targeting-pack-10.0`, or every build fails with `NETSDK1226: Prune Package data not found`.
- **`<RollForward>LatestMajor</RollForward>`** in the project, so the app runs on the .NET 11 runtime.

#### A locked source generator on Windows (MSB3027)

**On Windows, a rude edit in a solution with a source generator of its own** (a project referenced with `OutputItemType="Analyzer"`) can make the rebuild fail with `MSB3027: Could not copy "obj\...\<Generator>.dll" to "bin\...\<Generator>.dll"` and "The file is locked by: .NET Host (<pid>)". `dotnet watch` then waits with "Fix the error to continue" ([#114](https://github.com/hempe/vscode-dot-studio/issues/114)).

The process holding the file is `dotnet watch` itself (SDK 11.0.101; SDK 10 does not do it), which keeps the generator it loaded open. Start it again (**Debug > Start with dotnet watch (Hot Reload)**): the new `dotnet watch` builds first and loads the generator afterwards. A `global.json` that pins SDK 10 avoids it.

#### A new static file crashes dotnet watch

**`dotnet watch` ends with "An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158"** after a new static file appeared while the app runs (seen with SDK 10.0.405 on Windows and SDK 11.0.101 on Linux). It is a bug in `dotnet watch`: a new static file is handed to the compiler's workspace, which does not take added files ([dotnet/sdk#55335](https://github.com/dotnet/sdk/issues/55335)).

- **What crashes it:** any new file under `wwwroot` (`.css`, `.js`, `.txt`, ...), or a new scoped CSS file next to a page or component (`Index.cshtml.css`, `Counter.razor.css`). A rename there counts as a new file, and a frontend build that writes its output into `wwwroot` does it too.
- **What does not:** new `.cs`, `.cshtml`, `.razor`, `.resx`, `.json` or `.md` files, nor edits or deletes in `wwwroot`. F5 and Start Without Debugging are not affected.

The app stops with it; the terminal stays open with the output, and a notification says what happened: "dotnet watch of *project* ended: a new static file (in wwwroot, or a new .css next to a page or component) made it crash. This is a known bug of the .NET SDK (dotnet/sdk#55335); starting it again picks up the new file." **Start Again** in it starts the same run again (the same command line, in a new terminal; [#152](https://github.com/hempe/vscode-dot-studio/issues/152)).

**Workaround** if new static files appear often (a build that writes into `wwwroot`): set the environment variable `DOTNET_WATCH_SUPPRESS_STATIC_FILE_HANDLING=1` where `dotnet watch` itself reads it. That is in the shell or terminal you start VS Code from, or in the system or user environment (then restart VS Code).

- **With the variable**, `dotnet watch` no longer crashes on new static files (checked with SDK 11.0.101) and still serves them. But CSS and other static file edits no longer reach the open page by themselves: reload the page to see them.
- **The launch profile's `environmentVariables`** in `launchSettings.json` do not help: they reach only the app, not `dotnet watch`.
- **No project setting avoids the crash either.** `<Content Update="wwwroot/**" Watch="false" />` and `<DotNetWatchContentFiles>false</DotNetWatchContentFiles>` still crash; `<StaticWebAssetsEnabled>false</StaticWebAssetsEnabled>` breaks `dotnet watch`.

Other ends of `dotnet watch` get no notification, and neither does stopping it. To see how it ended, the terminal's script copies what `dotnet watch` writes to its error output (stderr) into a folder of the run in the temp folder (removed with the terminal); the output still shows in the terminal.

### Hot Reload compared with Visual Studio

**The difference from Visual Studio:** Visual Studio applies code changes inside an F5 debug session (its debugger applies them: Edit and Continue). Here neither C# extension's debugger can, which is why the command names `dotnet watch`: the .NET runtime refuses changes while a debugger is attached.

Use F5 to debug and **Start with dotnet watch (Hot Reload)** to change a running app; while you debug, restart with Ctrl+Shift+F5 to run changed code. Only Visual Studio and Microsoft's C# Dev Kit, which this extension does not use, make the debugger apply changes.

What was tried (2026-12-15, SDK 10.0.114), with Microsoft's C# extension (`ms-dotnettools.csharp` 11.10.7, debugger vsdbg) or the Open VSX one (`muhammad-sammy.csharp`, debugger netcoredbg 3.2.0-1) attached to the app `dotnet watch` runs:

- **The next edit** fails with "Assembly updates cannot be applied while a debugger is attached." and "Further changes won't be applied to this process."; the app keeps the old code until it restarts.
- **Breakpoints in the changed lines** are not bound with vsdbg and stop in the old code with netcoredbg.
- **Attaching afterwards:** once `dotnet watch` has applied an edit, neither debugger can attach to that process until it restarts.

## .NET Aspire

An Aspire solution (for example `dotnet new aspire-starter`) shows like any other: the AppHost, ServiceDefaults and the services. Right-click the AppHost > **Set as Startup Project** and pick its launch profile; F5 and Ctrl+F5 build and start the AppHost, which starts the dashboard and the services. Visual Studio's Aspire template makes the AppHost the startup project; here you choose it once, as for any solution. Stop ends the AppHost, the orchestrator (DCP) and every service.

**The dashboard opens logged in.** With a launch profile that has `launchBrowser` (the templates' `https` and `http` do), the browser opens the dashboard with its login token once the AppHost logs "Login to the dashboard at ...". The first "Now listening on" an AppHost logs is the dashboard's own address, whose page asks for the token. The URL is also in the Debug Console or the terminal.

**The Aspire CLI.** An AppHost of Aspire 17 or later builds only with the Aspire CLI (`aspire`) on PATH: without it the build fails with error ASPIRE009. The CLI is a .NET tool (package `Aspire.Cli`). AppHosts of Aspire 8, 9 and 13 build without the CLI.

When it is missing, Set as Startup Project, Add .NET Aspire Orchestrator Support... and a failed F5 build of such an AppHost ask to install it with **Install Globally**: `dotnet tool install -g Aspire.Cli --version <the AppHost's Aspire version>` (the newest one when the AppHost names no exact version). It is the same install as for the other tools the extension needs ([.NET tools](dotnet-tools.md)).

Its folder (`~/.dotnet/tools`, `%USERPROFILE%\.dotnet\tools` on Windows) then goes onto PATH for this VS Code window, its terminals and its tasks, so the next build finds it without a restart. When VS Code was started before the folder was on PATH, the extension adds it at every start.

- **Only a global install works:** the build looks for `aspire` on PATH, and a tool installed for the repository (`dotnet-tools.json`) is not on PATH (it runs as `dotnet aspire`), so the build still fails with ASPIRE009 (checked with Aspire 17.0.2).
- **Microsoft's install scripts** work as well, see [get.aspire.dev](https://get.aspire.dev).
- **A project that sets `AspireCliPath` or `AspireCliBundlePath`** is not checked.

**The `http` profile.** The templates' `http` profile does not start as it is: the AppHost refuses an `http://` `applicationUrl` unless the profile's `environmentVariables` have `"ASPIRE_ALLOW_UNSECURED_TRANSPORT": "true"`. Visual Studio shows the same error. Use `https`, or add the variable.

**Breakpoints in the services.** F5 on the AppHost debugs the services too, as in Visual Studio: a breakpoint in any project the AppHost starts (`AddProject`, `AddDotnetProject`) stops. This works with either C# extension, the Open VSX one (`muhammad-sammy.csharp`) included, and needs neither Microsoft's Aspire extension nor C# Dev Kit.

- **Each service is a debug session of its own**, named after its project, under the AppHost's `Startup` in the Call Stack.
- **Each service is built before it starts** (`dotnet build`, one project at a time). When a build fails, a notification shows the errors and that service does not start; the AppHost's log says so too.
- **Output:** a service's output is in its Debug Console and in the dashboard's logs.
- **Stop** (Shift+F5) stops the AppHost and all its services, also while a service is the one in focus, as Visual Studio's Stop Debugging does.
- **Restart** (Ctrl+Shift+F5) on the AppHost starts it again, and its services are debugged again. On a service's session it restarts that service only.
- **The dashboard's Stop and Restart** of a service end its debug session; Restart starts a new one.
- **Start Without Debugging** (Ctrl+F5) runs the services without the debugger, as Visual Studio does.
- **Launch profile of a service:** the one the AppHost names for it, else the one named like the AppHost's own profile. Its environment variables and arguments apply under the AppHost's. Its `applicationUrl` does not: the AppHost gives each service its addresses.

How it works: the AppHost's orchestrator (DCP) asks the editor to start each project, through Aspire's "IDE execution" protocol. The extension answers on a local port, with a token only the AppHost gets, and starts each project with the debugger F5 uses (`coreclr`).

- The protocol versions 2024-03-03, 2024-04-23 and 2025-10-01 are supported (Aspire 9 and later).
- Only .NET projects are started this way; other resources (containers, Python, Node) run as the AppHost starts them.

**Microsoft's Aspire extension** ([`microsoft-aspire.aspire-vscode`](https://marketplace.visualstudio.com/items?itemName=microsoft-aspire.aspire-vscode)) is used instead when it is installed next to Microsoft's C# extension:

- the `Startup` configuration is then the Aspire extension's (`"type": "aspire"`): it runs the AppHost through the Aspire CLI and starts the services itself;
- with Microsoft's C# extension and without the Aspire extension, a notification suggests it (**Install**, **Not Now**, **Don't Ask Again**);
- with the Open VSX C# extension the Aspire extension does not debug anything (it looks for the ID `ms-dotnettools.csharp`), so it is not suggested.

Installing or removing the Aspire extension rewrites the `Startup` configuration with the same launch profile; the profile picker, the status bar and the `StartupPreBuild` build stay as they are.

With the Aspire extension the dashboard opens in the default browser when the profile has `launchBrowser`; otherwise its setting `aspire.dashboardBrowser` decides. Its own view (resources, logs, restart) is there too.

**Project templates.** The Aspire templates are not part of the .NET SDK. After `dotnet new install Aspire.ProjectTemplates`, **Add > New Project...** lists them (Aspire Starter App, AppHost, ServiceDefaults, test projects).

### Add .NET Aspire Orchestrator Support

Visual Studio's **Add > .NET Aspire Orchestrator Support...**: right-click a web project (`Microsoft.NET.Sdk.Web`) or a worker (`Microsoft.NET.Sdk.Worker`) > **Add** > **.NET Aspire Orchestrator Support...**. It is not on the AppHost, on ServiceDefaults (`IsAspireSharedProject`), on libraries or on test projects.

The first time, when the solution has no AppHost or no ServiceDefaults, it asks once and then:

1. creates `<Solution>.ServiceDefaults` and `<Solution>.AppHost` next to the solution file with `dotnet new aspire-servicedefaults` and `dotnet new aspire-apphost` (a number is added when the name or the folder is taken), and adds them to the solution. ServiceDefaults gets the project's target framework, so the project can reference it; a project on an older framework than the installed templates make (Aspire 17's: .NET 10 and later) is refused before anything is created, with a message;
2. registers the project in the AppHost's `AppHost.cs` (`Program.cs` in older AppHosts), before `builder.Build().Run();`. The resource name is the project name in lower case, with hyphens for dots (`Shop.Web` becomes `shop-web`), and a number when the AppHost uses it already. How it is registered follows the AppHost's Aspire version:
   - Aspire 17 (the `Aspire.Hosting.Dotnet` package): by path, `builder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");`
   - Aspire 8 to 13 (the `Aspire.AppHost.Sdk` SDK): a project reference from the AppHost and `builder.AddProject<Projects.Shop_Web>("shop-web");`
3. adds a reference from the project to ServiceDefaults;
4. adds `builder.AddServiceDefaults();` after `WebApplication.CreateBuilder(...)` and, in a web project, `app.MapDefaultEndpoints();` before `app.Run();` in the project's `Program.cs`:
   - a worker gets `AddServiceDefaults()` after `Host.CreateApplicationBuilder(...)` only;
   - this works for the top-level `Program.cs` the templates write; anything else (a `Startup` class, `Host.CreateDefaultBuilder`) keeps its code, and a message names the lines to add by hand;
   - the same message names the lines for an `AppHost.cs` or `Program.cs` that can't be written (read-only: a lock, file permissions);
5. makes the new AppHost the startup project, with its first launch profile (`https` in the templates), and shows the Aspire hints of Set as Startup Project (the missing Aspire CLI, the Aspire extension).

Run on a second project, it only registers it in the AppHost and does steps 3 and 4: no second AppHost, and the startup project stays. A project already registered is not added again. With several AppHosts or ServiceDefaults in the solution it asks which one.

When the Aspire templates are missing it offers `dotnet new install Aspire.ProjectTemplates` (in Visual Studio they come with the Aspire workload). Creating the projects restores their packages, so it needs the NuGet feed.

## HTTPS development certificate

ASP.NET Core's `https://localhost` needs the HTTPS development certificate, and the browser warns about it until the system trusts it.

When a project starts with a launch profile that has an `https://` entry in its `applicationUrl`, the extension checks the certificate once per VS Code window with `dotnet dev-certs https --check-trust-machine-readable`. That covers F5, Ctrl+F5, Start New Instance, Start Without Debugging, Start with dotnet watch (Hot Reload), or a startup profile with such a project.

![The HTTPS certificate notification](images/dev-cert.gif)

- **The check** runs next to the start and never delays it. A check that fails (no `dotnet`, no answer within 15 seconds) is only written to the log, nothing is shown.
- **No valid certificate, or one that nothing trusts:** a notification says so, with these buttons:
  - **Trust Certificate** runs `dotnet dev-certs https --trust` in a terminal called "HTTPS certificate", which creates the certificate first when there is none; the next start checks again.
  - **Not Now** stays silent until the window is reloaded.
  - **Don't Ask Again** is stored in VS Code's global state; the command below still works.
- **A trusted certificate, or one that is trusted by some stores only** (what Linux reports), shows nothing. An expired certificate counts as none.
- **.NET: Trust HTTPS Development Certificate** in the command palette does the same on demand: it says "The HTTPS development certificate is trusted." when it is, and trusts otherwise.
- The setting `shinobi.debug.checkDevCertificate` (default on) switches the check on starts off.

### Trusting the certificate on Windows and macOS

On Windows and macOS `dotnet dev-certs https --trust` opens the system's own confirmation.

On Windows and macOS the C# extension checks the certificate too, before a `coreclr` launch that opens the browser (`serverReadyAction`). With none trusted it shows a modal dialog of its own ("Create a trusted self-signed certificate?", Yes / More Information / Cancel), and the launch waits until it is answered.

- **Configurations the extension writes** (`Startup`, a startup profile's projects, Start New Instance) turn that check off with `"checkForDevCert": false` wherever they write a `serverReadyAction` (since 1.5.0). So the notification above is the only one and the start never waits.
- **A launch configuration you wrote yourself** is not changed, and it gets the C# extension's dialog unless you add `"checkForDevCert": false` to it.

### Trusting the certificate on Linux

On Linux trusting is only partial: .NET's documentation says it sets up trust for the .NET tools (OpenSSL), not for browsers, which keep their own certificate stores and need manual steps that differ by distribution. After Trust Certificate the browser may keep warning on Linux; see [dotnet dev-certs](https://learn.microsoft.com/dotnet/core/tools/dotnet-dev-certs) and [Enforce HTTPS in ASP.NET Core](https://learn.microsoft.com/aspnet/core/security/enforcing-ssl).

## While debugging

Breakpoints, Variables, Watch, Call Stack and the Debug Console (Visual Studio's Immediate window) are VS Code's Run and Debug view (to hide its Start Debugging dropdown, which the startup project replaces, and the sections you don't use, see [Tidying up VS Code](tidying-up-vs-code.md)). Exception breakpoints are in its Breakpoints section and in the extension's [Exception Settings](#exception-settings) window ([Break on specific exceptions](#break-on-specific-exceptions)). Visual Studio's Diagnostic Tools and Edit and Continue are not available, and Hot Reload works only without the debugger ([Hot Reload](#hot-reload)).

### Exception Settings

Visual Studio's Exception Settings window, in an editor tab: **Ctrl+Alt+E**, **.NET: Exception Settings** in the command palette, or right-click in the Call Stack section while debugging a .NET program.

![The Exception Settings tab with Argument typed into Search: Common Language Runtime Exceptions shows a dash (some types checked), System.ArgumentException, System.ArgumentNullException (checked), System.ArgumentOutOfRangeException and System.ComponentModel.InvalidEnumArgumentException, each with Continue when unhandled in user code under Additional Actions; above them Show only checked, Add, Remove and Restore to Default](images/exception-settings.png)

- **Common Language Runtime Exceptions**: the .NET exception types Visual Studio lists (and some of ASP.NET Core and Entity Framework), each with a **Break When Thrown** checkbox: the debugger stops where the exception is thrown, even if it is caught. The first row sets every type at once; it shows a dash when only some types are checked.
- **Continue When Unhandled in User Code** (right-click a type, as in Visual Studio): the debugger does not stop when your code lets an exception of that type through to code that is not yours (for example a library or ASP.NET Core that catches it); without it, it stops there (user-unhandled).
  - The **Additional Actions** column shows *Continue when unhandled in user code* for those types, and the menu item is checked for them; choosing it again makes the type stop again.
  - Right-click the Common Language Runtime Exceptions row to set it for every type.
- **Search** filters the list by name; **Show only checked** leaves the types that stop the debugger.
- **Add** adds a type of your own (its full name, such as `MyApp.OrderNotFoundException`; nested types as `Outer+Inner`); as in Visual Studio it is checked for Break When Thrown. **Remove** (or the Delete key, or **Delete** in a row's context menu) removes the types you added.
- **Several rows at once:** clicking a checkbox of a selected row sets every selected row (Ctrl+click, Shift+click select several), and the context menu acts on every selected row too; Space toggles Break When Thrown of the focused row.
- **Restore to Default** clears every choice and the types you added, after asking.
- **By keyboard** the list is one Tab stop, a tree as in Visual Studio: Up/Down move, Right and Left open and close the category, Space ticks Break When Thrown, Delete removes added types, and typing the start of a name jumps to it ([Accessibility](accessibility.md#keyboard)).

The settings are kept per workspace and apply to the next debug session and to the ones running (no restart). An unhandled exception that ends the program always stops, whatever the window says.

**How it fits with the Breakpoints section.** Types you have not changed in the window follow the Breakpoints section's **All Exceptions** and **User-Unhandled Exceptions** filters (and their conditions, see below). A type you check or clear in the window wins over the filters.

- **With Microsoft's C# extension** User-Unhandled is ticked by default, so no type shows Continue when unhandled in user code until you change it.
- **With the Open VSX one** (netcoredbg) the filter is off by default, so every type shows it.

The window shows the filters as the last debug session got them; before the first session, as the debugger sets them by default. **Show the Breakpoints section** in the window opens it.

The extension sends the debugger its exception settings right after VS Code's own, so ticking a filter in the Breakpoints section does not undo the window: the window's choices are sent again after it. The Breakpoints section does not show the window's choices. Both debuggers take a list of types, or `!` and the types to skip, on both filters, the same as Edit Condition... below (measured with vsdbg and netcoredbg for All Exceptions and User-Unhandled Exceptions).

**While stopped on an exception**, right-click in the Call Stack section (or the command palette):

- **Break When This Exception Type Is Thrown**: checks the type's Break When Thrown, for example after it stopped as user-unhandled or unhandled. Offered when the type does not already break when thrown.
- **Don't Break on This Exception Type**: clears the type's Break When Thrown, or, when it stopped as user-unhandled, sets Continue When Unhandled in User Code. Not offered for an unhandled exception.

A type that is not in the list is added to it. When the window is open while the debugger is stopped on an exception, the type's row is selected.

The debugger's limits are the ones below. With Microsoft's debugger an exception thrown inside a library or .NET itself stops only with `"justMyCode": false`, even when its type is checked; netcoredbg stops on those whatever `justMyCode` says. Both debuggers behave the same for the window otherwise: unlike the Breakpoints section's Edit Condition..., the window works with netcoredbg too.

### Break on specific exceptions

Without the extension's window ([Exception Settings](#exception-settings)), VS Code's Breakpoints section covers the main uses of Visual Studio's Exception Settings window, stopping when one type of exception is thrown and ignoring one that is thrown all the time, with a condition on the **All Exceptions** filter:

1. Open the Run and Debug view (Ctrl+Shift+D) and its **Breakpoints** section. The exception filters are the rows above your breakpoints, with a checkbox each.
2. Right-click **All Exceptions** > **Edit Condition...**.
3. Type the condition (forms below) and press Enter. VS Code keeps the condition per workspace and sends it with every debug session.
4. Make sure **All Exceptions** is ticked.

The condition takes full type names, namespace included:

| Condition | Stops when |
|---|---|
| `System.InvalidOperationException` | an `InvalidOperationException` is thrown, nothing else |
| `MyApp.OrderNotFoundException, System.InvalidOperationException` | one of the listed types is thrown. Separate the names with commas: with Microsoft's debugger a list separated by spaces only (`A B`) is refused ("Syntax error in condition") and it then stops on every exception |
| `!System.Threading.Tasks.TaskCanceledException` | any exception is thrown except the listed types (a list may follow the `!`, comma-separated) |

The program also stops on an unhandled exception, whatever the condition says.

What the filters do depends on the C# extension's debugger:

| | Microsoft's C# extension (`ms-dotnettools.csharp`, debugger vsdbg) | Open VSX C# extension (`muhammad-sammy.csharp`, debugger netcoredbg) |
|---|---|---|
| Filters in the Breakpoints section | **All Exceptions**, **User-Unhandled Exceptions** | **all**, **user-unhandled** |
| On by default | User-Unhandled Exceptions (as in Visual Studio) | neither: an exception caught by library code (thrown from your lambda, swallowed by the library) does not stop |
| Edit Condition... | works on both filters | greyed out (see below) |
| `justMyCode` on (the default) | All Exceptions skips exceptions thrown inside libraries and the framework (code without symbols, or optimized) | no effect on **all**: exceptions thrown inside libraries and the runtime stop too |
| `"justMyCode": false` | All Exceptions stops on those too; User-Unhandled Exceptions no longer stops at all | **all** the same as with it on; **user-unhandled** no longer stops at all |

So to stop on a `FormatException` thrown inside a library (for example inside `int.Parse` called by a NuGet package), Microsoft's debugger needs `"justMyCode": false` as well as the condition.

**netcoredbg:** the debugger applies a condition it is sent (types or `!` types, separated by commas or spaces), but its filters don't tell VS Code that they take one, so VS Code greys out **Edit Condition...** and there is no way to type it.

Until netcoredbg announces it (listed under the roadmap's [upstream fixes](roadmap.md#upstream-fixes-we-can-contribute)), ticking **all** stops on every exception, including the ones thrown inside the runtime at start; tick **user-unhandled** for Visual Studio's default behaviour.

**Setting `justMyCode`:** the extension has no setting for it and does not write it. Add `"justMyCode": false` to the `Startup` configuration in `.vscode/launch.json` (or to any other configuration):

```jsonc
{
    "name": "Startup",
    "type": "coreclr",
    "request": "launch",
    // ... the rest as the extension wrote it ...
    "justMyCode": false
}
```

It stays when the extension writes `Startup` again: when you set the startup project, pick a launch profile or a framework, rename the startup project, or change `shinobi.debug.console`, `shinobi.build.maxCpuCount` or `shinobi.build.reuseNodes` (since version 1.4.0, see [Startup project](#startup-project)).

It is gone after a [startup profile](#startup-profiles-several-startup-projects) was active, which replaces `Startup`; in a startup profile, add it to the project entries (`<profile>: <project>`) instead, where it stays too.

Checked on 2026-12-17 with VS Code 1.145.2 and `ms-dotnettools.csharp` 11.15.9, and with Code - OSS 1.138.0 and `muhammad-sammy.csharp` 11.10.5, on a .NET 10 console app.

### Variable values in the editor

While the debugger is stopped in C# code, the editor shows the values of the method's local variables and parameters at the end of the lines up to the stopped line (`count = 42`, `name = "zebra"`), as Rider does, and updates them after each step. It works with both C# extensions, Microsoft's and the Open VSX one, without changing a setting:

![Stopped on the return of Quote.For in Shop.Api: the values show at the ends of the lines, net = 18.00 and quantity = 12 on line 11, off = 1.800 on line 12, total = 16.200 on line 13](images/inline-values.png)

```csharp
public static void Main(string[] args)        args = {string[0]}
{
    var count = 41;                            count = 41
    var name = "zebra";                        name = "zebra"
    count++;                                   count = 41      <- stopped here
```

The values are those of the stopped method only: variables declared further down, variables of a loop or block that has ended, and members (`this.count`, `order.Total`) are not shown; hover a member or open the Variables section for those.

- Turn it off with **`shinobi.debug.inlineValues`** (Options > Debugging > General > Show variable values in the editor). The C# extension's own behaviour is then back: none with Microsoft's; with the Open VSX one VS Code's own guess when `debug.inlineValues` is `on`.
- VS Code's **`debug.inlineValues`** set to `off` turns inline values off for every language, these included.

Selecting another frame in the Call Stack shows that frame's method with its values. Values come from the debugger's Locals as it formats them (`{string[0]}`, `Count = 3`), so they read like the Variables section.

**No values show** when:

- the setting or `debug.inlineValues: "off"` turned them off;
- the stopped code is not in a `.cs` file open in the editor (a `.razor` file has none);
- the debugger has no locals for the frame (optimized Release code, code without symbols);
- or the name is not a local or parameter.

Because it is a scan of the text, not the compiler, a value may be missing on unusual code (a local declared inside a deep expression); the Variables section always has them.

**Visual Studio** shows variable values mainly in DataTips when you hover and in the Locals window; VS Code has both (hover, the Variables section) with either C# extension. The values at the end of the lines are an addition on top, as VS Code shows them for other languages.

Why the extension does it: neither C# extension provides inline values. VS Code then guesses them by name only with `debug.inlineValues: "on"`, which works with the Open VSX extension's debugger (netcoredbg) but not with Microsoft's, whose debugger names variables with their type (`count [int]`), so VS Code's lookup by name finds none.

This extension names the variables itself (a scan of the method, not a compiler) and takes the values from the debugger. Checked in December 2026 with VS Code 1.150 and both extensions (`ms-dotnettools.csharp` 11.10.7, `muhammad-sammy.csharp` 11.10.5).
