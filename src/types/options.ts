import { MessageSchema, is } from './messageSchema';

/** The Options tab: the extension's settings on Visual Studio's Tools > Options pages, read and written through VS Code's settings */

/** Where a change is written: the user's settings.json or the workspace's .vscode/settings.json */
export type OptionScope = 'user' | 'workspace';

/** Where the value shown comes from */
export type OptionOrigin = 'default' | 'user' | 'workspace';

/** How a setting is edited: arrays and objects are edited in settings.json */
export type OptionControl = 'boolean' | 'enum' | 'number' | 'string' | 'json';

export interface OptionChoice {
    readonly value: string;
    readonly description?: string;
}

/** A setting of package.json as the tab shows it */
export interface OptionDefinition {
    readonly key: string;
    /** English; the page translates it */
    readonly title: string;
    /** The page in the tree, e.g. `['Projects and Solutions', 'General']` (English, translated by the page) */
    readonly page: readonly string[];
    readonly control: OptionControl;
    /** Markdown (VS Code's markdownDescription) or plain text, in VS Code's language */
    readonly description: string;
    readonly choices?: readonly OptionChoice[];
    /** A number control whose schema type is `integer`: whole numbers only */
    readonly integer?: boolean;
    readonly minimum?: number;
    readonly maximum?: number;
    /** A number that may be empty (`null`) */
    readonly nullable: boolean;
    /** Application or machine scoped: only the user's settings hold it */
    readonly userOnly: boolean;
    readonly default: unknown;
}

/** What `WorkspaceConfiguration.inspect` says about a setting */
export interface OptionInspect {
    readonly defaultValue?: unknown;
    readonly globalValue?: unknown;
    readonly workspaceValue?: unknown;
}

export interface OptionSetting extends OptionDefinition {
    readonly inspect: OptionInspect;
}

export interface OptionsState {
    readonly settings: readonly OptionSetting[];
    /** A folder or workspace is open: workspace settings can be written */
    readonly hasWorkspace: boolean;
}

/** Webview → extension */
export type OptionsRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'set'; readonly key: string; readonly value: unknown; readonly scope: OptionScope }
    | { readonly type: 'reset'; readonly key: string; readonly scope: OptionScope }
    | { readonly type: 'openSettings'; readonly key: string }
    | { readonly type: 'openSettingsJson'; readonly scope: OptionScope };

/** Extension → webview */
export type OptionsMessage =
    | { readonly type: 'state'; readonly state: OptionsState }
    | { readonly type: 'error'; readonly message: string };

const optionScope = is.literal('user', 'workspace');

/** The tab's requests as `OptionsPanel` checks them where they arrive (see messageSchema.ts) */
export const optionsRequests: MessageSchema<OptionsRequest> = {
    ready: {},
    set: { key: is.string, value: is.unknown, scope: optionScope },
    reset: { key: is.string, scope: optionScope },
    openSettings: { key: is.string },
    openSettingsJson: { scope: optionScope },
};
