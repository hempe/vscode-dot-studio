# Scaffolding

Visual Studio's **Add > New Scaffolded Item...**: right-click a web project (one with the web SDK, `Microsoft.NET.Sdk.Web`) or one of its folders > **Add** > **New Scaffolded Item...**. A tab opens that looks like Add New Item: a search box and the category at the top, the scaffolders with an icon each, the description of the selected one; pick one and **Add** (or double-click it), fill in its page and **Add** again. The files go into the folder you right-clicked (the project's folder when you clicked the project) and the main one opens (the controller, `Index.cshtml` of the pages, Identity's `ScaffoldingReadMe.txt`).

![Add New Scaffolded Item on Shop.Web, the page of Razor Pages using Entity Framework (CRUD): Model class Customer (Shop.Web.Models), DbContext class ShopDbContext (Shop.Web.Data), Database provider SQLite (the one the project uses), Reference script libraries and Use a layout page ticked](images/scaffolding.png)

| Category | Scaffolder | What it asks | What it writes |
|---|---|---|---|
| MVC | **MVC Controller - Empty** | Controller name | A controller with an `Index` action |
| MVC | **MVC Controller with read/write actions** | Controller name | A controller with `Index`, `Details`, `Create`, `Edit` and `Delete` actions (no data access) |
| MVC | **MVC Controller with views, using Entity Framework** | Model class, DbContext, database provider, views (generate them, reference script libraries, layout page), controller name | A controller with async actions over the DbContext and the views `Index`, `Details`, `Create`, `Edit`, `Delete` in `Views/<Name>/` |
| API | **API Controller - Empty** | Controller name | An `[ApiController]` with no actions |
| API | **API Controller with read/write actions** | Controller name | An API controller with `GET`, `POST`, `PUT` and `DELETE` actions (no data access) |
| API | **API Controller with actions, using Entity Framework** | Model class, DbContext, database provider, controller name | An API controller with the REST actions over the DbContext |
| Razor Pages | **Razor Page - Empty** | Razor Page name | `<Name>.cshtml` and its `PageModel` |
| Razor Pages | **Razor Pages using Entity Framework (CRUD)** | Model class, DbContext, database provider, script libraries, layout page | `Create`, `Delete`, `Details`, `Edit` and `Index` pages with their `PageModel`s |
| Identity | **Identity** | Layout page, the files to override (or all), DbContext, database provider, user class | ASP.NET Core Identity's pages in `Areas/Identity/Pages/`, its DbContext, the registration in `Program.cs` |

**Namespace:** controllers and the pages' `PageModel` classes get the namespace of the folder they go into, as Add New Item gives them: the project's `RootNamespace` (by default the project name) and the folders, `Api.Controllers` for `Api/Controllers`. Identity's pages keep their own (`<RootNamespace>.Areas.Identity.Pages.Account`). A file written with an earlier version may have `MyApp.Namespace` (the generator's placeholder): change it by hand, nothing rewrites it.

**Names:** the controller name follows the model (`Product` gives `ProductsController`) until you change it, and must end with `Controller` as in Visual Studio. A file that exists already is not overwritten: the tab says so and stays open.

**Model class and DbContext:** the lists hold the classes of the project and of the projects it references (directly or through others), read from their `.cs` files; a project referenced only as an analyzer or source generator (`OutputItemType="Analyzer"` or `ReferenceOutputAssembly="false"`) is left out, as its types are not available to the code: classes and records that are not static, abstract or generic. A class is listed as DbContext when it derives from `DbContext`, `IdentityDbContext<...>` or another DbContext of these projects. Types that only come from packages are not listed.

**A new DbContext:** pick **New DbContext...** (Identity starts with it: its DbContext must derive from `IdentityDbContext`) and keep or change the suggested name (`<RootNamespace>.Data.<Project>Context`, as Visual Studio suggests). The generator writes the class, registers it in `Program.cs` (`AddDbContext` with the provider) and adds a connection string to `appsettings.json`. Then add a migration and update the database (right-click > [Entity Framework](entity-framework.md)).

**Database provider:** SQL Server, SQLite, PostgreSQL or Azure Cosmos DB. For an existing DbContext it is the one the project (or a project it references) uses and cannot be changed; for a new DbContext you choose (SQL Server is preselected when the project has no provider yet, as in Visual Studio).

