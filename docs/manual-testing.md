# Manual Testing in VS Code

What still needs a person in VS Code itself: everything else is run by the unit tests and by the Playwright checks in `scripts/spikes/playwright` (its README lists what each covers). An entry a check takes over, or that a person has confirmed, is deleted from this list, not ticked. Start the extension with F5 from this repository; `.vscode/launch.json` (not committed) opens a test solution.

`BasicsTestProject` (Solution Explorer basics, see its README) is opened by "Run Extension"; `ApiDotNetTestProject`, opened by "Run Extension (ApiDotNetTestProject)", has an ASP.NET Core API with launch profiles (`Api`), a library (`Shared`), an xUnit v3 test project (`Shared.Tests`) and a console app with a WSDL for service references (`SoapClient`, `wsdl/CardOperations.wsdl`).

## Bug fixes to confirm
- [ ] Install Mono Debug in Microsoft's VS Code ([#60](https://github.com/hempe/vscode-dot-studio/issues/60)), Linux or macOS with Mono, Mono Debug not installed: Ctrl+F5 on a `net48` project offers **Install ms-vscode.mono-debug**; pressing it shows "Downloading Mono Debug 0.16.3 from Open VSX...", then Mono Debug 0.16.3 is in the Extensions view and the program starts without another Ctrl+F5 (unit tests cover the download, checksum and error paths with VS Code's install command mocked; `check-net-framework-mono.mjs` installs it with `ci-install-csharp.mjs`, not with the button)

## Really needs manual testing

What the Playwright checks cannot do or that makes no sense to automate.

### Left over from entries that are otherwise automated

- [ ] Drag & drop of solution nodes in Visual Studio: after the moves of `check-drag-drop-solution-nodes.mjs` (a project into a solution folder, a solution folder with projects to the root, a solution item into another folder), Visual Studio 2022 opens the `.sln`, and 17.13+ the `.slnx`, with the same tree. Needs Windows and Visual Studio; the moves, the file diffs and `dotnet build` of the `.slnx` are automated
- [ ] Solution Explorer hover: leaving the tree onto another webview (a Welcome tab; under Playwright the highlight stayed), and a large solution not feeling slower

- [ ] Scaffolding (1.5) on Windows, and against Visual Studio: `check-scaffolding.mjs` runs every scaffolder through the wizard on Linux (files, folders, namespaces, the questions, `dotnet build`); on Windows check the same (the generator's `-outDir` and `-namespace` with a folder below the project, `Pages/Products`), and that the files match what Visual Studio's New Scaffolded Item writes for the same model and folder. Not in the script: a new DbContext with PostgreSQL or SQL Server, a `net8.0` web project (no .NET 8 runtime on the test machine: `CodeGeneration.Design` 8.x with the 10.0 generator is unverified)
- [ ] The scaffolders of 1.7 (Razor View, API with read/write endpoints, Razor Component) against Visual Studio: `check-scaffolding-more.mjs` runs each through the wizard on Linux; compare with Visual Studio's New Scaffolded Item for the same model and folder: the names and fields of its dialogs (Razor View's template list, the endpoint class, Enable OpenAPI), where Visual Studio puts Razor Components using Entity Framework when another folder than `Components/Pages` is right-clicked (here: `<folder>/<Model>Pages`), and whether it offers Razor View in a project without MVC
- [ ] Manage .NET Tools (1.5) on Windows: `check-dotnet-tools.mjs` passes on Linux; on Windows check that a global install shows under Installed (the `dotnet tool list -g` output), that a fresh clone with a tool manifest gets the Restore Tools message (the tool cache under `%USERPROFILE%\.dotnet\toolResolverCache`) and none once restored, and Entity Framework's Install for this Repository on a project without a manifest

### Needs the debugger, a running app or terminals

