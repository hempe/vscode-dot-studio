# File Properties

Visual Studio's Properties window (F4) for a file of a project, in an editor tab: the Build Action and the item metadata Visual Studio shows for the file. Changes go into the project file the way Visual Studio writes them, without disturbing its formatting.

![F4 on Labels.resx in the Solution Explorer opens Labels.resx Properties beside the resource editor: Advanced with Build Action EmbeddedResource, Copy to Output Directory Do not copy (Default), Custom Tool and Custom Tool Namespace empty (Default), each with what it does; Misc with the File Name and the Full Path](images/file-properties.png)

## Open it

From the file's menu or with F4:

- Right-click a **file** in the Solution Explorer > **Properties** (the last entry of its menu).
- **F4** on a file in the Solution Explorer.

There is one tab, like Visual Studio's one Properties window: Properties or F4 on another file shows that file in the same tab. The tab follows the project file as you type in an editor and changes on disk.

It belongs to the open solution: it closes when the solution is closed, another solution is opened, or the project is removed from the solution.

## The fields

The fields Visual Studio's Properties window shows for a file:

| Group | Field | MSBuild | |
|---|---|---|---|
| Advanced | **Build Action** | the item type | `Compile`, `Content`, `None`, `EmbeddedResource`, ... The list holds the usual Build Actions and those the project's SDK adds (`AvailableItemName`: WPF's `Page`, MAUI's `MauiImage`, Razor's `RazorComponent`, ...) |
| Advanced | **Copy to Output Directory** | `CopyToOutputDirectory` | Do not copy, Copy always, Copy if newer |
| Advanced | **Custom Tool** | `Generator` | The single-file generator (`ResXFileCodeGenerator`, `TextTemplatingFileGenerator`) |
| Advanced | **Custom Tool Namespace** | `CustomToolNamespace` | The namespace of the generated code |
| Misc | **File Name**, **Full Path** | | Read only |

Each value has a badge:

- **Set here** when the project file declares it for the file;
- **Default** when it comes from the SDK or nobody sets it.

A value declared under a `Condition` is shown with a note and a link to its line; a value set in the tab applies in every configuration.

The values are those MSBuild evaluates for the active solution configuration (a project with several target frameworks: the first one).

- **While MSBuild works**, the fields wait; when it does not answer, the tab shows what the project file declares.
- **While the project file has unsaved changes** in an editor, the tab shows its text, and MSBuild's values after you save.

A file the project does not contain (an excluded file, see [Exclude From Project](solution-explorer.md#exclude-from-project-and-include-in-project)) shows File Name and Full Path only.

## What is written

As Visual Studio does in an SDK-style project:

- A file the project file lists by itself (`<None Include="notes.txt" />`, a linked file) gets the value on that item.
- A file an SDK glob includes (every `.cs` file, `appsettings.json` in a web project) gets an `Update` item:

  ```xml
  <ItemGroup>
    <None Update="data.json">
      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>
    </None>
  </ItemGroup>
  ```

- A value set back to its default (Do not copy, an empty Custom Tool) is taken out of the project file, and an `Update` item left with nothing in it goes too.

  When the SDK itself sets another value (the Web SDK copies `appsettings.json`), the default is written explicitly instead, so that it wins.
- Another **Build Action** moves the file:
  - **A globbed file** gets a `Remove` of the old type and an `Include` of the new one (`<Compile Remove="Old.cs" />`, `<None Include="Old.cs" />`); its metadata moves along. Setting it back takes both out again.
  - **A file the project file lists by itself** gets an item of the new type in place of its own (the same line, the path as written).
  - **A file included under a `Condition`** keeps its Build Action: the tab says so and links to the line.

When the project file is open in an editor, the change is made there (unsaved; Ctrl+Z undoes it, Ctrl+S saves it), otherwise on disk.

Values under a `Condition`, items in a conditioned `ItemGroup`, and items that name the file through a wildcard or a property are not changed.
