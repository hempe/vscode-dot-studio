# Error List

Visual Studio's Error List, in the panel next to Problems, Output and Terminal: errors, warnings and messages as a table.

| Column | |
|---|---|
| (severity) | Error, warning or message |
| Code | The diagnostic code (CS0103, CA1822, IDE0090, ...), linked to its documentation |
| Description | The message |
| Project | The project of the file |
| File, Line | Where it is; double-click or Enter opens the file at the line |

- **Errors / Warnings / Messages** toggles show or hide each severity. Messages are infos and suggestions (the editor's `···` hints), which VS Code's Problems panel never shows; they are off by default. The toggles are the settings `shinobi.diagnostics.showErrors`, `showWarnings` and `showInfos`, and also decide which markers the [Solution Explorer](solution-explorer.md#errors-in-the-tree) shows.
- **Sort** by any column (click its header), **search** all columns, and **filter** Code, Project and File by their values (the filter icon in the header), like Visual Studio's column filters.
- **Resize** a column by dragging the right border of its header; a double click on the border sets the width back. The widths are kept while the panel is open, not across restarts.
- The tab badge shows the number of errors the list shows: those of the node it is narrowed to (see below), and none while Errors is toggled off.

## Problems of one node

Rest the mouse on the name of a node with a squiggle in the Solution Explorer and click the text of the box that opens ("1 error, 3 infos"): the Error List opens with only the problems of the files that node's marker adds up (a file, a folder, a project, a solution folder). A chip with the node's name appears in the toolbar; click it to show the whole solution again. The toggles' counts and the tab badge then are the node's.

## Where the entries come from

Live for open files, like Visual Studio's default ("Build + IntelliSense"):

1. **The last build.** Build, Rebuild and F5's pre-build run with VS Code's `$msCompile` problem matcher; their errors and warnings are reliable for the whole solution, as in Visual Studio after a build. Files that are not open keep the build's entries until the next build.
2. **The C# language server**, live, for open files. Once it has reported on an open file, its results replace the build's entries for that file: an error you fix leaves the Error List (and its marker the Solution Explorer) at once, without a build, and a new one shows as you type. Right after opening a file the build's entries stay until the server's first report.

- **A file you close** keeps the errors and warnings the language server last reported for it, not the build's: a fixed error does not come back, one still there stays. The next build lists the build's result again.
- **A file open in two editors** stays live until its last editor closes: closing one of them changes nothing.
- Only code files (`.cs`, and `.fs` / `.vb` where a language server reports on them) are live; project files and the rest keep the build's entries.
- No background analysis of the whole solution is switched on. For live errors in all files, set `"dotnet.backgroundAnalysis.compilerDiagnosticsScope": "fullSolution"` (heavy on big solutions: it analyzes every file of every project; on a 50-project solution leave it on `openFiles` and rely on the build).

The same problem from both sources shows once.

**Known issue:** building a single project doesn't clear errors that an earlier solution build reported for other projects; build the solution again.
