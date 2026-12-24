# A tour of the extension with Contoso

Contoso is a small shop solution with something in it for every feature. Open this folder (`scripts/screenshots/sample`) in VS Code with the extension: from the repository, the launch configuration **Run Extension (Contoso sample)** (or the one in [DEVELOPER.md](../../../DEVELOPER.md)) opens it in an Extension Development Host. Each section says where to click, what should happen and what to look for; the linked page has the details. "As in Visual Studio" is the bar: where it behaves differently from Visual Studio without a reason given in the docs, that is a bug.

The sample is in git: whatever a step changes, `git status` shows it and `git restore` / `git clean` on this folder takes it back (bin, obj and `shop.db` are ignored).

| Project | What it is | Used for |
|---|---|---|
| `src/Shop.Core` | Class library: products, orders, prices; Mapperly and our own source generator | Dependencies > Analyzers, generated code, two compiler warnings on purpose |
| `src/Shop.Generators` | The source generator | Analyzer project references |
| `src/Shop.Api` | Minimal API (`/api/products`, `/api/prices/{name}`), `Shop.Api.http`, `http-client.env.json` | `.http` files, Endpoints Explorer, Aspire, container publish, inline values |
| `src/Shop.Web` | Razor Pages with Entity Framework Core (SQLite, `Customer`, one migration), `Resources/Labels.resx` + `Labels.de.resx`, a Products page that reads Shop.Api over HTTP | Entity Framework, Scaffolding, the `.resx` editor, Aspire service discovery, F5 |
| `src/Shop.Storefront` | Standalone Blazor WebAssembly app | Blazor debugging in the browser |
| `src/Shop.Worker` | Worker service that would log a price every 5 s: `PriceCalculator.Total` throws on purpose (see "Break on specific exceptions"), so it stops at the first one | Start New Instance, Attach, exceptions |
| `tests/*` | xUnit v3 (Microsoft.Testing.Platform), xUnit 2 and NUnit (VSTest); `FailsOnPurpose` fails, `PriceCalculatorTests` errors (the same on-purpose exception) | Test Explorer |
| `.config/dotnet-tools.json` | Tool manifest with `dotnet-ef` 10.0.13 | Manage .NET Tools, Entity Framework |

Needs: the .NET 10 SDK, a C# extension (Microsoft's or the Open VSX one), the NuGet feed for the first restore. For Blazor debugging a Chromium-based browser (Edge, Chrome, Chromium, ...); for Aspire the Aspire templates and, for Aspire 17, the Aspire CLI.

## New in 1.7

