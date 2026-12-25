// A trigger during a running callback is not lost (review A2-4)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DebounceManager, SimpleDebounceManager } from '../../../../services/shared/debounceManager';

// Fake timers: the debounce and the callbacks' work are timers, so the test moves the clock instead of waiting for it
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)); // deliberate: the callbacks' work, on the fake clock
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('debounce managers', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('runs once more after the callback when a trigger came in while it ran', async () => {
        let runs = 0;
        const debouncer = new SimpleDebounceManager(async () => { runs++; await sleep(60); }, 10);

        debouncer.trigger();
        await advance(30); // the callback is running
        expect(runs).toBe(1);
        debouncer.trigger();
        await advance(250);

        expect(runs).toBe(2);
        debouncer.dispose();
    });

    it('does not run again when nothing came in', async () => {
        let runs = 0;
        const debouncer = new SimpleDebounceManager(async () => { runs++; await sleep(30); }, 10);
        debouncer.trigger();
        await advance(200);
        expect(runs).toBe(1);
        debouncer.dispose();
    });

    it('keeps the items that arrive during processing for the next run', async () => {
        const batches: number[][] = [];
        const debouncer = new DebounceManager<number>(async items => { batches.push(items); await sleep(60); }, 10);

        debouncer.trigger(1);
        await advance(30);
        debouncer.trigger(2);
        await advance(250);

        expect(batches).toEqual([[1], [2]]);
        debouncer.dispose();
    });

    it('cancel drops a pending rerun', async () => {
        let runs = 0;
        let release: () => void = () => { };
        // The run ends when the test says so
        const debouncer = new SimpleDebounceManager(async () => { runs++; await new Promise<void>(resolve => { release = resolve; }); }, 10);
        debouncer.trigger();
        await advance(10);
        expect(runs).toBe(1);
        debouncer.trigger();
        await advance(40); // the timer fires while the run goes on: a rerun is pending
        debouncer.cancel();
        release();
        await advance(100);
        expect(runs).toBe(1);
    });
});
