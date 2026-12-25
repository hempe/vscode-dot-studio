import type { NodeType } from '../types';
import type { ProjectActionCmd } from '../types/commands/project-action';

// Solution Explorer context menus. They are shown natively by VS Code through `webview/context`
// menu contributions; `npm run generate:menus` writes the matching commands, menus and keybindings
// into package.json (a unit test fails if package.json is out of date).
//
// No vscode/node imports here: this module is loaded by the generator script and the webview.

export type MenuActionType = ProjectActionCmd['action'];

export interface MenuCommand {
    readonly title: string;
    /** What the command does, for the menu reference (docs/context-menus.md) */
    readonly description: string;
    /** VS Code key binding, active while a tree node of a type whose menu contains this command has focus */
    readonly key?: string;
    readonly mac?: string;
}

export const COMMAND_PREFIX = 'shinobi.solutionExplorer.';

/** package.nls key of a menu command's title (package.json holds `%key%`) */
export const commandTitleNlsKey = (action: MenuCommandAction | string) => `command.${COMMAND_PREFIX}${action}.title`;
/** package.nls key of a command's title by its full id (the Error List's row menu) */
const titleNlsKeyOf = (command: string) => `command.${command}.title`;
/** package.nls key of a submenu's label */
export const submenuLabelNlsKey = (id: SubmenuId | string) => `submenu.${COMMAND_PREFIX}${id}.label`;

/** Context key holding the type of the focused tree node, empty when the tree isn't focused or a rename is in progress */
/** `contextValue` of project nodes that can be the startup project */
export const EXECUTABLE_PROJECT = 'executable';
/** `contextValue` of the startup project */
export const STARTUP_PROJECT = 'startup';
/** `contextValue` of the startup project when it has several launch profiles */
export const STARTUP_PROJECT_WITH_PROFILES = 'startupWithProfiles';
/** `contextValue` of class libraries, which can be packed into a NuGet package */
export const LIBRARY_PROJECT = 'library';
/** `contextValue` of a class library that is the startup project (Visual Studio lets any project be it; F5 then refuses to start it) */
export const STARTUP_LIBRARY = 'startupLibrary';
/** `contextValue` of a loaded .NET project that is neither an application nor a library (a test project): it can be the startup project */
export const NOT_STARTABLE_PROJECT = 'notStartable';
/** `contextValue` of such a project that is the startup project */
export const STARTUP_NOT_STARTABLE = 'startupNotStartable';
/** `contextValue` of projects the user unloaded: their menu has no build, add or run items */
export const UNLOADED_PROJECT = 'unloaded';
/** A project whose file is missing on disk (Visual Studio: "unavailable") */
export const UNAVAILABLE_PROJECT = 'unavailable';
/**
 * `contextValue` of an MSBuild project that is not a C#, Visual Basic or F# project (`.sqlproj`, `.esproj`, `.shproj`, `.dcproj`, `.vcxproj`...):
 * its own menu, build and the project file, without the .NET items (NuGet, references, Properties, run)
 */
export const MSBUILD_PROJECT = 'msbuild';
/** `contextValue` of a temporary solution (a folder or project opened without a solution), not saved yet */
export const UNSAVED_SOLUTION = 'unsaved';
/** `contextValue` of files and folders the project contains (SDK-style projects): they can be excluded */
export const INCLUDED_ITEM = 'included';
/** `contextValue` of files and folders on disk the project does not contain (shown with Show All Files): they can be included */
export const EXCLUDED_ITEM = 'excluded';
/** `contextValue` of linked files (the file lives outside the project folder): Remove Link takes the link out */
export const LINKED_ITEM = 'linked';
/** A file the project lists that is missing on disk (Visual Studio: the item with a warning) */
export const MISSING_ITEM = 'missing';
/** `contextValue` of gRPC and OpenAPI references added from a URL: they can be updated */
export const URL_REFERENCE = 'url';
/** Key of project rows that reference Entity Framework Core, set in their `data-vscode-context` */
export const ENTITY_FRAMEWORK_PROJECT = 'usesEntityFramework';
/** Key of project rows that reference Entity Framework 6 (`EntityFramework`): Enable Migrations, migrations with ef6 */
export const ENTITY_FRAMEWORK_6_PROJECT = 'usesEntityFramework6';
/** Key of project rows with migrations commands: they reference Entity Framework Core or Entity Framework 6 */
export const MIGRATIONS_PROJECT = 'hasMigrations';
/** Key of loaded C# project rows: Reverse Engineer (database-first) can generate code into them */
export const CAN_REVERSE_ENGINEER = 'canReverseEngineer';
/** Key of project rows with an EF Core Power Tools configuration (`efpt.config.json`): Refresh from Database */
export const HAS_EFPT_CONFIG = 'hasEfptConfig';
/** Key of project rows with the Entity Framework submenu: they reference Entity Framework Core or can be reverse engineered */
export const ENTITY_FRAMEWORK_MENU = 'hasEntityFrameworkMenu';
/** Key of tree rows in test projects (the project and everything in it), set in their `data-vscode-context` */
export const IN_TEST_PROJECT = 'inTestProject';
/** Key of web and worker project rows that can get Aspire orchestration (not an AppHost or ServiceDefaults themselves) */
export const ASPIRE_ORCHESTRATION_CANDIDATE = 'canAddAspireOrchestration';
/** Key of tree rows in web projects (the web SDK: the project and everything in it), set in their `data-vscode-context` */
export const IN_WEB_PROJECT = 'inWebProject';
/** Keys of the solution row while a solution filter is open and of rows around unloaded projects, set in their `data-vscode-context` */
export const FILTER_OPEN = 'filterOpen';
export const HAS_UNLOADED_PROJECTS = 'hasUnloadedProjects';
export const SHOWS_UNLOADED = 'showsUnloaded';
/** On the solution row: Show All Files is on (it shows the unloaded projects anyway) */
export const SHOWS_ALL_FILES = 'showsAllFiles';
/** Key of loaded project rows whose references include unloaded projects */
export const HAS_UNLOADED_DEPENDENCIES = 'hasUnloadedDependencies';
/** Keys of F# files and folders in the compile order (Add Above / Below) and of those that can move up or down in it */
export const IN_COMPILE_ORDER = 'inCompileOrder';
export const CAN_MOVE_UP = 'canMoveUp';
export const CAN_MOVE_DOWN = 'canMoveDown';
/** A C# source file (`.cs`): Generate TypeScript Interface */
export const CSHARP_FILE = 'csharpFile';

export const FOCUSED_NODE_TYPE_CONTEXT = 'shinobi.solutionExplorer.focusedNodeType';

