// The Exception Settings tab on the host (the requests of its page, its context menu commands, what it shows) and the two
// commands of an exception stop (Break When This Exception Type Is Thrown / Don't Break on This Exception Type)
type Listener = (value: any) => any;

interface FakePanel {
    posted: any[];
    reveal: jest.Mock;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockExtensions = new Set<string>();
const mockWarning = vi.fn();
const mockInformation = vi.fn();
const mockStatus = vi.fn();
const mockExecute = vi.fn();
const mockStop: { stopped?: { type: string; breakMode?: string }; listeners: Listener[] } = { listeners: [] };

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
        window: {
            createWebviewPanel: () => {
                const received: Listener[] = [];
                const disposed: Listener[] = [];
                const panel = {
                    posted: [] as any[],
                    reveal: vi.fn(),
                    webview: {
                        html: '',
                        postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                        onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                    },
                    onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                    receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                    dispose: () => disposed.forEach(listener => listener(undefined)),
                };
                mockPanels.push(panel);
                return panel;
            },
            showWarningMessage: (...args: unknown[]) => mockWarning(...args),
            showInformationMessage: (...args: unknown[]) => mockInformation(...args),
            setStatusBarMessage: (...args: unknown[]) => mockStatus(...args),
        },
        commands: { executeCommand: (...args: unknown[]) => mockExecute(...args) },
        extensions: { getExtension: (id: string) => mockExtensions.has(id) ? {} : undefined },
        ViewColumn: { Active: -1 },
        Uri: { joinPath: () => ({}) },
    };
}, { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
vi.mock('../../../../services/debug/exceptionSettings/exceptionBreakpointsTracker', () => ({
    ExceptionBreakpoints: {
        get stoppedException() { return mockStop.stopped; },
        onDidChangeStoppedException: (listener: Listener) => {
            mockStop.listeners.push(listener);
            return { dispose: () => { mockStop.listeners = mockStop.listeners.filter(entry => entry !== listener); } };
        },
    },
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExceptionSettingsPanel } from '../../../../webview/providers/ExceptionSettingsPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {} } as never;
import { ExceptionSettingsStore } from '../../../../services/debug/exceptionSettings/exceptionSettingsStore';
import { breakWhenThrown, dontBreakOnType } from '../../../../services/debug/exceptionSettings/exceptionSettingsCommands';
import { CLR_EXCEPTIONS } from '../../../../services/debug/exceptionSettings/exceptionCatalog';
import { ALL_TYPES, NO_TYPES } from '../../../../types/exceptionFilters';

const IOE = 'System.InvalidOperationException';
const ANE = 'System.ArgumentNullException';

class FakeMemento {
    readonly values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
    keys() { return [...this.values.keys()]; }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0)); // deliberate: drains the promise chain of fully mocked calls (no timer, no I/O): one macrotask is enough, on any machine
const panel = () => mockPanels[mockPanels.length - 1];
const lastState = () => [...panel().posted].reverse().find(message => message.type === 'state')?.state;
const settings = () => ExceptionSettingsStore.settings;

function open() {
    ExceptionSettingsPanel.show(ctx);
    return panel();
}

beforeEach(() => {
    mockExtensions.clear();
    mockExtensions.add('ms-dotnettools.csharp');
    [mockWarning, mockInformation, mockStatus, mockExecute].forEach(mock => mock.mockReset());
    mockStop.stopped = undefined;
    ExceptionSettingsStore.init(new FakeMemento() as never);
});

afterEach(() => {
    mockPanels.splice(0).forEach(entry => entry.dispose());
});

describe('ExceptionSettingsPanel: the tab', () => {
    it('sends its state on ready: the catalog with the added types sorted in, the filters, the debugger, the stop', async () => {
        await ExceptionSettingsStore.update({ overrides: {}, custom: ['Zed.MyException', 'Abc.MyException', IOE] });
        mockStop.stopped = { type: ANE };
        await open().receive({ type: 'ready' });
        const state = lastState();
        expect(state.catalog).toHaveLength(CLR_EXCEPTIONS.length + 2);
        expect(state.catalog[0]).toBe('Abc.MyException');
        expect(state.catalog[state.catalog.length - 1]).toBe('Zed.MyException');
        expect(state.catalog.filter((name: string) => name === IOE)).toHaveLength(1);
        expect(state).toMatchObject({ editor: { thrown: NO_TYPES, userUnhandled: ALL_TYPES }, editorSeen: false, debugger: 'vsdbg', stoppedOn: ANE });
    });

    it('a second show reveals the same tab and sends its state again', async () => {
        const first = open();
        first.posted.length = 0;
        ExceptionSettingsPanel.show(ctx);
        await flush();
        expect(mockPanels).toHaveLength(1);
        expect(first.reveal).toHaveBeenCalled();
        expect(lastState()).toBeDefined();
    });

    it('opens a new tab once the first is closed', () => {
        open().dispose();
        open();
        expect(mockPanels).toHaveLength(2);
    });

    it('sends the state again when the settings or the stop change', async () => {
        const tab = open();
        await ExceptionSettingsStore.update({ allThrown: true, overrides: {}, custom: [] });
        await flush();
        expect(lastState().settings.allThrown).toBe(true);
        tab.posted.length = 0;
        mockStop.stopped = { type: IOE };
        mockStop.listeners.forEach(listener => listener(mockStop.stopped));
        await flush();
        expect(lastState().stoppedOn).toBe(IOE);
    });

    it('stops sending once closed', async () => {
        const tab = open();
        tab.dispose();
        tab.posted.length = 0;
        await ExceptionSettingsStore.update({ allThrown: true, overrides: {}, custom: [] });
        mockStop.listeners.forEach(listener => listener(undefined));
        await flush();
        expect(tab.posted).toEqual([]);
    });

    it('setChoice sets each named type', async () => {
        await open().receive({ type: 'setChoice', column: 'thrown', names: [IOE, ANE], value: true });
        expect(settings().overrides).toEqual({ [IOE]: { thrown: true }, [ANE]: { thrown: true } });
    });

    it('setAll sets the root row', async () => {
        await open().receive({ type: 'setAll', column: 'userUnhandled', value: false });
        expect(settings().allUserUnhandled).toBe(false);
    });

    it('add puts a new type in the list, checked for Break When Thrown, once', async () => {
        const tab = open();
        await tab.receive({ type: 'add', name: '  My.OrderNotFoundException ' });
        await tab.receive({ type: 'add', name: 'My.OrderNotFoundException' });
        expect(settings().custom).toEqual(['My.OrderNotFoundException']);
        expect(settings().overrides).toEqual({ 'My.OrderNotFoundException': { thrown: true } });
    });

    it('add of a type the catalog has checks it without adding it again', async () => {
        await open().receive({ type: 'add', name: IOE });
        expect(settings().custom).toEqual([]);
        expect(settings().overrides).toEqual({ [IOE]: { thrown: true } });
    });

    it('add refuses a name that is not a full type name, with an error the page shows', async () => {
        const tab = open();
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await tab.receive({ type: 'add', name: 'not a type' });
        logged.mockRestore();
        expect(tab.posted).toContainEqual({ type: 'error', message: '"not a type" is not a full type name, such as System.InvalidOperationException.' });
        expect(settings().custom).toEqual([]);
    });

    it('remove drops the added types and their choices, not the catalog\'s', async () => {
        await ExceptionSettingsStore.update({ overrides: { 'My.A': { thrown: true }, 'My.B': { thrown: true }, [IOE]: { thrown: true } }, custom: ['My.A', 'My.B'] });
        await open().receive({ type: 'remove', names: ['My.A', IOE] });
        expect(settings()).toEqual({ overrides: { 'My.B': { thrown: true }, [IOE]: { thrown: true } }, custom: ['My.B'] });
    });

    it('Restore to Default asks first; Cancel keeps the settings', async () => {
        const before = { allThrown: true, overrides: { 'My.A': { thrown: true } }, custom: ['My.A'] };
        await ExceptionSettingsStore.update(before);
        const tab = open();
        mockWarning.mockResolvedValue(undefined);
        await tab.receive({ type: 'restoreDefaults' });
        expect(mockWarning).toHaveBeenCalledWith(expect.stringContaining('Restore the exception settings'), { modal: true }, 'Restore');
        expect(settings()).toEqual(before);
        mockWarning.mockResolvedValue('Restore');
        await tab.receive({ type: 'restoreDefaults' });
        expect(settings()).toEqual({ overrides: {}, custom: [] });
    });

    it('openBreakpoints shows the Breakpoints section', async () => {
        await open().receive({ type: 'openBreakpoints' });
        expect(mockExecute).toHaveBeenCalledWith('workbench.debug.action.focusBreakpointsView');
    });
});

describe('ExceptionSettingsPanel: the context menu', () => {
    it('Continue When Unhandled in User Code on a row sets the row, unchecked or checked', async () => {
        await ExceptionSettingsPanel.continueWhenUnhandled({ webviewSection: 'exceptionType', exceptionType: IOE, exceptionContinuesUnhandled: false });
        expect(settings().overrides).toEqual({ [IOE]: { userUnhandled: false } });
        await ExceptionSettingsPanel.continueWhenUnhandled({ webviewSection: 'exceptionType', exceptionType: IOE, exceptionContinuesUnhandled: true });
        expect(settings().overrides).toEqual({});
    });

    it('acts on the selected rows when opened on one of them, on the row alone otherwise', async () => {
        const tab = open();
        await tab.receive({ type: 'select', names: [IOE, ANE] });
        await ExceptionSettingsPanel.continueWhenUnhandled({ webviewSection: 'exceptionType', exceptionType: ANE, exceptionContinuesUnhandled: false });
        expect(Object.keys(settings().overrides).sort()).toEqual([ANE, IOE]);
        await ExceptionSettingsPanel.continueWhenUnhandled({ webviewSection: 'exceptionType', exceptionType: 'System.Exception', exceptionContinuesUnhandled: false });
        expect(Object.keys(settings().overrides).sort()).toEqual([ANE, 'System.Exception', IOE]);
    });

    it('on the Common Language Runtime Exceptions row sets every type', async () => {
        await ExceptionSettingsPanel.continueWhenUnhandled({ webviewSection: 'exceptionCategory', exceptionContinuesUnhandled: false });
        expect(settings().allUserUnhandled).toBe(false);
        await ExceptionSettingsPanel.continueWhenUnhandled({ webviewSection: 'exceptionCategory', exceptionContinuesUnhandled: true });
        expect(settings().allUserUnhandled).toBe(true);
    });

    it('does nothing without a row (the palette)', async () => {
        await ExceptionSettingsPanel.continueWhenUnhandled(undefined);
        await ExceptionSettingsPanel.deleteTypes(undefined);
        expect(settings()).toEqual({ overrides: {}, custom: [] });
    });

    it('Delete removes the added types among the selection', async () => {
        await ExceptionSettingsStore.update({ overrides: { 'My.A': { thrown: true } }, custom: ['My.A', 'My.B', 'My.C'] });
        const tab = open();
        await tab.receive({ type: 'select', names: ['My.A', 'My.B', IOE] });
        await ExceptionSettingsPanel.deleteTypes({ webviewSection: 'exceptionType', exceptionType: 'My.A', exceptionAdded: true });
        expect(settings()).toEqual({ overrides: {}, custom: ['My.C'] });
    });
});

describe('Break When This Exception Type Is Thrown / Don\'t Break on This Exception Type', () => {
    it('say so when the debugger is not stopped on an exception', async () => {
        await breakWhenThrown();
        await dontBreakOnType();
        expect(mockInformation).toHaveBeenCalledTimes(2);
        expect(mockInformation).toHaveBeenCalledWith('The debugger is not stopped on an exception.');
        expect(settings()).toEqual({ overrides: {}, custom: [] });
    });

    it('Break When Thrown checks the stopped type', async () => {
        mockStop.stopped = { type: IOE, breakMode: 'userUnhandled' };
        await breakWhenThrown();
        expect(settings()).toEqual({ overrides: { [IOE]: { thrown: true } }, custom: [] });
        expect(mockStatus).toHaveBeenCalledWith(`The debugger breaks when ${IOE} is thrown.`, 4000);
    });

    it('adds a type the list does not have', async () => {
        mockStop.stopped = { type: 'My.OrderNotFoundException', breakMode: 'unhandled' };
        await breakWhenThrown();
        expect(settings()).toEqual({ overrides: { 'My.OrderNotFoundException': { thrown: true } }, custom: ['My.OrderNotFoundException'] });
    });

    it('Don\'t Break refuses an unhandled exception', async () => {
        mockStop.stopped = { type: IOE, breakMode: 'unhandled' };
        await dontBreakOnType();
        expect(mockInformation).toHaveBeenCalledWith(`The debugger always stops on an unhandled exception: ${IOE} ends the program.`);
        expect(settings().overrides).toEqual({});
    });

    it('Don\'t Break after a user-unhandled stop sets Continue When Unhandled in User Code', async () => {
        mockStop.stopped = { type: IOE, breakMode: 'userUnhandled' };
        await dontBreakOnType();
        expect(settings().overrides).toEqual({ [IOE]: { userUnhandled: false } });
        expect(mockStatus).toHaveBeenCalledWith(`The debugger no longer breaks on ${IOE}.`, 4000);
    });

    it('Don\'t Break after a stop when thrown clears Break When Thrown', async () => {
        await ExceptionSettingsStore.update({ overrides: { [IOE]: { thrown: true } }, custom: [] });
        mockStop.stopped = { type: IOE, breakMode: 'always' };
        await dontBreakOnType();
        expect(settings().overrides).toEqual({});
    });

    it('Don\'t Break on a type thrown with All Exceptions ticked keeps it out of the list\'s checks', async () => {
        await ExceptionSettingsStore.setSeen({ filters: { thrown: ALL_TYPES, userUnhandled: ALL_TYPES }, debugger: 'vsdbg' });
        mockStop.stopped = { type: 'My.Swallowed', breakMode: 'always' };
        await dontBreakOnType();
        expect(settings()).toEqual({ overrides: { 'My.Swallowed': { thrown: false } }, custom: ['My.Swallowed'] });
    });
});
