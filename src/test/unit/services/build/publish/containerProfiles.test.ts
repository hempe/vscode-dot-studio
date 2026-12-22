import * as path from 'path';
import {
    applyContainerSettings, containerArchiveFile, containerImageName, containerProfileName, containerProfileXml, defaultContainerRepository,
    defaultContainerSettings, isConsoleProject, needsContainerSupport, parseProfile, publishConfiguration,
} from '../../../../../services/build/publish/publishProfiles';

// Container registry profiles as Visual Studio wrote them (found on GitHub, see docs/superpowers/plans/2026-12-17-container-publish-research.md)

/** "Other Docker Container Registry", GitHub's registry (microsoft/mcp-gateway, github.pubxml) */
const ghcr = `<?xml version="1.0" encoding="utf-8"?>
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
</Project>`;

/** The same repository's localhost_5000.pubxml */
const localhost = ghcr.replace('<ContainerRegistry>ghcr.io</ContainerRegistry>', '<RegistryUrl>localhost:5000</RegistryUrl>');

/** Azure Container Registry (larrywa/testforcopilot, aaACR.pubxml) */
const acr = `<Project>
  <PropertyGroup>
    <WebPublishMethod>Container</WebPublishMethod>
    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>
    <ResourceId>/subscriptions/0000/resourceGroups/rgAA/providers/Microsoft.ContainerRegistry/registries/aaACR</ResourceId>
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
</Project>`;

/** Docker Hub, console project (IRONB0SS/PSXhub, registry.hub.docker.com.pubxml) */
const dockerHubConsole = `<Project>
  <PropertyGroup>
    <WebPublishMethod>Container</WebPublishMethod>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>
    <RegistryUrl>registry.hub.docker.com</RegistryUrl>
    <PublishImageTag>latest</PublishImageTag>
    <LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration>
    <RuntimeIdentifier>linux-arm64</RuntimeIdentifier>
    <_TargetId>NetSdkDockerConsoleContainerRegistry</_TargetId>
  </PropertyGroup>
</Project>`;

/** The SDK's own DefaultContainer.pubxml */
const sdkDefault = '<Project><PropertyGroup><WebPublishMethod>Container</WebPublishMethod></PropertyGroup></Project>';

/** Visual Studio's Docker build from a Dockerfile, older versions (xpnas/inotify) */
const dockerfile = `<Project ToolsVersion="4.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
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
</Project>`;

const parse = (xml: string) => parseProfile(xml, '/repo/Web/Properties/PublishProfiles/X.pubxml');

