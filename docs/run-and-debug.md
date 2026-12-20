# Run & Debug

## Startup project

Right-click a project > **Set as Startup Project**. It is offered on projects that can be started: console, desktop, web, worker and Aspire host projects, not class libraries or test projects. The startup project is shown in **bold**.

The status bar shows it too, at the left, like the start button of Visual Studio's toolbar: `▷ Shop.Web`, with the launch profile when the project has several (`▷ Shop.Web: https`), or the startup profile's name when [several projects start](#startup-profiles-several-startup-projects). Click it to choose another: the projects that can be started (the current one marked), **Launch Profile...** when the startup project has several, and **Startup Profile...** when the solution has `.slnLaunch` profiles. Without a startup project it says **Set Startup Project**; it is hidden when no solution is open or none of its projects can be started. To hide it, right-click the status bar and untick **Startup Project**.

![The startup project in the status bar (Shop.Web: http, at the left) and its picker: the projects that can start and Launch Profile...](images/startup-project.png)

Setting it writes two entries, keeping your other configurations and comments:
- a `Startup` configuration in `.vscode/launch.json` (the program, its working folder, the launch profile, the browser), and
- a `StartupPreBuild` task in `.vscode/tasks.json` that builds the project before each start.

The extension writes both again when the startup project, its launch profile or framework, the active configuration or a setting they use changes. It rewrites only the properties it writes itself (in `Startup`: `name`, `type`, `request`, `program`, `args`, `launchSettingsProfile`, `cwd`, `console`, `stopAtEntry`, `preLaunchTask`, `serverReadyAction`, and `env` for the `mono` debugger; in `StartupPreBuild`: `label`, `command`, `type`, `args`, `options`, `presentation`, `problemMatcher`), and removes one of them the new entry doesn't need (`args` once a launch profile is chosen). Properties you add yourself, such as `"justMyCode": false`, `symbolOptions`, `requireExactSource`, `env`, `logging`, `sourceFileMap` or a task's `dependsOn`, stay, comments included, as Visual Studio keeps its debugging options (since version 1.4.0; earlier versions wrote the whole entry again and dropped them). A change to one of the extension's own properties is undone by the next rewrite. The `Startup` configuration is removed while a [startup profile](#startup-profiles-several-startup-projects) is active and written anew when you go back to a single startup project, so what you added to it is gone then.

Commit them to give the team a default startup project, or add them to `.gitignore` to keep the choice personal (Visual Studio keeps it in `.vs/`, per user).

## Launch profiles

Profiles from `Properties/launchSettings.json` with `"commandName": "Project"` apply when the app starts: `applicationUrl`, `environmentVariables`, `commandLineArgs`. With `launchBrowser`, the browser opens at `launchUrl` once the app logs "Now listening on". Microsoft's C# extension reads the profile named in `launchSettingsProfile` itself; the Open VSX C# extension (`muhammad-sammy.csharp`, debugger netcoredbg) does not, so with it the extension puts the profile into the launch when it starts: `applicationUrl` as `ASPNETCORE_URLS`, the `environmentVariables`, and `commandLineArgs` when the configuration has no `args` of its own (its own `env` wins over the profile's).

- **Properties** (Alt+Enter) on a project, page **Debug**, edits the profiles as a form: add, rename, duplicate and delete them, and change their URLs, arguments and environment variables, keeping the file's comments and formatting. See [Project Properties](project-properties.md#debug-launch-profiles).
- **Open Launch Settings** on a project that can be started opens its `Properties/launchSettings.json`. A project without one gets it first, with the profiles `dotnet new` writes: `http` and `https` with free ports for web projects, one profile named after the project for the others. Visual Studio hides this file behind Properties > Debug > "Open debug launch profiles UI".
- **Set as Startup Project** asks for the profile when there are several.
- **Set Launch Profile...** on the startup project picks another one.
- Edits to `launchSettings.json` are picked up; a removed or renamed profile falls back to another.

IIS Express, Docker and similar profiles don't apply.

## Starting

