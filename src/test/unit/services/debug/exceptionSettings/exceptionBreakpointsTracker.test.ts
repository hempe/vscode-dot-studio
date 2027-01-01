// The tracker that sends the Exception Settings to the .NET debug sessions: it reads VS Code's setExceptionBreakpoints and the
// debugger's answers (fake DAP messages here), sends the merged request behind VS Code's, and keeps the exception stop
type Listener = (value: any) => any;

const mockFactories: Array<{ type: string; factory: { createDebugAdapterTracker(session: unknown): any } }> = [];
const mockTerminate: Listener[] = [];
const mockContext = new Map<string, unknown>();
const mockExtensions = new Set<string>();
const mockLog = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), shotgun: vi.fn() };

vi.mock('vscode', () => {
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => {
            this.listeners.push(listener);
            return { dispose: () => { this.listeners = this.listeners.filter(entry => entry !== listener); } };
        };
        fire(value: T) { [...this.listeners].forEach(listener => listener(value)); }
    }
    return {
        EventEmitter,
        debug: {
            registerDebugAdapterTrackerFactory: (type: string, factory: any) => { mockFactories.push({ type, factory }); return { dispose: () => undefined }; },
            onDidTerminateDebugSession: (listener: Listener) => { mockTerminate.push(listener); return { dispose: () => undefined }; },
        },
        commands: {
            executeCommand: async (command: string, key: string, value: unknown) => {
                if (command === 'setContext') { mockContext.set(key, value); }
            },
        },
        extensions: { getExtension: (id: string) => mockExtensions.has(id) ? {} : undefined },
    };
});
vi.mock('../../../../../core/logger', () => ({ logger: () => mockLog }));

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type * as TrackerModule from '../../../../../services/debug/exceptionSettings/exceptionBreakpointsTracker';
import type * as StoreModule from '../../../../../services/debug/exceptionSettings/exceptionSettingsStore';
import type { ExceptionSettings } from '../../../../../types/exceptionFilters';

const IOE = 'System.InvalidOperationException';

class FakeMemento {
    readonly values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
    keys() { return [...this.values.keys()]; }
}

let ExceptionBreakpoints: typeof TrackerModule.ExceptionBreakpoints;
let ExceptionSettingsStore: typeof StoreModule.ExceptionSettingsStore;
let state: FakeMemento;

interface FakeSession {
    id: string;
    requests: Array<{ command: string; args: any }>;
    customRequest: Mock;
    tracker: any;
}

/** Waits for the promises the tracker starts without awaiting them */
const settle = () => new Promise(resolve => setTimeout(resolve, 0)); // deliberate: drains the promise chain of fully mocked calls (no timer, no I/O): one macrotask is enough, on any machine

function startSession(id: string, answers: { setExceptionBreakpoints?: unknown; exceptionInfo?: unknown } = {}): FakeSession {
    const session: FakeSession = {
        id,
        requests: [],
        customRequest: vi.fn(async (command: string, args: any) => {
            session.requests.push({ command, args });
            // VS Code passes a custom request through the tracker like its own
            session.tracker.onWillReceiveMessage({ type: 'request', command, arguments: args });
            const answer = answers[command as keyof typeof answers];
            if (answer instanceof Error) { throw answer; }
            return answer;
        }),
        tracker: undefined,
    };
    const factory = mockFactories.find(entry => entry.type === 'coreclr')!.factory;
    session.tracker = factory.createDebugAdapterTracker(session);
    return session;
}

function initialize(session: FakeSession, body: Record<string, unknown>) {
    session.tracker.onDidSendMessage({ type: 'response', command: 'initialize', body });
}

const VSDBG_INIT = { supportsExceptionOptions: true, exceptionBreakpointFilters: [{ filter: 'all' }, { filter: 'user-unhandled' }] };
const NETCOREDBG_INIT = { exceptionBreakpointFilters: [{ filter: 'all' }, { filter: 'user-unhandled' }] };

