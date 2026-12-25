# .NET Tools

.NET tools are NuGet packages of type DotnetTool that add commands to `dotnet`: `dotnet ef`, `dotnet csharpier`, `dotnet-svcutil`.

A repository declares the tools it needs in its **tool manifest** (`.config/dotnet-tools.json`, or `dotnet-tools.json` at the root, which `dotnet new tool-manifest` writes with the .NET 10 SDK). Everyone who clones it runs `dotnet tool restore` and gets the same versions.

The **.NET Tools** tab shows that manifest, and the tools you installed for yourself (`dotnet tool install -g`), the way the NuGet Package Manager shows packages.

Visual Studio has no window for .NET tools (you use `dotnet tool` in a terminal); this tab is the NuGet manager's lists and details for them.

## Open it

From the solution or the command palette:

- Right-click the **solution** > **Manage .NET Tools...** (next to Manage NuGet Packages...)
- Command palette: **.NET: Manage .NET Tools...**

## The tab

Above the tabs:

- **With a tool manifest:** the manifest the solution uses (click it to open the file).
- **Without one:** that the repository has no .NET tools yet, and the folder where installing a tool for the repository creates the manifest (the workspace folder of the solution).

When the manifest lists tools that are not restored on this machine, they are named there with a **Restore Tools** button.

| Tab | What it shows |
|---|---|
| **Browse** | NuGet packages of type DotnetTool only, from **All** sources or the one picked in **Package source** (your `NuGet.Config`, private feeds with their credentials, as in the NuGet manager). It opens with the most downloaded tools; type a name and press Enter to search. A tool you have shows "Installed: repository 8.0.0, global 9.0.1" |
| **Installed** | Two sections, as the NuGet manager has Top-level and Transitive packages: **Repository tools (tool manifest)**, from the manifest (marked **not restored** when this machine does not have them yet), and **Global tools (for me only)**, with the installed version. A tool can be in both. Without a manifest the first section is empty and your global tools still show below it |
| **Updates** | The installed tools with a newer version (stable ones, or prereleases too with **Include prerelease**), each scope on its own |

**Filter** (Installed, Updates) narrows the list by id, description or author; **Refresh** reads the feeds and the lists again.

### The details of a tool

The details show:

- where it is installed and in which version;
- **Install for:** **Repository (tool manifest)** or **Global (for me only)**;
- the **Version**;
- the **Commands** the tool provides, as you type them: a local tool's with `dotnet` before it (`dotnet csharpier`), a `dotnet-x` command as `dotnet x` (`dotnet ef`), a global tool's as is (`csharpier`).

For a version you have not installed, the commands are read from the package itself (its `DotnetToolSettings.xml`); that downloads the package from the source once.

Below them, as in the NuGet manager: **Package Details** (description, authors, license, versions) and the **README** (from nuget.org, when nuget.org is one of your sources).

![The .NET Tools tab on Installed, filtered to dotnet-ef: Repository tools (tool manifest) lists dotnet-ef 10.0.13; its details say "Installed for the repository: 10.0.13", Install for: Repository (tool manifest) or Global (for me only), and the command it provides, dotnet ef](images/dotnet-tools.png)

## Install, update, uninstall

Each button runs a `dotnet tool` command:

| Button | Runs (in the solution's folder) |
|---|---|
| **Install**, for the repository | `dotnet new tool-manifest` in the repository's folder when there is no manifest yet, then `dotnet tool install <id> --version <v>`: the tool is added to the manifest, so commit `dotnet-tools.json` |
| **Install**, global | `dotnet tool install <id> -g --version <v>` |
| **Update** | `dotnet tool update <id> [-g] --version <v>`; to an older version, `dotnet tool uninstall` and `dotnet tool install` (the .NET 8 SDK has no `--allow-downgrade`) |
| **Uninstall** | `dotnet tool uninstall <id> [-g]`: for the repository it is removed from the manifest |

The commands run with a progress notification. Their output goes to the output **Shinobi .NET Studio: .NET Tools**, and a failure says so with a **Show Output** button.

Install, update and restore wait for the feed: their notification has **Cancel**, which stops `dotnet` (a feed that accepts and never answers would hold it for minutes). A cancelled update keeps the old version.

The lists are read again afterwards, and also when `dotnet-tools.json` changes (edited by hand, or `dotnet tool` in a terminal).

## After a clone: Restore Tools

When a solution opens and its tool manifest lists tools this machine does not have (a fresh clone, or a teammate added one), one message names them and offers **Restore Tools** (`dotnet tool restore`). It asks once per session.

**.NET: Restore Tools** in the command palette does the same at any time. The NuGet restore of a build does not restore tools.

A tool counts as restored when the CLI's tool cache knows that version (`~/.dotnet/toolResolverCache`, under `DOTNET_CLI_HOME` when that is set) or its package is in the NuGet packages folder (`NUGET_PACKAGES`, else `~/.nuget/packages`; a `globalPackagesFolder` set in `NuGet.Config` is not read).

## Features that need a tool

[Entity Framework](entity-framework.md) (`dotnet-ef`) and [WCF service references](connected-services.md) (`dotnet-svcutil`) get their tool the same way:

1. A tool that is there is used.
2. One the manifest lists but this machine has not restored is restored.
3. Else you are asked to install it **for this repository** (into the manifest, so the team gets the same version) or **globally**, and the command goes on.

The [Aspire CLI](run-and-debug.md#net-aspire) (`Aspire.Cli`) is offered globally only: an AppHost's build looks for `aspire` on PATH, where a tool of the manifest is not.

## What it needs

The SDK, and for Browse a searchable feed:

- The .NET SDK 8.0 or later (`dotnet tool list --format json` is used where the SDK has it, the table of the .NET 8 SDK otherwise)
- For Browse: a package source with a NuGet V3 search (nuget.org, Azure DevOps Artifacts, GitHub Packages...); folder sources are not searched
