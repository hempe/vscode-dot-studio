# NuGet

Visual Studio's NuGet Package Manager, in an editor tab.

- Right-click a **project** (or its Dependencies / Packages node) > **Manage NuGet Packages...**: packages of that project.
- Right-click the **solution** > **Manage NuGet Packages...**: packages of all projects, with the Consolidate tab.
- Right-click a **package** under Dependencies > Packages > **Update...**: the project's manager on the Updates tab with that package selected (on Installed when it has no update), as in Visual Studio. A manager that is already open goes to the package.
- .NET tools (`dotnet ef`, `dotnet csharpier`) have their own tab with the same lists: right-click the solution > **Manage .NET Tools...**, see [.NET Tools](dotnet-tools.md).

## Tabs

| Tab | |
|---|---|
| **Browse** | Search the package feeds; pick a version and the projects, then Install |
| **Installed** | **Top-level packages** the projects reference, and a collapsible **Transitive packages** section: packages they only get through other packages, each marked "Transitive, in N projects" (hover a project's version in its details to see what brings it in) |
| **Updates** | Packages with newer versions; update one, or check several and **Update Selected** |
| **Consolidate** | (solution only) Packages used in different versions across projects, to bring them to one version |

**Package source** is a dropdown like Visual Studio's (Installed, Updates and Consolidate share one choice; Browse has its own): **All** (the enabled sources of your `NuGet.Config`) or one source by name, for example `nuget.org` or a private feed. On Browse, choosing one searches again; a source that cannot be reached shows "Search failed: ..." with the reason above the tabs (with **All**, the sources that answer still list their packages). On **Installed** every package stays listed, as in Visual Studio: the newest version in the list and the versions in the details are the chosen feed's (a package that feed does not have offers only its installed version). On **Updates** it lists the packages that feed has a newer version of, with that feed's newest version, as Visual Studio does (under **All**, the newest version of the first source in order that has the package), and Update Selected updates them to it; on **Consolidate** it filters the list to the packages that feed has. A package on two sources shows under each of them, and once under **All**; with Package Source Mapping only the sources the mapping gives the package to count. The manager asks each source once per package (the answers are cached until Refresh). A slow or unreachable feed (VPN off) does not hold up the details: they come from the first source in order that has the package, after at most half a second's wait for the sources before it; a feed that answers later is added to the open manager when it answers (its versions in the Package source dropdown, without a Refresh). So you can select all the updates of your own feed and update just those; Select all only ticks what is shown. Update Selected keeps what you ticked: a package that a filter (the search text or the source) hides stays ticked, is counted on the button (**Update Selected (5)**) and is updated too; only you untick it (or the update does). The same holds for Consolidate. **Refresh** (the button right of Include prerelease, on every tab) drops the cached answers of the feeds and reads the lists again, and searches again in Browse: use it after publishing a package or when a feed was unreachable. **Include prerelease** adds prerelease versions. The details pane shows the description, the versions, the package's authors, tags, project URL and license, and its README; unlike Visual Studio's, it does not list the package's dependencies.

**Block updates:** right-click a package in **Installed** or **Updates** > **Block Updates** writes its version as an exact version, `Version="[4.1.0]"`, where the version is: the project file, or `Directory.Packages.props` under [Central Package Management](#central-package-management) (asked first when that central version applies to several projects, naming them), a `VersionOverride` or a `GlobalPackageReference`; a project that writes a version per target framework (each `PackageReference` in an `ItemGroup` with a `Condition`) gets each of them made exact, `[8.0.0]` and `[8.1.0]`. The package gets a lock, Updates no longer offers it and **Update Selected** skips it; in the solution's manager a project that writes it plainly is still updated. **Allow Updates** (on a blocked package) writes the plain version back, `4.1.0`. Afterwards the solution is restored. Visual Studio has no button for it, but this is what it reads: its Updates tab offers no update for an exact version, so the block is in the repository and holds for the whole team, in Visual Studio too, and `dotnet restore` keeps the package at that version. A version written as a range with an upper bound, such as `[4.0,5.0)`, is not blocked but kept inside the range, as in Visual Studio: Updates and Update Selected offer only the newest version inside it (nothing when none is newer), and the details name the range. An update inside the range writes the plain new version, which replaces the range (`[13.0.1,13.0.3)` becomes `13.0.2`), as in Visual Studio; write the range again, or Block Updates, to keep a limit. The version list in the details offers only the versions the range allows. A central version written as a property (`$(SerilogVersion)`) is blocked where the property is defined, with the same question as an update (see [What Install, Update and Uninstall change](#what-install-update-and-uninstall-change)).

![Shop.Web's NuGet manager on Installed: the right-click menu of Microsoft.EntityFrameworkCore.Design (10.0.13 installed, 11.0.1 available) with Block Updates](images/nuget-block-updates.png)

**Install or Update:** as in Visual Studio, the button next to **Version** says **Update** when every selected project already has the package (on any tab; for a newer or an older version), and is greyed out while the version they have is the one selected; otherwise it says **Install**, and installs into the selected projects that don't have that version yet. **Uninstall** is below it: it removes the package from the selected projects that have it, and is greyed out while none of them has it (a package on Browse that the project doesn't reference).

**Transitive packages:** Install makes one a direct reference, e.g. to pin a newer version with a security fix; they have no Uninstall, since only the package that brings them in can be removed. Solution Explorer: [Dependencies > Packages](solution-explorer.md#dependencies) shows the same tree under each package.

## In project files

When you edit a project file (`.csproj`, `.vbproj`, `.fsproj`), `Directory.Build.props`, `Directory.Build.targets` or `Directory.Packages.props` by hand, the packages in it get help from the same package sources the manager uses (your `NuGet.Config`, private feeds with their credentials, the same cache):

- **Completion:** inside `Include="..."` (or `Update="..."`) of a `PackageReference`, `PackageVersion` or `GlobalPackageReference`, type two letters for matching package ids; inside `Version="..."`, `VersionOverride="..."` or a `<Version>` element, the versions of that package, newest first. Prerelease versions are listed when what you typed has a `-` or `shinobi.nuget.includePrerelease` is on.
- **Outdated versions are underlined** with a yellow wavy line when the package has a newer stable version: the same answer as the tree's "4.3.0 available". It is an underline only, not a warning: nothing goes to the Problems panel or the [Error List](error-list.md). Versions that are not plain numbers (a range such as `[1.0,2.0)`, a property such as `$(SerilogVersion)`, a wildcard) are not compared.
- **Hover** on a package id or version: "Serilog 4.1.0 — 4.3.0 available", the package's description and **Open in NuGet Package Manager**. With [Central Package Management](#central-package-management), a `PackageReference` without a version shows the version `Directory.Packages.props` gives it.
- **Quick fix** (Ctrl+. on an underlined version): **Update Serilog in NuGet Package Manager...** opens the manager at the package on the Updates tab (the project's manager for a project file, the solution's for a `Directory.*` file). **Update to 4.3.0** changes the text directly, offered only where that is plainly right: one `Version` attribute, no `Condition` on the reference or its `ItemGroup`, and not a project's `PackageReference` under Central Package Management (there the version belongs in `Directory.Packages.props`, whose `PackageVersion` entries get the same quick fix).

With `shinobi.nuget.checkForUpdates` off, nothing is underlined and the hover has no newer version (and asks no feed); completion still asks the feeds as you type.

![NuGet in a project file: Serilog 4.1.0 underlined, its hover with the newer version, Ctrl+Space lists the versions inside Version="", Ctrl+. > Update Serilog in NuGet Package Manager... opens Shop.Core's manager on Updates](images/nuget-in-project-files.gif)

## Package sources and Package Source Mapping

The manager, the help in project files and the update notes in the tree use exactly the sources NuGet uses for the solution: those `dotnet nuget list source` reports from the solution folder (every `NuGet.Config` from there up, your user config, the machine-wide ones, merged with their `<clear/>` and disabled sources), plus a solution-level `.nuget/NuGet.Config` as Visual Studio reads it. nuget.org is asked only when one of them lists it, or when there is no user config at all (NuGet's default then lists nuget.org). A configuration that clears nuget.org and lists only an internal feed sends no search text, package name, icon or README request to nuget.org. When the sources cannot be read (an invalid `NuGet.Config`), or a search fails, Browse shows "Search failed: ..." with the reason; a configuration without an enabled feed or package folder says that there is no source to search.

With the setting **`shinobi.nuget.packageSources`** (off by default) the manager manages package sources like Visual Studio's options page, and follows Package Source Mapping.

- **Sources tab:** lists the feeds of your `NuGet.Config` files with the file that defines each, also a machine-wide config (`%ProgramFiles(x86)%\NuGet\Config\*.config` on Windows, `/Library/Application Support/NuGet/Config/*.config` on macOS, `/etc/opt/NuGet/Config/*.config` or the folder `NUGET_COMMON_APPLICATION_DATA` names on Linux). The checkbox enables or disables a source in the config file that adds it (its `disabledPackageSources`, as `dotnet nuget` does: a source of your user `NuGet.Config` for every solution, a source of the solution's `nuget.config` for everyone who uses that file; a machine-wide config you cannot write is not changed: the tab says it needs administrator rights); **Remove** deletes it from the file that adds it, after asking (a machine-wide config you cannot write is not changed: the tab says it needs administrator rights); **Add** takes a name and an address (an `https://` URL to the feed's `index.json`, or a folder: **Browse...** picks one, see [Local folders as package sources](#local-folders-as-package-sources)) and saves it to your `NuGet.Config` or to a `nuget.config` next to the solution (created when missing, the file to commit for the team). It runs `dotnet nuget add|remove|enable|disable source`. Credentials are not asked here: a feed that needs them prompts for a token when it rejects a request, as before. The Browse dropdown follows the changes.
- **Package Source Mapping** (`<packageSourceMapping>` in `NuGet.Config`, which restore follows with or without this setting): the package details name the sources that may provide the selected package, by the longest matching pattern (an exact id beats `Prefix.*`, which beats `*`), or warn that none does (restore would fail with NU1100). Browse leaves out a result from a source the mapping does not allow for that id, so a public package with the id of a private one does not shadow it. **Install** does not pass a source: restore picks the mapped one.

## Local folders as package sources

A package source can be a folder on your disk or a network share instead of a feed, as in Visual Studio: `.nupkg` files you build yourself (`dotnet pack -o`), packages copied from somewhere without network access, or a team share. The manager lists such a folder like any feed.

**Add one** like any source, in a `NuGet.Config`:

```xml
<packageSources>
  <add key="Local" value="packages" />                       <!-- relative: next to this NuGet.Config -->
  <add key="Team share" value="\\fileserver\nuget" />         <!-- a UNC share (Windows) -->
  <add key="Mine" value="/home/me/nuget-packages" />           <!-- a full path -->
</packageSources>
```

A relative path is resolved against the folder of the `NuGet.Config` that names it, as NuGet does. `dotnet nuget add source <folder> --name Local` writes the same. With the setting `shinobi.nuget.packageSources` on, the **Sources** tab adds one too: **Browse...** next to the address picks the folder (Visual Studio's **...** button on its Package Sources page); it takes a full path in any form (`C:\packages`, `\\server\share`, `/srv/packages`), also on another system than the one you are on, since a `nuget.config` in the repository is shared.

![The Sources tab: nuget.org and Contoso Packages (a folder), each with the nuget.config that defines it and Remove; below, Add a package source with Name, the address, Browse... for a folder, where to save it and Add](images/nuget-sources.png)

**The folder's layout:** either the `.nupkg` files directly in the folder (`Contoso.Core.1.2.0.nupkg`), or the layout that `nuget add` and `nuget init` create, one folder per package and version (`contoso.core/1.2.0/contoso.core.1.2.0.nupkg`). Not both in one folder: as soon as `.nupkg` files lie directly in the folder, NuGet reads it as flat and restore does not find the packages in `<id>/<version>/` folders, so the manager does not list them either. In the `<id>/<version>/` layout a package counts once its `.nupkg.sha512` is next to it (`nuget add` writes it, with the `.nuspec`), as for restore. `dotnet nuget push <package> --source <folder>` adds to a folder in the layout it already has (an empty folder gets the flat one). Symbol packages (`.symbols.nupkg`, `.snupkg`) are skipped. Id, version, description and the rest come from the package's `.nuspec`, not from the file name.

**What the manager shows of it:**

- **Browse:** choose the folder in the **Package source** dropdown, or **All** (every enabled folder is searched, next to the first three feeds): the packages that have any of the words you type in their id, title, description or tags, those whose id matches first. Each shows its versions (prerelease ones with **Include prerelease**; the list shows the newest stable version, or the newest prerelease when the package has no stable one), description, authors, tags, project and license links, the **icon** stored in the package and its **README** (the file the package names in `<readme>`).
- **Installed, Updates, Consolidate:** the folder's versions count like a feed's: a newer version in the folder is offered on Updates, the Package source dropdown filters to it, and with **All** a package in the folder and on nuget.org shows the versions of the first source in order that has it.
- **Install** and **Update** run `dotnet add package` as for any source: restore takes the package from the folder.
- A package you put into the folder while the manager is open shows after **Refresh** (the folder is read again; a package file that did not change is not).
- A **disabled** folder (the checkbox on the Sources tab, or `<disabledPackageSources>`) is not searched or read, and Package Source Mapping applies to a folder by its name like to a feed.

![Shop.Web's NuGet manager on Browse with the Package source Contoso Packages, a local folder: Contoso.Pricing, Contoso.Telemetry and Contoso.Testing.Fakes with the icons from their packages, and the details of Contoso.Pricing](images/nuget-local-folder.png)

A folder has no vulnerability or deprecation data and no download counts; the .NET Tools tab searches feeds only.

## Vulnerable and deprecated packages

The Installed and Updates lists label the versions you use that have a known vulnerability (**vulnerable: high**, with the worst severity: critical, high, moderate or low) or that the author deprecated (**deprecated**). In a package's project list a vulnerable version is shown in red. A manager that opens again shows the lists of the last time at once (marked, read-only) and swaps in the new ones, kept in memory for the session. The lists do not wait for the feeds to describe the transitive packages (one lookup each, a hundred or more on a restored solution): their descriptions, authors and versions fill in after the vulnerable and deprecated labels, which come first. In a package's project list a project that only gets the package through others shows the version it gets, marked `(transitive)`; hover it to see every hop that brings the package in (`Acme.AspNetCore.Hosting` → `Acme.Core.Localisation (project)` → `Microsoft.Data.SqlClient 6.1.4` → `System.Security.Cryptography.Pkcs 9.0.11`), per target framework, the shortest ways first. The Transitive packages section covers every target framework of every project (a package some project references itself is listed once, as top-level, in the solution manager; the versions the other projects get through packages count for its labels and filters and show in its project list, the referenced version as well as another one, for example a vulnerable 9.0.11 next to a referenced 10.0.14), and the packages that only a referenced project brings in (the hover shows it as a hop: `Acme.Core (project)`). A package that the projects use in several versions is flagged when any of the versions in use is vulnerable, also when the list shows another one (the details name the vulnerable versions). The details pane names each advisory with its link (GitHub Advisory Database), and for a deprecated package the reasons and the package to use instead. In **Installed**, the **Vulnerable** and **Deprecated** checkboxes show only those packages (both checked: either), the transitive ones included: with one of them checked the Transitive packages section is open and lists only the flagged ones, so a vulnerable package you only get through another one is found there, and **Install** on it pins a newer version.

The labels come from `dotnet list package --vulnerable` and `--deprecated`, which ask your feeds. When a solution opens and a `NuGet.Config` in it (not your user config) lists nuget.org by an old address, the extension offers to change it to the V3 service index (**Update**, **Not Now**, **Don't Ask Again**; setting `shinobi.nuget.offerV3Migration`); only the address changes. A `NuGet.Config` that lists nuget.org by its old V2 address (`https://www.nuget.org/api/v2/`) gets no vulnerability data from it (the command then says "no vulnerable packages" for everything, also when `dotnet list` is run by hand): the manager asks `https://api.nuget.org/v3/index.json` for the vulnerabilities in that case, and the NuGet.Config can use that address too. The feeds (private feeds that publish vulnerability data included, as NuGet Audit does on restore), so they appear a few seconds after the lists, once per refresh. They need a restored project and the feeds; without them the labels are missing, the lists work as before.

## Central Package Management

Solutions that keep their package versions in `Directory.Packages.props` (`ManagePackageVersionsCentrally`) work like the others: Installed, Updates and the Dependencies tree show the version MSBuild uses for each project, and where it comes from:

| Shown | Where the version is |
|---|---|
| `v3.1.1` | the `PackageVersion` in `Directory.Packages.props` (or a props file it imports) |
| `v13.0.2 (override)` | the project's own `VersionOverride` |
| `global` | a `GlobalPackageReference`: every project gets the package |

![Central Package Management: an override, a global package, Set for This Project Only and Consolidate](images/central-packages.gif)

Packages from a `GlobalPackageReference` carry a **global** badge in the lists. The details pane says where the selected package's version is set: the props file, and in the solution's manager which projects use that central version and which override it. **Set for This Project Only** (under Install or Update, when the selected projects take the version from `Directory.Packages.props` and have the `PackageReference` in their own project file) writes a `VersionOverride` with the chosen version instead of changing the central one, without asking. A `PackageReference` that comes from a props file such as `Directory.Build.props` has nothing in the project file to put a `VersionOverride` on, so the button is not offered for it.

A project that turns CPM off (`<ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>`) keeps the versions in its project file, as before. When the .NET SDK cannot evaluate a project, its versions show as not known and are never offered as updates. A project that targets several frameworks is evaluated for its first target framework only: packages that only another framework uses are not shown, updated or counted. Updates of pinned transitive packages (`CentralPackageTransitivePinningEnabled`) are not offered; change them in `Directory.Packages.props`.

### Convert to Central Package Management

**Convert to Central Package Management...** on the solution (right-click the solution, next to Manage NuGet Packages...) moves a solution that keeps its versions in the project files onto CPM. Visual Studio has no such command (NuGet's documentation says to write the file by hand, and `dotnet new packagesprops` creates an empty one); this does what that documentation describes:

1. It creates `Directory.Packages.props` next to the solution with `<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>` and one `<PackageVersion Include="..." Version="..." />` per package, sorted, and adds it to the solution's Solution Items.
2. It removes `Version` from every `<PackageReference>` of the solution's projects, and of the `Directory.Build.props` / `.targets` in the solution's folder that they import. Everything else stays: other attributes (`PrivateAssets`, ...), metadata elements, comments, indentation and line endings. A `<Version>` element is removed too; a reference left empty becomes `<PackageReference Include="X" />`.
3. It restores the solution (`dotnet restore`) and says whether that worked, with a button that opens the new file.

**Packages with different versions** in different projects: you are asked first, with the versions listed. **Use the Highest Version** (the default) puts the highest version in `Directory.Packages.props` for every project; **Keep Them as VersionOverride** puts the version most projects use there and gives each other project its own version as `VersionOverride="..."`, so nothing changes for any project.

**A preview** lists what will change before anything is written: the new file with its versions, the project files, the versions raised to the central one, those kept as `VersionOverride`, and the projects that keep their own versions. Cancel leaves everything as it was.

![Convert to Central Package Management... on the solution: the question about Microsoft.NET.Test.Sdk in two versions, the preview, Directory.Packages.props in Solution Items and a project file without versions](images/convert-cpm.gif)

What keeps working as before, without a question:

- **Per-framework and other conditional references** (a `Condition` on the reference or its `ItemGroup`, or a `Choose`): when their version differs from the central one, they keep it as `VersionOverride`, also with Use the Highest Version; raising `net8.0`'s 8.0.0 to `net10.0`'s 10.0.0 would break that framework.
- **Versions that cannot be compared** (a `$(Property)`, a range): kept as written. All projects with the same `$(SerilogVersion)` get `<PackageVersion Include="Serilog" Version="$(SerilogVersion)" />` (MSBuild reads it per project, as before); otherwise they keep it as `VersionOverride`.
- **Projects that CPM cannot take as they are** (a floating version such as `3.1.*`, which CPM refuses without `CentralPackageFloatingVersionsEnabled`; a reference without a version; a `PackageReference Update` that sets a version) keep their versions and get `<ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>`; the preview names them and why.
- **Projects outside the solution's folder** do not see the new file and are not changed.
- **Projects that are not C#, Visual Basic or F#** (`.sqlproj`, `.esproj`, ...) are not NuGet projects here, as in the NuGet manager, and are not changed.

It does not run (and says why) when a `Directory.Packages.props` already exists next to the solution or above a project, when a project or `Directory.Build.props` is on CPM already (`ManagePackageVersionsCentrally`, `PackageVersion`, `VersionOverride`), when a `Directory.Build.props` above the solution's folder sets package versions, when a project that has to keep its versions cannot get `ManagePackageVersionsCentrally` false (it has one under a `Condition` or on several lines, or its file is not valid XML; the message names the project), or when no reference has a version. The files are written together: when one cannot be written, the others get their old content back and the new file is removed.

### What Install, Update and Uninstall change

The extension edits `Directory.Packages.props` itself (the `dotnet` CLI refuses imported props files and global packages), as text edits that keep your formatting and comments, in the file that defines the entry. New elements never go into an `ItemGroup` with a `Condition`. A `<PackageVersion Update="X" Version="..." />` in the same file gets the new version too, since MSBuild applies it over the `Include`.

**Versions written as a property** (`<PackageVersion Include="Serilog" Version="$(SerilogVersion)" />`): the property's definition is changed, so the package keeps following it; it is looked for in `Directory.Build.props`, `Directory.Packages.props` and the files they import (the last one MSBuild reads wins). When other packages use the same property, you are asked first: **Change SerilogVersion** (named with the packages that change along and the projects that use them) or **Set Serilog Only**, which writes the version on Serilog alone (it no longer follows the property; what `dotnet add package` always does). When the definition cannot be changed (not found, under a `Condition`, set again in a project file, or other packages of the same change want another version) only Set Serilog Only is offered. Updating all packages of a property to the same version (Update Selected) changes the property once, without a question.

The files of one change are written together: when one cannot be written, the others get their old content back.

| Action | What is written |
|---|---|
| **Install** a package the props file has no version for | `<PackageReference Include="X" />` in the project, `<PackageVersion Include="X" Version="..." />` in `Directory.Packages.props` (or, when that file holds no versions itself, in the imported props file that holds the most) |
| **Install** a global package the project opted out of | the project's `<GlobalPackageReference Remove="X" />` is removed again (also when every project opted out) |
| **Install** or **Update** to another version than the central one | the central `PackageVersion` (once, for every project that uses it) |
| **Set for this project only** | `VersionOverride="..."` on the project's `PackageReference`; the other projects keep the central version |
| **Update** a package the project overrides | its `VersionOverride`; set to the central version it is removed again |
| **Update** a global package | the `Version` of its `GlobalPackageReference` |
| **Uninstall** | the project's `PackageReference`; when no project of the solution uses the package any more you are asked whether to remove its `PackageVersion` too. You are not asked while a project of the solution targets several frameworks (only its first framework is evaluated, so another one may still use the package) or could not be evaluated |
| **Uninstall** a global package | the `GlobalPackageReference` (for every project), or, for the selected projects only, `<GlobalPackageReference Remove="X" />` in each project file |

**Before a change reaches other projects** (a central or global version used by projects you did not select), a confirmation lists them: **Update All Projects** changes the central version, **Set for This Project Only** writes a `VersionOverride` instead (not offered for global packages, for a `PackageReference` from a props file such as `Directory.Build.props`, or when `CentralPackageVersionOverrideEnabled` is `false`). Update Selected on the Updates tab asks once for all packages. Afterwards the solution is restored.

A `PackageReference` that comes from a props file (not the project file) cannot be uninstalled in the NuGet manager, since `dotnet remove package` does not find it; edit the props file.

Projects that do not use CPM in the same solution are changed with `dotnet add package` / `dotnet remove package`, as before.

### Consolidate

Under CPM the versions of a package differ only through `VersionOverride`s (or through two props files with different versions). Consolidate sets the central version (or the global one) to the chosen version and removes the overrides; a confirmation lists each change first. Projects in the same solution that do not use CPM are updated in their project files, as before.

After Consolidate or Update Selected, the Installed and Updates tabs show the new versions.

### Edits made outside the extension

Edits to `Directory.Packages.props`, to any file it imports (directly or through other imports, also one that only defines properties used as versions), or to another props file that defines package versions, made by hand or by `git checkout`, show in the tree and in open NuGet managers after a moment (the projects that use the file are evaluated again: those whose `Directory.Packages.props` is the file or imports it, and those below it). Imports whose path depends on properties other than `$(MSBuildThisFileDirectory)` are not followed. A props file outside the opened folder is checked when you switch to the NuGet manager (the tree shows its changes after that, or after a project file changes). A props file that imports no package versions yet is not watched until it has one.

## Behind a proxy

The manager's own requests (Browse, Installed, Updates and the package details) go through VS Code's proxy, like every request of VS Code: the `http.proxy` setting, else `HTTPS_PROXY` / `HTTP_PROXY` of the environment VS Code was started with, else the system's proxy. A proxy that asks for a user name and password gets them from the address (`http://user:password@proxy:3128`) or, when the address has none, from VS Code's **Proxy Authentication Required** login.

The `dotnet` commands the manager runs (Install, Update and Uninstall with their restore, the vulnerability check) get the same proxy: `http.proxy` (with the credentials in its address) and `http.noProxy` are passed to them as `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`; without the setting they use the proxy variables of the environment, as `dotnet restore` in a terminal does. Credentials typed into VS Code's login are not passed on (VS Code keeps them to itself): for `dotnet`, put them in the proxy's address, in the environment variables, or in NuGet's `http_proxy.user` / `http_proxy.password` configuration. `http.proxySupport` set to `off` leaves the `dotnet` commands' environment as it is.

## Private feeds

Feeds and credentials come from `NuGet.Config`, found like NuGet finds them: every `NuGet.Config` from the solution folder up, then your user configuration. Credentials go in `<packageSourceCredentials>` with `Username` and `ClearTextPassword`; this works for Azure DevOps, GitHub Packages, GitLab, Artifactory, MyGet and others.

**Tokens in environment variables**, as NuGet reads them: a `Username` or `ClearTextPassword` value can name an environment variable between `%` signs (`<add key="ClearTextPassword" value="%AZDO_PAT%" />`), on every system; `$AZDO_PAT` is not expanded, and a variable that is not set is sent as written, as NuGet does. The variable `NuGetPackageSourceCredentials_<source name>` (the name as in `<packageSources>`, `Username=az;Password=<token>`, optionally `;ValidAuthenticationTypes=basic`) is used before any `NuGet.Config`, as by NuGet. The extension sees the environment VS Code was started with: after changing a variable, restart VS Code.

**The `.nuget` folder:** Visual Studio also reads a solution-level `.nuget/NuGet.Config` (the NuGet.exe-era location). `dotnet restore` and the other command line tools do **not**: for them only `nuget.config` in the solution folder (or above it) and the user config count, so a restore fails with `NU1101` for packages of a private feed that only that file names. The NuGet manager reads the `.nuget` file like Visual Studio (feeds and credentials), and the extension offers to fix the cause: when the solution opens, **Move** puts the file at `nuget.config` in the solution folder (the old file goes), **Copy** keeps both, **Not Now** asks again next time, **Don't Ask Again** turns it off for the solution (setting `shinobi.solution.offerNugetConfigMove`). After a failed restore or build the same question comes once per session. Scripts that point at the old path with `--configfile` need the new path after a move.

**When a feed rejects its credentials** (an expired token), a message says which feed, where its credentials are (file and line), what to do for that kind of feed, and offers **Enter New Token...**, which stores the new token as `ClearTextPassword`. It works without restarting. A token kept in an environment variable is not overwritten: the message names the variable (a `%NAME%` in the file, or `NuGetPackageSourceCredentials_<name>`), says when it is not set, and has no **Enter New Token...**; set the variable to the new token and restart VS Code.

**Encrypted passwords:** Visual Studio (and `dotnet nuget add source` on Windows, unless given `--store-password-in-clear-text`) stores a `Password` encrypted with Windows DPAPI. On Windows the NuGet manager decrypts it as NuGet does (for the Windows user who saved it, through Windows PowerShell; the value goes in on its input, never on a command line, and the decrypted password stays in memory only). On Linux and macOS nothing can decrypt it, NuGet included: use `ClearTextPassword` or a credential provider there.

**The Azure Artifacts Credential Provider** (and other NuGet credential plugins) signs in the NuGet manager the way it signs in `dotnet restore`: when a feed without credentials in `NuGet.Config` answers 401, the manager asks the plugins NuGet would use (those in `NUGET_NETCORE_PLUGIN_PATHS` or `NUGET_PLUGIN_PATHS`, else `~/.nuget/plugins/netcore` and the `nuget-plugin-*` tools on the `PATH`) through NuGet's plugin protocol, without letting them prompt, and sends the request again with what they give: a saved sign-in, or the token in `VSS_NUGET_EXTERNAL_FEED_ENDPOINTS`. The token is kept in memory only, until the feed rejects it (then the plugin is asked once more). When the plugin has no saved sign-in, the 401 message offers **Sign In**: the plugin may then ask you (a browser or a dialog, or a device code: the message shows it, and **Copy Code and Open Browser** copies the code and opens the page); afterwards search or install again. Credentials in `NuGet.Config` and in `NuGetPackageSourceCredentials_<name>` come first, as in NuGet. Install, Update, Uninstall and the vulnerability labels run `dotnet`, which uses the plugins itself.

**Vulnerable packages:** restore reports packages with known vulnerabilities (NuGet Audit, NU1901-NU1904) as warnings in the [Error List](error-list.md).
