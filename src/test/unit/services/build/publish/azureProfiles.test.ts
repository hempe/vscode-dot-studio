import {
    applyAzureBuildSettings, azureProfileName, azureProfileXml, azureSettingsOf, parseResourceId, AzureWebApp,
} from '../../../../../services/build/publish/azureProfiles';
import { parseProfile } from '../../../../../services/build/publish/publishProfiles';

const SUB = '6f1c2d3e-0000-4000-8000-00000000aaaa';
const ID = `/subscriptions/${SUB}/resourceGroups/shop-rg/providers/Microsoft.Web/sites/shop`;

// Azure App Service (Linux) as Visual Studio 2022 writes it (Publish > Azure > Azure App Service (Linux))
const vsLinux = `<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
    <WebPublishMethod>ZipDeploy</WebPublishMethod>
    <IsLinux>true</IsLinux>
    <ResourceId>${ID}</ResourceId>
    <ResourceGroup>shop-rg</ResourceGroup>
    <PublishProvider>AzureWebSite</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <SiteUrlToLaunchAfterPublish>https://shop.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <ProjectGuid>6d4b1c8e-0000-4000-8000-000000000001</ProjectGuid>
    <PublishUrl>https://shop.scm.azurewebsites.net/</PublishUrl>
    <UserName>$shop</UserName>
    <_SavePWD>true</_SavePWD>
    <_DestinationType>AzureWebSite</_DestinationType>
    <InstallAspNetCoreSiteExtension>false</InstallAspNetCoreSiteExtension>
  </PropertyGroup>
</Project>`;

// Azure App Service (Windows): Web Deploy, to a deployment slot
const vsWindowsSlot = `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <PropertyGroup>
    <WebPublishMethod>MSDeploy</WebPublishMethod>
    <ResourceId>${ID}/slots/staging</ResourceId>
    <ResourceGroup>shop-rg</ResourceGroup>
    <PublishProvider>AzureWebSite</PublishProvider>
    <LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <SiteUrlToLaunchAfterPublish>https://shop-staging.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <LaunchSiteAfterPublish>false</LaunchSiteAfterPublish>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <MSDeployServiceURL>shop-staging.scm.azurewebsites.net:443</MSDeployServiceURL>
    <DeployIisAppPath>shop__staging</DeployIisAppPath>
    <RemoteSitePhysicalPath />
    <SkipExtraFilesOnServer>true</SkipExtraFilesOnServer>
    <MSDeployPublishMethod>WMSVC</MSDeployPublishMethod>
    <EnableMSDeployBackup>true</EnableMSDeployBackup>
    <UserName>$shop__staging</UserName>
    <_SavePWD>true</_SavePWD>
  </PropertyGroup>
</Project>`;

// An older profile (imported .publishsettings): no ResourceId, no PublishProvider
const imported = `<Project>
  <PropertyGroup>
    <WebPublishMethod>MSDeploy</WebPublishMethod>
    <SiteUrlToLaunchAfterPublish>http://legacy.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <MSDeployServiceURL>https://legacy.scm.azurewebsites.net:443/msdeploy.axd</MSDeployServiceURL>
    <DeployIisAppPath>legacy</DeployIisAppPath>
  </PropertyGroup>
</Project>`;

const linuxApp: AzureWebApp = {
    id: ID, name: 'shop', subscriptionId: SUB, resourceGroup: 'shop-rg', linux: true,
    defaultHostName: 'shop.azurewebsites.net', scmHost: 'shop.scm.azurewebsites.net', location: 'West Europe',
};

