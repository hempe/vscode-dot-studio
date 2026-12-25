<!-- Generated from src/core/contextMenus.ts by `npm run generate:menus`; edit the descriptions there. -->
# Context Menus

What each right-click menu of the Solution Explorer offers, by node, and the menu of the [Error List](error-list.md)'s rows. Keys work while the node has focus in the tree. With several nodes selected, Delete, Remove, Copy, Cut, Build, Rebuild and Clean act on all of them.

## Solution

| Command | Key | What it does |
|---|---|---|
| Add > New Project... |  | Opens the Add New Project wizard; the new project goes into the solution or into this solution folder. |
| Add > Existing Project... |  | Adds a project file from disk to the solution or to this solution folder. |
| Add > New Item... | Ctrl+Shift+A (macOS: Cmd+Shift+A) | Opens the Add New Item wizard: C# types with the folder's namespace, F# source, signature and script files (at the end of the folder in the compile order), Visual Basic classes, interfaces, modules and code files, or any `dotnet new` item template of the project's language. On the solution or a solution folder: a file next to the solution (text, JSON, `.editorconfig`, `Directory.Build.props`, ...) that becomes a solution item (on the solution: in "Solution Items"). |
| Add > Existing Item... | Shift+Alt+A | Adds a file to the solution as a solution item (on the solution: into the "Solution Items" folder). A project file is added as a project. Visual Studio's Add > Existing Item... on the solution. |
| Add > New Solution Folder |  | Adds a solution folder (a virtual folder in the solution file, not on disk). |
| Manage NuGet Packages... |  | Opens the NuGet Package Manager for all projects of the solution, with Consolidate. |
| Manage .NET Tools... |  | Opens the .NET Tools tab: Browse (NuGet packages of type DotnetTool, with their README and commands), Installed (the repository's tools from its tool manifest `dotnet-tools.json`, and your global ones) and Updates; installs for the repository (the manifest, created when there is none) or globally, and restores the manifest's tools. |
| Convert to Central Package Management... |  | Moves the package versions of all projects into a new `Directory.Packages.props` next to the solution (NuGet's Central Package Management) and removes `Version` from their package references, after a preview. Different versions of a package: the highest for all, or the others kept as `VersionOverride`; per-framework (conditional) versions stay as `VersionOverride`; a project CPM cannot take (a floating version) keeps its versions. Restores the solution afterwards. Not when the solution has a `Directory.Packages.props` already. |
| Move Shared Packages to Directory.Build.props... |  | Declares a package several projects reference the same way once, in the `Directory.Build.props` of the folder those projects share (created when there is none), and removes its `PackageReference` from their project files, after you pick the packages and see a preview. Different versions: the highest for all. Every project below that folder gets the package. Works with and without Central Package Management. Restores the solution afterwards. |
| Build |  | Builds the solution or project as a task (`dotnet build`); errors go to the Error List. |
| Rebuild |  | Builds everything again, ignoring what is up to date (`dotnet build --no-incremental`). |
| Clean |  | Deletes the build output (`dotnet clean`). |
| Restore NuGet Packages |  | Restores the NuGet packages of the solution (`dotnet restore`). |
| Configuration Manager... |  | Opens the Configuration Manager tab: solution configurations and platforms, and which configuration, platform and Build setting each project uses. |
| Configure Startup Projects... |  | Opens the Configure Startup Projects tab: the single startup project, or a profile that starts several projects (with the action, launch profile and order of each) and is shared with Visual Studio through the `.slnLaunch` file. |
| Code Cleanup |  | Runs Code Cleanup on the solution, project, folder or C# file: formatting, unused usings and the `.editorconfig` code style fixes (`dotnet format`), with progress and Cancel. See the `shinobi.codeCleanup.severity` setting. |
| Run Tests |  | Builds and runs the tests in the solution, project, folder or file; results appear in the Test Explorer. |
| Debug Tests |  | Like Run Tests, with the debugger attached: breakpoints in tests and tested code are hit. |
| Paste | Ctrl+V (macOS: Cmd+V) | Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |
| Open in Terminal |  | Opens a terminal in the folder of the solution, project or folder. |

**On a temporary solution (a folder or project opened without a solution, not saved yet)**

| Command | Key | What it does |
|---|---|---|
| Save Solution As... |  | Saves a temporary solution (a folder or project opened without a solution) as a `.slnx` or `.sln` file where you choose; the solution then opens from there. Only on a solution that is not saved yet; the first change of the solution asks the same. |

**On the solution, while it has unloaded projects that are hidden**

| Command | Key | What it does |
|---|---|---|
| Show Unloaded Projects |  | Shows the unloaded projects of the solution, greyed out (hidden by default while a solution filter is open). |
| Save As Solution Filter... |  | Saves the loaded projects as a solution filter (`.slnf`); opening it later loads only those. |

**On the solution, while it shows its unloaded projects**

| Command | Key | What it does |
|---|---|---|
| Hide Unloaded Projects |  | Hides the unloaded projects, as Visual Studio does when it opens a solution filter. |
| Save As Solution Filter... |  | Saves the loaded projects as a solution filter (`.slnf`); opening it later loads only those. |

**On the solution, while it has unloaded projects and Show All Files shows them anyway**

| Command | Key | What it does |
|---|---|---|
| Save As Solution Filter... |  | Saves the loaded projects as a solution filter (`.slnf`); opening it later loads only those. |

**On the solution, while a solution filter with all its projects loaded is open**

| Command | Key | What it does |
|---|---|---|
| Save As Solution Filter... |  | Saves the loaded projects as a solution filter (`.slnf`); opening it later loads only those. |

## Solution folder

| Command | Key | What it does |
|---|---|---|
| Add > New Project... |  | Opens the Add New Project wizard; the new project goes into the solution or into this solution folder. |
| Add > Existing Project... |  | Adds a project file from disk to the solution or to this solution folder. |
| Add > New Item... | Ctrl+Shift+A (macOS: Cmd+Shift+A) | Opens the Add New Item wizard: C# types with the folder's namespace, F# source, signature and script files (at the end of the folder in the compile order), Visual Basic classes, interfaces, modules and code files, or any `dotnet new` item template of the project's language. On the solution or a solution folder: a file next to the solution (text, JSON, `.editorconfig`, `Directory.Build.props`, ...) that becomes a solution item (on the solution: in "Solution Items"). |
| Add > Existing Item... | Shift+Alt+A | Adds a file to the solution as a solution item (on the solution: into the "Solution Items" folder). A project file is added as a project. Visual Studio's Add > Existing Item... on the solution. |
| Add > New Solution Folder |  | Adds a solution folder (a virtual folder in the solution file, not on disk). |
| Cut | Ctrl+X (macOS: Cmd+X) | Marks the file or folder to move; Paste moves it and updates the namespaces of moved C# files. On a project or solution folder, Paste on a solution folder or the solution moves it there in the solution, as Visual Studio does. |
| Paste | Ctrl+V (macOS: Cmd+V) | Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there. |
| Remove | Delete (macOS: Cmd+Backspace) | Removes the solution folder from the solution, with the projects and folders in it; files on disk stay. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |

## Solution item

| Command | Key | What it does |
|---|---|---|
| Open |  | Opens the file in the editor. Generated files open read-only. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |
| Remove from Solution | Delete (macOS: Cmd+Backspace) | Removes the file from the solution; it stays on disk. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |

## Project

| Command | Key | What it does |
|---|---|---|
| Edit Project File |  | Opens the project file (`.csproj`) in the editor, like double-clicking the project. |
| Unload Project |  | Leaves the project out of solution builds and shows it greyed out and collapsed in the tree; Reload Project undoes it. Remembered for this workspace. |
| Add > New Item... | Ctrl+Shift+A (macOS: Cmd+Shift+A) | Opens the Add New Item wizard: C# types with the folder's namespace, F# source, signature and script files (at the end of the folder in the compile order), Visual Basic classes, interfaces, modules and code files, or any `dotnet new` item template of the project's language. On the solution or a solution folder: a file next to the solution (text, JSON, `.editorconfig`, `Directory.Build.props`, ...) that becomes a solution item (on the solution: in "Solution Items"). |
| Add > Existing Item... | Shift+Alt+A | Copies files from anywhere into the project or folder; asks before replacing a file with the same name. |
| Add > Existing Item As Link... |  | Adds files from outside the project as links (Visual Studio's Add As Link): they stay where they are, the project shows them in this folder (`<Compile Include="..\Shared\X.cs" Link="X.cs" />`). |
| Add > New Scaffolded Item... |  | Web projects and their folders: Visual Studio's Add > New Scaffolded Item...: MVC and API controllers (empty, with read/write actions, using Entity Framework), Razor views (with MVC), minimal API endpoints, Razor pages (empty, Entity Framework CRUD), Razor components (with Blazor) and Identity, generated by `dotnet aspnet-codegenerator` into the clicked folder. Asks before it installs the tool (for the repository or globally) and before it adds the packages the project needs. |
| Add > New Folder |  | Creates a folder; type its name in the tree. |
| Add > New File |  | Creates an empty file; type its name in the tree. |
| Add > Service Reference... |  | Asks for the kind of service. WCF Web Service: a SOAP client from a WSDL URL or file, generated with `dotnet-svcutil` into `Connected Services/<Name>/`. gRPC: a `.proto` file or URL becomes a `<Protobuf>` item with the gRPC packages; Grpc.Tools generates the code when the project builds. OpenAPI: Visual Studio's OpenAPI dialog in an editor tab (a URL or file, namespace, class name, language, options): the document goes into `OpenAPIs/`, the `<OpenApiReference>` item and NSwag's packages into the project; NSwag generates the client when the project builds. |
| Add > .NET Aspire Orchestrator Support... |  | Visual Studio's Add > .NET Aspire Orchestrator Support on web and worker projects: creates the AppHost and ServiceDefaults projects with `dotnet new` when the solution has none (offers to install the Aspire templates when they are missing), registers the project in the AppHost, references ServiceDefaults from it and adds `builder.AddServiceDefaults()` and `app.MapDefaultEndpoints()` to its `Program.cs`. A new AppHost becomes the startup project. |
| Cut | Ctrl+X (macOS: Cmd+X) | Marks the file or folder to move; Paste moves it and updates the namespaces of moved C# files. On a project or solution folder, Paste on a solution folder or the solution moves it there in the solution, as Visual Studio does. |
| Paste | Ctrl+V (macOS: Cmd+V) | Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there. |
| Manage NuGet Packages... |  | Opens the NuGet Package Manager for the project. |
| Manage User Secrets |  | Opens the project's `secrets.json` in your user profile (outside the repository); adds a `UserSecretsId` to the project first if it has none. |
| Remove Unused References... |  | Visual Studio's Remove Unused References: the C# language server's compiler says which assemblies the project's code uses, the last restore (`obj/project.assets.json`) which package and project reference brings each; a dialog lists the references of the project file the code does not use, each with Remove or Keep (Keep, with the reason, for analyzers, build-only packages such as test runners and collectors, and references the build needs otherwise), and Apply removes the chosen ones from the project file. Needs the C# extension and a restored project without compile errors. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |
| Remove from Solution |  | Removes the project from the solution; its files stay on disk. |
| Delete |  | Removes the project from the solution and moves its folder to the trash, after asking; when the folder also holds the solution, another project of the solution or a git repository, only the project file goes to the trash and the question says so. |
| Build |  | Builds the solution or project as a task (`dotnet build`); errors go to the Error List. |
| Rebuild |  | Builds everything again, ignoring what is up to date (`dotnet build --no-incremental`). |
| Clean |  | Deletes the build output (`dotnet clean`). |
| Publish... |  | Opens the Publish tab of the project: publish profiles, settings and the Publish button. |
| Code Cleanup |  | Runs Code Cleanup on the solution, project, folder or C# file: formatting, unused usings and the `.editorconfig` code style fixes (`dotnet format`), with progress and Cancel. See the `shinobi.codeCleanup.severity` setting. |
| Sync Namespaces |  | Changes the namespaces of the C# files of the project or folder to match the project's root namespace and the folders (the language server's "Change namespace" action, which also updates references in other files); needs the C# extension. Asks first, with progress and Cancel. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |
| Open in Terminal |  | Opens a terminal in the folder of the solution, project or folder. |
| Properties | Alt+Enter | Opens the project's Properties tab: Application, Build, Package and Debug (launch profiles), like Visual Studio's project pages; values from Directory.Build.props are shown with their file. |

**On projects that can be started**

| Command | Key | What it does |
|---|---|---|
| Set as Startup Project |  | Makes the project the startup project: the one F5 and Ctrl+F5 start (asks for the launch profile if it has several) and the Entity Framework commands use as `--startup-project`. Writes the `Startup` configuration to `.vscode/launch.json`. Any project can be it, as in Visual Studio; F5 on a class library says it cannot be started directly, with Visual Studio's message, and builds nothing. |
| Open Launch Settings |  | Opens the project's `Properties/launchSettings.json` (URLs, environment variables, command line arguments of its launch profiles); creates it with the default profiles first if it has none. |
| Debug > Start New Instance |  | Builds the project and starts it in the debugger next to whatever already runs, without making it the startup project. |
| Debug > Start Without Debugging |  | Builds the project and runs it without the debugger, without making it the startup project. |
| Debug > Start with dotnet watch (Hot Reload) |  | Runs the project with `dotnet watch` in a terminal named `<project> (watch)`, without the debugger: saved code changes are applied to the running app, changes it cannot apply restart it. Starting it again restarts it; closing the terminal stops it. |

**On the startup project**

| Command | Key | What it does |
|---|---|---|
| Open Launch Settings |  | Opens the project's `Properties/launchSettings.json` (URLs, environment variables, command line arguments of its launch profiles); creates it with the default profiles first if it has none. |
| Debug > Start New Instance |  | Builds the project and starts it in the debugger next to whatever already runs, without making it the startup project. |
| Debug > Start Without Debugging |  | Builds the project and runs it without the debugger, without making it the startup project. |
| Debug > Start with dotnet watch (Hot Reload) |  | Runs the project with `dotnet watch` in a terminal named `<project> (watch)`, without the debugger: saved code changes are applied to the running app, changes it cannot apply restart it. Starting it again restarts it; closing the terminal stops it. |

**On the startup project, when it has several launch profiles**

| Command | Key | What it does |
|---|---|---|
| Set Launch Profile... |  | Picks another launch profile (`Properties/launchSettings.json`) of the startup project. |
| Open Launch Settings |  | Opens the project's `Properties/launchSettings.json` (URLs, environment variables, command line arguments of its launch profiles); creates it with the default profiles first if it has none. |
| Debug > Start New Instance |  | Builds the project and starts it in the debugger next to whatever already runs, without making it the startup project. |
| Debug > Start Without Debugging |  | Builds the project and runs it without the debugger, without making it the startup project. |
| Debug > Start with dotnet watch (Hot Reload) |  | Runs the project with `dotnet watch` in a terminal named `<project> (watch)`, without the debugger: saved code changes are applied to the running app, changes it cannot apply restart it. Starting it again restarts it; closing the terminal stops it. |

**On class libraries**

| Command | Key | What it does |
|---|---|---|
| Set as Startup Project |  | Makes the project the startup project: the one F5 and Ctrl+F5 start (asks for the launch profile if it has several) and the Entity Framework commands use as `--startup-project`. Writes the `Startup` configuration to `.vscode/launch.json`. Any project can be it, as in Visual Studio; F5 on a class library says it cannot be started directly, with Visual Studio's message, and builds nothing. |
| Pack |  | Builds the project's NuGet package (`dotnet pack`) in the active configuration, with the package metadata of the project file (`PackageId`, `Version`, `Authors`, ...), and tells where the `.nupkg` went. |

**On a class library that is the startup project**

| Command | Key | What it does |
|---|---|---|
| Pack |  | Builds the project's NuGet package (`dotnet pack`) in the active configuration, with the package metadata of the project file (`PackageId`, `Version`, `Authors`, ...), and tells where the `.nupkg` went. |

**On test projects (neither an application nor a library)**

| Command | Key | What it does |
|---|---|---|
| Set as Startup Project |  | Makes the project the startup project: the one F5 and Ctrl+F5 start (asks for the launch profile if it has several) and the Entity Framework commands use as `--startup-project`. Writes the `Startup` configuration to `.vscode/launch.json`. Any project can be it, as in Visual Studio; F5 on a class library says it cannot be started directly, with Visual Studio's message, and builds nothing. |

**On an unloaded project (instead of the menu above)**

| Command | Key | What it does |
|---|---|---|
| Reload Project |  | Takes the unloaded project back into solution builds and shows its files again. |
| Edit Project File |  | Opens the project file (`.csproj`) in the editor, like double-clicking the project. |
| Remove from Solution |  | Removes the project from the solution; its files stay on disk. |
| Delete |  | Removes the project from the solution and moves its folder to the trash, after asking; when the folder also holds the solution, another project of the solution or a git repository, only the project file goes to the trash and the question says so. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |
| Open in Terminal |  | Opens a terminal in the folder of the solution, project or folder. |

**On an MSBuild project that is not a C#, Visual Basic or F# project (`.sqlproj`, `.esproj`, `.shproj`, `.dcproj`, `.vcxproj`...), instead of the menu above**

| Command | Key | What it does |
|---|---|---|
| Edit Project File |  | Opens the project file (`.csproj`) in the editor, like double-clicking the project. |
| Unload Project |  | Leaves the project out of solution builds and shows it greyed out and collapsed in the tree; Reload Project undoes it. Remembered for this workspace. |
| Add > Existing Item... | Shift+Alt+A | Copies files from anywhere into the project or folder; asks before replacing a file with the same name. |
| Add > New Folder |  | Creates a folder; type its name in the tree. |
| Add > New File |  | Creates an empty file; type its name in the tree. |
| Cut | Ctrl+X (macOS: Cmd+X) | Marks the file or folder to move; Paste moves it and updates the namespaces of moved C# files. On a project or solution folder, Paste on a solution folder or the solution moves it there in the solution, as Visual Studio does. |
| Paste | Ctrl+V (macOS: Cmd+V) | Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |
| Remove from Solution |  | Removes the project from the solution; its files stay on disk. |
| Delete |  | Removes the project from the solution and moves its folder to the trash, after asking; when the folder also holds the solution, another project of the solution or a git repository, only the project file goes to the trash and the question says so. |
| Build |  | Builds the solution or project as a task (`dotnet build`); errors go to the Error List. |
| Rebuild |  | Builds everything again, ignoring what is up to date (`dotnet build --no-incremental`). |
| Clean |  | Deletes the build output (`dotnet clean`). |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |
| Open in Terminal |  | Opens a terminal in the folder of the solution, project or folder. |

**On an unavailable project: its file is missing (instead of the menu above)**

| Command | Key | What it does |
|---|---|---|
| Remove from Solution |  | Removes the project from the solution; its files stay on disk. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |

**In test projects**

| Command | Key | What it does |
|---|---|---|
| Run Tests |  | Builds and runs the tests in the solution, project, folder or file; results appear in the Test Explorer. |
| Debug Tests |  | Like Run Tests, with the debugger attached: breakpoints in tests and tested code are hit. |

**On projects that reference Entity Framework Core or Entity Framework 6, and on C# projects (Reverse Engineer)**

| Command | Key | What it does |
|---|---|---|
| Entity Framework > Reverse Engineer... |  | Database-first, as EF Core Power Tools: a wizard for the connection (SQL Server, SQLite, PostgreSQL), the tables, views, stored procedures and functions, and the options (namespace, DbContext name, folders, data annotations, pluralization, nullable reference types, database names, connection string). Generates the DbContext and entity classes with `efcpt` (EF Core Power Tools CLI) and saves the choices in `efpt.config.json`, the file Power Tools for Visual Studio uses. |
| Entity Framework > Refresh from Database |  | Generates the code again with the choices in the project's `efpt.config.json` (Power Tools' Refresh), for example after the database changed; the connection is the one used last on this machine (asked when there is none). |
| Entity Framework > Add Migration... |  | Opens the Add Migration form (Visual Studio's `Add-Migration`): the name, the output folder and namespace (EF Core) or Re-scaffold and Ignore model changes (EF6), the DbContext project, the startup project and the DbContext, prefilled with the values used last; Run runs `dotnet ef migrations add` (EF Core, needs the `dotnet-ef` tool; the extension offers to install it) or `ef6 migrations add` (EF6) and the form shows the command line first. When it succeeded the new migration opens in the editor, as with Add-Migration in Visual Studio. |
| Entity Framework > List Migrations... |  | Opens the List Migrations form (`Get-Migration`) with an optional connection string; Run lists the migrations in a task, "(Pending)" after those the database does not have yet (`dotnet ef migrations list`; EF6: `ef6 migrations list`, the applied ones). |
| Entity Framework > Update Database... |  | Opens the Update Database form (`Update-Database`): the target migration (the last one, an earlier one to go back, or "(initial)" to revert them all; the list shows which are applied) and an optional connection string; Run runs `dotnet ef database update` or `ef6 database update`. Going back asks first: the Down methods of the later migrations run and their data may be lost. |
| Entity Framework > Generate SQL Script... |  | Opens the Generate SQL Script form (`Script-Migration`, EF6: `Update-Database -Script`): From (default "(initial)", the empty database), To (default the last migration), idempotent, and an output file (empty: the script opens in an unsaved SQL editor), for deployments. |
| Entity Framework > Enable Migrations... |  | EF6 projects: opens the Enable Migrations form (`Enable-Migrations`): the DbContext, the migrations folder and whether automatic migrations are on; Run builds the project and runs `ef6 migrations enable`, which writes `Migrations/Configuration.cs`. |
| Entity Framework > Bundle Migrations... |  | EF Core: opens the Bundle Migrations form (`Bundle-Migration`): the runtime (this machine or another), whether the .NET runtime goes in (self-contained) and the output file; Run builds `efbundle` with `dotnet ef migrations bundle`, an executable that updates a database without the SDK or the source. |
| Entity Framework > Remove Last Migration... |  | EF Core: opens the Remove Migration form (`Remove-Migration`); Run deletes the last migration with `dotnet ef migrations remove`, which fails when it is applied to the database unless Force (revert it first) is on. |
| Entity Framework > Check Pending Model Changes... |  | EF Core 8 or later: opens the Check Pending Model Changes form (DbContext, startup project); Run checks with `dotnet ef migrations has-pending-model-changes` whether the model has changes that no migration has yet, for example before a commit. The task's terminal shows the tool's answer and a notification says what it found. |
| Entity Framework > DbContext Info... |  | EF Core: opens the DbContext Info form (DbContext, startup project); Run shows the DbContext's type, provider, database name, data source and options with `dotnet ef dbcontext info` in a task's terminal. |
| Entity Framework > Optimize DbContext... |  | EF Core: opens the Optimize DbContext form (`Optimize-DbContext`): the folder of the project (`CompiledModels` to start with) and the namespace (empty: from the folder); Run generates the compiled model with `dotnet ef dbcontext optimize`, for a faster start with large models. Run it again when the model changes. |
| Entity Framework > Drop Database... |  | EF Core: opens the Drop Database form (`Drop-Database`); Run asks, naming the database the DbContext uses (the SQLite file, or the database and its server), then deletes it with `dotnet ef database drop`. |

**On loaded projects that reference unloaded projects**

| Command | Key | What it does |
|---|---|---|
| Load Direct Dependencies |  | Reloads the unloaded projects the project references. |
| Load Entire Dependency Tree |  | Reloads every unloaded project the project needs, also through other projects. |

## Folder

| Command | Key | What it does |
|---|---|---|
| Add > New Item... | Ctrl+Shift+A (macOS: Cmd+Shift+A) | Opens the Add New Item wizard: C# types with the folder's namespace, F# source, signature and script files (at the end of the folder in the compile order), Visual Basic classes, interfaces, modules and code files, or any `dotnet new` item template of the project's language. On the solution or a solution folder: a file next to the solution (text, JSON, `.editorconfig`, `Directory.Build.props`, ...) that becomes a solution item (on the solution: in "Solution Items"). |
| Add > Existing Item... | Shift+Alt+A | Copies files from anywhere into the project or folder; asks before replacing a file with the same name. |
| Add > Existing Item As Link... |  | Adds files from outside the project as links (Visual Studio's Add As Link): they stay where they are, the project shows them in this folder (`<Compile Include="..\Shared\X.cs" Link="X.cs" />`). |
| Add > New Scaffolded Item... |  | Web projects and their folders: Visual Studio's Add > New Scaffolded Item...: MVC and API controllers (empty, with read/write actions, using Entity Framework), Razor views (with MVC), minimal API endpoints, Razor pages (empty, Entity Framework CRUD), Razor components (with Blazor) and Identity, generated by `dotnet aspnet-codegenerator` into the clicked folder. Asks before it installs the tool (for the repository or globally) and before it adds the packages the project needs. |
| Add > New Folder |  | Creates a folder; type its name in the tree. |
| Add > New File |  | Creates an empty file; type its name in the tree. |
| Copy | Ctrl+C (macOS: Cmd+C) | Copies the file or folder; Paste puts a copy into another folder. |
| Cut | Ctrl+X (macOS: Cmd+X) | Marks the file or folder to move; Paste moves it and updates the namespaces of moved C# files. On a project or solution folder, Paste on a solution folder or the solution moves it there in the solution, as Visual Studio does. |
| Paste | Ctrl+V (macOS: Cmd+V) | Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |
| Delete | Delete (macOS: Cmd+Backspace) | Moves the file or folder to the trash, after asking. On a linked file this is the real file outside the project: the question says so and offers Remove Link instead. |
| Code Cleanup |  | Runs Code Cleanup on the solution, project, folder or C# file: formatting, unused usings and the `.editorconfig` code style fixes (`dotnet format`), with progress and Cancel. See the `shinobi.codeCleanup.severity` setting. |
| Sync Namespaces |  | Changes the namespaces of the C# files of the project or folder to match the project's root namespace and the folders (the language server's "Change namespace" action, which also updates references in other files); needs the C# extension. Asks first, with progress and Cancel. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |
| Open in Terminal |  | Opens a terminal in the folder of the solution, project or folder. |

**On the Connected Services folder**

| Command | Key | What it does |
|---|---|---|
| Add Service Reference... |  | Asks for the kind of service. WCF Web Service: a SOAP client from a WSDL URL or file, generated with `dotnet-svcutil` into `Connected Services/<Name>/`. gRPC: a `.proto` file or URL becomes a `<Protobuf>` item with the gRPC packages; Grpc.Tools generates the code when the project builds. OpenAPI: Visual Studio's OpenAPI dialog in an editor tab (a URL or file, namespace, class name, language, options): the document goes into `OpenAPIs/`, the `<OpenApiReference>` item and NSwag's packages into the project; NSwag generates the client when the project builds. |

**On a service reference (a folder in Connected Services)**

| Command | Key | What it does |
|---|---|---|
| Update Service Reference |  | Regenerates the service reference from its WSDL, for the project's current target framework. |
| Configure Service Reference... |  | Visual Studio's Configure WCF Web Service Reference: changes the address (a URL or a WSDL file), the namespace, the data type options (message contracts, collection and dictionary types, reusing types from all or the selected referenced packages and projects) and the client options (access level of the generated classes, synchronous operations), then generates the client again with `dotnet-svcutil` and keeps the options in `ConnectedService.json`. |
| Remove Service Reference |  | Removes the service reference: deletes its folder after asking; the WCF packages stay. |

**On folders the project contains (SDK-style projects)**

| Command | Key | What it does |
|---|---|---|
| Exclude From Project |  | Takes the file or folder out of the project (a `Remove` item in the project file) and leaves it on disk. It stays visible with Show All Files, greyed out. |

**On folders the project does not contain (Show All Files)**

| Command | Key | What it does |
|---|---|---|
| Include In Project |  | Puts a file or folder the project does not contain back into it: deletes the `Remove` item that excluded it, or adds `Include` items. Shown with Show All Files. |

**In test projects**

| Command | Key | What it does |
|---|---|---|
| Run Tests |  | Builds and runs the tests in the solution, project, folder or file; results appear in the Test Explorer. |
| Debug Tests |  | Like Run Tests, with the debugger attached: breakpoints in tests and tested code are hit. |

**On files and folders of F# projects that can move up in the compile order (not the first of their folder)**

| Command | Key | What it does |
|---|---|---|
| Move Up | Alt+Up | F# projects: moves the file one place up in the compile order (the order of the `<Compile Include>` items in the `.fsproj`, which F# compiles in). Within its folder, as in Visual Studio; a folder moves with all its files. Not on the first file of a folder. |

**On files and folders of F# projects that can move down in the compile order (not the last of their folder)**

| Command | Key | What it does |
|---|---|---|
| Move Down | Alt+Down | F# projects: moves the file or folder one place down in the compile order. Not on the last file of a folder. |

## File

| Command | Key | What it does |
|---|---|---|
| Open |  | Opens the file in the editor. Generated files open read-only. |
| Copy | Ctrl+C (macOS: Cmd+C) | Copies the file or folder; Paste puts a copy into another folder. |
| Cut | Ctrl+X (macOS: Cmd+X) | Marks the file or folder to move; Paste moves it and updates the namespaces of moved C# files. On a project or solution folder, Paste on a solution folder or the solution moves it there in the solution, as Visual Studio does. |
| Paste | Ctrl+V (macOS: Cmd+V) | Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there. |
| Rename | F2 | Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent. |
| Delete | Delete (macOS: Cmd+Backspace) | Moves the file or folder to the trash, after asking. On a linked file this is the real file outside the project: the question says so and offers Remove Link instead. |
| Code Cleanup |  | Runs Code Cleanup on the solution, project, folder or C# file: formatting, unused usings and the `.editorconfig` code style fixes (`dotnet format`), with progress and Cancel. See the `shinobi.codeCleanup.severity` setting. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |
| Reveal in Explorer |  | Shows the file or folder in your operating system's file manager. |
| Properties | F4 | Opens the file's Properties tab, like Visual Studio's Properties window: Build Action, Copy to Output Directory, Custom Tool and Custom Tool Namespace (written into the project file as Visual Studio does), File Name and Full Path. F4 on another file shows that file in the same tab. |

**On files the project contains (SDK-style projects)**

| Command | Key | What it does |
|---|---|---|
| Exclude From Project |  | Takes the file or folder out of the project (a `Remove` item in the project file) and leaves it on disk. It stays visible with Show All Files, greyed out. |

**On files the project does not contain (Show All Files)**

| Command | Key | What it does |
|---|---|---|
| Include In Project |  | Puts a file or folder the project does not contain back into it: deletes the `Remove` item that excluded it, or adds `Include` items. Shown with Show All Files. |

**On linked files (they live outside the project folder)**

| Command | Key | What it does |
|---|---|---|
| Remove Link |  | Takes a linked file out of the project: deletes the item that links it (the one with `Link`) from the project file. The file itself stays where it is. |

**On a file the project lists that is missing on disk (instead of the file menu)**

| Command | Key | What it does |
|---|---|---|
| Remove from Project |  | Takes the item of a file that is missing on disk out of the project file (Visual Studio shows such an item with a warning). |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |

**In test projects**

| Command | Key | What it does |
|---|---|---|
| Run Tests |  | Builds and runs the tests in the solution, project, folder or file; results appear in the Test Explorer. |
| Debug Tests |  | Like Run Tests, with the debugger attached: breakpoints in tests and tested code are hit. |

**On C# files**

| Command | Key | What it does |
|---|---|---|
| Generate TypeScript Interface |  | C# files: writes TypeScript interfaces of the file's classes, records, structs and interfaces (and TypeScript enums or string unions of its enums), with every type they use, as System.Text.Json writes them: the project's naming policy (camelCase in ASP.NET Core), `[JsonPropertyName]`, `[JsonIgnore]`, nullable types with `null`, read-only and `init` properties as `readonly`. Asks whether to copy it to the clipboard or open it in a new editor. Needs the C# extension. The editor's context menu has it for the selection or the type at the cursor; see [Generate TypeScript Interface](enhanced-refactorings.md#generate-typescript-interface). |

**On compiled files of F# projects (the order of the project file is the compile order)**

| Command | Key | What it does |
|---|---|---|
| Add Above > New Item... |  | F# projects: opens the Add New Item wizard (F# source, signature and script files and the `dotnet new` item templates) for the folder of the file; the new file goes right above it in the compile order (its `<Compile Include>` is written above the clicked one). |
| Add Above > Existing Item... |  | F# projects: copies files from anywhere into the folder of the file and puts them right above it in the compile order. |
| Add Below > New Item... |  | F# projects: like Add Above > New Item..., the new file goes right below the clicked one. |
| Add Below > Existing Item... |  | F# projects: like Add Above > Existing Item..., the files go right below the clicked one. |

**On files and folders of F# projects that can move up in the compile order (not the first of their folder)**

| Command | Key | What it does |
|---|---|---|
| Move Up | Alt+Up | F# projects: moves the file one place up in the compile order (the order of the `<Compile Include>` items in the `.fsproj`, which F# compiles in). Within its folder, as in Visual Studio; a folder moves with all its files. Not on the first file of a folder. |

**On files and folders of F# projects that can move down in the compile order (not the last of their folder)**

| Command | Key | What it does |
|---|---|---|
| Move Down | Alt+Down | F# projects: moves the file or folder one place down in the compile order. Not on the last file of a folder. |

## Connected Services (of a project with gRPC or OpenAPI references and no such folder on disk)

| Command | Key | What it does |
|---|---|---|
| Add Service Reference... |  | Asks for the kind of service. WCF Web Service: a SOAP client from a WSDL URL or file, generated with `dotnet-svcutil` into `Connected Services/<Name>/`. gRPC: a `.proto` file or URL becomes a `<Protobuf>` item with the gRPC packages; Grpc.Tools generates the code when the project builds. OpenAPI: Visual Studio's OpenAPI dialog in an editor tab (a URL or file, namespace, class name, language, options): the document goes into `OpenAPIs/`, the `<OpenApiReference>` item and NSwag's packages into the project; NSwag generates the client when the project builds. |

## gRPC reference (in Connected Services)

| Command | Key | What it does |
|---|---|---|
| Open |  | Opens the file in the editor. Generated files open read-only. |
| Remove gRPC Reference |  | Removes the `<Protobuf>` item from the project file after asking; the `.proto` file and the gRPC packages stay. |

**On a gRPC reference added from a URL**

| Command | Key | What it does |
|---|---|---|
| Update gRPC Reference |  | Downloads the `.proto` file again from the URL it was added from (`SourceUrl`) and replaces the local file only when it changed. |

## OpenAPI reference (in Connected Services)

| Command | Key | What it does |
|---|---|---|
| Open |  | Opens the file in the editor. Generated files open read-only. |
| Configure OpenAPI Reference... |  | Visual Studio's Edit of an OpenAPI reference: the namespace, class name, code generation language and NSwag options of the `<OpenApiReference>` item, changed where the project file writes them. |
| View Generated Code |  | Opens the client NSwag generated at the last build (`obj/<file>Client.cs`, or the `OutputPath` of the item). |
| Remove OpenAPI Reference |  | Removes the `<OpenApiReference>` item after asking; a document downloaded from a URL is deleted, and NSwag's packages are removed when no other OpenAPI reference uses them (Newtonsoft.Json stays). |

**On an OpenAPI reference added from a URL**

| Command | Key | What it does |
|---|---|---|
| Update OpenAPI Reference |  | Downloads the OpenAPI document again from the URL it was added from (`SourceUri`), replaces the local file only when it changed and says which operations and schemas changed; Show Changes opens the diff. |

## Dependencies

| Command | Key | What it does |
|---|---|---|
| Manage NuGet Packages... |  | Opens the NuGet Package Manager for the project. |
| Remove Unused References... |  | Visual Studio's Remove Unused References: the C# language server's compiler says which assemblies the project's code uses, the last restore (`obj/project.assets.json`) which package and project reference brings each; a dialog lists the references of the project file the code does not use, each with Remove or Keep (Keep, with the reason, for analyzers, build-only packages such as test runners and collectors, and references the build needs otherwise), and Apply removes the chosen ones from the project file. Needs the C# extension and a restored project without compile errors. |
| Add Project Reference... |  | Adds a reference to another project of the solution. |
| Add Assembly Reference... |  | Adds a reference to a `.dll` file (with its hint path). |
| Add Service Reference... |  | Asks for the kind of service. WCF Web Service: a SOAP client from a WSDL URL or file, generated with `dotnet-svcutil` into `Connected Services/<Name>/`. gRPC: a `.proto` file or URL becomes a `<Protobuf>` item with the gRPC packages; Grpc.Tools generates the code when the project builds. OpenAPI: Visual Studio's OpenAPI dialog in an editor tab (a URL or file, namespace, class name, language, options): the document goes into `OpenAPIs/`, the `<OpenApiReference>` item and NSwag's packages into the project; NSwag generates the client when the project builds. |
| Restore Dependencies |  | Restores the NuGet packages of the project (`dotnet restore`). |

## Analyzers, Frameworks, Packages, Projects, Assemblies (under Dependencies)

**On Packages**

| Command | Key | What it does |
|---|---|---|
| Manage NuGet Packages... |  | Opens the NuGet Package Manager for the project. |
| Add Package... |  | Adds a NuGet package to the project without opening the NuGet Package Manager: a quick pick searches the configured package sources as you type, then lists the package's versions (the newest stable one first). Installs it as the manager does: `dotnet add package`, or with Central Package Management a `PackageVersion` in `Directory.Packages.props`. |
| Restore Dependencies |  | Restores the NuGet packages of the project (`dotnet restore`). |

**On Projects**

| Command | Key | What it does |
|---|---|---|
| Add Project Reference... |  | Adds a reference to another project of the solution. |

**On Assemblies**

| Command | Key | What it does |
|---|---|---|
| Add Assembly Reference... |  | Adds a reference to a `.dll` file (with its hint path). |

## Package, project or assembly reference

| Command | Key | What it does |
|---|---|---|
| Remove | Delete (macOS: Cmd+Backspace) | Removes the package, project or assembly reference from the project file, after asking. |

**On a package reference**

| Command | Key | What it does |
|---|---|---|
| Update... |  | Opens the NuGet Package Manager at the package: on Updates with it selected, or on Installed when it has no update (Visual Studio's Update... on a package). |
| Update to Latest Version |  | Updates the package to its newest version on the package sources without opening the NuGet Package Manager: the newest stable one, or the newest prerelease when the project uses a prerelease of it, inside a version range the project writes. With Central Package Management it changes the version in `Directory.Packages.props` (asking first when that changes other projects too). An exact version (Block Updates) is left alone. |

## Package a package depends on

No context menu.

## Project a referenced project references (under Dependencies > Projects)

No context menu.

## Shared framework (under Dependencies > Frameworks)

No context menu.

## Analyzer

No context menu.

## Source generator

No context menu.

## Generated file

| Command | Key | What it does |
|---|---|---|
| Open |  | Opens the file in the editor. Generated files open read-only. |
| Copy Full Path |  | Copies the full path of the item to the clipboard. |

## Error List

On a row of the Error List. VS Code's own Cut, Copy and Paste are not in it.

| Command | Key | What it does |
|---|---|---|
| Copy | Ctrl+C (macOS: Cmd+C) | Copies the selected text when text is selected; otherwise the row, as Visual Studio copies it: a line with the column names (Severity, Code, Description, Project, File, Line), then the row, separated by tabs, with the file's full path. |
| Show Error Help |  | Opens the help page of the code in the browser (Microsoft Learn for CS, IDE, CA and NETSDK codes, or the analyzer's own link). Only on rows whose code has one. |
| Go To Location |  | Opens the file at the line and column, as a double-click or Enter does. |