- [ ] .NET Aspire (1.5): `check-aspire.mjs` (self-contained since 2026-12-19: it installs the templates and the Aspire CLI into its work folder; the `ms-aspire` and `ms-nocli` variants are local only) passed 2026-12-17 on Linux in three variants: the Open VSX C# extension in Code - OSS (coreclr: the AppHost's breakpoint hits, the dashboard opens with its token on F5 and Ctrl+F5, the services run without the debugger, Stop ends everything), Microsoft's C# and Aspire extensions in VS Code 1.151 (`aspire` configuration: breakpoints hit in AppHost.cs and in ApiService, the dashboard opens with its token, Stop ends everything in 2 s), Microsoft's C# extension without the Aspire CLI (the ASPIRE009 warning with the install command on Set as Startup Project and after F5's failed build, the Aspire extension suggested). Still by hand: Windows (the `irm ... | iex` command, F5 with the Aspire extension), Install in the suggestion switching `Startup` to `aspire` without a reload, Don't Ask Again across a reload, Add > New Project... listing the Aspire templates after `dotnet new install Aspire.ProjectTemplates`
- [ ] .NET Framework with Mono on Linux, the Ctrl+F5 key on a real desktop: it did nothing on one Linux setup while the button worked (`inDebugMode`, or the desktop taking the key? Developer: Toggle Keyboard Shortcuts Troubleshooting). Under Xvfb `check-net-framework-mono.mjs` presses Ctrl+F5 and the net48 program starts under Mono without a debugger, so only a person's desktop can show it
- [ ] HTTPS development certificate on Windows: Trust Certificate raises Windows' own security prompt (a person answers it); afterwards the next F5 shows nothing. The rest (the notification and its buttons, the start not waiting, once per window with Ctrl+F5 and Start New Instance, Not Now, Don't Ask Again, the setting, no `dotnet`) is in `check-dev-cert.mjs`, written to run on the Windows runner (it needs a runner without a trusted certificate; not run on Windows yet, passed on Linux 2026-12-18)

### Project Properties

What `check-project-properties.mjs` and `check-project-properties-more.mjs` leave out (they open the tab from the in-page context menu, with Alt+Enter and from the palette):

- [ ] The pages in a light and a high-contrast theme
- [ ] The file names of inherited values (`Directory.Build.props`, `Directory.Build.targets`) and their tooltips show the right paths on macOS and Windows, and a click opens the file at the line
- [ ] `docs/images/project-properties.png` matches what the extension shows (Build page, an inherited Language version)

### File Properties (1.7)

What `check-file-properties.mjs` leaves to a person (it covers the menu entry, F4 and Alt+Enter, Copy to Output Directory on a globbed, an explicitly included and a linked file, `appsettings.json` set to Do not copy, Build Action Compile -> None -> Compile, Custom Tool Namespace, the open unsaved project file, and `dotnet build` copying as set):

- [ ] Build Action on a file with its own `Include` and metadata (the item is renamed in place, the metadata kept)
- [ ] Custom Tool on a `.resx` file (`ResXFileCodeGenerator`)
- [ ] A conditioned value; an excluded file; a multi-targeted project; WPF/MAUI Build Actions in the list
- [ ] The tab in Chinese, and in a light and a high-contrast theme

### Needs another operating system

- [ ] Report Issue of the warning "The refactorings of Shinobi .NET Studio cannot run in the language server of ..." on Windows: `check-refactorings-unavailable.mjs` takes the URL from VS Code's main process (no browser) on every system, but has passed only on Linux so far; it needs a run of the Windows job of the Playwright workflow
- [ ] Attach to Process on Windows: run `check-attach.mjs` on the Windows runner (written for it: the list through PowerShell with the apphost `Shop.Web.exe` and `dotnet Shop.Web.dll`, the ports from `netstat` in the labels, attach and the breakpoint, no MSBuild, compiler or language server process; passed on Linux 2026-12-18, not run on Windows yet); delete this entry when it passes there
- [ ] Renaming a file in the tree with a Swiss/German keyboard (Windows AltGr, macOS Option): `@ # [ ] { } \ | ~` can be typed (needs the real keyboard layout; the other review fixes of the webviews are automated in `check-review-fixes-webviews.mjs` and `check-tree-icons.mjs`)
- [ ] Attach to Process on macOS: processes and ports (`lsof`) are listed and the attach works
- [ ] Blazor WebAssembly on macOS with Microsoft's C# extension and a .NET 11 standalone app ([#80](https://github.com/hempe/vscode-dot-studio/issues/80)): after F5 and Stop the app's port is free (Activity Monitor: no `blazor-gateway` left), so a second F5 starts it again (Linux is covered by `check-blazor-wasm-debug.mjs`)
- [ ] HTTPS development certificate on macOS: Trust Certificate triggers the keychain prompt; afterwards no notification
- [ ] Start with dotnet watch (Hot Reload) on Windows: `check-dotnet-watch.mjs` runs on the Windows runner (closing the terminal must end `dotnet watch` and `Shop.Web.exe`, read from `Win32_Process`; Windows has no process groups, so this is what Linux cannot show); delete this entry once it passed there
- [ ] Blazor WebAssembly debugging on Windows and macOS (1.5): `check-blazor-wasm-debug.mjs` passed on Linux with Brave and is written for Edge on the Windows runner (not run there yet; delete that half once it passes). On macOS: Edge or Chrome in `/Applications` is found, F5 on the standalone app and on the Blazor Web App's server opens it and a breakpoint in `Counter.razor` hits; the Open VSX C# extension too
- [ ] Drag & drop copy key on macOS (optional): Ctrl, Cmd and Option each turn the drop into a copy

