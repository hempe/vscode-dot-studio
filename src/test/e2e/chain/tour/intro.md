<!-- The tour's introduction: npm run generate:tour puts it at the top of scripts/screenshots/sample/TOUR.md (links are relative to TOUR.md) -->
# A tour of the extension with Contoso

Contoso is a small shop solution with something in it for every feature. Open this folder (`scripts/screenshots/sample`) in VS Code with the extension: from the repository, the launch configuration **Run Extension (Contoso sample)** (or the one in [DEVELOPER.md](../../../DEVELOPER.md)) opens it in an Extension Development Host. Each step says what to do and what should happen; the linked page has the details, the linked image shows it. "As in Visual Studio" is the bar: where it behaves differently from Visual Studio without a reason given in the docs, that is a bug.

The sample is in git: whatever a step changes, `git status` shows it and `git restore` / `git clean` on this folder takes it back (bin, obj and `shop.db` are ignored).

| Project | What it is | Used for |
|---|---|---|
| `src/Shop.Core` | Class library: products, orders, prices; Mapperly and our own source generator | Dependencies > Analyzers, generated code, two compiler warnings on purpose |
| `src/Shop.Generators` | The source generator | Analyzer project references |
| `src/Shop.Api` | Minimal API (`/api/products`, `/api/prices/{name}`), `Shop.Api.http`, `http-client.env.json` | `.http` files, Endpoints Explorer, Aspire, container publish, inline values |
| `src/Shop.Web` | Razor Pages with Entity Framework Core (SQLite, `Customer`, one migration), `Resources/Labels.resx` + `Labels.de.resx`, a Products page that reads Shop.Api over HTTP | Entity Framework, Scaffolding, the `.resx` editor, Aspire service discovery, F5 |
| `src/Shop.Storefront` | Standalone Blazor WebAssembly app | Blazor debugging in the browser |
| `src/Shop.Worker` | Worker service that would log a price every 5 s: `PriceCalculator.Total` throws on purpose (see [Run & Debug: Break on specific exceptions](../../../docs/run-and-debug.md#break-on-specific-exceptions)), so it stops at the first one | Start New Instance, Attach, exceptions |
| `tests/*` | xUnit v3 (Microsoft.Testing.Platform), xUnit 2 and NUnit (VSTest); `FailsOnPurpose` fails, `PriceCalculatorTests` errors (the same on-purpose exception) | Test Explorer |
| `.config/dotnet-tools.json` | Tool manifest with `dotnet-ef` 10.0.13 | Manage .NET Tools, Entity Framework |

