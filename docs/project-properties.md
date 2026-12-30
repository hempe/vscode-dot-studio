# Project Properties

Visual Studio's project Properties pages, in an editor tab: the common settings of a project as a form, with where each value comes from. Edits go into the project file and into `Properties/launchSettings.json` without disturbing their formatting.

![The Build page of a project: Nullable set in the project, Language version inherited from Directory.Build.props](images/project-properties.png)

## Open it

From the project's menu, a key or the command palette:

- Right-click a **project** > **Properties** (the last entry of its menu).
- **Alt+Enter** on a project in the Solution Explorer.
- **.NET: Project Properties** in the command palette (the project of the open C# file or project file; otherwise it asks which project). It lists C#, Visual Basic and F# projects only: SQL, JavaScript and other MSBuild projects have no properties editor.

There is one tab per project: opening it again shows the same tab.

The tab follows the project file and `launchSettings.json` as you type in an editor (the values MSBuild works out wait for the project file to be saved, see below), and the props files the project uses once they are saved. Changes on disk show up too.

The tab belongs to the open solution: it closes when the solution is closed, another solution is opened, or the project is removed from the solution.

## The pages

Pages are listed on the left, like Visual Studio's project designer. Arrow keys move between them.

| Page | Settings |
|---|---|
| **Application** | Assembly name, Default namespace, Target framework, Output type, Implicit global usings |
| **Build** | Nullable, Treat warnings as errors, Suppress specific warnings (`NoWarn`), the [build events](#build-events) (Pre-build event, Post-build event, When to run the post-build event), Language version |
| **Package** | Generate NuGet package on build, Package ID, Package version, Authors, Description, Repository URL, License expression |
| **Debug** | The launch profiles of `launchSettings.json` (see below) |

Each field shows its MSBuild name under the label (`Nullable`, `NoWarn`), so you can find it in the project file.

**Target framework** takes one framework (written as `<TargetFramework>`) or several separated by `;` (written as `<TargetFrameworks>`; switching between the two renames the element on its line).

A project that targets several frameworks has a **Target framework to show** list at the top: the values that depend on the framework are those of the one you pick.

The line at the top names the **configuration** the values are evaluated for: the active solution configuration (see [Configuration Manager](configuration-manager.md)), as Visual Studio does. Switching the configuration shows the values for it.

## Where a value comes from

Every field has a badge:

| Badge | Meaning |
|---|---|
| **Set here** | The project file declares it. Edit it in the field. |
| **Inherited** | The value comes from a props file, named next to the badge (click the name to open it at the line). The field is read only: use **Override here** to declare the same value in the project and edit it. |
| **Default** | Nobody sets it; the SDK's default is shown. Editing it writes it into the project file. |
| **Conditional** | The project declares it under a `Condition`. The field is read only; **Show in project file** opens the line. |
| **Not verified** | MSBuild has not answered yet (or could not), so the extension cannot tell whether a props file sets the value. The field is read only; **Edit anyway** declares a value in the project file without waiting. |
| **Overridden** | A `Directory.Build.targets` (or a file it imports) sets the value after the project file, so a value in the project would have no effect. The field is read only and names that file. |

Inherited values are found the way MSBuild finds them: the `Directory.Build.props` MSBuild imported for the project, and the files that one imports. When several of them define a value, the last unconditional definition wins.

`Directory.Build.targets` is evaluated after the project, so what it sets overrides the project's own value (the Overridden badge).

A value declared in the project can also be removed again: **Clear** deletes the declaration, and the value comes from the props files or the SDK again.

A declared value that uses properties (`$(Foo)`) shows what it evaluates to below the field.

## What gets written

A field writes into the project file, keeping everything else as it was:

- A change is one edit of the project file: the file keeps its indentation, comments and line endings, and only the line of the property changes.
- When the project file is **open in an editor**, the change is made in the editor: the file is marked as changed (unsaved), **Ctrl+Z** in that editor undoes it, and Ctrl+S saves it.

  The tab says *The project file has unsaved changes: save it to see the values MSBuild uses*, because MSBuild reads the file on disk; after the save it asks again ("Asking MSBuild ...") and the values of the other fields follow.
- When the file is not open, it is written to disk directly.
- A change that cannot be made safely is refused with the reason next to the field, for example a value that spans several lines, a property declared under a condition, or a project file that cannot be read.

  When the refusal points at a line, **Show in project file** opens it. Edit the file by hand in that case: **Edit Project File** is always there.
- A field writes when you leave it or press Enter; Escape puts the old value back. Writing the same value again after a refusal tries again.
- After a change the tab asks MSBuild again; until it answers, the fields the project does not declare are read only (Not verified).

  A value you typed into one of them before it locked is written once MSBuild has answered, unless the answer shows that a props file sets it.

## Build events

Build > **Events** has Visual Studio's pre-build and post-build events:

- **Pre-build event**: command lines that run before the build starts.
- **Post-build event**: command lines that run after the build.
- **When to run the post-build event**: **On successful build** (the default), **Always**, or **When the build updates the project output** (written as the `RunPostBuildEvent` property).

  MSBuild applies **When the build updates the project output** to the older `PostBuildEvent` property only: the `PostBuild` target Visual Studio writes also runs when the output did not change, in Visual Studio too.

![Build > Events of Shop.Web: a pre-build event and a post-build event of three lines, When to run the post-build event](images/build-events.png)

Type one command per line; Enter adds a line, and the event is written when you leave the field.

The commands run in the system's shell (`cmd` on Windows, `/bin/sh` elsewhere), from the project's folder. A command that fails (exit code other than 0) fails the build. The output is in the build's terminal.

MSBuild properties (Visual Studio calls them macros) are replaced before they run: `$(ProjectDir)`, `$(ProjectPath)`, `$(SolutionDir)`, `$(Configuration)`, `$(TargetDir)`, `$(TargetPath)`, `$(TargetName)`, `$(OutDir)` and any other property of the project.

The events are written the way Visual Studio writes them, as targets before `</Project>`, with several lines in one command (the line breaks as `&#xD;&#xA;`):

```xml
<Target Name="PostBuild" AfterTargets="PostBuildEvent">
  <Exec Command="echo built $(TargetPath)" />
</Target>
```

- Emptying the field removes the target.
- A project that has the older `PreBuildEvent` / `PostBuildEvent` property keeps it: the property is changed (or removed), and no target is added.
- An event the field cannot show as it is stays read only, with **Show in project file**. Edit those in the project file (**Edit Project File**). They are:
  - a target or `Exec` with a `Condition` (an event for one configuration only);
  - a target that does more than one `Exec` or other tasks;
  - a project with both the target and the property set (both run).

## Debug: launch profiles

The Debug page lists the profiles of `Properties/launchSettings.json` and edits the selected one, like Visual Studio's Launch Profiles window:

- **New profile**, **Rename** and **Duplicate** ask for the name in the list (Enter saves, Escape cancels; a name that exists already is refused). **Delete** asks in the page.
- Fields: Executable (profiles that run an executable), Command line arguments, Working directory, Launch browser, Launch URL, App URL, Environment variables and Show dotnet run messages.
- **Environment variables** are one `KEY=value` line each; the value may contain `=`.
- A profile that F5 cannot start (such as `IISExpress`) is listed and marked, and you can still edit it.
- **Open launchSettings.json** opens the file. A project without one gets it with the first new profile.

`launchSettings.json` is edited in place: its comments, indentation, key order, `$schema` and the keys this page does not know are kept. See [Run & Debug](run-and-debug.md#launch-profiles) for what the profiles do.
