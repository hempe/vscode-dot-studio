import type { EditorFilters, ExceptionColumn, ExceptionSettings } from '../services/debug/exceptionSettings/exceptionFilters';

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
    | { type: 'openBreakpoints' };
