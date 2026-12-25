import { afterEach, describe, expect, it, vi } from "vitest";
import { UnloadedVisibility, hidesUnloaded } from '../../../../services/solution/unloadedVisibility';

describe('hidesUnloaded', () => {
    it('hides by default only with a filter open', () => {
        expect(hidesUnloaded({ filterOpen: true, showUnloaded: undefined, showAllFiles: false })).toBe(true);
        expect(hidesUnloaded({ filterOpen: false, showUnloaded: undefined, showAllFiles: false })).toBe(false);
    });

    it('Show Unloaded Projects shows them with a filter open', () => {
        expect(hidesUnloaded({ filterOpen: true, showUnloaded: true, showAllFiles: false })).toBe(false);
    });

    it('Hide Unloaded Projects also hides them in a plain solution, as in Visual Studio', () => {
        expect(hidesUnloaded({ filterOpen: false, showUnloaded: false, showAllFiles: false })).toBe(true);
    });

    it('Show All Files shows them whatever the rest says', () => {
        for (const filterOpen of [true, false]) {
            for (const showUnloaded of [true, false, undefined]) {
                expect(hidesUnloaded({ filterOpen, showUnloaded, showAllFiles: true })).toBe(false);
            }
        }
    });
});

describe('UnloadedVisibility', () => {
    afterEach(() => { UnloadedVisibility.set(undefined); });

    it('remembers the choice and tells the listeners', () => {
        const listener = vi.fn();
        const subscription = UnloadedVisibility.onDidChange(listener);
        expect(UnloadedVisibility.get()).toBeUndefined();
        UnloadedVisibility.set(true);
        expect(UnloadedVisibility.get()).toBe(true);
        expect(listener).toHaveBeenCalledTimes(1);
        subscription.dispose();
        UnloadedVisibility.set(false);
        expect(listener).toHaveBeenCalledTimes(1);
    });
});
