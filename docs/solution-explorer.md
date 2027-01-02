# Solution Explorer

The solution as Visual Studio shows it: solution folders, projects, their files and dependencies. It reads `.sln` and `.slnx` files and edits them when you add, remove or rename things.

## The tree

The tree has these kinds of nodes:

| Node | What it is |
|---|---|
| Solution | The `.sln` / `.slnx` file |
| Solution folder | A virtual folder in the solution file (not on disk); holds projects, other solution folders and solution items |
| Solution item | A file listed in a solution folder, e.g. a README or `Directory.Build.props` |
| Project | A `.csproj`, `.vbproj` or `.fsproj`. The **startup project** is shown in **bold**. Any other MSBuild project (`*proj`) the solution lists shows too, see [Other project types](#other-project-types) |
| Folder, file | What is in the project's folder. SDK-style projects include files by location, and so does the tree (`bin`, `obj` and similar are left out) |
| Dependencies | The project's references, see below |

A solution opened for the first time shows expanded, as in Visual Studio: its projects and solution folders are listed, each of them closed. After that the tree opens as you left it, also with the solution row closed.

Each solution remembers its own open rows, as Visual Studio keeps them per solution:

- Another solution in the same folder (Open Solution..., a second `.slnx` next to the first) opens with its own rows, not the ones open in the solution before.
- A [solution filter](#solution-filters) has its own rows too, apart from its solution's; opened for the first time it shows expanded.
- A renamed solution keeps its rows.

### Adding solution items

**Solution items** are added as in Visual Studio. Right-click the solution or a solution folder > **Add** > **New Item...** (Ctrl+Shift+A) creates a file next to the solution. You can create:

- **A Text File or JSON File** with the name you type.
- **A `dotnet new` config file:** `.editorconfig`, `.gitignore`, `.gitattributes`, `global.json`, `nuget.config`, the tool manifest, `Directory.Build.props`, `Directory.Build.targets`, `Directory.Packages.props`.

The file goes in the solution's folder on disk, also for a solution folder. It is added to that solution folder (on the solution: to **Solution Items**, created when there is none), and opens in the editor. A file of that name already there: it asks before replacing it.

**Add** > **Existing Item...** (Shift+Alt+A) adds a file that already exists, without copying it.

![Add New Item on the solution: the files it can add as solution items, EditorConfig file selected](images/add-new-item-solution.png)

### Solution folder names

Solution folders next to each other cannot share a name (upper and lower case count as the same, as MSBuild requires): Add and Rename Solution Folder say so. Remove Solution Folder removes everything in it, projects of every type included.

### File nesting and order

**File nesting** works like Visual Studio's:

- `Index.cshtml.cs` sits under `Index.cshtml`.
- `Form1.Designer.cs` under `Form1.cs`.
- `appsettings.Development.json` under `appsettings.json`.
- `Order.Part.cs` (a part of a partial class, as Extract Members to Partial Class names it) under `Order.cs`.

Renaming the parent renames the nested files with it. The setting `shinobi.solutionExplorer.fileNesting` switches it off or adds Visual Studio's web rules (`site.min.js` under `site.js` under `site.ts`), like Visual Studio's File Nesting button.

At a project's root, Properties and then wwwroot (with a globe) come right after Dependencies, before the other folders.

### Icons in the tree

**Icons** come from your file icon theme (`workbench.iconTheme`: Seti, Material Icon Theme, vscode-icons, ...).

- **Built-in icons:** Dependencies, and solutions and projects the theme has no icon for, use built-in icons. As in Visual Studio, these show the kind of project (a globe for web projects, a beaker for test projects, a code icon for the others) and its language by colour (C# green, Visual Basic purple, F# blue).
- **Light themes:** the built-in icons take darker shades of those colours, so every icon stands out from the background (at least 3:1 contrast).
- **Changing the theme:** a change of the file icon theme shows in the tree at once, also after you switch to another view and back.
- **Remote windows:** in a remote window (SSH, WSL, Dev Containers) the extension runs on the remote machine and cannot see an icon theme installed only locally. Install the theme in the remote too, or the built-in icons are used.

### Changes on disk

The tree follows changes on disk: new, deleted and renamed files, edited project and solution files.

- **Any folder:** this holds in any folder, also one whose name has `[`, `]`, `{` or `}` in it, and for `.vscode/launch.json` (the startup project's bold name follows it).
- **Replaced files:** a solution or project file replaced rather than edited in place (`git checkout` of a branch where it differs, `sed -i`, an editor that saves to a new file and renames it) is read again with the open rows kept, as in Visual Studio.
- **Deleted solution file:** a solution file deleted for good (gone for more than 1.5 seconds) closes the solution, and it opens again when the file comes back.
- **Deleted project file:** the project shows as unavailable until the file is back.
- **Every kind of file:** `.log`, `.bak`, `.dll`, `.tmp` files and the like come and go too, and so do files in a `build`, `packages` or `coverage` folder the project includes files from. A `.user` file shows only with Show All Files, as in Visual Studio.
- **Temporary files:** a new file the project doesn't list yet makes MSBuild read the project again, once per burst of changes. A file that is gone again by then (the temporary file an editor writes while saving) costs nothing.

A `.sln` opened in the editor is highlighted (sections, project lines, GUIDs, configurations; the grammar is from vscode-solution-explorer); a `.slnx` is XML and VS Code highlights it as such.

## Toolbar

The toolbar holds what is built and run, the Start button and the buttons of the tree. The buttons are one row above the tree, like Visual Studio's Solution Explorer toolbar; the view's title bar has no buttons of its own. Every button is also a command in the command palette.

On the left, two dropdowns for what is built and run, like Visual Studio's: the **configuration** (Debug or Release, with the platform when there are several) and the **framework or startup profile** (Auto when the project picks it). On the right, one **Start** button and the buttons of the tree.

| Button | What it does |
|---|---|
| Debug ▾ (Solution Configuration) | A dropdown like Visual Studio's: the solution's configurations (Debug, Release, ...; the active one is checked) for builds, F5 and tests, the platforms when there are several, **Startup Profile...** and **Configuration Manager...** (the [Configuration Manager](configuration-manager.md)) |
| net10.0 ▾ (Framework or startup profile) | Opens a menu with Auto and the target frameworks of the startup project (the active one checked), and Startup Profile... |
| ▷ Start | F5: starts the selected launch configuration, normally the startup project. The arrow next to it has the other ways to start: **Start Without Debugging** (Ctrl+F5), **Start with dotnet watch (Hot Reload)**, and **Attach to Process...** |
| ◎ Sync with Active Document | Opens the tree down to the file in the active editor and selects it, so you see where the file you are editing lives (Ctrl+[, S). To do this on every switch of files, turn on `shinobi.solutionExplorer.trackActiveItem` (Visual Studio's "Track Active Item") |
| ⟳ Refresh | Reads the solution file, every project and MSBuild's items again, like Visual Studio's Refresh. The tree follows changes on its own; this is for what the file watchers miss (a branch switch with many files, a props file outside the workspace) |
| Show All Files | Shows the files the project does not contain, greyed out, like Visual Studio's button; see [Show All Files and linked files](#show-all-files-and-linked-files) |
| Preview Selected Items | Shows the focused file in the preview tab (see below) |
| Collapse All | Collapses everything; the solution keeps showing its top level |
| ... More | **Open Solution...**, **Recent Projects and Solutions...** and **Create New Project...** |

### Preview Selected Items

**Preview Selected Items** (the toolbar button with the preview icon, on by default as in Visual Studio): the file the focus rests on, by a click or the arrow keys, shows in the preview tab while the focus stays in the tree. So you can look through files with the arrow keys. Double-click or Enter opens it for editing. Turn it off with the button or `shinobi.solutionExplorer.previewSelectedItems`.

### The toolbar in a narrow view

The row stays one line at any width, like a Visual Studio toolbar with its overflow chevron (VS Code would hide the icons of a narrow title bar instead). When the view gets narrow (a narrow side bar, the secondary side bar), it makes room in this order:

1. The two dropdowns shrink first, down to a few letters with `...` (their tooltip shows the whole value).
2. Then the buttons move into the row's **...** menu, the least used first: Preview Selected Items, Sync with Active Document, Refresh, Show All Files, Collapse All, and Start last (in the menu with Start Without Debugging, Start with dotnet watch and Attach to Process...).

In the menu they have their names, the switches (Show All Files, Preview Selected Items) a check mark while on, and the arrow keys reach them like the menu's own entries. Widen the view and they come back into the row.

### Items of one configuration

**The tree follows the configuration.** Files and packages that a project has in one configuration only show in the tree and under Dependencies > Packages when the configuration chosen in the dropdown has them. Such items are, for example:

- `<Compile Include="DebugOnly.cs" Condition="'$(Configuration)' == 'Debug'" />`
- `<None Include="appsettings.Release.json" Condition="'$(Configuration)'=='Release'" />`
- a `PackageReference` in a conditional `ItemGroup`
- the same with `$(Platform)`

What counts is the project configuration and platform the [Configuration Manager](configuration-manager.md) maps the chosen configuration to, as the build uses. Switching asks MSBuild once per project and configuration (a moment); switching back is instant, and open folders stay open. Visual Studio's classic Solution Explorer shows such items in every configuration.

## Show All Files and linked files

The toolbar's Show All Files button works like Visual Studio's. It is off by default and remembered for each solution.

- Off: the tree shows only what the project contains. Files hidden by `<Compile Remove>`, `DefaultItemExcludes` and the like are not listed.
- On: the files the project does not contain, and the `bin` and `obj` folders, appear greyed out.
- Missing files: a file the project lists that is missing on disk (deleted or renamed outside, still in the project file) shows with a warning badge, as in Visual Studio. Its menu has **Remove from Project**, which takes the item out of the project file, and Copy Full Path.
- Deleted wildcard files: a deleted file that the project only includes through a wildcard (any file of an SDK-style project) leaves the tree once the project is evaluated again, a moment after the deletion. This also works when no watcher told the extension (a folder that wasn't open, or changes so many at once that the system dropped some): showing the folder evaluates the project again.
- Linked files (`<Compile Include="..\x.cs" Link="x.cs" />`) appear under their link path, with a small link badge on the icon. **Add** > **Existing Item As Link...** on a project or folder adds files from outside the project that way (Visual Studio's Add As Link): they stay where they are, for example a `Version.cs` shared by several projects. Remove Link takes them out again.

### When MSBuild evaluates the project

The tree is drawn from the disk first and corrected as soon as MSBuild has evaluated the project, which takes a moment on big solutions. Evaluating needs the .NET SDK.

- A multi-targeted project (`<TargetFrameworks>net48;net10.0</TargetFrameworks>`) shows what its first target framework contains, like Visual Studio's active framework.
- Changing a `Directory.Build.props` or `Directory.Build.targets` re-evaluates the projects.

When an evaluation fails (a timeout on a busy machine, a project file read while it was being saved), the tree keeps what it showed (the last result, or the disk listing) and tries again after 5 seconds, 30 seconds and 2 minutes, and after that whenever a folder of the project is expanded.

### Exclude From Project and Include In Project

Right-click a file or folder the project contains to take it out of the project, or a greyed-out one (Show All Files) to put it back. Both work on SDK-style projects only; an old-style project has neither entry.

- **Exclude From Project** leaves the file on disk and writes a `Remove` item into the project file: `<Compile Remove="Sub\A.cs" />` for a file (once for each item type MSBuild lists the file under, `None` if it is unknown), and `Remove="Dir\**"` for a folder, once for each item type found under it, all in one `ItemGroup`. A file nested under another one (`Index.cshtml.cs` under `Index.cshtml`) is excluded on its own.
- **Include In Project** deletes the `Remove` item that excluded the file or folder. A `Remove` item written as a block (`<Compile Remove="Old.cs"></Compile>`) counts like the one-line form: Include In Project deletes it, and Exclude From Project does not add a second one.
- **Include In Project without a `Remove` item:** when there is none (the file is left out by the defaults or `DefaultItemExcludes`), it adds `Include` items instead, one per file for a folder. Each gets the item type MSBuild would give the file without the exclude, as Visual Studio does:
  - `Compile` for `.cs`
  - `EmbeddedResource` for `.resx`
  - `Content` for Razor and web files (`.cshtml`, `.razor`, `wwwroot`, `.json`...) in a web project. The `Content` items also get the SDK's `CopyToOutputDirectory`/`CopyToPublishDirectory`, so the files are built and published as if they had never been excluded.
  - `None` for the rest

  When the .NET SDK cannot evaluate the project: `Compile` for `.cs`, `EmbeddedResource` for `.resx`, `None` for the rest.
- **Skipped by Include In Project:** `bin`, `obj`, `node_modules`, folders starting with a dot like `.git` and `.vs`, and `.user`/`.suo` files. When an Include would add more than 200 items it asks first.
- Files a package adds as hidden links (`<Visible>false</Visible>`, e.g. `xunit.abstractions.dll` from `xunit.runner.visualstudio`) are not listed, as in Visual Studio.
- A linked file has no Exclude entry; it has **Remove Link** instead, which deletes the item that links it (`<Compile Include="..\Shared\x.cs" Link="x.cs" />`) from the project file and leaves the file where it is. It also works in old-style projects.
  - A link added by a wildcard (`LinkBase`) or by another file (`Directory.Build.props`, an import) is not an item of its own in the project file: Remove Link says so, and you remove it there.
  - When several projects link the file, Remove Link asks which one.
- **Delete** on a linked file deletes the real file, outside the project, which every project that links it then misses. The question says so, shows the file's path and offers Remove Link instead. Deleting several nodes at once names the linked files among them.
- **Delete** moves files, folders and projects to the trash, after asking. Where there is no trash (WSL, Remote-SSH, a container), it asks again, as VS Code's Explorer does: "'Program.cs' cannot be moved to the trash. Delete it permanently?" with **Delete Permanently**; for several nodes it asks once.
- An empty folder, a folder holding only linked files, and a folder that is a project of the solution itself (a nested project) have no Exclude entry either. For a nested project, use Remove or Delete on the project.
- The files and folders inside a nested project's folder also show in the outer project's tree when the outer project's wildcards include them (the SDK does not leave nested project folders out). Exclude From Project and Include In Project there edit the project whose tree you clicked, as in Visual Studio: in the outer project's tree the outer project file, under the nested project its own.

New items go after every other item of the project file (at the end of the last `ItemGroup`, or in a new one when that one has a `Condition`), because MSBuild applies items in order: a `Remove` above an explicit `Include` of the same file would change nothing.

The project is evaluated again afterwards, so the tree changes at once. When the file is still in the project after an Exclude (or still out after an Include), a warning says so: other items decide it, for example an explicit `Include` in a `Directory.Build.targets`, or a `DefaultItemExcludes` set in a `Directory.Build.props`.

![Show All Files, Include In Project and Exclude From Project](images/show-all-files.gif)

## F# compile order

F# compiles the files of a project in the order of the `<Compile Include>` items in the `.fsproj`: a file sees only what the files above it define. The F# SDK adds no files by itself (`EnableDefaultCompileItems` and `EnableDefaultNoneItems` are false), so every file is listed in the project file. The tree works like Visual Studio's F# projects:

- **Order:** an F# project shows its compiled files in compile order, not alphabetically. A folder sits where its first file is in the project file (its files listed in their order inside it); files that are not compiled (`None`, `Content`: a README, a script) and folders without compiled files come after them, as before.
- **Move Up / Move Down** (Alt+Up / Alt+Down while the file has focus) on a compiled file: it changes places with the file or folder above or below it in the project file. A file moves within its folder, as in Visual Studio; on a folder, Move Up and Move Down move all its files past the neighbour. The first item of a folder has no Move Up, the last no Move Down. Only the `<Compile>` lines change places; the rest of the project file (comments, metadata, other `ItemGroup`s) stays as it is.
- **Add Above** and **Add Below** on a compiled file, each with **New Item...** and **Existing Item...**: the new file (or the copied ones) goes in the file's folder, right above or below it in the compile order.
- **Add** > **New Item...**, **New File** and **Existing Item...** on the project or a folder put the new file after the last file of that folder (of the project, when the folder has none yet), where Visual Studio puts it. Before, a new file was only on disk and not part of the build.
- Add New Item offers Visual Studio's F# items: **Source File** (`.fs`, a module named after the file), **Signature File** (`.fsi`) and **Script File** (`.fsx`, not compiled: a `None` item).
- **Rename** keeps the file in its place in the compile order (the `Include` gets the new name), also for a folder and its files; **Delete** takes the file's item (a folder's items) out of the project file, also for several selected files and folders. **Include In Project** on a `.fs` or `.fsi` file writes a `Compile` item.
- **Drag and drop** and **Cut** / **Paste** to another folder of the project keep the file's place in the compile order: only the `Include` gets the new path (a folder's files each keep theirs), its metadata stays. Visual Studio moves the item to the end of that folder's files, which can put a type below the files that use it and break the build. Here the build stays as it was, and Move Up / Move Down change the order.
- **Copy** / **Paste** (Ctrl+drag) within the project puts the copy right below the original, in the same folder ("Report - Copy.fs") or another; a copied folder's files go right below the original folder's last file.
- **To another project:** moved or copied to another F# project, a file leaves the first project file (when moved) and is added after the last file of its folder in the other (of the project, when the folder has none). From a C# project, it is added there. C# and Visual Basic projects are not edited (their SDK takes in what is on disk).

Moving a file below a file that uses it breaks the build, as in Visual Studio (`error FS0039: The pattern discriminator 'Circle' is not defined`); Move Up puts it back.

![F# compile order: Move Down on Types.fs (Area.fs comes first in the tree and the project file), the build fails with FS0039, Alt+Up moves it back, Add Below > New Item... puts Shapes.fs right below it](images/fsharp-order.gif)

## Keyboard

The tree works with the keyboard as well as with the mouse. Click a node or use the arrow keys:

- **Up/Down** move.
- **Right** expands (on an expanded node it goes to its first child).
- **Left** collapses or goes to the parent.
- **Enter** opens a file or expands a node.
- **Space** selects the node.
- **Home/End** go to the first/last node.
- **Page Up/Page Down** move ten nodes.

Type a name to jump to it, like in Visual Studio. Screen readers read the tree as VS Code's own trees: see [Accessibility](accessibility.md).

| Key | Command |
|---|---|
| F2 | Rename |
| Delete (macOS: Cmd+Backspace) | Delete or remove the node |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut and paste files and folders; a copy pasted into its own folder is named like in Visual Studio (`Program - Copy.cs`, then `Program - Copy (2).cs`); a folder cannot be pasted into itself or a folder inside it (a message says so, as in Visual Studio) |
| Ctrl+[, S | Sync with Active Document (not while the cursor is in a text editor or the terminal, where Ctrl+[ is VS Code's Outdent Line and Escape; use the ◎ button or the command palette there) |
| Ctrl+K, Ctrl+E | [Code Cleanup](code-cleanup.md) of the open C# file (in the editor; the tree menu has it on solution, project, folder and file) |
| Alt+Up / Alt+Down | Move Up / Move Down in the [F# compile order](#f-compile-order) (F# projects) |
| Ctrl+Shift+B | Build the solution |
| F5 / Ctrl+F5 | Start with / without debugging |

### Selecting several nodes

**Selecting several nodes** works like in Visual Studio: Ctrl+click (macOS: Cmd+click) adds or removes a node, Shift+click selects the range from the last clicked node. Right-clicking a selected node opens the menu for the selection. Right-clicking a node outside the selection selects only that node.

These commands then act on all selected nodes that offer them, asking once:

- Delete, Remove from Solution, Remove (references, solution items)
- Copy, Cut (Paste puts them all into the target)
- dragging moves them together
- Build, Rebuild and Clean (one after the other)

The other commands act on the clicked node.

### Other menu entries

On the solution node, **Configure Startup Projects...** opens the tab for one startup project or a [profile of several](run-and-debug.md#startup-profiles-several-startup-projects), and **Configuration Manager...** the [Configuration Manager](configuration-manager.md).

Sync Namespaces, on projects and folders, is described in [Sync Namespaces](sync-namespaces.md); Remove Unused References..., on projects and their Dependencies node, in [Remove Unused References](remove-unused-references.md). **Properties** (last in a project's menu, or Alt+Enter) opens the project's [Properties tab](project-properties.md): Application, Build, Package and Debug pages.

As in Visual Studio, the entries that add something are in an **Add** submenu (on the solution, solution folders, projects and folders): New Item..., Existing Item..., New Folder and the others.

Every right-click menu, command by command: [Context menus](context-menus.md). All keys, including Visual Studio's in VS Code: [Keyboard shortcuts](keyboard-shortcuts.md).

## Drag and drop

Drag nodes to move them, as in Visual Studio. The row a drop would go into is highlighted; where a drop is not possible the pointer says so. Hovering a collapsed folder or solution folder for a moment opens it. After the drop the node it went into is open and the moved nodes are selected, so they stay in sight (a moved file is selected once its project has been evaluated again, a moment later; if you select something else before that, your selection stays).

| Drag | Onto | Does | With the copy key |
|---|---|---|---|
| Files, folders | A folder or a project; a file means the folder it is in | Moves them on disk, also to another project | Copies them |
| Projects | A solution folder, or the solution | Moves them in the solution file; the project stays where it is on disk | Moves |
| Solution folders | Another solution folder, or the solution; not into themselves | Moves them with everything in them | Moves |
| Solution items | Another solution folder | Moves the entry; the file stays where it is | Moves |
| Projects | Another project's Dependencies (or Projects under it) | Adds a project reference (`dotnet add reference`); refused onto the project itself, for a reference it has, and when it would make a circle | Adds a reference |

The copy key is Ctrl on Windows and Linux; on macOS Ctrl, Cmd or Option. Hold it while dropping.

- With several nodes selected, all of them are dragged; those that cannot go onto the target stay where they are.
- Without the mouse, as in Visual Studio: **Cut** (Ctrl+X) a project or solution folder, then **Paste** (Ctrl+V) on a solution folder or the solution moves it there, with the same rules and the same result as a drop. Cut files and folders cannot be pasted onto a solution folder (a message says so); several selected projects are cut together.
- Dependencies, packages, analyzers, generated files, linked files, unloaded projects and the solution itself cannot be dragged, and nothing can be dragged while a name is being edited.
- A file or folder whose name is taken in the target asks before replacing it, as Paste does. A project or solution folder whose name is taken in the target solution folder is not moved; a message says why.
- **Namespaces after a move:** after moving C# files, one question offers to update their namespaces to the new folder: Update All, Review Each or Skip (a single file gets a question of its own). Files whose namespace already fits are not counted, and copies keep their namespaces. Cut and Paste and renaming a folder ask the same way.
- **How namespaces are updated:** the update is the C# language server's "Change namespace" action, so the files that use the moved types follow (their `using` lines and qualified names). For a moved or renamed folder the extension first touches the project file's time, so the server reloads the project and sees the files at their new place.
- **Waiting for the language server:** until the server offers the action (up to 30 seconds after a move) a notification says it is waiting; Cancel stops waiting and changes the declaration only. Without a C# extension (or a project the server has not loaded) only the declarations change, and a warning says the files that use them were not updated.
- In a `.sln` file a move changes the `NestedProjects` lines (and the `SolutionItems` sections); in a `.slnx` file the `Name` of the moved solution folders and where the `<Project>` and `<File>` elements are. The rest of the file stays as it is.
- Files dropped from outside the tree (VS Code's Explorer, the file manager) are not taken.
- A project reference to a project with a target framework that does not fit is refused with the .NET SDK's message.

![Drag and drop in the Solution Explorer](images/drag-and-drop.gif)

## Dependencies

Every project has a Dependencies node, also one without packages or references (as in Visual Studio); right-click it for Manage NuGet Packages..., Add Project Reference..., Add Assembly Reference..., Add Service Reference... and Restore Dependencies. Under it:

| Node | Shows |
|---|---|
| **Analyzers** | The project's analyzers and source generators: from .NET, from NuGet packages and from projects referenced as analyzers. Generators expand to the files they generated in the last build; those open read-only |
| **Frameworks** | The shared frameworks the project uses, as MSBuild evaluates them: `Microsoft.NETCore.App`, and `Microsoft.AspNetCore.App` for web projects (the SDK adds them, they are not in the project file), plus any `<FrameworkReference>` you wrote. They have no menu: change them in the project file |
| **Packages** | The NuGet packages the project references, with their versions. With [Central Package Management](nuget.md#central-package-management) the version is the one MSBuild uses: from `Directory.Packages.props`, marked `override` when the project sets its own (`VersionOverride`), and packages every project gets (`GlobalPackageReference`) are listed too, marked `global`. Each package expands to the packages it depends on, as many levels deep as they go, with the versions the last restore resolved. A package with a newer stable version says so, muted ("4.3.0 available", from the same sources as the NuGet manager's Updates tab; `shinobi.nuget.checkForUpdates`); Update... on it opens the manager there |
| **Projects** | Project references. As in Visual Studio, each expands into what that project brings: its packages (which expand further, as under Packages) and its own project references (which expand in turn; a cycle stops where a project repeats), as the last restore resolved them. Private packages (`PrivateAssets="all"`), analyzer references and packages the shared framework already has (.NET 10 prunes those) do not flow on and are not shown |
| **Assemblies** | References to `.dll` files |

**Generated code is from the last build.** Builds started by this extension (Build, Rebuild, F5, tests) write what the source generators produce to `obj/<configuration>/<framework>/generated/`, and the tree shows that. A project that was up to date before needs one Rebuild. Packages expand once the project has been restored (a build restores too). Versions under Central Package Management show once MSBuild has evaluated the project (a moment after the solution opens; needs the .NET SDK).

## Errors in the tree

Files, folders, projects, solution folders and the solution with errors or warnings below them get a squiggly underline in the colour of the most severe one (red, yellow, blue for messages).

Hold the mouse over the name of such a node: a small box shows the name and what is below it ("1 error, 3 infos"). The box stays while the mouse is on it.

- Click a count ("1 error") to list those problems in the [Error List](error-list.md#problems-of-one-node), narrowed to that node and that severity.
- With more than one severity, click the name in the box to list all of the node's problems.

The markers come from the same place as the Error List's entries: the last build, as in Visual Studio, and for open files the C# language server's live results, which replace the build's (a fixed error loses its marker at once). Which severities are marked follows the Error List's Errors / Warnings / Messages toggles. See [Error List](error-list.md).

## Opening solutions

The extension opens the solution of the folder you opened: a `.sln` or `.slnx` directly in it. With several there, you pick one, and the choice is remembered for the workspace.

Close the pick without choosing and the Solution Explorer stays empty: it does not ask again until a solution file is added or removed there, or you use **Open Solution...**.

A folder whose solutions are all in its subfolders (a repository root with `src/App.sln`, or several solutions side by side) opens as a plain folder: no solution opens, nothing is asked, and the Solution Explorer shows **Open Solution...** and **Create New Project...**. The solution you open from there is the one that opens next time.

Such a folder still counts as a .NET folder: the Error List, the Endpoints Explorer and the extension's Ctrl+F5 are on (in a folder with neither solutions nor projects they are not).

| The folder you open has | What opens |
|---|---|
| one `.sln` or `.slnx` directly in it | that solution |
| several directly in it | the one you pick, once; it is remembered |
| solutions only in its subfolders (up to three levels down) | nothing; the Solution Explorer offers **Open Solution...** |
| no solution anywhere, but project files in it or its subfolders | the projects as a [temporary solution](#without-a-solution) |
| neither | nothing, and no notification |

The search below the folder goes three levels down and skips `bin`, `obj`, `node_modules` and hidden folders.

In a **multi-root workspace**, the rule applies to each folder: a solution directly in any of them opens (with several, you pick one); the projects of the folders without any solution open as a temporary solution; a folder with solutions only in its subfolders adds nothing. The folder that holds the solution is where its `.vscode/launch.json`, tasks and tool manifests go.

**WPF and Windows Forms projects on Linux and macOS.** A solution with projects for Windows (`net10.0-windows`) opens as usual, but those projects build there only with `EnableWindowsTargeting`. A message names them and offers to add it, see [Troubleshooting](troubleshooting.md#build-errors). Their apps still run only on Windows.

**Options...** in the toolbar's `...` menu opens the extension's settings on Visual Studio's Tools > Options pages ([Settings](settings.md#the-options-tab)).

**Open Solution...** in the toolbar's `...` menu (or **.NET: Open Solution...**), like Visual Studio's File > Open > Solution, lists the solutions and [solution filters](#solution-filters) of the workspace and offers **Browse...** for any other `.sln`, `.slnx` or `.slnf`. The solution you open is the one that opens next time.

### The C# language server's solution

In Visual Studio one solution is open for everything; in VS Code the C# language server (IntelliSense, rename, references) picks its own, from the setting `dotnet.defaultSolution`.

When the workspace has several solutions and you open another one here (Open Solution..., or Open in Solution Explorer), a question offers to load it in the language server too:

- **Load** sets `dotnet.defaultSolution` in the workspace settings (`.vscode/settings.json`, often shared with your team, hence the question) and has the running server open that solution. The setting is what it opens at its next start.
- **Reload Window:** the running server only adds projects, it never drops one. When the new solution leaves out projects the server has loaded, a notification offers **Reload Window**, after which the server has only the new solution's projects.
- **Not Now** leaves the language server as it is.

The question is not asked with a single solution (the C# extension opens it anyway), with OmniSharp, or for a temporary solution.

### Without a solution

A folder with projects (`.csproj`, `.vbproj`, `.fsproj`) and no solution, neither in it nor in its subfolders, opens like Visual Studio's temporary solution. The Solution Explorer shows a solution named after the folder with all of its projects (up to three levels down), marked **(not saved)**. Build, F5, tests and the NuGet manager work as with any solution.

Nothing is written into your folder until you change the solution itself (add or remove a project, a solution folder or a solution item, rename a project, Configuration Manager). Then it asks to save it first:

- **Save...** lets you choose where and whether `.slnx` or `.sln` (next to the projects by default).
- **Cancel** changes nothing.

**Save Solution As...** on the solution's context menu saves it without a change.

A folder without any project or solution shows no notification; the Solution Explorer's empty state offers **Open Solution...**, **Create New Project...** and your [recent projects and solutions](#recent-projects-and-solutions), with a **Getting started** link to the extension's walkthrough. A solution made with the wizard opens at once, one made directly in the folder with `dotnet new sln` opens by itself. Only then do the Error List and the extension's Ctrl+F5 come on (before, Ctrl+F5 and F5 stay VS Code's).

![A folder of projects as a temporary solution, "Shop (not saved)", with Save Solution As... on its menu](images/temporary-solution.png)

### Recent Projects and Solutions

Visual Studio's File > Recent Projects and Solutions: the solutions, solution filters and projects you opened last, newest first, with the folder each one is in. The list is the same in every window.

**Where you find it:**

- **Recent Projects and Solutions...** in the toolbar's `...` menu, or **.NET: Recent Projects and Solutions...** in the command palette;
- under **Open recent** in the Solution Explorer while no solution is open (a folder without one), like Visual Studio's start window.

**Opening one** works as **Open Solution...** does:

- in a folder of this window, it opens in the Solution Explorer;
- in another folder, the window reopens on that folder (as VS Code's File > Open Recent does), and the Solution Explorer opens it there;
- a project opens with the solution next to it that lists it, else on its own as a temporary solution.

**In a new window:** the window button on an entry of the list, or Ctrl+click (Cmd+click on macOS) under **Open recent**. This window stays as it is. One in a folder this window has open opens here: VS Code opens a folder in one window only.

**Pin to Top**, as in Visual Studio's start window: the pin button on an entry. Pinned entries are listed first (under **Pinned**), are not pushed off by newer ones, and do not count against the setting below. The same button unpins.

**Taking one off:** the **×** button. An entry whose file is gone asks whether to take it off.

How many recent entries the list keeps is the setting `shinobi.solution.recentCount` (10, Visual Studio's "Items shown in recently used lists"; `0` keeps no list).

VS Code's own File > Open Recent lists folders, workspaces and files, not solutions: it reopens a folder, and the solution it then opens is the one remembered for that folder. With several solutions or filters in one repository (`App.sln`, `App.Web.slnf`), or a project opened on its own, only this list opens the one you had.

### Opening a solution or project file

A `.sln`, `.slnx`, `.slnf` or project file opened in VS Code (a double-click in your file manager, `code App.slnx`, or File > Open File...) opens in the Solution Explorer on the file's folder:

- **A solution** opens as it is, also when the folder has others.
- **A project** opens, as in Visual Studio, with the solution in its folder or the folder above that lists it (the window then opens on the solution's folder), else as a temporary solution with exactly that project.

Where it opens:

- **A window without a folder** reopens on the file's folder. Reopening the window closes its editors: when one has unsaved changes, you are asked first.
- **A window with another folder or solution** (VS Code puts a file you open into the window you used last) stays as it is, and a new window opens on the file's folder with that solution, as Visual Studio opens a new instance for each solution (since version 1.7.0; before, the file opened there as text). The file's text tab that VS Code opened in the running window is closed.
- **A file in the window's own folder**, the solution that is open and its projects (Edit Project File of a project outside the folder) open as text, as a click in VS Code's Explorer does; to switch to another solution of the folder, use **Open in Solution Explorer** (below) or **Open Solution**.

The setting `shinobi.solution.openFolderOfFile` turns this off (the file then opens as text); without a folder, **Show Error List** and **Focus Solution Explorer** then say they need one, with a button that opens the file's folder.

In a window that is already open, right-click a `.sln`, `.slnx` or project file in VS Code's Explorer > **Open in Solution Explorer**: the Solution Explorer switches to it the same way (a project with the solution that lists it, else as a temporary solution), without reloading the window.

For the double-click, tell your system to open these files with VS Code (or VSCodium):

- **Windows**: right-click a `.sln` > Open with > Choose another app > Visual Studio Code, with *Always use this app*; the same for `.slnx` and `.csproj`.
- **macOS**: select a `.sln` > Get Info > Open with: Visual Studio Code > Change All...; the same for `.slnx` and `.csproj`.
- **Linux**: file managers see these files as plain text, so give them types of their own: a solution and a C#, Visual Basic and F# project, each with the icon the Solution Explorer shows ([file-icons](file-icons/README.md)), opened in a new window (with an editor already running, a plain `code` gives the file to the window you have open, which then opens a new window on it). Run this in a terminal, with `codium` or `code-oss` in the first line for VSCodium or Code - OSS:

  ```bash
  editor=code
  mkdir -p ~/.local/share/mime/packages ~/.local/share/applications ~/.local/share/icons/hicolor/scalable/mimetypes
  cat > ~/.local/share/mime/packages/visual-studio-solution.xml <<'XML'
  <?xml version="1.0" encoding="UTF-8"?>
  <mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
    <mime-type type="text/x-vs-solution"><comment>Visual Studio solution</comment><icon name="text-x-vs-solution"/><sub-class-of type="text/plain"/><glob pattern="*.sln" weight="80"/><glob pattern="*.slnx" weight="80"/></mime-type>
    <mime-type type="text/x-vs-csproj"><comment>C# project</comment><icon name="text-x-vs-csproj"/><sub-class-of type="text/plain"/><glob pattern="*.csproj" weight="80"/></mime-type>
    <mime-type type="text/x-vs-vbproj"><comment>Visual Basic project</comment><icon name="text-x-vs-vbproj"/><sub-class-of type="text/plain"/><glob pattern="*.vbproj" weight="80"/></mime-type>
    <mime-type type="text/x-vs-fsproj"><comment>F# project</comment><icon name="text-x-vs-fsproj"/><sub-class-of type="text/plain"/><glob pattern="*.fsproj" weight="80"/></mime-type>
  </mime-info>
  XML
  for type in solution csproj vbproj fsproj; do
    curl -fsSL -o ~/.local/share/icons/hicolor/scalable/mimetypes/text-x-vs-$type.svg \
      https://raw.githubusercontent.com/hempe/vscode-dot-studio/master/docs/file-icons/text-x-vs-$type.svg
  done
  cat > ~/.local/share/applications/$editor-solution.desktop <<DESKTOP
  [Desktop Entry]
  Type=Application
  Name=$editor (solution)
  Exec=$editor --new-window %F
  Icon=$editor
  MimeType=text/x-vs-solution;text/x-vs-csproj;text/x-vs-vbproj;text/x-vs-fsproj;
  NoDisplay=true
  DESKTOP
  update-mime-database ~/.local/share/mime
  update-desktop-database ~/.local/share/applications
  gtk-update-icon-cache -f -t ~/.local/share/icons/hicolor
  for type in solution csproj vbproj fsproj; do xdg-mime default $editor-solution.desktop text/x-vs-$type; done
  ```

  Restart the file manager to see the icons (`thunar -q`, `nautilus -q`). To undo: delete what they wrote (`visual-studio-solution.xml`, the `-solution.desktop` launcher and the four `text-x-vs-*.svg` icons) and run the three `update-` commands again.

## Other project types

Besides C#, Visual Basic and F# projects, the tree shows any MSBuild project the solution lists (a file ending in `proj`; asked for in vscode-solution-explorer's #327), for example:

- a SQL database project (`.sqlproj`);
- the JavaScript project of Visual Studio's "ASP.NET Core with React" (Angular, Vue) templates (`.esproj`);
- shared projects (`.shproj`), Docker Compose (`.dcproj`), WiX installers (`.wixproj`), C++ (`.vcxproj`), Python (`.pyproj`).

They show with their files and can be built, and that is all: no Dependencies, NuGet, references, Properties or run.

![Other project types: a SQL database project (Db, database icon) and a JavaScript project (web.client, braces) open with their files, Docker Compose and a shared project with the plain project icon](images/any-project-types.png)

- **Icons:** a database for a SQL database project, braces in JavaScript yellow for a JavaScript project, the plain project icon for the others (unless your file icon theme has one for the file type).
- **Files:** what MSBuild says the project contains, as for .NET projects (an SDK-style `.sqlproj` lists its `.sql` files, an `.esproj` everything but `node_modules`).
- **Files when MSBuild cannot read the project:** a shared project or a C++ project needs Visual Studio's MSBuild, which `dotnet msbuild` does not have. Such a project shows the files its project file lists, as Visual Studio does: a shared project the files of its `.projitems` (not the `.projitems` itself), a C++ or old-style SQL project its items. Show All Files adds the other files of its folder. The tooltip says MSBuild could not read it.
  - Only an SDK-style project alone in its folder (its SDK would include what is there) shows the files in its folder, without `bin`, `obj` and `node_modules`.
- **Docker Compose files:** a `.dcproj` shows its `docker-compose*.yml` and `.dockerignore`. Visual Studio puts it next to the `.sln`, and it never lists the rest of the repository. `dotnet msbuild` reads it with the Docker SDK that comes with the .NET SDK; without it, the tree falls back to these files.
- **Menu:** Edit Project File, Unload Project, Add > Existing Item..., New Folder and New File, Cut and Paste, Rename (F2: the project file and its solution entry), Remove and Delete, Build, Rebuild, Clean, Copy Full Path, Reveal in File Explorer, Open in Terminal ([Context menus](context-menus.md)).
- **Build** runs `dotnet build` on the project, as for any project. An SDK-style `.sqlproj` (Microsoft.Build.Sql) builds its `.dacpac`. An `.esproj` (Microsoft.VisualStudio.JavaScript.Sdk) runs `npm install` and the `build` script of its `package.json`, and npm's output is in the build's terminal, so node and npm must be installed. Both SDKs come from NuGet on the first build.
- **Solution builds and failures:** a project whose SDK needs Visual Studio fails with MSBuild's message saying so. Building the solution builds them with the rest, as `dotnet build` of the solution does (a shared project is never built by itself: its files are built with the projects that import it).
- **Add** > **Existing Project...** offers these project files too.
  - `dotnet sln add` adds the SQL, JavaScript, Docker Compose and WiX projects.
  - The types it cannot read without Visual Studio (`.shproj`, `.vcxproj`, `.pyproj`, `.njsproj`, `.wapproj`) and a plain `.proj` get the solution entry Visual Studio writes (its project type and the project's own GUID), in the .sln or the .slnx.
  - Such a project gets no configuration mappings: a shared project needs none, for the others tick Build in the [Configuration Manager](configuration-manager.md).

## .sln and .slnx

`.slnx` is the current solution format (XML, readable diffs), the default since the .NET 10 SDK and supported by Visual Studio 2022 17.13 and later. When a `.sln` opens, you are offered to convert it:

- **Convert** runs `dotnet sln migrate` (needs the .NET SDK 9.0.200 or later), which writes the `.slnx` next to the `.sln` with the same projects, solution folders and configurations. Then you choose whether to delete the `.sln`: teammates on Visual Studio before 2022 17.13 still need it, and with both files you are asked which solution to open each time. The `.slnx` opens either way; the startup project and Debug/Release stay as they were.
- **Not Now** asks again next time; **Don't Ask Again** never asks again for this solution in this workspace.

There is no offer when a `.slnx` of the same name already exists.

**Remove from Solution** edits either file as Visual Studio does: the project's entry, its configuration lines and the other projects' build dependencies on it go; solution folders stay, also empty ones and the one the project leaves empty. The rest of the file keeps its text, line ends and byte order mark.

## Unload and reload projects

**Unload Project** on a project (like Visual Studio's) leaves it out of solution builds. The project stays in the tree, greyed out as "(unloaded)", collapsed and without files, and its menu shrinks to Reload Project, Edit Project File, Remove, Delete and the path commands. Build, Rebuild, Clean and Restore on the solution (and Ctrl+Shift+B) then run through a solution filter of the other projects, which the extension writes to your temp folder.

**Reload Project** takes it back and, as in Visual Studio, reads it again: the project file, MSBuild's list of its files and the open folders, so files changed outside VS Code show as they are on disk.

![Unload Project on two projects at once (Ctrl+click): the question about the unsaved file in Shop.Worker, Don't Save, both greyed out as (unloaded); then Reload Project](images/unload-reload.gif)

Unloaded projects are remembered per workspace and solution, not stored in the solution file. A loaded project that references an unloaded one still builds it, and building the unloaded project itself (or starting it with F5) still works.

As in Visual Studio:

- **Several projects at once**: select them with Ctrl+click, then Unload Project or Reload Project acts on all selected projects that offer it, in one change.
- **Reload Project with an unsaved project file** asks first: "Shop.Web.csproj has unsaved changes. Save them before reloading?" **Save** saves and reloads, **Don't Save** reloads from the file on disk (the editor keeps your changes), **Cancel** does nothing.
- **Unload Project closes the project's editors** (the project file itself stays open, for Edit Project File). With changed files among them it asks once: "Shop.Core has unsaved changes in 1 file. Save them before unloading?" **Save All** saves them, **Don't Save** drops the changes, **Cancel** keeps the project loaded and the editors open.
- **Load Direct Dependencies** and **Load Entire Dependency Tree** on a loaded project reload the unloaded projects it references, directly or also through other projects. They show only when the project references an unloaded project.
- **Show Unloaded Projects** / **Hide Unloaded Projects** on the solution's menu shows or hides the unloaded projects, for the session. They show by default, except with a [solution filter](#solution-filters) open. Show All Files always shows them; while it is on, neither command is offered.
- **Sync with Active Document** on a file of an unloaded project says so ("Product.cs belongs to Shop.Core, which is unloaded.") instead of finding nothing.

### Unloaded projects and IntelliSense

As in Visual Studio, an unloaded project is gone for IntelliSense too. With the C# extension, the language server opens a solution filter of the other projects (`.vs/<solution>/<solution>.slnf`, with a `.gitignore` of `*` next to it, so it never reaches git), named in `dotnet.defaultSolution` in the workspace settings. There are no squiggles in the unloaded project's files, and rename and other refactorings leave it alone.

The running language server keeps the projects it has loaded until the window reloads (it adds what it opens and drops nothing). So Unload Project and opening a solution filter offer **Reload Window** once; until then the unloaded project still has IntelliSense and its warnings in Problems.

Reload Project puts the setting back (the solution itself when the workspace has several, else no setting). After a manual restart of the language server (.NET: Restart Language Server) it opens the whole solution again until the next Unload or the next start of VS Code.

### Unavailable projects

A project the solution lists but whose file is missing (a branch without it, a project not cloned) shows as **(unavailable)**, greyed out, as in Visual Studio: its menu has only Remove from Solution and Copy Full Path, and solution builds leave it out instead of failing.

## Solution filters

A solution filter (`.slnf`, Visual Studio's) opens a solution with only some of its projects loaded, for big solutions where you work on a few projects.

- **Open Solution...** lists the `.slnf` files of the workspace next to the solutions, and **Browse...** takes any `.slnf`. **Open in Solution Explorer** on a `.slnf` in VS Code's Explorer opens it too. A `.slnf` opened in VS Code without a folder reopens the window on the folder that holds the filter and its solution. The filter is what opens next time. In the editor a `.slnf` is a *Solution Filter* with JSON colours.
- The projects outside the filter are unloaded and hidden; empty solution folders stay. The solution row shows a funnel on its icon and, after its name, the filter's name and how much of the solution it loads: **Contoso** Shop (2 of 9 projects).
- Unload Project, Reload Project and the Load commands change the session only, never the `.slnf` file (often a shared file in git). What you change is remembered per filter and comes back when you open it again; when the `.slnf` file changes (a pull), the open filter opens again right away and starts over from the file. A deleted `.slnf` leaves the open filter as it is. A project added to the solution after the filter was saved comes in unloaded.
- **Save As Solution Filter...** on the solution's menu saves the loaded projects as a `.slnf` in Visual Studio's format (paths relative, projects with backslashes, so it works on other machines, in Visual Studio and with older MSBuild on Windows). The save dialog starts at the open filter (to update it) or next to the solution. The saved filter is then the open one. It is offered when the solution has unloaded projects or a filter is open.
- **Rename** of the solution while a filter is open keeps the filter open: the `.slnf` then names the new solution file (the rest of the file stays as it was), and what you loaded and unloaded stays.
- Builds of the solution (Build, Rebuild, Clean, Restore, Ctrl+Shift+B) build only the loaded projects, and the C# language server opens only them (as for [Unload Project](#unload-and-reload-projects)).

A folder with a solution and a filter still opens the solution: as in Visual Studio, a filter opens only when you choose it.

![A solution filter open: "Contoso Shop (2 of 9 projects)" with the funnel, and the solution's menu with Show Unloaded Projects and Save As Solution Filter...](images/solution-filter.png)

## Large solutions

How fast the Solution Explorer is on a very large solution, and what to know when yours is that big.

Measured on a generated solution of 500 SDK-style class libraries in 20 nested solution folders, 20,000 files (40 per project), project references and three packages from a private feed (`scripts/big-solution/generate.mjs` writes it, `.sln` and `.slnx`; `src/test/e2e/probe-big-solution.mjs` measures it in VS Code). A laptop with 16 threads and 30 GB of memory, VS Code under Xvfb without a GPU, without a C# extension (the language server's load is its own):

| What | Time |
|---|---|
| The tree's first row after the window opened | 2–3 s (the solution node; it opens with its 20 folders in 0.3 s) |
| MSBuild reads every project (in the background, the tree works meanwhile) | 29 s (`.slnx`) to 39 s (`.sln`); 8 `dotnet msbuild` at once, about 210–270 s of their CPU |
| Open a solution folder, 560 rows showing | 45 ms |
| Click a row, or move with the arrow keys, 560 to 850 rows showing | 13–27 ms (one or two frames) |
| Type-to-find (typing a project's name) | 14 ms for the last key |
| Open a project (40 files), a folder in it | 60–80 ms |
| Show All Files on a project, on and off | 0.2–0.5 s |
| Sync with Active Document (a file of a closed project) | 0.2 s |
| NuGet manager for the solution: Installed, Updates | 0.15–0.6 s, 0.15–0.25 s |
| `dotnet build` of the whole solution (`-m:6`) | 27 s |

The extension host stays at 230–330 MB, the whole window (VS Code with its processes, the 8 MSBuild processes at their peak) at 2.5 GB.

What to know with a solution of this size:

- **MSBuild reads every project once after opening**, at most half the processor's threads at a time; a project's tree shows its files from disk until then. A changed project file, or a props file it imports, is read again; a `Directory.Build.props` that every project imports makes MSBuild read all of them again, the same half minute in the background; [unloading projects](#unload-and-reload-projects) or opening a [solution filter](#solution-filters) leaves them out.
- **Every visible row is in the page** (no virtualization): a click or a key renders only the rows it changes, but each row is still laid out by the page, so many thousands of open rows (hundreds of projects open with their folders) make scrolling and opening slower; close what you don't need (**Collapse All** in the toolbar).
- **The search in the tree** is Visual Studio's type-to-find (type the start of a name); for files by name use VS Code's Go to File (Ctrl+P), which is not slowed by the solution.
- The NuGet manager reads packages from feeds; a local folder as a package source is used by restore but not listed in the manager ([NuGet](nuget.md)).

## Moving the Solution Explorer

The Solution Explorer can sit in four places, chosen with `shinobi.solutionExplorer.location`:

- `sidebar` (default): its own icon in the activity bar, the side bar on the left. Choosing it brings the Solution Explorer back from wherever another value put it.
- `secondary-sidebar`: the side bar on the right, like Visual Studio's.
- `explorer`: a section of VS Code's Explorer, under the files (as vscode-solution-explorer has it); the activity bar icon goes away. Expand it from the Explorer, or press Ctrl+Alt+L.
- `manual`: the extension does not move it; it stays where you drag it.

The change applies right away, no reload. [Endpoints Explorer](http-files.md#endpoints-explorer), below the Solution Explorer, moves with it (not with `manual`).

- **Set while VS Code was closed** (settings sync, the settings file): the value applies at the next start.
- **Already applied before:** a start leaves the Solution Explorer where it is and shows it without taking the focus, so a Ctrl+P pressed while VS Code opens stays open.
- **Dragged elsewhere:** if you drag the Solution Explorer elsewhere, it stays there until you change the value.

To hide VS Code's Explorer once the Solution Explorer is where you want it, and to share that layout with your team, see [Tidying up VS Code](tidying-up-vs-code.md).

![The Solution Explorer in VS Code's Explorer, under the files (location: explorer); no icon of its own in the activity bar](images/explorer-location.png)
