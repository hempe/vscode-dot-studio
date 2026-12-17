# .NET Aspire probe (1.5 item 2, "check first"), 2026-12-17

Measured, nothing built. Branch `probe/aspire` (from `origin/1.5`), probe `scripts/spikes/playwright/probe-aspire-f5.mjs`.

## Verdict

- **Already fine (docs only):** the Solution Explorer shows an Aspire solution correctly. The AppHost can be the startup project and its launch profiles are offered. F5 and Ctrl+F5 start the AppHost with both C# extensions, a breakpoint in `AppHost.cs` is hit, the dashboard comes up and its login URL (with the token) is in the Debug Console, and Stop ends the AppHost, DCP and all services in 5–11 s.
- **Gap 1 (S):** the browser opens the dashboard **without the token** (`https://localhost:17245/`). That is the dashboard's login page, which asks for the token. Our `serverReadyAction` matches the first "Now listening on:", which is the dashboard's own address.
- **Gap 2, the big one:** with our plain `coreclr` launch, **breakpoints in the services (ApiService, Web) are never hit**, with either C# extension. DCP starts the services as its own child processes, and no debugger attaches to them.
  - With Microsoft's C# extension, **Microsoft's Aspire extension** (`microsoft-aspire.aspire-vscode`, MIT, no C# Dev Kit needed) fixes it. With its `aspire` launch configuration, the breakpoint in ApiService was hit, each service gets its own debug session, Stop ends everything in 1 s, and Ctrl+F5 works.
  - With the **Open VSX C# extension** (netcoredbg), nothing exists that debugs the services. The Aspire extension asks for the extension ID `ms-dotnettools.csharp`, and with `muhammad-sammy.csharp` it runs everything without a debugger: not even the AppHost's breakpoint is hit. Its Open VSX listing is also stale: 1.0.2 from January 2026, against 1.26.0 on the Marketplace.
- **Gap 3 (S):** the Aspire 17 AppHost **does not build without the Aspire CLI** on PATH. It fails with error ASPIRE009 ("configured to use the Aspire CLI bundle, but the bundle could not be resolved"). A team member without `aspire` installed gets a build error from F5 and no hint what to install.
- **"Add Aspire Orchestrator Support" can be reproduced** with `dotnet new aspire-apphost` + `dotnet new aspire-servicedefaults` + `dotnet sln add` + a project reference + three code edits. The result builds, and the AppHost starts the web app (checked on the CLI). `aspire init --non-interactive` is not a substitute: it only creates an empty AppHost and does not add it to the solution.

**Recommended scope for 1.5 item 2 (S-M overall, as estimated):** the dashboard link (S), the missing-CLI hint (S), F5 through the Aspire extension when Microsoft's C# extension is installed (S-M), docs (S). **Add Aspire Orchestrator Support (M)** comes next if there is room. Otherwise it moves to 1.7. **Service debugging with the Open VSX C# extension (L)** goes to the roadmap's "On request": either our own implementation of DCP's IDE protocol, or an upstream request to the Aspire extension to accept `muhammad-sammy.csharp`. Details are under "Recommended scope".

## Setup

- .NET SDK 10.0.114 (8.0.133 also installed), Linux (Manjaro), Xvfb `:98`.
- Aspire templates `Aspire.ProjectTemplates` **17.0.2**, installed into a throwaway `DOTNET_CLI_HOME=/tmp/aspire-probe/dotnethome`. The user's own template cache was not touched.
- Aspire CLI 17.0.2 as a dotnet tool in `/tmp/aspire-probe/cli` (`dotnet tool install Aspire.Cli --tool-path ...`), put first on PATH for the probe.
- `dotnet new aspire-starter -n AspireShop` gives `AspireShop.sln` with AppHost, ServiceDefaults, ApiService and Web.
  - Aspire 17's AppHost is a plain `Microsoft.NET.Sdk` project with `OutputType Exe` and the packages `Aspire.Hosting.AppHost` and `Aspire.Hosting.Dotnet`. It no longer uses the `Aspire.AppHost.Sdk` SDK.
  - It registers the services **by path**: `builder.AddDotnetProject("apiservice", "../AspireShop.ApiService/AspireShop.ApiService.csproj")`. There is no `ProjectReference` and no `Projects.X` class.
- A plain web app for "Add orchestration": `dotnet new webapp` in `WebOnly.slnx`.
- VS Code variants:
  - **ms**: Microsoft's VS Code 1.150.0 with `ms-dotnettools.csharp` 11.10.7 (vsdbg).
  - **openvsx**: Code - OSS with `muhammad-sammy.csharp` 11.10.5 (netcoredbg).
  - **msaspire** / **ovsxaspire**: the same two with `microsoft-aspire.aspire-vscode` 1.26.0 added. All extensions were installed into `/tmp` folders, not the user's.
- Run: `unset WAYLAND_DISPLAY; HEAVY_TIMEOUT=20m ~/.heavy.sh xvfb-run -n 98 -s '-screen 0 1600x1000x24' node probe-aspire-f5.mjs` with `CSHARP=ms|open-vsx`, `CODE_EXECUTABLE` for Microsoft's VS Code, and `ASPIRE_EXT=<dir>` for the Aspire variants (see the probe's header).
- No containers: the starter template needs none. `docker ps` was empty before and after.