- [ ] Double-click a `.slnx`, a `.sln` and a `.csproj` in the file manager (after the file association of [Solution Explorer](solution-explorer.md#opening-a-solution-or-project-file)), on Windows and macOS, and in VSCodium: the window opens on the file's folder with that solution, or the project alone as "(not saved)"; also with VS Code already running (a new window)
### Needs other editors

- [ ] Cursor and Windsurf (the README says they should work; both need an account, so only someone with one can check; on 2026-11-10 the extension loaded behind their login screens, Cursor 3.29.15 and Windsurf 3.12.43, which now calls itself Devin; the same Open VSX setup without a login is automated in VSCodium, see `check-vscodium.mjs` above, so what stays here is these two editors themselves): the extension installs from their extension view (Open VSX), with `muhammad-sammy.csharp` the Solution Explorer opens BasicsTestProject, the NuGet manager installs a package, the Test Explorer runs a test, F5 debugs Shop.Web and a refactoring of Ctrl+. (Extract interface (choose members)...) works; the missing-C#-extension warning names the right extension
- [ ] Positron (a keyword in `package.json`): the same, or drop the keyword (not automated: Positron's GitHub releases carry no download, its installers come from posit.co)

### Needs a JetBrains account (ReSharper for VS Code)

- [ ] ReSharper for VS Code set up (region, the JetBrains User Agreement, a licence or the free non-commercial one; a check must not accept the agreement, so `check-resharper.mjs` covers only what works before that, see [Troubleshooting](troubleshooting.md#using-with-resharper-for-vs-code)). With Microsoft's C# extension on: F5 still debugs with vsdbg after a few restarts (both extensions register a `coreclr` debugger at startup and only the first one counts: whether the C# extension's activation can lose that race and then fails), Debug Tests stops at a breakpoint, a refactoring of Ctrl+. works, and how much the completion, Ctrl+. and the Error List show twice. With the C# extension turned off: F5, Ctrl+F5 and Debug Tests on Shop.Web with ReSharper's debugger (the launch profile's URL and environment, `console`, Ctrl+F5 without a debugger attached), the Error List for an open file with an error fixed before the next build, and the two Solution Explorers and Test Explorers side by side (whether a hint is worth adding)

### Needs Visual Studio 2022

- [ ] Configure Service Reference (1.7): a reference configured here (another address, namespace, Internal, synchronous operations, message contracts, `List`1` and `Hashtable`, reuse in a selected project reference) opens in Visual Studio's Configure WCF Web Service Reference with the same choices, and Visual Studio's Update keeps them; the other way round, a reference Visual Studio configured (reuse in specified assemblies) shows its choices and checked references here. Also: whether Visual Studio generates with the collection types outside the core library (`ObservableCollection`1`, `BindingList`1`, the `System.Collections.Specialized` dictionaries; `dotnet-svcutil` 8.0.0 cannot, so our lists leave them out, see the roadmap's Upstream fixes), and whether its Specified list writes a project reference as its built assembly (`...\bin\Debug\<tfm>\Contracts.dll`, as Visual Studio-made files on GitHub have it) and packages as `Id, {Id, Version}`
- [ ] Container publish against Visual Studio 2022/2026 (1.5): a profile made by the Publish tab (`localhost_5000.pubxml`, `RegistryUrl`, `PublishImageTag`, `_TargetId` `NetSdkCustomContainerRegistry`) opens in Visual Studio as Docker Container Registry > Other with registry and tag filled in, and Visual Studio publishes it; which `ContainerPublishMethod` (if any) Visual Studio writes for the *Docker Desktop* (Dockerfile) container build (the tab refuses any value other than `NetSdk`)
- [ ] Container publish to Docker Hub with SDK 8 and 10: whether a push to `registry.hub.docker.com` (the host Visual Studio writes) works after `docker login`, or needs `docker.io`; and a push to Azure Container Registry after `az acr login -n <name>` (the failed-push hint names it)
- [ ] Container publish with Podman only (no Docker): an empty registry loads the image into Podman; `podman login` credentials are used for a push; on Windows, where `podman login` writes and whether the SDK finds it
- [ ] Other project types (1.3.0) from a real solution made in Visual Studio: a `.sqlproj` of the SSDT kind (not SDK-style: its build needs Visual Studio's targets, the tree shows its folder's files and says so), a `.vcxproj` and a `.wixproj`; on Windows with Visual Studio installed, whether `dotnet msbuild` reads the `.shproj` and `.vcxproj` there (then the tree shows their items)
- [ ] The item types the project items model knows (CodeAnalysisDictionary, DesignData, EntityDeploy, Fakes, Shadow, XamlAppDef, TypeScriptCompile...) against Visual Studio's build actions: in Visual Studio open a project with such items, compare what it lists under the project with what Show All Files lists (they came from memory); iOS/MAUI platform files also need a machine with the workloads installed
- [ ] Startup profiles and Visual Studio 2022 17.11+: a `.slnLaunch` written by the tab opens as a profile in Visual Studio's Configure Startup Projects (actions, order), and one made in Visual Studio shows in the tab; still unverified: the file name Visual Studio uses for an unshared profile (`.slnLaunch.user` is a guess) and the JSON key of a project's launch profile (`DebugTarget` is a guess; Visual Studio must keep it when it saves)

### Needs your private solutions, feeds or machines (`/home/...` folders, Acme, private NuGet feeds), or a copy of a real solution

- [ ] NuGet in project files with a private Azure DevOps feed (the team's feed and token): the underline, hover and completion of a package from it (the rest, also `Directory.Packages.props` and `shinobi.nuget.checkForUpdates` off, is automated in `check-nuget-in-project-files.mjs`; an authenticating local feed in `check-nuget-feeds.mjs`)
- [ ] Pull Members Up and Use Base Type Where Possible on Acme.Core (about 50 projects): the targets and counts are right and the counting does not freeze the window. The usings a moved member needs, a base class from a NuGet package and the counts on Contoso are automated (`check-refactor-real-solution.mjs`); a solution of that size is not in the repository
- [ ] Select Framework for the whole solution: F5 uses the pick when the startup project targets it (a multi-targeted startup project); and the team's Acme.Core (Acme.Core.Localisation `net471;net10.0`) as a real solution. The rest (the menu, the language status, `#if` regions, files opened later, Auto, the startup project keeping its framework, the Dependencies tree) is automated in `check-framework-context.mjs`
- [ ] Solution filters (1.3.0) with a team's real `.slnf` saved by Visual Studio (its own file, the solution in a folder above it): opens and behaves as the automated runs do. Everything else of this entry (Open Solution..., the tree and "<filter> (n of m projects)" with the funnel, Build of only its projects, go to definition across them, no Problems of the projects left out, Reload Project of a hidden project and Reload Window, the `.slnf` unchanged, backslash paths) is automated in `check-solution-filters.mjs` and `check-solution-filter-paths.mjs`; only a real team file needs a person

### Looks and feel: a person has to judge it

- [ ] Add New Scaffolded Item (1.5): the wizard tab (the list with its icons, the scaffolder pages, Add Identity's file list) in a light and a high-contrast theme and in a third-party dark theme (Fili.VSCode2026 Dark, where the first version was hard to read); the dark default theme's contrast of the Identity list and the layout against Add New Item are automated in `check-scaffolding.mjs`

- [ ] Resource editor (1.5): the table in a light and a high-contrast theme, and on a large `.resx` (a few thousand entries) whether typing and the filter stay quick. Everything else of the table (columns, missing translations, edit, add, rename and remove across the culture files, refused names, save with the opened file, Open XML) is automated in `check-resx-editor.mjs`; not in the script yet: Add Language... (`it` creates `Strings.it.resx` with the neutral file's header and no entries, and an `it` column appears)

- [ ] Solution Explorer icons: whether they look right in a light and a high contrast theme (that each is visible, at least 3:1 to the background, and that files and folders follow the file icon theme is automated in `check-tree-icons.mjs`)
- [ ] Options tab: how it looks in a light theme (the pages, the dropdown, the number box and the badges; everything else is automated in `check-options-tab.mjs`)
- [ ] Link badge of linked files (a project that links a file with `<Compile Include="..\Shared\x.cs" Link="x.cs" />`): the badge sits where Visual Studio's shortcut arrow does and is readable next to the file icon (its position was never seen on screen)
- [ ] The GIF `docs/images/grpc.gif` matches what the extension shows (Connected Services, Add, Update and Remove gRPC Reference)
- [ ] Central Package Management in the NuGet webview: the GIF `docs/images/central-packages.gif` matches what the extension shows (the rest of the entry is automated in `check-cpm-display.mjs`)