| | |
|---|---|
| **F5** | Debugs the configuration selected in VS Code's Run and Debug view, the `Startup` configuration by default. Also ▷ in the Solution Explorer's toolbar |
| **Ctrl+F5** | Runs the startup project without the debugger. Also in the Solution Explorer's toolbar |
| **Debug > Start New Instance** | On any project that can be started: builds it and starts it in the debugger next to what already runs, without making it the startup project |
| **Debug > Start Without Debugging** | The same without the debugger |
| **Debug > Start with dotnet watch (Hot Reload)** | Runs the project with `dotnet watch`: code changes apply while it runs, see [Hot Reload](#hot-reload) |

**Where the console goes.** The program's input and output are in a VS Code terminal. The setting `shinobi.debug.console` (see [Settings](settings.md#run--debug)) switches that to `externalTerminal`, a console window of its own as in Visual Studio's console applications, or to `internalConsole`, the Debug Console (which has no input). It applies to the next start: the `Startup` configuration in `launch.json` is rewritten when you change it, and the startup profiles use it when they start; a configuration you wrote yourself keeps its own `console`. With Microsoft's C# extension, `externalTerminal` on Windows gives the program a console window of its own, and breakpoints and Stop work as usual. The Open VSX C# extension (`muhammad-sammy.csharp`, VSCodium and other editors) ignores `console`: its debugger, netcoredbg, always shows the output in the Debug Console, without input, whatever the setting says.

Start New Instance uses the project's first launch profile and newest framework; on the startup project, its chosen profile and framework. If the build fails, nothing starts.

## Startup profiles (several startup projects)

A startup profile starts several projects with one F5, like Visual Studio's "Multiple startup projects". Each project has an action: **Start** (with the debugger), **Start without debugging**, or none; they start in the profile's order.

Profiles use Visual Studio's own file (Visual Studio 2022 17.11 and later): `<Solution>.slnLaunch` next to the solution. Commit it and colleagues in Visual Studio and in VS Code share the same profiles. Profiles you keep for yourself go in `<Solution>.slnLaunch.user` (Visual Studio's name for its unshared file is not confirmed yet).

![Configure Startup Projects](images/startup-projects.gif)

### Configure Startup Projects

Right-click the solution > **Configure Startup Projects...** (also in the command palette) opens the tab, like Visual Studio's Solution Properties > Configure Startup Projects:

- **Single startup project** and a dropdown of the projects that can be started: the same as **Set as Startup Project**, applied when you pick one. Choosing the radio goes back to the single startup project.
- **Multiple startup projects** shows the profiles of the solution above a table with every project of the solution (default action None):
  - **Action**: None, Start or Start without debugging.
  - **Launch profile**: the profiles of the project's `launchSettings.json` that run the project; `(default)` leaves the choice to the extension (the first one).
  - **Order**: the arrows move a project up or down; projects start in the order of the table.
- Select a profile in the list to edit it, **New profile** starts one (named `Startup`, `Startup 2`, ...), **Delete** removes the selected one. A rename is a change of the **Profile name**.
- **Share profile** puts the profile into the `.slnLaunch` file next to the solution (for source control, Visual Studio reads it); unticked it goes to the `.slnLaunch.user` file. Changing the box moves the profile between the two files.
- **Apply** writes the file and makes the profile the one F5 starts. Nothing is saved before: "Unsaved changes" shows until you apply, and Apply stays disabled while the name is empty or another profile has it. If a profile file cannot be read (half edited, a merge conflict), the tab says so and writes nothing to it.

Keys of a profile that this extension does not know stay as they are when you apply.

**Select Startup Profile...** in the Solution Explorer toolbar's Debug dropdown and framework dropdown, the status bar's startup picker (there once a `.slnLaunch` file exists) or the command palette chooses what F5 starts: `Single: <project>` (the startup project) or a profile; profiles of the `.user` file are marked "user file". The active profile's name shows next to the view title instead of the framework (`Debug · Feature Profile`). **Set as Startup Project** on a project goes back to a single startup project. The choice is kept per workspace.

| | |
|---|---|
| **F5** | Builds the solution once, then starts every project of the profile: **Start** ones in the debugger, **Start without debugging** ones without it |
| **Ctrl+F5** | The same, every project without the debugger |
| **Stop** (Shift+F5, the toolbar) | Stops every project of the profile. A project that ends on its own leaves the others running |

