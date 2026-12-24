vi.mock('vscode', () => {
    const items: any[] = [];
    return {
        items,
        StatusBarAlignment: { Left: 1, Right: 2 },
        window: {
            createStatusBarItem: (id: string) => {
                const item = { id, text: '', visible: false, disposed: false, show() { item.visible = true; }, hide() { item.visible = false; }, dispose() { item.disposed = true; item.visible = false; } };
                items.push(item);
                return item;
            },
        },
    };
}, { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as vscode from 'vscode';
import { TestRunStatus } from '../../../../services/testing/testRunStatus';
import { EMPTY_DURATIONS, recordRun } from '../../../../services/testing/testTimeEstimate';

const mock = vscode as any;
/** The text after the spinning icon */
const shown = () => mock.items[0].text.replace(/^\$\(loading~spin\) /, '');

function store(initial: unknown = undefined) {
    const saved: unknown[] = [];
    return { saved, get: () => initial, update: (value: unknown) => { saved.push(value); } };
}

describe('TestRunStatus (the status bar item of a test run)', () => {
    let now = 0;
    const clock = () => now;

    beforeEach(() => {
        vi.useFakeTimers();
        mock.items.length = 0;
        now = 0;
    });
    afterEach(() => vi.useRealTimers());

    it('shows while the run runs, estimating before it has a basis', () => {
        const status = new TestRunStatus(store(), [], clock);
        status.expect(['a', 'b', 'c']);
        vi.advanceTimersByTime(1000);

        const [item] = mock.items;
        expect(item.visible).toBe(true);
        expect(shown()).toBe('Tests: 0/3 · estimating…');
        status.end();
    });

    it('counts the results and estimates from the durations of the last run', () => {
        const durations = recordRun(EMPTY_DURATIONS, new Map([['a', 30_000], ['b', 50_000], ['c', 90_000]]));
        const status = new TestRunStatus(store(durations), [], clock);
        status.expect(['a', 'b', 'c']);
        status.projectStarted(false);
        expect(shown()).toBe('Tests: 0/3 · about 3 min left');

        now = 30_000;
        status.result('a', 30_000);
        vi.advanceTimersByTime(1000);
        expect(shown()).toBe('Tests: 1/3 · about 2 min left');
        status.end();
    });

    it('estimates a first run from its pace since the first result', () => {
        const status = new TestRunStatus(store(), [], clock);
        status.expect(Array.from({ length: 50 }, (_, i) => `t${i}`));
        status.projectStarted(false);
        now = 60_000; // the build took a minute
        status.result('t0', 100);
        now = 80_000;
        for (let i = 1; i <= 10; i++) status.result(`t${i}`, 100);
        vi.advanceTimersByTime(1000);

        // 10 tests in 20 s since the first result, 39 left: 78 s, about 1 min
        expect(shown()).toBe('Tests: 11/50 · about 1 min left');
        status.end();
    });

    it('holds the estimate back while a VSTest project runs', () => {
        const durations = recordRun(EMPTY_DURATIONS, new Map([['a', 30_000]]));
        const status = new TestRunStatus(store(durations), [], clock);
        status.expect(['a']);
        status.projectStarted(true);
        vi.advanceTimersByTime(1000);
        expect(shown()).toBe('Tests: 0/1 · running…');

        status.projectEnded(true);
        vi.advanceTimersByTime(1000);
        expect(shown()).toBe('Tests: 0/1 · less than a minute left');
        status.end();
    });

    it('counts a test once, and tests that were not expected too', () => {
        const status = new TestRunStatus(store(), [], clock);
        status.expect(['a']);
        status.result('a', 5);
        status.result('a', 5);
        status.result('b', 5);
        vi.advanceTimersByTime(1000);

        expect(shown()).toMatch(/^Tests: 2\/2 · /);
        status.end();
    });

    it('disappears at the end and stores the durations of the run', () => {
        const durations = store();
        const status = new TestRunStatus(durations, [], clock);
        status.expect(['a', 'b']);
        status.result('a', 120);
        status.result('b');

        status.end();
        vi.advanceTimersByTime(5000);

        expect(mock.items[0].disposed).toBe(true);
        expect(durations.saved).toEqual([{ run: 1, tests: { a: { ms: 120, seen: 1 } } }]);
    });

    it('stores nothing when no test got a duration (a failed build, a cancel before the tests)', () => {
        const durations = store();
        const status = new TestRunStatus(durations, [], clock);
        status.expect(['a']);
        status.result('a');
        status.end();

        expect(durations.saved).toEqual([]);
    });
});
