import { MessageSchema, is } from './messageSchema';
import type { ContainerSettings, FolderSettings } from '../services/build/publish/publishProfiles';

export type { ContainerSettings, FolderSettings };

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
    | { readonly type: 'browseFolder'; readonly current: string };

/** Extension → webview */
export type PublishMessage =
    | { readonly type: 'init'; readonly payload: PublishInit }
    | { readonly type: 'publishing'; readonly profile: string }
    | { readonly type: 'published'; readonly profile: string; readonly succeeded: boolean }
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
};
