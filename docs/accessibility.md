# Accessibility

The extension's views work with the keyboard alone, with a screen reader, and in VS Code's High Contrast themes. These are the Solution Explorer, the Error List, the NuGet manager and the tabs it opens: the wizards, Project and File Properties, Configuration Manager, Configure Startup Projects, Options, Exception Settings, Publish, the Entity Framework and Connected Services forms.

VS Code's own parts (menus, the Command Palette, the Testing view, the terminal) are VS Code's; see [VS Code's accessibility](https://code.visualstudio.com/docs/configure/accessibility/accessibility).

## Keyboard

Every view works without a mouse:

- **Solution Explorer:** Up/Down move, Right expands (on an expanded node: its first child), Left collapses or goes to the parent, Home/End, Page Up/Page Down, Enter opens a file or expands a node, Space selects. Type the start of a name to jump to it.

  The menu key or Shift+F10 (on macOS too) opens the context menu of the focused node, and the commands' keys (F2, Delete, Alt+Enter...) act on it: [Keyboard shortcuts](keyboard-shortcuts.md).
- **Tabs and forms:** Tab and Shift+Tab go through every control, and the focused one is outlined. Enter or Space presses a button or ticks a checkbox.
- **Project Properties:** when MSBuild answers or an override is written, the field's **Edit anyway** or **Override here** button goes away. If it had the focus, the focus moves to the field, not back to the top of the tab.
- **Dropdowns** of the forms and tabs: Up/Down change the value; Enter, Space or Alt+Down open the list, Up/Down move in it, Enter picks, Escape closes it.
- **Lists are one Tab stop**, as VS Code's lists and Visual Studio's: Tab goes to the list's current row (the one you last moved to, else the selected or first one) and the next Tab leaves the list; inside it, Up/Down, Home/End and Page Up/Page Down move.
- **Error List:** Tab reaches the toggles, the search box, the column headers (Enter or Space sorts) and their filters (Escape closes a filter's list), then the rows (one stop) and the links of the focused row. Enter opens the place of the entry.
- **Exception Settings:** the list is a tree, as Visual Studio's. Right opens Common Language Runtime Exceptions or goes to its first type, Left goes back to it or closes it, Space ticks Break When Thrown (on the category: every type), Delete removes the types you added, Shift+Up/Down extend the selection, Ctrl+Up/Down move without selecting.

  Type the start of a name to jump to it (`system.io` goes to the first `System.IO` type).
- **NuGet manager and .NET Tools:** the tabs (Browse, Installed, Updates, Consolidate) are one stop: Left/Right open the tab before or after, Home/End the first and last.

  The package list is one stop: Up/Down move the selection, Home/End and Page Up/Page Down too, and Space ticks the selected package in Updates and Consolidate.
- **Add New Item, Add New Project, Add New Scaffolded Item:** the template list is one stop; the arrows and Home/End select, typing the start of a name jumps to it.

## Screen readers

What a screen reader reads out:

- The Solution Explorer is a tree, as VS Code's own: each node is read with its level, its place among its siblings, whether it is expanded and whether it is selected. A node with errors or warnings says so after its name ("Program.cs, 2 errors"), not only by its squiggle; a file missing on disk says that too.
- A dropdown is read with its field and the chosen value ("Output type, Console Application"), its open list with the highlighted option.
- Buttons that show only an icon (the toolbars, Search and Refresh in the NuGet manager, the Error List's filters) have names.
- The NuGet manager says when an install, uninstall, update or consolidation starts and how it ended ("Serilog installed."). Errors in a form or tab are read out when they appear.

## High Contrast and the system's contrast themes

In VS Code's High Contrast Dark and High Contrast Light themes, the lists mark rows as VS Code's own lists do (those themes have no selection colour):

- **the focused row** with a solid outline;
- **selected rows** with a dotted one;
- **the row under the mouse** with a dashed one.

Buttons have borders.

With Windows' contrast themes VS Code switches to its High Contrast theme by itself (the setting `window.autoDetectHighContrast`); where the system's colours are forced on the page, a selection keeps its outline.

Nothing is told by colour alone: errors, warnings and messages in the Error List have icons of different shapes and are read by name, and the NuGet manager's *vulnerable* and *deprecated* marks are words.

## Scroll bars and reduced motion

The scroll bars in the views work like VS Code's own:

- At rest the thumb is hidden.
- It shows while the mouse is over the list and while the list scrolls (by wheel, keys or a search that moves it).
- It fades out half a second after that ends.

With reduced motion turned on in the system (Windows: *Animation effects* off; macOS: *Reduce motion*), the thumb shows and hides without the fade.

## Something hard to use?

Open an [issue](https://github.com/hempe/vscode-dot-studio/issues) and say what you use (screen reader, theme, keyboard layout).
