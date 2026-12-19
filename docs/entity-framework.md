# Entity Framework

Projects that reference Entity Framework Core (any `Microsoft.EntityFrameworkCore*` package, also through a `Directory.Build.props`) have an **Entity Framework** submenu in their context menu with the migration commands. They run the `dotnet ef` tool in a task, so the output is in the terminal panel and build errors link to the code. Visual Studio's route is the Package Manager Console (`Add-Migration`, `Update-Database`, `Update-Database -Migration`, `Script-Migration`); this is the same with the CLI the team uses anyway.

| Command | Runs |
|---|---|
| **Add Migration...** | `dotnet ef migrations add <name>` after asking for a name (letters, digits and underscores: it becomes a class name) |
| **Update Database** | `dotnet ef database update`, after asking: it changes the database the startup project is configured for |
| **Update Database to Migration...** | `dotnet ef database update <migration>` with the migration you pick: also an earlier one to roll back, or **(initial)** to revert them all. The list shows which migrations are applied; going back asks first, because the Down methods of the later migrations run and their data may be lost |
| **Generate SQL Script...** | `dotnet ef migrations script <from> <to>`, for deployments: pick **From** (default **(initial)**, the empty database), **To** (default the last migration) and whether the script is **idempotent** (it checks the migrations history table before each migration, so it can run against a database at any migration; SQLite cannot do that). The script opens in an unsaved SQL editor; save it where your deployment wants it |
| **Remove Last Migration** | `dotnet ef migrations remove`, after asking; fails when the migration is already applied to the database |

![Entity Framework on Shop.Web: Generate SQL Script... (From, To, not idempotent) opens the script with CREATE TABLE in an unsaved SQL editor; Update Database to Migration... lists the migrations as not applied, updates to InitialCreate in the terminal, and then shows it as applied](images/entity-framework.gif)

**Startup project:** EF reads the connection string and services from a project that can start. A web or console project is its own startup project; for a library with the DbContext (the usual layout) the solution's [startup project](run-and-debug.md) is used, passed as `--startup-project`. When there is none, the extension asks you to set one.

**DbContext:** found with `dotnet ef dbcontext list`; with more than one you pick which (`--context`).

**The `dotnet-ef` tool** has to be installed, in the repository's tool manifest (`dotnet-tools.json`) or as a global tool. When the manifest lists it but it is not restored on this machine (a fresh clone), the extension runs `dotnet tool restore` first. When it is missing, you are asked to install it **for the repository** (into the tool manifest, created when there is none, so the whole team gets the same version) or **globally**, as in [Manage .NET Tools](dotnet-tools.md); the command then goes on.

**Why the script opens unsaved:** like Visual Studio's `Script-Migration`, which opens the script in an editor. Nothing is written into the project (a script in the repository goes stale with the next migration), and Save As puts it where your deployment pipeline expects it. Reading the migrations for the script does not connect to the database (`--no-connect`); Update Database to Migration... does, to show which migrations are applied (when the database cannot be reached, it asks before any update that is not to the last migration).