export const menuCommands = {
    openFile: { title: 'Open', description: 'Opens the file in the editor. Generated files open read-only.' },
    unloadProject: { title: 'Unload Project', description: 'Leaves the project out of solution builds and shows it greyed out and collapsed in the tree; Reload Project undoes it. Remembered for this workspace.' },
    reloadProject: { title: 'Reload Project', description: 'Takes the unloaded project back into solution builds and shows its files again.' },
    loadDirectDependencies: { title: 'Load Direct Dependencies', description: 'Reloads the unloaded projects the project references.' },
    loadEntireDependencyTree: { title: 'Load Entire Dependency Tree', description: 'Reloads every unloaded project the project needs, also through other projects.' },
    editProjectFile: { title: 'Edit Project File', description: 'Opens the project file (`.csproj`) in the editor, like double-clicking the project.' },
    addNewProject: { title: 'New Project...', description: 'Opens the Add New Project wizard; the new project goes into the solution or into this solution folder.' },
    addExistingProject: { title: 'Existing Project...', description: 'Adds a project file from disk to the solution or to this solution folder.' },
    addSolutionFolder: { title: 'New Solution Folder', description: 'Adds a solution folder (a virtual folder in the solution file, not on disk).' },
    saveSolutionAs: { title: 'Save Solution As...', description: 'Saves a temporary solution (a folder or project opened without a solution) as a `.slnx` or `.sln` file where you choose; the solution then opens from there. Only on a solution that is not saved yet; the first change of the solution asks the same.' },
    showUnloadedProjects: { title: 'Show Unloaded Projects', description: 'Shows the unloaded projects of the solution, greyed out (hidden by default while a solution filter is open).' },
    hideUnloadedProjects: { title: 'Hide Unloaded Projects', description: 'Hides the unloaded projects, as Visual Studio does when it opens a solution filter.' },
    saveAsSolutionFilter: { title: 'Save As Solution Filter...', description: 'Saves the loaded projects as a solution filter (`.slnf`); opening it later loads only those.' },
    addSolutionItem: { title: 'Existing Item...', description: 'Adds a file to the solution as a solution item (on the solution: into the "Solution Items" folder). A project file is added as a project. Visual Studio\'s Add > Existing Item... on the solution.', key: 'shift+alt+a' },
    addFile: { title: 'New File', description: 'Creates an empty file; type its name in the tree.' },
    addNewItem: { title: 'New Item...', description: "Opens the Add New Item wizard: C# types with the folder's namespace, F# source, signature and script files (at the end of the folder in the compile order), Visual Basic classes, interfaces, modules and code files, or any `dotnet new` item template of the project's language. On the solution or a solution folder: a file next to the solution (text, JSON, `.editorconfig`, `Directory.Build.props`, ...) that becomes a solution item (on the solution: in \"Solution Items\").", key: 'ctrl+shift+a', mac: 'cmd+shift+a' },
    addExistingItem: { title: 'Existing Item...', description: 'Copies files from anywhere into the project or folder; asks before replacing a file with the same name.', key: 'shift+alt+a' },
    addExistingItemAsLink: { title: 'Existing Item As Link...', description: "Adds files from outside the project as links (Visual Studio's Add As Link): they stay where they are, the project shows them in this folder (`<Compile Include=\"..\\Shared\\X.cs\" Link=\"X.cs\" />`)." },
    addNewItemAbove: { title: 'New Item...', description: 'F# projects: opens the Add New Item wizard (F# source, signature and script files and the `dotnet new` item templates) for the folder of the file; the new file goes right above it in the compile order (its `<Compile Include>` is written above the clicked one).' },
    addExistingItemAbove: { title: 'Existing Item...', description: 'F# projects: copies files from anywhere into the folder of the file and puts them right above it in the compile order.' },
    addNewItemBelow: { title: 'New Item...', description: 'F# projects: like Add Above > New Item..., the new file goes right below the clicked one.' },
    addExistingItemBelow: { title: 'Existing Item...', description: 'F# projects: like Add Above > Existing Item..., the files go right below the clicked one.' },
    moveUp: { title: 'Move Up', description: "F# projects: moves the file one place up in the compile order (the order of the `<Compile Include>` items in the `.fsproj`, which F# compiles in). Within its folder, as in Visual Studio; a folder moves with all its files. Not on the first file of a folder.", key: 'alt+up' },
    moveDown: { title: 'Move Down', description: 'F# projects: moves the file or folder one place down in the compile order. Not on the last file of a folder.', key: 'alt+down' },
    addFolder: { title: 'New Folder', description: 'Creates a folder; type its name in the tree.' },
    addProjectReference: { title: 'Add Project Reference...', description: 'Adds a reference to another project of the solution.' },
    addAssemblyReference: { title: 'Add Assembly Reference...', description: 'Adds a reference to a `.dll` file (with its hint path).' },
    manageNuGetPackages: { title: 'Manage NuGet Packages...', description: 'Opens the NuGet Package Manager for the project.' },
    manageUserSecrets: { title: 'Manage User Secrets', description: "Opens the project's `secrets.json` in your user profile (outside the repository); adds a `UserSecretsId` to the project first if it has none." },
    manageNuGetPackagesForSolution: { title: 'Manage NuGet Packages...', description: 'Opens the NuGet Package Manager for all projects of the solution, with Consolidate.' },
    manageDotnetTools: { title: 'Manage .NET Tools...', description: "Opens the .NET Tools tab: Browse (NuGet packages of type DotnetTool, with their README and commands), Installed (the repository's tools from its tool manifest `dotnet-tools.json`, and your global ones) and Updates; installs for the repository (the manifest, created when there is none) or globally, and restores the manifest's tools." },
    convertToCentralPackageManagement: { title: 'Convert to Central Package Management...', description: "Moves the package versions of all projects into a new `Directory.Packages.props` next to the solution (NuGet's Central Package Management) and removes `Version` from their package references, after a preview. Different versions of a package: the highest for all, or the others kept as `VersionOverride`; per-framework (conditional) versions stay as `VersionOverride`; a project CPM cannot take (a floating version) keeps its versions. Restores the solution afterwards. Not when the solution has a `Directory.Packages.props` already." },
    moveSharedPackages: { title: 'Move Shared Packages to Directory.Build.props...', description: "Declares a package several projects reference the same way once, in the `Directory.Build.props` of the folder those projects share (created when there is none), and removes its `PackageReference` from their project files, after you pick the packages and see a preview. Different versions: the highest for all. Every project below that folder gets the package. Works with and without Central Package Management. Restores the solution afterwards." },
    restoreNugets: { title: 'Restore NuGet Packages', description: 'Restores the NuGet packages of the solution (`dotnet restore`).' },
    restoreDependencies: { title: 'Restore Dependencies', description: 'Restores the NuGet packages of the project (`dotnet restore`).' },
    setStartupProject: { title: 'Set as Startup Project', description: "Makes the project the startup project: the one F5 and Ctrl+F5 start (asks for the launch profile if it has several) and the Entity Framework commands use as `--startup-project`. Writes the `Startup` configuration to `.vscode/launch.json`. Any project can be it, as in Visual Studio; F5 on a class library says it cannot be started directly, with Visual Studio's message, and builds nothing." },
    chooseLaunchProfile: { title: 'Set Launch Profile...', description: 'Picks another launch profile (`Properties/launchSettings.json`) of the startup project.' },
    openLaunchSettings: { title: 'Open Launch Settings', description: "Opens the project's `Properties/launchSettings.json` (URLs, environment variables, command line arguments of its launch profiles); creates it with the default profiles first if it has none." },
    addAspireOrchestratorSupport: { title: '.NET Aspire Orchestrator Support...', description: "Visual Studio's Add > .NET Aspire Orchestrator Support on web and worker projects: creates the AppHost and ServiceDefaults projects with `dotnet new` when the solution has none (offers to install the Aspire templates when they are missing), registers the project in the AppHost, references ServiceDefaults from it and adds `builder.AddServiceDefaults()` and `app.MapDefaultEndpoints()` to its `Program.cs`. A new AppHost becomes the startup project." },
    addServiceReference: { title: 'Add Service Reference...', description: 'Asks for the kind of service. WCF Web Service: a SOAP client from a WSDL URL or file, generated with `dotnet-svcutil` into `Connected Services/<Name>/`. gRPC: a `.proto` file or URL becomes a `<Protobuf>` item with the gRPC packages; Grpc.Tools generates the code when the project builds. OpenAPI: Visual Studio\'s OpenAPI dialog in an editor tab (a URL or file, namespace, class name, language, options): the document goes into `OpenAPIs/`, the `<OpenApiReference>` item and NSwag\'s packages into the project; NSwag generates the client when the project builds.' },
    addScaffoldedItem: { title: 'New Scaffolded Item...', description: "Web projects and their folders: Visual Studio's Add > New Scaffolded Item...: MVC and API controllers (empty, with read/write actions, using Entity Framework), Razor views (with MVC), minimal API endpoints, Razor pages (empty, Entity Framework CRUD), Razor components (with Blazor) and Identity, generated by `dotnet aspnet-codegenerator` into the clicked folder. Asks before it installs the tool (for the repository or globally) and before it adds the packages the project needs." },
    updateServiceReference: { title: 'Update Service Reference', description: "Regenerates the service reference from its WSDL, for the project's current target framework." },
    configureServiceReference: { title: 'Configure Service Reference...', description: "Visual Studio's Configure WCF Web Service Reference: changes the address (a URL or a WSDL file), the namespace, the data type options (message contracts, collection and dictionary types, reusing types from all or the selected referenced packages and projects) and the client options (access level of the generated classes, synchronous operations), then generates the client again with `dotnet-svcutil` and keeps the options in `ConnectedService.json`." },
    removeServiceReference: { title: 'Remove Service Reference', description: 'Removes the service reference: deletes its folder after asking; the WCF packages stay.' },
    updateGrpcReference: { title: 'Update gRPC Reference', description: 'Downloads the `.proto` file again from the URL it was added from (`SourceUrl`) and replaces the local file only when it changed.' },
    removeGrpcReference: { title: 'Remove gRPC Reference', description: 'Removes the `<Protobuf>` item from the project file after asking; the `.proto` file and the gRPC packages stay.' },
    updateOpenApiReference: { title: 'Update OpenAPI Reference', description: 'Downloads the OpenAPI document again from the URL it was added from (`SourceUri`), replaces the local file only when it changed and says which operations and schemas changed; Show Changes opens the diff.' },
    configureOpenApiReference: { title: 'Configure OpenAPI Reference...', description: "Visual Studio's Edit of an OpenAPI reference: the namespace, class name, code generation language and NSwag options of the `<OpenApiReference>` item, changed where the project file writes them." },
    viewOpenApiGeneratedCode: { title: 'View Generated Code', description: 'Opens the client NSwag generated at the last build (`obj/<file>Client.cs`, or the `OutputPath` of the item).' },
    removeOpenApiReference: { title: 'Remove OpenAPI Reference', description: "Removes the `<OpenApiReference>` item after asking; a document downloaded from a URL is deleted, and NSwag's packages are removed when no other OpenAPI reference uses them (Newtonsoft.Json stays)." },
    startNewInstance: { title: 'Start New Instance', description: 'Builds the project and starts it in the debugger next to whatever already runs, without making it the startup project.' },
    startWithoutDebugging: { title: 'Start Without Debugging', description: 'Builds the project and runs it without the debugger, without making it the startup project.' },
    startWithHotReload: { title: 'Start with dotnet watch (Hot Reload)', description: 'Runs the project with `dotnet watch` in a terminal named `<project> (watch)`, without the debugger: saved code changes are applied to the running app, changes it cannot apply restart it. Starting it again restarts it; closing the terminal stops it.' },
    runTests: { title: 'Run Tests', description: 'Builds and runs the tests in the solution, project, folder or file; results appear in the Test Explorer.' },
    debugTests: { title: 'Debug Tests', description: 'Like Run Tests, with the debugger attached: breakpoints in tests and tested code are hit.' },
    build: { title: 'Build', description: 'Builds the solution or project as a task (`dotnet build`); errors go to the Error List.' },
    rebuild: { title: 'Rebuild', description: 'Builds everything again, ignoring what is up to date (`dotnet build --no-incremental`).' },
    clean: { title: 'Clean', description: 'Deletes the build output (`dotnet clean`).' },
    addMigration: { title: 'Add Migration...', description: 'Opens the Add Migration form (Visual Studio\'s `Add-Migration`): the name, the output folder and namespace (EF Core) or Re-scaffold and Ignore model changes (EF6), the DbContext project, the startup project and the DbContext, prefilled with the values used last; Run runs `dotnet ef migrations add` (EF Core, needs the `dotnet-ef` tool; the extension offers to install it) or `ef6 migrations add` (EF6) and the form shows the command line first. When it succeeded the new migration opens in the editor, as with Add-Migration in Visual Studio.' },
    enableMigrations: { title: 'Enable Migrations...', description: 'EF6 projects: opens the Enable Migrations form (`Enable-Migrations`): the DbContext, the migrations folder and whether automatic migrations are on; Run builds the project and runs `ef6 migrations enable`, which writes `Migrations/Configuration.cs`.' },
    updateDatabase: { title: 'Update Database...', description: 'Opens the Update Database form (`Update-Database`): the target migration (the last one, an earlier one to go back, or "(initial)" to revert them all; the list shows which are applied) and an optional connection string; Run runs `dotnet ef database update` or `ef6 database update`. Going back asks first: the Down methods of the later migrations run and their data may be lost.' },
    generateScript: { title: 'Generate SQL Script...', description: 'Opens the Generate SQL Script form (`Script-Migration`, EF6: `Update-Database -Script`): From (default "(initial)", the empty database), To (default the last migration), idempotent, and an output file (empty: the script opens in an unsaved SQL editor), for deployments.' },
    listMigrations: { title: 'List Migrations...', description: 'Opens the List Migrations form (`Get-Migration`) with an optional connection string; Run lists the migrations in a task, "(Pending)" after those the database does not have yet (`dotnet ef migrations list`; EF6: `ef6 migrations list`, the applied ones).' },
    bundleMigrations: { title: 'Bundle Migrations...', description: 'EF Core: opens the Bundle Migrations form (`Bundle-Migration`): the runtime (this machine or another), whether the .NET runtime goes in (self-contained) and the output file; Run builds `efbundle` with `dotnet ef migrations bundle`, an executable that updates a database without the SDK or the source.' },
    optimizeDbContext: { title: 'Optimize DbContext...', description: 'EF Core: opens the Optimize DbContext form (`Optimize-DbContext`): the folder of the project (`CompiledModels` to start with) and the namespace (empty: from the folder); Run generates the compiled model with `dotnet ef dbcontext optimize`, for a faster start with large models. Run it again when the model changes.' },
    dropDatabase: { title: 'Drop Database...', description: 'EF Core: opens the Drop Database form (`Drop-Database`); Run asks, naming the database the DbContext uses (the SQLite file, or the database and its server), then deletes it with `dotnet ef database drop`.' },
    checkPendingModelChanges: { title: 'Check Pending Model Changes...', description: 'EF Core 8 or later: opens the Check Pending Model Changes form (DbContext, startup project); Run checks with `dotnet ef migrations has-pending-model-changes` whether the model has changes that no migration has yet, for example before a commit. The task\'s terminal shows the tool\'s answer and a notification says what it found.' },
    dbContextInfo: { title: 'DbContext Info...', description: 'EF Core: opens the DbContext Info form (DbContext, startup project); Run shows the DbContext\'s type, provider, database name, data source and options with `dotnet ef dbcontext info` in a task\'s terminal.' },
    reverseEngineer: { title: 'Reverse Engineer...', description: 'Database-first, as EF Core Power Tools: a wizard for the connection (SQL Server, SQLite, PostgreSQL), the tables, views, stored procedures and functions, and the options (namespace, DbContext name, folders, data annotations, pluralization, nullable reference types, database names, connection string). Generates the DbContext and entity classes with `efcpt` (EF Core Power Tools CLI) and saves the choices in `efpt.config.json`, the file Power Tools for Visual Studio uses.' },
    refreshFromDatabase: { title: 'Refresh from Database', description: "Generates the code again with the choices in the project's `efpt.config.json` (Power Tools' Refresh), for example after the database changed; the connection is the one used last on this machine (asked when there is none)." },
    removeMigration: { title: 'Remove Last Migration...', description: 'EF Core: opens the Remove Migration form (`Remove-Migration`); Run deletes the last migration with `dotnet ef migrations remove`, which fails when it is applied to the database unless Force (revert it first) is on.' },
    pack: { title: 'Pack', description: "Builds the project's NuGet package (`dotnet pack`) in the active configuration, with the package metadata of the project file (`PackageId`, `Version`, `Authors`, ...), and tells where the `.nupkg` went." },
    publish: { title: 'Publish...', description: 'Opens the Publish tab of the project: publish profiles, settings and the Publish button.' },
    configurationManager: { title: 'Configuration Manager...', description: 'Opens the Configuration Manager tab: solution configurations and platforms, and which configuration, platform and Build setting each project uses.' },
    codeCleanup: { title: 'Code Cleanup', description: "Runs Code Cleanup on the solution, project, folder or C# file: formatting, unused usings and the `.editorconfig` code style fixes (`dotnet format`), with progress and Cancel. See the `shinobi.codeCleanup.severity` setting." },
    generateTypeScriptInterface: { title: 'Generate TypeScript Interface', description: "C# files: writes TypeScript interfaces of the file's classes, records, structs and interfaces (and TypeScript enums or string unions of its enums), with every type they use, as System.Text.Json writes them: the project's naming policy (camelCase in ASP.NET Core), `[JsonPropertyName]`, `[JsonIgnore]`, nullable types with `null`, read-only and `init` properties as `readonly`. Asks whether to copy it to the clipboard or open it in a new editor. Needs the C# extension. The editor's context menu has it for the selection or the type at the cursor; see [Generate TypeScript Interface](enhanced-refactorings.md#generate-typescript-interface)." },
    syncNamespaces: { title: 'Sync Namespaces', description: "Changes the namespaces of the C# files of the project or folder to match the project's root namespace and the folders (the language server's \"Change namespace\" action, which also updates references in other files); needs the C# extension. Asks first, with progress and Cancel." },
    removeUnusedReferences: { title: 'Remove Unused References...', description: "Visual Studio's Remove Unused References: the C# language server's compiler says which assemblies the project's code uses, the last restore (`obj/project.assets.json`) which package and project reference brings each; a dialog lists the references of the project file the code does not use, each with Remove or Keep (Keep, with the reason, for analyzers, build-only packages such as test runners and collectors, and references the build needs otherwise), and Apply removes the chosen ones from the project file. Needs the C# extension and a restored project without compile errors." },
    startupProjects: { title: 'Configure Startup Projects...', description: 'Opens the Configure Startup Projects tab: the single startup project, or a profile that starts several projects (with the action, launch profile and order of each) and is shared with Visual Studio through the `.slnLaunch` file.' },
    copy: { title: 'Copy', description: 'Copies the file or folder; Paste puts a copy into another folder.', key: 'ctrl+c', mac: 'cmd+c' },
    cut: { title: 'Cut', description: 'Marks the file or folder to move; Paste moves it and updates the namespaces of moved C# files. On a project or solution folder, Paste on a solution folder or the solution moves it there in the solution, as Visual Studio does.', key: 'ctrl+x', mac: 'cmd+x' },
    paste: { title: 'Paste', description: 'Pastes the copied or cut file or folder into this folder or project; on a solution folder or the solution, moves the cut project or solution folder there.', key: 'ctrl+v', mac: 'cmd+v' },
    rename: { title: 'Rename', description: 'Renames inline in the tree. Renaming a C# file offers to rename the type of the same name; nested files (Designer, code-behind) are renamed with their parent.', key: 'f2' },
    deleteFile: { title: 'Delete', description: 'Moves the file or folder to the trash, after asking. On a linked file this is the real file outside the project: the question says so and offers Remove Link instead.', key: 'delete', mac: 'cmd+backspace' },
    removeFromProject: { title: 'Remove from Project', description: 'Takes the item of a file that is missing on disk out of the project file (Visual Studio shows such an item with a warning).' },
    removeLink: { title: 'Remove Link', description: 'Takes a linked file out of the project: deletes the item that links it (the one with `Link`) from the project file. The file itself stays where it is.' },
    excludeFromProject: { title: 'Exclude From Project', description: 'Takes the file or folder out of the project (a `Remove` item in the project file) and leaves it on disk. It stays visible with Show All Files, greyed out.' },
    includeInProject: { title: 'Include In Project', description: 'Puts a file or folder the project does not contain back into it: deletes the `Remove` item that excluded it, or adds `Include` items. Shown with Show All Files.' },
    deleteProject: { title: 'Delete', description: 'Removes the project from the solution and moves its folder to the trash, after asking; when the folder also holds the solution, another project of the solution or a git repository, only the project file goes to the trash and the question says so.' },
    removeProject: { title: 'Remove from Solution', description: 'Removes the project from the solution; its files stay on disk.' },
    removeSolutionFolder: { title: 'Remove', description: 'Removes the solution folder from the solution, with the projects and folders in it; files on disk stay.', key: 'delete', mac: 'cmd+backspace' },
    removeSolutionItem: { title: 'Remove from Solution', description: 'Removes the file from the solution; it stays on disk.', key: 'delete', mac: 'cmd+backspace' },
    addPackage: { title: 'Add Package...', description: "Adds a NuGet package to the project without opening the NuGet Package Manager: a quick pick searches the configured package sources as you type, then lists the package's versions (the newest stable one first). Installs it as the manager does: `dotnet add package`, or with Central Package Management a `PackageVersion` in `Directory.Packages.props`." },
    updatePackage: { title: 'Update...', description: "Opens the NuGet Package Manager at the package: on Updates with it selected, or on Installed when it has no update (Visual Studio's Update... on a package)." },
    updateToLatestVersion: { title: 'Update to Latest Version', description: "Updates the package to its newest version on the package sources without opening the NuGet Package Manager: the newest stable one, or the newest prerelease when the project uses a prerelease of it, inside a version range the project writes. With Central Package Management it changes the version in `Directory.Packages.props` (asking first when that changes other projects too). An exact version (Block Updates) is left alone." },
    removeDependency: { title: 'Remove', description: 'Removes the package, project or assembly reference from the project file, after asking.', key: 'delete', mac: 'cmd+backspace' },
    revealInExplorer: { title: 'Reveal in Explorer', description: "Shows the file or folder in your operating system's file manager." },
    openInTerminal: { title: 'Open in Terminal', description: 'Opens a terminal in the folder of the solution, project or folder.' },
    copyFullPath: { title: 'Copy Full Path', description: 'Copies the full path of the item to the clipboard.' },
    properties: { title: 'Properties', description: "Opens the project's Properties tab: Application, Build, Package and Debug (launch profiles), like Visual Studio's project pages; values from Directory.Build.props are shown with their file.", key: 'alt+enter' },
    fileProperties: { title: 'Properties', description: "Opens the file's Properties tab, like Visual Studio's Properties window: Build Action, Copy to Output Directory, Custom Tool and Custom Tool Namespace (written into the project file as Visual Studio does), File Name and Full Path. F4 on another file shows that file in the same tab.", key: 'f4' },
} as const satisfies Partial<Record<MenuActionType, MenuCommand>>;

