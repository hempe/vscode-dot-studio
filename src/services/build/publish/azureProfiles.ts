import { hasProperty, property, setProperty } from './pubxml';
import type { AzureBuildSettings, AzureSettings, AzureWebApp } from '../../../types/publish';

export type { AzureBuildSettings, AzureSettings, AzureWebApp };

const isTrue = (value: string | undefined) => value?.toLowerCase() === 'true';

/** The host of a URL or `host:port` without scheme, port and path, lowercase */
const hostOf = (value: string) => value.trim().replace(/^[a-z]+:\/\//i, '').replace(/[:/].*$/, '').toLowerCase();

/** A profile that publishes to Azure App Service: Zip Deploy or Web Deploy to an `*.azurewebsites.net` app (also older, imported ones) */
export function isAzureAppServiceProfile(xml: string): boolean {
    const method = property(xml, 'WebPublishMethod');
    if (method !== 'ZipDeploy' && method !== 'MSDeploy') {
        return false;
    }
    return property(xml, 'PublishProvider') === 'AzureWebSite' || property(xml, '_DestinationType') === 'AzureWebSite'
        || !!property(xml, 'ResourceId')?.match(/\/providers\/Microsoft\.Web\/sites\//i)
        || /\.scm\.azurewebsites\.net$/.test(hostOf(property(xml, 'MSDeployServiceURL') ?? property(xml, 'PublishUrl') ?? ''));
}

/** The parts of an App Service resource id (an app or a slot); undefined for anything else */
export function parseResourceId(id: string): { subscriptionId: string; resourceGroup: string; appName: string; slot?: string } | undefined {
    const match = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)\/providers\/Microsoft\.Web\/sites\/([^/]+)(?:\/slots\/([^/]+))?\/?$/i.exec(id.trim());
    return match ? { subscriptionId: match[1], resourceGroup: match[2], appName: match[3], slot: match[4] } : undefined;
}

/** `app__slot` (Web Deploy's site name) */
function splitIisPath(value: string): { appName: string; slot?: string } {
    const [appName, slot] = value.split('__');
    return { appName, slot: slot || undefined };
}

export function azureSettingsOf(xml: string): AzureSettings {
    const resourceId = property(xml, 'ResourceId') || undefined;
    const parsed = resourceId ? parseResourceId(resourceId) : undefined;
    const iisPath = property(xml, 'DeployIisAppPath');
    const publishUrl = property(xml, 'PublishUrl') ?? '';
    const named = property(xml, 'MSDeployServiceURL') || (/\.scm\./i.test(publishUrl) ? publishUrl : '');
    const fromIis = iisPath ? splitIisPath(iisPath) : undefined;
    const siteUrl = property(xml, 'SiteUrlToLaunchAfterPublish') || undefined;
    const appName = parsed?.appName ?? fromIis?.appName ?? (named ? hostOf(named).split('.')[0] : siteUrl ? hostOf(siteUrl).split('.')[0] : '');
    const slot = parsed ? parsed.slot : fromIis?.slot;
    return {
        resourceId,
        subscriptionId: parsed?.subscriptionId,
        resourceGroup: property(xml, 'ResourceGroup') || parsed?.resourceGroup,
        appName,
        slot,
        linux: isTrue(property(xml, 'IsLinux')) || property(xml, '_TargetId') === 'AzureWebAppLinux',
        method: property(xml, 'WebPublishMethod') ?? 'ZipDeploy',
        siteUrl,
        launchSite: isTrue(property(xml, 'LaunchSiteAfterPublish')),
        scmHost: named ? hostOf(named) : appName ? `${appName}${slot ? `-${slot}` : ''}.scm.azurewebsites.net` : undefined,
    };
}

/** A new profile of an app in the shape Visual Studio 2022 writes: Zip Deploy for Linux, Web Deploy for Windows; no user name or password */
export function azureProfileXml(app: AzureWebApp, configuration: string): string {
    const scmHost = app.scmHost ?? `${app.name}.scm.azurewebsites.net`;
    const lines = [
        `<WebPublishMethod>${app.linux ? 'ZipDeploy' : 'MSDeploy'}</WebPublishMethod>`,
        ...(app.linux ? ['<IsLinux>true</IsLinux>'] : []),
        `<ResourceId>${app.id}</ResourceId>`,
        `<ResourceGroup>${app.resourceGroup}</ResourceGroup>`,
        '<PublishProvider>AzureWebSite</PublishProvider>',
        `<LastUsedBuildConfiguration>${configuration}</LastUsedBuildConfiguration>`,
        '<LastUsedPlatform>Any CPU</LastUsedPlatform>',
        `<SiteUrlToLaunchAfterPublish>https://${app.defaultHostName}</SiteUrlToLaunchAfterPublish>`,
        '<LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>',
        '<ExcludeApp_Data>false</ExcludeApp_Data>',
        ...(app.linux
            ? [`<PublishUrl>https://${scmHost}/</PublishUrl>`, '<_TargetId>AzureWebAppLinux</_TargetId>']
            : [
                `<MSDeployServiceURL>${scmHost}:443</MSDeployServiceURL>`,
                `<DeployIisAppPath>${app.name}</DeployIisAppPath>`,
                '<RemoteSitePhysicalPath />',
                '<SkipExtraFilesOnServer>true</SkipExtraFilesOnServer>',
                '<MSDeployPublishMethod>WMSVC</MSDeployPublishMethod>',
                '<EnableMSDeployBackup>true</EnableMSDeployBackup>',
                '<EnableMsDeployAppOffline>true</EnableMsDeployAppOffline>',
                '<_TargetId>AzureWebApp</_TargetId>',
            ]),
    ];
    return `<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
${lines.map(line => `    ${line}`).join('\n')}
  </PropertyGroup>
</Project>
`;
}

/** Visual Studio's name: `shop - Zip Deploy` (Linux) or `shop - Web Deploy` (Windows); a number added when it is taken */
export function azureProfileName(app: AzureWebApp, existing: readonly string[]): string {
    const base = `${app.name} - ${app.linux ? 'Zip Deploy' : 'Web Deploy'}`;
    const taken = new Set(existing.map(name => name.toLowerCase()));
    let name = base;
    for (let i = 1; taken.has(name.toLowerCase()); i++) {
        name = `${base}${i}`;
    }
    return name;
}

/** Writes the build settings into an Azure profile, keeping everything else (the app, the user name, comments, ...) */
export function applyAzureBuildSettings(xml: string, settings: AzureBuildSettings): string {
    let result = setProperty(xml, hasProperty(xml, 'Configuration') ? 'Configuration' : 'LastUsedBuildConfiguration', settings.configuration);
    result = setProperty(result, 'TargetFramework', settings.targetFramework || undefined);
    result = setProperty(result, 'SelfContained', settings.selfContained ? 'true' : hasProperty(result, 'SelfContained') || settings.runtimeIdentifier ? 'false' : undefined);
    return setProperty(result, 'RuntimeIdentifier', settings.runtimeIdentifier || undefined);
}