## 1. Solution Explorer

Same in all four variants:

```
PASS  the tree shows AspireShop.AppHost / .ServiceDefaults / .ApiService / .Web
      startup project before any choice: "Set Startup Project"
PASS  Set as Startup Project is offered on the AppHost
PASS  Set as Startup Project is not offered on ServiceDefaults
      ApiService offers Set as Startup Project: true
      profiles offered: ["https https://localhost:17245;http://localhost:15287","http http://localhost:15287"]
PASS  the startup project is "AspireShop.AppHost: https"
```

- The AppHost counts as startable through its `OutputType Exe` (`src/parsers/projectKind.ts`). The `Aspire.AppHost.Sdk` entry in `EXECUTABLE_SDKS` only covers older AppHosts (Aspire 8/9), which use that SDK.
- ApiService and Web are startable too, which is correct: Visual Studio allows it as well.
- The AppHost's menu is the normal project menu. There is nothing Aspire-specific (Visual Studio has none on the AppHost either, apart from "Add > Aspire Orchestrator Support" on the services).
- No automatic startup project: Visual Studio's template makes the AppHost the startup project. Ours stays "Set Startup Project" until the user picks one. This is how every other solution behaves today too, so it is a candidate improvement (S), not a regression: if the solution has an AppHost and no startup project is chosen yet, propose the AppHost.

The `.vscode/launch.json` written by Set as Startup Project:

```json
{ "name": "Startup", "type": "coreclr", "request": "launch",
  "program": "${workspaceFolder}/AspireShop.AppHost/bin/Debug/net10.0/AspireShop.AppHost.dll",
  "launchSettingsProfile": "https", "cwd": "${workspaceFolder}/AspireShop.AppHost",
  "console": "internalConsole", "stopAtEntry": false, "preLaunchTask": "StartupPreBuild",
  "serverReadyAction": { "action": "openExternally", "pattern": "\\bNow listening on:\\s+(https?://\\S+)", "uriFormat": "%s" } }
```

## 2. F5 / Ctrl+F5 on the AppHost

### Our "Startup" (coreclr), Microsoft's C# extension (`run-ms.log`)

```
      5 s to the first stop: {"paused":true,"file":"AppHost.cs","cursorLine":4,"callStack":["Main Thread PAUSED ON BREAKPOINT",...]}
PASS  the debugger stops at the breakpoint in AppHost.cs
PASS  the Debug Console shows the dashboard's login URL with its token
      GET https://localhost:17245/login?t=0e58bf70... -> 302
PASS  ApiService runs (started by DCP)
      ApiService 317499 listens on [21592]; its parent: 316952 .../aspire.cli/.../dcp ...
      opened externally (serverReadyAction / launchBrowser): ["https://localhost:17245/"]
      call stack (sessions) while running: ["Thread #316829 RUNNING", ...]      <- one session: the AppHost
FAIL  the debugger stops at the breakpoint in ApiService's Program.cs (a child process of the AppHost)
      GET /weatherforecast -> 200
      11 s until the processes were gone; left: []
PASS  Stop ends the AppHost, DCP and the services (within 60 s)
PASS  Ctrl+F5: the dashboard's login URL shows
PASS  Ctrl+F5: ApiService runs
      Ctrl+F5 stop: 5 s until gone; left: []
```