export type MenuCommandAction = keyof typeof menuCommands;

// The Error List's row menu: its rows carry `data-vscode-context` with this section (see ErrorListRowContext in types/errorList.ts)
/** The Error List's view id, its `webviewId` */
export const ERROR_LIST_VIEW_ID = 'shinobi.errorList';
export const ERROR_LIST_COMMAND_PREFIX = 'shinobi.errorList.';
export const ERROR_LIST_ROW_SECTION = 'errorListRow';
/** Key of Error List rows whose code has a help link (Show Error Help) */
export const ERROR_LIST_HAS_HELP = 'errorListHasHelp';

/** A command of the Error List's row menu; `shownKey` is the key the page handles itself, for the reference only (no key binding) */
export interface ErrorListMenuCommand {
    readonly title: string;
    readonly description: string;
    readonly shownKey?: string;
    readonly shownMac?: string;
    /** Context keys of the row that must hold */
    readonly flags?: readonly string[];
}

export const errorListMenuCommands = {
    copy: { title: 'Copy', description: "Copies the selected text when text is selected; otherwise the row, as Visual Studio copies it: a line with the column names (Severity, Code, Description, Project, File, Line), then the row, separated by tabs, with the file's full path.", shownKey: 'ctrl+c', shownMac: 'cmd+c' },
    showErrorHelp: { title: 'Show Error Help', description: "Opens the help page of the code in the browser (Microsoft Learn for CS, IDE, CA and NETSDK codes, or the analyzer's own link). Only on rows whose code has one.", flags: [ERROR_LIST_HAS_HELP] },
    goToLocation: { title: 'Go To Location', description: 'Opens the file at the line and column, as a double-click or Enter does.' },
} satisfies Record<string, ErrorListMenuCommand>;