/** VS Code's own setExceptionBreakpoints (the Breakpoints section) */
async function vscodeSends(session: FakeSession, args: unknown) {
    session.tracker.onWillReceiveMessage({ type: 'request', command: 'setExceptionBreakpoints', arguments: args });
    await settle();
}

const sentExceptionRequests = (session: FakeSession) => session.requests.filter(request => request.command === 'setExceptionBreakpoints').map(request => request.args);

async function choose(settings: Partial<ExceptionSettings>) {
    await ExceptionSettingsStore.update({ overrides: {}, custom: [], ...settings });
    await settle();
}

beforeEach(async () => {
    vi.resetModules();
    mockFactories.length = 0;
    mockTerminate.length = 0;
    mockContext.clear();
    mockExtensions.clear();
    Object.values(mockLog).forEach(mock => mock.mockReset());
    ({ ExceptionBreakpoints } = (await import('../../../../../services/debug/exceptionSettings/exceptionBreakpointsTracker')));
    ({ ExceptionSettingsStore } = (await import('../../../../../services/debug/exceptionSettings/exceptionSettingsStore')));
    state = new FakeMemento();
    ExceptionBreakpoints.register({ workspaceState: state, subscriptions: [] } as never);
});

describe('ExceptionBreakpoints: the request to the debugger', () => {
    it('registers for coreclr sessions and the host\'s (vscode-roslyn-host, netcoredbg)', () => {
        expect(mockFactories.map(entry => entry.type)).toEqual(['coreclr', 'csharpLanguageServer.dotnet']);
    });

    it('reads the filter ids and the debugger from initialize, and records the Breakpoints section VS Code sends', async () => {
        const session = startSession('1');
        initialize(session, { supportsExceptionOptions: true, exceptionBreakpointFilters: [{ filter: 'thrown' }, { filter: 'user' }] });
        await vscodeSends(session, { filters: ['user'] });
        expect(ExceptionSettingsStore.seen).toEqual({
            filters: { thrown: { kind: 'only', types: [] }, userUnhandled: { kind: 'all' } },
            debugger: 'vsdbg',
        });
        expect(ExceptionSettingsStore.hasSeen).toBe(true);

        const other = startSession('2');
        initialize(other, NETCOREDBG_INIT);
        await vscodeSends(other, { filters: [] });
        expect(ExceptionSettingsStore.seen.debugger).toBe('netcoredbg');
    });

    it('sends nothing of its own when the window holds no choice', async () => {
        const session = startSession('1');
        initialize(session, VSDBG_INIT);
        await vscodeSends(session, { filters: ['user-unhandled'] });
        expect(session.customRequest).not.toHaveBeenCalled();
    });

    it('sends the merged request right after VS Code\'s, with the ids the debugger announced', async () => {
        await choose({ overrides: { [IOE]: { thrown: true } } });
        const session = startSession('1');
        initialize(session, { supportsExceptionOptions: true, exceptionBreakpointFilters: [{ filter: 'thrown' }, { filter: 'user' }] });
        await vscodeSends(session, { filters: ['user'] });
        expect(sentExceptionRequests(session)).toEqual([{ filters: [], filterOptions: [{ filterId: 'thrown', condition: IOE }, { filterId: 'user' }] }]);
    });

    it('does not take its own request for VS Code\'s (no loop, VS Code\'s filters kept)', async () => {
        await choose({ overrides: { [IOE]: { thrown: true } } });
        const session = startSession('1');
        initialize(session, VSDBG_INIT);
        await vscodeSends(session, { filters: ['user-unhandled'] });
        await settle();
        expect(sentExceptionRequests(session)).toHaveLength(1);
        // The Breakpoints section as VS Code sent it, not as we sent it
        expect(ExceptionSettingsStore.seen.filters.userUnhandled).toEqual({ kind: 'all' });
    });

    it('sends the merged request again when VS Code sends a new one (a filter ticked in the Breakpoints section)', async () => {
        await choose({ overrides: { [IOE]: { thrown: true } } });
        const session = startSession('1');
        initialize(session, VSDBG_INIT);
        await vscodeSends(session, { filters: ['user-unhandled'] });
        await vscodeSends(session, { filters: ['all', 'user-unhandled'] });
        expect(sentExceptionRequests(session)).toEqual([
            { filters: [], filterOptions: [{ filterId: 'all', condition: IOE }, { filterId: 'user-unhandled' }] },
            { filters: [], filterOptions: [{ filterId: 'all' }, { filterId: 'user-unhandled' }] },
        ]);
    });

    it('waits for VS Code\'s request before sending to a new session', async () => {
        const session = startSession('1');
        initialize(session, VSDBG_INIT);
        await choose({ overrides: { [IOE]: { thrown: true } } });
        expect(session.customRequest).not.toHaveBeenCalled();
    });

    it('sends a change in the window to every running session', async () => {
        const a = startSession('a');
        const b = startSession('b');
        initialize(a, VSDBG_INIT);
        initialize(b, NETCOREDBG_INIT);
        await vscodeSends(a, { filters: ['user-unhandled'] });
        await vscodeSends(b, { filters: [] });
        await choose({ allThrown: true });
        expect(sentExceptionRequests(a)).toEqual([{ filters: [], filterOptions: [{ filterId: 'all' }, { filterId: 'user-unhandled' }] }]);
        expect(sentExceptionRequests(b)).toEqual([{ filters: [], filterOptions: [{ filterId: 'all' }] }]);
    });

    it('sends VS Code\'s own request again once, when the last choice is cleared', async () => {
        await choose({ overrides: { [IOE]: { thrown: true } } });
        const session = startSession('1');
        initialize(session, VSDBG_INIT);
        await vscodeSends(session, { filters: ['user-unhandled'] });
        await choose({});
        await choose({ custom: ['My.E'] });
        expect(sentExceptionRequests(session)).toEqual([
            { filters: [], filterOptions: [{ filterId: 'all', condition: IOE }, { filterId: 'user-unhandled' }] },
            { filters: ['user-unhandled'] },
        ]);
        // ... and takes VS Code's next one as VS Code's again
        await vscodeSends(session, { filters: ['user-unhandled'] });
        expect(sentExceptionRequests(session)).toHaveLength(2);
    });

    it('logs a refusal of the debugger (verified: false) and a failed request', async () => {
        await choose({ overrides: { [IOE]: { thrown: true } } });
        const refusing = startSession('1', { setExceptionBreakpoints: { breakpoints: [{ verified: true }, { verified: false, message: 'no such filter' }] } });
        initialize(refusing, VSDBG_INIT);
        await vscodeSends(refusing, { filters: [] });
        expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('no such filter'));

        const failing = startSession('2', { setExceptionBreakpoints: new Error('gone') });
        initialize(failing, VSDBG_INIT);
        await vscodeSends(failing, { filters: [] });
        expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('failed'), expect.any(Error));
    });

    it('forgets a session that exited or terminated', async () => {
        const exited = startSession('1');
        const terminated = startSession('2');
        for (const session of [exited, terminated]) {
            initialize(session, VSDBG_INIT);
            await vscodeSends(session, { filters: [] });
        }
        exited.tracker.onExit();
        mockTerminate.forEach(listener => listener(terminated));
        await choose({ allThrown: true });
        expect(exited.customRequest).not.toHaveBeenCalled();
        expect(terminated.customRequest).not.toHaveBeenCalled();
    });

    it('ignores what is not a request', async () => {
        await choose({ allThrown: true });
        const session = startSession('1');
        session.tracker.onWillReceiveMessage({ type: 'event', command: 'setExceptionBreakpoints', arguments: { filters: [] } });
        await settle();
        expect(session.customRequest).not.toHaveBeenCalled();
    });
});

