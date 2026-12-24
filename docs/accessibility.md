# Accessibility

The extension's views (the Solution Explorer, the Error List, the NuGet manager and the tabs it opens: the wizards, Project and File Properties, Configuration Manager, Configure Startup Projects, Options, Exception Settings, Publish, the Entity Framework and Connected Services forms) work with the keyboard alone, with a screen reader, and in VS Code's High Contrast themes. VS Code's own parts (menus, the Command Palette, the Testing view, the terminal) are VS Code's; see [VS Code's accessibility](https://code.visualstudio.com/docs/configure/accessibility/accessibility).

## Keyboard

- **Solution Explorer:** Up/Down move, Right expands (on an expanded node: its first child), Left collapses or goes to the parent, Home/End, Page Up/Page Down, Enter opens a file or expands a node, Space selects. Type the start of a name to jump to it. The menu key or Shift+F10 opens the context menu of the focused node, and the commands' keys (F2, Delete, Alt+Enter...) act on it: [Keyboard shortcuts](keyboard-shortcuts.md).
- **Tabs and forms:** Tab and Shift+Tab go through every control, and the focused one is outlined. Enter or Space presses a button or ticks a checkbox.
- **Dropdowns** of the forms and tabs: Up/Down change the value; Enter, Space or Alt+Down open the list, Up/Down move in it, Enter picks, Escape closes it.
- **Error List:** Tab reaches the toggles, the search box, the column headers (Enter or Space sorts) and their filters (Escape closes a filter's list), then the rows: Up/Down/Home/End move between rows, Enter opens the place of the entry.

Known limit ([#202](https://github.com/hempe/vscode-dot-studio/issues/202)): in Exception Settings every checkbox, in the Error List every row, and in the NuGet manager every tab (Browse, Installed, Updates, Consolidate) is a Tab stop of its own, so passing them takes many presses; Visual Studio has one stop per list there.

## Screen readers

- The Solution Explorer is a tree, as VS Code's own: each node is read with its level, its place among its siblings, whether it is expanded and whether it is selected. A node with errors or warnings says so after its name ("Program.cs, 2 errors"), not only by its squiggle; a file missing on disk says that too.
- A dropdown is read with its field and the chosen value ("Output type, Console Application"), its open list with the highlighted option.
- Buttons that show only an icon (the toolbars, Search and Refresh in the NuGet manager, the Error List's filters) have names.
- The NuGet manager says when an install, uninstall, update or consolidation starts and how it ended ("Serilog installed."). Errors in a form or tab are read out when they appear.

## High Contrast and the system's contrast themes

In VS Code's High Contrast Dark and High Contrast Light themes, the lists mark the focused row with a solid outline, selected rows with a dotted one and the row under the mouse with a dashed one, as VS Code's own lists do (those themes have no selection colour). Buttons have borders. With Windows' contrast themes VS Code switches to its High Contrast theme by itself (the setting `window.autoDetectHighContrast`); where the system's colours are forced on the page, a selection keeps its outline.

Nothing is told by colour alone: errors, warnings and messages in the Error List have icons of different shapes and are read by name, and the NuGet manager's *vulnerable* and *deprecated* marks are words.

## Something hard to use?

Open an [issue](https://github.com/hempe/vscode-dot-studio/issues) and say what you use (screen reader, theme, keyboard layout).