export type ErrorListMenuAction = keyof typeof errorListMenuCommands;

/** The Error List's row menu, in groups */
export const errorListMenu: readonly (readonly ErrorListMenuAction[])[] = [['copy', 'showErrorHelp'], ['goToLocation']];

const errorListCommandIds = () => (Object.keys(errorListMenuCommands) as ErrorListMenuAction[]).map(action => ERROR_LIST_COMMAND_PREFIX + action);

/**
 * An entry of a submenu: a command, or a command shown only while all `flags` of the row's `data-vscode-context` hold, or under
 * another `title` (then it is an alias command `<submenu>.<action>`, for a command whose own title is used at the top level of other menus)
 */
export type SubmenuItem = MenuCommandAction | { readonly action: MenuCommandAction; readonly flags?: readonly string[]; readonly title?: string };

/** The Add submenu's Service Reference...: the command keeps "Add Service Reference..." on Dependencies and Connected Services */
const serviceReferenceInAddMenu = { action: 'addServiceReference', title: 'Service Reference...' } as const;
const scaffoldedItemInWebProjects = { action: 'addScaffoldedItem', flags: [IN_WEB_PROJECT] } as const;

/** Submenus of the context menus, e.g. Visual Studio's "Debug >" on projects; groups are rendered with separators between them */
export const submenus = {
    // Visual Studio's Add submenu: one per node type, as their entries differ
    addToSolution: { label: 'Add', description: "Visual Studio's Add submenu of the solution and solution folders.", groups: [['addNewProject', 'addExistingProject'], ['addNewItem', 'addSolutionItem'], ['addSolutionFolder']] },
    addToProject: {
        label: 'Add', description: "Visual Studio's Add submenu of projects.", groups: [
            ['addNewItem', 'addExistingItem', 'addExistingItemAsLink', scaffoldedItemInWebProjects, 'addFolder', 'addFile'],
            [serviceReferenceInAddMenu],
            [{ action: 'addAspireOrchestratorSupport', flags: [ASPIRE_ORCHESTRATION_CANDIDATE] }],
        ],
    },
    addToMsbuildProject: { label: 'Add', description: 'The Add submenu of MSBuild projects that are not .NET projects: files and folders.', groups: [['addExistingItem', 'addFolder', 'addFile']] },
    addToFolder: { label: 'Add', description: "Visual Studio's Add submenu of folders.", groups: [['addNewItem', 'addExistingItem', 'addExistingItemAsLink', scaffoldedItemInWebProjects, 'addFolder', 'addFile']] },
    debug: { label: 'Debug', description: "Visual Studio's Debug submenu of projects that can be started.", groups: [['startNewInstance', 'startWithoutDebugging', 'startWithHotReload']] },
    entityFramework: {
        label: 'Entity Framework', description: 'Reverse Engineer (database-first) on C# projects with EF Core Power Tools; migrations on projects that reference Entity Framework Core (`dotnet ef`) or Entity Framework 6 (`ef6`), each command in a form; the compiled model, Bundle Migrations, Drop Database, Check Pending Model Changes and DbContext Info with EF Core.', groups: [
            [{ action: 'reverseEngineer', flags: [CAN_REVERSE_ENGINEER] }, { action: 'refreshFromDatabase', flags: [CAN_REVERSE_ENGINEER, HAS_EFPT_CONFIG] }],
            [
                ...(['addMigration', 'listMigrations', 'updateDatabase', 'generateScript'] as const).map(action => ({ action, flags: [MIGRATIONS_PROJECT] })),
                { action: 'enableMigrations', flags: [ENTITY_FRAMEWORK_6_PROJECT] },
                ...(['bundleMigrations', 'removeMigration', 'checkPendingModelChanges'] as const).map(action => ({ action, flags: [ENTITY_FRAMEWORK_PROJECT] })),
            ],
            (['dbContextInfo', 'optimizeDbContext', 'dropDatabase'] as const).map(action => ({ action, flags: [ENTITY_FRAMEWORK_PROJECT] })),
        ],
    },
    addAbove: { label: 'Add Above', description: "F# projects: Visual Studio's Add Above, new or existing files right above the clicked file in the compile order.", groups: [['addNewItemAbove', 'addExistingItemAbove']] },
    addBelow: { label: 'Add Below', description: "F# projects: Visual Studio's Add Below, new or existing files right below the clicked file in the compile order.", groups: [['addNewItemBelow', 'addExistingItemBelow']] },
} as const satisfies Record<string, { readonly label: string; readonly description: string; readonly groups: readonly (readonly SubmenuItem[])[] }>;