describe('Azure App Service profiles', () => {
    it('are a target of their own: Visual Studio\'s Zip Deploy and Web Deploy profiles of Azure', () => {
        expect(parseProfile(vsLinux, '/p/shop - Zip Deploy.pubxml').target).toBe('Azure');
        expect(parseProfile(vsWindowsSlot, '/p/shop - Web Deploy.pubxml').target).toBe('Azure');
        expect(parseProfile(imported, '/p/legacy.pubxml').target).toBe('Azure');
        // Web Deploy to an IIS server of one's own and FTP stay Visual Studio's
        expect(parseProfile('<Project><PropertyGroup><WebPublishMethod>MSDeploy</WebPublishMethod><MSDeployServiceURL>iis.contoso.local</MSDeployServiceURL></PropertyGroup></Project>', '/p/Iis.pubxml').target).toBe('MSDeploy');
        expect(parseProfile('<Project><PropertyGroup><WebPublishMethod>FTP</WebPublishMethod><PublishProvider>AzureWebSite</PublishProvider></PropertyGroup></Project>', '/p/Ftp.pubxml').target).toBe('FTP');
    });

    it('reads a Linux profile', () => {
        expect(azureSettingsOf(vsLinux)).toEqual({
            resourceId: ID, subscriptionId: SUB, resourceGroup: 'shop-rg', appName: 'shop', slot: undefined, linux: true, method: 'ZipDeploy',
            siteUrl: 'https://shop.azurewebsites.net', launchSite: true, scmHost: 'shop.scm.azurewebsites.net',
        });
    });

    it('reads a Windows profile of a deployment slot', () => {
        expect(azureSettingsOf(vsWindowsSlot)).toEqual({
            resourceId: `${ID}/slots/staging`, subscriptionId: SUB, resourceGroup: 'shop-rg', appName: 'shop', slot: 'staging', linux: false, method: 'MSDeploy',
            siteUrl: 'https://shop-staging.azurewebsites.net', launchSite: false, scmHost: 'shop-staging.scm.azurewebsites.net',
        });
    });

    it('reads an imported profile without a ResourceId: the Kudu host from MSDeployServiceURL', () => {
        expect(azureSettingsOf(imported)).toMatchObject({ resourceId: undefined, appName: 'legacy', scmHost: 'legacy.scm.azurewebsites.net', launchSite: false });
    });

    it('finds the Kudu host from DeployIisAppPath when nothing else names it (app__slot is app-slot)', () => {
        const xml = '<Project><PropertyGroup><WebPublishMethod>MSDeploy</WebPublishMethod><PublishProvider>AzureWebSite</PublishProvider><DeployIisAppPath>shop__qa</DeployIisAppPath></PropertyGroup></Project>';
        expect(azureSettingsOf(xml)).toMatchObject({ appName: 'shop', slot: 'qa', scmHost: 'shop-qa.scm.azurewebsites.net' });
    });

    it('parses resource ids of apps and slots, any case', () => {
        expect(parseResourceId(ID)).toEqual({ subscriptionId: SUB, resourceGroup: 'shop-rg', appName: 'shop', slot: undefined });
        expect(parseResourceId(`${ID.toLowerCase()}/SLOTS/qa`)).toEqual({ subscriptionId: SUB.toLowerCase(), resourceGroup: 'shop-rg', appName: 'shop', slot: 'qa' });
        expect(parseResourceId('/subscriptions/x/resourceGroups/y')).toBeUndefined();
    });

    it('writes a Linux profile as Visual Studio does, without a user name or password', () => {
        expect(azureProfileXml(linuxApp, 'Release')).toBe(`<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
    <WebPublishMethod>ZipDeploy</WebPublishMethod>
    <IsLinux>true</IsLinux>
    <ResourceId>${ID}</ResourceId>
    <ResourceGroup>shop-rg</ResourceGroup>
    <PublishProvider>AzureWebSite</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <SiteUrlToLaunchAfterPublish>https://shop.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <PublishUrl>https://shop.scm.azurewebsites.net/</PublishUrl>
    <_TargetId>AzureWebAppLinux</_TargetId>
  </PropertyGroup>
</Project>
`);
    });

    it('writes a Windows profile with Web Deploy\'s settings, read back as the same app', () => {
        const xml = azureProfileXml({ ...linuxApp, linux: false }, 'Debug');
        expect(xml).toContain('<WebPublishMethod>MSDeploy</WebPublishMethod>');
        expect(xml).toContain('<MSDeployServiceURL>shop.scm.azurewebsites.net:443</MSDeployServiceURL>');
        expect(xml).toContain('<DeployIisAppPath>shop</DeployIisAppPath>');
        expect(xml).toContain('<RemoteSitePhysicalPath />');
        expect(xml).toContain('<SkipExtraFilesOnServer>true</SkipExtraFilesOnServer>');
        expect(xml).toContain('<MSDeployPublishMethod>WMSVC</MSDeployPublishMethod>');
        expect(xml).toContain('<_TargetId>AzureWebApp</_TargetId>');
        expect(xml).not.toMatch(/IsLinux|UserName|_SavePWD|Password/);
        expect(azureSettingsOf(xml)).toMatchObject({ resourceId: ID, appName: 'shop', linux: false, method: 'MSDeploy', scmHost: 'shop.scm.azurewebsites.net' });
        expect(parseProfile(xml, '/p/x.pubxml').settings.configuration).toBe('Debug');
    });

    it('names new profiles as Visual Studio does', () => {
        expect(azureProfileName(linuxApp, [])).toBe('shop - Zip Deploy');
        expect(azureProfileName({ ...linuxApp, linux: false }, ['shop - Web Deploy'])).toBe('shop - Web Deploy1');
    });

    it('saves the build settings and keeps everything else', () => {
        const xml = applyAzureBuildSettings(vsLinux, { configuration: 'Debug', targetFramework: 'net10.0', selfContained: true, runtimeIdentifier: 'linux-x64' });
        expect(xml).toContain('<LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration>');
        expect(xml).toContain('<TargetFramework>net10.0</TargetFramework>');
        expect(xml).toContain('<SelfContained>true</SelfContained>');
        expect(xml).toContain('<RuntimeIdentifier>linux-x64</RuntimeIdentifier>');
        expect(xml).toContain('<UserName>$shop</UserName>');
        expect(xml).not.toContain('<Configuration>');
        const back = applyAzureBuildSettings(xml, { configuration: 'Release', selfContained: false });
        expect(back).not.toMatch(/TargetFramework|RuntimeIdentifier/);
        expect(back).toContain('<SelfContained>false</SelfContained>');
    });
});
