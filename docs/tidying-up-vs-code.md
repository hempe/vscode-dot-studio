# Tidying up VS Code

Some of the extension's views do what one of VS Code's own views does. With both on screen, the window gets busy: two error lists, two trees of your files, two places to pick what F5 starts.

VS Code has no setting to hide its own views. You hide them by hand, with a right-click, once. This page lists what you can hide, how to move views where you want them, and how to keep that layout in a profile and give it to your team.

Nothing here removes anything. Every hidden view comes back from the same menu.

Checked in VS Code 1.138 (December 2026).

## What replaces what

| Our view | VS Code's | Hide VS Code's? |
|---|---|---|
| [Solution Explorer](solution-explorer.md) | Explorer (its Folders section) | Optional. Keep it for files that are in no project (`README.md`, `.github/`), or move the Solution Explorer into it (see [Moving views](#moving-views)) |
| [Error List](error-list.md) (panel tab and status bar counter) | Problems (panel tab and status bar counter) | Yes, if you work from the Error List |
| Startup project in the status bar and **Start** in the Solution Explorer's toolbar ([Run & Debug](run-and-debug.md)) | The **Start Debugging** dropdown at the top of Run and Debug | The dropdown, yes. Keep the Run and Debug view itself |
| [Test Explorer](tests.md) | Testing | No: our Test Explorer *is* VS Code's Testing view |

Keep **Run and Debug**: Variables, Watch, Call Stack and Breakpoints are VS Code's, and the extension uses them while debugging. You can hide its icon and the sections you don't use (below).

The [Endpoints Explorer](http-files.md#endpoints-explorer) has no VS Code counterpart.

## Hiding a view

Right-click is the way in every part of the window. Each menu also lists all items of that place with a check mark: click one to show or hide it.

**An activity bar icon** (Explorer, Run and Debug, ...)

1. Right-click the icon.
2. Click **Hide 'Explorer'** (the icon's name).

The shortcut still opens it (Ctrl+Shift+E for the Explorer, Ctrl+Shift+D for Run and Debug); its icon shows while it is open. VS Code also opens Run and Debug by itself when the debugger stops (setting `debug.openDebug`).

**A panel tab** (Problems next to the Error List)

1. Open the panel (Ctrl+J).
2. Right-click the **Problems** tab.
3. Click **Hide 'Problems'**.

Ctrl+Shift+M still opens Problems.

**A status bar item** (Problems' error and warning counter)

1. Right-click anywhere on the status bar.
2. Untick **Problems**.

The Error List's counter is the entry **Error List** in the same menu; **Startup Project** is ours too.

**A section inside a view** (Watch in Run and Debug, Outline or Timeline in the Explorer)

1. Right-click the section's header.
2. Click **Hide 'Watch'** (the section's name).

**The Start Debugging dropdown** at the top of Run and Debug

1. Right-click the view's title bar (where it says RUN AND DEBUG).
2. Click **Hide 'Start Debugging'**.

F5 keeps working: it starts the startup project you picked in the status bar or the Solution Explorer.

## Moving views

Drag a view to where you want it:

- an activity bar icon or a panel tab onto the other side bar, or into the panel;
- a section by its header into another view or onto an activity bar icon.

Without the mouse: the command **View: Move View** asks which view and where to.

To undo it, right-click the moved view and choose **Reset Location**, or run **View: Reset View Locations** for all of them.

The Solution Explorer also has a setting for where it goes, `shinobi.solutionExplorer.location`: the side bar, the secondary side bar on the right (like Visual Studio's), inside VS Code's Explorer under the files, or `manual` to leave it where you drag it. See [Moving the Solution Explorer](solution-explorer.md#moving-the-solution-explorer).

The panel itself moves too: right-click a panel tab > **Panel Position**.

## Keeping the layout in a profile

What you hid and moved is stored in your current [VS Code profile](https://code.visualstudio.com/docs/configure/profiles), not in a settings file. To keep a .NET layout apart from your other work, make a profile for it:

1. Run **Profiles: New Profile...**, give it a name (`.NET`), and create it.
2. Switch to it (**Profiles: Switch Profile...**) and tidy up as above.
3. To use it for a folder every time: in the Profiles editor (**Preferences: Open Profiles (UI)**), select the profile and click **Add Folder** under *Folders & Workspaces*.

## Sharing it with your team

Export the profile and send it around:

1. Run **Profiles: Export Profile...** (or, in the Profiles editor, the profile's **...** menu > **Export...**).
2. Enter a name for it.
3. Choose **Local file** (a `.code-profile` file) or **GitHub gist** (a secret gist, after signing in to GitHub; you get a link to share).

The file carries the settings, extensions and the layout: in our test the hidden icons, panel tabs, sections and status bar items were in it, although the Profiles editor's *Contents* list does not name the layout.

To use it, a team member opens the Profiles editor, clicks the arrow beside **New Profile**, chooses **Import Profile...**, and enters the file or the gist link. They can look at the profile and change it before **Create**.

Machine-specific settings (local paths) are not exported.