export type SubmenuId = keyof typeof submenus;

type SubmenuEntry = { action: MenuCommandAction; group: number; command: string; title: string; flags: readonly string[] };

/** The entries of a submenu in order, with their group (0-based), the command they run (without the prefix) and their title */
export function submenuEntries(id: SubmenuId): SubmenuEntry[] {
    return (submenus[id].groups as readonly (readonly SubmenuItem[])[]).flatMap((group, groupIndex) => group.map((item): SubmenuEntry => {
        const { action, flags = [], title } = typeof item === 'string' ? { action: item } : item;
        return { action, group: groupIndex, command: title ? `${id}.${action}` : action, title: title ?? menuCommands[action].title, flags };
    }));
}

/** Alias commands of submenu entries shown under another title than their command's (`<submenu>.<action>`), with the action they run */
export function submenuAliasCommands(): SubmenuEntry[] {
    return (Object.keys(submenus) as SubmenuId[]).flatMap(id => submenuEntries(id).filter(entry => entry.command !== entry.action));
}

/** Groups of actions and submenus, rendered with separators between them */
export type Menu = readonly (readonly (MenuCommandAction | SubmenuId)[])[];

const isSubmenu = (item: MenuCommandAction | SubmenuId): item is SubmenuId => item in submenus;

/** The actions of a menu, the entries of its submenus included */
const menuActions = (menu: Menu): MenuCommandAction[] => menu.flat().flatMap(item => isSubmenu(item) ? submenuEntries(item).map(entry => entry.action) : [item]);

/**
 * Menu per node type. A `<nodeType>.<contextValue>` key adds items for nodes of that type whose
 * `contextValue` matches (e.g. the dependency categories), on top of the plain node type menu.
 */
export const contextMenus: Readonly<Record<NodeType, Menu>> & Readonly<Partial<Record<`${NodeType}.${string}`, Menu>>> = {
    solution: [
        ['addToSolution'],
        ['manageNuGetPackagesForSolution', 'manageDotnetTools', 'convertToCentralPackageManagement', 'moveSharedPackages'],
        ['build', 'rebuild', 'clean', 'restoreNugets', 'configurationManager', 'startupProjects'],
        [], // showUnloadedProjects or hideUnloadedProjects, saveAsSolutionFilter around unloaded projects and solution filters
        ['codeCleanup'],
        ['runTests', 'debugTests'],
        ['paste', 'rename'],
        ['copyFullPath', 'revealInExplorer', 'openInTerminal'],
    ],
    // A temporary solution: Save Solution As..., a group of its own after the solution menu's eight
    [`solution.${UNSAVED_SOLUTION}`]: [
        [], [], [], [], [], [], [], [],
        ['saveSolutionAs'],
    ],
    // Solution folders are virtual (only in the solution file), so nothing on disk to reveal
    solutionFolder: [
        ['addToSolution'],
        ['cut', 'paste'],
        ['removeSolutionFolder', 'rename'],
    ],
    project: [
        ['editProjectFile', 'unloadProject'],
        ['addToProject'],
        ['cut', 'paste'],
        [], // setStartupProject or chooseLaunchProfile, openLaunchSettings and the Debug submenu, see below
        ['manageNuGetPackages', 'manageUserSecrets', 'removeUnusedReferences'],
        [], // entityFramework in projects that reference Entity Framework Core or can be reverse engineered
        ['rename', 'removeProject', 'deleteProject'],
        ['build', 'rebuild', 'clean', 'publish'],
        [], // pack in libraries
        [], // runTests, debugTests in test projects
        ['codeCleanup', 'syncNamespaces'],
        ['copyFullPath', 'revealInExplorer', 'openInTerminal'],
        ['properties'], // last, as in Visual Studio
    ],
    // Launch settings and Debug only on projects that can be started; libraries and test projects can't be.
    // Set as Startup Project on every project but the startup project, as in Visual Studio (F5 refuses a library, #135).
    // The empty groups keep the items in their slot in the project menu.
    [`project.${EXECUTABLE_PROJECT}`]: [
        [], [], [],
        ['setStartupProject', 'openLaunchSettings', 'debug'],
    ],
    [`project.${STARTUP_PROJECT}`]: [
        [], [], [],
        ['openLaunchSettings', 'debug'],
    ],
    [`project.${STARTUP_PROJECT_WITH_PROFILES}`]: [
        [], [], [],
        ['chooseLaunchProfile', 'openLaunchSettings', 'debug'],
    ],
    // Libraries can be packed; the empty groups keep the item in its slot in the project menu
    [`project.${LIBRARY_PROJECT}`]: [
        [], [], [],
        ['setStartupProject'],
        [], [], [], [],
        ['pack'],
    ],
    [`project.${STARTUP_LIBRARY}`]: [
        [], [], [], [], [], [], [], [],
        ['pack'],
    ],
    // A test project: it can be the startup project (F5 says what Visual Studio says for a library)
    [`project.${NOT_STARTABLE_PROJECT}`]: [
        [], [], [],
        ['setStartupProject'],
    ],
    // Only what works without loading the project
    [`project.${UNLOADED_PROJECT}`]: [
        ['reloadProject', 'editProjectFile'],
        ['removeProject', 'deleteProject'],
        ['copyFullPath', 'revealInExplorer', 'openInTerminal'],
    ],
    // An MSBuild project that is not a .NET project (.sqlproj, .esproj, .shproj, .dcproj...): its files and Build, nothing per type
    [`project.${MSBUILD_PROJECT}`]: [
        ['editProjectFile', 'unloadProject'],
        ['addToMsbuildProject'],
        ['cut', 'paste'],
        ['rename', 'removeProject', 'deleteProject'],
        ['build', 'rebuild', 'clean'],
        ['copyFullPath', 'revealInExplorer', 'openInTerminal'],
    ],
    // The file is missing: only what works without it, as in Visual Studio
    [`project.${UNAVAILABLE_PROJECT}`]: [
        ['removeProject'],
        ['copyFullPath'],
    ],
    'folder.connectedServices': [
        ['addServiceReference'],
    ],
    'folder.serviceReference': [
        ['updateServiceReference', 'configureServiceReference', 'removeServiceReference'],
    ],
    // Connected Services of a project with gRPC or OpenAPI references and no such folder on disk
    connectedServices: [
        ['addServiceReference'],
    ],
    grpcReference: [
        ['openFile'],
        [], // updateGrpcReference on references added from a URL
        ['removeGrpcReference'],
    ],
    [`grpcReference.${URL_REFERENCE}`]: [
        [], ['updateGrpcReference'],
    ],
    openApiReference: [
        ['openFile'],
        [], // updateOpenApiReference on references added from a URL
        ['configureOpenApiReference', 'viewOpenApiGeneratedCode'],
        ['removeOpenApiReference'],
    ],
    [`openApiReference.${URL_REFERENCE}`]: [
        [], ['updateOpenApiReference'],
    ],
    // In the empty slot of the file and folder menus: own group above Rename and Delete, as in Visual Studio
    [`file.${INCLUDED_ITEM}`]: [[], [], [], ['excludeFromProject']],
    [`folder.${INCLUDED_ITEM}`]: [[], [], [], ['excludeFromProject']],
    [`file.${EXCLUDED_ITEM}`]: [[], [], [], ['includeInProject']],
    [`folder.${EXCLUDED_ITEM}`]: [[], [], [], ['includeInProject']],
    [`file.${LINKED_ITEM}`]: [[], [], [], ['removeLink']],
    // The file is gone: only what works without it (instead of the file menu)
    [`file.${MISSING_ITEM}`]: [
        ['removeFromProject'],
        ['copyFullPath'],
    ],
    folder: [
        ['addToFolder'],
        [], // moveUp, moveDown in F# projects
        ['copy', 'cut', 'paste'],
        [], // excludeFromProject or includeInProject (SDK-style projects)
        ['rename', 'deleteFile'],
        [], // runTests, debugTests in test projects
        ['codeCleanup', 'syncNamespaces'],
        ['copyFullPath', 'revealInExplorer', 'openInTerminal'],
    ],
    // The menu can't tell C# files from others: Code Cleanup says so for the others
    file: [
        ['openFile'],
        [], // addAbove, addBelow, moveUp, moveDown in F# projects
        ['copy', 'cut', 'paste'],
        [], // excludeFromProject or includeInProject (SDK-style projects), removeLink on linked files
        ['rename', 'deleteFile'],
        [], // runTests, debugTests in test projects
        ['codeCleanup'],
        ['copyFullPath', 'revealInExplorer'],
        ['fileProperties'], // last, as in Visual Studio
    ],
    dependencies: [
        ['manageNuGetPackages', 'removeUnusedReferences'],
        ['addProjectReference', 'addAssemblyReference', 'addServiceReference'],
        ['restoreDependencies'],
    ],
    dependency: [
        ['removeDependency'],
    ],
    'dependency.package': [
        ['updatePackage', 'updateToLatestVersion'],
    ],
    dependencyCategory: [],
    'dependencyCategory.packages': [
        ['manageNuGetPackages', 'addPackage'],
        ['restoreDependencies'],
    ],
    'dependencyCategory.projects': [
        ['addProjectReference'],
    ],
    'dependencyCategory.assemblies': [
        ['addAssemblyReference'],
    ],
    solutionItem: [
        ['openFile'],
        ['rename', 'removeSolutionItem'],
        ['copyFullPath', 'revealInExplorer'],
    ],
    analyzer: [],
    // Packages a package depends on can't be removed, only the package that brings them in
    transitivePackage: [],
    transitiveProject: [],
    // A shared framework: implicit ones come from the SDK, explicit ones are written in the project file
    frameworkReference: [],
    sourceGenerator: [],
    // Opens read-only: the next build overwrites it
    generatedFile: [
        ['openFile'],
        ['copyFullPath'],
    ],
    temporary: [],
};

