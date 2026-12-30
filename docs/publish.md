# Publish

Right-click a project > **Publish...** opens the **Publish** tab, like Visual Studio's publish page.

## Profiles

Publish profiles are `Properties/PublishProfiles/<Name>.pubxml` files in Visual Studio's format. Teammates in Visual Studio see the same profiles, and the ones they made show here. Profiles of older Visual Studio versions name the folder as `PublishUrl`; **Publish** puts the files there too.

- **Without profiles**, the tab starts with **Publish to a folder**: pick the folder (relative to the project or absolute) and **Finish** creates `FolderProfile.pubxml`. **Target** > **Container registry** makes a [container profile](#container-registry) instead, **Target** > **Azure App Service** an [Azure profile](#azure-app-service).
- **New profile** adds another (`FolderProfile1`, ...). **Rename**, **Delete** and **Open .pubxml** work on the selected profile.
- **Editing a profile** changes only the settings you changed; everything else in the file stays.

### Changes on disk

The open tab follows the profile files. A `.pubxml` (or `.pubxml.user`) added, edited or deleted outside the tab shows at once: in another editor, by `git checkout` or `git pull`, by a teammate's Visual Studio.

- **The selected profile** stays selected, with the values from disk.
- **Settings you are editing** keep what you changed. The fields you did not touch take the values from disk. **Save** writes your changes, **Cancel** drops them.
- **The selected profile deleted or renamed**: the tab shows the first profile left.

The tab closes when its project leaves the solution, when its project file is deleted, or when the solution closes. This matches the project's Properties tab.

## Publishing

Pick a profile and **Publish**. It runs `dotnet publish -p:PublishProfile=<Name> --configuration <the profile's configuration>` as a task. The output is in the terminal, errors in the [Error List](error-list.md). When it is done, **Open folder** opens the publish folder.

The summary shows the target location, configuration, target framework, deployment mode, target runtime and file publish options, and when the profile was last published.

The configuration is the profile's `Configuration`, or Visual Studio's `LastUsedBuildConfiguration` when it names only that. It is passed on the command line because `dotnet publish` (since .NET 8) would otherwise publish in Release whatever the profile says.

## Settings (Show all settings)

These are the settings **Show all settings** shows for a profile.

| Setting | |
|---|---|
| Configuration | Release by default |
| Target framework | One of the project's frameworks |
| Deployment mode | **Framework-dependent** (needs .NET on the machine it runs on) or **Self-contained** (brings .NET along; picks this machine's runtime if none is set) |
| Target runtime | **Portable**, or a runtime identifier (`linux-x64`, `win-x64`, `osx-arm64`, ...) |
| Target location | The publish folder |
| Delete all existing files prior to publish | Empties the folder first, only inside the solution's folder (see below; never a folder that holds the project itself, the root or your home folder) |
| Produce single file | One executable; needs a target runtime |
| Enable ReadyToRun compilation | Faster startup, bigger files; needs a target runtime |
| Trim unused code | Smaller output; needs self-contained |

### Deleting existing files only inside the solution's folder

**Delete all existing files only inside the solution's folder.** When the publish folder is not inside the folder of the `.sln`/`.slnx`, **Publish** deletes nothing and does not start. The tab says *Publish deletes existing files only inside the solution's folder; &lt;folder&gt; is outside.* Untick the option in the profile, or publish into the solution's folder.

The reason: a profile comes with the repository, so a cloned project's profile could name a folder elsewhere (another project, `~/Documents`) and tick **Delete all existing files prior to publish**. Visual Studio has no such limit.

How the check reads the folder:

- **Relative paths** are relative to the project, as MSBuild reads them.
- **Symbolic links** are followed.
- **Case** is ignored on Windows and macOS.

Publishing into a folder outside the solution without the option (a server share, an IIS folder) works as before.

## Container registry

Builds a container image of the project with the .NET SDK and pushes it to a registry, loads it into the local Docker or Podman, or saves it as a file. There is no Dockerfile, and Docker isn't needed to build it. Needs the .NET SDK 8.0.200 or later.

It is Visual Studio's **Docker Container Registry** target with the **.NET SDK** container build. The profiles Visual Studio makes this way (Azure Container Registry, Docker Hub, GitHub's registry, any other) show and publish here, and the ones made here open in Visual Studio.

### Making and publishing a container profile

1. **New profile** > **Target** > **Container registry** asks for the settings below.
2. **Finish** names the profile after the registry, as Visual Studio does (`localhost_5000.pubxml` for `localhost:5000`, `ContainerProfile.pubxml` without a registry).
3. **Publish** runs `dotnet publish -p:PublishProfile=<Name>`, which builds the image with the SDK's `PublishContainer`.
4. When it is done the tab says *Pushed `registry/image:tag`* with **Copy image name** (or *Loaded into the local Docker or Podman*, or *Saved* with **Open folder** for a file).

![The Publish tab of Shop.Web with Target: Container registry: Registry (empty: the local Docker or Podman), Image name (shop-web by default), Tag latest, Base image (inferred from the project), Target runtime linux-x64, Configuration Release, and Save as a .tar.gz file instead](images/publish-container.png)

| Setting | |
|---|---|
| Registry | The registry's host, `myregistry.azurecr.io`, `ghcr.io`, `localhost:5000`; no `https://`. Empty: the image goes to the local Docker or Podman |
| Image name | `ContainerRepository`; empty is the SDK's default, the assembly name in lowercase (`Shop.Web` gives `shop-web`). `team/shop-web` for a path in the registry |
| Tag | `latest` by default; several separated by `;` (`1.2.0;latest`) |
| Base image | Empty: the SDK picks it from the project (`mcr.microsoft.com/dotnet/aspnet:10.0` for a web app). Or one of your own, `mcr.microsoft.com/dotnet/aspnet:10.0-alpine` |
| Target runtime | `linux-x64`, `linux-arm64`, `linux-musl-x64` (Alpine), `linux-musl-arm64` |
| Configuration | Release by default |
| Save as a .tar.gz file instead | Writes the image to a file (`bin/container/` gives `bin/container/shop-web.tar.gz`; an image name with a path, `team/shop-web`, gives `bin/container/team/shop-web.tar.gz`) instead of a registry. No Docker, Podman or registry needed, only access to the base image's registry. `docker load -i` or `podman load -i` reads it (as `shop-web:latest`). The **Registry** field is greyed out and not saved into the profile while this is on. Visual Studio doesn't offer this, but the SDK honours it in Visual Studio too |

### How the container profile is written

The profile is written as Visual Studio writes it:

- **Registry:** `RegistryUrl` (a profile with `ContainerRegistry` keeps it).
- **Tags:** `PublishImageTag` for one tag; several go into `ContainerImageTags`.
- **Always written:** `LastUsedBuildConfiguration` and `RuntimeIdentifier`.
- **Only when set:** the image name, base image and file are added.

Everything else in the profile (Azure's resource fields, comments, imports) stays.

### Registry sign-in, Podman and console apps

These cover signing in to a registry, using Podman instead of Docker, and projects that are not web apps.

- **Signing in.** Nothing asks for or stores a password. The SDK uses what `docker login <registry>` or `podman login <registry>` stored (for Azure Container Registry, `az acr login -n <name>`). If the push fails, the tab names these commands.
- **Registries without HTTPS.** A registry on `localhost` works over plain HTTP as it is. One on another machine without HTTPS needs `DOTNET_CONTAINER_INSECURE_REGISTRIES=host:port` in the environment VS Code was started from.
- **Podman** works without Docker: the SDK finds `podman` when `docker` isn't installed, uses `podman login`'s credentials, and an image without a registry goes into Podman's local store.
- **Console apps and other non-web projects** need `<EnableSdkContainerSupport>true</EnableSdkContainerSupport>` with the .NET 8 SDK. Web and worker projects have it; with the .NET 10 and 11 SDKs a console app publishes without it. **Publish** offers to add it to the project file.

### Container profiles that stay with Visual Studio

**Not here:** profiles that build the image from a **Dockerfile** (Visual Studio's *Docker Desktop* container build: `DockerPublish`, or a `ContainerPublishMethod` other than `NetSdk`). They need Visual Studio's container tools, which `dotnet publish` can't run. The tab says so; publish them from Visual Studio, or build with `docker build` / `podman build`.

Container profiles that deploy to Azure App Service or Container Apps after the push stay with Visual Studio too.

### When a container publish fails

The tab says *Publish failed. See the terminal and the Error List.*; the reason is the SDK's, in the terminal. For a profile that pushes to a registry it adds the sign-in commands for that registry (and `az acr login -n <name>` for `*.azurecr.io`). Common reasons:

- **The registry refused the sign-in** (`unauthorized`, `denied`, a 401): run the `docker login` / `podman login` / `az acr login` command the tab names in a terminal, then **Publish** again. A token that expired gives the same error.
- **No Docker or Podman** with an empty **Registry**: the SDK has nowhere to load the image. Install one of them, fill in a registry, or tick **Save as a .tar.gz file instead**.
- **The base image can't be pulled** (no network, a private base image): the SDK downloads the base image from its registry even for a `.tar.gz`; a private one needs a sign-in to its registry too.
- **`MSB4057`, a container target that "does not exist in the project"**: the project has no container support: a console app or another non-web project built with the .NET 8 SDK (`dotnet --version`; `global.json` may pin it) without `EnableSdkContainerSupport` (below). Every 8.0 SDK builds images, also to a `.tar.gz` (checked with 8.0.134).
- **A console app without `EnableSdkContainerSupport`**: **Publish** asks to add it (**Add and Publish**). If the project file can't be changed (read-only, an unusual layout), it says *Could not add EnableSdkContainerSupport to ...*; add `<EnableSdkContainerSupport>true</EnableSdkContainerSupport>` to a `PropertyGroup` by hand.
- **The form refuses a value:** the registry is a host with an optional port (no `https://`, no path), the image name is lowercase letters, digits and `. _ -` with `/` between parts, a tag is letters, digits and `_ . -` (not first), up to 128 characters.

Nothing here runs `docker` itself: the tab can't show the image list, run the image or log in for you. To run what it built: `docker run -p 8080:8080 <image>` (the .NET 8+ base images listen on port 8080).

## Azure App Service

Publishes the project to an existing App Service app (Windows or Linux), Visual Studio's **Azure > Azure App Service** target. The profiles Visual Studio made for it show and publish here, and the ones made here open in Visual Studio. These are **Zip Deploy** for Linux apps and **Web Deploy** for Windows apps, also of a deployment slot or imported from a `.publishsettings` file.

### Making an Azure profile

**New profile** > **Target** > **Azure App Service** shows who is signed in, then these fields:

- **Subscription**
- **Operating system**: Linux or Windows, as Visual Studio's two entries.
- **Resource group**
- **App**: the subscription's web apps of that system. Function apps and container apps are other targets.
- **Configuration**

**Finish** writes the profile as Visual Studio does. No user name and no password go into it.

| App | File | Written into it |
|---|---|---|
| Linux | `<app> - Zip Deploy.pubxml` | `WebPublishMethod` ZipDeploy, `IsLinux` |
| Windows | `<app> - Web Deploy.pubxml` | `WebPublishMethod` MSDeploy, `MSDeployServiceURL`, `DeployIisAppPath` |

Both get the app's `ResourceId`, `ResourceGroup`, `PublishProvider` AzureWebSite and `SiteUrlToLaunchAfterPublish`.

![The Publish tab of Shop.Web with Target: Azure App Service: signed in as alex.morgan@contoso.com (Azure CLI), Subscription Contoso Production, Operating system Linux, Resource group contoso-shop-rg, the App list open with contoso-shop and contoso-shop-staging, Configuration Release](images/publish-azure.png)

### What Publish does for an Azure profile

**Publish** then:

1. signs in (below);
2. asks Azure for the app's deploy (Kudu) host and its address, from the profile's `ResourceId` (a profile without one, an imported one, uses its `MSDeployServiceURL` or `DeployIisAppPath`);
3. builds with `dotnet publish -p:PublishProfile=<Name> -p:WebPublishMethod=FileSystem` into a temporary folder. The profile's configuration, target framework, deployment mode, runtime and its own items count, but its Web Deploy or Zip Deploy step is left to the tab (Web Deploy needs `msdeploy.exe`, which only Windows has, and Zip Deploy the password). The output is in the terminal, errors in the [Error List](error-list.md);
4. zips the folder and sends it to the app with **zip deploy** (`POST https://<app>.scm.azurewebsites.net/api/zipdeploy?isAsync=true`), then follows the deployment until Azure says it is done (the tab shows *Deploying to contoso-shop...* and Azure's progress);
5. says *Published to https://contoso-shop.azurewebsites.net.* with **Open site**, and opens the site like Visual Studio when the profile has `LaunchSiteAfterPublish`. VS Code first asks whether to open a site outside its trusted domains; **Configure Trusted Domains** in that question stops it asking. The temporary folder is deleted.

![The summary of the profile contoso-shop - Zip Deploy after Publish: Published to https://contoso-shop.azurewebsites.net. with Open site, the target Azure App Service (Linux), the app, resource group, subscription and site URL](images/publish-azure-published.png)

**Show all settings** of an Azure profile has Configuration, Target framework, Deployment mode and Target runtime; the app stays as it is (make a new profile for another app).

### Signing in to Azure

**Signing in.** No other extension is needed, and no password is stored:

- VS Code's own **Microsoft account** (Accounts menu): the tab uses it when it is already signed in for Azure. The first **Sign in** (or the first **Publish** when nothing else is signed in) asks VS Code to sign in, once.
- the **Azure CLI**: when `az` is installed and signed in (`az login`), the tab uses its sign-in without asking (`az account get-access-token`, for the profile's subscription).

The tab tries the VS Code account first, then `az`, and asks to sign in only when neither is. The token stays in memory.

Deploying needs the **Website Contributor** or **Contributor** role on the app. It works also when the app has basic authentication (publish passwords) turned off, as zip deploy accepts the sign-in itself.

### Web Deploy profiles

**Web Deploy profiles are zip-deployed.** Visual Studio publishes a Windows app's profile with Web Deploy (`msdeploy.exe`, with the password it keeps encrypted in `.pubxml.user`). The tab sends the same files with zip deploy, which Windows apps take too. The summary says *Zip deploy (the profile names Web Deploy, which Visual Studio uses)* for such a profile; Visual Studio still publishes it with Web Deploy.

What differs:

- **Web Deploy's options** in the profile (`SkipExtraFilesOnServer`, `EnableMSDeployBackup`, `EnableMsDeployAppOffline`, `ExcludeApp_Data`) don't apply.
- **Files on the server:** zip deploy deletes the files an earlier zip deploy put there and that are no longer published, but keeps files it didn't put there (such as ones copied by FTP or Web Deploy).
- **Restart:** App Service restarts the app after the deploy.

### Azure publishing not supported yet

**Not here yet:**

- creating a resource group, App Service plan or app (Visual Studio's **Create new**; create the app in the Azure portal or with `az webapp create`);
- picking a deployment slot in the list (a profile of a slot publishes to it);
- Azure Functions and container apps;
- sovereign clouds (Azure China, Government);
- subscriptions of a second directory (tenant) through the VS Code account (`az login --tenant <id>` works for them).

Microsoft recommends not to commit a `.pubxml` with a subscription id in it to a public repository; Visual Studio writes it there too.

### When an Azure publish fails

Each message the tab shows, and what to do about it:

- *Not signed in to Azure*: sign in with the Microsoft account VS Code asks for, or run `az login` in a terminal, and **Publish** again.
- *Azure refused the sign-in*: the sign-in expired or belongs to another directory: `az login` (with `--tenant` for another directory), or sign out of the Microsoft account in VS Code's Accounts menu and publish again.
- *Azure refused it ... Deploying needs the Website Contributor or Contributor role on the app*: the account can't deploy to that app; ask for the role.
- *Publish failed. See the terminal and the Error List.*: the build failed; nothing was sent.
- A failed deployment shows Azure's reason and the address of its log.

## Other targets

Profiles for FTP or IIS (Web Deploy to a server of your own, made in Visual Studio) are listed with a note but not published yet; publish them from Visual Studio. Visual Studio keeps their passwords encrypted in `.pubxml.user`, which can't be read outside Windows.

## Pack (class libraries)

**Pack** in a class library's context menu builds its NuGet package: `dotnet pack` in the active configuration (Debug/Release in the Solution Explorer's toolbar). It uses the package metadata of the project file (`PackageId`, `Version`, `Authors`, `Description`, ...).

When it is done, a message tells which `.nupkg` it wrote and where (the project's `PackageOutputPath`, `bin/<configuration>/` by default) with **Reveal in Explorer** and **Copy Path**.

- **Not packable:** a library with `<IsPackable>false</IsPackable>` writes nothing, and the message says so.
- **Applications and test projects** have no Pack.