**Identity's page** is in the order of Visual Studio's Add Identity dialog: the layout page, **Override all files**, the list of every page Identity can override (in one list with a filter above it; greyed out while Override all files is ticked), the DbContext class (an existing one or **New DbContext...**, the default, because Identity needs an `IdentityDbContext`), the database provider, the user class and Overwrite existing files. Identity's pages are Razor Pages: in a project that registers no Razor Pages (a Web API with controllers only) the page says to add `builder.Services.AddRazorPages()` and `app.MapRazorPages()` to `Program.cs`. The generator does not add them (it writes the pages, `Pages/Shared/_Layout.cshtml`, the DbContext and `AddDefaultIdentity`, the same as Visual Studio), and without them the pages cannot be reached.

**After Identity in a project that has `AddDbContext` lines:** Microsoft's generator (`dotnet-aspnet-codegenerator` 10.0) then writes Identity's `AddDefaultIdentity<IdentityUser>(...).AddEntityFrameworkStores<ShopWebContext>()` into `Program.cs` but leaves out the line that registers `ShopWebContext` (in a project without such lines it writes it). The app cannot start that way, and every scaffolder with Entity Framework after it fails in the generator ("Unable to resolve service for type DbContextOptions<...>"), with an existing DbContext as with a new one. The tab finds this before the generator runs and says which line to add, for example `builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));` (the database provider from the connection string the generator wrote to `appsettings.json`, or the project's only provider package); when it cannot tell the provider, it says what to register. Add the line before the Identity registration and click **Add** again. Identity itself and the scaffolders without Entity Framework are not affected.

**Layout page:** empty uses the layout of the `_ViewStart.cshtml`; a path such as `~/Views/Shared/_AdminLayout.cshtml` uses that one. Unticking **Use a layout page** writes complete HTML pages.

## What it needs

- **The `dotnet-aspnet-codegenerator` tool**, Microsoft's generator behind Visual Studio's scaffolding. When it is missing you are asked to install it **for the repository** (into the tool manifest, `dotnet-tools.json`, created when there is none, so the whole team gets the same version) or **globally**, as in [Manage .NET Tools](dotnet-tools.md). When the manifest lists it but it is not restored on this machine (a fresh clone), `dotnet tool restore` runs first.
- **Packages in the project**, which Visual Studio adds too. Before adding them, a question lists them with their versions; **Add Packages** adds them as the NuGet manager does (Central Package Management included), Cancel stops without a change:
  - `Microsoft.VisualStudio.Web.CodeGeneration.Design`, every scaffolder: the version of the project's target framework (10.x for `net10.0`, 8.x for `net8.0`);
  - for the Entity Framework scaffolders and Identity, `Microsoft.EntityFrameworkCore.Tools` and the provider's package (`Microsoft.EntityFrameworkCore.SqlServer`, `...Sqlite`, `Npgsql.EntityFrameworkCore.PostgreSQL`, `...Cosmos`), in the version of the Entity Framework Core the project already has, else the newest of its target framework; a provider that comes with a referenced project is not added again;
  - for Identity also `Microsoft.AspNetCore.Identity.UI` and `Microsoft.AspNetCore.Identity.EntityFrameworkCore`.
- **The project must build:** the generator builds it first. A build error, or the generator's own refusal (for example a model it cannot find), shows in the tab, which stays open; the whole output is in the **Shinobi .NET Studio: Scaffolding** output.

## Why `dotnet aspnet-codegenerator` and not `dotnet scaffold`

Microsoft's newer `dotnet scaffold` (`Microsoft.dotnet-scaffold`) was checked (version 20.4.0, December 2026). It cannot put the files into a chosen folder (controllers always go to `Controllers/`, pages to `Pages/`), has no layout page or script option, adds packages without asking, and on an existing DbContext it added a second `DbSet` for a model that had one. `dotnet aspnet-codegenerator` (10.0) does what Visual Studio's dialog offers, with the same names and output, so it is used here.

## Not offered

Visual Studio's dialog has more scaffolders: MVC View, MVC Area, Razor Component (Blazor), Minimal API endpoints, Microsoft Entra ID and others. Add New Item covers the views, pages and components without data access; the rest is on request ([open an issue](https://github.com/hempe/vscode-dot-studio/issues)).
