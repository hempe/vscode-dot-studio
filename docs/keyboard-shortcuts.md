# Keyboard Shortcuts

Keys for Windows and Linux; on macOS use Cmd instead of Ctrl where VS Code does (Delete in the tree is Cmd+Backspace).

Change any of them in VS Code's Keyboard Shortcuts editor (Ctrl+K Ctrl+S).

## This extension

The keys this extension adds:

| Key | Command | Where |
|---|---|---|
| Ctrl+F5 | Start Without Debugging: runs the startup project without the debugger (under `dotnet watch` with [Hot Reload on Ctrl+F5](run-and-debug.md#hot-reload-on-ctrlf5)) | Anywhere, while not debugging (but see the next rows) |
| F5 | Debug C# File: builds the [single .cs file](run-and-debug.md#a-single-cs-file-file-based-apps) and starts it in the debugger | The editor of a .cs file of no project (a file-based app), while not debugging |
| Ctrl+F5 | Run C# File: `dotnet run` on that file, without the debugger | The same |
| Ctrl+[, S | Sync with Active Document: selects the active editor's file in the Solution Explorer (macOS: Cmd+[, S) | Not in a text editor or the terminal (Ctrl+[ is VS Code's Outdent Line there; use the ◎ button or the command palette) |
| Ctrl+K, Ctrl+E | Code Cleanup of the open C# file (macOS: Cmd+K, Cmd+E) | C# editor |
| Ctrl+Shift+B | Run Build Task: VS Code's own (the solution's Build by default), once the C# extension's restore is done ([Builds wait for the C# extension's restore](run-and-debug.md#builds-wait-for-the-c-extensions-restore)); macOS: Cmd+Shift+B | In a .NET workspace |
| Ctrl+Alt+E | Exception Settings: the exception types the debugger breaks on ([Exception Settings](run-and-debug.md#exception-settings)) | In a .NET workspace |
| Ctrl+Alt+L | Focus Solution Explorer. Some Linux desktops (XFCE, KDE) lock the screen with it; rebind one or the other | Anywhere |
| Ctrl+C | Copy the file or folder (macOS: Cmd+C) | Solution Explorer |
| Ctrl+X | Cut the file, folder, project or solution folder (Paste moves it) (macOS: Cmd+X) | Solution Explorer |
| Ctrl+V | Paste into the project or folder; a cut project or solution folder into a solution folder or the solution (macOS: Cmd+V) | Solution Explorer |
| F2 | Rename | Solution Explorer |
| F2 | Rename Symbol; when the file is named after the type renamed, offers to rename the file too (also from the context menu and the palette) | C# editor |
| Delete | Delete a file or folder; remove a solution folder, solution item or reference (macOS: Cmd+Backspace) | Solution Explorer |
| Ctrl+Shift+A | Add > New Item... (macOS: Cmd+Shift+A); on the solution or a solution folder, a new solution item | Solution Explorer, on the solution, a solution folder, a project or folder |
| Shift+Alt+A | Add > Existing Item... | Solution Explorer, on a project or folder |
| Shift+Alt+A | Add > Existing Item... on the solution or a solution folder: an existing file as a solution item | Solution Explorer, on the solution or a solution folder |
| Alt+Enter | Properties of the project: its Properties tab (Application, Build, Package, Debug) | Solution Explorer, on a project |
| F4 | Properties of the file: Build Action, Copy to Output Directory, Custom Tool ([File Properties](file-properties.md)) | Solution Explorer, on a file |
| Alt+Up | Move Up: one place up in the F# compile order ([F# compile order](solution-explorer.md#f-compile-order)) | Solution Explorer, on a file or folder of an F# project |
| Alt+Down | Move Down: one place down in the F# compile order | Solution Explorer, on a file or folder of an F# project |

Keys in the Solution Explorer act on the node that has focus. Which commands each node offers: [Context menus](context-menus.md).

### Moving around the tree

The Solution Explorer moves like VS Code's own trees:

| Key | |
|---|---|
| Up / Down | Previous / next node |
| Right | Expand |
| Left | Collapse, or go to the parent |
| Enter | Open a file; expand or collapse anything else |
| Space | Select the focused node |
| Ctrl+click / Shift+click | Add a node to the selection / select a range (macOS: Cmd+click) |
| Home / End | First / last node |
| Page Up / Page Down | 10 nodes up / down |
| Letters | Jump to the next node whose name starts with what you type (within a second: `pr` finds `Program.cs`); the same letter again goes to the next match |

### Error List

Double-click a row or press Enter on it to open the file at the line.

The rows are one Tab stop: Up/Down, Home/End and Page Up/Page Down move between them. Tab moves on to the links in the focused row (the code's help page, addresses in the description); Enter on a link opens it.

| Key | Action |
|---|---|
| Ctrl+C (macOS: Cmd+C) | Copy the selected text, or without a selection the focused row with the column names, tab-separated, as Visual Studio copies it |

### Exception Settings, the NuGet manager and the wizards' lists

Each list is one Tab stop, as in Visual Studio; the keys inside it ([Accessibility](accessibility.md#keyboard)):

| Key | |
|---|---|
| Up / Down, Home / End, Page Up / Page Down | Move in the list (Exception Settings, the NuGet manager's packages, the templates of Add New Item, Add New Project and Add New Scaffolded Item) |
| Right / Left | Exception Settings: open the category or go to its first type / go back to the category or close it. NuGet manager tabs: the next / previous tab |
| Space | Exception Settings: tick Break When Thrown (on the category: every type). NuGet manager, Updates and Consolidate: tick the selected package |
| Letters | Exception Settings and the templates: jump to the entry whose name starts with what you type |

## Visual Studio's keys in VS Code

What a Visual Studio user reaches for, and what it is in VS Code (with the C# extension). Most of debugging and navigation is the same.

| Visual Studio | VS Code | |
|---|---|---|
| F5 | F5 | Start debugging (the `Startup` configuration by default); continue |
| Ctrl+F5 | Ctrl+F5 | Start without debugging (this extension) |
| Shift+F5 | Shift+F5 | Stop debugging |
| Ctrl+Shift+F5 | Ctrl+Shift+F5 | Restart debugging |
| F9 | F9 | Toggle breakpoint |
| F10 / F11 / Shift+F11 | F10 / F11 / Shift+F11 | Step over / into / out |
| Ctrl+Shift+B | Ctrl+Shift+B | Build the solution (this extension's default build task) |
| F12 | F12 | Go to definition |
| Ctrl+F12 | Ctrl+F12 | Go to implementation |
| Shift+F12 | **Shift+Alt+F12** | Find all references (Shift+F12 peeks at them) |
| Ctrl+. | Ctrl+. | Quick actions and refactorings |
| Ctrl+R, Ctrl+R | **F2** (in the editor) | Rename symbol |
| Ctrl+K, Ctrl+C / Ctrl+K, Ctrl+U | Ctrl+K Ctrl+C / Ctrl+K Ctrl+U | Comment / uncomment lines (also Ctrl+/) |
| Ctrl+K, Ctrl+D | **Shift+Alt+F** (Linux: Ctrl+Shift+I) | Format document |
| Ctrl+T / Ctrl+, | **Ctrl+P** (files), **Ctrl+T** (symbols) | Go to all |
| Ctrl+R, T / Ctrl+R, Ctrl+T | **Ctrl+; C** / **Ctrl+; Ctrl+C** | Run / debug the test at the cursor |
| Ctrl+R, A | **Ctrl+; A** | Run all tests |
| Ctrl+K, Ctrl+E | Ctrl+K, Ctrl+E | Code Cleanup (this extension: format, unused usings, `.editorconfig` fixes; no sorting of usings) |
| Ctrl+[, S | Ctrl+[, S | Sync with Active Document (this extension) |
| Ctrl+Alt+L | Ctrl+Alt+L | Focus the Solution Explorer (this extension) |
| Ctrl+\\, E | **.NET: Show Error List** (no key; VS Code's Ctrl+\\ splits the editor) | Show the Error List, a tab in the panel |

## Changing keys

Every key can be changed in VS Code:

1. Open VS Code's **Keyboard Shortcuts** (Ctrl+K Ctrl+S).
2. Search for `shinobi` or `.NET`: every command of this extension is there, including the Solution Explorer's menu commands, which the command palette hides.
3. Change a key, remove it, or give a key to a command that has none, e.g. **.NET: Show Error List**.

Your changes are kept in your `keybindings.json` and survive updates.

The Solution Explorer keys have a condition (`shinobi.solutionExplorer.focusedNodeType =~ ...`) so they only act on the tree; keep it when you change their key, or Ctrl+C would copy tree nodes everywhere.

