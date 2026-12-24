# Error List

Visual Studio's Error List, in the panel next to Problems, Output and Terminal: errors, warnings and messages as a table.

| Column | |
|---|---|
| (severity) | Error, warning or message |
| Code | The diagnostic code (CS0103, CA1822, IDE0090, ...), a link to its help page when it has one, as in Visual Studio |
| Description | The message; web addresses in it (`https://...`) are links |
| Project | The project of the file |
| File, Line | Where it is; double-click or Enter opens the file at the line |

- **Errors / Warnings / Messages** toggles show or hide each severity. Messages are infos and suggestions (the editor's `···` hints), which VS Code's Problems panel never shows; they are off by default. The toggles are the settings `shinobi.diagnostics.showErrors`, `showWarnings` and `showInfos`, and also decide which markers the [Solution Explorer](solution-explorer.md#errors-in-the-tree) shows.
- **Sort** by any column (click its header), **search** all columns, and **filter** Code, Project and File by their values (the filter icon in the header), like Visual Studio's column filters.
- **Links** open in the browser: the code's help page (the analyzer's own link, or Microsoft Learn for CS, IDE, CA and NETSDK codes) and the addresses in a description. VS Code asks first for a site that is not a trusted domain. With the keyboard, Tab reaches the links of the focused row and Enter opens the link; Enter on the row itself still opens the file.
- **Right-click a row** for its menu: **Copy**, **Show Error Help** (when the code has a help page) and **Go To Location** (opens the file at the line); the full list is in [Context menus](context-menus.md#error-list). VS Code's own Cut, Copy and Paste are not in it.
- **Copy** and **Ctrl+C** copy the text you selected, when you selected some (Visual Studio can't select text in its Error List). Without a selection they copy the row as Visual Studio does: a line with the column names, then the row, separated by tabs (pasted into a spreadsheet, each column lands in its own cell), with the file's full path:

  ```
  Severity	Code	Description	Project	File	Line
  Warning	CS0168	The variable 'e' is declared but never used	Shop.Core	/src/Shop.Core/Orders/Order.cs	15
  ```

  The list has no multiple selection: Copy copies the row you right-clicked, Ctrl+C the focused row.
- **Resize** a column by dragging the right border of its header; a double click on the border sets the width back. The widths are kept while the panel is open, not across restarts.
- The tab badge shows the number of errors the list shows: those of the node it is narrowed to (see below), and none while Errors is toggled off.
- The Error List is there only in a folder with a solution or project file. **Show Error List** elsewhere (no folder, or a folder without `.sln`, `.slnx` or project files) says why, with a button to open a folder.

## In the status bar

The status bar shows the Error List's errors and warnings next to Problems' counter, with the same icons: `⊗ 2 ⚠ 3`. A click opens the Error List; the tooltip names the counts and where they come from. It counts what the Error List lists (see [Where the entries come from](#where-the-entries-come-from)): the last build's errors and warnings, with the language server's live ones replacing them for open files. Problems' counter counts VS Code's own list, where the build's and the language server's entries of a file are both listed, so the two can differ. The counts are those of the whole solution, whatever the toggles and the node the list is narrowed to.

![The status bar of the Contoso sample: Problems' counter, then the Error List's entry (0 errors, 2 warnings) with its tooltip: 0 errors, 2 warnings, where the entries come from, and that a click shows the Error List](images/error-list-status-bar.png)

The entry shows where the Error List does (a folder with a solution or project). The setting `shinobi.errorList.statusBar` (`false`) takes it out of the status bar; right-click the status bar to hide it for now.

## Problems of one node

Rest the mouse on the name of a node with a squiggle in the Solution Explorer and click the text of the box that opens ("1 error, 3 infos"): the Error List opens with only the problems of the files that node's marker adds up (a file, a folder, a project, a solution folder). A chip with the node's name appears in the toolbar; click it to show the whole solution again. The toggles' counts and the tab badge then are the node's.

## Where the entries come from

Live for open files, like Visual Studio's default ("Build + IntelliSense"):

1. **The last build.** Build, Rebuild and F5's pre-build run with VS Code's `$msCompile` problem matcher; their errors and warnings are reliable for the whole solution, as in Visual Studio after a build. Files that are not open keep the build's entries until the next build.
2. **The C# language server**, live, for open files. Once it has reported on an open file, its results replace the build's entries for that file: an error you fix leaves the Error List (and its marker the Solution Explorer) at once, without a build, and a new one shows as you type. Right after opening a file the build's entries stay until the server's first report.

- **A file you close** keeps the errors and warnings the language server last reported for it, not the build's: a fixed error does not come back, one still there stays. The next build lists the build's result again (also a build task of your own in `tasks.json`).
- **A file open in two editors** stays live until its last editor closes: closing one of them changes nothing.
- Only code files with a language server are live: `.cs` with either C# extension (Microsoft's or the Open VSX one, `muhammad-sammy.csharp`, which VSCodium uses), `.fs` / `.fsi` with [Ionide](https://ionide.io). Without Ionide an F# file keeps the build's entries while it is open, as do `.vb` files (VS Code has no Visual Basic language server), project files and the rest.
- A build's entries are told apart by `$msCompile`'s source (`cpp`) or by the project MSBuild appends to each message (`[...\Api.csproj]`): a build task of your own with another problem matcher counts as a build as long as its messages keep that project.
- On Windows, a build task of your own in `tasks.json` can report a message's path cut to its file name (`\Order.cs`) ([#70](https://github.com/hempe/vscode-dot-studio/issues/70)). Since 1.6.0 the Error List looks for the file in the folder of the project MSBuild names at the end of the message, so a file directly in its project's folder is listed under its project and opens. A file in a subfolder (`Orders\Order.cs`) can't be found this way, because the output no longer says which subfolder: its entry is still listed under Miscellaneous Files and a double-click cannot open it (the extension doesn't guess by file name, which could open another file of the same name). The cause is the build's output, not the Error List: in a `shell` task (PowerShell) the lines MSBuild writes arrive broken at the terminal's width, so the folders end up on the line before (`...\Shop.Core\Orders\` and then `Order.cs(15,13): warning CS0168: ...`), and the project MSBuild names at the end is cut off as well. The problem matcher only reads the second line. A long line the shell writes itself (an `echo`) arrives whole, and so does `dotnet msbuild` run as a `"type": "process"` task (`"command": "dotnet"`, the arguments in `args`; tested on GitHub's Windows runner): **on Windows, write your build tasks as `process` tasks** when you use the Error List or the Problems panel. Pass `-tl:off` and `/consoleloggerparameters:NoSummary;ForceNoAlign` as well, the settings the extension's own builds use. If you keep a `shell` task, keep the second argument in quotes, because PowerShell treats `;` as the end of a command. The extension's own Build, Rebuild and F5 pre-build don't have this problem.
- No background analysis of the whole solution is switched on. For live errors in all files, set `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"` (heavy on big solutions: it analyzes every file of every project; on a 50-project solution leave it on `openFiles` and rely on the build).

The same problem from both sources shows once.

To get more warnings than the built-in rules give (analyzer packages such as Roslynator and Meziantou, `AnalysisMode`, code style in the build) and to change a rule's severity (also from Ctrl+. on the diagnostic), see [Code analysis](code-analysis.md).

**Known issue:** building a single project doesn't clear errors that an earlier solution build reported for other projects; build the solution again.