/** Items added to the menus of rows in test projects (the project, its folders and files), in the empty slots above */
export const testProjectMenus: Readonly<Partial<Record<NodeType, Menu>>> = {
    project: [[], [], [], [], [], [], [], [], [], ['runTests', 'debugTests']],
    folder: [[], [], [], [], [], ['runTests', 'debugTests']],
    file: [[], [], [], [], [], ['runTests', 'debugTests']],
};

/** Items added to the menus of projects that reference Entity Framework Core or can be reverse engineered (C#) */
export const entityFrameworkMenus: Readonly<Partial<Record<NodeType, Menu>>> = {
    project: [[], [], [], [], [], ['entityFramework']],
};

/**
 * Items added to menus by flags in a row's `data-vscode-context`: all `flags` must hold (`!flag`: must not).
 * The items come after those of the same group in the node type menu, and after `after` items other flag menus put there. On projects, only loaded ones.
 */
export type FlagMenu = {
    readonly flags: readonly string[];
    readonly name: string;
    readonly menus: Readonly<Partial<Record<NodeType, Menu>>>;
    readonly after?: Readonly<Partial<Record<NodeType, number>>>;
};

export const flagMenus: readonly FlagMenu[] = [
    {
        flags: [HAS_UNLOADED_PROJECTS, `!${SHOWS_UNLOADED}`, `!${SHOWS_ALL_FILES}`],
        name: 'On the solution, while it has unloaded projects that are hidden',
        menus: { solution: [[], [], [], ['showUnloadedProjects', 'saveAsSolutionFilter']] },
    },
    {
        flags: [HAS_UNLOADED_PROJECTS, SHOWS_UNLOADED, `!${SHOWS_ALL_FILES}`],
        name: 'On the solution, while it shows its unloaded projects',
        menus: { solution: [[], [], [], ['hideUnloadedProjects', 'saveAsSolutionFilter']] },
    },
    {
        flags: [HAS_UNLOADED_PROJECTS, SHOWS_ALL_FILES],
        name: 'On the solution, while it has unloaded projects and Show All Files shows them anyway',
        menus: { solution: [[], [], [], ['saveAsSolutionFilter']] },
    },
    {
        flags: [FILTER_OPEN, `!${HAS_UNLOADED_PROJECTS}`],
        name: 'On the solution, while a solution filter with all its projects loaded is open',
        menus: { solution: [[], [], [], ['saveAsSolutionFilter']] },
    },
    {
        flags: [HAS_UNLOADED_DEPENDENCIES],
        name: 'On loaded projects that reference unloaded projects',
        menus: { project: [['loadDirectDependencies', 'loadEntireDependencyTree']] },
    },
    {
        flags: [CSHARP_FILE],
        name: 'On C# files',
        menus: { file: [[], [], [], [], [], [], ['generateTypeScriptInterface']] },
    },
    {
        flags: [IN_COMPILE_ORDER],
        name: 'On compiled files of F# projects (the order of the project file is the compile order)',
        menus: { file: [[], ['addAbove', 'addBelow']] },
    },
    {
        flags: [CAN_MOVE_UP],
        name: 'On files and folders of F# projects that can move up in the compile order (not the first of their folder)',
        menus: { file: [[], ['moveUp']], folder: [[], ['moveUp']] },
        // after Add Above and Add Below
        after: { file: 2 },
    },
    {
        flags: [CAN_MOVE_DOWN],
        name: 'On files and folders of F# projects that can move down in the compile order (not the last of their folder)',
        menus: { file: [[], ['moveDown']], folder: [[], ['moveDown']] },
        // after Add Above, Add Below and Move Up
        after: { file: 3, folder: 1 },
    },
];

/** Names of the node types in the menu reference, in the order of the tree; `temporary` nodes have no menu */
const nodeTypeNames: Readonly<Partial<Record<NodeType, string>>> = {
    solution: 'Solution',
    solutionFolder: 'Solution folder',
    solutionItem: 'Solution item',
    project: 'Project',
    folder: 'Folder',
    file: 'File',
    connectedServices: 'Connected Services (of a project with gRPC or OpenAPI references and no such folder on disk)',
    grpcReference: 'gRPC reference (in Connected Services)',
    openApiReference: 'OpenAPI reference (in Connected Services)',
    dependencies: 'Dependencies',
    dependencyCategory: 'Analyzers, Frameworks, Packages, Projects, Assemblies (under Dependencies)',
    dependency: 'Package, project or assembly reference',
    transitivePackage: 'Package a package depends on',
    transitiveProject: 'Project a referenced project references (under Dependencies > Projects)',
    frameworkReference: 'Shared framework (under Dependencies > Frameworks)',
    analyzer: 'Analyzer',
    sourceGenerator: 'Source generator',
    generatedFile: 'Generated file',
};

