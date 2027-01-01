import * as vscode from 'vscode';
import { DEFAULT_SETTINGS, EditorFilters, ExceptionSettings, NO_TYPES, ALL_TYPES } from '../../../types/exceptionFilters';
import { backendDebuggerIsNetcoredbg, csharpBackendKind } from '../../shared/csharpBackend';

const SETTINGS_KEY = 'shinobi.exceptionSettings';
const EDITOR_KEY = 'shinobi.exceptionSettings.editorFilters';

/** Which debugger answered last: the window shows it, User-Unhandled's default differs */
export type ExceptionDebugger = 'vsdbg' | 'netcoredbg' | 'unknown';

interface SeenFilters {
    filters: EditorFilters;
    debugger: ExceptionDebugger;
}

/**
 * The Exception Settings of the workspace (workspace state, like VS Code keeps the Breakpoints section's filters), and the
 * Breakpoints section's filters as the last debug session got them, so the window can show what the debugger will do.
 */
export class ExceptionSettingsStore {
    private static state: vscode.Memento | undefined;
    private static readonly changed = new vscode.EventEmitter<void>();
    /** Fires when the settings or the Breakpoints section's filters change */
    static readonly onDidChange = this.changed.event;

    static init(state: vscode.Memento): void {
        this.state = state;
    }

    static get settings(): ExceptionSettings {
        const stored = this.state?.get<ExceptionSettings>(SETTINGS_KEY);
        return stored ? { ...DEFAULT_SETTINGS, ...stored, overrides: { ...stored.overrides }, custom: [...(stored.custom ?? [])] } : DEFAULT_SETTINGS;
    }

    static async update(settings: ExceptionSettings): Promise<void> {
        await this.state?.update(SETTINGS_KEY, settings);
        this.changed.fire();
    }

    /** The Breakpoints section's filters as the last session got them; before any session, the debugger's defaults */
    static get seen(): SeenFilters {
        const stored = this.state?.get<SeenFilters>(EDITOR_KEY);
        if (stored) {
            return stored;
        }
        // Microsoft's debugger has User-Unhandled Exceptions ticked by default, netcoredbg (the Open VSX extension's, the host's) nothing
        // (probe 2026-12-17)
        const backend = csharpBackendKind();
        return {
            filters: { thrown: NO_TYPES, userUnhandled: backend === 'microsoft' ? ALL_TYPES : NO_TYPES },
            debugger: backend === 'microsoft' ? 'vsdbg' : backendDebuggerIsNetcoredbg() ? 'netcoredbg' : 'unknown',
        };
    }

    /** True once a debug session has shown the Breakpoints section's filters (before, `seen` is the debugger's defaults) */
    static get hasSeen(): boolean {
        return this.state?.get<SeenFilters>(EDITOR_KEY) !== undefined;
    }

    static async setSeen(seen: SeenFilters): Promise<void> {
        if (JSON.stringify(seen) === JSON.stringify(this.state?.get(EDITOR_KEY))) {
            return;
        }
        await this.state?.update(EDITOR_KEY, seen);
        this.changed.fire();
    }
}
