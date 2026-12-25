# Configuration Manager

**Configuration Manager...** opens a tab like Visual Studio's Build > Configuration Manager: the solution's configurations (Debug, Release) and platforms (Any CPU, x64), and which configuration and platform each project builds in, or whether it builds at all.

## Opening it

Three ways, as in Visual Studio:

- Right-click the solution > **Configuration Manager...**
- The Debug dropdown (Solution Configuration) in the Solution Explorer's toolbar > **Configuration Manager...**
- The command palette: **.NET: Configuration Manager...**

## Active configuration and platform

The two dropdowns at the top set the active solution configuration and platform. The platform dropdown is hidden while the solution has only **Any CPU**.

The same choices are in the toolbar's Debug dropdown and in the command palette: **Select Solution Configuration...** and **Select Solution Platform...** (the latter only when the solution has several platforms).

The view title shows the active pair, for example `Debug | x64 · net9.0`. The choice is kept per workspace.

## Editing the lists

**Edit Configurations...** and **Edit Platforms...** open the list of each:

- **Add:** a name, **Copy settings from** (an existing entry whose project settings the new one starts with) and **Create new project configurations** (or **Create new project platforms**), then **Add**. See [What Add does to the projects](#what-add-does-to-the-projects) below.
- **Rename** an entry. Each project keeps its own names: after renaming the solution configuration `Release` to `Prod`, every project that built in its own `Release` still does. The active one stays active under its new name.
- **Remove** an entry. The last one cannot be removed.

### What Add does to the projects

With **Create new project configurations** (or **platforms**) ticked (the default, as in Visual Studio):

- **A project that has a configuration (or platform) of the copied name** gets one of the new name, a copy of it, written to its project file as under [A project's own configurations and platforms](#a-projects-own-configurations-and-platforms), and builds in it.
- **A project that has the new name already** builds in it.
- **The others** build in what the copied entry gives them.
- **A project that sets `<Configurations>` (or `<Platforms>`) under a condition or over several lines** is left as it is and builds in what the copied entry gives it.

Unticked, only the solution changes.

### Names that cannot be used

A name that cannot be used (one that is taken, or with a character a project file cannot take) is refused with a message at the top of the tab, under its title, which stays until **Dismiss** or your next change, as Visual Studio's message box does.

![Configuration Manager with Edit Platforms... open: the solution platforms Any CPU and x64 with Rename and Remove, a new platform's name, Copy settings from Any CPU and Create new project platforms ticked, then Add](images/configuration-manager-edit-platforms.png)

## Project contexts

The grid lists every project with, for the active configuration and platform:

| Column | |
|---|---|
| Configuration | The configuration the project builds in |
| Platform | The platform the project builds in |
| Build | Whether the solution build includes the project |

The dropdowns offer what the project file declares (`<Configurations>` and `<Platforms>`), or Debug/Release and Any CPU when it declares nothing, and end with **`<New...>`** and **`<Edit...>`**.

## A project's own configurations and platforms

As in Visual Studio, a project's Configuration and Platform dropdowns in the grid end with **`<New...>`** and **`<Edit...>`**. They change the project file (SDK-style projects) and the solution file's mappings at once.

![The Configuration Manager grid with Shop.Worker's Platform dropdown open: Any CPU, <New...> and <Edit...>](images/configuration-manager-project-platform.png)

### New project platform

**`<New...>`** in the Platform dropdown opens **New Project Platform**:

- **New platform:** x64, x86, ARM64, ARM32 or Any CPU, those the project does not have yet.
- **Copy settings from:** one of the project's platforms, or **`<Empty>`**. The project file's property groups for that platform are copied for the new one: `<PropertyGroup Condition="'$(Configuration)|$(Platform)'=='Debug|AnyCPU'">` gets a copy for `Debug|x64` right below it.
- **Create new solution platforms** (ticked by default): the solution gets a platform of the same name (when it has none), copied from the solution platform of the copied name (or the one shown). This project builds in its new platform in every solution configuration of it; the other projects build as in the copied solution platform.

  Unticked, the project builds in the new platform only for the solution configuration and platform the grid shows.

![New Project Platform: Shop.Worker below the grid: New platform x64, Copy settings from Any CPU, Create new solution platforms ticked, OK and Cancel](images/configuration-manager-new-project-platform.png)

The project file gets the platform in `<Platforms>`, with the rest of the file as it was:

```xml
<PropertyGroup>
  <TargetFramework>net10.0</TargetFramework>
  <Platforms>AnyCPU;x64</Platforms>
</PropertyGroup>
```

A solution build in Debug | x64 then builds the project with `Platform=x64`: the .NET SDK makes it a 64-bit assembly (`PlatformTarget` x64) in `bin/x64/Debug/`.

### New project configuration

**`<New...>`** in the Configuration dropdown opens **New Project Configuration** the same way: a **Name**, **Copy settings from** and **Create new solution configurations**; the project file gets it in `<Configurations>`, e.g. `<Configurations>Debug;Release;Staging</Configurations>`.

### Edit the project's list

**`<Edit...>`** opens **Edit Project Platforms** (or **Edit Project Configurations**), the project's own list:

- **Rename** renames it in `<Platforms>` and in the project file's conditions that compare it (`'$(Platform)'=='x64'`), and every solution configuration and platform that built the project in the old name builds it in the new one. The solution's names stay.
- **Remove** takes it out of `<Platforms>` and drops the property groups whose condition is only for it. Where the solution built the project in it, the project builds in its platform of the solution platform's name, else in its first one. The last one cannot be removed.

![Edit Project Platforms: Shop.Worker below the grid: Any CPU and x64, each with Rename and Remove, and Close](images/configuration-manager-edit-project-platforms.png)

Projects that set `<Platforms>` or `<Configurations>` under a condition or in a file they import (`Directory.Build.props`) are not changed there: a condition is refused with a message, and an imported list is overridden by the one written to the project file.

## What is written to the solution file

Every change is written to the solution file at once; there is no OK or Cancel. The tab refreshes when the file changes on disk.

- **.sln:** the `SolutionConfigurationPlatforms` and `ProjectConfigurationPlatforms` sections, in Visual Studio's format.
- **.slnx:** a `<Configurations>` element, and per project `<BuildType>`, `<Platform>` and `<Build>` elements. The rest of the file keeps its formatting.
  - Only deviations from the default are written. The default: the project uses the solution's configuration name, and a .NET project builds in Any CPU on every solution platform, as `dotnet` and Visual Studio read a .slnx.
  - So a project built as x64 under x64 gets a `<Platform>` element:

```xml
<Solution>
  <Configurations>
    <BuildType Name="Debug" />
    <BuildType Name="Release" />
    <Platform Name="Any CPU" />
    <Platform Name="x64" />
  </Configurations>
  <Project Path="src/App/App.csproj" />
  <Project Path="src/Lib/Lib.csproj">
    <BuildType Solution="Release|*" Project="Debug" />
    <Build Solution="Debug|x64" Project="false" />
  </Project>
</Solution>
```

Visual Studio and `dotnet` read both formats the same way, so teammates see the same mapping.

## How builds use it

Every build the extension starts follows the mapping:

- **Solution builds** (Ctrl+Shift+B, Rebuild, Clean) run with `--configuration <configuration>` and `-property:Platform=<platform>` (left out for **Any CPU**, MSBuild's default). MSBuild skips projects with Build unchecked and builds the others in their own configuration and platform.
- **Single-project builds,** the build before F5, **Pack**, the analyzers and the Test Explorer (its build, discovery and runs) use the configuration and platform the grid maps the project to.

## The .NET SDK (global.json)

With several .NET SDKs installed (say 10 and 11), `dotnet` builds with the newest one unless a `global.json` pins another. **.NET: Select .NET SDK...** in the command palette picks the SDK for the solution and writes the pin for you. Visual Studio has no such command; it follows `global.json` like `dotnet` does.

1. The first list shows the installed SDKs (`dotnet --list-sdks`), newest first. The one `global.json` pins and the one in use are marked; the top line says which `global.json` pins what.
2. Pick a version. The second list asks how far `dotnet` may roll forward from it (global.json's `rollForward`):
   - **latestFeature**: the newest installed feature band and patch of this major and minor version (picked to start with)
   - **latestPatch**: the newest installed patch of this feature band
   - **patch**: this version, or its newest patch when it is not installed (`dotnet`'s default)
   - **latestMinor** / **latestMajor**: the newest installed minor version, or the newest SDK at all
   - **disable**: exactly this version
3. A message names the file. Reload the window (its button) so that the C# extension's language server uses the SDK too; builds, tests and the other `dotnet` commands use it at once.

Which file is written:

- The `global.json` `dotnet` uses for the solution: the first one in the solution's folder or a folder above it (a repository root's). Its other settings (`allowPrerelease`, `msbuild-sdks`, `test`) and comments stay.
- Without one, a new `global.json` next to the solution.

**No pin** (in the first list when something is pinned) takes `sdk.version` and `rollForward` out again. A `global.json` that held nothing else is deleted.

## Limits

What the Configuration Manager does not cover:

- The project dropdowns list what the project file itself declares, not what a `Directory.Build.props` adds.
- Old-style (non-SDK) project files, which declare each configuration and platform in property groups of their own, are not supported by **`<New...>`** and **`<Edit...>`**.
- Building a single project runs even when its Build is unchecked.