/** When the extra items of a `<nodeType>.<contextValue>` menu (and of test project menus) show, for the menu reference */
const conditionNames: Readonly<Record<string, string>> = {
    [`solution.${UNSAVED_SOLUTION}`]: 'On a temporary solution (a folder or project opened without a solution, not saved yet)',
    [`project.${EXECUTABLE_PROJECT}`]: 'On projects that can be started',
    [`project.${LIBRARY_PROJECT}`]: 'On class libraries',
    [`project.${STARTUP_LIBRARY}`]: 'On a class library that is the startup project',
    [`project.${NOT_STARTABLE_PROJECT}`]: 'On test projects (neither an application nor a library)',
    [`project.${UNLOADED_PROJECT}`]: 'On an unloaded project (instead of the menu above)',
    [`project.${UNAVAILABLE_PROJECT}`]: 'On an unavailable project: its file is missing (instead of the menu above)',
    [`project.${MSBUILD_PROJECT}`]: 'On an MSBuild project that is not a C#, Visual Basic or F# project (`.sqlproj`, `.esproj`, `.shproj`, `.dcproj`, `.vcxproj`...), instead of the menu above',
    [`project.${STARTUP_PROJECT}`]: 'On the startup project',
    [`project.${STARTUP_PROJECT_WITH_PROFILES}`]: 'On the startup project, when it has several launch profiles',
    [`file.${INCLUDED_ITEM}`]: 'On files the project contains (SDK-style projects)',
    [`folder.${INCLUDED_ITEM}`]: 'On folders the project contains (SDK-style projects)',
    [`file.${EXCLUDED_ITEM}`]: 'On files the project does not contain (Show All Files)',
    [`folder.${EXCLUDED_ITEM}`]: 'On folders the project does not contain (Show All Files)',
    [`file.${LINKED_ITEM}`]: 'On linked files (they live outside the project folder)',
    [`file.${MISSING_ITEM}`]: 'On a file the project lists that is missing on disk (instead of the file menu)',
    'folder.connectedServices': 'On the Connected Services folder',
    'folder.serviceReference': 'On a service reference (a folder in Connected Services)',
    [`grpcReference.${URL_REFERENCE}`]: 'On a gRPC reference added from a URL',
    [`openApiReference.${URL_REFERENCE}`]: 'On an OpenAPI reference added from a URL',
    'dependencyCategory.packages': 'On Packages',
    'dependency.package': 'On a package reference',
    'dependencyCategory.projects': 'On Projects',
    'dependencyCategory.assemblies': 'On Assemblies',
    test: 'In test projects',
    entityFramework: 'On projects that reference Entity Framework Core or Entity Framework 6, and on C# projects (Reverse Engineer)',
};

const keyName = (key: string) => key.split('+').map(part =>
    ({ ctrl: 'Ctrl', cmd: 'Cmd', shift: 'Shift', alt: 'Alt', delete: 'Delete', backspace: 'Backspace', enter: 'Enter', up: 'Up', down: 'Down' } as Record<string, string>)[part]
    ?? part.toUpperCase()).join('+');

/** docs/context-menus.md: every Solution Explorer context menu, written by `npm run generate:menus` */
export function buildMenuReference(): string {
    const rows = (menu: Menu): [string, MenuCommand][] => menu.flat().flatMap((item): [string, MenuCommand][] => isSubmenu(item)
        ? submenuEntries(item).map((entry): [string, MenuCommand] => [`${submenus[item].label} > ${entry.title}`, menuCommands[entry.action]])
        : [[menuCommands[item].title, menuCommands[item]]]);
    const table = (menu: Menu) => [
        '| Command | Key | What it does |',
        '|---|---|---|',
        ...rows(menu).map(([title, command]) => {
            const key = command.key ? keyName(command.key) + (command.mac && command.mac !== command.key ? ` (macOS: ${keyName(command.mac)})` : '') : '';
            return `| ${title} | ${key} | ${command.description} |`;
        }),
    ].join('\n');

    const sections = (Object.keys(nodeTypeNames) as NodeType[]).map(nodeType => {
        const variants = Object.entries(contextMenus)
            .filter(([key]) => key.startsWith(`${nodeType}.`))
            .map(([key, menu]) => [key, menu as Menu] as const);
        const testMenu = testProjectMenus[nodeType];
        const efMenu = entityFrameworkMenus[nodeType];
        const named = [...variants, ...(testMenu ? [['test', testMenu] as const] : []), ...(efMenu ? [['entityFramework', efMenu] as const] : [])]
            .map(([key, menu]) => {
                if (!conditionNames[key]) {
                    throw new Error(`No name for the menu condition ${key}`);
                }
                return [conditionNames[key], menu] as const;
            });
        const flagged = flagMenus.flatMap(({ name, menus }) => menus[nodeType] ? [[name, menus[nodeType]] as const] : []);
        const extra = [...named, ...flagged]
            .filter(([, menu]) => menu.flat().length > 0)
            .map(([name, menu]) => `**${name}**\n\n${table(menu)}`);
        const base = contextMenus[nodeType];
        const parts = [
            base.flat().length > 0 ? table(base) : extra.length > 0 ? '' : 'No context menu.',
            ...extra,
        ].filter(Boolean);
        return `## ${nodeTypeNames[nodeType]}\n\n${parts.join('\n\n')}\n`;
    });

    const errorList = [
        '| Command | Key | What it does |',
        '|---|---|---|',
        ...errorListMenu.flat().map(action => {
            const command: ErrorListMenuCommand = errorListMenuCommands[action];
            const key = command.shownKey ? keyName(command.shownKey) + (command.shownMac ? ` (macOS: ${keyName(command.shownMac)})` : '') : '';
            return `| ${command.title} | ${key} | ${command.description} |`;
        }),
    ].join('\n');

    return [
        '<!-- Generated from src/core/contextMenus.ts by `npm run generate:menus`; edit the descriptions there. -->',
        '# Context Menus',
        '',
        'What each right-click menu of the Solution Explorer offers, by node, and the menu of the [Error List](error-list.md)\'s rows. Keys work while the node has focus in the tree. With several nodes selected, Delete, Remove, Copy, Cut, Build, Rebuild and Clean act on all of them.',
        '',
        ...sections,
        '## Error List',
        '',
        'On a row of the Error List. VS Code\'s own Cut, Copy and Paste are not in it.',
        '',
        errorList,
        '',
    ].join('\n');
}

type WebviewContextEntry = { command?: string; submenu?: string; when: string; group: string };

/** Merges the entries of one submenu on one node type into a single entry with a context value regex */
function mergeSubmenuEntries(entries: WebviewContextEntry[]): WebviewContextEntry[] {
    const merged: WebviewContextEntry[] = [];
    const bySubmenu = new Map<string, { entry: WebviewContextEntry; base: string; values: string[] }>();
    for (const entry of entries) {
        const match = entry.submenu ? /^(.*) && contextValue == '([^']+)'$/.exec(entry.when) : null;
        if (!match) {
            merged.push(entry);
            continue;
        }
        const [, base, value] = match;
        const key = `${entry.submenu}|${base}`;
        const existing = bySubmenu.get(key);
        if (existing) {
            existing.values.push(value);
            existing.entry.when = `${base} && contextValue =~ /^(${existing.values.join('|')})$/`;
        } else {
            const first = { ...entry };
            bySubmenu.set(key, { entry: first, base, values: [value] });
            merged.push(first);
        }
    }
    // A submenu on several node types (the solution's Add submenu, also on solution folders): one entry, its conditions joined with ||
    const byId = new Map<string, WebviewContextEntry>();
    return merged.filter(entry => {
        const first = entry.submenu ? byId.get(entry.submenu) : undefined;
        if (!entry.submenu || !first) {
            if (entry.submenu) {
                byId.set(entry.submenu, entry);
            }
            return true;
        }
        if (first.group !== entry.group) {
            throw new Error(`The submenu ${entry.submenu} needs the same place (${first.group}) in every menu it is in, not ${entry.group}`);
        }
        first.when = `${first.when} || ${entry.when}`;
        return false;
    });
}

/**
 * Whether an MSBuild project that is not a .NET project offers the command. Key bindings know only the node type, so Alt+Enter (Properties) or
 * Ctrl+Shift+A (Add New Item) on such a project must be turned away where they arrive.
 */
export function msbuildProjectOffers(action: string): boolean {
    return (menuActions(contextMenus[`project.${MSBUILD_PROJECT}`] ?? []) as string[]).includes(action);
}

