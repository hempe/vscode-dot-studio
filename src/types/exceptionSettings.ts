import type { EditorFilters, ExceptionColumn, ExceptionSettings } from './exceptionFilters';
import { MessageSchema, is } from './messageSchema';

/** What the Exception Settings tab shows */
export interface ExceptionSettingsState {
    /** Visual Studio's list of Common Language Runtime exceptions */
    catalog: string[];
    settings: ExceptionSettings;
    /** The Breakpoints section's filters as the last debug session got them */
    editor: EditorFilters;
    /** True once a debug session has shown them (before, the debugger's defaults) */
    editorSeen: boolean;
    debugger: 'vsdbg' | 'netcoredbg' | 'unknown';
    /** The type the debugger is stopped on, if any (selected and shown in the tab) */
    stoppedOn?: string;
}

/** Extension → webview */
export type ExceptionSettingsMessage =
    | { type: 'state'; state: ExceptionSettingsState }
    | { type: 'error'; message: string };

/** Webview → extension */
export type ExceptionSettingsRequest =
    | { type: 'ready' }
    | { type: 'setChoice'; column: ExceptionColumn; names: string[]; value: boolean }
    | { type: 'setAll'; column: ExceptionColumn; value: boolean }
    | { type: 'add'; name: string }
    | { type: 'remove'; names: string[] }
    | { type: 'restoreDefaults' }
    | { type: 'openBreakpoints' }
    /** The rows selected in the tab: a context menu command acts on them when it is opened on one of them */
    | { type: 'select'; names: string[] };

/** A row's `data-vscode-context`: what the tab's context menu (package.json, webview/context) sees */
export interface ExceptionRowContext {
    webviewSection: 'exceptionType' | 'exceptionCategory';
    /** The type's full name (not on the Common Language Runtime Exceptions row) */
    exceptionType?: string;
    /** Continue When Unhandled in User Code is checked: the type (every type, on the category row) does not break when user-unhandled */
    exceptionContinuesUnhandled: boolean;
    /** A type the user added (Delete) */
    exceptionAdded?: boolean;
    preventDefaultContextMenuItems: true;
}

const column = is.literal('thrown', 'userUnhandled');

/** The tab's requests as `ExceptionSettingsPanel` checks them where they arrive (see messageSchema.ts) */
export const exceptionSettingsRequests: MessageSchema<ExceptionSettingsRequest> = {
    ready: {},
    setChoice: { column, names: is.array(is.string), value: is.boolean },
    setAll: { column, value: is.boolean },
    add: { name: is.string },
    remove: { names: is.array(is.string) },
    restoreDefaults: {},
    openBreakpoints: {},
    select: { names: is.array(is.string) },
};
