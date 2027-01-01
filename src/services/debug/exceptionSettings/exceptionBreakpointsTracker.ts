import * as vscode from 'vscode';
import { logger } from '../../../core/logger';
import {
    DEFAULT_FILTER_IDS, ExceptionBreakpointsArgs, FilterIds, breaksOn, editorFiltersOf, exceptionTypeOf, filterIdsOf, isDefault, mergeRequest,
} from '../../../types/exceptionFilters';
import { ExceptionDebugger, ExceptionSettingsStore } from './exceptionSettingsStore';
import { DOTNET_DEBUG_TYPES } from '../../shared/csharpBackend';

const log = logger('ExceptionSettings');

/** The debug types of the .NET debuggers: the C# extensions' (vsdbg and netcoredbg both answer to `coreclr`) and the host's netcoredbg */
const DEBUG_TYPES = DOTNET_DEBUG_TYPES;

/** Context key: the full type name of the exception the debugger stopped on (empty when not stopped on one) */
export const STOPPED_EXCEPTION_CONTEXT = 'shinobi.debug.stoppedOnException';
/** Context key: why the debugger stopped on it (DAP's breakMode: `always`, `userUnhandled`, `unhandled`) */
export const STOPPED_EXCEPTION_MODE_CONTEXT = 'shinobi.debug.stoppedExceptionMode';
/** Context key: true when the settings already break when the stopped exception's type is thrown */
export const STOPPED_EXCEPTION_BREAKS_CONTEXT = 'shinobi.debug.stoppedExceptionBreaksWhenThrown';

/** The exception a session stopped on, for Break When Thrown / Don't Break on This Type */
export interface StoppedException {
    session: vscode.DebugSession;
    type: string;
    breakMode?: string;
}

interface SessionEntry {
    session: vscode.DebugSession;
    ids: FilterIds;
    debugger: ExceptionDebugger;
    /** VS Code's last own request (the Breakpoints section) */
    vscodeArgs?: ExceptionBreakpointsArgs;
    /** What we sent last, so our own request is not taken for VS Code's */
    sent?: string;
}

/**
 * Applies the Exception Settings to the .NET debug sessions. There is no API for the Breakpoints section's exception filters, so
 * this watches VS Code's `setExceptionBreakpoints` (a debug adapter tracker) and sends right behind it the same request with the
 * window's choices merged in (probe 2026-12-17: it arrives before `configurationDone` and applies from the first line). VS Code
 * sends its request again whenever a filter is ticked, and the merged one follows again. A change in the window goes to the
 * running sessions at once.
 */
export class ExceptionBreakpoints {
    private static readonly sessions = new Map<string, SessionEntry>();
    private static stoppedOn: StoppedException | undefined;
    private static readonly stopChanged = new vscode.EventEmitter<StoppedException | undefined>();
    static readonly onDidChangeStoppedException = this.stopChanged.event;

    static get stoppedException(): StoppedException | undefined {
        return this.stoppedOn;
    }

    static register(context: vscode.ExtensionContext): void {
        ExceptionSettingsStore.init(context.workspaceState);
        const factory: vscode.DebugAdapterTrackerFactory = { createDebugAdapterTracker: session => this.trackerFor(session) };
        context.subscriptions.push(
            ...DEBUG_TYPES.map(type => vscode.debug.registerDebugAdapterTrackerFactory(type, factory)),
            ExceptionSettingsStore.onDidChange(() => {
                void this.applyToRunningSessions();
                this.updateContext();
            }),
            vscode.debug.onDidTerminateDebugSession(session => {
                this.sessions.delete(session.id);
                if (this.stoppedOn?.session.id === session.id) {
                    this.setStopped(undefined);
                }
            }),
        );
    }

