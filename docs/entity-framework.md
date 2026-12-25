# Entity Framework

C# projects have an **Entity Framework** submenu in their context menu. Which commands it has depends on the project:

- **Every C# project:** **Reverse Engineer...** (database-first, see [below](#reverse-engineer-database-first)).
- **A project with an `efpt.config.json`:** also **Refresh from Database**.
- **Projects that use Entity Framework Core or Entity Framework 6:** also the migration commands. EF Core is any `Microsoft.EntityFrameworkCore*` package, also through a `Directory.Build.props`; EF6 is the `EntityFramework` package, see [Entity Framework 6](#entity-framework-6). Entity Framework that comes in through another NuGet package counts too, see [Which projects get the Entity Framework menu](#which-projects-get-the-entity-framework-menu).

Visual Studio's route is the Package Manager Console (`Add-Migration`, `Get-Migration`, `Update-Database`, `Script-Migration`, `Bundle-Migration`, `Remove-Migration`, `Optimize-DbContext`, `Drop-Database`, and EF6's `Enable-Migrations`); here every command opens a form with the parameters those commands take.

## The forms

Each command opens a tab (*Add Migration: Shop.Web*) with its fields, prefilled with the values used last in the solution or the best guess. Below the fields is the **command line** it will run, as one line to copy (**Copy**). It is quoted for PowerShell on Windows, VS Code's default terminal there, and for a POSIX shell elsewhere.