### Our "Startup" (coreclr), Open VSX C# extension (`run-openvsx.log`)

The same picture. The AppHost breakpoint is hit after 6 s, the dashboard URL with the token shows, and the browser gets `https://localhost:17245/` without the token. **The ApiService breakpoint is not hit.** Stop clears everything in 10 s. Ctrl+F5 works (our `dotnet-run` adapter) and its Stop clears in 12 s.

### Microsoft's Aspire extension + Microsoft's C# extension (`run-msaspire.log`)

The configuration added beside ours is `{ "type": "aspire", "request": "launch", "name": "Aspire AppHost", "program": "${workspaceFolder}/AspireShop.AppHost/AspireShop.AppHost.csproj" }`.

```
      5 s to the first stop: {"paused":true,"file":"AppHost.cs","callStack":["Aspire AppHost Running","Debug .NET: AspireShop.AppHost.csproj Paused On Breakpoint",...]}
PASS  the debugger stops at the breakpoint in AppHost.cs
PASS  the Debug Console shows the dashboard's login URL with its token
      processes: "aspire run --start-debug-session --nologo --apphost .../AspireShop.AppHost.csproj", ...
      ApiService 383690 ...; its parent: 369260 .../ms-dotnettools.csharp-11.10.7-linux-x64/.debugger/vsdbg...   <- started by the debugger
      opened externally: []                                   <- the Aspire extension opens no browser by default
      after GET /weatherforecast: {"paused":true,"file":"Program.cs","callStack":[..., "AspireShop.ApiService.dll!Program.<Main>$.AnonymousMethod__1() Line 28 Program.cs 28:5", ..., "Debug .NET: AspireShop.ApiService.csproj Paused On Breakpoint","Aspire AppHost Running"]}
PASS  the debugger stops at the breakpoint in ApiService's Program.cs (a child process of the AppHost)
      1 s until the processes were gone
PASS  Ctrl+F5: ... ApiService runs; Ctrl+F5 call stack: ["Aspire AppHost Running","Run .NET: AspireShop.AppHost.csproj Running"]; stop: 5 s
```

19 of 19 checks passed. How it works:

- The extension starts `aspire run --start-debug-session`.
- DCP then hands the project resources to the IDE over its "IDE execution" protocol. It sets `DEBUG_SESSION_PORT`, `DEBUG_SESSION_TOKEN` and `DEBUG_SESSION_SERVER_CERTIFICATE`, and calls `PUT /run_session` with `project_path` and `launch_profile` (spec: `microsoft/aspire` `docs/specs/IDE-execution.md`).
- The extension starts each service as its own `coreclr` debug session.
- C# Dev Kit is **not** needed: it was not installed.

### Microsoft's Aspire extension + Open VSX C# extension (`run-ovsxaspire.log`)

```
      310 s to the first stop: {"paused":false,"callStack":[]}
FAIL  the debugger stops at the breakpoint in AppHost.cs
      processes: "aspire run --start-debug-session ...", "dotnet run --no-build --project .../AspireShop.AppHost.csproj ..."
      ApiService ...; its parent: .../dcp                       <- DCP ran it, no debugger
FAIL  the debugger stops at the breakpoint in ApiService's Program.cs
PASS  Stop (10 s), Ctrl+F5 (5 s)
```

Without `ms-dotnettools.csharp`, the extension does not advertise the `project` launch type (in its `dist/extension.js`: `p()&&(n.push("project"),...)` with `p = () => extensions.getExtension("ms-dotnettools.csharp")`). Everything then runs through `dotnet run` without any debugger: it is a run, not a debug session.

### Outside VS Code (for comparison)

