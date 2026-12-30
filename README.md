<img src="icon.png" width="96" align="right" alt="Shinobi">

# Shinobi .NET Studio

**A Visual Studio-style workflow in VS Code, VSCodium, Cursor and Windsurf: a Visual Studio-style Solution Explorer, NuGet Package Manager, Error List, Test Explorer, project templates and Publish.**

For .NET developers who want to leave Visual Studio (and Windows) behind without relearning their daily work: a tree and context menus modelled on Visual Studio's, and Visual Studio's keys where they do not clash with VS Code's.

**Why:** free and MIT licensed, for any team size, and no C# Dev Kit needed.

- **C# Dev Kit:** [its license](https://aka.ms/vs/csdevkit/license) allows it only in Microsoft's VS Code (and vscode.dev and Codespaces). Organizations with more than 250 PCs or users or USD 1 million revenue need a Visual Studio subscription for it.
- **This extension:** runs in VS Code, VSCodium and Positron, and should run in the other editors that install extensions from Open VSX, such as Cursor and Windsurf\*. There a Solution Explorer, NuGet manager and Test Explorer need nothing but the open source C# extension.

<sub>\* Not tried past their login screens: both need an account. The extension loads in both (Cursor 3.29, Windsurf 3.12, November 2026). If you use one, an [issue](https://github.com/hempe/vscode-dot-studio/issues) saying what works is welcome.</sub>

**Website:** [hempe.github.io/vscode-dot-studio](https://hempe.github.io/vscode-dot-studio/): the features, how they compare with Visual Studio, and the checks behind each release.

## Install

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version-short/shinobi.dotnet-studio.svg)](https://marketplace.visualstudio.com/items?itemName=shinobi.dotnet-studio)
[![VS Code Marketplace installs](https://vsmarketplacebadges.dev/installs-short/shinobi.dotnet-studio.svg)](https://marketplace.visualstudio.com/items?itemName=shinobi.dotnet-studio)
[![Open VSX](https://img.shields.io/open-vsx/v/shinobi/dotnet-studio?label=Open%20VSX)](https://open-vsx.org/extension/shinobi/dotnet-studio)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/shinobi/dotnet-studio)](https://open-vsx.org/extension/shinobi/dotnet-studio)
[![License: MIT](https://img.shields.io/github/license/hempe/vscode-dot-studio)](LICENCE.md)

Install it from your editor's extension store:

- **VS Code:** search for "Shinobi" in the Extensions view (it is listed as *Solution Explorer & NuGet for .NET (Shinobi)*), or `code --install-extension shinobi.dotnet-studio`.
- **VSCodium and other Open VSX editors:** the same search, or `codium --install-extension shinobi.dotnet-studio`.

A C# extension is needed for editing and debugging, see [Requirements](#requirements).

![The Solution Explorer next to a C# file](docs/images/solution-explorer.gif)

## Features

Each feature below has its own documentation page, linked under it.

Some features build on [C# Solution Explorer](https://github.com/Jomblebee/csharp-solution-explorer) by jomblebee and [vscode-solution-explorer](https://github.com/fernandoescolar/vscode-solution-explorer) by Fernando Escolar (both MIT); see [Credits](docs/credits.md).

### Languages

The interface is localized in English, German, Spanish, Brazilian Portuguese and Simplified Chinese. It follows VS Code's display language, so nothing has to be configured: with a German, Spanish, Brazilian Portuguese or Chinese VS Code the commands, settings, views and messages are in that language, in Visual Studio's own words for it (Projektmappen-Explorer, Explorador de soluciones, Gerenciador de Soluções).

`package.nls.json` and `package.nls.<language>.json` hold the manifest strings, `l10n/bundle.l10n*.json` the messages and the webviews' strings. A new language is two files, see [CONTRIBUTING.md](CONTRIBUTING.md#translations).

### Solution Explorer

`.sln` and `.slnx` solutions as Visual Studio shows them:

- **The tree:** solution folders and items, projects with Dependencies, Visual Studio's file nesting (`Index.cshtml` › `Index.cshtml.cs`), web and test projects with their own icons, and your file icon theme. Errors and warnings show on files, folders and projects.
- **Commands:** set the startup project, rename, cut/copy/paste (projects into solution folders too), drag and drop, multi-select, Sync with Active Document, Preview Selected Items, Refresh, type to find.
- **Project items:** the tree shows the project's items. Show All Files greys out what a project does not contain, Exclude From Project and Include In Project take files and folders out and put them back, and linked files appear with a link badge.
- **Configurations:** **the tree follows the configuration** chosen in its toolbar. A file or package that a project has in one configuration only (Debug or Release, or one platform) shows when that configuration has it, as the build sees it.
- **F# projects:** show their files in **compile order**, with Visual Studio's **Move Up / Move Down** (Alt+Up / Alt+Down) and **Add Above / Add Below**.

**Unload Project** and **Reload Project** act on all selected projects, as in Visual Studio: an unloaded project is out of builds and IntelliSense while you refactor the rest.

**Solution filters** (`.slnf`) open with only their projects loaded. **Load Direct Dependencies** and **Load Entire Dependency Tree** load what a project needs, and **Save As Solution Filter...** saves the projects you have loaded as one.

![A solution filter open: "Contoso Shop (2 of 9 projects)" with the funnel, and the solution's menu with Show Unloaded Projects and Save As Solution Filter...](docs/images/solution-filter.png)

**Other MSBuild projects** the solution lists show too, with their files, and Build, Rebuild and Clean where `dotnet build` can build them: SQL database projects (`.sqlproj`), the JavaScript project of the React and Angular templates (`.esproj`), shared projects, Docker Compose and others.

![Other project types: a SQL database project (Db, database icon) and a JavaScript project (web.client, braces) open with their files, Docker Compose and a shared project with the plain project icon](docs/images/any-project-types.png)

No solution yet? Open a folder of projects, or double-click a `.csproj`, `.sln` or `.slnx`. Like Visual Studio, the projects open as a temporary solution, which asks where to save itself when you first change it.

![A folder of projects as a temporary solution, "Shop (not saved)", with Save Solution As... on its menu](docs/images/temporary-solution.png)

Right-click anything for Visual Studio's commands:

- Build, Rebuild, Clean
- the Add submenu with New Item... (Ctrl+Shift+A, also **on the solution and solution folders** for `.editorconfig`, `Directory.Build.props` and other solution items), Existing Item... (also **As Link**), Add Project Reference, **Add Assembly Reference** (a `.dll`)
- Manage NuGet Packages, **Manage User Secrets**, Open in Terminal, Edit Project File, and more

In VS Code's own Explorer, a `.sln`, `.slnx` or project file has **Open in Solution Explorer**, and a `.sln` opened in the editor is highlighted.

The Solution Explorer has its own icon in the activity bar. The setting `shinobi.solutionExplorer.location` moves it to the side bar on the right, as in Visual Studio, or into VS Code's Explorer, under the files.

![The context menu of a web project with its Add submenu open: New Item..., Existing Item..., Existing Item As Link..., New Scaffolded Item..., New Folder, New File, Service Reference... and .NET Aspire Orchestrator Support...](docs/images/context-menu.png)

[Solution Explorer](docs/solution-explorer.md) · [Context menus](docs/context-menus.md) · [Keyboard shortcuts](docs/keyboard-shortcuts.md)

### Project Properties

Right-click a project > **Properties** (Alt+Enter) for Visual Studio's project pages in a tab: Application, Build (with **pre-build and post-build events**), Package and Debug.

- Each value shows where it comes from (the project, a `Directory.Build.props`, the SDK's default).
- Inherited values can be overridden in the project, and declared ones cleared.
- The launch profiles of `launchSettings.json` are edited as a form.
- The project file is changed in place, keeping its formatting.

![The Build page of a project: Nullable set in the project, Language version inherited from Directory.Build.props](docs/images/project-properties.png)

[Project Properties](docs/project-properties.md)

### Dependencies, source generators and transitive packages

Packages expand into the packages they bring in, levels deep. Analyzers list the source generators of a project and the files they generated, which open read-only.

![Dependencies with a source generator's files and a package's dependencies](docs/images/dependencies.png)

### Error List

An Error List like Visual Studio's: a sortable, filterable table of errors, warnings and messages from builds and the language server, with column filters and links to each code's documentation.

It is live for open files, like Visual Studio's default: an error you fix there leaves the list at once. Ctrl+Shift+B builds the solution.

![The Error List with two warnings](docs/images/error-list.png)

[Error List](docs/error-list.md)

### Tests

xUnit, NUnit, MSTest and TUnit, on Microsoft.Testing.Platform or VSTest, in VS Code's Testing view. Run and debug single tests, classes or projects, from the editor gutter or with Run Tests / Debug Tests in the Solution Explorer. Failures show the message, expected and actual values, and the stack trace.

- **Run with Coverage** shows covered and missed lines with the collector your test project references (coverlet or Microsoft's, your `.runsettings` exclusions included), all target frameworks merged. Coverage written by your own script shows too.
- **Time left:** while tests run, the status bar shows the **time left** (`Tests: 48/120 · about 1 min left`), from how long the tests took last time.
- **Verbosity:** `shinobi.tests.verbosity` sets how much a run writes to Test Results, like `dotnet test --verbosity`.
- **No build needed:** the view follows edits of the test project files without a build (a framework taken out, a test package added).
- **Missing runtimes:** a target framework whose .NET runtime is missing says which one (`net9.0: the .NET 9.0 runtime is not installed`).

![Test results next to the tests](docs/images/tests.png)

![Run Tests with Coverage on a test project built for net8.0 and net10.0: the Test Coverage view lists Calculator.cs, the gutter marks the covered methods and the missed one; a build clears the coverage](docs/images/code-coverage.gif)

[Tests](docs/tests.md)

### NuGet Package Manager

Browse, Installed (with transitive packages), Updates and Consolidate, per project or for the whole solution.

- **Central Package Management:** works with `Directory.Packages.props`, overrides and global packages. Convert to Central Package Management... on the solution moves a solution's versions into `Directory.Packages.props`, after a preview. Move Shared Packages to Directory.Build.props... declares a package many projects reference (an analyzer, the test packages) once, for the folder they share.
- **Private feeds** work. When a token expires, it says which feed and where its credentials are, and takes a new one.
- **Update...** on a package in the Solution Explorer opens the manager right at it, as in Visual Studio; **Update to Latest Version** updates it in one step.
- **Add Package...** on a project's Packages node searches your feeds from a quick pick.
- **Block Updates** on a package writes its version as an exact one (`[4.1.0]`), which Visual Studio reads too: no more update offers for it, for the whole team.
- **Project files:** editing a `.csproj` or `Directory.Packages.props` by hand, package ids and versions complete from your feeds. An outdated version is underlined, with the newer one in its hover and a quick fix to the manager.

![The NuGet Package Manager](docs/images/nuget.gif)

![NuGet in a project file: Serilog 4.1.0 underlined, its hover with the newer version, Ctrl+Space lists the versions inside Version="", Ctrl+. > Update Serilog in NuGet Package Manager... opens the manager on Updates](docs/images/nuget-in-project-files.gif)

[NuGet](docs/nuget.md)

**Manage .NET Tools...** on the solution: the same tabs for dotnet tools, the repository's (its tool manifest) and your global ones. Install, update, uninstall, and restore a repository's tools when the solution opens. [.NET tools](docs/dotnet-tools.md)

### New projects and items

Add New Project and Add New Item wizards like Visual Studio's, with every `dotnet new` template and its settings. In an empty folder, Create New Project starts a solution.

![Choosing a template](docs/images/new-project.gif)

**Add > New Scaffolded Item...** on web projects, as in Visual Studio: MVC and API controllers, Razor Pages (also the Entity Framework CRUD pages for a model and DbContext of your projects) and Identity. They are generated by `dotnet aspnet-codegenerator` (installed after asking, with the packages the project needs).

![Add New Scaffolded Item, Razor Pages using Entity Framework (CRUD): Model class Customer, DbContext class ShopDbContext, Database provider SQLite](docs/images/scaffolding.png)

[Templates](docs/templates.md) · [Scaffolding](docs/scaffolding.md)

### Run & Debug

Start and debug projects as in Visual Studio:

- **Set as Startup Project** with its launch profiles. The status bar shows it with its launch profile, like the start button of Visual Studio's toolbar; a click picks another.
- **Open Launch Settings** creates `launchSettings.json` when there is none.
- **F5, Ctrl+F5, Debug > Start New Instance, Debug/Release.** The browser opens when the web app is ready.

**.NET Aspire:** F5 on the AppHost opens the dashboard logged in. With Microsoft's Aspire extension next to Microsoft's C# extension, breakpoints hit in every service the AppHost starts. An AppHost that needs the Aspire CLI says so, with the install command. Right-click a web or worker project > Add > .NET Aspire Orchestrator Support... creates the AppHost and ServiceDefaults and wires the project in, as in Visual Studio.

**Several startup projects** work like Visual Studio's "Multiple startup projects":

1. Right-click the solution > Configure Startup Projects....
2. Choose which projects start (with or without the debugger), their launch profile and order.
3. F5 starts them all.

The profiles are stored in a `.slnLaunch` file next to the solution, the one Visual Studio reads, so a team shares them.

![Configure Startup Projects](docs/images/startup-projects.gif)

**Blazor WebAssembly** as in Visual Studio: F5 on a standalone WebAssembly app or on a Blazor Web App's server opens a Chromium-based browser (Edge, Chrome, Brave, ...). Breakpoints in the `.razor` and `.cs` code that runs in the browser hit, with either C# extension.

A single `.cs` file with no project (.NET 10's `dotnet run app.cs`): F5 in its editor debugs it, Ctrl+F5 runs it, with or without a solution open ([how](docs/run-and-debug.md#a-single-cs-file-file-based-apps)).

**While stopped,** the values of the method's local variables show at the end of the lines (`count = 42`), with both C# extensions. To stop on one exception type only, VS Code's Breakpoints section takes a condition on All Exceptions ([how](docs/run-and-debug.md#break-on-specific-exceptions)).

**Attach to Process** (command palette) lists the running .NET programs with their project and ports and attaches the debugger to the one you pick.

![Attach to Process](docs/images/attach-to-process.gif)

**HTTPS:** starting a project with an `https://` launch profile checks once whether the HTTPS development certificate is trusted and offers to trust it (also in the command palette: Trust HTTPS Development Certificate).

![HTTPS development certificate](docs/images/dev-cert.gif)

**Hot Reload:** Debug > Start with dotnet watch (Hot Reload) runs a project under `dotnet watch`, and saved code changes apply to the running app. There is no debugger in it, so breakpoints do not stop. A debug session (F5) does not apply changes, because the .NET runtime refuses them while a debugger is attached; restart it with Ctrl+Shift+F5.

![Start with dotnet watch (Hot Reload)](docs/images/hot-reload.gif)

[Run & Debug](docs/run-and-debug.md)

### Configuration Manager

A Configuration Manager like Visual Studio's (Build > Configuration Manager); right-click the solution > Configuration Manager.... The changes go straight into the `.sln` or `.slnx`. In it you:

- add, rename and remove the solution's configurations and platforms (Debug/Release, Any CPU/x64)
- pick the active pair
- set per project which configuration and platform it builds in and whether it builds at all

![The Configuration Manager](docs/images/configuration-manager.gif)

[Configuration Manager](docs/configuration-manager.md)

### Code Cleanup

Code Cleanup like Visual Studio's (Analyze > Code Cleanup): formatting, unused usings and the code style fixes your `.editorconfig` asks for. It runs on a file, folder, project or the whole solution, with progress and Cancel.

Right-click a node > Code Cleanup, or press Ctrl+K, Ctrl+E in a C# file. It runs `dotnet format`, so the result matches your pipeline.

![Code Cleanup of a project](docs/images/code-cleanup.gif)

[Code Cleanup](docs/code-cleanup.md)

### Sync Namespaces

Sync Namespaces like Visual Studio's: right-click a project or folder > Sync Namespaces changes the namespaces of its C# files to match the root namespace and the folders. The C# language server updates the references in other files.

It asks first, shows progress with Cancel and ends with a summary. Needs a C# extension.

![Sync Namespaces of a project](docs/images/sync-namespaces.gif)

[Sync Namespaces](docs/sync-namespaces.md)

### Remove Unused References

Remove Unused References like Visual Studio's: right-click a project or its Dependencies > Remove Unused References... lists the package and project references its code does not use, each with Remove or Keep, and Apply takes the chosen ones out of the project file. Analyzers, test runners and other packages the build needs start with Keep and say why. Needs a C# extension and a restored project.

[Remove Unused References](docs/remove-unused-references.md)

### Publish

A Publish tab like Visual Studio's, with the same `.pubxml` profiles: teammates on Visual Studio see the same ones, and the Azure profiles they made publish here. It publishes to:

- **a folder**
- **a container registry:** the image built by the .NET SDK, no Dockerfile; pushed, loaded into Docker or Podman, or saved as a `.tar.gz`
- **Azure App Service:** an existing Windows or Linux app, signed in with VS Code's Microsoft account or the Azure CLI, zip deploy

![The Publish tab](docs/images/publish.png)

[Publish](docs/publish.md)

### Entity Framework

Projects that reference Entity Framework Core or Entity Framework 6 get an **Entity Framework** submenu with the migration commands of Visual Studio's Package Manager Console.

Each command opens a form with its parameters (startup project, DbContext project, DbContext, connection string and the command's own), prefilled with the values used last, and the command line it runs:

- Add Migration...
- **Update Database...** (to the last or a picked migration, also back to an earlier one, asking first)
- **Generate SQL Script...** (From and To migrations, idempotent or not; the script opens in an unsaved SQL editor)
- Remove Last Migration...
- **List Migrations...** (which are pending)
- **Bundle Migrations...** (an `efbundle` executable for deployments)
- **Optimize DbContext...** (the compiled model)
- **Drop Database...** (the question names the database)

EF Core runs with `dotnet ef`; a missing one is installed in the version of the project's EF Core, after asking. EF6 projects (SDK-style) run the `ef6` of the EntityFramework package, with **Enable Migrations...** too.

Database-first like EF Core Power Tools: **Reverse Engineer...** on any C# project is a wizard for the connection (SQL Server, SQLite, PostgreSQL), the tables, views, stored procedures and functions, and Power Tools' options. It generates the DbContext and entity classes with Power Tools' own engine (`efcpt`).

The choices are kept in Power Tools' `efpt.config.json`, so Visual Studio and VS Code users share one configuration; **Refresh from Database** generates the code again.

![Add Migration... opens its form; the migration name goes into the command line, Run scaffolds the migration in the terminal and its files appear in the tree](docs/images/entity-framework.gif)

[Entity Framework](docs/entity-framework.md)

### Resource editor (.resx)

A `.resx` opens as a table, like Visual Studio's Resource Explorer: name, neutral value, a column per culture file (`Strings.de.resx`, `Strings.fr.resx`) and comment.

Add, rename (in every culture file), remove and edit in place; missing translations are marked, with a filter for them. The XML keeps everything else as it was, and undo, save and Open XML work as in a text editor.

![Labels.resx in the resource editor: Name, Neutral value, a "de German" column for Labels.de.resx and Comment; SoldOut has no German value and is marked "No value", the toolbar counts 6 resources and 1 with missing translations](docs/images/resx-editor.png)

[Resource editor](docs/resx-editor.md)

### EditorConfig designer

An `.editorconfig` opens in Visual Studio's designer: the tabs Whitespace, Code Style, Naming Style and Analyzers, each option with a drop-down for its value and severity and the file it comes from. Changes go into the file where Visual Studio writes them; comments and everything else stay.

[EditorConfig designer](docs/editorconfig-designer.md)

### .http files and Endpoints Explorer

Send the requests of a `.http` file with the **Send request** link above each one; the response (status, headers, body, time) opens beside the editor. No other extension needed.

The format is Visual Studio's: `@variables`, environments in `http-client.env.json` (chosen in the status bar) and `.user` files, named requests and their responses in later requests, `{{$guid}}`, `{{$datetime}}` and the other functions.

**Endpoints Explorer** lists the minimal API and controller endpoints of your web projects; **Generate Request** writes one into the project's `.http` file.

![Shop.Api.http with a Send request link above each request; the response to GET /api/products/Apples (200 OK, headers, JSON body) in a tab beside it; Endpoints Explorer below the Solution Explorer lists Shop.Api's four endpoints](docs/images/http-files.png)

[.http files and Endpoints Explorer](docs/http-files.md)

### Connected Services

Add, update and remove service references, with Visual Studio's dialog (namespace, class name, options):

- **WCF/SOAP** service references, compatible with the ones Visual Studio made
- **gRPC** references from `.proto` files or URLs (client, server or both, with the packages)
- **OpenAPI** references from a URL or file, with NSwag generating the client at build

[Connected Services](docs/connected-services.md)

### Refactorings

The Visual Studio and Rider refactorings the C# language server lacks, in the same Ctrl+. menu: Extract Interface (choose members), Extract Members to Partial Class, Extract Superclass, Extract Class, Pull Members Up, Push Members Down, Use Base Type Where Possible, Convert Abstract Class ↔ Interface, Move Type to Namespace, Change Signature, and Extract Method / Local Function checked by the compiler.

Choices are asked in a form in the editor area; Esc or Cancel changes nothing, and every result is compiled before it is applied. A refactoring you never use can be hidden with the setting `shinobi.refactorings.disabled`.

**Generate TypeScript Interface** (right-click in a C# file or on a `.cs` file in the Solution Explorer) writes the TypeScript of the selected types and every type they use, as System.Text.Json writes them as JSON: the naming policy (camelCase in ASP.NET Core), `[JsonPropertyName]`, `[JsonIgnore]`, nullable types, `readonly`, enums as numbers or strings, generics, inheritance; to the clipboard or a new editor.

![Change Signature: swapping two parameters, the call follows](docs/images/change-signature.gif)

[Enhanced refactorings](docs/enhanced-refactorings.md)

## Requirements

What the extension needs to run:

- VS Code 1.106 or later, or VSCodium, Positron or another Open VSX editor (Cursor and Windsurf should work, see above; [which editors and C# extensions are tested](docs/README.md#tested-systems))
- The .NET SDK 8.0 or later; `.slnx` solutions need 9.0.200 or later
- Linux, Windows and macOS: the unit tests run on all three; the checks in the real VS Code all run on Linux and Windows, and on macOS (Apple silicon) a set for what differs there: keys, paths, the keychain, the debugger ([which ones](docs/README.md#tested-systems)). macOS: Tested too, but not on every release. Last full run: none yet. Known there, not yet tried on a real Mac: the Open VSX C# extension's debugger may start nothing ([#192](https://github.com/hempe/vscode-dot-studio/issues/192)), and breakpoints may not be hit after Attach to Process and in Debug Test ([#196](https://github.com/hempe/vscode-dot-studio/issues/196)).
- A C# extension, for editing C# and debugging:
  - in VS Code: [C#](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) (`ms-dotnettools.csharp`)
  - in VSCodium, Cursor, Windsurf and other Open VSX editors: [its open source fork](https://open-vsx.org/extension/muhammad-sammy/csharp) (`muhammad-sammy.csharp`, with the netcoredbg debugger). The license of Microsoft's C# extension and its debugger allows them only in Visual Studio Code and Visual Studio.
  - C# Dev Kit isn't needed.

## Getting started

Three steps to the first run:

1. Open a folder that contains a `.sln` or `.slnx` file (at the top or a few folders down). The **Solution Explorer** appears in the activity bar (Ctrl+Alt+L).
2. Right-click a web or console project > **Set as Startup Project**, then press **F5**.
3. No solution yet? Run **.NET: Create New Project...** from the command palette.

More: [Getting started](docs/README.md#getting-started) · [Troubleshooting](docs/troubleshooting.md)

## Coming from Visual Studio

Most things are where you expect them. The differences, in short:
- the C# editing and the debugger come from the C# extension;
- the startup project is stored in `.vscode/launch.json`;
- errors and generated code are as of the last build.

[Coming from Visual Studio](docs/coming-from-visual-studio.md) says where Visual Studio's menus, windows and keys are here; the [Visual Studio comparison](docs/visual-studio-comparison.md) lists, feature by feature, what is supported, what works differently and what is not planned.

## Settings

File nesting, Track Active Item, where the Solution Explorer sits, which diagnostics show, test discovery and more: [Settings](docs/settings.md).

**.NET: Options...** shows them on Visual Studio's Tools > Options pages (Projects and Solutions, NuGet Package Manager, Test, ...), with where each value comes from and User or Workspace as the place to write.

![The Options tab on Projects and Solutions > General: Preview Selected Items unchecked in the user settings (the User badge), the other options at their defaults](docs/images/options.png)

## Privacy

The extension sends no telemetry and has no server of its own. Everything not listed below runs the `dotnet` command on your machine; the .NET SDK has its own telemetry settings (`DOTNET_CLI_TELEMETRY_OPTOUT`).

A feed token you enter in VS Code (**Enter New Token...**) is kept in VS Code's Secret Storage, which is the system's keychain, not in a file. While VS Code runs it is in the environment of the `dotnet` processes, terminals and tasks VS Code starts (as `NuGetPackageSourceCredentials_<source name>`), never in a log.

What uses the network:

- **NuGet Package Manager:** talks to the package sources NuGet would use (those in your `NuGet.Config` files: nuget.org by default, and private feeds with the credentials you configured there or a credential provider gives, never in clear over `http://` to another machine; no other source) to search, show details and update packages. As in NuGet, a feed's credentials go to the URLs its service index names. The same sources answer the completion of packages and the newer versions in project files. A package's icon and README come from the source it was found on, never from nuget.org for a private feed's package.
- **gRPC and OpenAPI references:** download `.proto` files and OpenAPI documents from the URL you enter, and look up package versions in the same sources.
- **The .NET Tools tab** asks the same sources for tools.
- **`.http` files:** sending a request sends it where the file says.
- **Publish** to Azure App Service talks to Azure (Azure Resource Manager and the app's deploy host), signed in with VS Code's Microsoft account or the Azure CLI, only when you pick Azure or publish an Azure profile.
- **Entity Framework** commands connect to the database in the connection string you give them.
- **Install ms-vscode.mono-debug,** when installing it by its ID fails, downloads that extension's `.vsix` from open-vsx.org (a pinned version, checked against its SHA-256).
- **.NET Framework tests:** the first test run under Mono downloads Microsoft's test platform package through `dotnet restore`.
- **Report Issue...** sends nothing itself: it opens a new GitHub issue in your browser with the text you reviewed.

Once you have used it for a while (not before 14 days, and on 5 different days), it asks whether you would write a review in your editor's store. **Later** asks once more 60 days later at the earliest, **Don't Ask Again** ends it. The count stays on your machine.

Every request, the tools it runs and the licences of the third-party code in the package: [Privacy and licences](docs/privacy.md).

## Issues and development

Found a bug? Run **.NET: Report Issue...**: it fills a new GitHub issue with the versions, the .NET SDKs and the log, and shows you the text before anything is sent ([Report Issue](docs/troubleshooting.md#report-issue)). Miss something from Visual Studio? Open a [feature request](https://github.com/hempe/vscode-dot-studio/issues/new?template=feature_request.md). Questions go to [Discussions](https://github.com/hempe/vscode-dot-studio/discussions). [Troubleshooting](docs/troubleshooting.md) lists known limitations. To build, run or change the extension, see [DEVELOPER.md](DEVELOPER.md).

## License

[MIT](LICENCE.md)

Shinobi .NET Studio is an independent project. It is not affiliated with, endorsed by or sponsored by Microsoft. Visual Studio, Visual Studio Code and .NET are trademarks of Microsoft Corporation, mentioned here only to say what this extension is modelled on.
