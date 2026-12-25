# Remove Unused References

**Remove Unused References...** finds the package and project references of a project that its code does not use, and removes the ones you choose from the project file, like Visual Studio's Remove Unused References.

## Where to find it

Right-click a **project** (next to Manage NuGet Packages... and Manage User Secrets) or its **Dependencies** node in the Solution Explorer > **Remove Unused References...**. It works on C# and Visual Basic projects (SDK-style, as in Visual Studio).

## What it does

1. **Analysis:** a notification says "Looking for unused references in App..." while the C# language server compiles the project.
2. **The dialog:** a tab **Remove Unused References** lists each reference the code does not use: its name, its type (Package or Project) and an **Action**, **Remove** or **Keep**. References the build may need all the same start with **Keep**, and the **Note** column says why (see below). Change the action of any row.
3. **Apply** removes the references set to Remove from the project file and closes the tab; a message says how many. **Cancel** closes it and changes nothing.

When no reference is unused, a message says so and no dialog opens.

The project file is edited as text: comments, blank lines, the order of the other items and the line endings stay; an `ItemGroup` that ends up empty goes too. With Central Package Management the `PackageVersion` in `Directory.Packages.props` stays (other projects may use it), as in Visual Studio.

## How it decides

The C# language server's compiler knows which assemblies the project's code binds to (Roslyn's `GetUsedAssemblyReferences`, the same as Visual Studio uses). The last restore (`obj/project.assets.json`) says which assemblies each package and project reference gives the compiler, and which packages and projects it brings in. A reference is used when:

- the code uses one of its own assemblies, or
- the code uses an assembly that only comes through it (a package that brings in another package, a project whose own references the code uses). What a used reference brings in anyway does not keep another reference that brings in the same.

A multi-targeted project is compiled once per target framework: a reference used in any of them is used.

### Kept, with the reason

Not using a reference's assemblies does not always mean the build does not need it. These start with **Keep**:

| Reference | Note |
|---|---|
| A package with analyzers or source generators (StyleCop.Analyzers, xunit.analyzers) | Brings analyzers or source generators, which the compiler runs. |
| A package with MSBuild props or targets: test runners (`xunit.runner.visualstudio`), collectors (`coverlet.collector`), SourceLink, the test SDK (`Microsoft.NET.Test.Sdk`) when its generated entry point is not compiled in | Adds MSBuild props or targets: the build may need it. |
| A package whose `IncludeAssets` leaves out `compile` | The code cannot use it, it is there for something else. |
| A package without assemblies for the code (run-time, native or content files only) | Has no assemblies for the code. |
| A project reference with `ReferenceOutputAssembly="false"` | It is there for the build order. |
| A project reference with `OutputItemType="Analyzer"` (a source generator project) | An analyzer or source generator project. |
| A project reference of an Aspire AppHost (unless `IsAspireProjectResource="false"`) | A resource of the Aspire AppHost. |

### Stricter than Visual Studio

Visual Studio offers to remove a package whose assemblies the code doesn't use, also when the package only adds build steps. This extension keeps such packages instead (they start with **Keep**):

- test runners and collectors (`xunit.runner.visualstudio`, `coverlet.collector`), the test SDK, SourceLink;
- packages with analyzers or source generators;
- packages without assemblies for the code.

Removing one of them leaves code that still compiles but a build or test run that no longer works the same, so they need your decision. Set the row to **Remove** to take one out anyway.

### Not listed

- References that are used.
- References the project file does not name itself: from `Directory.Build.props`, `GlobalPackageReference`, or the SDK (`NETStandard.Library`, framework references such as `Microsoft.AspNetCore.App`). They cannot be removed in the project file.
- References marked `TreatAsUsed="true"`, as Visual Studio honours it: `<PackageReference Include="Serilog.Sinks.Console" Version="6.0.0" TreatAsUsed="true" />`.
- Assembly references (`<Reference>`), as in Visual Studio.

## Requirements

- **A C# extension** (`ms-dotnettools.csharp` or `muhammad-sammy.csharp`): the analysis runs in its language server, with this extension's server part (the same one as the [refactorings](enhanced-refactorings.md)). Without one, a message says so.
- **A restored project:** `obj/project.assets.json` must exist (build or restore it once). Without it a message asks for a restore.
- **No compile errors:** code that does not compile may not bind to the types it uses, so a reference it needs could look unused. The command refuses with the number of errors; fix them first.
- **The project loaded in the language server.** Right after a solution opens the server may still be loading it; a message then asks to try again.

## Limits

- Packages loaded only by name at run time look unused, as in Visual Studio: a Serilog sink configured in `appsettings.json`, a database provider named in configuration, a plug-in. Set those to Keep, or mark them `TreatAsUsed="true"` so they are not offered again.
- Code that is not compiled in the analysed configuration (behind `#if` for another configuration) does not count. The server compiles the configuration it loaded.
- A project the server has not loaded for every target framework keeps all unused references with the note "Not every target framework of the project was analysed."
- The project's `obj/project.assets.json` is read from the project folder; a project with another intermediate folder (`BaseIntermediateOutputPath`, `UseArtifactsOutput`) is asked to restore.
