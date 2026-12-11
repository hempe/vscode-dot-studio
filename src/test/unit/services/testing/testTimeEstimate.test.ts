import { EMPTY_DURATIONS, estimate, formatLeft, progressText, readDurations, recordRun } from '../../../../services/testing/testTimeEstimate';

const seconds = (s: number) => s * 1000;
const minutes = (m: number) => m * 60_000;

describe('the duration cache (per test id, written at the end of every run)', () => {
    it('stores the durations of a run and counts the runs', () => {
        const cache = recordRun(EMPTY_DURATIONS, new Map([['a', 100], ['b', 250]]));

        expect(cache.run).toBe(1);
        expect(cache.tests).toEqual({ a: { ms: 100, seen: 1 }, b: { ms: 250, seen: 1 } });
    });

    it('keeps the last run\'s duration of a test, and the others as they were', () => {
        const first = recordRun(EMPTY_DURATIONS, new Map([['a', 100], ['b', 250]]));
        const second = recordRun(first, new Map([['a', 40]]));

        expect(second.tests).toEqual({ a: { ms: 40, seen: 2 }, b: { ms: 250, seen: 1 } });
    });

    it('ignores durations that are no time (negative, not a number)', () => {
        const cache = recordRun(EMPTY_DURATIONS, new Map([['a', -5], ['b', Number.NaN], ['c', 0]]));

        expect(Object.keys(cache.tests)).toEqual(['c']);
    });

    it('forgets tests not seen for the given number of runs (renamed or deleted tests)', () => {
        let cache = recordRun(EMPTY_DURATIONS, new Map([['gone', 100], ['kept', 100]]));
        for (let i = 0; i < 3; i++) {
            cache = recordRun(cache, new Map([['kept', 100]]), { keepRuns: 3 });
        }
        expect(Object.keys(cache.tests).sort()).toEqual(['gone', 'kept']);

        cache = recordRun(cache, new Map([['kept', 100]]), { keepRuns: 3 });
        expect(Object.keys(cache.tests)).toEqual(['kept']);
    });

    it('keeps at most the given number of tests, the most recently seen', () => {
        const first = recordRun(EMPTY_DURATIONS, new Map([['old1', 1], ['old2', 1]]));
        const second = recordRun(first, new Map([['new1', 1], ['new2', 1]]), { maxTests: 3 });

        expect(Object.keys(second.tests).sort()).toEqual(['new1', 'new2', 'old1']);
    });

    it('reads back what was stored, and starts empty from anything else', () => {
        const cache = recordRun(EMPTY_DURATIONS, new Map([['a', 100]]));

        expect(readDurations(JSON.parse(JSON.stringify(cache)))).toEqual(cache);
        expect(readDurations(undefined)).toEqual(EMPTY_DURATIONS);
        expect(readDurations('nonsense')).toEqual(EMPTY_DURATIONS);
        expect(readDurations({ run: 2, tests: { a: { ms: 'x', seen: 1 }, b: { ms: 7, seen: 2 } } })).toEqual({ run: 2, tests: { b: { ms: 7, seen: 2 } } });
    });
});

describe('the estimate of the time left', () => {
    const cache = recordRun(EMPTY_DURATIONS, new Map([['a', seconds(30)], ['b', seconds(50)], ['c', seconds(40)]]));
    const base = { finished: 0, now: 100_000, parallel: 1, withheld: false };

    it('adds up the last run\'s durations of the tests still to run', () => {
        expect(estimate(cache, { ...base, remaining: ['a', 'b', 'c'] })).toEqual({ kind: 'left', ms: seconds(120) });
        expect(estimate(cache, { ...base, remaining: ['b'], finished: 2 })).toEqual({ kind: 'left', ms: seconds(50) });
    });

    it('divides by the number of projects running in parallel', () => {
        expect(estimate(cache, { ...base, remaining: ['a', 'b', 'c'], parallel: 2 })).toEqual({ kind: 'left', ms: seconds(60) });
    });

    it('gives tests without a duration the average of the known tests still to run', () => {
        expect(estimate(cache, { ...base, remaining: ['a', 'new1', 'new2'] })).toEqual({ kind: 'left', ms: seconds(30 * 3) });
    });

    it('in a first run: the pace since the first result (not since the start: the build is not a test), over the tests left', () => {
        // first result at 100 s, 11 results by 120 s: 10 tests in 20 s, 2 s each; 30 left
        const progress = { ...base, remaining: Array.from({ length: 30 }, (_, i) => `new${i}`), finished: 11, firstResultAt: 100_000, now: 120_000 };

        expect(estimate(EMPTY_DURATIONS, progress)).toEqual({ kind: 'left', ms: seconds(60) });
    });

    it('prefers the pace of this run to the average of the cache for tests without a duration', () => {
        const progress = { ...base, remaining: ['a', 'new'], finished: 11, firstResultAt: 100_000, now: 120_000 };

        expect(estimate(cache, progress)).toEqual({ kind: 'left', ms: seconds(30 + 2) });
    });

    it('is still estimating without any basis: no durations and fewer than two results', () => {
        expect(estimate(EMPTY_DURATIONS, { ...base, remaining: ['x', 'y'] })).toEqual({ kind: 'estimating' });
        expect(estimate(EMPTY_DURATIONS, { ...base, remaining: ['x', 'y'], finished: 1, firstResultAt: 100_000 })).toEqual({ kind: 'estimating' });
    });

    it('is still estimating while no test of the run is known yet (a project not discovered before its build)', () => {
        expect(estimate(cache, { ...base, remaining: [] })).toEqual({ kind: 'estimating' });
    });

    it('is withheld while a VSTest project runs (its results come in batches, its pace says nothing)', () => {
        expect(estimate(cache, { ...base, remaining: ['a'], withheld: true })).toEqual({ kind: 'withheld' });
    });

    it('is nothing left once every test has a result', () => {
        expect(estimate(EMPTY_DURATIONS, { ...base, remaining: [], finished: 3 })).toEqual({ kind: 'left', ms: 0 });
    });
});

describe('the status bar text', () => {
    it('rounds the time left the human way', () => {
        expect(formatLeft(0)).toBe('less than a minute left');
        expect(formatLeft(seconds(59))).toBe('less than a minute left');
        expect(formatLeft(seconds(80))).toBe('about 1 min left');
        expect(formatLeft(seconds(100))).toBe('about 2 min left');
        expect(formatLeft(minutes(59) + seconds(40))).toBe('about 1 h left');
        expect(formatLeft(minutes(65))).toBe('about 1 h 5 min left');
        expect(formatLeft(minutes(120))).toBe('about 2 h left');
    });

    it('shows the finished and total tests and the estimate', () => {
        expect(progressText(48, 120, { kind: 'left', ms: minutes(1) })).toBe('Tests: 48/120 · about 1 min left');
        expect(progressText(0, 120, { kind: 'estimating' })).toBe('Tests: 0/120 · estimating…');
        expect(progressText(48, 120, { kind: 'withheld' })).toBe('Tests: 48/120 · running…');
    });
});