Projects that are [unloaded](solution-explorer.md#unload-and-reload-projects) are left out of the build, so they are not started either; they start again once reloaded. The Run and Debug view lists one session per project. Each project uses its newest framework and the launch profile set in the file (`DebugTarget`), else its first one (the startup project keeps its own).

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

How it works: the profile is written to `.vscode/launch.json` as one configuration per project (named `<profile>: <project>`) and a compound named `Startup` that lists them, builds the solution first (`StartupPreBuild` in `tasks.json`) and stops them together (`stopAll`). The project configurations are hidden in the Run and Debug view (`"presentation": {"hidden": true}`) and the compound is listed first (`"order": 1`), so VS Code selects `Startup` and F5 builds before it starts the projects; a configuration selected there before, such as a project entry written by version 0.1.1, gives way to `Startup` once the profile is written again. It replaces the single `Startup` configuration while the profile is active, and is rewritten when the profile, the configuration or a launch profile changes. Limits:
- Projects the solution does not have are skipped, with a warning. Adding or removing a project in the solution file updates the launches.
- A failed build stops the start with VS Code's own prompt, as for a single startup project.
- A profile that starts no project makes F5 fall back to the next entry of the Run and Debug view; Ctrl+F5 says so.
- If the `.slnLaunch` file cannot be read (for example half edited), F5 keeps starting what it started before; if the file or the profile is gone (or Single is chosen), F5 starts the single startup project again. When no startup project was set before the profile, the first project of the solution that can be started becomes the startup project, and a message says so (Visual Studio takes the first project of the solution file).

## Debug / Release

The Debug dropdown (Solution Configuration) in the Solution Explorer's toolbar switches the solution configuration for builds, F5 and tests, with the configurations the solution file defines. The active configuration (and framework, or the [startup profile](#startup-profiles-several-startup-projects)) shows next to the view title and is kept per workspace.

Solutions with several platforms (Any CPU, x64) add **Select Solution Platform...** to that menu, and the view title shows both (`Debug | x64`). Which configuration and platform each project builds in, and whether it builds, is set in the [Configuration Manager](configuration-manager.md); F5 and the build before it use the project's mapped values.

**Select Framework** in the toolbar lists every target framework any project of the solution has (not only the startup project's) and picks one for the solution: F5 uses it when the startup project targets it (otherwise the startup project keeps its own); the Dependencies tree shows it for the projects that target it; and the C# language context of those projects' files follows, so `#if` regions, diagnostics and IntelliSense of a `net472;net10.0` library go by the framework you picked (it needs the C# extension's *Select project context*, which is switched for you: open files at once, other files as you open them). **Auto** leaves everything to the defaults. A project that does not target the chosen framework is not changed.

If no solution is open, **Select Framework** asks you to open one. If none of its projects specifies a target framework, the command explains why there are no choices.

The program path comes from MSBuild, so `OutputPath`, `AssemblyName` and the artifacts layout work.

## .NET Framework projects on Linux and macOS

**Start without debugging with the Open VSX C# extension** (`muhammad-sammy.csharp`, VSCodium, Cursor, Windsurf): its debugger, netcoredbg, ignores "without debugging" and would attach anyway. So Ctrl+F5, Start Without Debugging and the projects of a startup profile set to Start without debugging are started by the extension itself: the program runs without a debugger, with its launch profile's arguments, environment and URLs, its output goes to the Debug Console (the browser still opens when the app reports its URL), and Stop (Shift+F5, or stopping the startup profile) ends it. Console input does not reach such a program; for an app that reads from the keyboard use F5. With Microsoft's C# extension, its debugger runs without debugging itself.

SDK-style projects that target .NET Framework (`net48`, `net472`, ...) run and debug with Mono: install Mono (the `mono` command must work) and Microsoft's Mono Debug extension (`ms-vscode.mono-debug`). Microsoft archived Mono Debug and unpublished it from the VS Code Marketplace in November 2026; [Open VSX](https://open-vsx.org/extension/ms-vscode/mono-debug) still has its last version, 0.16.3, built from Microsoft's repository. When you press **Install ms-vscode.mono-debug** in the notification and installing by ID fails (Microsoft's VS Code; VSCodium installs it from Open VSX directly), the extension downloads that 0.16.3 `.vsix` from Open VSX, checks its SHA-256 against the one it knows, and installs it (since version 1.4.0); the start then goes on. Without a network connection, download the `.vsix` from the Open VSX page yourself and install it with **Extensions: Install from VSIX...**. The `Startup` configuration then has the type `mono` and points at the `.exe`; the launch profile's `commandLineArgs` and `environmentVariables` go into its `args` and `env` (Mono Debug does not read `launchSettings.json`, and has no `applicationUrl` or browser launch). Ctrl+F5, Start New Instance and Start Without Debugging tell what is missing before they start; with plain F5, VS Code reports the missing debug type. In a multi-targeted project (`net48;net10.0`) F5 picks the newest framework, Select Framework switches to `net48`; when the startup project's `TargetFrameworks` is edited, F5 follows without a reload (the framework chosen with Select Framework if the project still targets it, else the newest).

It is meant for console, worker and desktop-style programs. ASP.NET on .NET Framework (IIS Express) and old-style project files are not supported; on Windows, use Visual Studio for .NET Framework. Test projects of .NET Framework do run in the Test Explorer, see [Tests](tests.md).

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
- **In a configuration other than Debug** the command line also has `-property:EnableHotReloadInRuntimeConfigDevFile=true` ([#72](https://github.com/hempe/vscode-dot-studio/issues/72)). Without it `dotnet watch` of SDK 11.0.101 ends at once with "An unexpected error occurred: System.Collections.Generic.KeyNotFoundException: The given key '1021' was not present in the dictionary" (a bug in `dotnet watch`, [dotnet/sdk#57358](https://github.com/dotnet/sdk/issues/57358)), and VS Code closes the terminal with only "terminated with exit code: 1". The property is what Debug builds get by default; it leaves `<App>.runtimeconfig.dev.json` in `bin/<Configuration>`, which the next normal build removes and `dotnet publish` never takes. SDK 10 does not know it. Pinning an SDK 10 with a `global.json` avoids the bug as well.
- **No debugger.** Breakpoints do not hit in an app started this way.
- .NET Framework projects (`net48`, also with Mono) are not supported by `dotnet watch`: a message says so; use Start Without Debugging.
- The HTTPS development certificate is checked as with the other ways of starting (see below).

**The difference from Visual Studio:** Visual Studio applies code changes inside an F5 debug session (its debugger applies them: Edit and Continue). Here neither C# extension's debugger can, which is why the command names `dotnet watch`: the .NET runtime refuses changes while a debugger is attached. Use F5 to debug and **Start with dotnet watch (Hot Reload)** to change a running app; while you debug, restart with Ctrl+Shift+F5 to run changed code. What was tried (2026-12-15, SDK 10.0.114): with Microsoft's C# extension (`ms-dotnettools.csharp` 11.10.7, debugger vsdbg) or the Open VSX one (`muhammad-sammy.csharp`, debugger netcoredbg 3.2.0-1) attached to the app `dotnet watch` runs, the next edit fails with "Assembly updates cannot be applied while a debugger is attached." and "Further changes won't be applied to this process."; the app keeps the old code until it restarts. Breakpoints in the changed lines are not bound with vsdbg and stop in the old code with netcoredbg. Once `dotnet watch` has applied an edit, neither debugger can attach to that process until it restarts. Only Visual Studio and Microsoft's C# Dev Kit, which this extension does not use, make the debugger apply changes.

## HTTPS development certificate

ASP.NET Core's `https://localhost` needs the HTTPS development certificate, and the browser warns about it until the system trusts it. When a project starts with a launch profile that has an `https://` entry in its `applicationUrl` (F5, Ctrl+F5, Start New Instance, Start Without Debugging, Start with dotnet watch (Hot Reload), or a startup profile with such a project), the extension checks the certificate once per VS Code window with `dotnet dev-certs https --check-trust-machine-readable`.

![The HTTPS certificate notification](images/dev-cert.gif)

- The check runs next to the start and never delays it. A check that fails (no `dotnet`, no answer within 15 seconds) is only written to the log, nothing is shown.
- No valid certificate, or one that nothing trusts: a notification says so, with the buttons **Trust Certificate** (runs `dotnet dev-certs https --trust` in a terminal called "HTTPS certificate", which creates the certificate first when there is none; the next start checks again), **Not Now** (silent until the window is reloaded) and **Don't Ask Again** (stored in VS Code's global state; the command below still works).
- A trusted certificate, or one that is trusted by some stores only (what Linux reports), shows nothing. An expired certificate counts as none.
- **.NET: Trust HTTPS Development Certificate** in the command palette does the same on demand: it says "The HTTPS development certificate is trusted." when it is, and trusts otherwise.
- The setting `shinobi.debug.checkDevCertificate` (default on) switches the check on starts off.

On Windows and macOS `dotnet dev-certs https --trust` opens the system's own confirmation. On Linux trusting is only partial: .NET's documentation says it sets up trust for the .NET tools (OpenSSL), not for browsers, which keep their own certificate stores and need manual steps that differ by distribution. After Trust Certificate the browser may keep warning on Linux; see [dotnet dev-certs](https://learn.microsoft.com/dotnet/core/tools/dotnet-dev-certs) and [Enforce HTTPS in ASP.NET Core](https://learn.microsoft.com/aspnet/core/security/enforcing-ssl).

## While debugging

Breakpoints, Variables, Watch, Call Stack and the Debug Console (Visual Studio's Immediate window) are VS Code's Run and Debug view. Exception breakpoints are in its Breakpoints section. Visual Studio's Diagnostic Tools and Edit and Continue are not available, and Hot Reload works only without the debugger ([Hot Reload](#hot-reload)).