    private static trackerFor(session: vscode.DebugSession): vscode.DebugAdapterTracker {
        const entry: SessionEntry = { session, ids: DEFAULT_FILTER_IDS, debugger: 'unknown' };
        this.sessions.set(session.id, entry);
        return {
            onWillReceiveMessage: (message: { type?: string; command?: string; arguments?: unknown }) => {
                if (message.type !== 'request') {
                    return;
                }
                if (message.command === 'setExceptionBreakpoints') {
                    const args = (message.arguments ?? { filters: [] }) as ExceptionBreakpointsArgs;
                    if (entry.sent !== undefined && JSON.stringify(args) === entry.sent) {
                        // Our own request coming through
                        return;
                    }
                    entry.vscodeArgs = args;
                    void ExceptionSettingsStore.setSeen({ filters: editorFiltersOf(args, entry.ids), debugger: entry.debugger });
                    void this.apply(entry, false);
                } else if (['continue', 'next', 'stepIn', 'stepOut', 'stepBack', 'reverseContinue', 'disconnect', 'terminate', 'restart'].includes(message.command ?? '')) {
                    if (this.stoppedOn?.session.id === session.id) {
                        this.setStopped(undefined);
                    }
                }
            },
            onDidSendMessage: (message: { type?: string; command?: string; event?: string; body?: Record<string, unknown> }) => {
                if (message.type === 'response' && message.command === 'initialize' && message.body) {
                    entry.ids = filterIdsOf(message.body.exceptionBreakpointFilters as Array<{ filter: string }> | undefined);
                    // vsdbg reads DAP's per-type exception options, netcoredbg does not: how the window tells them apart
                    entry.debugger = message.body.supportsExceptionOptions ? 'vsdbg' : 'netcoredbg';
                } else if (message.type === 'event' && message.event === 'stopped') {
                    const body = message.body ?? {};
                    if (body.reason === 'exception' && typeof body.threadId === 'number') {
                        void this.readException(session, body.threadId);
                    } else if (this.stoppedOn?.session.id === session.id) {
                        this.setStopped(undefined);
                    }
                } else if (message.type === 'event' && message.event === 'continued' && this.stoppedOn?.session.id === session.id) {
                    this.setStopped(undefined);
                }
            },
            onExit: () => {
                this.sessions.delete(session.id);
            },
        };
    }

    /** Sends a session the merged request; with no choices in the window, VS Code's own again (once, after ours) */
    private static async apply(entry: SessionEntry, fromWindow: boolean): Promise<void> {
        if (!entry.vscodeArgs) {
            // VS Code has not configured the session yet: its own request comes, and ours behind it
            return;
        }
        const settings = ExceptionSettingsStore.settings;
        let args: ExceptionBreakpointsArgs;
        if (isDefault(settings)) {
            if (!fromWindow || entry.sent === undefined) {
                entry.sent = undefined;
                return;
            }
            args = entry.vscodeArgs;
        } else {
            args = mergeRequest(entry.vscodeArgs, entry.ids, settings);
        }
        const text = JSON.stringify(args);
        if (fromWindow && text === entry.sent) {
            // Nothing new for this session (the store also changes when VS Code's request shows new filters: ours is on its way)
            return;
        }
        entry.sent = text;
        try {
            const response = await entry.session.customRequest('setExceptionBreakpoints', args) as { breakpoints?: Array<{ verified?: boolean; message?: string }> } | undefined;
            const refused = response?.breakpoints?.find(breakpoint => breakpoint.verified === false);
            if (refused) {
                log.warn(`The debugger refused the exception settings ${text}: ${refused.message ?? ''}`);
            }
        } catch (error) {
            log.warn(`setExceptionBreakpoints ${text} failed:`, error);
        }
        if (isDefault(settings)) {
            entry.sent = undefined;
        }
    }

    private static async applyToRunningSessions(): Promise<void> {
        await Promise.all([...this.sessions.values()].map(entry => this.apply(entry, true)));
    }

    private static async readException(session: vscode.DebugSession, threadId: number): Promise<void> {
        try {
            const info = await session.customRequest('exceptionInfo', { threadId });
            const type = exceptionTypeOf(info);
            this.setStopped(type ? { session, type, breakMode: info?.breakMode } : undefined);
        } catch (error) {
            log.debug('exceptionInfo failed:', error);
            this.setStopped(undefined);
        }
    }

    private static setStopped(stopped: StoppedException | undefined): void {
        if (this.stoppedOn === stopped) {
            return;
        }
        this.stoppedOn = stopped;
        this.updateContext();
        this.stopChanged.fire(stopped);
    }

    /** The context keys of Break When Thrown / Don't Break on This Type */
    private static updateContext(): void {
        const stopped = this.stoppedOn;
        const breaks = !!stopped && breaksOn(ExceptionSettingsStore.settings, ExceptionSettingsStore.seen.filters, 'thrown', stopped.type);
        void vscode.commands.executeCommand('setContext', STOPPED_EXCEPTION_CONTEXT, stopped?.type ?? '');
        void vscode.commands.executeCommand('setContext', STOPPED_EXCEPTION_MODE_CONTEXT, stopped?.breakMode ?? '');
        void vscode.commands.executeCommand('setContext', STOPPED_EXCEPTION_BREAKS_CONTEXT, breaks);
    }
}
