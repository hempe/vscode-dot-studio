# Scaffolding

This is Visual Studio's **Add > New Scaffolded Item...**: it writes controllers, views, endpoints, pages, components or Identity into a web project (one with the web SDK, `Microsoft.NET.Sdk.Web`).

1. Right-click the web project or one of its folders > **Add** > **New Scaffolded Item...**.
2. A tab opens that looks like Add New Item: a search box and the category at the top, the scaffolders with an icon each, and the description of the selected one.
3. Pick a scaffolder and click **Add** (or double-click it).
4. Fill in its page and click **Add** again.

The files go into the folder you right-clicked (the project's folder when you clicked the project). The main one opens: the controller, the view, the endpoints class, `Index.cshtml` or `Index.razor` of the pages, or Identity's `ScaffoldingReadMe.txt`.

As in Visual Studio, the list depends on the project:

- **Razor View** scaffolders are offered in projects with MVC: `AddControllersWithViews()`, `AddMvc()` or a controller route such as `MapControllerRoute` in `Program.cs` or `Startup.cs`, or a `Views` folder.
- **Razor Component** scaffolders are offered in Blazor projects: `AddRazorComponents()`, `MapRazorComponents<App>()`, or Blazor Server's `AddServerSideBlazor()` / `MapBlazorHub()`.
- **The others** are offered in every web project.

![Add New Scaffolded Item on Shop.Web, the page of Razor Pages using Entity Framework (CRUD): Model class Customer (Shop.Web.Models), DbContext class ShopDbContext (Shop.Web.Data), Database provider SQLite (the one the project uses), Reference script libraries and Use a layout page ticked](images/scaffolding.png)

![The list of Add New Scaffolded Item in a web project with MVC and Blazor: the MVC controllers, Razor View - Empty and Razor View, the API controllers, API with read/write endpoints (with and without Entity Framework), the Razor Pages, Razor Component and Razor Components using Entity Framework (CRUD), and Identity; Razor Component selected, its description at the right](images/scaffolding-list.png)

![The page of API with read/write endpoints on Shop.Web: Model class Customer (Shop.Web.Models), Endpoint class CustomerEndpoints, Enable OpenAPI ticked, with Back, Cancel and Add](images/scaffolding-api-endpoints.png)

### The scaffolders

Each scaffolder asks for a few values and writes its files:

| Category | Scaffolder | What it asks | What it writes |
|---|---|---|---|
| MVC | **MVC Controller - Empty** | Controller name | A controller with an `Index` action |
| MVC | **MVC Controller with read/write actions** | Controller name | A controller with `Index`, `Details`, `Create`, `Edit` and `Delete` actions (no data access) |
| MVC | **MVC Controller with views, using Entity Framework** | Model class, DbContext, database provider, views (generate them, reference script libraries, layout page), controller name | A controller with async actions over the DbContext and the views `Index`, `Details`, `Create`, `Edit`, `Delete` in `Views/<Name>/` |
| MVC | **Razor View - Empty** | View name, options (create as a partial view, use a layout page) | `<Name>.cshtml` with a heading (a partial view: without the title and layout) |
| MVC | **Razor View** | View name, template (Create, Delete, Details, Edit, List), model class, DbContext (optional), options (create as a partial view, reference script libraries, use a layout page) | `<Name>.cshtml` with `@model` and the form, details or table of the model's properties |
| API | **API Controller - Empty** | Controller name | An `[ApiController]` with no actions |
| API | **API Controller with read/write actions** | Controller name | An API controller with `GET`, `POST`, `PUT` and `DELETE` actions (no data access) |
| API | **API Controller with actions, using Entity Framework** | Model class, DbContext, database provider, controller name | An API controller with the REST actions over the DbContext |
| API | **API with read/write endpoints** | Model class, endpoint class, Enable OpenAPI | A static class (`ProductEndpoints`) with a `MapProductEndpoints` method: `GET`, `POST`, `PUT` and `DELETE` endpoints under `/api/Product` without data access; `app.MapProductEndpoints();` in `Program.cs` (and `builder.Services.AddOpenApi();` with OpenAPI) |
| API | **API with read/write endpoints, using Entity Framework** | Model class, endpoint class, Enable OpenAPI, DbContext, database provider | The same endpoints over the DbContext, mapped in `Program.cs` |
| Razor Pages | **Razor Page - Empty** | Razor Page name | `<Name>.cshtml` and its `PageModel` |
| Razor Pages | **Razor Pages using Entity Framework (CRUD)** | Model class, DbContext, database provider, script libraries, layout page | `Create`, `Delete`, `Details`, `Edit` and `Index` pages with their `PageModel`s |
| Razor Component | **Razor Component** | Component name | `<Name>.razor` with a heading and an empty `@code` block (`dotnet new razorcomponent`) |
| Razor Component | **Razor Components using Entity Framework (CRUD)** | Template (CRUD, Create, Delete, Details, Edit, List), model class, DbContext, database provider | In `<Model>Pages/` (`ProductPages/`): `Create`, `Delete`, `Details`, `Edit` and `Index` components (or the one of the template) with `@page` routes (`/products`), `Index` with a QuickGrid; in `Program.cs` `AddQuickGridEntityFrameworkAdapter()`, `AddDatabaseDeveloperPageExceptionFilter()` and `UseMigrationsEndPoint()` |
| Identity | **Identity** | Layout page, the files to override (or all), DbContext, database provider, user class | ASP.NET Core Identity's pages in `Areas/Identity/Pages/`, its DbContext, the registration in `Program.cs` |

### Namespace

Controllers, endpoints classes and the pages' `PageModel` classes get the namespace of the folder they go into, as Add New Item gives them. That is the project's `RootNamespace` (by default the project name) plus the folders: `Api.Controllers` for `Api/Controllers`.

- **Identity's pages** keep their own (`<RootNamespace>.Areas.Identity.Pages.Account`).
- **Views** have no namespace.
- **Razor components** get the folder's namespace from Razor itself.

A file written with an earlier version may have `MyApp.Namespace` (the generator's placeholder). Change it by hand: nothing rewrites it.

### Names

The suggested names follow your other choices until you change them:

- **Controller:** follows the model (`Product` gives `ProductsController`) and must end with `Controller`, as in Visual Studio.
- **Endpoint class:** follows the model too (`ProductEndpoints`).
- **View:** follows the template (`Details`; List gives `Index`).
- **Component:** starts with an uppercase letter (Razor reads a lowercase tag as HTML).

A file that exists already is not overwritten: the tab says so and stays open.

### Model class and DbContext

The lists hold the classes of the project and of the projects it references (directly or through others), read from their `.cs` files. Only classes and records that are not static, abstract or generic are listed.

A class is listed as DbContext when it derives from `DbContext`, `IdentityDbContext<...>` or another DbContext of these projects.

Left out:

- **Analyzer projects:** a project referenced only as an analyzer or source generator (`OutputItemType="Analyzer"` or `ReferenceOutputAssembly="false"`), as its types are not available to the code.
- **Package types:** types that only come from packages.

### A new DbContext

Pick **New DbContext...** and keep or change the suggested name (`<RootNamespace>.Data.<Project>Context`, as Visual Studio suggests). Identity starts with it, because its DbContext must derive from `IdentityDbContext`.

The generator then:

1. writes the class;
2. registers it in `Program.cs` (`AddDbContext` with the provider);
3. adds a connection string to `appsettings.json`.

Then add a migration and update the database (right-click > [Entity Framework](entity-framework.md)).

### Database provider

You can pick SQL Server, SQLite, PostgreSQL or Azure Cosmos DB.

- **Existing DbContext:** the provider is the one the project (or a project it references) uses, and cannot be changed.
- **New DbContext:** you choose. SQL Server is preselected when the project has no provider yet, as in Visual Studio.

### Identity's page

The page is in the order of Visual Studio's Add Identity dialog:

1. the layout page;
2. **Override all files**;
3. the list of every page Identity can override (in one list with a filter above it; greyed out while Override all files is ticked);
4. the DbContext class: an existing one or **New DbContext...**, the default, because Identity needs an `IdentityDbContext`;
5. the database provider;
6. the user class;
7. Overwrite existing files.

Identity's pages are Razor Pages. In a project that registers no Razor Pages (a Web API with controllers only), the page says to add `builder.Services.AddRazorPages()` and `app.MapRazorPages()` to `Program.cs`.

The generator does not add them: it writes the pages, `Pages/Shared/_Layout.cshtml`, the DbContext and `AddDefaultIdentity`, the same as Visual Studio. Without those two lines the pages cannot be reached.

### After Identity in a project that has `AddDbContext` lines

In such a project, Microsoft's generator (`dotnet-aspnet-codegenerator` 10.0) writes Identity's `AddDefaultIdentity<IdentityUser>(...).AddEntityFrameworkStores<ShopWebContext>()` into `Program.cs` but leaves out the line that registers `ShopWebContext`. (In a project without such lines it writes it.)

The app cannot start that way. Every scaffolder with Entity Framework after it fails in the generator ("Unable to resolve service for type DbContextOptions<...>"), with an existing DbContext as with a new one. Identity itself and the scaffolders without Entity Framework are not affected.

The tab finds this before the generator runs and says which line to add, for example:

```csharp
builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));
```

The database provider comes from the connection string the generator wrote to `appsettings.json`, or from the project's only provider package. When the tab cannot tell the provider, it says what to register.

To fix it:

1. Add the line before the Identity registration.
2. Click **Add** again.

### Layout page

The layout options decide how the page is wrapped:

- **Empty:** uses the layout of the `_ViewStart.cshtml`.
- **A path** such as `~/Views/Shared/_AdminLayout.cshtml`: uses that one.
- **Use a layout page unticked:** writes complete HTML pages.
- **Create as a partial view** (Razor View): writes a view without a title or layout, to render with `<partial name="_Row" />`.

### Minimal API endpoints

The generator adds `using <namespace>;` and `app.Map<Model>Endpoints();` to `Program.cs`, as Visual Studio does. With **Enable OpenAPI** it also adds `builder.Services.AddOpenApi();` (show the document with `app.MapOpenApi();`).

### Razor Components using Entity Framework

The generator (`dotnet aspnet-codegenerator blazor`, 10.0) always writes into `Components/Pages/<Model>Pages/` and ignores the folder it is given. The extension moves the components into the folder you right-clicked (`Components/Admin/ProductPages/`). Their routes (`@page "/products"`) stay, and their namespace is the folder's.

On CRUD the generator also overwrites `Components/Pages/NotFound.razor` with its own: yours is put back.

The components inject `IDbContextFactory<YourContext>`:

- **A new DbContext** is registered with `AddDbContextFactory`.
- **An existing one** registered with `AddDbContext` needs `builder.Services.AddDbContextFactory<YourContext>(...)` as well, or the pages fail when they open. The generator does not change it.

## What it needs

Scaffolding needs Microsoft's generator, a few packages in the project, and a project that builds.

- **The `dotnet-aspnet-codegenerator` tool**, Microsoft's generator behind Visual Studio's scaffolding. When it is missing you are asked to install it, as in [Manage .NET Tools](dotnet-tools.md):
  - **for the repository**: into the tool manifest, `dotnet-tools.json` (created when there is none), so the whole team gets the same version;
  - **globally**.

  When the manifest lists it but it is not restored on this machine (a fresh clone), `dotnet tool restore` runs first.
- **Packages in the project**, which Visual Studio adds too. Before adding them, a question lists them with their versions. **Add Packages** adds them as the NuGet manager does (Central Package Management included); Cancel stops without a change.
  - **Every scaffolder:** `Microsoft.VisualStudio.Web.CodeGeneration.Design`, in the version of the project's target framework (10.x for `net10.0`, 8.x for `net8.0`).
  - **Entity Framework scaffolders and Identity:** `Microsoft.EntityFrameworkCore.Tools` and the provider's package (`Microsoft.EntityFrameworkCore.SqlServer`, `...Sqlite`, `Npgsql.EntityFrameworkCore.PostgreSQL`, `...Cosmos`). They come in the version of the Entity Framework Core the project already has, else the newest of its target framework. A provider that comes with a referenced project is not added again.
  - **Identity** also: `Microsoft.AspNetCore.Identity.UI` and `Microsoft.AspNetCore.Identity.EntityFrameworkCore`.
  - **Packages built on Entity Framework Core that are not its own** (`Microsoft.AspNetCore.Identity.EntityFrameworkCore`, the QuickGrid adapter, the database developer page, `Npgsql.EntityFrameworkCore.PostgreSQL`): the newest version of the major the project's Entity Framework Core has, not the target framework's. A `net11.0` project on EF Core 10 gets them in 10.x, so no second EF Core comes into the project. Without EF Core in the project they follow the target framework.
  - **Minimal API endpoints with Enable OpenAPI:** `Microsoft.AspNetCore.OpenApi`.
  - **A Razor View with a DbContext:** EF Tools and the provider.
  - **Razor Components using Entity Framework** also: `Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter` and `Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore`, which the generated code uses.
- **Razor Component** (empty) needs neither the tool nor packages: `dotnet new razorcomponent` writes it.
- **The project must build:** the generator builds it first. A build error, or the generator's own refusal (for example a model it cannot find), shows in the tab, which stays open. The whole output is in the **Shinobi .NET Studio: Scaffolding** output.

## Why `dotnet aspnet-codegenerator` and not `dotnet scaffold`

`dotnet aspnet-codegenerator` (10.0) does what Visual Studio's dialog offers, with the same names and output, so it is used here.

Microsoft's newer `dotnet scaffold` (`Microsoft.dotnet-scaffold`) was checked (version 20.4.0, December 2026). It falls short in four ways:

- **No target folder:** it cannot put the files into a chosen folder (controllers always go to `Controllers/`, pages to `Pages/`).
- **No options:** it has no layout page or script option.
- **No question:** it adds packages without asking.
- **Duplicate `DbSet`:** on an existing DbContext it added a second `DbSet` for a model that had one.

## Not offered

Visual Studio's dialog has more scaffolders: MVC Area, Blazor Identity, Microsoft Entra ID and others. They are on request ([open an issue](https://github.com/hempe/vscode-dot-studio/issues)).
