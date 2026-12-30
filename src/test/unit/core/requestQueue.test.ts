import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestQueue } from '../../../core/requestQueue';
import { setLogSink } from '../../../core/logger';

describe('RequestQueue', () => {
    const lines: string[] = [];
    beforeEach(() => {
        vi.useFakeTimers();
        lines.length = 0;
        const keep = (message: string) => { lines.push(message); };
        setLogSink({ trace: keep, debug: keep, info: keep, warn: keep, error: keep });
    });
    afterEach(() => {
        setLogSink(undefined);
        vi.useRealTimers();
    });

    const after = (ms: number) => () => new Promise<string>(resolve => setTimeout(() => resolve('ok'), ms));

    it('runs no more tasks at once than allowed', async () => {
        const queue = new RequestQueue(1);
        let running = 0;
        let most = 0;
        const task = async () => { running++; most = Math.max(most, running); await after(10)(); running--; };
        const all = Promise.all([queue.next(task), queue.next(task), queue.next(task)]);
        await vi.advanceTimersByTimeAsync(100);
        await all;
        expect(most).toBe(1);
    });

    it('logs how long a labelled task waited for its turn and how long it ran (#227)', async () => {
        const queue = new RequestQueue(1, 'Package details');
        const first = queue.next(after(300), 'Newtonsoft.Json');
        const second = queue.next(after(200), 'NUnit');
        await vi.advanceTimersByTimeAsync(600);
        await Promise.all([first, second]);

        expect(lines).toContain('[RequestQueue] Package details: Newtonsoft.Json waited 0 ms in the queue, done in 300 ms');
        expect(lines).toContain('[RequestQueue] Package details: NUnit waited 300 ms in the queue, done in 200 ms');
    });

    it('logs a failed task too, and nothing for an unnamed queue', async () => {
        const named = new RequestQueue(1, 'Downloads');
        await expect(named.next(() => Promise.reject(new Error('no')), 'Foo 1.0.0')).rejects.toThrow('no');
        expect(lines).toContain('[RequestQueue] Downloads: Foo 1.0.0 waited 0 ms in the queue, failed in 0 ms');

        lines.length = 0;
        await new RequestQueue(1).next(async () => 1, 'Bar');
        expect(lines).toEqual([]);
    });
});