describe('ExceptionBreakpoints: the exception stop', () => {
    async function stopOn(session: FakeSession, reason = 'exception') {
        session.tracker.onDidSendMessage({ type: 'event', event: 'stopped', body: { reason, threadId: 7 } });
        await settle();
        await settle();
    }

    async function stoppedSession(info: unknown) {
        const session = startSession('1', { exceptionInfo: info });
        initialize(session, VSDBG_INIT);
        await vscodeSends(session, { filters: ['user-unhandled'] });
        await stopOn(session);
        return session;
    }

    it('reads the exception from exceptionInfo and sets the context keys', async () => {
        const changes: unknown[] = [];
        ExceptionBreakpoints.onDidChangeStoppedException(stopped => changes.push(stopped?.type));
        const session = await stoppedSession({ exceptionId: `CLR/${IOE}`, breakMode: 'userUnhandled' });
        expect(session.requests).toContainEqual({ command: 'exceptionInfo', args: { threadId: 7 } });
        expect(ExceptionBreakpoints.stoppedException).toMatchObject({ type: IOE, breakMode: 'userUnhandled' });
        expect(mockContext.get('shinobi.debug.stoppedOnException')).toBe(IOE);
        expect(mockContext.get('shinobi.debug.stoppedExceptionMode')).toBe('userUnhandled');
        expect(mockContext.get('shinobi.debug.stoppedExceptionBreaksWhenThrown')).toBe(false);
        expect(changes).toEqual([IOE]);
    });

    it('updates "breaks when thrown" when the settings change while stopped', async () => {
        await stoppedSession({ exceptionId: `CLR/${IOE}`, breakMode: 'always' });
        await choose({ overrides: { [IOE]: { thrown: true } } });
        expect(mockContext.get('shinobi.debug.stoppedExceptionBreaksWhenThrown')).toBe(true);
    });

    it.each(['continue', 'next', 'stepIn', 'stepOut', 'disconnect', 'terminate', 'restart'])('clears it on the %s request', async command => {
        const session = await stoppedSession({ exceptionId: `CLR/${IOE}` });
        session.tracker.onWillReceiveMessage({ type: 'request', command, arguments: {} });
        expect(ExceptionBreakpoints.stoppedException).toBeUndefined();
        expect(mockContext.get('shinobi.debug.stoppedOnException')).toBe('');
    });

    it('clears it on the continued event, a stop of another kind, and when the session ends', async () => {
        let session = await stoppedSession({ exceptionId: `CLR/${IOE}` });
        session.tracker.onDidSendMessage({ type: 'event', event: 'continued', body: {} });
        expect(ExceptionBreakpoints.stoppedException).toBeUndefined();

        session = await stoppedSession({ exceptionId: `CLR/${IOE}` });
        await stopOn(session, 'breakpoint');
        expect(ExceptionBreakpoints.stoppedException).toBeUndefined();

        session = await stoppedSession({ exceptionId: `CLR/${IOE}` });
        mockTerminate.forEach(listener => listener(session));
        expect(ExceptionBreakpoints.stoppedException).toBeUndefined();
    });

    it('keeps the stop of one session when another continues', async () => {
        await stoppedSession({ exceptionId: `CLR/${IOE}` });
        const other = startSession('2');
        other.tracker.onWillReceiveMessage({ type: 'request', command: 'continue', arguments: {} });
        other.tracker.onDidSendMessage({ type: 'event', event: 'continued', body: {} });
        expect(ExceptionBreakpoints.stoppedException?.type).toBe(IOE);
    });

    it('has no stop when exceptionInfo fails or names no type', async () => {
        await stoppedSession(new Error('not supported'));
        expect(ExceptionBreakpoints.stoppedException).toBeUndefined();
        await stoppedSession({});
        expect(ExceptionBreakpoints.stoppedException).toBeUndefined();
    });
});