The Entity Framework commands open forms now (see [Entity Framework](#entity-framework) below). Also:

- **Properties of a file** ([File properties](../../../docs/file-properties.md)): click `appsettings.json` in Shop.Web, **F4** (or right-click > **Properties**): a tab with **Build Action** `Content`, **Copy to Output Directory** `Copy if newer`, Custom Tool and its namespace, as Visual Studio's Properties window shows them.
- **Exception Settings** ([Run & Debug: Exception Settings](../../../docs/run-and-debug.md#exception-settings)): **Ctrl+Alt+E** opens Visual Studio's list of exception types: **Break When Thrown** boxes, **Additional Actions** with *Continue when unhandled in user code*, Add, Remove, Restore to Default. A type you check stops the debugger where it is thrown, from the next throw (Shop.Worker's `NullReferenceException`, see "Break on specific exceptions").
- **The Error List in the status bar** ([Error List: In the status bar](../../../docs/error-list.md#in-the-status-bar)): next to Problems' counter, `⊗ 0 ⚠ 2` after a build; a click opens the Error List.
- Also new, with their own pages: Reverse Engineer in the Entity Framework submenu ([database-first](../../../docs/entity-framework.md#reverse-engineer-database-first)), the scaffolders Razor View, minimal API endpoints and Razor Component ([Scaffolding](../../../docs/scaffolding.md)), Publish to Azure App Service ([Publish](../../../docs/publish.md#azure-app-service)), an OpenAPI client under Connected Services ([Connected Services](../../../docs/connected-services.md#openapi)) and local folders as NuGet sources ([NuGet](../../../docs/nuget.md#local-folders-as-package-sources)).

## New in 1.5

### Test Explorer follows project edits (#9) and an unreadable project file (#77)

[Tests: When a test project changes](../../../docs/tests.md#when-a-test-project-changes)

1. Testing view > refresh: the three test projects build and their tests appear. When you run them, the three `FailsOnPurpose` fail and Shop.Core.Tests' `PriceCalculatorTests` end in an error: `PriceCalculator.Total` throws its `NullReferenceException` on purpose (see "Break on specific exceptions"); the other tests pass.
2. Open `tests/Shop.Core.Tests/Shop.Core.Tests.csproj` and change `<TargetFramework>net10.0</TargetFramework>` to `<TargetFrameworks>net10.0;net8.0</TargetFrameworks>`. Save.
   - About a second later, without a build: Shop.Core.Tests gets a `net8.0` item that says *not built yet*; the `net10.0` tests stay.
   - Put it back (`<TargetFramework>net10.0</TargetFramework>`), save: the `net8.0` item goes at once.
3. A missing runtime (on a machine without the .NET 9 runtime): `<TargetFrameworks>net10.0;net9.0</TargetFrameworks>` in `Shop.Core.Tests.csproj` and in `src/Shop.Core/Shop.Core.csproj` (the tests reference Shop.Core, which must build for `net9.0` too), then **Run**: the `net9.0` item says *net9.0: the .NET 9.0 runtime is not installed*, not `dotnet`'s long message ([A missing .NET runtime](../../../docs/tests.md#a-missing-net-runtime)). Put both back afterwards.
4. Unreadable project file: delete the `>` of `<PropertyGroup>` and save. The project and its tests stay in the view; its item says *The project file cannot be read:* with MSBuild's first error line (the whole error in Output > Shinobi .NET Studio). Fix it and save: the item recovers.

Look for: nothing jumps or disappears while you type and save; other test projects are not re-read (only the changed one).

### NuGet: Block Updates and the Package source dropdown on Installed

[NuGet](../../../docs/nuget.md#tabs)

1. Right-click the solution > **Manage NuGet Packages...** > **Installed**. The **Package source** dropdown is there too, as in Visual Studio: pick `nuget.org`, then **All**; every installed package stays listed, the versions shown are the chosen feed's.
2. **Updates** lists `Microsoft.EntityFrameworkCore.Sqlite` (10.0.13, newer ones exist). Right-click it > **Block Updates**: `src/Shop.Web/Shop.Web.csproj` now says `Version="[10.0.13]"`, the package has a lock and Updates no longer offers it; **Update Selected** skips it.
3. Right-click it in Installed > **Allow Updates**: the plain `10.0.13` is back.

Look for: the same exact version is what Visual Studio reads as "no updates", so a teammate in Visual Studio sees it blocked too.

### Manage .NET Tools

[.NET Tools](../../../docs/dotnet-tools.md)

1. Right-click the solution > **Manage .NET Tools...** (next to Manage NuGet Packages...). Above the tabs: the manifest `.config/dotnet-tools.json` (click to open it).
2. **Installed**: `dotnet-ef` 10.0.13, marked **Repository (tool manifest)** (and **not restored** on a machine that never restored it: then the solution opened with a message offering **Restore Tools**). Your global tools are listed too, marked **Global (for me only)**.
3. Its details show the command `dotnet ef`. **Updates** offers the newest `dotnet-ef` (11.x at the time of writing, as Visual Studio's NuGet would); its **Version** list also has the newer 10.0.x, the one that matches the sample's EF Core 10 (Entity Framework notes the mismatch when the manifest has another major).
4. **Browse**: search `csharpier`, **Install** for **Repository (tool manifest)**: it is added to `dotnet-tools.json`. **Uninstall** takes it out again.

To see the after-a-clone message: `dotnet tool uninstall dotnet-ef` is not enough (the package stays cached); try it on a machine or user without `~/.nuget/packages/dotnet-ef/10.0.13`.

### Entity Framework

[Entity Framework](../../../docs/entity-framework.md)

Right-click **Shop.Web** > **Entity Framework**. Every command opens a form (*List Migrations: Shop.Web*) with the Package Manager Console's parameters, prefilled, and the command line it runs below them (**Copy**); **Run** runs it in a task in the terminal panel and closes the form ([The forms](../../../docs/entity-framework.md#the-forms)).

1. **List Migrations...** > Run: `InitialCreate (Pending)` (no database yet).
2. **Update Database...**: **Target migration** is *(last migration)*; Run creates `src/Shop.Web/shop.db` without a question. List Migrations again: no longer pending.
3. Add `public string? Phone { get; set; }` to `Models/Customer.cs`, then **Add Migration...**: **Migration name** `AddCustomerPhone` (the command line follows as you type) > Run: a new file in `Migrations/`. **Update Database...** lists the migrations with *(applied)* / *(not applied)*: pick `AddCustomerPhone` > Run (no question). Again with `InitialCreate` (a roll-back): Run asks first (*the data of later migrations may be lost*). **Remove Last Migration...** > Run removes `AddCustomerPhone` (it is not applied any more; **Revert it when it is applied** would run its Down first).
4. **Generate SQL Script...**: From *(initial)*, To *(last migration)*, Idempotent off (SQLite can't), Output file empty > Run: the script opens unsaved, like Visual Studio's `Script-Migration`.
5. **Bundle Migrations...**: Target runtime *This machine*, not self-contained > Run: `efbundle` in the solution folder (ignored by git). `./efbundle --connection "Data Source=src/Shop.Web/shop.db"` applies the migrations.
6. **Optimize DbContext...** > Run: `CompiledModels/` in Shop.Web. Delete the folder afterwards (the model changes with the next migration).

It uses the manifest's `dotnet-ef` (restored first when needed). Undo: delete `shop.db`, `efbundle`, `CompiledModels/`, the new migration and the `Phone` line (Scaffolding below reads `Customer`: without the `Phone` line, or with its migration applied, `/Customers` works).

### Scaffolding

[Scaffolding](../../../docs/scaffolding.md)

1. Right-click **Pages** in Shop.Web > **Add > New Folder** `Customers`; right-click `Customers` > **Add > New Scaffolded Item...**.
2. **Razor Pages using Entity Framework (CRUD)** > **Add**: Model class `Customer` (Shop.Web.Models), DbContext `ShopDbContext` (provider SQLite, fixed because the project uses it), layout page on > **Add**.
3. When `dotnet-aspnet-codegenerator` is missing it first asks to install it (**Install for this Repository** or **Install Globally**), then lists the packages it adds (`Microsoft.VisualStudio.Web.CodeGeneration.Design`, `Microsoft.EntityFrameworkCore.Tools`, in the project's EF version) > **Add Packages**. From then on Shop.Web's restore warns NU1901 (`NuGet.Packaging` and `NuGet.Protocol` 6.12.1, which the CodeGeneration package brings), in Visual Studio too.
4. `Create`, `Delete`, `Details`, `Edit`, `Index` with their PageModels appear in `Pages/Customers/`, `Index.cshtml` opens. Update Database (see above), F5, open `/Customers`.

Also try **MVC Controller with views, using Entity Framework** on a new `Controllers` folder (Model `Customer`): the controller and `Views/Customers/`. Shop.Web is a Razor Pages app: for the controller's URLs to work, `Program.cs` needs `builder.Services.AddControllersWithViews();` and `app.MapDefaultControllerRoute();` if the generator didn't add them. **API Controller with actions, using Entity Framework** shows up in the Endpoints Explorer right after.

Look for: the same dialog fields and names as Visual Studio (`CustomersController`, `<Project>Context` for a new DbContext); a file that exists is not overwritten. Undo: `git restore` / `git clean` on `src/Shop.Web` (also takes the two packages out).

### .NET Aspire Orchestrator Support (two services)

[Run & Debug: Add .NET Aspire Orchestrator Support](../../../docs/run-and-debug.md#add-net-aspire-orchestrator-support)

Needs the Aspire templates (offered when missing: `dotnet new install Aspire.ProjectTemplates`) and, for Aspire 17, the Aspire CLI.

1. Right-click **Shop.Api** > **Add > .NET Aspire Orchestrator Support...** > confirm. Look for:
   - `Contoso.ServiceDefaults` and `Contoso.AppHost` next to `Contoso.slnx`, both in the solution;
   - `AppHost.cs` registers it: `builder.AddDotnetProject("shop-api", "../src/Shop.Api/Shop.Api.csproj");` (Aspire 17) or a project reference and `builder.AddProject<Projects.Shop_Api>("shop-api");` (Aspire 8 to 13);
   - Shop.Api references ServiceDefaults; its `Program.cs` has `builder.AddServiceDefaults();` after `CreateBuilder` and `app.MapDefaultEndpoints();` before `app.Run();`;
   - the AppHost is the startup project (status bar), with the Aspire hints (CLI, Aspire extension).
2. Right-click **Shop.Web** > **Add > .NET Aspire Orchestrator Support...**: no second AppHost, no new ServiceDefaults. `AppHost.cs` gets a second line (`"shop-web"`), Shop.Web gets the reference and the two lines; the startup project stays the AppHost.
3. F5: the dashboard opens logged in and lists `shop-api` and `shop-web` (and their logs, traces).
4. Shop.Web's Products page still reads `http://localhost:5280/` from `ShopApi:BaseAddress`. To have it find Shop.Api by name through Aspire, wire it by hand, as Microsoft's "add Aspire to an existing app" walkthrough does after enlisting both projects (Visual Studio's menu entry adds no references between services either, as far as we know: to check in Visual Studio, and a gap on our list if it does):

   ```csharp
   // AppHost.cs (Aspire 17; with AddProject<Projects.Shop_Api> the same)
   var api = builder.AddDotnetProject("shop-api", "../src/Shop.Api/Shop.Api.csproj");
   builder.AddDotnetProject("shop-web", "../src/Shop.Web/Shop.Web.csproj")
       .WithReference(api)
       .WaitFor(api);
   ```

   and in `src/Shop.Web/appsettings.json` `"BaseAddress": "https+http://shop-api/"`. F5 again: the Products page lists the products, and the dashboard's traces show the call from shop-web to shop-api.

Undo (or `git restore` / `git clean` on this folder):
1. Right-click `Contoso.AppHost` and `Contoso.ServiceDefaults` > **Remove from Solution**, and delete their folders.
2. Shop.Api and Shop.Web: remove the project reference to `Contoso.ServiceDefaults` (Dependencies > Projects > Remove).
3. In both `Program.cs`: remove `builder.AddServiceDefaults();` and `app.MapDefaultEndpoints();`. Put `ShopApi:BaseAddress` back to `http://localhost:5280/`.
4. Right-click Shop.Web > **Set as Startup Project**.

### .http files and the Endpoints Explorer

[.http files and Endpoints Explorer](../../../docs/http-files.md)

1. Start Shop.Api: right-click > **Debug > Start New Instance** (or Ctrl+F5 after Set as Startup Project).
2. Open `src/Shop.Api/Shop.Api.http`. The status bar shows the environment (`http`); click it: `http`, `https` (from `http-client.env.json`, which sets `Shop.Api_HostAddress` per environment) and *No environment*. Keep `http`: Start New Instance runs Shop.Api's `http` profile, which listens on `http://localhost:5280` only; `https` answers once Shop.Api runs with its `https` profile (Set as Startup Project asks for the profile: `https`, then Ctrl+F5). A request to an address nobody listens on says *No response: ECONNREFUSED* in the response tab.
3. **Send request** above `GET .../api/products/`: the response opens beside the editor (status, headers, indented JSON, the time).
4. The `{{product}}` request uses the file's variable `@product = Apples`. Send `newProduct` (POST), then the last request: it takes the name from `newProduct`'s response (`{{newProduct.response.body.$.name}}`) and a random quantity.
5. Type `{{nope}}` in a request: it is underlined as undefined, as Visual Studio warns.
6. **Endpoints Explorer** (below the Solution Explorer, collapsed at first): Shop.Api lists the four endpoints of its `Program.cs` (GET and POST on `/api/products`, GET `/api/products/{name}`, GET `/api/prices/{name}`); Shop.Web has none. Click one: its code opens. **Generate Request** (the **+**): a request is appended to `Shop.Api.http` with `@name=string` above it; the host variable is not written again because the environment defines it.

Undo: `git restore src/Shop.Api/Shop.Api.http`.

### The .resx editor

[Resource editor (.resx)](../../../docs/resx-editor.md)

1. Double-click `src/Shop.Web/Resources/Labels.resx`: a table with **Name**, **Neutral value**, a **de** column (*German* under the code) and **Comment**.
2. `SoldOut` has no German value: marked *No value*, counted in the toolbar; **Missing translations only** shows just it. Type `Ausverkauft` into its cell: the entry is added to `Labels.de.resx` ("Also changed, saved with Labels.resx: Labels.de.resx"); Ctrl+S saves both.
3. Rename `Price` to `UnitPrice`: renamed in both files (the Products page, which looks the texts up by name through `Resources/Texts.cs`, then shows `Price` as is). Ctrl+Z undoes in both.
4. **Add Language...** `fr`: `Labels.fr.resx` and a new column.
5. See it in the app: F5 on Shop.Web, `/Products?culture=de`.

### Container publish

[Publish: Container registry](../../../docs/publish.md#container-registry)

1. Right-click **Shop.Api** > **Publish...** > **Target** > **Container registry**.
2. Leave **Registry** empty and tick **Save as a .tar.gz file instead** (`bin/container/`): no Docker, Podman or registry needed, only access to `mcr.microsoft.com` for the base image. **Finish** writes `Properties/PublishProfiles/ContainerProfile.pubxml` in Visual Studio's format.
3. **Publish**: the tab says *Saved* with **Open folder**; `bin/container/shop-api.tar.gz` (`docker load -i` / `podman load -i` reads it as `shop-api:latest`).
4. With a local registry (`podman run -d -p 5000:5000 registry:2`): **New profile**, Registry `localhost:5000`, untick the file option: *Pushed localhost:5000/shop-api:latest* with **Copy image name**.

Undo: delete `Properties/PublishProfiles/` in Shop.Api.

### Blazor WebAssembly: F5 debugs in the browser

[Run & Debug: Blazor WebAssembly](../../../docs/run-and-debug.md#blazor-webassembly)

1. Right-click **Shop.Storefront** > **Set as Startup Project** (it can be one now; before 1.5 its SDK was treated as a library). It has two launch profiles, so it asks which: pick `http`.
2. Set a breakpoint in `AddApples` in `Pages/Cart.razor`.
3. F5: the development server starts with the `http` profile, a Chromium-based browser opens at `http://localhost:5194`. Go to **Cart**, click **Add apples**: the breakpoint hits in VS Code, with the call stack; `items` and `total` are fields of the component: under `this` in Variables, or hover them.
4. Stop: the app and the browser end. Ctrl+F5 runs it without the debugger in your default browser.

With the Open VSX C# extension the workspace settings get `"csharp.wasm.debug.useVSDbg": false` (needed for its debugger). Without a Chromium-based browser: a message, and the app starts without the browser debugger.

### Variable values in the editor

[Run & Debug: Variable values in the editor](../../../docs/run-and-debug.md#variable-values-in-the-editor)

Breakpoint on the `return` in `src/Shop.Api/Catalog/Quote.cs`, start Shop.Api with F5 (Set as Startup Project first), send `GET http://localhost:5280/api/prices/apples?quantity=12` (or the last request of `Shop.Api.http`, which asks for `newProduct`'s name and a random quantity). The ends of the lines show the values of `product`, `quantity`, `net`, `off` and `total` (for 12 apples: 18.00 less 10 %), with both C# extensions; they update after each step. `shinobi.debug.inlineValues: false` turns them off.

### Break on specific exceptions

[Run & Debug: Break on specific exceptions](../../../docs/run-and-debug.md#break-on-specific-exceptions)

Shop.Worker throws a `NullReferenceException` on purpose in `PriceCalculator.Total` (`note.Length`, the warning CS8602).

Needs Microsoft's C# extension (its debugger runs in Microsoft's VS Code): the Open VSX one names the filters **all** and **user-unhandled** and greys out Edit Condition... (see the table in the docs).

1. Run and Debug view > **Breakpoints** > right-click **All Exceptions** > **Edit Condition...** > `System.NullReferenceException`, and tick it.
2. Right-click Shop.Worker > **Debug > Start New Instance**: it stops in `PriceCalculator.cs` at `_ = note.Length;`.
3. Change the condition to `!System.NullReferenceException`: it no longer stops there (it still stops on an unhandled exception).

### The .editorconfig hint

[Code analysis: From Ctrl+.](../../../docs/code-analysis.md#from-ctrl-configure-severity)

1. Open `src/Shop.Core/Orders/Order.cs`, Ctrl+. on `unused` (CS0168) > **Suppress or configure issues** > **Configure CS0168 severity -> Error**. `.editorconfig` appears in this folder and opens with `dotnet_diagnostic.CS0168.severity = error`, not saved yet (the C# extension's edit): Ctrl+S.
2. Once per window: "Configure severity in Ctrl+. works again after the C# language server restarts." with **Restart Language Server**. Without the restart, a second Configure severity writes nothing (the C# extensions' bug); after it, it works.

Undo: delete `.editorconfig`.

### dotnet watch keeps its output when it fails (#66)

[Run & Debug: Hot Reload](../../../docs/run-and-debug.md#hot-reload)

Not in this folder (it would break the C# extension here too): copy it, `cp -r scripts/screenshots/sample /tmp/contoso-watch`, add `/tmp/contoso-watch/global.json` with `{ "sdk": { "version": "9.0.999", "rollForward": "disable" } }` and open `/tmp/contoso-watch` in VS Code. Right-click Shop.Web > **Debug > Start with dotnet watch (Hot Reload)**: the `Shop.Web (watch)` terminal stays open with dotnet's "A compatible .NET SDK was not found" and "dotnet watch exited with code N. Press any key to close the terminal." Before 1.5 the terminal closed and took the reason with it.

Without the `global.json` (in this folder): it runs, a saved edit in `Pages/Index.cshtml` shows after a reload, Ctrl+R in the terminal restarts.

### Code loaded per feature

1. Open a folder without any .NET project (an empty one) and run **Developer: Show Running Extensions**: Shinobi .NET Studio is not listed (it activates on solution and project files, `.http` files and its views only).
2. Create `test.http` with `GET https://example.com` in that folder: the extension starts (the `.http` part only, no Solution Explorer content), and **Send request** shows above the line.
3. In this folder it starts with the solution; Show Running Extensions shows its activation time.

## The older features, briefly

- **Solution Explorer** ([docs](../../../docs/solution-explorer.md)): solution folders `src`, `tests`, `Solution Items`; Dependencies with Packages, Projects, Analyzers (Shop.Core > Analyzers > `Shop.Generators`, `Riok.Mapperly`, `System.Text.Json.SourceGeneration` with the generated files after a build); file nesting (`appsettings.Development.json`, `_Layout.cshtml.css`); Show All Files; drag and drop; rename a file or project; context menus ([reference](../../../docs/context-menus.md)).
- **Build and the Error List** ([docs](../../../docs/error-list.md)): Ctrl+Shift+B; two warnings on purpose (`Order.cs` CS0168, `PriceCalculator.cs` CS8602), shown in the tree too.
- **Run & Debug** ([docs](../../../docs/run-and-debug.md)): Shop.Web is the startup project (status bar `▷ Shop.Web: http`), F5 / Ctrl+F5, launch profiles; **Configure Startup Projects...** with Shop.Api and Shop.Web together makes the Products page work; Start New Instance on Shop.Worker; Attach to Process.
- **Tests** ([docs](../../../docs/tests.md)): three frameworks, `FailsOnPurpose`, Debug Test, code coverage, run settings.
- **NuGet** ([docs](../../../docs/nuget.md)): Manage NuGet Packages on a project or the solution; Convert to Central Package Management (undo with git).
- **Project Properties** ([docs](../../../docs/project-properties.md)), **Configuration Manager** ([docs](../../../docs/configuration-manager.md)), **Publish** to a folder ([docs](../../../docs/publish.md)).
- **Templates** ([docs](../../../docs/templates.md)): Add > New Project... (solution, solution folder), Add > New Item... (project, folder; Ctrl+Shift+A).
- **Sync Namespaces** ([docs](../../../docs/sync-namespaces.md)): `Shop.Core/Pricing/Discounts/*.cs` say `namespace Shop.Core.Pricing`; Sync Namespaces on that folder proposes `Shop.Core.Pricing.Discounts`.
- **Code Cleanup** ([docs](../../../docs/code-cleanup.md)) and the **enhanced refactorings** ([docs](../../../docs/enhanced-refactorings.md)): for example Extract Interface on `ProductCatalog`.
