// Where the Exception Settings are kept (workspace state), and the Breakpoints section's filters as the last session got them
const mockExtensions = new Set<string>();

vi.mock('vscode', () => {
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => {
            this.listeners.push(listener);
            return { dispose: () => { this.listeners = this.listeners.filter(entry => entry !== listener); } };
        };
        fire(value: T) { this.listeners.forEach(listener => listener(value)); }
    }
    return { EventEmitter, env: { uriScheme: 'vscode' }, extensions: { getExtension: (id: string) => mockExtensions.has(id) ? { id } : undefined } };
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExceptionSettingsStore } from '../../../../../services/debug/exceptionSettings/exceptionSettingsStore';
import { ALL_TYPES, NO_TYPES } from '../../../../../types/exceptionFilters';

class FakeMemento {
    readonly values = new Map<string, unknown>();
    readonly update = vi.fn(async (key: string, value: unknown) => { this.values.set(key, value); });
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    keys() { return [...this.values.keys()]; }
}

let state: FakeMemento;
let changes: number;
const unsubscribe: Array<{ dispose(): void }> = [];

beforeEach(() => {
    mockExtensions.clear();
    state = new FakeMemento();
    ExceptionSettingsStore.init(state as never);
    changes = 0;
    unsubscribe.push(ExceptionSettingsStore.onDidChange(() => changes++));
});

describe('ExceptionSettingsStore.settings', () => {
    it('is empty before anything is stored', () => {
        expect(ExceptionSettingsStore.settings).toEqual({ overrides: {}, custom: [] });
    });

    it('stores per workspace and fires a change', async () => {
        await ExceptionSettingsStore.update({ allThrown: true, overrides: { A: { thrown: false } }, custom: ['A'] });
        expect(state.update).toHaveBeenCalledWith('shinobi.exceptionSettings', expect.anything());
        expect(ExceptionSettingsStore.settings).toEqual({ allThrown: true, overrides: { A: { thrown: false } }, custom: ['A'] });
        expect(changes).toBe(1);
    });

    it('fills in fields an older stored value does not have', () => {
        state.values.set('shinobi.exceptionSettings', { allUserUnhandled: false });
        expect(ExceptionSettingsStore.settings).toEqual({ allUserUnhandled: false, overrides: {}, custom: [] });
    });

    it('hands out copies (a caller changing them does not change what is stored)', () => {
        state.values.set('shinobi.exceptionSettings', { overrides: { A: { thrown: true } }, custom: ['A'] });
        const settings = ExceptionSettingsStore.settings;
        settings.custom.push('B');
        delete settings.overrides.A;
        expect(ExceptionSettingsStore.settings).toEqual({ overrides: { A: { thrown: true } }, custom: ['A'] });
    });
});

describe('ExceptionSettingsStore.seen', () => {
    it('before a session: Microsoft\'s debugger with User-Unhandled ticked', () => {
        mockExtensions.add('ms-dotnettools.csharp');
        expect(ExceptionSettingsStore.seen).toEqual({ filters: { thrown: NO_TYPES, userUnhandled: ALL_TYPES }, debugger: 'vsdbg' });
        expect(ExceptionSettingsStore.hasSeen).toBe(false);
    });

    it('before a session: Microsoft\'s wins when both C# extensions are installed', () => {
        mockExtensions.add('ms-dotnettools.csharp');
        mockExtensions.add('muhammad-sammy.csharp');
        expect(ExceptionSettingsStore.seen.debugger).toBe('vsdbg');
    });

    it('before a session: the Open VSX extension (netcoredbg) with no filter ticked', () => {
        mockExtensions.add('muhammad-sammy.csharp');
        expect(ExceptionSettingsStore.seen).toEqual({ filters: { thrown: NO_TYPES, userUnhandled: NO_TYPES }, debugger: 'netcoredbg' });
    });

    it('before a session, without a C# extension: unknown, nothing ticked', () => {
        expect(ExceptionSettingsStore.seen).toEqual({ filters: { thrown: NO_TYPES, userUnhandled: NO_TYPES }, debugger: 'unknown' });
    });

    it('stores what a session showed, and only when it changed', async () => {
        mockExtensions.add('ms-dotnettools.csharp');
        const seen = { filters: { thrown: ALL_TYPES, userUnhandled: NO_TYPES }, debugger: 'netcoredbg' as const };
        await ExceptionSettingsStore.setSeen(seen);
        await ExceptionSettingsStore.setSeen({ ...seen, filters: { ...seen.filters } });
        expect(state.update).toHaveBeenCalledTimes(1);
        expect(changes).toBe(1);
        expect(ExceptionSettingsStore.seen).toEqual(seen);
        expect(ExceptionSettingsStore.hasSeen).toBe(true);
    });
});

afterEach(() => { unsubscribe.splice(0).forEach(entry => entry.dispose()); });
