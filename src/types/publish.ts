import { MessageSchema, is } from './messageSchema';
import type { ContainerSettings, FolderSettings } from '../services/build/publish/publishProfiles';

export type { ContainerSettings, FolderSettings };

// Azure App Service (the publish code is in services/build/publish/azure*.ts)

/** An App Service web app, as the subscription's list of apps (ARM) gives it */
export interface AzureWebApp {
    /** ARM resource id, `/subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.Web/sites/<name>` */
    readonly id: string;
    readonly name: string;
    readonly subscriptionId: string;
    readonly resourceGroup: string;
    readonly linux: boolean;
    /** `shop.azurewebsites.net` */
    readonly defaultHostName: string;
    /** Kudu's host, `shop.scm.azurewebsites.net` */
    readonly scmHost?: string;
    readonly location?: string;
}

/** What an Azure App Service publish profile says about the app (Visual Studio's Zip Deploy or Web Deploy profile of Azure) */
export interface AzureSettings {
    readonly resourceId?: string;
    readonly subscriptionId?: string;
    readonly resourceGroup?: string;
    readonly appName: string;
    /** A deployment slot (`staging`) */
    readonly slot?: string;
    readonly linux: boolean;
    /** Visual Studio's method: ZipDeploy (Linux) or MSDeploy (Web Deploy, Windows); published here with zip deploy either way */
    readonly method: string;
    readonly siteUrl?: string;
    /** LaunchSiteAfterPublish: Visual Studio opens the site after a publish */
    readonly launchSite: boolean;
    /** Kudu's host as the profile names it; the ARM resource's own is used when there is a ResourceId */
    readonly scmHost?: string;
}

/** The build settings Visual Studio's Azure profile dialog has */
export interface AzureBuildSettings {
    readonly configuration: string;
    readonly targetFramework?: string;
    readonly selfContained: boolean;
    readonly runtimeIdentifier?: string;
}

/** An Azure subscription the account can use */
export interface AzureSubscription {
    readonly id: string;
    readonly name: string;
    readonly tenantId?: string;
}

/** A publish profile as the Publish tab shows it */
export interface PublishProfileView {
    readonly name: string;
    /**
     * `Folder`; `Container` (a registry, with the .NET SDK's container build); `Dockerfile` (Visual Studio's Docker build, refused);
     * or Visual Studio's publish method of targets this extension does not publish
     */
    readonly target: string;
    readonly settings: FolderSettings;
    /** The publish folder on disk; for a container profile with a .tar.gz, the folder of the file */
    readonly publishFolder: string;
    /** ISO time of the last successful publish from this workspace */
    readonly lastPublished?: string;
    /** For `Container` profiles */
    readonly container?: ContainerSettings;
    /** For `Container` profiles: `registry/repository:tag` */
    readonly image?: string;
    /** For `Container` profiles with a .tar.gz: the file */
    readonly archiveFile?: string;
    /** For `Azure` profiles (Azure App Service) */
    readonly azure?: AzureSettings;
}

export interface PublishInit {
    readonly projectName: string;
    readonly profiles: PublishProfileView[];
    /** The profile to show; the first when not set */
    readonly selected?: string;
    readonly configurations: string[];
    readonly frameworks: string[];
    /** Target runtimes besides "Portable" */
    readonly runtimes: string[];
    /** The runtime of this machine, picked when a profile becomes self-contained */
    readonly hostRuntime: string;
    /** Defaults for a new Folder profile */
    readonly newProfile: FolderSettings;
    /** The Linux runtimes a container image can be built for */
    readonly containerRuntimes: string[];
    /** Defaults for a new container profile */
    readonly newContainer: ContainerSettings;
    /** The image name the SDK gives the project when a profile names none */
    readonly defaultRepository: string;
}

/** Webview → extension */
export type PublishRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'publish'; readonly profile: string }
    | { readonly type: 'createProfile'; readonly publishDir: string }
    | { readonly type: 'createContainerProfile'; readonly settings: ContainerSettings }
    | { readonly type: 'saveSettings'; readonly profile: string; readonly settings: FolderSettings }
    | { readonly type: 'saveContainerSettings'; readonly profile: string; readonly settings: ContainerSettings }
    | { readonly type: 'renameProfile'; readonly profile: string }
    | { readonly type: 'deleteProfile'; readonly profile: string }
    | { readonly type: 'openProfile'; readonly profile: string }
    | { readonly type: 'openFolder'; readonly profile: string }
    | { readonly type: 'copyImageName'; readonly profile: string }
    | { readonly type: 'browseFolder'; readonly current: string }
    /** Who is signed in to Azure and their subscriptions; `interactive` asks to sign in when nobody is */
    | { readonly type: 'azureSignIn'; readonly interactive: boolean }
    | { readonly type: 'azureApps'; readonly subscriptionId: string }
    | { readonly type: 'createAzureProfile'; readonly app: AzureWebApp; readonly configuration: string }
    | { readonly type: 'saveAzureSettings'; readonly profile: string; readonly settings: AzureBuildSettings }
    | { readonly type: 'openSite'; readonly profile: string };

/** Extension → webview */
export type PublishMessage =
    | { readonly type: 'init'; readonly payload: PublishInit }
    /**
     * The profiles changed on disk (another editor, a git checkout; not the tab's own writes): the page shows the new values but
     * keeps what the user is doing (the selected profile, settings being edited); `selected` is not set
     */
    | { readonly type: 'changed'; readonly payload: PublishInit }
    /** `step`: what an Azure publish is doing (signing in, building, deploying, Kudu's progress) */
    | { readonly type: 'publishing'; readonly profile: string; readonly step?: string }
    /** Azure: `siteUrl` of the app published to; `reason` why it failed */
    | { readonly type: 'published'; readonly profile: string; readonly succeeded: boolean; readonly siteUrl?: string; readonly reason?: string }
    /** `account` undefined: nobody is signed in (`error` when signing in or listing failed) */
    | { readonly type: 'azureAccount'; readonly account?: string; readonly source?: 'vscode' | 'azureCli'; readonly subscriptions: AzureSubscription[]; readonly error?: string }
    | { readonly type: 'azureApps'; readonly subscriptionId: string; readonly apps: AzureWebApp[]; readonly error?: string }
    | { readonly type: 'folderPicked'; readonly path: string }
    | { readonly type: 'error'; readonly message: string };

const onProfile = { profile: is.string };

/** The tab's requests as `PublishPanel` checks them where they arrive (see messageSchema.ts) */
export const publishRequests: MessageSchema<PublishRequest> = {
    ready: {},
    publish: onProfile,
    createProfile: { publishDir: is.string },
    createContainerProfile: { settings: is.anyObject },
    saveSettings: { profile: is.string, settings: is.anyObject },
    saveContainerSettings: { profile: is.string, settings: is.anyObject },
    renameProfile: onProfile,
    deleteProfile: onProfile,
    openProfile: onProfile,
    openFolder: onProfile,
    copyImageName: onProfile,
    browseFolder: { current: is.string },
    azureSignIn: { interactive: is.boolean },
    azureApps: { subscriptionId: is.string },
    createAzureProfile: { app: is.anyObject, configuration: is.string },
    saveAzureSettings: { profile: is.string, settings: is.anyObject },
    openSite: onProfile,
};
