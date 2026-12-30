// Messages and state of the file Properties tab (Visual Studio's Properties window, F4, for a file of a project), shared
// by the extension host (FilePropertiesPanel) and the file-properties-view webview. Browser-safe; the webview imports only the types.
import { MessageSchema, is } from './messageSchema';

/** Where a value comes from: the project file's own item for the file, or MSBuild (SDK globs, imports, defaults) */
export type FileValueOrigin = 'declared' | 'default';

export interface FileMetadataStatus {
    /** The metadata name (`CopyToOutputDirectory`, `Generator`, `CustomToolNamespace`) */
    readonly name: string;
    /** The value MSBuild evaluates (or the one in the project file while MSBuild has not answered) */
    readonly value: string;
    readonly origin: FileValueOrigin;
    /** Set under a Condition in the project file: shown, not edited here */
    readonly conditioned?: boolean;
    /** 0-based line of the declaration in the project file */
    readonly line?: number;
}

export interface FilePropertiesState {
    readonly fileName: string;
    readonly fullPath: string;
    readonly projectName: string;
    readonly projectPath: string;
    /** The item type (Build Action); undefined when the project does not contain the file */
    readonly itemType?: string;
    /** The Build Actions the project offers (MSBuild's `AvailableItemName` items and the usual types) */
    readonly itemTypes: readonly string[];
    readonly metadata: readonly FileMetadataStatus[];
    /** The file is linked (it lives outside the project folder, shown at its `Link` path) */
    readonly linked: boolean;
    /**
     * 'pending' while MSBuild evaluates, 'failed' when it gave no answer (values from the project file only),
     * 'outdated' while the open project file has unsaved changes (MSBuild reads the file on disk)
     */
    readonly evaluation: 'pending' | 'done' | 'failed' | 'outdated';
    /** Why nothing can be edited (a message key, `{0}` filled by `readOnlyArgs`) */
    readonly readOnly?: string;
    readonly readOnlyArgs?: readonly string[];
}

/** Extension -> webview */
export type FilePropertiesMessage =
    | { readonly type: 'state'; readonly state: FilePropertiesState }
    // tag: the metadata name, or `ItemType` for the Build Action
    | { readonly type: 'writeResult'; readonly tag: string; readonly ok: boolean; readonly message?: string; readonly messageArgs?: readonly string[]; readonly line?: number };

/** Webview -> extension */
export type FilePropertiesRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'setItemType'; readonly itemType: string }
    | { readonly type: 'setMetadata'; readonly name: string; readonly value: string }
    | { readonly type: 'openFile'; readonly file: string; readonly line?: number };

/** The tag of a Build Action write's answer */
export const ITEM_TYPE_TAG = 'ItemType';

/** The tab's requests as `FilePropertiesPanel` checks them where they arrive (see messageSchema.ts) */
export const filePropertiesRequests: MessageSchema<FilePropertiesRequest> = {
    ready: {},
    setItemType: { itemType: is.string },
    setMetadata: { name: is.string, value: is.string },
    openFile: { file: is.string, line: is.optional(is.number) },
};
