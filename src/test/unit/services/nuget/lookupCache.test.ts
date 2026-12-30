import { beforeEach, describe, expect, it, vi } from "vitest";
import { LookupCache } from '../../../../services/nuget/lookupCache';

describe('LookupCache (the package details behind the outdated underline, hover and version completion)', () => {
    let now = 0;
    const clock = () => now;
    beforeEach(() => { now = 1000; });

    it('keeps a found package for the long time', async () => {
        const lookup = vi.fn(async () => ({ id: 'Serilog' }));
        const cache = new LookupCache<{ id: string }>(lookup, { foundMs: 600_000, failedMs: 30_000 }, clock);
        await cache.get('serilog');
        now += 599_000;
        await cache.get('serilog');
        expect(lookup).toHaveBeenCalledTimes(1);
        now += 2_000;
        await cache.get('serilog');
        expect(lookup).toHaveBeenCalledTimes(2);
    });

    it('asks again soon after a failed (null) lookup, so one failure does not turn the features off for the long time (#37)', async () => {
        let answer: { id: string } | null = null;
        const lookup = vi.fn(async () => answer);
        const cache = new LookupCache<{ id: string }>(lookup, { foundMs: 600_000, failedMs: 30_000 }, clock);
        expect(await cache.get('serilog')).toBeNull();
        now += 10_000;
        expect(await cache.get('serilog')).toBeNull();
        expect(lookup).toHaveBeenCalledTimes(1);
        answer = { id: 'Serilog' };
        now += 21_000;
        expect(await cache.get('serilog')).toEqual({ id: 'Serilog' });
        expect(lookup).toHaveBeenCalledTimes(2);
    });

    it('treats a thrown lookup as a failed one', async () => {
        const lookup = vi.fn(async (): Promise<{ id: string } | null> => { throw new Error('offline'); });
        const cache = new LookupCache<{ id: string }>(lookup, { foundMs: 600_000, failedMs: 30_000 }, clock);
        expect(await cache.get('serilog')).toBeNull();
        now += 31_000;
        await cache.get('serilog');
        expect(lookup).toHaveBeenCalledTimes(2);
    });

    it('shares one lookup between callers while it runs', async () => {
        const lookup = vi.fn(async () => ({ id: 'Serilog' }));
        const cache = new LookupCache<{ id: string }>(lookup, { foundMs: 600_000, failedMs: 30_000 }, clock);
        await Promise.all([cache.get('Serilog'), cache.get('serilog')]);
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(lookup).toHaveBeenCalledWith('Serilog');
    });

    it('clear() forgets every entry, and a lookup on its way when it is cleared is not kept', async () => {
        let answer: (value: { id: string }) => void = () => { };
        const lookup = vi.fn()
            .mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }))
            .mockResolvedValue({ id: 'Serilog' });
        const cache = new LookupCache<{ id: string }>(lookup, { foundMs: 600_000, failedMs: 30_000 }, clock);
        const inFlight = cache.get('serilog');
        cache.clear();
        answer({ id: 'old' });
        expect(await inFlight).toEqual({ id: 'old' });
        expect(await cache.get('serilog')).toEqual({ id: 'Serilog' });
        expect(lookup).toHaveBeenCalledTimes(2);
        expect(cache.size).toBe(1);
        cache.dispose();
    });

    it('takes a lookup per call (the key alone does not say everything the lookup needs)', async () => {
        const cache = new LookupCache<string>(undefined, { foundMs: 600_000, failedMs: 30_000 }, clock);
        expect(await cache.get('a', async () => 'first')).toBe('first');
        expect(await cache.get('A', async () => 'second')).toBe('first');
        cache.dispose();
    });

    it('decides what a failure is by `failed` (a result with a reason instead of null) and can keep it for no time', async () => {
        const lookup = vi.fn(async () => ({ value: null, error: 'offline' }));
        const cache = new LookupCache<{ value: null; error?: string }>(lookup, { foundMs: 600_000, failedMs: 0, failed: result => !!result?.error }, clock);
        expect(await cache.get('x')).toEqual({ value: null, error: 'offline' });
        await Promise.resolve();
        expect(cache.size).toBe(0);
        await cache.get('x');
        expect(lookup).toHaveBeenCalledTimes(2);
        cache.dispose();
    });

    it('passes a thrown lookup on to the callers with `rejections: "throw"`, and asks again next time', async () => {
        const lookup = vi.fn()
            .mockRejectedValueOnce(new Error('status 503'))
            .mockResolvedValue('index');
        const cache = new LookupCache<string>(lookup, { foundMs: 600_000, failedMs: 0, rejections: 'throw' }, clock);
        await expect(cache.get('feed')).rejects.toThrow('status 503');
        expect(await cache.get('feed')).toBe('index');
        expect(await cache.get('feed')).toBe('index');
        expect(lookup).toHaveBeenCalledTimes(2);
        cache.dispose();
    });

    it('replace() swaps the answer of an entry while it is still the one that was asked (a source that answered late)', async () => {
        const cache = new LookupCache<string>(async () => 'early', { foundMs: 600_000, failedMs: 30_000 }, clock);
        const asked = cache.get('x');
        expect(cache.replace('x', asked, 'complete')).toBe(true);
        expect(await cache.get('x')).toBe('complete');
        expect(cache.replace('x', asked, 'stale')).toBe(false);
        cache.clear();
        expect(cache.replace('x', asked, 'stale')).toBe(false);
        cache.dispose();
    });

    it('keeps at most `maxEntries`, dropping the oldest', async () => {
        const cache = new LookupCache<string>(async key => key, { foundMs: 600_000, failedMs: 30_000, maxEntries: 2 }, clock);
        await cache.get('a'); await cache.get('b'); await cache.get('c');
        expect(cache.size).toBe(2);
        cache.dispose();
    });
});
