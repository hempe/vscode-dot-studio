# Publish

Right-click a project > **Publish...** opens the **Publish** tab, like Visual Studio's publish page.

## Profiles

Publish profiles are `Properties/PublishProfiles/<Name>.pubxml` files in Visual Studio's format: teammates in Visual Studio see the same profiles, and the ones they made show here. Profiles of older Visual Studio versions name the folder as `PublishUrl`; **Publish** puts the files there too.

- **Without profiles**, the tab starts with **Publish to a folder**: pick the folder (relative to the project or absolute) and **Finish** creates `FolderProfile.pubxml`. **Target** > **Container registry** makes a [container profile](#container-registry) instead.
- **New profile** adds another (`FolderProfile1`, ...). **Rename**, **Delete** and **Open .pubxml** work on the selected profile.
- Editing a profile changes only the settings you changed; everything else in the file stays.

## Publishing

Pick a profile and **Publish**. It runs `dotnet publish -p:PublishProfile=<Name> --configuration <the profile's configuration>` as a task: the output is in the terminal, errors in the [Error List](error-list.md). When it is done, **Open folder** opens the publish folder.

The summary shows the target location, configuration, target framework, deployment mode, target runtime and file publish options, and when the profile was last published. The configuration is the profile's `Configuration`, or Visual Studio's `LastUsedBuildConfiguration` when it names only that; it is passed on the command line because `dotnet publish` (since .NET 8) would otherwise publish in Release whatever the profile says.

## Settings (Show all settings)

| Setting | |
|---|---|
| Configuration | Release by default |
| Target framework | One of the project's frameworks |
| Deployment mode | **Framework-dependent** (needs .NET on the machine it runs on) or **Self-contained** (brings .NET along; picks this machine's runtime if none is set) |
| Target runtime | **Portable**, or a runtime identifier (`linux-x64`, `win-x64`, `osx-arm64`, ...) |
| Target location | The publish folder |
| Delete all existing files prior to publish | Empties the folder first (not a folder that holds the project itself, the root or your home folder) |
| Produce single file | One executable; needs a target runtime |
| Enable ReadyToRun compilation | Faster startup, bigger files; needs a target runtime |
| Trim unused code | Smaller output; needs self-contained |

## Container registry

Builds a container image of the project with the .NET SDK (no Dockerfile; Docker isn't needed to build it) and pushes it to a registry, loads it into the local Docker or Podman, or saves it as a file. It is Visual Studio's **Docker Container Registry** target with the **.NET SDK** container build: the profiles Visual Studio makes this way (Azure Container Registry, Docker Hub, GitHub's registry, any other) show and publish here, and the ones made here open in Visual Studio. Needs the .NET SDK 8.0.200 or later.

**New profile** > **Target** > **Container registry** asks for the settings below; **Finish** names the profile after the registry, as Visual Studio does (`localhost_5000.pubxml` for `localhost:5000`, `ContainerProfile.pubxml` without a registry). **Publish** runs `dotnet publish -p:PublishProfile=<Name>`, which builds the image with the SDK's `PublishContainer`. When it is done the tab says *Pushed `registry/image:tag`* with **Copy image name** (or *Loaded into the local Docker or Podman*, or *Saved* with **Open folder** for a file).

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

The profile is written as Visual Studio writes it: `RegistryUrl` for the registry (a profile with `ContainerRegistry` keeps it), `PublishImageTag` for one tag (several go into `ContainerImageTags`), `LastUsedBuildConfiguration` and `RuntimeIdentifier`. The image name, base image and file are added only when set. Everything else in the profile (Azure's resource fields, comments, imports) stays.

**Signing in.** Nothing asks for or stores a password. The SDK uses what `docker login <registry>` or `podman login <registry>` stored (for Azure Container Registry, `az acr login -n <name>`). If the push fails, the tab names these commands. A registry on `localhost` works over plain HTTP as it is; one on another machine without HTTPS needs `DOTNET_CONTAINER_INSECURE_REGISTRIES=host:port` in the environment VS Code was started from.

**Podman** works without Docker: the SDK finds `podman` when `docker` isn't installed, uses `podman login`'s credentials, and an image without a registry goes into Podman's local store.

**Console apps and other non-web projects** need `<EnableSdkContainerSupport>true</EnableSdkContainerSupport>` with the .NET 8 SDK (web and worker projects have it; with the .NET 10 and 11 SDKs a console app publishes without it). **Publish** offers to add it to the project file.

**Not here:** profiles that build the image from a **Dockerfile** (Visual Studio's *Docker Desktop* container build: `DockerPublish`, or a `ContainerPublishMethod` other than `NetSdk`) need Visual Studio's container tools, which `dotnet publish` can't run. The tab says so; publish them from Visual Studio, or build with `docker build` / `podman build`. Container profiles that deploy to Azure App Service or Container Apps after the push stay with Visual Studio too.

### When a container publish fails

The tab says *Publish failed. See the terminal and the Error List.*; the reason is the SDK's, in the terminal. For a profile that pushes to a registry it adds the sign-in commands for that registry (and `az acr login -n <name>` for `*.azurecr.io`). Common reasons:

- **The registry refused the sign-in** (`unauthorized`, `denied`, a 401): run the `docker login` / `podman login` / `az acr login` command the tab names in a terminal, then **Publish** again. A token that expired gives the same error.
- **No Docker or Podman** with an empty **Registry**: the SDK has nowhere to load the image. Install one of them, fill in a registry, or tick **Save as a .tar.gz file instead**.
- **The base image can't be pulled** (no network, a private base image): the SDK downloads the base image from its registry even for a `.tar.gz`; a private one needs a sign-in to its registry too.
- **`MSB4057`, a container target that "does not exist in the project"**: the project has no container support: a console app or another non-web project built with the .NET 8 SDK (`dotnet --version`; `global.json` may pin it) without `EnableSdkContainerSupport` (below). Every 8.0 SDK builds images, also to a `.tar.gz` (checked with 8.0.134).
- **A console app without `EnableSdkContainerSupport`**: **Publish** asks to add it (**Add and Publish**). If the project file can't be changed (read-only, an unusual layout), it says *Could not add EnableSdkContainerSupport to ...*; add `<EnableSdkContainerSupport>true</EnableSdkContainerSupport>` to a `PropertyGroup` by hand.
- **The form refuses a value:** the registry is a host with an optional port (no `https://`, no path), the image name is lowercase letters, digits and `. _ -` with `/` between parts, a tag is letters, digits and `_ . -` (not first), up to 128 characters.

Nothing here runs `docker` itself: the tab can't show the image list, run the image or log in for you. To run what it built: `docker run -p 8080:8080 <image>` (the .NET 8+ base images listen on port 8080).

## Other targets

Profiles for Azure App Service, FTP or IIS (made in Visual Studio) are listed with a note but not published yet; publish them from Visual Studio. Visual Studio keeps their passwords encrypted in `.pubxml.user`, which can't be read outside Windows.

## Pack (class libraries)

**Pack** in a class library's context menu builds its NuGet package: `dotnet pack` in the active configuration (Debug/Release in the Solution Explorer's toolbar), using the package metadata of the project file (`PackageId`, `Version`, `Authors`, `Description`, ...). When it is done, a message tells which `.nupkg` it wrote and where (the project's `PackageOutputPath`, `bin/<configuration>/` by default) with **Reveal in Explorer** and **Copy Path**. A library with `<IsPackable>false</IsPackable>` writes nothing, and the message says so. Applications and test projects have no Pack.