- **Run** (or Enter in a field) runs it. A field that cannot be used says why and Run waits.
- **When the command started:** the tab closes. Its output is in the terminal panel (a task, so build errors link to the code).
- **When Run is refused** (no startup project, a build that failed, EF's own error for the script): the form says why and stays.
- **With a connection string:** the terminal's first line shows the command with the connection string's secrets (Password, Pwd, AccountKey, SharedAccessKey, Token and the like) as `***`, so the password does not stay in the terminal's history.

### Fields every form has

Every form has the fields of the Package Manager Console's common parameters:

| Field | Package Manager Console | `dotnet ef` | EF6 (`ef6`) | Prefilled with |
|---|---|---|---|---|
| **Entity Framework** (only when the project references both) | | EF Core | EF6 | the one used last for the project, else EF Core |
| **DbContext project** | `-Project` | `--project` | the project's assembly (`--assembly`) | the project you clicked |
| **Startup project** | `-StartupProject` | `--startup-project` | its `App.config` / `Web.config` (`--config`) | the one used last in the solution, else the solution's [startup project](#startup-project); without one a project that can start is its own |
| **DbContext** (EF6: **Migrations configuration**) | `-Context` (EF6: `-ConfigurationTypeName`) | `--context` | `--migrations-config` | the one used last for the project; shown when the project has several |
| **Connection string** (optional) | `-Connection` (EF6: `-ConnectionString`, `-ConnectionProviderName`) | `--connection` (Update Database and List Migrations, the commands that take it) | `--connection-string` and **Provider** (`--connection-provider`, `System.Data.SqlClient` to start with) | the one used last for the project |

The DbContexts are found with `dotnet ef dbcontext list` when the form opens. It builds the project, so the field says *Looking for DbContexts...* for a moment. EF6's migrations configurations are the classes deriving from `DbMigrationsConfiguration<T>` in the project.

**The values are kept per solution** in VS Code's workspace state. The connection string (it can hold a password) is kept in VS Code's secret storage of this machine, never in the repository. Not kept: the migration name, the target migration and the options that are one-off (Force, Allow data loss, Ignore model changes).

### The commands and their own fields

Each command adds its own fields to the common ones and runs one `dotnet ef` command:

| Command | Its own fields | Runs (EF Core) |
|---|---|---|
| **Add Migration...** | **Migration name** (letters, digits and underscores: it becomes a class name); EF Core: **Output folder** (`--output-dir`, empty: Migrations) and **Namespace** (`--namespace`); EF6: **Re-scaffold the migration** (`-Force`) and **Ignore model changes** (`-IgnoreChanges`) | `dotnet ef migrations add <name>`; as Visual Studio's Add-Migration, the new migration (`<timestamp>_<name>.cs`, not its `.Designer.cs`) opens in the editor when it succeeded |
| **Enable Migrations...** (EF6 only) | the DbContext, **Migrations folder** (`--migrations-dir`), **Automatic migrations** (`--auto`), **Overwrite the configuration** (`--force`) | |
| **List Migrations...** | the connection string | `dotnet ef migrations list`: the migrations, oldest first, with **(Pending)** after those the database does not have yet. When the database cannot be reached, EF says so and lists them without that |
| **Update Database...** | **Target migration**: the last one (default), one of the list (which says which are applied), or **(initial)** to revert them all; the connection string; EF6: **Allow data loss** (`-Force`) | `dotnet ef database update [<migration>]`. Going back to an earlier migration asks first, because the Down methods of the later migrations run and their data may be lost |
| **Generate SQL Script...** | **From** (default **(initial)**, the empty database), **To** (default the last migration), **Idempotent** (it checks the migrations history table before each migration, so it can run against a database at any migration; SQLite cannot do that), **Output file** (**Browse...**; empty: the script opens in an unsaved SQL editor) | `dotnet ef migrations script <from> [<to>]` |
| **Bundle Migrations...** (EF Core) | **Target runtime** (**This machine** first, or a common one such as `linux-x64` or `win-x64`), **Self-contained** (the bundle brings the .NET runtime: larger, but nothing needs to be installed where it runs), **Output file** (default: `efbundle`, `efbundle.exe` for Windows, in the solution's folder; an existing file is replaced) | `dotnet ef migrations bundle`: a single executable that applies the migrations, for deployments without the SDK or the source. Run it there with `./efbundle --connection "<connection string>"`, or without `--connection` to use the startup project's configuration (an `appsettings.json` next to it) |
| **Remove Last Migration...** (EF Core) | **Revert it when it is applied** (`--force`; without it EF refuses a migration the database has) | `dotnet ef migrations remove` |
| **Optimize DbContext...** (EF Core) | **Output folder** (**CompiledModels** to start with, `--output-dir`; a folder outside the project is refused) and **Namespace** (empty: EF takes the project's and the folder's) | `dotnet ef dbcontext optimize`: the compiled model, which makes the first query faster with large models (hundreds of entity types). EF Core 9 and later use it automatically when it is in the DbContext's project; older versions need `options.UseModel(<Context>Model.Instance)`, as the tool's output says. Run it again whenever the model changes; compiled models have [limitations](https://learn.microsoft.com/ef/core/performance/advanced-performance-topics#compiled-models) (for example no global query filters) |
| **Drop Database...** (EF Core) | | `dotnet ef database drop --force`, after a question that names the database the DbContext uses (read with `dotnet ef dbcontext info`): the SQLite file, or the database and its server: *Drop the database Shop on localhost of Shop.Web? All its data is lost.* Cancel drops nothing and the form stays |
| **Check Pending Model Changes...** (EF Core 8 or later) | | `dotnet ef migrations has-pending-model-changes`: whether the model has changes that no migration has yet. See [Check the model before a commit](#check-the-model-before-a-commit) |
| **DbContext Info...** (EF Core) | | `dotnet ef dbcontext info`: the DbContext's type, provider, database name, data source and options, in the task's terminal |

![Entity Framework > Add Migration... on Shop.Web opens its form with the DbContext found; typing AddOrders as the migration name puts it into the command line, Run builds the project and runs dotnet ef migrations add AddOrders in the terminal, and the AddOrders migration appears under Migrations in the tree and opens in the editor](images/entity-framework.gif)

![The Add Migration form of Shop.Web: DbContext project Shop.Web, Startup project (none: the DbContext project starts itself), DbContext Shop.Web.Data.ShopDbContext, Migration name AddOrders, Output folder and Namespace empty, and below them the command line dotnet ef migrations add AddOrders --project with Copy, Cancel and Run](images/entity-framework-add-migration.png)

![The Update Database form of Shop.Web with its Target migration list open: (last migration), InitialCreate (applied), AddOrders (not applied) and (initial: revert all migrations); below it the connection string and the command line dotnet ef database update](images/entity-framework-update-database.png)

### Startup project, frameworks and the dotnet-ef tool

What the commands run against: the startup project, the framework, and the `dotnet-ef` tool that runs them.

<a id="startup-project"></a>**Startup project:** EF reads the connection string and services from the startup project, which it builds and runs. As in Visual Studio's Package Manager Console, the form starts with the solution's [startup project](run-and-debug.md#startup-project) (passed as `--startup-project`) for every project the command runs on, unless you picked another one in a form before. This is so since version 1.7.0; before, a web or console project was always its own.

Any project can be the startup project. A migrations or data-access library with an `IDesignTimeDbContextFactory` set as startup project is its own startup project: the form shows it picked, and the command line has no `--startup-project`. This is as Microsoft's [separate migrations project](https://learn.microsoft.com/ef/core/managing-schemas/migrations/projects) layout asks.

Without a startup project, a web or console project is its own; for a library pick the project that starts your application. When the form has none for a library, Run says so.

**Multi-targeted projects** (`<TargetFrameworks>`): since EF Core 10 the tools refuse them without `--framework`, so every command passes it when the project or its startup project targets several frameworks: the framework picked with **Select Framework** when the startup project targets it, else the startup project's first.

**The `dotnet-ef` tool** has to be installed, in the repository's tool manifest (`dotnet-tools.json`) or as a global tool.

- **Listed in the manifest but not restored on this machine** (a fresh clone): the extension runs `dotnet tool restore` first.
- **Missing:** the form asks (when it looks for the DbContexts) to install it **for the repository** (into the tool manifest, created when there is none, so the whole team gets the same version) or **globally**, as in [Manage .NET Tools](dotnet-tools.md). Declined, the form says so and Run asks again.

A project (or its startup project) that was never restored (a fresh clone, no `obj/project.assets.json`) is restored first (*Restoring packages...*), as Visual Studio restores the solution when it opens it. `dotnet ef` reads the project before it builds and fails on an unrestored one.

**Which dotnet-ef version:** Microsoft's advice is to "always use the version of the tools package that matches the major version of the runtime packages". The install takes the newest `dotnet-ef` of the project's EF Core major version, and the question names it: *Install dotnet-ef 10.0.16 (matches the project's EF Core 10)?*

- **How the EF Core version is read:** from the project's `Microsoft.EntityFrameworkCore*` packages as MSBuild evaluates them, so a version in `Directory.Packages.props` counts. For a project that gets EF Core through another package: the version its restore resolved.
- **When the project's EF Core version cannot be read:** it asks to install the latest.
- **When the installed `dotnet-ef` (in the tool manifest or global) has another major version than the project's EF Core:** a note says so once per workspace (*dotnet-ef 9.0.5 is installed; the project uses EF Core 10.*). **Update to 10.x** updates it where it is installed (the tool manifest, so the whole team gets it, or the global tool; also back to an older major). **Not Now** keeps it and the command goes on.

### Tested databases and the SQL script

**Tested** end to end through the forms in VS Code with SQLite (every command), and against SQL Server 2022 and PostgreSQL 17 (Linux: in Docker containers; Windows: SQL Server LocalDB and a PostgreSQL 17 server): Add Migration, Update Database (the tables and the migrations history on the server), Generate SQL Script with Idempotent, and Drop Database (the database is gone from the server).

<a id="check-the-model-before-a-commit"></a>**Check the model before a commit.** Did you change an entity and forget the migration? **Entity Framework > Check Pending Model Changes...** tells you, without adding anything:

1. The form asks only for the DbContext and the startup project, like the other commands.
2. **Run** builds the project and runs `dotnet ef migrations has-pending-model-changes` in a task.
3. A notification says what it found:
   - *The model of Shop.Web has no changes since the last migration.*
   - *The model of Shop.Web has changes that no migration has yet, or the check failed*: the terminal shows the tool's own words ("Changes have been made to the model since the last migration. Add a new migration.", or the build error).

The command exists since EF Core 8. With an older EF Core in the project the form says so and runs nothing. It is not a Visual Studio command; EF Core Power Tools and the Package Manager Console have no direct equivalent.

**DbContext Info...** shows what the DbContext connects to, as `dotnet ef dbcontext info` prints it: its type, the provider (for example `Microsoft.EntityFrameworkCore.Sqlite`), the database name, the data source and the options. Useful to see which database a startup project's configuration really picks.

**Why the script opens unsaved:** like Visual Studio's `Script-Migration`, which opens the script in an editor. Nothing is written into the project unless you give an output file (a script in the repository goes stale with the next migration), and Save As puts it where your deployment pipeline expects it.

Reading the migrations for the script does not connect to the database (`--no-connect`). The Update Database form does, to show which migrations are applied (when the database cannot be reached, it asks before any update that is not to the last migration).

## Entity Framework 6

Projects that reference the `EntityFramework` package get Add Migration..., **Enable Migrations...**, List Migrations..., Update Database... and Generate SQL Script... with the same forms. That is EF6, 6.3 or later, in SDK-style projects, on .NET or .NET Framework; the package also counts through another package, see [below](#which-projects-get-the-entity-framework-menu).

EF6 has no Remove Migration, Bundle, compiled model, Drop Database, Check Pending Model Changes or DbContext Info, so those stay EF Core only. A project that references both packages (in the middle of a move to EF Core) gets a field **Entity Framework** in the form: **Entity Framework Core (dotnet ef)** or **Entity Framework 6 (ef6)**.

![The Enable Migrations form of the EF6 project Shop.Ef6: the DbContext Shop.Ef6.ShopContext found, Migrations folder, Automatic migrations and Overwrite the configuration, the connection string with its provider System.Data.SqlClient, and the command line that runs the EntityFramework package's ef6.dll with dotnet exec: migrations enable --assembly Shop.Ef6.dll](images/entity-framework-6-enable-migrations.png)

### How the EF6 commands run

They run the package's own command-line tool, `ef6`, as Visual Studio's Package Manager Console does (no tool to install). Run first builds the project (a task, errors in the Error List), then runs `ef6` from the `tools` folder of the EntityFramework package the project restored (the package folder of its `obj/project.assets.json`):

| The project targets | Runs |
|---|---|
| .NET (`net8.0`, `net10.0`...) | `dotnet exec --depsfile <bin>/<Project>.deps.json --additionalprobingpath <package folders> --runtimeconfig <bin>/<Project>.runtimeconfig.json <package>/tools/net6.0/any/ef6.dll` (6.4: `tools/netcoreapp3.0`). A library has no `runtimeconfig.json` of its own: the extension writes one for its .NET version into a private temp folder (the tool's own asks for .NET 6) |
| .NET Framework (`net48`...) | On Windows `<package>/tools/net45/any/ef6.exe` (`win-x86` for an x86 project, `win-arm64` for ARM64 with 6.5; `net40` below 4.5). On Linux and macOS the package's `ef6.dll` on .NET against the .NET Framework build (see below) |

`ef6` gets the options the Package Manager Console passes:

- `--assembly` (the built DbContext project)
- `--project-dir`, `--language`, `--root-namespace`
- `--config` (the startup project's `App.config` or `Web.config`, where EF6 reads named connection strings and providers)
- `--data-dir` (`App_Data` of a web startup project)

The commands are:

- `ef6 migrations enable`
- `ef6 migrations add <name>`
- `ef6 migrations list` (the migrations the database has)
- `ef6 database update [--target <migration>]`
- for the script, `ef6 database update --script --source <from> [--target <to>]` (the SQL opens in an unsaved editor or goes into the output file)

As in EF6 itself, a script from **(initial)** is idempotent (it checks the `__MigrationHistory` table) and one from another migration is not. The folder and namespace of new migrations come from the migrations configuration class that Enable Migrations writes (`Migrations/Configuration.cs`). Enable Migrations, Add Migration and the script do not need the database server.

### .NET Framework projects on Linux and macOS

Mono runs a .NET Framework program, but not `ef6.exe`: it fails before any command, Enable Migrations too, with a `NullReferenceException` in EF6's `ForwardingProxy` (Mono 6.12 with EntityFramework 6.5.1). `ef6.exe` loads your project in an AppDomain of its own and passes the calls through .NET Framework remoting, which Mono does not implement for that.

So there the commands run the package's `ef6.dll` on .NET against your project's .NET Framework build, which .NET can load:

- **A host project:** a small host project in a private temp folder (`ef6host`, a library for the .NET of your SDK with the same EntityFramework version, built once) brings EntityFramework's .NET build and what it needs (`System.Data.SqlClient`, `System.Configuration.ConfigurationManager` for `App.config`) through its `deps.json`. Building it the first time needs nuget.org (or your feed) once.
- **A copy of the build output:** the project's build output is copied next to that `deps.json` without its .NET Framework `EntityFramework.dll` and `EntityFramework.SqlServer.dll` (.NET cannot load those: they use remoting), and `--assembly` names the copy. The migrations are still written into the project.
- **The command line shows it:** `dotnet exec --depsfile <temp>/ef6host.deps.json ... --runtimeconfig <temp>/ef6host.runtimeconfig.json <package>/tools/net6.0/any/ef6.dll migrations add Initial --assembly <temp>/Shop.Net48.exe ...`.

What can make it fail:

- **APIs .NET does not have:** code in the DbContext, the migrations configuration or `Seed` that uses one (`System.Web`, WCF, remoting, the Windows registry). .NET throws `PlatformNotSupportedException` or cannot load the type.
- **Other providers:** a provider other than SQL Server's `System.Data.SqlClient` that has no .NET build in the EntityFramework package's dependencies. Its .NET Framework assembly is loaded from your build and may or may not work.
- **Windows-only connection strings:** `Integrated Security` with Windows accounts, LocalDB.

The generated migrations are the same as `ef6.exe`'s (same EF6 code; see [Tested with EF6](#tested-with-ef6)).

### SDK-style .NET Framework projects and EmbeddedResourceUseDependentUponConvention

SDK-style .NET Framework projects need `EmbeddedResourceUseDependentUponConvention`. The .NET SDK sets it only for .NET (Core) 3.0+ and .NET Standard 2.1+. Without it a .NET Framework project embeds `202612241825424_Initial.resx` under the file's name, while the migration's `Designer.cs` asks for the class's (`Shop.Net48.Migrations.Initial`). Update Database (also the app's own `MigrateDatabaseToLatestVersion`) then fails with a `MissingManifestResourceException`, on Windows too.

Before an EF6 command builds such a project, the extension adds `<EmbeddedResourceUseDependentUponConvention>true</EmbeddedResourceUseDependentUponConvention>` to it and says so:

- **A project that sets it already**, in its file or a `Directory.Build.props`, is left alone.
- **When the project file cannot be edited safely**, it says to add it.
- **Old-style projects** get `DependentUpon` from Visual Studio instead and are not changed.

### Tested with EF6

The EF6 commands are tested end to end through the forms in VS Code against SQL Server 2022: on Linux in a Docker container, on Windows with SQL Server LocalDB.

- **A `net10.0` project:** Enable Migrations, Add Migration, then Update Database with the form's connection string (provider `System.Data.SqlClient`), and the database has the tables and `__MigrationHistory` with the migration.
- **A `net48` project** (SDK-style, the connection string and the provider in its `App.config`): the same, with `ef6.exe` on Windows and `ef6.dll` on .NET on Linux. The generated migration (its code and the model in its `.resx`) is the same on both.

### Which projects get the Entity Framework menu

A project counts as using Entity Framework in these cases:

- **A reference of the project's own, or one through a NuGet package.** A data-access project that gets `EntityFramework` (or EF Core) through a company package counts once it is restored: there is no need to add `EntityFramework` to the project file. The extension reads the packages from the restore's `obj/project.assets.json` (the packages the project references and those they depend on; EF Core by `Microsoft.EntityFrameworkCore` itself, which every provider brings) and reads them again after each restore.
- **Before the first restore** only the project file (with the props files it imports) decides.
- **A project that only references the data project** (`ProjectReference`) does not get the menu: run the commands on the data project and pick the app as the **Startup project** in the form, as in Visual Studio's Package Manager Console (Default project plus the startup project).
- **The restore output must be in the project's own `obj` folder** (`obj/project.assets.json` next to the project file). With the restore output moved elsewhere (`UseArtifactsOutput`, another `BaseIntermediateOutputPath`), only the project file decides.

## Reverse Engineer (database-first)

**Entity Framework > Reverse Engineer...** generates a DbContext and entity types from an existing database, in a wizard in a tab.

Visual Studio itself has only `Scaffold-DbContext` in the Package Manager Console for this; most teams use ErikEJ's free [EF Core Power Tools](https://github.com/ErikEJ/EFCorePowerTools) extension, which gives it a dialog and keeps the choices in an `efpt.config.json` in the project. **Entity Framework > Reverse Engineer...** is the same wizard in a tab, with Power Tools' own engine and the same file. So a team where some use Visual Studio with Power Tools and some VS Code shares one configuration and gets the same code.

1. **Connection:** the provider (**SQL Server**, **SQLite** or **PostgreSQL**) and the connection string; for SQLite, **Browse...** picks the database file. **Next** reads the database.
2. **Choose Database Objects:** the tables, views, stored procedures and functions of the database, grouped, with a filter and **Select all**. A new configuration starts with all tables and views; an existing one with the objects it lists.
3. **Options:**
   - the **DbContext name** (from the database's name: `shop.db` gives `ShopContext`) and the **Namespace** (the project's root namespace);
   - the **Entity types folder** (`Models`) and **DbContext folder** (empty: the same), and a **sub-namespace** for each (empty: the namespace and the folder, `Shop.Data.Models`);
   - **What to generate** (DbContext and entity types, DbContext only, entity types only);
   - **Pluralize or singularize generated object names**, **Use table and column names directly from the database**, **Use data annotation attributes to configure the model** (else only the fluent API in `OnModelCreating`), **Use nullable reference types**, **Include the connection string in the generated code**.

   Names, namespaces and folders are checked as you type.

![Reverse Engineer on Shop.Core, the first page: Database provider SQLite and the connection string Data Source= the sample's shop.db, with Browse..., Cancel and Next](images/ef-reverse-engineer-connection.png)

![Choose Database Objects: the tables AuditLog (unticked), Customers, Orders and Products and the view BigOrders, with the filter, Select all and 4 of 5 selected](images/ef-reverse-engineer-objects.png)

![Options: DbContext name ShopContext (from shop.db), namespace Shop.Core, entity types folder Models, the sub-namespaces and DbContext folder empty, What to generate DbContext and entity types, and the naming and code options (pluralize ticked, nullable reference types ticked), with Back, Cancel and Generate](images/ef-reverse-engineer-options.png)

**Generate** writes the choices into `efpt.config.json`, generates the classes into the folders and adds the provider package the code needs after a question (`Microsoft.EntityFrameworkCore.Sqlite`, `.SqlServer` or `Npgsql.EntityFrameworkCore.PostgreSQL`, in the version of the project's EF Core, else the newest of the tool's major), as [New Scaffolded Item](scaffolding.md) does. Declining keeps the code; the project builds once the package is there.

**Refresh from Database** (on projects with an `efpt.config.json`) generates the code again with the file's choices, without the wizard: after the database changed, or after someone changed the file. Files of objects that are no longer generated are deleted (only files with Power Tools' `<auto-generated>` header). A project with several configurations (`efpt.<name>.config.json`, which Power Tools lets you add) asks which one; Reverse Engineer... asks too and edits the one picked.

### The connection string, the engine and efpt.config.json

How Reverse Engineer keeps the connection string, which tool generates the code, and what happens to `efpt.config.json`.

**The connection string stays on this machine.** Like Power Tools, `efpt.config.json` holds no connection string: it is in the repository, and a connection string can hold a password. The wizard keeps it in VS Code's secret storage for the file, and Refresh uses it. On another machine, or for a file made in Visual Studio, Refresh asks for the provider and the connection string once.

On Linux without a keyring, VS Code asks once whether to use weaker encryption for its secret storage (its own question, for every extension's secrets). Without it the connection is kept until VS Code closes.

**Include the connection string in the generated code** does put it into the DbContext's `OnConfiguring`, with a compiler warning, as Power Tools and `dotnet ef dbcontext scaffold` do.

**The engine: `efcpt`.** The code is generated by `efcpt` (the [EF Core Power Tools CLI](https://www.nuget.org/packages/ErikEJ.EFCorePowerTools.Cli), package `ErikEJ.EFCorePowerTools.Cli`), Power Tools' cross-platform engine, rather than by `dotnet ef dbcontext scaffold`, because:

- it is the engine of Power Tools for Visual Studio, so both write the same files from the same `efpt.config.json` (`dotnet ef dbcontext scaffold` names, pluralizes and lays out the code differently);
- it generates stored procedures and functions (SQL Server; PostgreSQL's functions, which it lists under Stored Procedures), which `dotnet ef dbcontext scaffold` cannot;
- it reads the list of database objects for the wizard with the same code for every provider;
- it does not build the project and does not need `Microsoft.EntityFrameworkCore.Design` in it.

The tool is installed like `dotnet-ef` (above): restored from the tool manifest, else after asking **for the repository** or **globally**. Its major version is the EF Core version of the code it writes, so the install takes the newest `efcpt` of the project's EF Core major (a project without EF Core yet: its target framework's, `net10.0` gives 10.x). An installed one of another major gets a note once, with **Update to 10.x**.

`efcpt` reads its own `efcpt-config.json`: each run gets one made from `efpt.config.json` in a private temp folder, so the project keeps only Power Tools' file. Power Tools' `efpt.renaming.json` next to it applies.

**What `efpt.config.json` keeps.** The wizard changes only what it asks. Everything else in the file (type mappings such as spatial or `DateOnly`, T4 templates, schema folders, excluded columns of a table, renaming rules, options a newer Power Tools adds) stays as it is and is passed to `efcpt`.

The file is written as Power Tools writes it (keys in its order, three spaces, its byte order mark), so a file made by Power Tools that the wizard does not change stays byte for byte the same.

A few of its options are Visual Studio only. `efcpt` does not apply:

- Handlebars templates (`UseHandleBars`)
- `UseNoDefaultConstructor`
- Oracle's schema filter (`FilterSchemas`)
- `UseNoObjectFilter`
- synchronous stored procedure calls (`UseAsyncStoredProcedureCalls: false`)

When the file sets one of them, Refresh says which and asks before it generates without them.

**Not here (yet):**

- a `.dacpac` or SQL database project as the source;
- MySQL, Oracle, Firebird and Snowflake (`efcpt` supports them; the wizard offers the three providers above);
- renaming entities and columns in the wizard (edit `efpt.renaming.json`);
- Power Tools' other menu entries (diagrams, DbContext Model views).

Tested end to end through the wizard in VS Code with SQLite, SQL Server 2022 (tables, a view, a stored procedure, a function) and PostgreSQL 17 (tables, a view, a function): the generated project builds, and Refresh picks up a new column.
