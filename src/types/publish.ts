import type { ContainerSettings, FolderSettings } from '../services/build/publish/publishProfiles';
import type { AzureBuildSettings, AzureSettings, AzureWebApp } from '../services/build/publish/azureProfiles';
import type { AzureSubscription } from '../services/build/publish/azureArm';

export type { ContainerSettings, FolderSettings, AzureBuildSettings, AzureSettings, AzureWebApp, AzureSubscription };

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
    /** `step`: what an Azure publish is doing (signing in, building, deploying, Kudu's progress) */
    | { readonly type: 'publishing'; readonly profile: string; readonly step?: string }
    /** Azure: `siteUrl` of the app published to; `reason` why it failed */
    | { readonly type: 'published'; readonly profile: string; readonly succeeded: boolean; readonly siteUrl?: string; readonly reason?: string }
    /** `account` undefined: nobody is signed in (`error` when signing in or listing failed) */
    | { readonly type: 'azureAccount'; readonly account?: string; readonly source?: 'vscode' | 'azureCli'; readonly subscriptions: AzureSubscription[]; readonly error?: string }
    | { readonly type: 'azureApps'; readonly subscriptionId: string; readonly apps: AzureWebApp[]; readonly error?: string }
    | { readonly type: 'folderPicked'; readonly path: string }
    | { readonly type: 'error'; readonly message: string };
