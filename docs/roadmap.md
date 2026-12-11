# Roadmap

What is left to do, in the order that makes sense. What has been built is in the [history](history.md), what changed per release in the [changelog](../CHANGELOG.md), and what still needs a check in VS Code itself in [manual-testing.md](manual-testing.md).

- **Bugs and small improvements** are [GitHub issues](https://github.com/hempe/vscode-dot-studio/issues) (labels `bug`, `enhancement`, `good first issue`, `help wanted`, `translation`); **Known bugs** below are only the ones that need something the issues can't give (a private solution, a reporter's answer).
- **Next** is what we do next, in order: the checks on other systems first, then the rest.
- **On request** is built when someone opens an issue on GitHub (or when the team needs it): ideas, bigger pieces that are parked, and what depends on something outside our hands.
- **Not planned** is what we decided against; a change request brings it back.

## Known bugs

Bugs are [GitHub issues labelled bug](https://github.com/hempe/vscode-dot-studio/issues?q=is%3Aissue+is%3Aopen+label%3Abug), each with the version it affects; the ones still to confirm are labelled `needs-repro`.

## Next

Checks and tests first, because they find the bugs:

- [ ] From the code review, to check first on the other systems: the Windows glob/path handling of the `.sln` and `launch.json` watchers (A1-12) and the solution filter (A1-13), a deleted and recreated solution or project file (A1-14), the non-atomic project rename (A1-15), Attach to Process with non-ASCII paths (A5-12), AltGr+L takes Ctrl+Alt+L (A7-5); these are in the manual-testing list for a Windows machine
- [ ] Automate manual checks: the spike works (`scripts/spikes/playwright`: VS Code through `_electron.launch`, the Solution Explorer's webview as a frame, rows read and the tree driven by keys, in an own Xvfb display; what it found is in its README); next, make it a test runner with a helper for the welcome dialog, the view and the frames, and the C# extension in the profile; then automate the entries of [manual-testing.md](manual-testing.md) that need no native menu, no debugger and no other OS; tick those entries only when the automated run has passed
- [ ] **Screenshots and GIFs to make** (features with docs but no image yet; a scene in `scripts/screenshots/capture.sh` per entry, linked from its docs page; written before the release, captured in the release run; an entry leaves the list when its image is linked):
  - [ ] Unload and Reload: a short GIF (Ctrl+click two projects, Unload, the save question, Reload)
  - [ ] The Solution Explorer in VS Code's Explorer (`location: explorer`): a screenshot
  - [ ] The startup project in the status bar: a screenshot (or in an existing scene's frame)
  - [ ] Add New Item on the solution and solution folders: the picker
  - [ ] Build events in Project Properties (Build > Events)
  - [ ] Extract Class and Extract Superclass forms: GIFs (see the next line)
  - [ ] Other project types: the tree of `src/__fixtures__/any-project-types` with the database, JavaScript and plain project icons, Db and web.client open (a screenshot)
  - [ ] Entity Framework > Generate SQL Script... and Update Database to Migration...: a short GIF (the From/To picks, the script with `CREATE TABLE` in an unsaved SQL editor); needs a DbContext with migrations in the screenshot sample
- [ ] More GIFs of the refactoring forms (Change Signature has one; Extract Class and Extract Superclass next; `scripts/screenshots/capture.sh`, scene `gif-change-signature` is the pattern: the clicks do not reach the form's webview under Xvfb, the keys do)
- [ ] Port the features of [C# Solution Explorer](https://github.com/Jomblebee/csharp-solution-explorer) (jomblebee, MIT) that we lack, each tested (unit, integration with real `dotnet`, Playwright) and credited. Parts 1 (the Project Properties editor) and 2 (nested project references, newer package versions in the tree) are done; the parts and their state are in [Credits](credits.md). Code coverage (part 7) was on Not Planned until 2026-12-08 ("teams run coverage from a script"); the port brings it, Visual Studio-style in the Test Explorer, with the script way still documented.
- [ ] Port the features of [vscode-solution-explorer](https://github.com/fernandoescolar/vscode-solution-explorer) (Fernando Escolar, MIT) that we lack, Visual Studio's way, tested and credited the same way (state in [Credits](credits.md)):
  - [x] ~~Any MSBuild project (`*proj`) in the solution shows with its files and builds, no per-type features (their #327; covers `.dcproj`, `.shproj`, `.wixproj`); extras only for `.esproj` (icon, the npm build in the build output) and SDK-style `.sqlproj` (icon). Not `.njsproj` (replaced by `.esproj`)~~ done, 1.3.0
  - [ ] Convert to Central Package Management (`Directory.Packages.props`)
  - [ ] NuGet versions (hover, update available) and completion of package ids and versions in project files and `Directory.*.props`
  - [ ] The tree follows the active solution configuration
  - [x] ~~Pre-build and post-build events in Project Properties (Build > Events)~~ done, 1.3.0
  - [ ] F# compile order: Add Above/Below, Move Up/Down
  - [ ] `dotnet` output on Windows with a non-UTF-8 code page: checked 2026-12-11 without a Chinese Windows, not affected as far as the SDK goes. Builds, tests and runs go through VS Code's terminals, which decode the console's code page. Where we read `dotnet` output through a pipe, the SDK (7.0.3xx and later) writes UTF-8 when its UI language is not English on Windows 10 1909 or later (`UILanguageOverride` in dotnet/sdk); `DOTNET_CLI_FORCE_UTF8_ENCODING` only matters before Windows 10 1909 and the .NET 10 SDK no longer reads it, so we don't set it. The template list already gets `DOTNET_CLI_UI_LANGUAGE`. Still to try on a real Windows: an English UI on a system with a Chinese or Japanese code page and a project path with such characters (the paths MSBuild gives back in `-getProperty` JSON)
- [ ] **Order of the remaining port work** (2026-12-11: what depends on something comes after it, the rest smallest first; S about a day, M a few, L more):
  1. ~~The Solution Explorer inside VS Code's Explorer (S)~~ done, 1.3.0
  2. ~~Status bar: startup project and launch profile (S)~~ done, 1.3.0
  3. ~~Test output verbosity (S)~~ done, 1.3.0
  4. ~~Add New Item on the solution and solution folders (S, their #226)~~ done, 1.3.0
  5. ~~Checks from their issues (S each, fixes only if broken): non-UTF-8 code page, Delete without a trash, CPU after a branch switch, MSBuild worker processes left behind~~ done, 1.3.0
  6. ~~Pre-build and post-build events in Project Properties (S-M)~~ done, 1.3.0
  7. ~~Entity Framework: Generate SQL Script..., Update Database to Migration... (S-M)~~ done, 1.3.0
  8. ~~Any MSBuild project in the solution, with `.esproj` and `.sqlproj` icons (M, their #327)~~ done, 1.3.0
  9. F# compile order (M)
  10. The tree follows the active solution configuration (S; not Visual Studio's classic behaviour — Microsoft's docs say Solution Explorer ignores item conditions — but used in the team's projects, decided 2026-12-11)
  11. Convert to Central Package Management (M)
  12. NuGet versions and completion in project files and `Directory.*.props` (M, after 11)
  13. Options tab (M, once most settings exist)
  14. Test Run Dashboard (M-L)
  15. Code coverage (L, after 14)
  16. DotRush decision, then own debugger, then debugging in an external terminal with netcoredbg, then own C# language server (L-XL, may come from DotRush)
- [x] ~~Entity Framework, from [DotNav](https://github.com/nguyentuan0307/DotNav) (MIT): **Generate SQL Script...** (`dotnet ef migrations script`, from one migration to another, idempotent as an option, for deployments) and **Update Database to Migration...** (pick a migration, also an earlier one to roll back); Visual Studio has them as `Script-Migration` and `Update-Database -Migration` in the Package Manager Console~~ done, 1.3.0
- [ ] From vscode-solution-explorer's issues (discovery 2026-12-08), bugs of ours:
  - [x] Delete without a trash (WSL, Remote-SSH, containers; their #298, #155): done, 1.3.0 (Delete only showed an error, and Delete Project had already removed the project from the solution; now it asks to delete permanently, as VS Code's Explorer does)
  - [x] CPU after a branch switch (their #297): done, 1.3.0 (a test fires 1002 watcher events at a project with its folders open: 2 MSBuild runs, 2 parses of the project file, the tree redraws once; only the Configuration Manager and Configure Startup Projects tabs, when open, sent their state once per event, now once per burst)
  - [ ] To check: a rename that only changes case on Windows and macOS (their #238)
- [ ] From C# Solution Explorer's pull requests (discovery 2026-12-08), bugs of ours:
  - [x] MSBuild worker processes left after our background `dotnet msbuild` runs and the Test Explorer's builds: done, 1.3.0 (the analyzer query of a project with several project references left 2 worker nodes idling for 15 minutes; all background queries now pass `-nodeReuse:false`, as Visual Studio's design-time builds leave none; the Test Explorer's builds are builds the user started and follow `shinobi.build.reuseNodes`)
- [ ] After both ports: go through the open issues of both projects (and their closed bugs) for the features we took over, so a bug of theirs does not come along (first Project Properties: jomblebee's launch profile and property editing issues)
- [ ] After both ports: [DotRush](https://github.com/JaneySprings/DotRush) (MIT: its own Roslyn language server and an open-source debugger, no C# extension needed) as a third choice next to the two C# extensions; contribute to it what we need (our refactorings, starting without debugging). Before our own debugger and language server (the last two parts of the C# Solution Explorer port), see whether DotRush makes them unnecessary.
  - Soft, never a hard dependency (decided 2026-12-11): Open VSX `nromanov.dotrush` (MIT). `extensionDependencies` is out: most users have Microsoft's C# extension, and two C# servers side by side give double completions and errors. Like today (`csharpExtensionCheck.ts` only warns), each feature asks a small "which C# extension is active" module (from the `CSHARP_EXTENSIONS` list) what it can do, and menus hide what is missing (context keys such as `shinobi.csharp.refactorings`):
    - Debugging (F5, test debugging, attach): `coreclr` with Microsoft's or Muhammad's, DotRush's own debug type with DotRush; none: not offered, Run without debugging (`dotnet run`) stays
    - Our refactorings: only where the server loads them (Microsoft's Roslyn server today); with DotRush hidden with one note until its server can load them (contribute an extension point, or ask its maintainer)
    - The server follows the open solution and unloaded projects: `dotnet.defaultSolution` / `solution/open` with Microsoft's or Muhammad's, DotRush's own setting with DotRush
    - Tree, NuGet, build, tests, Project Properties: `dotnet` CLI, work with any or none
    - Several installed: the active one wins; two active at once: warn once, follow Microsoft's or Muhammad's (more of our features work there)
    - DotRush has its own test explorer and solution handling: switch them off or work alongside, so two trees do not fight
  - First a probe (about a day, measuring): our Playwright checks with DotRush instead of the C# extension in a test profile (what breaks); Razor (`.cshtml`, `.razor`: completions and errors; for C# web apps this alone can decide it); debugging (F5, tests, attach, with our Hot Reload); whether its server can load our refactoring DLL. Then: support it as the third choice
  - Once it works like the other two: think about what it could offer us that they cannot (an open server and debugger we can change, every editor, no licence limits)

Then the small improvements (the rest are [issues labelled enhancement](https://github.com/hempe/vscode-dot-studio/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement)):

- [ ] NuGet manager: Update and Consolidate restore the whole solution once when more than one project changed; a project of the solution that cannot restore for its own reasons then shows as a failed update. To check on Acme.Core, and restore only the projects that changed if it gets in the way

## On request

Ideas and small things, one line each:

- [ ] Docker / docker-compose launch profiles (was Not Planned; asked for in vscode-solution-explorer's #85, 4 reactions, and #76): `.dcproj` projects show and build as generic MSBuild projects (see the port line above); the Docker launch itself stays on request
- [ ] Scaffolding, Visual Studio's "New Scaffolded Item" (controllers with EF, Identity) (was Not Planned; asked for in vscode-solution-explorer's #229)
- [ ] Update to Latest Version on a package in the Solution Explorer (from C# Solution Explorer, 2026-12-08): updating is the NuGet manager's job, Update... on a package opens it at the package, as in Visual Studio
- [ ] Entity Framework: List Migrations, Bundle Migrations (`dotnet ef migrations bundle`), Optimize DbContext (compiled model) (from DotNav; Visual Studio has them as `Get-Migration`, `Bundle-Migration`, `Optimize-DbContext` in the Package Manager Console)
- [ ] Projects outside the opened folder become workspace folders (or Open Solution as Multi-Root Workspace), so search, source control and the language server see them (from [VS Solution Explorer](https://github.com/Andrea-Bruno/vs-solution-explorer), MIT): only for solutions that span several repositories
- [ ] Add Package... as a quick pick on a project's Packages node (search as you type, then a version; from C# Solution Explorer, 2026-11-29): Visual Studio has no such shortcut and Manage NuGet Packages covers it
- [ ] Solution Explorer rendering: hover no longer renders the tree, but a selection, diagnostics or tree message still renders every row (no `React.memo`, no virtualization): measure on a solution with thousands of rows before changing it (A3-8)
- [ ] Freeze of the whole PC while updating a package in Acme.Core (2026-10-30, memory pressure): the NuGet manager refresh storm, the repeated `dotnet nuget list source` and the restore per project are fixed, the cause is not proven (the C# language server reloaded the projects after every edit); if it happens again, watch which process grows (`htop`, or start VS Code with `systemd-run --user --scope -p MemoryMax=8G`) and look at `Shinobi .NET Studio.log`
- [ ] NuGet manager: mark an installed package that matches no `packageSourceMapping` pattern on any source in the list (the NU1100 case; the details already warn), not only in the details
- [ ] NuGet manager: Block updates, a pin per package (right-click in Installed or Updates) that "Update Selected" and the update offers skip, kept in the workspace settings so the repository shares it (for the bump you know you cannot take yet, e.g. a 6.x to 7.x of a client library)
- [ ] NuGet manager: a Package source dropdown on Installed too, as in Visual Studio
- [ ] Solution Explorer hint over a node with problems: "1 error" and "3 infos" as separate links that narrow the Error List by severity too; the first problems listed in the hint if the space allows
- [ ] Accessibility pass for High Contrast themes and forced colors: hover as an outline change instead of a background tint, real borders on buttons and tabs, status marks (vulnerable, deprecated, pinned) as icons rather than coloured text; check the toolbar menus, the NuGet manager and the badges
- [ ] Optional vulnerability script (a setting): a script gets the installed packages as JSON on stdin and prints findings (`packageId`, `version`, `severity`, advisory id, title, url), merged with `dotnet list package --vulnerable`, for an internal feed or a corporate scanner; only if someone asks
- [ ] Scroll bars: the thumb fades in and out like VS Code's instead of showing while the mouse is over the area
- [ ] Docs: a "Tidying up VS Code" page on hiding what our views replace (Run and Debug, Problems), with the right-click steps and a shared profile (VS Code has no setting for it)
- [ ] Hot Reload with the debugger attached: not possible with netcoredbg (`dotnet watch` refuses assembly updates while a debugger is attached); revisit if a debugger that does Edit and Continue is available (Microsoft's, in Microsoft's C# extension)
- [ ] Go to external sources, first look at what the C# extension has: its Roslyn server already navigates into metadata-as-source, decompiled code and SourceLink or embedded sources, switched by `dotnet.navigation.navigateToDecompiledSources` and `dotnet.navigation.navigateToSourceLinkAndEmbeddedSources` (both on by default in the Open VSX build 2.160.9; its command `csharp.showDecompilationTerms` shows the decompiler's terms). Nothing to build for the navigation itself; the gap is the UX: say what you landed in (a SourceLink file, embedded source, decompiled, metadata signatures only), and make it reachable from the Solution Explorer: Go to Definition from the package and assembly nodes under Dependencies (an assembly's types, a package's assemblies), so a library can be browsed without a call site
- [ ] Debugger extras that matter day to day: inline variable values in the editor while stopped (the DAP gives the values; VS Code has an inline values feature for languages that provide it), dependent breakpoints (a breakpoint that is only armed after another one was hit), a better attach picker (we have one: see Attach to Process). Smart step into and set next statement need the engine to support them: netcoredbg has no smart step into and I do not know of set next statement there, so both depend on the netcoredbg-or-own-debugger question (parked, see the language server and debugger below); check netcoredbg's current feature list before promising either

### Per-framework packages (hard and error prone, so last)

**Goal** (hard and error prone: the team hand-writes these project files for a reason, so this comes last and only if it proves necessary; the read-only display of each framework's packages is the safe part, editing around conditions the risky one): Projects that reference different packages per target framework (`net10.0` and `net8.0` in one `.csproj`, or conditions in `Directory.Build.props` and `Directory.Packages.props`), which the team writes by hand because Visual Studio's UI cannot express them, are shown and edited correctly instead of only for the first framework. To start with real examples of what the team writes.
- Design basis (from another NuGet manager's multi-targeting): each target framework is its own row with its own current version, picker and update target computed within its own major line (the `net9.0` row proposes 9.x although 10.x exists; crossing a line asks first and names it), a framework without the package gets a row offering to add it there alone, and one unconditional reference that should move for a single framework is an explicit split into one conditional group per framework with the others left where they were. Plain `dotnet add package` without `--framework` rewrites every conditional group to one version, which is why the edits have to be ours
- [ ] Evaluate multi-targeted projects per target framework (today only the first one is evaluated) and show each framework's packages in the tree, the NuGet manager and the update confirmation
- [ ] Edits respect conditions: update the `PackageVersion` or `PackageReference` that applies to the framework (or all of them, after a confirmation naming them) instead of the first match; a new conditional entry can be written for a chosen framework
- [ ] Packages declared in an imported props file without Central Package Management (`Directory.Build.props` with a `PackageReference`, e.g. one analyzer for every project): update and remove edit that file after a confirmation naming the projects it reaches (the `dotnet` CLI refuses: "Cannot edit items in imported files"); seen with `Acme.RuleSet` in the test projects of Acme.Core, where Update Selected now fails for each of them with that message, also offering "Set for This Project Only"; the machinery for `Directory.Packages.props` exists
- [ ] Consolidate and Updates ignore version differences that are on purpose between target frameworks or projects (e.g. `NeinLinq` 2.2.1 for `net471` and 7.4.0 for `net10.0`)
- [ ] Never offer an orphan removal of a version that another framework still uses (today any multi-targeted project suppresses the prompt)
- [ ] Docs, GIF and manual-testing entries for the conditional cases

### Our own C# language server and debugger (parked since 2026-11-02)

Parked (2026-11-02): maintaining our own client and server is more than we want to carry; this list stays as the record of what the Open VSX extension costs us, and as the case if an extension like our refactorings is not enough.
The extension needs a C# extension for the language server and the debugger (`coreclr`). The one from Open VSX (`muhammad-sammy.csharp`, the Roslyn language server with netcoredbg) has limits we run into; they are the reasons to bundle our own (the how is below). Found so far (2026-11), with what was checked:
- **Debugger is netcoredbg, not Microsoft's:** a project started with "Start without debugging" (`noDebug: true`) is attached to the debugger anyway and gets no breakpoints (see Known bugs); no Hot Reload with the debugger attached and no Edit and Continue (`dotnet watch` refuses assembly updates while a debugger is attached); it cannot attach to Mono or .NET Framework processes (only `coreclr`).
- **The language context of a multi-targeted file can only be switched by its command:** the context (project and target framework a file is analysed in: `#if` regions, diagnostics, IntelliSense) is kept per file in memory and starts on the first framework. The only way in is the undocumented command `csharp.changeProjectContext(document, { projectName, tfm })` (read from `dist/extension.js` of 2.160.9; matches the label `Project (tfm)`), there is no way to read the current context, to set it for a project or to have it persist. Select Framework drives it for the open files and for each file as its editor comes to the front.
- **Its own context switch and ours do not know of each other:** choosing a context in the C# extension's status item or with *Change Project Context* does not update our Select Framework dropdown (the extension only fires an event for itself, nothing we can subscribe to or read), and our dropdown can only push.
- **Menu entries we cannot remove:** the extension adds *Run Tests in Context* and *Debug Tests in Context* (`dotnet.test.runTestsInContext`, `dotnet.test.debugTestsInContext`) and *Change Project Context* to the editor's context menu, with fixed `when` clauses and no setting; they go through its own test runner, so *Debug Tests in Context* does nothing with our Test Explorer, while *Debug Test at Cursor* (VS Code's, through our controller) works. Only its test code lens has a setting (`dotnet.codeLens.enableTestsCodeLens`). Checked in its `package.json` (2.160.9).
- **A switched context does not always bring the preprocessor symbols along (reported, not investigated):** with the context on `net472`, `NET471_OR_GREATER` is not defined in the hover/greyed regions; going to `net471` and then `net472` defines it. It may be the language server's workspace state after a switch, or our call; to check with a language server we control.
- **The project load follows every project file edit:** each `dotnet add package` makes the server reload the project (and the projects that reference it), run `dotnet restore` and start a new build host process ("Completed (re)load of N project(s)" in its log, several seconds each, six in a row for one update); on a 50-project solution this is part of the load that froze a PC during a package update (cause not proven, see the freeze item under On request).
- **How, if it comes back:** bundle our own debugger ([netcoredbg](https://github.com/Samsung/netcoredbg), MIT, prebuilt releases for Linux, Windows and macOS) and run the Roslyn and Razor language servers ourselves, with completion, diagnostics, navigation, code actions and formatting wired to the editor. The debugger alone is a contained job but gains little while the language server still comes from the C# extension
- **Not ours to change:** release cadence and which Microsoft features the Open VSX build leaves out; a bug in the server is fixed there, not here.

## Not Planned
- Accessibility of the Solution Explorer and the other views (ARIA tree roles, keyboard multi-select, links that cannot be focused, colour-only markers): to be done when someone opens an issue (A3-9, A3-10)
- An expand that arrives while the tree is being rebuilt can show collapsed for a moment; it is remembered and the next rebuild opens it (A2-12)
- Central Package Management: the Updates tab does not offer updates of pinned transitive packages (`CentralPackageTransitivePinningEnabled`; they have a `PackageVersion` but no reference); update them in `Directory.Packages.props`
- gRPC references: the Connected Services node of a project without that folder becomes the folder once a WCF reference creates it, and shows collapsed that once
- A Test Explorer run builds each test project on its own, one after the other (Visual Studio builds the selection once); a failed build reports its first errors in the test message and the whole output is in the Test Results
- The NuGet manager takes the package sources and their credentials from the solution's folder (like Visual Studio's manager); a `NuGet.Config` in a project's own subfolder is used by restore and builds but not by the manager's Browse, Updates and package details
- ASP.NET (IIS Express) and old-style project files on .NET Framework 4.x: SDK-style `net4x` projects load, build, use the NuGet manager, run their tests and run and debug with Mono on Linux and macOS, see [Troubleshooting](troubleshooting.md#known-limitations)
- `packages.config` and old-style project files
- Code navigation features that the C# extension already provides (Go to Definition, Find References, symbol search)
- Diagnostic Tools / profiler UI (the `dotnet-trace`, `dotnet-counters` and `dotnet-gcdump` CLI tools cover it)
- A `.resx` resource editor
- Task List (`// TODO` comments)
- Visual Studio's Git integration (also git status in the Solution Explorer): VS Code's Source Control view and Explorer cover it
- The other publish targets of Visual Studio, with the `.pubxml` format it writes for each: Azure App Service (ZIP deploy through the Azure CLI), container registry (the SDK's container publish), FTP/FTPS, IIS Web Deploy (Windows only); folder publishing exists and profiles for the other targets are listed but publish from Visual Studio; to be built if someone opens an issue
- `dotnet-svcutil` limits, not ours to fix: updating a reference Visual Studio created changes the generator version in every type of `Reference.cs` (svcutil 8.0.0 instead of Visual Studio's 2.0.2), and it cannot read .NET Framework assembly references (`<Reference Include="System.ServiceModel" />`; remove them when porting before updating a reference)
- Exclude From Project and Include In Project on old-style (non-SDK) projects, and Exclude for linked files: SDK-style projects only
- Drag & drop from VS Code's Explorer or the file manager into the Solution Explorer: a webview gets no file paths from such drops
- Central Package Management props files imported through a property (`$(SomeDir)/x.props`) or a wildcard, or located outside the opened folder, are not watched live (only imports written with a literal path, `$(MSBuildThisFileDirectory)` or `GetPathOfFileAbove` are, and outside files are re-checked when the NuGet manager gets focus): VS Code's file watching cannot see them; edit, then change a project file or reopen the NuGet manager
- Configure Service Reference (Visual Studio's dialog on a service reference to change its address, namespace and type reuse): Update Service Reference regenerates from the stored address in `ConnectedService.json` (`ExtendedData.inputs`), which can be edited by hand, or the reference removed and added again; to be built if someone opens an issue
- Search in the Solution Explorer (Visual Studio's Ctrl+;): Ctrl+P and Sync with Active Document cover it; to be built if someone opens an issue for it
- Types and members under a `.cs` file in the Solution Explorer (Visual Studio expands a file into its classes and their members; idea from the extension csharp-dev-tools, 2026-11-04): VS Code's Outline view and breadcrumbs show the same for the open file, so it is to be built if someone opens an issue for it. It would ask the C# server for the document symbols of a file when the node is expanded and open the file at the symbol on a click
- The diagnostic rules of each analyzer under Dependencies > Analyzers: `.editorconfig` sets their severities
- OpenAPI clients (Visual Studio's "Add Connected Service > OpenAPI"): Microsoft deprecated `<OpenApiReference>` and `dotnet openapi` in .NET 10 and recommends the generators' own tools (NSwag, Kiota with its VS Code extension); to be built if someone opens an issue
- Move Types into Matching Files and Safe Delete (Rider's): the C# server already offers *Move type to TypeName.cs* for each type, and the editor's Find All References covers the checking half of Safe Delete
- Encrypted NuGet credentials (`Password` is Windows DPAPI): on Linux the Azure Artifacts Credential Provider covers restore and build, and the NuGet manager explains rejected tokens; to be built if someone opens an issue
- Remote debugging on devices over SSH (`pipeTransport` launch configurations): not a Visual Studio feature for .NET (Visual Studio only attaches to running processes over SSH)
