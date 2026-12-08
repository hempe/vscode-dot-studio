# Playwright spike: driving VS Code

`./run.sh [script.mjs]` (default `spike.mjs`) starts its own Xvfb display (`PW_DISPLAY`, default 93; never the desktop), launches the real VS Code (Code - OSS) through
Playwright's `_electron.launch` with this extension loaded (`--extensionDevelopmentPath`, so `npm run build:dev` first), a throwaway
profile in `/tmp` and a copy of the sample solution, opens the Solution Explorer, expands the tree with the keyboard and prints the rows.

Setup once: `cd scripts/spikes/playwright && npm install` (only `playwright-core`; no browser is downloaded, Electron is VS Code's).

What the spike found (2026-11-05, Code - OSS 1.136.1 with Electron 42 from Arch):

- Playwright needs the Electron binary and VS Code's entry, not the `code-oss` wrapper script: `/usr/lib/electron42/electron /usr/lib/code/code.mjs`
  (`ELECTRON_BIN`, `CODE_MAIN` override them).
- A fresh profile shows a two-step welcome dialog ("Continue without Signing In", then "Get Started") that covers everything; click both away.
- Open the folder, not the `.slnx` (that opens the file as text and the view says "no solution").
- The activity bar item toggles the side bar: find it with `.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])` and click only
  when `aria-expanded` is not `true`.
- Webviews are frames of the window: `vscode-webview://.../index.html` (outer) and `fake.html` (the content, where `[data-vscode-context]`
  rows are). Locators work in that frame; the keyboard is the window's (`win.keyboard`), not the frame's.
- Startup is the cost: ~25 s with a fresh profile (most of it waiting for the welcome dialog), ~7 s from a warm one. `launch` keeps the
  profile of the first run as a template in `/tmp/shinobi-pw-profile-template` and copies it for every later run (delete it to start cold).
- One VS Code for several checks (changing the workspace settings file while it runs) was tried and dropped at first: after a change of
  `fileNesting` the rows that were open showed an open chevron without their children (`wwwroot` without `js`). That was a bug (a project's
  folders were restored before the project had loaded; fixed 2026-11-07, `check-file-nesting.mjs` covers it), but each setting value still
  gets its own start; checks that need the same settings can share one.
- `run.sh` waits for the previous Xvfb to be gone; started right after another run, the new server did not get the display and every
  second run failed with "Missing X server or $DISPLAY".
- Everything stops cleanly on `app.close()`; no process is left behind.
- Context menus, quick picks, input boxes, modal dialogs and notifications are in the page: `launch` writes `window.menuStyle: custom`,
  `window.dialogStyle: custom`, `files.simpleDialog.enable` (the open and save dialogs become quick inputs) and
  `terminal.integrated.gpuAcceleration: off` (the terminal's text is in the DOM) into the profile. lib.mjs has helpers for them
  (`contextMenu`, `menuLabels`, `pickQuick`, `answerInput`, `modal`, `waitForToast`, `terminalText`, `editorTabs`). A menu ignores a
  click that comes right after it opened (the mouse-up of the right-click): `pickMenu` waits 0.6 s and hovers first.
- `part(name, fn)` runs a part of a check and turns an exception into a failed check (with a screenshot in `/tmp/pw-fail-<part>.png`), so the rest still runs; `PARTS=a,b ./run.sh check-x.mjs` runs only the parts whose names contain a or b. `prepareFixture(name)` copies `src/__fixtures__/<name>` without its obj folders, `startServer(handler)` is a local HTTP server.

Not tried yet: the C# extension in the profile (needed for refactorings, rename, debugging), native context menus (not reachable
from the DOM), the editor area's refactoring forms, the NuGet custom editor.

## In CI

The workflow *Playwright checks* (`.github/workflows/playwright.yml`, started by hand: Actions > Playwright checks > Run workflow, optionally with the checks to run) runs each check as its own job on Ubuntu (in `xvfb-run`) and Windows. It downloads Microsoft's VS Code (`ci-download-vscode.mjs`), which `lib.mjs` launches when `CODE_EXECUTABLE` names it, and installs Microsoft's C# extension for the checks that need it (`ci-install-csharp.mjs`). A failed job keeps the `pw-fail-*.png` screenshots as an artifact (`PW_SHOTS` names their folder; default `/tmp`).

What made checks pass locally and fail in CI (fixed 2026-11-26), worth knowing when a check passes here and fails there:

- The copy of the sample has no `bin` and `obj` (a fresh checkout has none; the local sample had them from earlier builds): a check that needs build output builds or writes it itself. Run locally with Microsoft's VS Code like CI: `node ci-download-vscode.mjs` and `CODE_EXECUTABLE=<the path it prints> TMPDIR=/tmp/pw-ms ./run.sh check-x.mjs` (its own TMPDIR keeps a separate profile template).
- Microsoft's VS Code has Chat beside the editor, with a hidden menu of its own in the page: `launch` turns the AI features and the Welcome tab off, and the menu helpers only look at visible menus.
- A quick pick followed by an input box or the open dialog: `answerInputBox` and `answerFileDialog` wait for the new widget before typing, or the text lands in the old one.
- The problems hint (DiagnosticsHint) covers the row below its row while the mouse rests on it: `expandPath` moves the mouse onto the view's toolbar after a click (a jump out of the webview gives the row no mouseleave in Playwright; a real pointer does).
- Windows: `isolateHome` sets `USERPROFILE` and `APPDATA` too (NuGet ignores `HOME` there; `userNuGetConfig(home)` is the file), and the temp folder is used by its long name (`tempRoot`), not as `C:\Users\RUNNER~1`.
- A part that opens its own window calls `screenshotFailure(win)` before closing it, so the failure has a screenshot.

## Checks

`lib.mjs` holds the helpers (workspace copy with settings and extra files, launch, the welcome dialog, the view's frame, `expandPath`,
`rowInfo`); a check is a script that uses them and prints PASS/FAIL (exit code 1 on a failure):

- `check-file-nesting.mjs`: the `fileNesting` setting (`default`, `off`, `web`) on the Shop.Web sample, from the "new settings" entry of
  [manual-testing.md](../../../docs/manual-testing.md). A tree row is `.tree-node` (padding-left is its depth, a `.expand-icon` means
  it has children, `rotate(90deg)` means open); each setting value starts its own VS Code, about 20 s for the three.
- `check-tracking.mjs`: `trackActiveItem` on (a file opened with Ctrl+P is selected in the tree, a nested one is revealed, the editor keeps
  the focus) and off (nothing is selected), and Ctrl+Alt+L focusing the Solution Explorer. Files are opened by keyboard, as a user does.
- `check-emit-generated.mjs`: `shinobi.build.emitGeneratedFiles` on and off: builds the sample with the default build task (Ctrl+Shift+B,
  needs the .NET SDK and the sample's packages in the NuGet cache) and looks at the generators under Shop.Core > Dependencies > Analyzers
  (files to expand, or none). About 30 s. Row names are matched by their full text (`normalize-space(.)`), not the first text node.
- `check-discover-after-build.mjs`: `shinobi.tests.discoverAfterBuild` on (the tests show after Ctrl+Shift+B) and off (they stay "not built yet"
  until the refresh button, which builds and discovers). Found two bugs in the Test Explorer on the way (both fixed): three test projects were
  built at once, and the "not built yet" description stayed after discovery because VS Code ignores `description = undefined`.
- `PW_LOG=shinobi.dotnet-studio=trace ./run.sh ...` starts VS Code with that log level; the extension's log is then in
  `<work>/profile/logs/*/window1/exthost/shinobi.dotnet-studio/` (the work folder is in /tmp, printed by `prepareWorkspace` users on failure).
- `check-include-prerelease.mjs`: `shinobi.nuget.includePrerelease` on and off: the NuGet manager (opened from the command palette) shows
  "Include prerelease" checked or unchecked. The manager is a custom editor, so its webview is one more frame of the window.
- `check-configuration-grid.mjs`: Configuration Manager on a `.sln` and a `.slnx`: the grid's Configuration against `dotnet build` of the solution, Copy settings from and a rename (the projects keep building in the copied configuration), the active configuration against Ctrl+Shift+B, the last configuration cannot be removed. Found: a copy from a configuration without explicit mappings built the projects in a configuration of the new name.
- `check-drag-opens-target.mjs`: a drop opens its target: a project, two projects and a solution folder onto a collapsed solution folder (`.sln` and `.slnx`), a file onto a collapsed folder (selected a moment later), collapsing right after the drop; an open solution folder with open subfolders moved in a `.slnx` without Ids stays open. Found: the open folders lost their children after a refresh (the fix above).
- `check-dependencies-fresh.mjs`: a fresh `dotnet new console` project shows Dependencies with Analyzers, Packages, Projects, Assemblies and Frameworks.
- `check-global-json.mjs`: the New Project wizard with a `global.json` pinning the installed 8.0 SDK next to 10.0: the framework option lists net8.0 and not net10.0, Create writes a net8.0 project without "Invalid option(s)".
- `check-tabs-follow-solution.mjs`: Configuration Manager and Configure Startup Projects open, then Open Solution... switches the solution (two solutions in the folder: the extension asks which one first): the tabs show the new solution's projects and configurations, an edit of the old file does not reach them.
- `check-failed-evaluation.mjs`: a project whose evaluation fails (a `global.json` pinning an SDK that is not installed) shows the disk listing, the log says so, and deleting `global.json` makes the listing right by itself at the next retry; also after the project stayed collapsed for 5 minutes. Takes about 25 seconds with the delays scaled by `SHINOBI_RETRY_DELAY_SCALE` (`SKIP_FIRST=1` runs only the second part).
- `check-project-menus.mjs`: from the context menus, on `.slnx` and `.sln`: Add Solution Folder and Rename with a taken name (an error, the file unchanged), the same name under another parent; Unload Project (greyed out, Build skips it, still unloaded after a restart, Reload); Pack only on libraries, its message and the IsPackable warning; Open Launch Settings (opens, creates for a console and a web project, not on libraries and test projects); Manage User Secrets (the value reaches the app). Found: an xUnit v3 test project counted as startable.
- `check-exclude-include.mjs`: Exclude From Project and Include In Project on files, folders, a big folder (the question, Cancel), explicit and block-form items, Directory.Build.targets, the item types Include picks (and the Razor page answers), the entries missing where they make no sense. Found: after a change of the items, a file with nested files (Index.cshtml) opened without them.
- `check-nested-projects.mjs`: a nested project's folder in the outer tree (Exclude edits the right project, the two views open and close on their own); Directory.Build.props (DefaultItemExcludes) and Directory.Build.targets (Compile Remove) change the trees without a reload.
- `check-grpc.mjs`: gRPC references on copies of `src/__fixtures__/grpc`: the Connected Services node (open with double-click and Enter, a hand-written item, Server -> Both, a WCF folder first), Add from a file (packages, Link, the build generates the client, the same file again, Remove of the last), Add from a URL (SourceUrl, Grpc.AspNetCore only, a failed download, an HTML answer, Cancel, offline packages then online, Central Package Management), Update and Remove (wildcard), an older Google.Protobuf (Raise, Cancel, central version). Local servers stand in for the sign-in page and a slow download, an unreachable source in a throwaway NuGet.Config for "no network". `PARTS=...` runs single parts. Found: the wildcard named in the Remove refusal was a sample one; a text/html answer said only "could not be downloaded".
- `check-linked-files.mjs`: linked files: Remove Link (menu and the Delete question), Delete to the trash, the Delete key with a project file selected too, a file two projects link (which project).
- `check-publish.mjs`: the Publish tab on Shop.Web: Publish to a folder, Finish, Publish (terminal, "Published."), Show all settings (self-contained, linux-x64, single file, delete existing files: one executable), Rename, Delete, a profile of an older Visual Studio (PublishUrl). Found: Delete all existing files deleted nothing; PublishUrl was not passed to dotnet publish.
- `check-template-wizards.mjs`: Add New Item on a folder (Class with the folder's namespace, API Controller with read/write actions, Web Config), Add New Project on the solution (framework, the location relative to the solution, outside the solution folders) and on a solution folder (inside it), renaming a file with a nested file.
- `check-nuget-manager.mjs`: NuGet manager on the solution: authors (no "by Unknown"), the vulnerable and deprecated labels with their details and checkboxes, the Updates tab and Refresh, and no `unsafe-eval` in the policy of the Solution Explorer and the manager. Runs with a throwaway HOME.
- `check-nuget-sources.mjs`: the Sources tab (disable and enable against `dotnet nuget list source`, Add to the user's and the solution's config, a duplicate and a bad address, Remove asks), the Package source dropdown of Browse and the filter of Updates against a feed served over HTTP from a folder (`startFeed` in lib.mjs), and Refresh showing a version published meanwhile (found: Refresh kept the package details for ten minutes).
- `check-configuration-manager.mjs`: Configuration Manager: opens from the palette, no platform dropdown with only Any CPU, the Build checkbox against `dotnet build` of the solution, add, rename (Enter commits) and remove a configuration; a rename changes only the solution side, the projects keep their own configuration name (as in Visual Studio). Platforms (add, rename, remove) and the refresh when the file changes on disk are covered; the .sln variant is not.
- `check-open-without-solution.mjs`: a folder with projects and no solution: the temporary solution "Contoso (not saved)" with the projects, the default build task builds it without writing a solution file, Add Solution Folder asks to save first (Cancel: no file; Save: `Contoso.slnx` next to the projects with the folder in it), then the tree shows the saved solution. A file opened without a folder (the window reloads) is not covered.
- `check-error-list.mjs`: the Error List after a build: rows, counts, sort, search, code link, double-click to the line (editor tab and the status
  bar's `Ln 15`), the Warnings toggle also emptying the tree's markers (`.node-name.diagnostic-warning`). Opened from the palette ("Show Error List"); its
  webview and the tree's are both `fake.html` frames, told apart by their content. Not covered: the column filters.
- `check-transitive-packages.mjs`: Shop.Web > Dependencies > Packages > Microsoft.EntityFrameworkCore.Sqlite expanding to a third level; the NuGet manager
  of the solution with the collapsed "Transitive packages (N)" section, a transitive package's marks and no uninstall. A row name ending in `*`
  matches the start of the text (package rows carry their version). The manager loads from nuget.org: allow up to a minute.
- `check-hover.mjs`: the Solution Explorer's `.tree-node.hovered` (a class, not CSS :hover): under the mouse, moving, gone when the mouse leaves (activity
  bar, below the rows) and after a real drag and drop (mouse down, moves, up) until it moves again. Leaving onto another webview does not clear it
  under Playwright's synthetic mouse; not known whether that happens for a real mouse.
- `check-drag-drop.mjs`: plain files dragged with the real mouse: refusals (a file on a solution folder or on Dependencies, a folder on its own
  subfolder), Dependencies not draggable, a collapsed folder opening after 0.7 s of hovering, a Ctrl+click selection moving together, an unselected row
  moving alone (a second start: after moves the open folders show no children, a known bug).
- `check-test-explorer.mjs`: the Testing view (native, so plain DOM: `.pane-body .monaco-list-row`, state in the `testing-*-icon` class) with the three sample
  test projects: refresh builds and discovers, Test: Run All Tests from the palette, the states, messages, parameterized cases, double-click to the line.
- `check-namespace-after-move.mjs`: needs the installed C# extension, which `launch(ws, { csharp: true })` links into the profile (with the .NET runtime
  extension) and the language server needs ~20 s to load the projects. The modal question is an HTML dialog because `lib.mjs` sets
  `window.dialogStyle: custom` (a native dialog is invisible to Playwright); the per-file questions of Review Each are notifications. Found: the
  files that use a moved type do not follow in this run ("the server offers no fix": the Change namespace code action was not offered, also with
  `analyzerDiagnosticsScope: fullSolution` and IDE0130 in `.editorconfig`); the declarations are changed by the text fallback. Not known whether
  that is the run (timing right after the move) or a real gap; check by hand.
- `check-refactorings-load.mjs` (needs the C# extension): Ctrl+. on `class Product` lists our refactorings (Extract superclass, Extract class, Extract members to partial class) and no "cannot run in the language server" warning shows. Found #18: with the Open VSX C# extension 2.160.9 (Roslyn 5.12, the old dispatch name) the parallel requests of Ctrl+. switched the name back and forth; without the fix the list had only the server's own refactorings.
- `check-unload-language-server.mjs` (needs the C# extension): Unload Project on Shop.Core.Tests writes `.vs/Contoso/Contoso.slnf` without it (and a `.gitignore` of `*`), `dotnet.defaultSolution` names it, the C# log shows the filter loaded without the test project; Reload Project removes the setting. Found: `dotnet.defaultSolution` is a window setting (written per folder, VS Code refused), and `dotnet.restartServer` reopens what the extension had, not the setting: the filter is opened with a `solution/open` request through the extension's API.
- `check-nuget-update-from-tree.mjs`: Serilog 4.2.0 under Packages notes a newer version ("x.y.z available", asked in the background); Update... on Serilog 4.2.0 (added with `dotnet add package`, restored) under Shop.Core > Dependencies > Packages opens Shop.Core's NuGet manager on Updates with Serilog selected (`[role=tab][aria-selected]`, `[role=option][aria-selected]`); with the manager open on Browse, Update... goes back to Serilog, no second tab. Asks nuget.org. Found: the first Update... landed on Installed: the message went to the new webview before its script ran (now it waits for the webview's first request).
- `check-port-tree-basics.mjs`: the first features taken over from vscode-solution-explorer: Dependencies > Projects > Shop.Core in Shop.Web expands into SQLitePCLRaw.core and Shop.Shared (the check adds both to Shop.Core: the sample's own are private, and .NET 10 prunes packages of the ASP.NET Core framework such as Microsoft.Extensions.Hosting; Shop.Web is restored as a project, since the missing Gone.csproj makes a restore of the solution fail); a `<Compile Include="Deleted.cs" />` without the file shows in Shop.Core with a warning badge, its menu is Remove from Project and Copy Full Path, Remove from Project takes the item out; a missing `Gone.csproj` in `Contoso.slnx` shows as "Gone (unavailable)" with only Remove from Solution and Copy Full Path; Preview Selected Items (a click on `Privacy.cshtml` shows it in an italic preview tab, the focus stays in the tree; off with the toolbar button, a click opens nothing); project icons by kind (Shop.Web a globe, Shop.Core.Tests a beaker, Shop.Core the code icon), Shop.Web's root order Dependencies, Properties, wwwroot (globe), Pages; Ctrl+C, Ctrl+V on `Index.cshtml` makes `Index - Copy.cshtml` without a question; Ctrl+Shift+A on Shop.Core opens the Add New Item tab, Shift+Alt+A the file picker; Add Existing Item As Link... on Shop.Core with `shared/Version.cs` (a Compile item with `Link="Version.cs"`, no copy, the row with the link badge); Refresh (the button runs; what it reads again is unit-tested); Ctrl+X on Shop.Worker and Ctrl+V on the tests solution folder moves it into `/tests/` in `Contoso.slnx`, Cut and Paste from the context menu back into `/src/` (after the paste the target is open, as after a drop); Open in Solution Explorer on a second solution (`Core.slnx`, written after the start: with two at the start the tree would ask which to open) in VS Code's Explorer switches the tree (a new webview: the frame is looked up again by its first row). Found: Ctrl+C, Ctrl+X, Ctrl+V never reached the tree's commands (VS Code's clipboard action wins; it reaches the webview as the DOM copy, cut and paste events, which the tree handles now). Keys after a click need half a second; the Add New Item tab is closed with its close button (the wizard has the focus, a palette command lands in its search box).
- `check-project-properties.mjs`: the Project Properties tab on Shop.Web (a `Directory.Build.props` with Authors written by the check): Properties from the project's menu and Alt+Enter on the row open it (one tab per project); Nullable is a one-line change of the `.csproj`; the inherited Authors is read only with its file named, Override here and Clear; with the `.csproj` open the change lands in the editor unsaved (dirty tab, disk unchanged, the "unsaved changes" line), Ctrl+Z, Ctrl+S evaluating again; Debug: a profile added by typing its name, renamed and deleted with the page's question. The tab's frame is the `fake.html` one with "Configuration: Debug"; its dropdowns are the shared Select (click the button, then the option). Found: Alt+Enter never reached VS Code (the Solution Explorer cancelled every Alt key for the menu bar) and the tree collapsed the project on it.
