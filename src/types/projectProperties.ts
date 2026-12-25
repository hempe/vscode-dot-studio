// Messages and state of the project Properties tab, shared by the extension host (ProjectPropertiesPanel) and the
// properties-view webview. Browser-safe (no vscode, no Node): the webview can import this file safely.
//
// The tab asks nothing through VS Code (no input boxes, pickers or modal dialogs): every name is typed in the page
// and travels in the request; the extension validates and answers with `writeResult`.

import { MessageSchema, is } from './messageSchema';
import type { PropertyOrigin, PropertyStatus } from './propertyStatus';
import type { EditableProfileFields } from './launchSettings';

export type { EditableProfileFields, PropertyOrigin, PropertyStatus };

export interface LaunchProfileEntry {
    readonly name: string;
    readonly fields: EditableProfileFields;
    /** `commandName` other than Project (IISExpress, Docker): listed, but F5 cannot start it */
    readonly runnable: boolean;
}

/** Pre-build or post-build event (Build > Events) */
export type BuildEventKind = 'pre' | 'post';

/**
 * A build event as the project file has it: Visual Studio's `PreBuild`/`PostBuild` target (one `<Exec Command>`),
 * the older `PreBuildEvent`/`PostBuildEvent` property, or none. `readOnly` says why it cannot be edited here.
 */
export interface BuildEventStatus {
    /** The command lines, separated by \n */
    readonly command: string;
    readonly form: 'none' | 'target' | 'property';
    /** 0-based line of the target or property in the project file */
    readonly line?: number;
    /** conditioned: a Condition on the target, its Exec or the property; complex: the target does more than one Exec;
     * both: a target and a property with a command; cdata: the property's value is in a CDATA section */
    readonly readOnly?: 'conditioned' | 'complex' | 'both' | 'cdata';
    readonly conditions?: readonly string[];
}

export interface ProjectPropertiesState {
    readonly projectName: string;
    readonly projectPath: string;
    /** Properties/launchSettings.json next to the project (it may not exist yet) */
    readonly launchSettingsPath: string;
    readonly configuration: string;
    readonly properties: readonly PropertyStatus[];
    /** The target frameworks of a multi-targeted project (the picker); one entry or none otherwise */
    readonly frameworks: readonly string[];
    readonly framework?: string;
    /**
     * 'pending' while MSBuild evaluates, 'failed' when it gave no answer, 'outdated' while the open project file has
     * unsaved changes (MSBuild reads the file on disk). Undeclared values stay locked unless 'done'.
     */
    readonly evaluation: 'pending' | 'done' | 'failed' | 'outdated';
    readonly profiles: readonly LaunchProfileEntry[];
    readonly buildEvents: { readonly pre: BuildEventStatus; readonly post: BuildEventStatus };
    /** launchSettings.json exists but cannot be read: why (a message key, `{0}` filled by `profilesErrorArgs`) */
    readonly profilesError?: string;
    readonly profilesErrorArgs?: readonly string[];
    /** The project file cannot be read: why (a message key, `{0}` filled by `projectErrorArgs`); no properties then */
    readonly projectError?: string;
    readonly projectErrorArgs?: readonly string[];
}

/** Extension -> webview */
export type ProjectPropertiesMessage =
    | { readonly type: 'state'; readonly state: ProjectPropertiesState }
    // tag: the property's tag, `profile:<name>` for a launch profile request, `buildEvent:pre|post` for a build event
    | { readonly type: 'writeResult'; readonly tag: string; readonly ok: boolean; readonly message?: string; readonly messageArgs?: readonly string[]; readonly line?: number };

/** Webview -> extension */
export type ProjectPropertiesRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'setProperty'; readonly tag: string; readonly value: string }
    | { readonly type: 'overrideProperty'; readonly tag: string; readonly value: string }
    | { readonly type: 'clearProperty'; readonly tag: string }
    /** An empty command removes the event */
    | { readonly type: 'setBuildEvent'; readonly event: BuildEventKind; readonly command: string }
    | { readonly type: 'selectFramework'; readonly framework: string }
    | { readonly type: 'openFile'; readonly file: string; readonly line?: number }
    | { readonly type: 'addProfile'; readonly name: string }
    | { readonly type: 'renameProfile'; readonly name: string; readonly newName: string }
    | { readonly type: 'duplicateProfile'; readonly name: string; readonly newName: string }
    | { readonly type: 'deleteProfile'; readonly name: string }
    | { readonly type: 'setProfileFields'; readonly name: string; readonly fields: EditableProfileFields };

const profileName = { name: is.string, newName: is.string };

/** The tab's requests as `ProjectPropertiesPanel` checks them where they arrive (see messageSchema.ts) */
export const projectPropertiesRequests: MessageSchema<ProjectPropertiesRequest> = {
    ready: {},
    setProperty: { tag: is.string, value: is.string },
    overrideProperty: { tag: is.string, value: is.string },
    clearProperty: { tag: is.string },
    setBuildEvent: { event: is.literal('pre', 'post'), command: is.string },
    selectFramework: { framework: is.string },
    openFile: { file: is.string, line: is.optional(is.number) },
    addProfile: { name: is.string },
    renameProfile: profileName,
    duplicateProfile: profileName,
    deleteProfile: { name: is.string },
    setProfileFields: { name: is.string, fields: is.anyObject },
};