- `dotnet run --project AspireShop.AppHost` hands the run to the Aspire CLI (the "CLI run hook" in `Aspire.Hosting.AppHost.targets`). It prints `Dashboard: https://localhost:17245/login?t=...`.
- Starting `bin/Debug/net10.0/AspireShop.AppHost` directly, which is what our coreclr launch does, also works. The build stamps the paths of DCP and the dashboard into the assembly. It logs `Login to the dashboard at https://localhost:17245/login?t=...`.
- After SIGINT to the AppHost, DCP and the services lingered a few seconds and were gone within ~15 s.
- **The "http" profile does not start:** `The 'applicationUrl' setting must be an https address unless the 'ASPIRE_ALLOW_UNSECURED_TRANSPORT' environment variable is set to true`. Both the starter template's and `aspire-apphost`'s "http" profiles lack that variable. Visual Studio shows the same error. This is a docs note, not ours to fix.
- **ASPIRE009 without the CLI:** `dotnet build AspireShop.sln` without `aspire` on PATH fails: *"AspireShop.AppHost is configured to use the Aspire CLI bundle, but the bundle could not be resolved. New features require the Aspire CLI to be installed... Install the Aspire CLI from https://get.aspire.dev ..."*. It cannot be turned off for C# AppHosts (ASPIRE013).

### Side effects on the machine

On its first run the Aspire CLI "trusts" the HTTPS development certificate. It printed `PartiallyFailedToTrustTheCertificate`. In doing so it:

- added the existing dev certificate (`7411313A…`, created 2026-02-24) to `~/.dotnet/corefx/cryptography/x509stores/root/`, a new folder
- wrote it into `~/.pki/nssdb/cert9.db`

These are user-level trust stores and the certificate is the user's own, so I left them. To undo: `dotnet dev-certs https --clean` would remove the certificate entirely, so instead delete `~/.dotnet/corefx/cryptography/x509stores/root/7411313AD4DAEB786905918E35543E1FF706C084.pfx` and run `certutil -d sql:$HOME/.pki/nssdb -D -n <nickname>`.

`~/.aspire` and `~/.cache/dcp` were created by this probe and have been removed. All processes this probe started were ended, and Xvfb `:98` is free.

## 3. Visual Studio's "Add > Aspire Orchestrator Support"

What it does, from the Microsoft Learn "Azure development with Visual Studio" page, the eShopLite Build 2024 lab and a third-party migration write-up:

- It is on the context menu of an ASP.NET Core (or, since 17.13, Azure Functions) project: **Add > .NET Aspire Orchestrator Support**. The same is offered as a checkbox when creating a project.
- It adds an **AppHost** project and a **ServiceDefaults** project to the solution, unless they are already there. Run on a second project, it warns that the solution already has Aspire support and reuses the AppHost.
- It adds the project to the AppHost: in the older template, a `ProjectReference` from the AppHost plus `builder.AddProject<Projects.X>("x")`.
- It adds a reference from the project to ServiceDefaults.
- In the project's `Program.cs` it adds `builder.AddServiceDefaults();` and `app.MapDefaultEndpoints();`.
- It makes the **AppHost the solution's startup project**.

Reproduced with the CLI on `WebOnly.slnx` (`/tmp/aspire-probe/addorch`):

```bash
dotnet new aspire-apphost -n WebOnly.AppHost -o WebOnly.AppHost
dotnet new aspire-servicedefaults -n WebOnly.ServiceDefaults -o WebOnly.ServiceDefaults
dotnet sln WebOnly.slnx add WebOnly.AppHost/WebOnly.AppHost.csproj WebOnly.ServiceDefaults/WebOnly.ServiceDefaults.csproj
dotnet add WebOnly/WebOnly.csproj reference WebOnly.ServiceDefaults/WebOnly.ServiceDefaults.csproj
# AppHost.cs, after CreateBuilder:  builder.AddDotnetProject("webonly", "../WebOnly/WebOnly.csproj");
# WebOnly/Program.cs: builder.AddServiceDefaults(); after CreateBuilder, app.MapDefaultEndpoints(); before app.Run();
dotnet build WebOnly.slnx                      # 0 errors, 0 warnings
cd WebOnly.AppHost && dotnet run --launch-profile https
#   Dashboard:  https://localhost:17177/login?t=...   and DCP started /tmp/aspire-probe/addorch/WebOnly/bin/Debug/net10.0/WebOnly
```

