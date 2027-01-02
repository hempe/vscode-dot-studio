/**
 * src/test/e2e/lib/workbench.mjs pickQuick: at most `seconds` in all, and a quick pick that closed (and did not open again within 2 s)
 * throws at once, so quickOpen opens it again. It read the rows with quickItems' own 15 s wait for a pick to open, each turn: S-editorconfig.1
 * sat 118 s on a Quick Open that the Solution Explorer's start had closed, until its budget ran out (Linux CI 53180295297).
 * Against a fake window on a fake clock (only Date and the window's waits: the pick's own waits are all win.waitForTimeout).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

type Win = object;
type Workbench = { pickQuick(win: Win, pattern: RegExp, seconds?: number): Promise<void> };
const load = async () => await import(pathToFileURL(join(resolve(__dirname, '../../e2e/lib'), 'workbench.mjs')).href) as Workbench;

/** A window whose quick pick is visible and shows `rows` as the functions say at the fake time (ms since the start) */
function fakeWindow(visibleAt: (ms: number) => boolean, rowsAt: (ms: number) => string[]) {
    const start = Date.now();
    const elapsed = () => Date.now() - start;
    const clicked: string[] = [];
    const rowLocator = {
        evaluateAll: async () => rowsAt(elapsed()),
        nth: (index: number) => ({ click: async () => { clicked.push(rowsAt(elapsed())[index]); } }),
    };
    const widget = { isVisible: async () => visibleAt(elapsed()), locator: () => rowLocator };
    const win = {
        locator: () => widget,
        waitForTimeout: async (ms: number) => { vi.setSystemTime(Date.now() + ms); },
        mouse: { move: async () => undefined },
    };
    return { win, clicked, elapsed };
}

describe('pickQuick', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
    afterEach(() => { vi.useRealTimers(); });

    it('picks the row once it shows', async () => {
        const { pickQuick } = await load();
        const { win, clicked } = fakeWindow(() => true, ms => ms < 1000 ? ['other.txt'] : ['other.txt', '.editorconfig EditorConfigDemo']);
        await pickQuick(win, /^\.editorconfig\b/, 15);
        expect(clicked).toEqual(['.editorconfig EditorConfigDemo']);
    });

    it('a quick pick that closed and stays closed: throws within a few seconds, not after the budget', async () => {
        const { pickQuick } = await load();
        const { win, elapsed } = fakeWindow(ms => ms < 500, () => ['other.txt']);
        await expect(pickQuick(win, /^\.editorconfig\b/, 15)).rejects.toThrow(/closed before/);
        expect(elapsed()).toBeLessThan(4000);
    });

    it('closed for a moment (the next pick of a command replacing this one): still picks', async () => {
        const { pickQuick } = await load();
        const { win, clicked } = fakeWindow(ms => ms < 500 || ms > 1500, ms => ms > 1500 ? ['Debug', 'Release'] : ['x']);
        await pickQuick(win, /^Release$/, 15);
        expect(clicked).toEqual(['Release']);
    });

    it('no row matches: gives up after `seconds`, naming the rows', async () => {
        const { pickQuick } = await load();
        const { win, elapsed } = fakeWindow(() => true, () => ['other.txt']);
        await expect(pickQuick(win, /^\.editorconfig\b/, 5)).rejects.toThrow('no quick pick row matches /^\\.editorconfig\\b/: ["other.txt"]');
        expect(elapsed()).toBeGreaterThanOrEqual(5000);
        expect(elapsed()).toBeLessThan(7000);
    });
});
