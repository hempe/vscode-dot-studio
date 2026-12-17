# Container publish (1.5 item 3): research

Date: 2026-12-17. Research only, no code changed. Roadmap item: `docs/roadmap.md`, 1.5, item 3.

## What we have today

- `src/services/build/publish/publishProfiles.ts` parses `Properties/PublishProfiles/*.pubxml` with regexes. `WebPublishMethod` missing or `FileSystem` is a Folder profile. Any other value becomes `target` (`Container`, `Custom`, `ZipDeploy`, `MSDeploy`, ...). Edits change single properties and leave the rest of the file alone (`setProperty`).
- `src/webview/publish-view/App.tsx`: for `profile.target !== 'Folder'` the tab shows "This profile publishes with {0} (Azure, a container registry, FTP or IIS), which is not supported yet; it is planned. Visual Studio can publish it." with **Open .pubxml**, and **Publish** is disabled.
- `src/webview/providers/PublishPanel.ts` runs the publish as a `dotnet` task (`dotnetTaskArgs('publish', ...)` in `src/services/build/dotnetTaskProvider.ts`): `dotnet publish <project> -property:PublishProfile=<Name> ...`. Output goes to the terminal and errors to the Error List.
- Playwright: `scripts/spikes/playwright/check-publish.mjs` (sample `Shop.Web`), run by `.github/workflows/playwright.yml` on `ubuntu-latest` and `windows-latest`.

The main finding is that the run path already works for most container profiles. `dotnet publish -p:PublishProfile=X` on a `WebPublishMethod=Container` profile runs the SDK's `PublishContainer` (see 1.3 below), so most of the work is the UI, the profile writer and the refusals.

## 1. What Visual Studio writes

There are two kinds of container profiles, and you can tell them apart by `WebPublishMethod`.

### a) .NET SDK container build (no Dockerfile): `WebPublishMethod=Container`, `ContainerPublishMethod=NetSdk`

This is what VS 2022 (17.5 and later, ".NET SDK" container build type) and VS 2026 write. Examples found on GitHub:

"Other Docker Container Registry" (GitHub's registry), `microsoft/mcp-gateway`, `dotnet/Microsoft.McpGateway.Service/src/Properties/PublishProfiles/github.pubxml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<!-- https://go.microsoft.com/fwlink/?LinkID=208121. -->
<Project>
  <PropertyGroup>
    <WebPublishMethod>Container</WebPublishMethod>
    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>
    <ContainerRegistry>ghcr.io</ContainerRegistry>
    <UserName />
    <PublishImageTag>latest</PublishImageTag>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>x64</LastUsedPlatform>
    <RuntimeIdentifier>linux-x64</RuntimeIdentifier>
    <ProjectGuid>a014200e-7f7d-a05f-7168-e3d6969022fe</ProjectGuid>
    <_TargetId>NetSdkCustomContainerRegistry</_TargetId>
  </PropertyGroup>
</Project>
```

A local registry, same repository, `localhost_5000.pubxml`: the same file, but with `<RegistryUrl>localhost:5000</RegistryUrl>` in place of `ContainerRegistry`.

Azure Container Registry, `larrywa/testforcopilot`, `WeatherApp/Properties/PublishProfiles/aaACR.pubxml`:

```xml
<Project>
  <PropertyGroup>
    <WebPublishMethod>Container</WebPublishMethod>
    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>
    <ResourceId>/subscriptions/.../providers/Microsoft.ContainerRegistry/registries/aaACR</ResourceId>
    <ResourceName>aaACR</ResourceName>
    <ResourceGroup>rgAA</ResourceGroup>
    <Subscription>Visual Studio Enterprise Subscription</Subscription>
    <RegistryUrl>aaacr.azurecr.io</RegistryUrl>
    <UserName />
    <PublishImageTag>latest</PublishImageTag>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <RuntimeIdentifier>linux-x64</RuntimeIdentifier>
    <ProjectGuid>b2ecba31-dc6c-4ce5-beba-ec45e507bbea</ProjectGuid>
    <_TargetId>NetSdkAzureContainerRegistry</_TargetId>
  </PropertyGroup>
</Project>
```

Another ACR one (`zontax/gamesite-aspnetcore`, `IgroNewsUa.pubxml`) is the same but also has `<_IsDockerfilePresent>true</_IsDockerfilePresent>`. So a project with a Dockerfile can still have an SDK-built profile.

Docker Hub, console project (`IRONB0SS/PSXhub`, `registry.hub.docker.com.pubxml`): `WebPublishMethod=Container`, `PublishProvider=ContainerRegistry`, `ContainerPublishMethod=NetSdk`, `RegistryUrl=registry.hub.docker.com`, `PublishImageTag=latest`, `RuntimeIdentifier=linux-x64`, `_TargetId=NetSdkDockerConsoleContainerRegistry`.

`_TargetId` values seen: `NetSdkCustomContainerRegistry`, `NetSdkAzureContainerRegistry`, `NetSdkConsoleCustomContainerRegistry`, `NetSdkDockerConsoleContainerRegistry`. The web Docker Hub id was not found. In a code search for `ContainerPublishMethod` over `.pubxml` files, all 100 matches had the value `NetSdk`.

What these profiles contain, and what they leave out:

- **Registry:** `RegistryUrl` (most examples) or `ContainerRegistry` (the ghcr one). It is a bare host (`aaacr.azurecr.io`, `localhost:5000`), not a URL.
- **Tag:** `PublishImageTag`. In this sample VS never writes `ContainerImageTag(s)`.
- **Configuration:** `LastUsedBuildConfiguration`, not `Configuration`.
- **Runtime:** `RuntimeIdentifier` is `linux-x64`.
- **Image name and base image:** neither `ContainerRepository` nor `ContainerBaseImage` is in VS's profiles. VS keeps "Container Image Distro" in the **project file** as `ContainerBaseImage` (Learn, "Add support for containers"). `ContainerRepository` defaults to the `AssemblyName`. One hand-edited team profile (Vodovoz) has a commented `ContainerRepository`, so people do put it into profiles.
- **Profile name:** VS names the file after the registry host (`localhost_5000`, `registry.hub.docker.com_xpnas`).
- **Credentials:** `<UserName />` is empty for SDK profiles, so no password goes into `.pubxml.user`. VS relies on the docker credential store.

### b) Dockerfile build ("Docker Desktop" container build type): `WebPublishMethod=Custom`, `DockerPublish=true`

`xpnas/inotify`, `Inotify/Properties/PublishProfiles/registry.hub.docker.com_xpnas.pubxml`:

```xml
<Project ToolsVersion="4.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <WebPublishMethod>Custom</WebPublishMethod>
    <DockerPublish>true</DockerPublish>
    <RegistryUrl>https://registry.hub.docker.com/xpnas</RegistryUrl>
    <UserName>xpnas</UserName>
    <PublishImageTag>latest</PublishImageTag>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <ProjectGuid>adf05021-a07e-4231-9959-1f5cee20d7b3</ProjectGuid>
  </PropertyGroup>
</Project>
```

An ACR example of this kind (`vicente-da-silva/dcemv`, `payloolacontreg.pubxml`) has the same shape: `RegistryUrl=https://payloolacontreg.azurecr.io/`, `UserName` set (password in `.pubxml.user`), and `ResourceId` and friends. In this kind the registry is a URL, and the user name means a stored, Windows-encrypted password.

These cannot run outside Visual Studio. The SDK's `Microsoft.NET.Sdk.Publish.targets` turns `DockerPublish=true` into `PublishProtocol=Docker`, and `PublishTargets/Microsoft.NET.Sdk.Publish.Docker.targets` makes `DockerPublish` depend on `DockerComposeBuild`. That target lives only in VS's container tools, so `dotnet publish` cannot do it. (Read in the local SDK 10.0.114.)

Not verified: whether VS 2022/2026 write a `ContainerPublishMethod` value other than `NetSdk` for the "Docker Desktop" build type under `WebPublishMethod=Container`. Searches found none. The rule below treats any value other than `NetSdk` as Dockerfile-based, which is safe either way. One manual check in VS on Windows (make a Docker Desktop-type profile, read the file) would settle it; add it to `docs/manual-testing.md`.

### 1.3 How `dotnet publish -p:PublishProfile=X` runs an SDK profile (local SDK 10.0.114)

- `Sdks/Microsoft.NET.Sdk.Publish/targets/PublishTargets/Microsoft.NET.Sdk.Publish.Container.targets` sets `_DotNetPublishFiles` to `PublishContainer` for `WebPublishMethod=Container`. The SDK's own `PublishProfiles/DefaultContainer.pubxml` is just `<WebPublishMethod>Container</WebPublishMethod>`. Learn ("Publish profiles and targets") says `-p PublishProfile=DefaultContainer` is the same as `-t:PublishContainer`.
- `Containers/build/Microsoft.NET.Build.Containers.targets`, `ComputeContainerConfig`, has a "VS defaults" group:

  ```xml
  <!-- RegistryUrl is used by existing VS targets for Docker builds - this lets us fill that void -->
  <ContainerRegistry Condition="'$(RegistryUrl)' != ''">$(RegistryUrl)</ContainerRegistry>
  <!-- PublishImageTag is used by existing VS targets for Docker builds - this lets us fill that void -->
  <ContainerImageTag Condition="'$(PublishImageTag)' != ''">$(PublishImageTag)</ContainerImageTag>
  ```

  So `RegistryUrl` overrides `ContainerRegistry` when both are set. An empty `<RegistryUrl></RegistryUrl>` is ignored. An empty registry means the image goes to the local daemon (Docker or Podman).
- `Microsoft.NET.Sdk.Publish.props` sets `EnableSdkContainerSupport=true` by default for the projects that import it (Web and Worker SDKs). A plain console app needs `<EnableSdkContainerSupport>true</EnableSdkContainerSupport>` (Learn, overview).

**Conclusion:** our existing task (`dotnet publish <proj> -property:PublishProfile=<Name>`) already builds and pushes a VS-made SDK container profile. Nothing new is needed on the command line.

## 2. What `PublishContainer` needs and supports

Sources: Learn, "Containerize a .NET app reference" (`dotnet/core/containers/publish-configuration`) and ".NET SDK container creation overview" (`dotnet/core/containers/overview`); `dotnet/sdk-container-builds` `docs/RegistryAuthentication.md`; the SDK binaries in `/usr/share/dotnet/sdk/{8.0.133,10.0.114}`.

- **SDK version:** built in since 8.0.200. Before that it needed the `Microsoft.NET.Build.Containers` package. Our target team is on modern .NET only (8 and 10), so we require SDK 8.0.200 or later and do not handle the package case. Multi-RID images (`ContainerRuntimeIdentifiers`) need 8.0.405 or 9.0.102 or later. `DOTNET_CONTAINER_INSECURE_REGISTRIES` needs 9.0.100 or later; with older SDKs the insecure registries come from the Docker/Podman config (8.0.400 or later).
- **Properties for the form:** `ContainerRegistry` (or VS's `RegistryUrl`), `ContainerRepository` (default `AssemblyName`; uppercase and invalid characters are normalized with a message), `ContainerImageTag` / `ContainerImageTags` (or VS's `PublishImageTag`; default `latest`), `ContainerBaseImage` (default inferred: `aspnet`, `runtime` or `runtime-deps` with the TFM's version), `ContainerFamily` (e.g. `alpine`; ignored when `ContainerBaseImage` is set), `ContainerRuntimeIdentifier` (defaults to `RuntimeIdentifier`, else `linux-<SDK arch>`).
- **Other properties** (`ContainerPort`, `ContainerEnvironmentVariable`, `ContainerUser`, labels, `ContainerAppCommand`) are items or properties in the project file. We do not need them in the form.
- **Tarball without any container tool:** `ContainerArchiveOutputPath` (a folder gives `$(ContainerRepository).tar.gz`; one file holds all tags). This needs neither Docker nor Podman, only network access to pull the base image.
- **Local daemon:** an empty registry sends the image to the local tool. `LocalRegistry` = `Docker` | `Podman` (plus `Wslc` and `MacOSContainer` in newer SDKs). It is auto-detected: if `docker` is an alias for `podman`, Podman is used. The SDK 8.0.133 binary already has the `podman` / `Podman` strings and "Cannot find docker/podman executable." The SDK 10 binary has `ImageIndex_PodmanNotSupported`, so a multi-arch image index cannot be loaded into local Podman. Single-RID images can.
- **Push credentials:** the docker `config.json` (`~/.docker/config.json` or `DOCKER_CONFIG`), with `auths`, `credHelpers` and `credsStore` (helpers `docker-credential-*` on `PATH`). The fallback is the environment variables `DOTNET_CONTAINER_REGISTRY_UNAME` / `_PWORD` (also `DOTNET_CONTAINER_PUSH_REGISTRY_*` and `_PULL_REGISTRY_*`, seen in the SDK 10 binary).
- **Podman's credentials:** they work too. The SDK's credential library `Valleysoft.DockerCredsProvider.dll` (in both 8.0.133 and 10.0.114) contains `REGISTRY_AUTH_FILE`, `XDG_RUNTIME_DIR`, `containers` and `auth.json`. That is Podman's auth file (`$XDG_RUNTIME_DIR/containers/auth.json`, which `podman login` writes on Linux), and the SDK's own unit test `AuthHandshakeMessageHandlerTests` feeds credentials through `REGISTRY_AUTH_FILE`. Not checked: the lookup order between that file and `~/.docker/config.json`, and where `podman login` on Windows writes (podman machine).
- **Docker Hub:** since 8.0.100, `ContainerRegistry=docker.io` with `docker login` works (RegistryAuthentication.md). VS writes `registry.hub.docker.com`, which was the login host for 7.0.400 and earlier. Whether a push to that host name works with SDK 8/10 is not verified. If it fails, the form should write `docker.io` for new Docker Hub profiles and leave existing ones as they are.

**Podman for our team: yes.** SDK container publish needs no Docker. A push to a registry uses `podman login` credentials, an image for the local store goes to Podman when that is the only tool (or `docker` is the podman alias, or `LocalRegistry=Podman`), and a tarball needs no tool at all. VS 2026 also lists Podman Desktop as supported for its container tools (Learn, "Quickstart: Container Tools in Visual Studio").

## 3. Proposed design

### Which profiles we run

| Profile | We do |
|---|---|
| `WebPublishMethod=Container` and `ContainerPublishMethod` `NetSdk` or missing (the SDK's `DefaultContainer` shape) | Run it: summary, settings, **Publish** |
| `WebPublishMethod=Container` with another `ContainerPublishMethod` | Refuse: "This profile builds the image from a Dockerfile with Visual Studio's container tools; `dotnet publish` can't. Publish it from Visual Studio, or build it with `docker build` / `podman build`." |
| `WebPublishMethod=Custom` + `DockerPublish=true` | Same refusal (Dockerfile, older VS). Today this shows as target `Custom` |
| ACR profiles (`NetSdkAzureContainerRegistry`, `ResourceId`) | Run them like any registry. Login is the user's job (`az acr login -n <name>` writes docker credentials; the hint names it for `*.azurecr.io`). We do not edit the Azure fields |
| Azure App Service or Container Apps container profiles | Still "publish from Visual Studio" (they deploy after the push) |

Parser: `PublishProfile.target` gains `'Container'` (runnable) and `'Dockerfile'` (refused with its own text). The current generic note stays for ZipDeploy, MSDeploy and FTP.

### Settings (Visual Studio-like, "Show all settings")

- **Registry:** host[:port]; empty means the local Docker/Podman. Stored in the property the profile already has. If both are present, write `RegistryUrl`, because it is the one that wins. New profiles use `RegistryUrl`: 4 of the 5 VS examples use it, and they were also the newer files.
- **Image name:** `ContainerRepository`, written only when it differs from the default. The placeholder shows the project's `AssemblyName` lowercased. We check it with the SDK's rule: lowercase segments split by `/`.
- **Tag:** `PublishImageTag`, as VS writes it. On reading, the order is `ContainerImageTags`, then `ContainerImageTag`, then `PublishImageTag`. Tags with `;` (several) are written to `ContainerImageTags` and `PublishImageTag` is removed; this is shown as a note, since VS has a single tag. Validation: `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$`.
- **Base image:** optional `ContainerBaseImage`. Empty means "Default (inferred from the project)". It goes into the profile, not the project file, so it stays per profile. VS has the same field in the project file, and the summary shows the project's value when the profile has none.
- **Target runtime:** `linux-x64`, `linux-arm64`, `linux-musl-x64`, `linux-musl-arm64` (the container RIDs). Written as `RuntimeIdentifier`, as VS does.
- **Configuration:** written as `LastUsedBuildConfiguration`. The parser must read `LastUsedBuildConfiguration` when `Configuration` is missing (today it would show Release for any value).
- **Optional "Save as a .tar.gz file instead":** `ContainerArchiveOutputPath`. Visual Studio does not offer this, but the SDK honours it in a VS-opened profile too. It makes publishing possible without any container tool, and it is what makes the Windows CI check possible. If the user wants strict VS parity, move it to "On request" and keep it in tests only via `-p:`.

A new profile ("New profile" > **Container registry**) writes VS's shape and names the file like VS does (`<host with : as _>`, `localhost_5000`; the local daemon gives `ContainerProfile`):

```xml
<?xml version="1.0" encoding="utf-8"?>
<!-- https://go.microsoft.com/fwlink/?LinkID=208121. -->
<Project>
  <PropertyGroup>
    <WebPublishMethod>Container</WebPublishMethod>
    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>
    <RegistryUrl>registry.example.com</RegistryUrl>
    <PublishImageTag>latest</PublishImageTag>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <RuntimeIdentifier>linux-x64</RuntimeIdentifier>
    <_TargetId>NetSdkCustomContainerRegistry</_TargetId>
  </PropertyGroup>
</Project>
```

Plain console projects get `NetSdkConsoleCustomContainerRegistry`, and **Publish** first checks `EnableSdkContainerSupport`. If it is missing, we offer to add it to the project file, with a message. No `ProjectGuid` or `UserName`: VS adds what it needs when it opens the profile (to verify in VS).

### Publishing

- Same task as Folder profiles: `dotnet publish <proj> -property:PublishProfile=<Name>`. The task gets `DOTNET_CONTAINER_INSECURE_REGISTRIES` only if the user set it themselves; we add nothing.
- When it is done: "Pushed `<registry>/<image>:<tag>`" with **Copy image name**. For the local daemon: "Loaded into Docker/Podman". For a tarball: **Reveal in Explorer**. The summary shows Target "Container registry", Registry, Image, Tag, Base image, Target runtime, Configuration, and Last published.
- Errors: the SDK's `CONTAINERxxxx` codes go into the Error List through the existing problem matcher (check that the format matches). A `credential_failure` (CONTAINER1001/CONTAINER1002-style codes, to confirm) adds a hint: "Sign in first: `docker login <registry>` or `podman login <registry>` (for Azure: `az acr login -n <name>`)".

### Credentials

We store none and ask for none. The SDK reads the docker credential store, Podman's `auth.json` and `REGISTRY_AUTH_FILE`. We never write `UserName` or `.pubxml.user`, and we keep these files untouched on rename (as today).

### Effort: S-M (about 2 days including checks, docs and zh-cn)

Parser and writer: about 0.5 day. Panel and form: about 0.5 to 1 day. Tests, Playwright, docs, GIF, l10n: about 1 day.

### Tests

Unit tests (`src/test/unit/services/build/publish/publishProfiles.test.ts`, `src/test/unit/webview/publish-view/*`, `PublishPanel.test.ts`):

1. Parse each quoted VS example (ghcr `ContainerRegistry`, `localhost_5000` `RegistryUrl`, ACR with `ResourceId`, Docker Hub console, `DefaultContainer` without `ContainerPublishMethod`) as `Container` with the right registry, tag, RID and configuration.
2. Parse `Custom` + `DockerPublish=true` and `Container` + non-`NetSdk` as `Dockerfile`. They are refused, and **Publish** is disabled with the Dockerfile text.
3. When both `RegistryUrl` and `ContainerRegistry` are set, the shown and edited registry is `RegistryUrl`.
4. Tag reading order, plus writing several tags (moves to `ContainerImageTags`, removes `PublishImageTag`).
5. Editing keeps unknown properties, `ResourceId` and friends, comments, `Import`s (the Vodovoz shape) and line endings.
6. New-profile XML equals the template above; console projects get the console `_TargetId`; names follow `localhost_5000` / `ContainerProfile`, then `1`, `2`, ...
7. Validation of image name and tag; `LastUsedBuildConfiguration` read.
8. `dotnetTaskArgs` for a container profile has no `PublishDir` override.
9. The console project without `EnableSdkContainerSupport` gets the offer.
10. i18n coverage (new strings in `l10n/bundle.l10n.zh-cn.json`), `docs/publish.md` updated.

Playwright (`scripts/spikes/playwright/check-publish.mjs`, new part "container", or `check-publish-container.mjs`):

- **Both OSes:** create a container profile for `Shop.Web` in the form, with tarball on (`ContainerArchiveOutputPath` = `bin/container/`) and runtime `linux-x64`. Then **Publish**, and check that `bin/container/shop-web.tar.gz` (the name follows the repository) exists and contains a `manifest.json` (read with Node's `zlib` and a small tar reader; no container tool needed). Then check that the file opens again with the same settings. It needs network access to `mcr.microsoft.com` for the base image, which the runners have.
- **Refusal (both OSes):** drop the quoted `Custom` + `DockerPublish` file into the profiles folder. It shows the Dockerfile text and **Publish** is disabled.
- **Linux only, registry push:** `ubuntu-latest` has Docker 28.0.4 and Podman 4.9.3 (runner image readme, Ubuntu 24.04). Start `registry:2` as a job service container (`services:` in `playwright.yml`, port 5000), or with `podman run -d -p 5000:5000 registry:2` in a step. Set `DOTNET_CONTAINER_INSECURE_REGISTRIES=localhost:5000` (SDK 10 is installed). Make a profile with registry `localhost:5000`, **Publish**, then check that `curl http://localhost:5000/v2/shop-web/tags/list` lists `latest`. Skipped on Windows with a logged reason: `windows-latest` (Windows Server 2025) has Docker 29.7.2 but no Podman and no Linux container support in its engine (Windows containers only), so `registry:2` cannot run there. Locally the same part runs against a registry the developer starts with Podman. It is gated by an environment variable, since agents must not start containers on the user's desktop without being asked.

### Open points to check in Visual Studio (manual-testing entries)

1. Our new profile opens in VS 2022/2026 as "Docker Container Registry > Other" with registry and tag filled in, and VS publishes it.
2. Which `ContainerPublishMethod` value, if any, VS writes for the "Docker Desktop" (Dockerfile) build type.
3. Whether a push to `registry.hub.docker.com` (VS's Docker Hub value) works with SDK 8 and 10, or needs `docker.io`.
4. Where `podman login` on Windows writes, and whether the SDK finds it there.

## Prior art

[Pubwiz](https://github.com/SaifAqqad/Pubwiz) (Unlicense, a "publish wizard for .NET" tool) reads and writes the same VS shape. It reads the registry from `ContainerRegistry` or else `RegistryUrl` (stripping a scheme and trailing `/`), and tags from `ContainerImageTags`, then `ContainerImageTag`, then `PublishImageTag`. It writes `_TargetId` `NetSdkCustomContainerRegistry` or `NetSdkAzureContainerRegistry`, and also has tarball and local-tool destinations. It is worth reading when implementing (`src/Pubwiz.Core/Targets/Containers/ContainerProfile.cs`). Note one difference: it prefers `ContainerRegistry`, while the SDK lets `RegistryUrl` win.

## Sources

- Learn: [Containerize a .NET app reference](https://learn.microsoft.com/dotnet/core/containers/publish-configuration); [.NET SDK container creation overview](https://learn.microsoft.com/dotnet/core/containers/overview); [Visual Studio publish profiles](https://learn.microsoft.com/aspnet/core/host-and-deploy/visual-studio-publish-profiles); [.NET publishing overview, Container deployment](https://learn.microsoft.com/dotnet/core/deploying/#container-deployment); [Build a container project from the command line](https://learn.microsoft.com/visualstudio/containers/container-build-from-command-line); [Add support for containers](https://learn.microsoft.com/visualstudio/containers/add-container-support); [Deploy multiple containers to Azure Container Apps](https://learn.microsoft.com/visualstudio/containers/deploy-multicontainer-azure-container-apps) (".NET SDK if you don't have a Dockerfile, or Docker Desktop if you do"); [Quickstart: Container Tools](https://learn.microsoft.com/visualstudio/containers/container-tools) (Podman Desktop, VS 2026)
- [dotnet/sdk-container-builds RegistryAuthentication.md](https://github.com/dotnet/sdk-container-builds/blob/main/docs/RegistryAuthentication.md)
- dotnet/sdk `test/Microsoft.NET.Build.Containers.UnitTests/AuthHandshakeMessageHandlerTests.cs` (`REGISTRY_AUTH_FILE`)
- Local SDK files: `sdk/10.0.114/Sdks/Microsoft.NET.Sdk.Publish/targets/{Microsoft.NET.Sdk.Publish.targets,Microsoft.NET.Sdk.Publish.props,PublishTargets/*.Container.targets,PublishTargets/*.Docker.targets,PublishProfiles/DefaultContainer.pubxml}`, `sdk/10.0.114/Containers/build/Microsoft.NET.Build.Containers.targets`, and the strings of `Valleysoft.DockerCredsProvider.dll` and `Microsoft.NET.Build.Containers.dll` in 8.0.133 and 10.0.114
- Example profiles (GitHub): `microsoft/mcp-gateway` (`github.pubxml`, `localhost_5000.pubxml`), `larrywa/testforcopilot` (`aaACR.pubxml`), `zontax/gamesite-aspnetcore` (`IgroNewsUa.pubxml`), `IRONB0SS/PSXhub` (`registry.hub.docker.com.pubxml`), `VodovozOrganization/Vodovoz` (`registry-dev.pubxml`, `local-image-dev.pubxml`), `xpnas/inotify` and `vicente-da-silva/dcemv` (Dockerfile `DockerPublish` ones)
- Runner images: [Ubuntu 24.04](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md), [Windows Server 2025](https://github.com/actions/runner-images/blob/main/images/windows/Windows2025-Readme.md)