/** The node types whose menus (including the conditional ones) offer the command */
export function nodeTypesWithAction(action: MenuCommandAction): NodeType[] {
    return [...new Set(menuEntries()
        .filter(({ menu }) => menuActions(menu).includes(action))
        .map(({ nodeType }) => nodeType))];
}

const LOADED_PROJECT = ` && contextValue != '${UNLOADED_PROJECT}' && contextValue != '${UNAVAILABLE_PROJECT}'`;

/**
 * All menus with the node type and the condition they apply to (context value or flags such as being in a test project);
 * `afterBase`: the items are numbered after those of the same group in the node type menu
 */
function menuEntries(): { nodeType: NodeType; condition: string; menu: Menu; afterBase?: boolean; after?: number }[] {
    return [
        ...Object.entries(contextMenus).map(([key, menu]) => {
            const [nodeType, contextValue] = key.split('.') as [NodeType, string | undefined];
            // The plain project menu is replaced by the unloaded project one, and by the MSBuild project one on projects that are not .NET
            const condition = contextValue ? ` && contextValue == '${contextValue}'`
                : nodeType === 'project' ? ` && contextValue != '${MSBUILD_PROJECT}'${LOADED_PROJECT}`
                    : nodeType === 'file' ? ` && contextValue != '${MISSING_ITEM}'` : '';
            return { nodeType, condition, menu: menu as Menu };
        }),
        ...Object.entries(testProjectMenus).map(([nodeType, menu]) =>
            ({ nodeType: nodeType as NodeType, condition: ` && ${IN_TEST_PROJECT}`, menu: menu as Menu })),
        ...Object.entries(entityFrameworkMenus).map(([nodeType, menu]) =>
            ({ nodeType: nodeType as NodeType, condition: ` && ${ENTITY_FRAMEWORK_MENU}${LOADED_PROJECT}`, menu: menu as Menu })),
        ...flagMenus.flatMap(({ flags, menus, after }) => Object.entries(menus).map(([nodeType, menu]) => ({
            nodeType: nodeType as NodeType,
            condition: flags.map(flag => ` && ${flag}`).join('') + (nodeType === 'project' ? LOADED_PROJECT : ''),
            menu: menu as Menu,
            afterBase: true,
            after: after?.[nodeType as NodeType],
        }))),
    ];
}

/** Builds the package.json `contributes` entries for the context menus */
export function buildMenuContributions() {
    const webviewWhen = 'webviewId =~ /^shinobi-solution-webview/ && webviewSection == \'node\'';
    const actions = Object.keys(menuCommands) as MenuCommandAction[];
    const nodeTypesWith = nodeTypesWithAction;
    const submenuId = (id: SubmenuId) => COMMAND_PREFIX + id;

    const commands = [...actions, ...submenuAliasCommands().map(alias => alias.command)].map(command => ({
        command: COMMAND_PREFIX + command,
        title: `%${commandTitleNlsKey(command)}%`,
        category: '.NET',
    }));

    // Group names sort as text: two digits keep group 10 after group 9 (the project menu has more than nine)
    const webviewContext = menuEntries().flatMap(({ nodeType, condition, menu, afterBase, after }) =>
        menu.flatMap((group, groupIndex) => {
            const first = (afterBase ? contextMenus[nodeType][groupIndex]?.length ?? 0 : 0) + (after ?? 0) + 1;
            return group.map((item, index): { command?: string; submenu?: string; when: string; group: string } => ({
                ...(isSubmenu(item) ? { submenu: submenuId(item) } : { command: COMMAND_PREFIX + item }),
                when: `${webviewWhen} && nodeType == '${nodeType}'${condition}`,
                group: `${String(groupIndex + 1).padStart(2, '0')}_group@${first + index}`,
            }));
        })
    );

    // VS Code drops a submenu contributed to the same menu twice: one entry per node type and submenu,
    // shown for all the context values it appears under
    const webviewContextEntries = mergeSubmenuEntries(webviewContext);

    const submenuIds = Object.keys(submenus) as SubmenuId[];
    const generatedSubmenus = submenuIds.map(id => ({ id: submenuId(id), label: `%${submenuLabelNlsKey(id)}%` }));
    const submenuItems = Object.fromEntries(submenuIds.map(id => [
        submenuId(id),
        submenuEntries(id).map((entry, index): { command: string; when?: string; group: string } => ({
            command: COMMAND_PREFIX + entry.command,
            ...(entry.flags.length > 0 ? { when: entry.flags.join(' && ') } : {}),
            group: `${String(entry.group + 1).padStart(2, '0')}_group@${index + 1}`,
        })),
    ]));

    const errorListWhen = `webviewId == '${ERROR_LIST_VIEW_ID}' && webviewSection == '${ERROR_LIST_ROW_SECTION}'`;
    const errorListCommands = errorListCommandIds().map(command => ({ command, title: `%${titleNlsKeyOf(command)}%`, category: '.NET' }));
    const errorListContext = errorListMenu.flatMap((group, groupIndex) => group.map((action, index) => {
        const { flags = [] } = errorListMenuCommands[action] as ErrorListMenuCommand;
        return {
            command: ERROR_LIST_COMMAND_PREFIX + action,
            when: errorListWhen + flags.map(flag => ` && ${flag}`).join(''),
            group: `${String(groupIndex + 1).padStart(2, '0')}_group@${index + 1}`,
        };
    }));
    commands.push(...errorListCommands);

    const commandPalette = commands.map(({ command }) => ({ command, when: 'false' }));

    const keybindings = actions.flatMap(action => {
        const { key, mac } = menuCommands[action] as MenuCommand;
        if (!key) {
            return [];
        }
        return [{
            command: COMMAND_PREFIX + action,
            key,
            ...(mac ? { mac } : {}),
            when: `${FOCUSED_NODE_TYPE_CONTEXT} =~ /^(${nodeTypesWith(action).join('|')})$/`,
        }];
    });

    return { commands, webviewContext: [...webviewContextEntries, ...errorListContext] as WebviewContextEntry[], submenus: generatedSubmenus, submenuItems, commandPalette, keybindings };
}

/** English strings of the generated command titles and submenu labels, for package.nls.json */
export function buildMenuNls(): Record<string, string> {
    const entries: Record<string, string> = {};
    for (const action of Object.keys(menuCommands) as MenuCommandAction[]) {
        entries[commandTitleNlsKey(action)] = menuCommands[action].title;
    }
    for (const id of Object.keys(submenus) as SubmenuId[]) {
        entries[submenuLabelNlsKey(id)] = submenus[id].label;
    }
    for (const alias of submenuAliasCommands()) {
        entries[commandTitleNlsKey(alias.command)] = alias.title;
    }
    for (const action of Object.keys(errorListMenuCommands) as ErrorListMenuAction[]) {
        entries[titleNlsKeyOf(ERROR_LIST_COMMAND_PREFIX + action)] = errorListMenuCommands[action].title;
    }
    return entries;
}

/** Returns a copy of package.json with the context menu contributions replaced by freshly generated ones */
export function applyMenuContributions<T extends { contributes: any }>(pkg: T): T {
    const generated = buildMenuContributions();
    const errorListIds = new Set(errorListCommandIds());
    const isGeneratedId = (id: string) => id.startsWith(COMMAND_PREFIX) || errorListIds.has(id);
    const isGenerated = (entry: { command: string }) => isGeneratedId(entry.command);
    const contributes = pkg.contributes;
    const otherMenus = Object.fromEntries(Object.entries(contributes.menus ?? {}).filter(([id]) => !id.startsWith(COMMAND_PREFIX)));

    return {
        ...pkg,
        contributes: {
            ...contributes,
            commands: [...(contributes.commands ?? []).filter((c: any) => !isGenerated(c)), ...generated.commands],
            submenus: [...(contributes.submenus ?? []).filter((s: any) => !s.id.startsWith(COMMAND_PREFIX)), ...generated.submenus],
            menus: {
                ...otherMenus,
                ...generated.submenuItems,
                commandPalette: [...(contributes.menus?.commandPalette ?? []).filter((c: any) => !isGenerated(c)), ...generated.commandPalette],
                // Entries for other webviews (the NuGet manager's package rows) are written in package.json by hand and kept
                'webview/context': [...generated.webviewContext,
                    ...(contributes.menus?.['webview/context'] ?? []).filter((entry: any) => !isGeneratedId(entry.command ?? entry.submenu ?? ''))],
            },
            keybindings: [...(contributes.keybindings ?? []).filter((c: any) => !isGenerated(c)), ...generated.keybindings],
        },
    };
}
