# NuGet

Visual Studio's NuGet Package Manager, in an editor tab.

- Right-click a **project** (or its Dependencies / Packages node) > **Manage NuGet Packages...**: packages of that project.
- Right-click the **solution** > **Manage NuGet Packages...**: packages of all projects, with the Consolidate tab.
- Right-click a **package** under Dependencies > Packages > **Update...**: the project's manager on the Updates tab with that package selected (on Installed when it has no update), as in Visual Studio. A manager that is already open goes to the package.
- Right-click a **package** > **Update to Latest Version**: updates it in one step, without opening the manager. See [Update to Latest Version](#update-to-latest-version).
- Right-click a project's **Packages** node > **Add Package...**: search and install a package from a quick pick, without opening the manager. See [Add Package...](#add-package).
- .NET tools (`dotnet ef`, `dotnet csharpier`) have their own tab with the same lists: right-click the solution > **Manage .NET Tools...**, see [.NET Tools](dotnet-tools.md).

## Tabs

The manager has four tabs, as in Visual Studio:

| Tab | |
|---|---|
| **Browse** | Search the package feeds; pick a version and the projects, then Install |
| **Installed** | **Top-level packages** the projects reference, and a collapsible **Transitive packages** section: packages they only get through other packages, each marked "Transitive, in N projects" (hover a project's version in its details to see what brings it in) |
| **Updates** | Packages with newer versions, each marked Patch, Minor or Major; update one, check several and **Update Selected**, or update all of a size (see [Updates by size](#updates-by-size)) |
| **Consolidate** | (solution only) Packages used in different versions across projects, to bring them to one version |

By keyboard the tabs are one Tab stop (Left/Right switch tabs), and so is the package list (Up/Down, Home/End and Page Up/Page Down move, Space ticks a package in Updates and Consolidate); see [Accessibility](accessibility.md#keyboard).

### The toolbar and the details pane

Above the lists are the package source, **Include prerelease** and **Refresh**; on the right, the details of the selected package.

- **Include prerelease** adds prerelease versions. It starts as the setting `shinobi.nuget.includePrerelease` says; changing the setting changes it in the open managers too.
- **Refresh** (the button right of Include prerelease, on every tab) drops the cached answers of the feeds and reads the lists again, and searches again in Browse. Use it after publishing a package or when a feed was unreachable.
- **The details pane** shows the description, the versions, the package's authors, tags, project URL and license, and its README. Unlike Visual Studio's, it does not list the package's dependencies.

### Package source

**Package source** is a dropdown like Visual Studio's: **All** (the enabled sources of your `NuGet.Config`) or one source by name, for example `nuget.org` or a private feed. Installed, Updates and Consolidate share one choice; Browse has its own.

What the chosen source does on each tab:

- **Browse:** choosing a source searches again. A source that cannot be reached shows "Search failed: ..." with the reason above the tabs. With **All**, the sources that answer still list their packages.
- **Installed:** every package stays listed, as in Visual Studio. The newest version in the list and the versions in the details are the chosen feed's; a package that feed does not have offers only its installed version.
- **Updates:** lists the packages that feed has a newer version of, with that feed's newest version, as Visual Studio does, and Update Selected updates them to it. Under **All**, it is the newest version of the first source in order that has the package.
- **Consolidate:** filters the list to the packages that feed has.

A package on two sources shows under each of them, and once under **All**. With Package Source Mapping, only the sources the mapping gives the package to count.

So you can select all the updates of your own feed and update just those; Select all only ticks what is shown.

#### How the sources are asked

The manager asks each source once per package; the answers are cached until Refresh.

A slow or unreachable feed (VPN off) does not hold up the details. They come from the first source in order that has the package, after at most half a second's wait for the sources before it. A feed that answers later is added to the open manager when it answers (its versions in the Package source dropdown, without a Refresh).

### Update Selected

**Update Selected** keeps what you ticked. A package that a filter (the search text or the source) hides stays ticked, is counted on the button (**Update Selected (5)**) and is updated too; only you untick it (or the update does). The same holds for Consolidate.

### Block updates

**Block updates:** right-click a package in **Installed** or **Updates** > **Block Updates** writes its version as an exact version, `Version="[4.1.0]"`. The package gets a lock, Updates no longer offers it and **Update Selected** skips it. **Allow Updates** (on a blocked package) writes the plain version back, `4.1.0`. Afterwards the solution is restored.

The exact version is written where the version is:

- **The project file.**
- **`Directory.Packages.props`** under [Central Package Management](#central-package-management). When that central version applies to several projects, you are asked first, with the projects named.
- **A `VersionOverride` or a `GlobalPackageReference`.**
- **A version per target framework:** a project that writes one (each `PackageReference` in an `ItemGroup` with a `Condition`) gets each of them made exact, `[8.0.0]` and `[8.1.0]`.
- **A central version written as a property** (`$(SerilogVersion)`): blocked where the property is defined, with the same question as an update (see [What Install, Update and Uninstall change](#what-install-update-and-uninstall-change)).

In the solution's manager, a project that writes the package's version plainly is still updated.

Visual Studio has no button for it, but this is what it reads: its Updates tab offers no update for an exact version. So the block is in the repository and holds for the whole team, in Visual Studio too, and `dotnet restore` keeps the package at that version.

![Shop.Web's NuGet manager on Installed: the right-click menu of Microsoft.EntityFrameworkCore.Design (10.0.13 installed, 11.0.1 available) with Block Updates](images/nuget-block-updates.png)

#### Version ranges

A version written as a range with an upper bound, such as `[4.0,5.0)`, is not blocked but kept inside the range, as in Visual Studio:

- Updates and Update Selected offer only the newest version inside it (nothing when none is newer), and the details name the range.
- The version list in the details offers only the versions the range allows.
- An update inside the range writes the plain new version, which replaces the range (`[13.0.1,13.0.3)` becomes `13.0.2`), as in Visual Studio. Write the range again, or Block Updates, to keep a limit.

### Install, Update and Uninstall buttons

**Install or Update:** as in Visual Studio, the button next to **Version** says **Update** when every selected project already has the package (on any tab; for a newer or an older version). It is greyed out while the version they have is the one selected. Otherwise it says **Install**, and installs into the selected projects that don't have that version yet.

**Uninstall** is below it: it removes the package from the selected projects that have it. It is greyed out while none of them has it (a package on Browse that the project doesn't reference).

### Cancel

**Cancel:** while Install, Update, Update Selected, Uninstall or Consolidate runs (for example a restore waiting for a feed that does not answer), its progress notification and the manager (next to **Refresh**) have **Cancel**, as Visual Studio's.

Cancel then:

1. stops `dotnet` with every process it started (the restore's MSBuild and NuGet processes);
2. puts the project files, `Directory.Packages.props` and any other file the operation had already changed back as they were (`dotnet add package` writes the reference before its restore);
3. says *Installing Serilog was cancelled; the project files are as they were.*

The lists show the versions as they are again.

### Transitive packages

**Transitive packages:** Install makes one a direct reference, e.g. to pin a newer version with a security fix. They have no Uninstall, since only the package that brings them in can be removed.

In Solution Explorer, [Dependencies > Packages](solution-explorer.md#dependencies) shows the same tree under each package.

## Update to Latest Version

Right-click a package under a project's Dependencies > Packages > **Update to Latest Version** to update it without opening the manager ([#89](https://github.com/hempe/vscode-dot-studio/issues/89)).

Which version it takes:

- **The newest stable version** on the package's sources, the same version the manager's Updates tab offers.
- **The newest prerelease** instead, when the project already uses a prerelease of the package (as if Include prerelease were ticked).
- **The newest version inside a range** the project writes, such as `[4.0,5.0)`. An exact version (Block Updates, `[4.1.0]`) is left alone; the message says how to allow updates again.
- With [Package Source Mapping](#package-sources-and-package-source-mapping), only the sources mapped to the package are asked.

It installs that version the way the manager's Update does:

- A project without Central Package Management gets `dotnet add package` with that version.
- With [Central Package Management](#central-package-management) the version in `Directory.Packages.props` (or a `VersionOverride`) changes. When that central version is shared by other projects, it asks first and names them, with **Set for This Project Only** as the alternative.

A notification shows the progress, with **Cancel**, and then says what it did: *Updated Serilog to 4.0.0 in Api.* When the package is already at its newest version, it says so and changes nothing.

## Add Package...

Right-click a project's Dependencies > **Packages** > **Add Package...** to add a package without opening the manager ([#91](https://github.com/hempe/vscode-dot-studio/issues/91)).

1. Type part of the package's name. The configured package sources are searched as you type, the same sources as the manager's Browse tab (with Package Source Mapping, a result counts only from a source mapped to it).
2. Pick the package: each row shows its newest version and its description.
3. Pick the version. The list starts with the newest stable version, marked *Latest stable*; the others follow, newest first, prereleases marked.

It installs the package the way the manager's Install does:

- A project without Central Package Management gets `dotnet add package` with that version.
- With [Central Package Management](#central-package-management) the project gets a `PackageReference` without a version, and the version goes into `Directory.Packages.props`. When that central version is already shared by other projects, it asks first and names them.

A notification shows the progress, with **Cancel**, and then says *Installed Serilog 4.0.0 in Api.* When a search fails (a feed that does not answer), the list says *Search failed:* with the reason.

### Updates by size

The Updates tab says how big each update is, so you can take the safe ones in one step. Visual Studio doesn't have this; the idea comes from [lazydotnet](https://github.com/ckob/lazydotnet).

Each row shows the size of its update after the versions, as a word with a coloured dot:

- **Patch** (green): only the third or fourth number changes, `1.2.3` → `1.2.4`; usually bug fixes.
- **Minor** (yellow): the second number changes, `1.2.3` → `1.3.0`; new features.
- **Major** (red): the first number changes, `1.2.3` → `2.0.0`; may have breaking changes.

The word is always there, so the colour is never the only sign. Hovering the badge says the same.

Three buttons under the filter update every package the list shows (the filter text and the package source count, the ticks don't):

1. **Update Patch (n)** takes each package to its newest patch version, `1.2.3` → `1.2.9`, even when a minor or major version is out too.
2. **Update Minor (n)** takes each package to its newest version with the same major number, `1.2.3` → `1.5.0`.
3. **Update All (n)** takes each package to its newest version, as **Update Selected** does.

The number counts the packages that have such an update. They follow the same rules as Update Selected:

- **Include prerelease** decides whether prerelease versions count.
- A blocked package (an exact version, see Block updates above) is not updated, and a version range keeps the update inside it.
- Under [Central Package Management](#central-package-management) the central version changes, after the same question when it reaches other projects.
- In the solution's manager each project goes from the version it writes, so two projects on `3.0.0` and `3.1.0` get `3.0.x` and `3.1.x` with Update Patch.

## Packages per target framework

A project with several target frameworks (`<TargetFrameworks>net48;net10.0</TargetFrameworks>`) can reference a package per framework: an `ItemGroup` with a condition on `$(TargetFramework)`, for example an older version for .NET Framework. The manager keeps those references where they are ([#116](https://github.com/hempe/vscode-dot-studio/issues/116)).

**What you see:** when the frameworks differ for a package (another version, or none for some framework), the project list in its details shows a line per framework with its version or **Not installed**, each with a checkbox. A package that is the same for every framework shows one line for the project, as before.

**What the buttons change**, only for the ticked frameworks:

- **Update** sets the version on that framework's reference, where it is written. The other frameworks keep theirs.
- **Install** for a framework without the package adds the reference to that framework's `ItemGroup`, or to a new one with `Condition="'$(TargetFramework)' == 'net10.0'"` (what `dotnet add package --framework` writes).
- **Uninstall** takes out that framework's reference (an `ItemGroup` left empty goes too). With every framework ticked it is `dotnet remove package`, as for any project.

In the project's own manager the frameworks that have the package start ticked, so **Update** keeps one reference per framework and adds none.

**Updates and Consolidate:**

- **Updates** looks at every framework's version: a package is listed when one of them is outdated. **Update Selected** updates each framework's reference on its own; a blocked one (`[2.2.1]`, see Block updates above) stays.
- **Consolidate** leaves out a project whose versions differ per framework: they differ on purpose.

**What it follows:** conditions on `$(TargetFramework)` (`==`, `!=`, `and`, `or`), `$(TargetFramework.StartsWith('net4'))` and `$(TargetFrameworkIdentifier)`, on the `ItemGroup` or the reference. A package written another way (a property as the version, a `Choose`, another condition, Central Package Management) shows one line for the project and is changed as before. Visual Studio's manager has no per-framework view: it installs to all frameworks.

## In project files

When you edit a project file (`.csproj`, `.vbproj`, `.fsproj`), `Directory.Build.props`, `Directory.Build.targets` or `Directory.Packages.props` by hand, the packages in it get help. It uses the same package sources the manager uses (your `NuGet.Config`, private feeds with their credentials, the same cache):

- **Completion:** inside `Include="..."` (or `Update="..."`) of a `PackageReference`, `PackageVersion` or `GlobalPackageReference`, type two letters for matching package ids. Inside `Version="..."`, `VersionOverride="..."` or a `<Version>` element, you get the versions of that package, newest first. Prerelease versions are listed when what you typed has a `-` or `shinobi.nuget.includePrerelease` is on.
- **Outdated versions are underlined** with a yellow wavy line when the package has a newer stable version: the same answer as the tree's "4.3.0 available". It is an underline only, not a warning: nothing goes to the Problems panel or the [Error List](error-list.md). Versions that are not plain numbers (a range such as `[1.0,2.0)`, a property such as `$(SerilogVersion)`, a wildcard) are not compared.
- **Hover** on a package id or version: "Serilog 4.1.0 — 4.3.0 available", the package's description and **Open in NuGet Package Manager**. With [Central Package Management](#central-package-management), a `PackageReference` without a version shows the version `Directory.Packages.props` gives it.
- **Quick fix** (Ctrl+. on an underlined version): **Update Serilog in NuGet Package Manager...** opens the manager at the package on the Updates tab (the project's manager for a project file, the solution's for a `Directory.*` file).
- **Update to 4.3.0** (also a quick fix) changes the text directly. It is offered only where that is plainly right: one `Version` attribute, no `Condition` on the reference or its `ItemGroup`, and not a project's `PackageReference` under Central Package Management. There the version belongs in `Directory.Packages.props`, whose `PackageVersion` entries get the same quick fix.

With `shinobi.nuget.checkForUpdates` off, nothing is underlined and the hover has no newer version (and asks no feed); completion still asks the feeds as you type.

![NuGet in a project file: Serilog 4.1.0 underlined, its hover with the newer version, Ctrl+Space lists the versions inside Version="", Ctrl+. > Update Serilog in NuGet Package Manager... opens Shop.Core's manager on Updates](images/nuget-in-project-files.gif)

## Package sources and Package Source Mapping

The manager, the help in project files and the update notes in the tree use exactly the sources NuGet uses for the solution.

Those are the sources `dotnet nuget list source` reports from the solution folder (every `NuGet.Config` from there up, your user config, the machine-wide ones, merged with their `<clear/>` and disabled sources), plus a solution-level `.nuget/NuGet.Config` as Visual Studio reads it.

### What goes to nuget.org

nuget.org is asked only when one of those configs lists it, or when there is no user config at all (NuGet's default then lists nuget.org). A configuration that clears nuget.org and lists only an internal feed sends no search text, package name, icon or README request to nuget.org.

A package's icon and README come from the source the package was found on, as in Visual Studio, also when nuget.org is a source too:

- **nuget.org's packages:** from nuget.org.
- **A private feed's packages:** from that feed. That is the icon address its metadata gives, or the icon and README in the package itself: from the global packages folder when the package is restored, else from the `.nupkg` the feed serves, downloaded with the feed's credentials.
- **A folder's packages:** from its package file.

nuget.org is never asked for a private feed's package by its name for these.

The package details themselves are asked from every enabled source, as Visual Studio does: that is what tells which source has the package. The exception is a configuration with a Package Source Mapping: then only the sources the mapping lets provide that package are asked, as restore and Visual Studio do. So the id of an internal package mapped to your feed never reaches nuget.org. A package no pattern matches is asked from no source, and its details say why (see below).

The vulnerability labels come from `dotnet list package --vulnerable`, which reads nuget.org's vulnerability data when nuget.org is a source, as Visual Studio and NuGet Audit do.

### When the sources cannot be read

When the sources cannot be read (an invalid `NuGet.Config`), or a search fails, Browse shows "Search failed: ..." with the reason. A configuration without an enabled feed or package folder says that there is no source to search.

### Managing sources

With the setting **`shinobi.nuget.packageSources`** (off by default) the manager manages package sources like Visual Studio's options page, and follows Package Source Mapping.

- **Sources tab:** lists the feeds of your `NuGet.Config` files with the file that defines each. That includes a machine-wide config: `%ProgramFiles(x86)%\NuGet\Config\*.config` on Windows, `/Library/Application Support/NuGet/Config/*.config` on macOS, `/etc/opt/NuGet/Config/*.config` or the folder `NUGET_COMMON_APPLICATION_DATA` names on Linux.
- **The checkbox** enables or disables a source in the config file that adds it (its `disabledPackageSources`, as `dotnet nuget` does). For a source of your user `NuGet.Config` that holds for every solution; for a source of the solution's `nuget.config`, for everyone who uses that file.
- **Remove** deletes a source from the file that adds it, after asking.
- **Machine-wide configs:** one you cannot write is not changed by the checkbox or **Remove**; the tab says it needs administrator rights.
- **Add** takes a name and an address: an `https://` URL to the feed's `index.json`, or a folder (**Browse...** picks one, see [Local folders as package sources](#local-folders-as-package-sources)). It saves the source to your `NuGet.Config` or to a `nuget.config` next to the solution (created when missing, the file to commit for the team).

The tab runs `dotnet nuget add|remove|enable|disable source`. Credentials are not asked here: a feed that needs them prompts for a token when it rejects a request, as before. The Browse dropdown follows the changes.

### Package Source Mapping

**Package Source Mapping** (`<packageSourceMapping>` in `NuGet.Config`) is followed by restore with or without the setting above. What the manager does with it:

- **The details** name the sources that may provide the selected package, by the longest matching pattern (an exact id beats `Prefix.*`, which beats `*`), or warn that none does (restore would fail with NU1100).
- **Details, newest versions and update checks** of a package are asked only from those sources, and from none when no pattern matches. This note and that rule hold with the setting off too.
- **Browse** leaves out a result from a source the mapping does not allow for that id, so a public package with the id of a private one does not shadow it.
- **Install** does not pass a source: restore picks the mapped one.
- **A package no source is mapped for** gets a yellow **no source** label in the **Installed** list (top-level and transitive), with or without this setting, so you see it without opening its details ([#92](https://github.com/hempe/vscode-dot-studio/issues/92)). Restore fails with NU1100 for it; hover the label for what to add to `NuGet.Config`.

## Local folders as package sources

A package source can be a folder on your disk or a network share instead of a feed, as in Visual Studio. The manager lists such a folder like any feed.

Typical uses: `.nupkg` files you build yourself (`dotnet pack -o`), packages copied from somewhere without network access, or a team share.

**Add one** like any source, in a `NuGet.Config`:

```xml
<packageSources>
  <add key="Local" value="packages" />                       <!-- relative: next to this NuGet.Config -->
  <add key="Team share" value="\\fileserver\nuget" />         <!-- a UNC share (Windows) -->
  <add key="Mine" value="/home/me/nuget-packages" />           <!-- a full path -->
</packageSources>
```

A relative path is resolved against the folder of the `NuGet.Config` that names it, as NuGet does. `dotnet nuget add source <folder> --name Local` writes the same.

With the setting `shinobi.nuget.packageSources` on, the **Sources** tab adds one too: **Browse...** next to the address picks the folder (Visual Studio's **...** button on its Package Sources page). It takes a full path in any form (`C:\packages`, `\\server\share`, `/srv/packages`), also on another system than the one you are on, since a `nuget.config` in the repository is shared.

![The Sources tab: nuget.org and Contoso Packages (a folder), each with the nuget.config that defines it and Remove; below, Add a package source with Name, the address, Browse... for a folder, where to save it and Add](images/nuget-sources.png)

### The folder's layout

**The folder's layout:** one of two, not both in one folder:

- **Flat:** the `.nupkg` files directly in the folder (`Contoso.Core.1.2.0.nupkg`).
- **One folder per package and version**, the layout that `nuget add` and `nuget init` create (`contoso.core/1.2.0/contoso.core.1.2.0.nupkg`). In this `<id>/<version>/` layout a package counts once its `.nupkg.sha512` is next to it (`nuget add` writes it, with the `.nuspec`), as for restore.

As soon as `.nupkg` files lie directly in the folder, NuGet reads it as flat, and restore does not find the packages in `<id>/<version>/` folders; so the manager does not list them either.

`dotnet nuget push <package> --source <folder>` adds to a folder in the layout it already has (an empty folder gets the flat one). Symbol packages (`.symbols.nupkg`, `.snupkg`) are skipped. Id, version, description and the rest come from the package's `.nuspec`, not from the file name.

### What the manager shows of a folder

**What the manager shows of it:**

- **Browse:** choose the folder in the **Package source** dropdown, or **All** (every enabled folder is searched, next to the first three feeds). It lists the packages that have any of the words you type in their id, title, description or tags, those whose id matches first.
- **Each package found** shows its versions (prerelease ones with **Include prerelease**; the list shows the newest stable version, or the newest prerelease when the package has no stable one), description, authors, tags, project and license links, the **icon** stored in the package and its **README** (the file the package names in `<readme>`).
- **Installed, Updates, Consolidate:** the folder's versions count like a feed's. A newer version in the folder is offered on Updates, the Package source dropdown filters to it, and with **All** a package in the folder and on nuget.org shows the versions of the first source in order that has it.
- **Install** and **Update** run `dotnet add package` as for any source: restore takes the package from the folder.
- **New packages:** a package you put into the folder while the manager is open shows after **Refresh** (the folder is read again; a package file that did not change is not).
- **Disabled and mapped folders:** a **disabled** folder (the checkbox on the Sources tab, or `<disabledPackageSources>`) is not searched or read, and Package Source Mapping applies to a folder by its name like to a feed.

![Shop.Web's NuGet manager on Browse with the Package source Contoso Packages, a local folder: Contoso.Pricing, Contoso.Telemetry and Contoso.Testing.Fakes with the icons from their packages, and the details of Contoso.Pricing](images/nuget-local-folder.png)

A folder has no vulnerability or deprecation data and no download counts; the .NET Tools tab searches feeds only.

## Vulnerable and deprecated packages

The Installed and Updates lists label the versions you use that have a known vulnerability or that the author deprecated.

- **vulnerable: high** marks a version with a known vulnerability, with the worst severity: critical, high, moderate or low. In a package's project list a vulnerable version is shown in red.
- **deprecated** marks a version the author deprecated.

The details pane names each advisory with its link (GitHub Advisory Database), and for a deprecated package the reasons and the package to use instead.

### Finding them

In **Installed**, the **Vulnerable** and **Deprecated** checkboxes show only those packages (both checked: either), the transitive ones included. With one of them checked the Transitive packages section is open and lists only the flagged ones. So a vulnerable package you only get through another one is found there, and **Install** on it pins a newer version.

A package that the projects use in several versions is flagged when any of the versions in use is vulnerable, also when the list shows another one (the details name the vulnerable versions).

### Transitive packages in the lists

The Transitive packages section covers every target framework of every project, and the packages that only a referenced project brings in.

- **A package some project references itself** is listed once, as top-level, in the solution manager. The versions the other projects get through packages count for its labels and filters and show in its project list: the referenced version as well as another one, for example a vulnerable 9.0.11 next to a referenced 10.0.14.
- **In a package's project list**, a project that only gets the package through others shows the version it gets, marked `(transitive)`.
- **Hover** that version to see every hop that brings the package in (`Acme.AspNetCore.Hosting` → `Acme.Core.Localisation (project)` → `Microsoft.Data.SqlClient 6.1.4` → `System.Security.Cryptography.Pkcs 9.0.11`), per target framework, the shortest ways first. A referenced project shows as a hop: `Acme.Core (project)`.

### When the labels appear

The labels come from `dotnet list package --vulnerable` and `--deprecated`, which ask your feeds (private feeds that publish vulnerability data included, as NuGet Audit does on restore). So they appear a few seconds after the lists, once per refresh. They need a restored project and the feeds; without them the labels are missing, and the lists work as before.

While a terminal in VS Code runs `dotnet add package`, `dotnet remove package` or `dotnet package add|remove`, the manager does not start these reads; they follow when the command ends. On Windows a project file read at the moment the command writes it made the command fail with "being used by another process". This needs VS Code's shell integration in that terminal (on by default).

A manager that opens again lists the packages of the project files at once (see *A feed that does not answer* under [Private feeds](#private-feeds)), with the labels of the last vulnerability read, which the new read replaces when the feeds have answered (kept in memory for the session). Only in the moment before the project files are read does it show the lists of the last time, read-only, under *Showing the last result while the lists are read again...*.

The lists do not wait for the feeds to describe the transitive packages (one lookup each, a hundred or more on a restored solution). Their descriptions, authors and versions fill in after the vulnerable and deprecated labels, which come first.

### nuget.org's old V2 address

A `NuGet.Config` that lists nuget.org by its old V2 address (`https://www.nuget.org/api/v2/`) gets no vulnerability data from it. The command then says "no vulnerable packages" for everything, also when `dotnet list` is run by hand. The manager asks `https://api.nuget.org/v3/index.json` for the vulnerabilities in that case, and the NuGet.Config can use that address too.

When a solution opens and a `NuGet.Config` in it (not your user config) lists nuget.org by an old address, the extension offers to change it to the V3 service index: **Update**, **Not Now**, **Don't Ask Again** (setting `shinobi.nuget.offerV3Migration`). Only the address changes.

### Fixing a vulnerable transitive package

A vulnerable package you only get through another package is best fixed by updating that other package. A pin (a direct reference to a newer version) also works, but you then keep it up to date by hand, and it stays after the parent no longer needs it.

Select such a package in **Installed** > **Transitive packages**. Its details get a **Fix the vulnerability** box, which looks at each top-level package that brings it:

- It reads how the last restore resolved the package (`obj/project.assets.json`), so build or restore first.
- It asks your package sources for every version of that parent and what each version depends on for your project's framework.
- It takes the lowest newer version whose dependency lets NuGet resolve a version without a known vulnerability. NuGet takes the lowest version a dependency allows, so that is what the restore will get.
- The package can come several packages deep (`Acme.Web` → `Acme.Data` → the vulnerable package); then it follows the shortest way down and names the top-level package.

The box then offers what it found:

1. **Update Acme.Data to 1.2.0** (named with the version that brings the package now). It updates the parent in the projects that get the vulnerable version through it, as **Update** in the details does; under [Central Package Management](#central-package-management) the central version changes, after the usual question.
2. **Add a Direct Reference to Fake.Crypto 1.0.2**: Visual Studio's way, the lowest newer version without a known vulnerability. It is the main button when no version of the parent fixes it, and a second choice otherwise.

Visual Studio doesn't look at the parent: it only offers to install the transitive package. The idea comes from [SharpLsp](https://github.com/Nimblesite/SharpLsp).

Some cases it can't solve:

- A package that only comes through a referenced project is fixed in that project: open its manager.
- A folder used as a package source isn't read for this, so the box can't suggest a version for its packages; **Install** in the details still pins one.
- Whether a version is vulnerable comes from the feed's package data. A feed without that data can only say "newer than the vulnerable one".

## Central Package Management

Solutions that keep their package versions in `Directory.Packages.props` (`ManagePackageVersionsCentrally`) work like the others: Installed, Updates and the Dependencies tree show the version MSBuild uses for each project, and where it comes from:

| Shown | Where the version is |
|---|---|
| `v3.1.1` | the `PackageVersion` in `Directory.Packages.props` (or a props file it imports) |
| `v13.0.2 (override)` | the project's own `VersionOverride` |
| `global` | a `GlobalPackageReference`: every project gets the package |

![Central Package Management: an override, a global package, Set for This Project Only and Consolidate](images/central-packages.gif)

Packages from a `GlobalPackageReference` carry a **global** badge in the lists.

The details pane says where the selected package's version is set: the props file, and in the solution's manager which projects use that central version and which override it.

**Set for This Project Only** writes a `VersionOverride` with the chosen version instead of changing the central one, without asking. It is under Install or Update, when the selected projects take the version from `Directory.Packages.props` and have the `PackageReference` in their own project file. A `PackageReference` that comes from a props file such as `Directory.Build.props` has nothing in the project file to put a `VersionOverride` on, so the button is not offered for it.

### Limits

- **CPM turned off:** a project that turns CPM off (`<ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>`) keeps the versions in its project file, as before.
- **Projects the SDK cannot evaluate:** when the .NET SDK cannot evaluate a project, its versions show as not known and are never offered as updates.
- **Several target frameworks:** a project that targets several frameworks is evaluated for its first target framework only. Packages that only another framework uses are not shown, updated or counted.
- **Pinned transitive packages:** updates of pinned transitive packages (`CentralPackageTransitivePinningEnabled`) are not offered; change them in `Directory.Packages.props`.

### Convert to Central Package Management

**Convert to Central Package Management...** on the solution (right-click the solution, next to Manage NuGet Packages...) moves a solution that keeps its versions in the project files onto CPM.

Visual Studio has no such command: NuGet's documentation says to write the file by hand, and `dotnet new packagesprops` creates an empty one. This does what that documentation describes:

1. It creates `Directory.Packages.props` next to the solution with `<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>` and one `<PackageVersion Include="..." Version="..." />` per package, sorted, and adds it to the solution's Solution Items.
2. It removes `Version` from every `<PackageReference>` of the solution's projects, and of the `Directory.Build.props` / `.targets` in the solution's folder that they import. Everything else stays: other attributes (`PrivateAssets`, ...), metadata elements, comments, indentation and line endings. A `<Version>` element is removed too; a reference left empty becomes `<PackageReference Include="X" />`.
3. It restores the solution (`dotnet restore`) and says whether that worked, with a button that opens the new file.

**Packages with different versions** in different projects: you are asked first, with the versions listed.

- **Use the Highest Version** (the default) puts the highest version in `Directory.Packages.props` for every project.
- **Keep Them as VersionOverride** puts the version most projects use there and gives each other project its own version as `VersionOverride="..."`, so nothing changes for any project.

**A preview** lists what will change before anything is written: the new file with its versions, the project files, the versions raised to the central one, those kept as `VersionOverride`, and the projects that keep their own versions. Cancel leaves everything as it was.

![Convert to Central Package Management... on the solution: the question about Microsoft.NET.Test.Sdk in two versions, the preview, Directory.Packages.props in Solution Items and a project file without versions](images/convert-cpm.gif)

What keeps working as before, without a question:

- **Per-framework and other conditional references** (a `Condition` on the reference or its `ItemGroup`, or a `Choose`): when their version differs from the central one, they keep it as `VersionOverride`, also with Use the Highest Version. Raising `net8.0`'s 8.0.0 to `net10.0`'s 10.0.0 would break that framework.
- **Versions that cannot be compared** (a `$(Property)`, a range): kept as written. All projects with the same `$(SerilogVersion)` get `<PackageVersion Include="Serilog" Version="$(SerilogVersion)" />` (MSBuild reads it per project, as before); otherwise they keep it as `VersionOverride`.
- **Projects that CPM cannot take as they are** keep their versions and get `<ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>`; the preview names them and why. These are: a floating version such as `3.1.*`, which CPM refuses without `CentralPackageFloatingVersionsEnabled`; a reference without a version; a `PackageReference Update` that sets a version.
- **Projects outside the solution's folder** do not see the new file and are not changed.
- **Projects that are not C#, Visual Basic or F#** (`.sqlproj`, `.esproj`, ...) are not NuGet projects here, as in the NuGet manager, and are not changed.

#### When it does not run

It does not run, and says why, when:

- a `Directory.Packages.props` already exists next to the solution or above a project;
- a project or `Directory.Build.props` is on CPM already (`ManagePackageVersionsCentrally`, `PackageVersion`, `VersionOverride`);
- a `Directory.Build.props` above the solution's folder sets package versions;
- a project that has to keep its versions cannot get `ManagePackageVersionsCentrally` false: it has one under a `Condition` or on several lines, or its file is not valid XML (the message names the project);
- no reference has a version.

The files are written together: when one cannot be written, the others get their old content back and the new file is removed.

### What Install, Update and Uninstall change

The extension edits `Directory.Packages.props` itself, because the `dotnet` CLI refuses imported props files and global packages. The edits are text edits that keep your formatting and comments, in the file that defines the entry.

- New elements never go into an `ItemGroup` with a `Condition`.
- A `<PackageVersion Update="X" Version="..." />` in the same file gets the new version too, since MSBuild applies it over the `Include`.
- The files of one change are written together: when one cannot be written, the others get their old content back.

#### Versions written as a property

**Versions written as a property** (`<PackageVersion Include="Serilog" Version="$(SerilogVersion)" />`): the property's definition is changed, so the package keeps following it. It is looked for in `Directory.Build.props`, `Directory.Packages.props` and the files they import (the last one MSBuild reads wins).

When other packages use the same property, you are asked first:

- **Change SerilogVersion**, named with the packages that change along and the projects that use them.
- **Set Serilog Only** writes the version on Serilog alone: it no longer follows the property. This is what `dotnet add package` always does.

Only Set Serilog Only is offered when the definition cannot be changed: not found, under a `Condition`, set again in a project file, or other packages of the same change want another version.

Updating all packages of a property to the same version (Update Selected) changes the property once, without a question.

#### What each action writes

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

#### Changes that reach other projects

**Before a change reaches other projects** (a central or global version used by projects you did not select), a confirmation lists them:

- **Update All Projects** changes the central version.
- **Set for This Project Only** writes a `VersionOverride` instead. It is not offered for global packages, for a `PackageReference` from a props file such as `Directory.Build.props`, or when `CentralPackageVersionOverrideEnabled` is `false`.

Update Selected on the Updates tab asks once for all packages. Afterwards the solution is restored.

#### References from props files and projects without CPM

A `PackageReference` that comes from a props file (not the project file) cannot be uninstalled in the NuGet manager, since `dotnet remove package` does not find it; edit the props file.

Projects that do not use CPM in the same solution are changed with `dotnet add package` / `dotnet remove package`, as before.

### Consolidate

Consolidate brings a package to one version across the solution's projects.

Under CPM the versions of a package differ only through `VersionOverride`s (or through two props files with different versions). Consolidate sets the central version (or the global one) to the chosen version and removes the overrides; a confirmation lists each change first.

Projects in the same solution that do not use CPM are updated in their project files, as before.

After Consolidate or Update Selected, the Installed and Updates tabs show the new versions.

### Edits made outside the extension

Edits made by hand or by `git checkout` show in the tree and in open NuGet managers after a moment. That covers edits to:

- `Directory.Packages.props`;
- any file it imports, directly or through other imports, also one that only defines properties used as versions;
- another props file that defines package versions.

The projects that use the file are evaluated again: those whose `Directory.Packages.props` is the file or imports it, and those below it.

Limits:

- **Imports with other properties:** imports whose path depends on properties other than `$(MSBuildThisFileDirectory)` are not followed.
- **Props files outside the opened folder** are checked when you switch to the NuGet manager. The tree shows their changes after that, or after a project file changes.
- **Props files without versions:** a props file that imports no package versions yet is not watched until it has one.

## Move shared packages to Directory.Build.props

Analyzers and test packages are often referenced by every project, or by every test project. **Move Shared Packages to Directory.Build.props...** on the solution (right-click the solution, next to Convert to Central Package Management...) declares such a package once, in the `Directory.Build.props` of the folder those projects share, and removes its `PackageReference` from their project files. Visual Studio has no such command; its Consolidate only brings versions together.

How it works:

1. A list shows every package that several projects reference in the same way, with the file it would go into: `tests/Directory.Build.props` for a package of the test projects in `tests/`, the one next to the solution for a package of projects all over the solution.
2. Packages that every project below that folder already has are ticked. A package some of them lack is not ticked: its line names the projects that would get it too, since MSBuild gives a `Directory.Build.props` to every project below its folder.
3. A preview lists the files that change, the projects that get a package they did not reference and the versions that are raised. **Move** writes them, **Cancel** leaves everything as it was.
4. The solution is restored (`dotnet restore`), and a message says how that went, with a button that opens the file.

What is written:

- **The file**: a new `<ItemGroup>` at the end of an existing `Directory.Build.props`, or a new file. A new file in a folder below another `Directory.Build.props` imports that one first (`GetPathOfFileAbove`), so its settings still reach the projects; MSBuild otherwise reads only the nearest file. A new file next to the solution is added to Solution Items.
- **The reference**: as in the project files, with its other attributes (`PrivateAssets="all"`, ...) and its metadata elements (`<PrivateAssets>all</PrivateAssets>`).
- **Versions**: different versions become the highest one, as the preview says. A version written as a property (`$(XunitVersion)`) is kept when all projects write the same.
- **Central Package Management**: the references have no version, and the moved one has none either; the version stays in `Directory.Packages.props`.
- **The project files** lose the reference, and an `ItemGroup` left empty goes with it; the rest of the file stays as it was.

A package is not offered when moving it could change a project in a way the preview does not show:

- a project has it under a `Condition` (per framework, per configuration), as an `Update`, with a `VersionOverride`, or twice;
- its references differ in their metadata, or in versions that cannot be compared (a range, `1.*`, different properties);
- a project below the folder gets it from a props file already;
- the projects below the folder mix Central Package Management and versions in the project files, or one of them has no central version for it;
- a project of the solution that is not C#, Visual Basic or F# (`.esproj`, `.sqlproj`, ...) is below the folder: MSBuild would give it the package too, and the extension does not evaluate such projects, so the preview could not name it;
- only one project would lose its reference: a project with its own `Directory.Build.props` that does not import the one above keeps its reference, as it does not see the new file.

The command does not run when a project of the solution cannot be evaluated by MSBuild (its packages are not known), and says so. Projects outside the solution's folder are left as they are. Projects that are on disk below the folder but not in the solution are not known to it: MSBuild gives them the file too.

## Behind a proxy

The manager and the `dotnet` commands it runs both go through your proxy.

The manager's own requests (Browse, Installed, Updates and the package details) go through VS Code's proxy, like every request of VS Code. That is the `http.proxy` setting, else `HTTPS_PROXY` / `HTTP_PROXY` of the environment VS Code was started with, else the system's proxy. A proxy that asks for a user name and password gets them from the address (`http://user:password@proxy:3128`) or, when the address has none, from VS Code's **Proxy Authentication Required** login.

The `dotnet` commands the manager runs (Install, Update and Uninstall with their restore, the vulnerability check) get the same proxy. `http.proxy` (with the credentials in its address) and `http.noProxy` are passed to them as `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`. Without the setting they use the proxy variables of the environment, as `dotnet restore` in a terminal does.

Credentials typed into VS Code's login are not passed on (VS Code keeps them to itself). For `dotnet`, put them in the proxy's address, in the environment variables, or in NuGet's `http_proxy.user` / `http_proxy.password` configuration.

`http.proxySupport` set to `off` leaves the `dotnet` commands' environment as it is.

## Private feeds

Feeds and credentials come from `NuGet.Config`, found like NuGet finds them: every `NuGet.Config` from the solution folder up, then your user configuration. This works for Azure DevOps, GitHub Packages, GitLab, Artifactory, MyGet and others.

### Tokens in VS Code's Secret Storage

A token you enter in VS Code is kept in VS Code's Secret Storage, not in a file. Secret Storage is the system's keychain: Windows Credential Manager, the macOS Keychain, or the Secret Service (GNOME Keyring, KWallet) on Linux. Visual Studio keeps feed passwords encrypted too; the extension never writes a new token into `NuGet.Config` as clear text.

**How you enter one:** when a feed rejects its credentials, the message offers **Enter Token...** or **Enter New Token...** (see below). It asks for the user name and the token and stores them for the feed's URL. It works at once, without restarting.

**Who gets the token.** While VS Code runs, the extension hands the token to `dotnet` as NuGet's own variable `NuGetPackageSourceCredentials_<source name>`, which NuGet uses before any `NuGet.Config`:

- the NuGet manager's own requests (Browse, Installed, Updates, the details);
- every `dotnet` the extension starts: Install, Update, Uninstall, **Restore NuGet Packages**, Build, Rebuild, Publish, F5, the tests;
- the terminals and tasks VS Code opens, also your own tasks in `tasks.json` and a `dotnet restore` you type into VS Code's terminal. A terminal that was already open gets it after you restart it.

**Who does not get it:** a terminal outside VS Code, a CI build, and Visual Studio. They read `NuGet.Config` as before. Keep the token there (or in an environment variable, or use the Azure Artifacts Credential Provider) where those need it. The C# extension's own automatic restore gets it only when its language server starts after the extension has loaded the tokens.

**Which source name:** the token is stored for the feed's URL. It is handed out under every source name your `NuGet.Config` files give that URL. A name that another `NuGet.Config` of the solution points to a different URL gets nothing (the token would go to that other feed); the message after **Enter New Token...** says so. A variable `NuGetPackageSourceCredentials_<name>` you set yourself stays yours: the stored token does not replace it.

**Passwords already in `NuGet.Config`** stay there until you move them. Nothing moves on its own:

1. Run **.NET: Move NuGet Feed Passwords to Secret Storage...** (also a button on the manager's Sources tab).
2. The list shows each `ClearTextPassword` of the solution's `NuGet.Config` files and your user config, with file and line. All are ticked; untick what should stay.
3. Each ticked password goes to Secret Storage, and its source's credentials leave the file. The rest of the file stays as it was.

A `ClearTextPassword` that names a variable (`%AZDO_PAT%`) is not offered: the token is not in the file. After **Enter New Token...** for a feed whose old password is in a file, the message offers **Remove It from NuGet.Config**.

**Removing a stored token:** **.NET: Remove NuGet Feed Tokens from Secret Storage...** lists the stored tokens (feed, URL, user name). The ones you pick are forgotten; the next request to that feed asks for credentials again.

### Credentials in NuGet.Config

**In `NuGet.Config`,** credentials go in `<packageSourceCredentials>` with `Username` and `ClearTextPassword`, as NuGet reads them. A token in Secret Storage comes before them for everything VS Code starts.

### Tokens in environment variables

**Tokens in environment variables**, as NuGet reads them:

- **`%NAME%` in `NuGet.Config`:** a `Username` or `ClearTextPassword` value can name an environment variable between `%` signs (`<add key="ClearTextPassword" value="%AZDO_PAT%" />`), on every system. `$AZDO_PAT` is not expanded, and a variable that is not set is sent as written, as NuGet does.
- **`NuGetPackageSourceCredentials_<source name>`:** the name as in `<packageSources>`, the value `Username=az;Password=<token>`, optionally `;ValidAuthenticationTypes=basic`. It is used before any `NuGet.Config`, as by NuGet.

The extension sees the environment VS Code was started with: after changing a variable, restart VS Code.

### Credentials over https only

**Credentials go over `https://` only.** The manager never sends a feed's credentials (a stored token, a `ClearTextPassword`, `NuGetPackageSourceCredentials_<name>`, a decrypted `Password`, a credential provider's token) over plain `http://` to another machine:

- not to a source whose URL is `http://`;
- not to an `http://` address its service index names;
- not after a redirect to `http://`.

A feed with credentials whose URL is `http://` is still asked without them, and a message names it: its credentials are not sent over an unencrypted connection. Change the source to the feed's `https://` URL.

This holds also when the source has `allowInsecureConnections="true"`. Since .NET 9 that lets NuGet use an `http://` source at all (without it restore fails with `NU1302`): the setting allows the connection, not the credentials. A stored token is not handed to `dotnet` for such a source either.

A credential provider is not asked for an `http://` feed, and a 401 from one offers no **Sign In** or **Enter Token...**.

An `http://` feed without credentials works as before. So does one on your own machine (`localhost`, `127.0.0.1`, `[::1]`: a feed in a local container), with its credentials: they do not cross the network.

### The .nuget folder

**The `.nuget` folder:** Visual Studio also reads a solution-level `.nuget/NuGet.Config` (the NuGet.exe-era location). `dotnet restore` and the other command line tools do **not**. For them only `nuget.config` in the solution folder (or above it) and the user config count, so a restore fails with `NU1101` for packages of a private feed that only that file names.

The NuGet manager reads the `.nuget` file like Visual Studio (feeds and credentials), and the extension offers to fix the cause. When the solution opens, you can choose:

- **Move** puts the file at `nuget.config` in the solution folder (the old file goes).
- **Copy** keeps both.
- **Not Now** asks again next time.
- **Don't Ask Again** turns it off for the solution (setting `shinobi.solution.offerNugetConfigMove`).

After a failed restore or build the same question comes once per session. Scripts that point at the old path with `--configfile` need the new path after a move.

### A feed rejects its credentials

An expired token gets a message that says:

- which feed it is;
- where its credentials are: file and line, VS Code's Secret Storage, or an environment variable;
- what to do for that kind of feed (**What to Do**, with a link to create a token for Azure DevOps, GitHub and others).

It offers **Enter New Token...**, which keeps the new token in Secret Storage (see above). A token kept in an environment variable is not overwritten: the message names the variable (a `%NAME%` in the file, or `NuGetPackageSourceCredentials_<name>`), says when it is not set, and has no **Enter New Token...**. Set the variable to the new token and restart VS Code.

### Encrypted passwords

**Encrypted passwords:** Visual Studio (and `dotnet nuget add source` on Windows, unless given `--store-password-in-clear-text`) stores a `Password` encrypted with Windows DPAPI.

- **Windows:** the NuGet manager decrypts it as NuGet does, for the Windows user who saved it, through Windows PowerShell. The value goes in on its input, never on a command line, and the decrypted password stays in memory only.
- **Linux and macOS:** nothing can decrypt it, NuGet included. Enter the token with **Enter New Token...** (Secret Storage), or use a credential provider there.

### Credential providers

**The Azure Artifacts Credential Provider** (and other NuGet credential plugins) signs in the NuGet manager the way it signs in `dotnet restore`.

When a feed without credentials in `NuGet.Config` answers 401:

1. The manager asks the plugins NuGet would use (those in `NUGET_NETCORE_PLUGIN_PATHS` or `NUGET_PLUGIN_PATHS`, else `~/.nuget/plugins/netcore` and the `nuget-plugin-*` tools on the `PATH`) through NuGet's plugin protocol, without letting them prompt.
2. It sends the request again with what they give: a saved sign-in, or the token in `VSS_NUGET_EXTERNAL_FEED_ENDPOINTS`.
3. When the plugin has no saved sign-in, the 401 message offers **Sign In**. The plugin may then ask you: a browser or a dialog, or a device code (the message shows it, and **Copy Code and Open Browser** copies the code and opens the page). Afterwards search or install again.

The token is kept in memory only, until the feed rejects it (then the plugin is asked once more).

Credentials in `NuGet.Config` and in `NuGetPackageSourceCredentials_<name>` come first, as in NuGet. Install, Update, Uninstall and the vulnerability labels run `dotnet`, which uses the plugins itself.

### A feed that does not answer

**A feed that does not answer** (VPN off, the feed down, a proxy in the way): the manager waits for a feed at most 30 s without an answer; a slow feed that answers within that time is waited for. Then it names the feed above its lists with the reason in words:

- *Company did not answer within 30 s*
- *could not be reached (getaddrinfo ENOTFOUND ...)*
- *answered with an error (HTTP 500)*
- *rejected the credentials (HTTP 401)*
- *TLS (https) failed: ...* (a proxy that replaces certificates, a feed without https)

Installed does not wait for the feeds, as in Visual Studio. It lists the packages and versions the project files and the last restore give at once, each row saying *Loading details...* until the feeds' description, versions and icon arrive. A row you select while it waits asks for its own details at once; they show in about a second, before the rest of the list has them. Updates says *Checking 2 package sources...* until the feeds have answered (or their 30 s are up). The progress bar at the top runs meanwhile, also after **Refresh** and with a filter typed in.

Versions and updates of a feed that did not answer stay missing, so an empty Updates tab under that note does not mean up to date.

For a minute after it did not answer or could not be reached, the feed is not asked again: Browse, the details and the lists say the same at once instead of each waiting. That happens when its service index fails, or when three requests in a row fail with no success between; one package's request that fails while the others are answered does not count. **Refresh** (in the note or the toolbar) asks it again at once, without reloading the window. Other feeds keep working.

An install or update that waits for such a feed ends after `dotnet`'s time limit (2 minutes for an install) with NuGet's reason (`NU1301`, naming the source) instead of "Check logs". If you press **Cancel** before (see [Tabs](#tabs)), nothing is changed.

### Vulnerable packages in the Error List

**Vulnerable packages:** restore reports packages with known vulnerabilities (NuGet Audit, NU1901-NU1904) as warnings in the [Error List](error-list.md).