So yes, `dotnet new` + references + text edits reproduce it. Points for the build:

- **Templates:** the Aspire templates are not part of the SDK. When `dotnet new list aspire-apphost` finds nothing, offer `dotnet new install Aspire.ProjectTemplates`. In Visual Studio the Aspire SDK comes with the workload, so VS users never see this step.
- **The AppHost's form depends on the Aspire version:**
  - Aspire 17 (`Aspire.Hosting.Dotnet`): `AddDotnetProject("name", "../X/X.csproj")`, no ProjectReference.
  - Aspire 8–13 (`Aspire.AppHost.Sdk`): `ProjectReference` + `AddProject<Projects.X>("name")`.
  - Read the AppHost's project file to choose. Only the newest form needs to be written for a new AppHost.
- **The `Program.cs` edits** are only safe for the common top-level form: `var builder = WebApplication.CreateBuilder(args);` … `app.Run();`. Anything else (a `Startup` class, `Host.CreateDefaultBuilder`, a worker) gets the references but not the edits, plus a message naming the two lines to add. Visual Studio does the same for code it cannot place.
- **The resource name** is the project name in lower case (VS uses that too). If the name is already used in `AppHost.cs`, add a number.
- **`aspire init`** (Aspire CLI) is not a substitute. Non-interactive, it only created `WebOnly.AppHost/` with an empty `AppHost.cs`: not added to the slnx, no ServiceDefaults, no registration. Its help says the remaining wiring is left to an AI agent "skill".

## 4. Visual Studio parity: what is missing, sizes, who covers what

