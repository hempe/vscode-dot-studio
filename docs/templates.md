# Templates

New solutions, projects and items from the `dotnet new` templates, with wizards like Visual Studio's.

## Create a New Project (a new solution)

Like Visual Studio's "Create a new project". Start it in one of three ways:

- run **.NET: Create New Project...**;
- click **Create New .NET Project** on VS Code's start screen when no folder is open;
- use the `...` menu of the Solution Explorer's toolbar.

Then:

1. Pick a project template, as in Add New Project below (with the same language filter).
2. **Project name**, **Location** (the folder the solution goes in; **Browse...**), **Solution name** (follows the project name until you change it), and **Place solution and project in the same directory**.
3. The template's settings.

**Create** makes `<Solution>/<Solution>.slnx` (a `.sln` with SDKs before 9.0.200) with the project in `<Solution>/<Project>/`, or both in one folder.

The solution opens: in this window if it is inside the opened folder, otherwise its folder opens.

## Add New Project

Right-click the solution or a solution folder > **Add** > **New Project...**: a wizard like Visual Studio's.

1. **Pick a template:** every installed `dotnet new` project template, with search, a language and a category filter, and the recently used ones first.
   - **Several languages:** a template made for several languages (Console App, Class Library, the test projects: C#, F# and Visual Basic; Windows Forms and WPF: C# and Visual Basic) is an entry per language, with its language shown.
   - **Language filter:** (**All languages**, C#, F#, Visual Basic) starts on C#, then on the one you created your last project with, as in Visual Studio. The project is made with `dotnet new <template> --language <language>`.
2. **Name and location:** the location defaults to where the solution's other projects are.
3. **The template's settings:** framework (preselected from the solution), authentication, HTTPS, controllers, and whatever else the template offers.

**Create** adds the project to the solution, or to the solution folder you started from.

More templates: `dotnet new install <package>`, e.g. `dotnet new install Microsoft.Identity.Web.ProjectTemplates`.

## Add New Item

Right-click a project or folder > **Add** > **New Item...** (Ctrl+Shift+A):

- **Built in, C# projects:** Class, Interface, Record, Enum, Struct, with the namespace of the folder.
- **Built in, F# projects:** Source File (`.fs`, a module named after the file), Signature File (`.fsi`), Script File (`.fsx`). The project file gets the file's item at the end of the folder in the compile order.

  Add Above / Add Below on a file put it right above or below that file, see [F# compile order](solution-explorer.md#f-compile-order).
- **Built in, Visual Basic projects:** Class, Interface, Module and Code File (an empty `.vb`), as Visual Studio writes them: without a namespace, so the project's root namespace applies. No Structure or Enum: Visual Basic refuses an empty one, and Visual Studio has no such item either.
- **Only the project's language:** an item wizard lists C# items in a C# project, the F# and Visual Basic variants of the SDK's test items (MSTest Test Class, NUnit Test Item) in F# and Visual Basic projects.
- **From `dotnet new`:** API controllers, Razor pages and components, test classes, config files (`.gitignore`, `.editorconfig`, `global.json`, ...) and your own item templates, with their settings.

The new file opens in the editor, and the Solution Explorer opens its folder (collapsed ones too) and selects it, as Visual Studio does.

**Add** > **New File** creates an empty file instead; **Add** > **Existing Item...** copies files in.

### On the solution

On the solution or a solution folder, **Add** > **New Item...** offers what belongs next to a solution: Text File, JSON File and the config file templates (`.editorconfig`, `.gitignore`, `global.json`, `nuget.config`, `Directory.Build.props`, `Directory.Packages.props`, ...).

The file is created in the solution's folder and becomes a solution item, see [Solution Explorer](solution-explorer.md#the-tree).

## Namespaces

New C# files get the namespace Visual Studio would give them: the project's `RootNamespace` (the project name by default) plus the folder path, with folder names made valid identifiers (`Connected Services` becomes `Connected_Services`).

### Moving and renaming

Moving C# files or folders to another folder (cut and paste, or drag and drop) and renaming a folder offer to update their namespaces the same way. One question covers all the files that no longer match:

- **Update All**
- **Review Each** (a question per file)
- **Skip**

A single file gets a question of its own. Files whose namespace already matches, and files without a namespace, are not counted; copies keep their namespaces.

Renaming a C# file offers to rename the type of the same name and its references.
