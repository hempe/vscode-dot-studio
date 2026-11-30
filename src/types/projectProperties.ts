// Messages and state of the project Properties tab, shared by the extension host (ProjectPropertiesPanel) and the
// properties-view webview. Types only, no runtime imports: the webview can import this file safely.
//
// The tab asks nothing through VS Code (no input boxes, pickers or modal dialogs): every name is typed in the page
// and travels in the request; the extension validates and answers with `writeResult`.

import type { PropertyOrigin, PropertyStatus } from './propertyStatus';
import type { EditableProfileFields } from './launchSettings';

export type { EditableProfileFields, PropertyOrigin, PropertyStatus };

export interface LaunchProfileEntry {
    readonly name: string;
    readonly fields: EditableProfileFields;
    /** `commandName` other than Project (IISExpress, Docker): listed, but F5 cannot start it */
    readonly runnable: boolean;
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
    // tag: the property's tag, or `profile:<name>` for a launch profile request
    | { readonly type: 'writeResult'; readonly tag: string; readonly ok: boolean; readonly message?: string; readonly messageArgs?: readonly string[]; readonly line?: number };

/** Webview -> extension */
export type ProjectPropertiesRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'setProperty'; readonly tag: string; readonly value: string }
    | { readonly type: 'overrideProperty'; readonly tag: string; readonly value: string }
    | { readonly type: 'clearProperty'; readonly tag: string }
    | { readonly type: 'selectFramework'; readonly framework: string }
    | { readonly type: 'openFile'; readonly file: string; readonly line?: number }
    | { readonly type: 'addProfile'; readonly name: string }
    | { readonly type: 'renameProfile'; readonly name: string; readonly newName: string }
    | { readonly type: 'duplicateProfile'; readonly name: string; readonly newName: string }
    | { readonly type: 'deleteProfile'; readonly name: string }
    | { readonly type: 'setProfileFields'; readonly name: string; readonly fields: EditableProfileFields };