| VS behaviour | Today | To build | Size |
|---|---|---|---|
| AppHost is startable, profiles listed | works | – | – |
| AppHost becomes the startup project when a solution has one | stays "Set Startup Project" | propose the AppHost (as for any solution without a startup project) | S |
| F5 builds and starts the AppHost, dashboard comes up | works (both C# extensions) | – | – |
| Browser opens the dashboard logged in | opens `https://localhost:17245/` without the token (login page) | AppHost: `serverReadyAction.pattern` `Login to the dashboard at (https?://\S+)`, or a "Open Dashboard" notification with the URL | S |
| Breakpoints in the services (VS attaches to every project resource) | not hit (both C# extensions) | Microsoft's C# extension: F5 on an AppHost uses the Aspire extension's `aspire` configuration when it is installed, otherwise suggest it once | S-M |
| (same, Open VSX C# extension) | not hit; the Aspire extension does not help | either implement DCP's IDE protocol ourselves (run-session server: `PUT/DELETE /run_session`, WebSocket notifications, `/info`; start each project as a `coreclr` session with our build and profile code), or ask/PR upstream that the Aspire extension accepts `muhammad-sammy.csharp` | L (own) / S (upstream request) |
| Ctrl+F5 | works (both) | – | – |
| Stop ends everything | works (5–12 s; 1 s with the Aspire extension) | – | – |
| Missing Aspire CLI | ASPIRE009 build error, no hint | for an AppHost without `aspire` on PATH: a message with the install command and a link (`dotnet tool install -g Aspire.Cli` or get.aspire.dev) | S |
| Add > Aspire Orchestrator Support | none | the steps of section 3 as a project menu entry | M |
| New Project: Aspire templates | Add New Project lists installed `dotnet new` templates; the Aspire ones appear after `dotnet new install Aspire.ProjectTemplates` (not checked in the UI here) | docs | S |
| Resource view, logs, restart of single resources | dashboard (browser) | covered by the dashboard and the Aspire extension's own view; not ours | – |

What others already cover:

- **Aspire CLI** (`aspire run`): run, dashboard link in the terminal, `aspire logs/describe/stop`. It does not debug services by itself: `--start-debug-session` needs an IDE that serves the run-session protocol.
- **Aspire extension** (`microsoft-aspire.aspire-vscode`, Marketplace 1.26.0, MIT): F5 with debugging of all .NET services (verified), its own Aspire view (resources, restart, logs, attach), "Open Dashboard", "Add an integration", "New Aspire project", "Initialize Aspire in an existing codebase" (= `aspire init`). It needs Microsoft's C# extension for .NET debugging and **does not need C# Dev Kit** (verified). Its Open VSX listing is stale (1.0.2, 2026-01).
- **C# Dev Kit**: not needed for any of this. It is not usable in VSCodium anyway (licence).

## Recommended scope for 1.5 item 2

In order, each through the ship gate (Playwright on Linux and Windows, docs, zh-cn):

1. **Dashboard link (S).**
   - Recognise an AppHost: `IsAspireHost` set, the `Aspire.Hosting.AppHost` package, or the `Aspire.AppHost.Sdk` SDK.
   - For an AppHost, the "Startup" configuration's `serverReadyAction` matches `Login to the dashboard at (https?://\S+)`, so F5 and Ctrl+F5 open the dashboard logged in, with both C# extensions.
   - Check: `probe-aspire-f5.mjs` turned into `check-aspire.mjs` (the fake `xdg-open` already logs the URL).
2. **Missing Aspire CLI (S).** On Set as Startup Project / F5 for an AppHost with `aspire` not on PATH (and no `AspireCliPath`), show one message: what is missing, the install command, a link to get.aspire.dev. ASPIRE009 in the build output stays as it is.
3. **F5 through the Aspire extension (S-M).**
   - When `microsoft-aspire.aspire-vscode` and `ms-dotnettools.csharp` are installed, Set as Startup Project on an AppHost writes `{"type":"aspire","request":"launch","program":"<AppHost.csproj>","launchProfile":"<profile>"}` as "Startup", instead of `coreclr`.
   - The status bar, profile pick and compound handling stay ours. `readStartupBuild` must accept the `aspire` type.
   - With only Microsoft's C# extension, show a one-time hint "Install the Aspire extension to debug the services".
   - With the Open VSX extension, no hint about the Aspire extension (it would not help). Instead a docs note that service breakpoints need Microsoft's C# extension + the Aspire extension, or attaching by hand (Debug > Attach to Process, which we have).
   - Also check: does `dashboardBrowser` in the `aspire` configuration open the dashboard, since the extension opens none by default?
4. **Docs (S):** an "Aspire" section in `docs/run-and-debug.md`:
   - the AppHost as startup project
   - the CLI requirement
   - the https profile (the http one needs `ASPIRE_ALLOW_UNSECURED_TRANSPORT`)
   - service debugging per C# extension
   - templates via `dotnet new install Aspire.ProjectTemplates`
   - the README feature line.
5. **Add > Aspire Orchestrator Support (M)**, if 1.5 has room, else 1.7. A project menu entry on web/worker projects with the steps of section 3:
   - templates offered for install
   - Aspire-version-aware AppHost registration
   - `Program.cs` edits only for the top-level form
   - the AppHost made the startup project.
6. **On request (roadmap):** service debugging with the Open VSX C# extension. First an issue/PR on `microsoft/aspire` asking the extension to accept `muhammad-sammy.csharp` as the C# debugger provider (S for us). Our own DCP IDE-protocol server (L) only if someone asks and upstream says no.

Not worth building: a resource view or per-resource restart. The dashboard and the Aspire extension cover them, and we follow the "skip low-value VS features" rule.

## Files

- Probe: `scripts/spikes/playwright/probe-aspire-f5.mjs` (variants via `CSHARP`, `ASPIRE_EXT`, `ASPIRE_CLI`, `SOLUTION`, `EXT_MS`).
- Logs (local, `/tmp/aspire-probe/`): `run-ms.log`, `run-openvsx.log`, `run-msaspire.log`, `run-ovsxaspire.log`, `dotnet-run.log`, `direct-run.log`, `addorch-run.log`. Solutions: `src/AspireShop`, `src/WebOnly`, `addorch`, `init`. The Aspire CLI, templates and extensions are also there for reruns. Delete with `rm -rf /tmp/aspire-probe`.