describe('container registry profiles', () => {
    describe('reading the profiles Visual Studio made', () => {
        it('GitHub registry (ContainerRegistry)', () => {
            const profile = parse(ghcr);
            expect(profile.target).toBe('Container');
            expect(profile.container).toEqual({
                registry: 'ghcr.io', repository: undefined, tag: 'latest', baseImage: undefined, runtimeIdentifier: 'linux-x64', configuration: 'Release', archiveOutputPath: undefined,
            });
        });

        it('a local registry (RegistryUrl)', () => {
            expect(parse(localhost).container).toMatchObject({ registry: 'localhost:5000', tag: 'latest' });
        });

        it('Azure Container Registry, run like any registry', () => {
            expect(parse(acr)).toMatchObject({ target: 'Container', container: { registry: 'aaacr.azurecr.io' } });
        });

        it('Docker Hub, console project; LastUsedBuildConfiguration is the configuration', () => {
            const profile = parse(dockerHubConsole);
            expect(profile.container).toMatchObject({ registry: 'registry.hub.docker.com', runtimeIdentifier: 'linux-arm64', configuration: 'Debug' });
            expect(profile.settings.configuration).toBe('Debug');
        });

        it("the SDK's DefaultContainer (no ContainerPublishMethod): the local Docker or Podman", () => {
            expect(parse(sdkDefault)).toMatchObject({ target: 'Container', container: { registry: '', tag: 'latest', runtimeIdentifier: 'linux-x64', configuration: 'Release' } });
        });

        it('RegistryUrl wins over ContainerRegistry, as in the SDK; an empty RegistryUrl does not', () => {
            const both = ghcr.replace('<UserName />', '<RegistryUrl>myacr.azurecr.io</RegistryUrl>');
            expect(parse(both).container?.registry).toBe('myacr.azurecr.io');
            expect(parse(ghcr.replace('<UserName />', '<RegistryUrl></RegistryUrl>')).container?.registry).toBe('ghcr.io');
        });

        it('tags: ContainerImageTags, then PublishImageTag, then ContainerImageTag', () => {
            const withTags = (extra: string) => parse(sdkDefault.replace('</PropertyGroup>', `${extra}</PropertyGroup>`)).container?.tag;
            expect(withTags('<ContainerImageTag>a</ContainerImageTag>')).toBe('a');
            expect(withTags('<ContainerImageTag>a</ContainerImageTag><PublishImageTag>b</PublishImageTag>')).toBe('b');
            expect(withTags('<ContainerImageTags>c;d</ContainerImageTags><PublishImageTag>b</PublishImageTag>')).toBe('c;d');
        });

        it('image name, base image and the .tar.gz option', () => {
            const xml = sdkDefault.replace('</PropertyGroup>', '<ContainerRepository>team/shop</ContainerRepository><ContainerBaseImage>mcr.microsoft.com/dotnet/aspnet:10.0-alpine</ContainerBaseImage><ContainerArchiveOutputPath>bin/container/</ContainerArchiveOutputPath></PropertyGroup>');
            expect(parse(xml).container).toMatchObject({ repository: 'team/shop', baseImage: 'mcr.microsoft.com/dotnet/aspnet:10.0-alpine', archiveOutputPath: 'bin/container/' });
        });
    });

    describe('refused: Dockerfile builds and deploying targets', () => {
        it("Custom + DockerPublish (Visual Studio's Docker build) is a Dockerfile profile", () => {
            expect(parse(dockerfile)).toMatchObject({ target: 'Dockerfile' });
            expect(parse(dockerfile).container).toBeUndefined();
        });

        it('Container with a ContainerPublishMethod other than NetSdk is a Dockerfile profile', () => {
            expect(parse(ghcr.replace('>NetSdk<', '>DockerDesktop<')).target).toBe('Dockerfile');
        });

        it('a container profile that deploys to Azure after the push stays with Visual Studio', () => {
            expect(parse(acr.replace('<PublishProvider>ContainerRegistry</PublishProvider>', '<PublishProvider>AzureWebSite</PublishProvider>')).target).toBe('AzureWebSite');
        });

        it('Custom without DockerPublish is still the generic other target', () => {
            expect(parse('<Project><PropertyGroup><WebPublishMethod>Custom</WebPublishMethod></PropertyGroup></Project>').target).toBe('Custom');
        });
    });

    it('the configuration for dotnet publish: Configuration, else LastUsedBuildConfiguration (dotnet publish ignores the profile\'s Configuration, #123)', () => {
        expect(publishConfiguration(dockerHubConsole)).toBe('Debug');
        expect(publishConfiguration('<Project><PropertyGroup><Configuration>Debug</Configuration></PropertyGroup></Project>')).toBe('Debug');
        expect(publishConfiguration('<Project><PropertyGroup><Configuration>Release</Configuration><LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration></PropertyGroup></Project>')).toBe('Release');
        expect(publishConfiguration(sdkDefault)).toBeUndefined();
    });

    describe('editing', () => {
        const settingsOf = (xml: string) => parse(xml).container!;

        it('changes only what changed and keeps ResourceId, UserName, comments and the rest', () => {
            const changed = applyContainerSettings(acr, { ...settingsOf(acr), tag: 'v2', runtimeIdentifier: 'linux-arm64', configuration: 'Debug' }, 'web');
            expect(changed).toBe(acr
                .replace('<PublishImageTag>latest</PublishImageTag>', '<PublishImageTag>v2</PublishImageTag>')
                .replace('<RuntimeIdentifier>linux-x64</RuntimeIdentifier>', '<RuntimeIdentifier>linux-arm64</RuntimeIdentifier>')
                .replace('<LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>', '<LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration>'));
            expect(applyContainerSettings(acr, settingsOf(acr), 'web')).toBe(acr);
        });

        it('keeps Imports, comments and Windows line endings (a hand-edited team profile)', () => {
            const team = [
                '<?xml version="1.0" encoding="utf-8"?>',
                '<Project>',
                '  <Import Project="..\\..\\..\\container.props" />',
                '  <PropertyGroup>',
                '    <WebPublishMethod>Container</WebPublishMethod>',
                '    <ContainerPublishMethod>NetSdk</ContainerPublishMethod>',
                '    <RegistryUrl>registry-dev.example.com</RegistryUrl>',
                '    <!--<ContainerRepository>vodovoz/api</ContainerRepository>-->',
                '    <PublishImageTag>dev</PublishImageTag>',
                '  </PropertyGroup>',
                '</Project>',
                '',
            ].join('\r\n');
            expect(settingsOf(team).repository).toBeUndefined();
            const changed = applyContainerSettings(team, { ...settingsOf(team), registry: 'registry.example.com', repository: 'shop/api' }, 'web');
            expect(changed).toContain('<Import Project="..\\..\\..\\container.props" />');
            expect(changed).toContain('<!--<ContainerRepository>vodovoz/api</ContainerRepository>-->');
            expect(changed).toContain('    <RegistryUrl>registry.example.com</RegistryUrl>\r\n');
            expect(changed).toContain('    <ContainerRepository>shop/api</ContainerRepository>\r\n');
            expect(changed.replace(/\r\n/g, '')).not.toContain('\n');
        });

        it('writes the registry into the property the profile has; both when it has both', () => {
            expect(applyContainerSettings(ghcr, { ...settingsOf(ghcr), registry: 'docker.io' }, 'web')).toContain('<ContainerRegistry>docker.io</ContainerRegistry>');
            expect(applyContainerSettings(ghcr, { ...settingsOf(ghcr), registry: 'docker.io' }, 'web')).not.toContain('RegistryUrl');
            const both = ghcr.replace('<UserName />', '<RegistryUrl>myacr.azurecr.io</RegistryUrl>');
            const emptied = applyContainerSettings(both, { ...settingsOf(both), registry: '' }, 'web');
            expect(parse(emptied).container?.registry).toBe('');
            const moved = applyContainerSettings(both, { ...settingsOf(both), registry: 'other.io' }, 'web');
            expect(moved).toContain('<RegistryUrl>other.io</RegistryUrl>');
            expect(moved).toContain('<ContainerRegistry>other.io</ContainerRegistry>');
        });

        it('writes an empty <RegistryUrl /> as a property, not a second one', () => {
            const selfClosing = sdkDefault.replace('</PropertyGroup>', '<RegistryUrl /></PropertyGroup>');
            const changed = applyContainerSettings(selfClosing, { ...settingsOf(selfClosing), registry: 'localhost:5000' }, 'web');
            expect(changed.match(/RegistryUrl/g)).toHaveLength(2);
            expect(parse(changed).container?.registry).toBe('localhost:5000');
        });

        it('writes the image name only when it is not the default', () => {
            expect(applyContainerSettings(ghcr, { ...settingsOf(ghcr), repository: 'web' }, 'web')).not.toContain('ContainerRepository');
            expect(applyContainerSettings(ghcr, { ...settingsOf(ghcr), repository: 'team/web' }, 'web')).toContain('<ContainerRepository>team/web</ContainerRepository>');
            const named = applyContainerSettings(ghcr, { ...settingsOf(ghcr), repository: 'team/web' }, 'web');
            expect(applyContainerSettings(named, { ...settingsOf(named), repository: '' }, 'web')).not.toContain('ContainerRepository');
        });

        it('several tags go into ContainerImageTags; one tag back into PublishImageTag', () => {
            const many = applyContainerSettings(ghcr, { ...settingsOf(ghcr), tag: '1.2; latest' }, 'web');
            expect(many).toContain('<ContainerImageTags>1.2;latest</ContainerImageTags>');
            expect(many).not.toContain('PublishImageTag');
            const one = applyContainerSettings(many, { ...settingsOf(many), tag: '1.3' }, 'web');
            expect(one).toContain('<PublishImageTag>1.3</PublishImageTag>');
            expect(one).not.toContain('ContainerImageTags');
        });

        it('keeps the SDK\'s ContainerImageTag in a profile that has only that', () => {
            const sdkTag = sdkDefault.replace('</PropertyGroup>', '<ContainerImageTag>a</ContainerImageTag></PropertyGroup>');
            const changed = applyContainerSettings(sdkTag, { ...settingsOf(sdkTag), tag: 'b' }, 'web');
            expect(changed).toContain('<ContainerImageTag>b</ContainerImageTag>');
            expect(changed).not.toContain('PublishImageTag');
        });

        it('base image and the .tar.gz option are added and removed', () => {
            const added = applyContainerSettings(ghcr, { ...settingsOf(ghcr), baseImage: 'mcr.microsoft.com/dotnet/aspnet:10.0-alpine', archiveOutputPath: 'bin/container/' }, 'web');
            expect(parse(added).container).toMatchObject({ baseImage: 'mcr.microsoft.com/dotnet/aspnet:10.0-alpine', archiveOutputPath: 'bin/container/' });
            const removed = applyContainerSettings(added, { ...settingsOf(ghcr) }, 'web');
            expect(parse(removed).container).toEqual(parse(ghcr).container);
            expect(removed).not.toContain('ContainerArchiveOutputPath');
        });

        it('a .tar.gz profile has no registry (the SDK writes the file and ignores it)', () => {
            const archived = applyContainerSettings(ghcr, { ...settingsOf(ghcr), archiveOutputPath: 'bin/container/' }, 'web');
            expect(archived).not.toMatch(/RegistryUrl|<ContainerRegistry/);
            expect(parse(archived).container).toMatchObject({ registry: '', archiveOutputPath: 'bin/container/' });
            const both = sdkDefault.replace('</PropertyGroup>', '<RegistryUrl>a.io</RegistryUrl><ContainerRegistry>a.io</ContainerRegistry></PropertyGroup>');
            expect(applyContainerSettings(both, { ...settingsOf(both), archiveOutputPath: 'out/' }, 'web')).not.toMatch(/RegistryUrl|<ContainerRegistry/);
        });

        it('a profile with Configuration keeps it there', () => {
            const xml = sdkDefault.replace('</PropertyGroup>', '<Configuration>Release</Configuration></PropertyGroup>');
            const changed = applyContainerSettings(xml, { ...settingsOf(xml), configuration: 'Debug' }, 'web');
            expect(changed).toContain('<Configuration>Debug</Configuration>');
            expect(changed).not.toContain('LastUsedBuildConfiguration');
        });
    });

    describe('new profiles', () => {
        it("are written in Visual Studio's shape", () => {
            const xml = containerProfileXml({ ...defaultContainerSettings('x64'), registry: 'registry.example.com' }, 'shop-web');
            expect(xml).toBe(`<?xml version="1.0" encoding="utf-8"?>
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
`);
            expect(parse(xml)).toMatchObject({ target: 'Container', container: { registry: 'registry.example.com', tag: 'latest', runtimeIdentifier: 'linux-x64', configuration: 'Release' } });
        });

        it('for the local Docker or Podman, with a .tar.gz, for console projects', () => {
            const xml = containerProfileXml({ ...defaultContainerSettings('arm64'), archiveOutputPath: 'bin/container/', repository: 'shop' }, 'shop-web', true);
            expect(xml).not.toContain('RegistryUrl');
            expect(xml).toContain('<RuntimeIdentifier>linux-arm64</RuntimeIdentifier>');
            expect(xml).toContain('<_TargetId>NetSdkConsoleCustomContainerRegistry</_TargetId>');
            expect(xml).toContain('    <ContainerRepository>shop</ContainerRepository>\n    <ContainerArchiveOutputPath>bin/container/</ContainerArchiveOutputPath>\n  </PropertyGroup>');
        });

        it('are named after the registry, like Visual Studio; ContainerProfile without one', () => {
            const settings = defaultContainerSettings('x64');
            expect(containerProfileName({ ...settings, registry: 'localhost:5000' }, [])).toBe('localhost_5000');
            expect(containerProfileName({ ...settings, registry: 'ghcr.io' }, ['ghcr.io', 'GHCR.io1'])).toBe('ghcr.io2');
            expect(containerProfileName(settings, ['FolderProfile'])).toBe('ContainerProfile');
            expect(containerProfileName({ ...settings, registry: 'ghcr.io', archiveOutputPath: 'bin/c/' }, ['ContainerProfile'])).toBe('ContainerProfile1');
        });
    });

    it("the default image name is the SDK's: the assembly name, lowercase, other characters as -", () => {
        expect(defaultContainerRepository('/r/Shop.Web/Shop.Web.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web" />')).toBe('shop-web');
        expect(defaultContainerRepository('/r/A/A.csproj', '<Project><PropertyGroup><AssemblyName>My_Api</AssemblyName></PropertyGroup></Project>')).toBe('my-api');
    });

    it('the image name and the .tar.gz file', () => {
        const settings = { ...defaultContainerSettings('x64'), registry: 'localhost:5000', tag: 'v1;latest' };
        expect(containerImageName(settings, 'shop-web')).toBe('localhost:5000/shop-web:v1');
        expect(containerImageName({ ...settings, archiveOutputPath: 'bin/container/' }, 'shop-web')).toBe('shop-web:v1');
        expect(containerImageName({ ...settings, registry: '', repository: 'team/shop' }, 'shop-web')).toBe('team/shop:v1');
        // The SDK writes <folder>/<repository>.tar.gz, a repository with a path in subfolders (SDK 10.0.1xx)
        expect(containerArchiveFile('/repo/Web/Web.csproj', 'bin/container/', 'team/shop')).toBe(path.resolve('/repo/Web/bin/container/team/shop.tar.gz'));
        expect(containerArchiveFile('/repo/Web/Web.csproj', 'out\\image.tar.gz', 'web')).toBe(path.resolve('/repo/Web/out/image.tar.gz'));
    });

    it('a console project needs EnableSdkContainerSupport; web and worker projects have it', () => {
        expect(needsContainerSupport('<Project Sdk="Microsoft.NET.Sdk.Web" />')).toBe(false);
        expect(needsContainerSupport('<Project Sdk="Microsoft.NET.Sdk.Worker" />')).toBe(false);
        expect(needsContainerSupport('<Project Sdk="Microsoft.NET.Sdk" />')).toBe(true);
        expect(needsContainerSupport('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><EnableSdkContainerSupport>true</EnableSdkContainerSupport></PropertyGroup></Project>')).toBe(false);
        expect(needsContainerSupport('<Project Sdk="Microsoft.NET.Sdk" />', ['<Project><PropertyGroup><EnableSdkContainerSupport>true</EnableSdkContainerSupport></PropertyGroup></Project>'])).toBe(false);
        expect(isConsoleProject('<Project Sdk="Microsoft.NET.Sdk" />')).toBe(true);
        expect(isConsoleProject('<Project Sdk="Microsoft.NET.Sdk.Web" />')).toBe(false);
    });

    it('reads the SDK from <Sdk Name> elements and single-quoted attributes too', () => {
        expect(needsContainerSupport('<Project><Sdk Name="Microsoft.NET.Sdk" /></Project>')).toBe(true);
        expect(needsContainerSupport('<Project Sdk=\'Microsoft.NET.Sdk\' />')).toBe(true);
        expect(needsContainerSupport('<Project><Sdk Name=\'Microsoft.NET.Sdk.Web\' /></Project>')).toBe(false);
        expect(isConsoleProject('<Project><Sdk Name="Microsoft.NET.Sdk.Web" /></Project>')).toBe(false);
        expect(isConsoleProject('<Project Sdk=\'Microsoft.NET.Sdk.Razor\' />')).toBe(false);
    });
});
