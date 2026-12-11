import { t } from '../../core/i18n';

/**
 * How long each test took in the last run that ran it, by test item id; `seen` is the run counter of that run.
 * Kept in the workspace state and written at the end of every run (idea from jomblebee's Test Run Dashboard).
 */
export interface DurationCache {
    run: number;
    tests: Record<string, { ms: number; seen: number }>;
}

/** The time left of a run, or why there is none: a VSTest project runs (withheld), or no basis yet (estimating) */
export type Estimate = { kind: 'withheld' } | { kind: 'estimating' } | { kind: 'left'; ms: number };

export const EMPTY_DURATIONS: DurationCache = { run: 0, tests: {} };

/** Runs a test may miss (another project run, a filter) before its duration is forgotten */
const KEEP_RUNS = 20;
/** Tests kept at most, the most recently seen: the workspace state is no database */
const MAX_TESTS = 10_000;

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The cache as stored in the workspace state; anything it can't read is left out (an empty cache costs an estimate, not a run) */
export function readDurations(raw: unknown): DurationCache {
    if (typeof raw !== 'object' || raw === null) {
        return EMPTY_DURATIONS;
    }
    const { run, tests } = raw as Partial<DurationCache>;
    if (typeof tests !== 'object' || tests === null) {
        return EMPTY_DURATIONS;
    }
    const read: DurationCache['tests'] = {};
    for (const [id, entry] of Object.entries(tests as Record<string, unknown>)) {
        const { ms, seen } = (entry ?? {}) as Partial<{ ms: unknown; seen: unknown }>;
        if (isTime(ms) && isTime(seen)) {
            read[id] = { ms, seen };
        }
    }
    return { run: isTime(run) ? run : 0, tests: read };
}

/** The cache after a run with these durations (ms by test id): the run's durations replace earlier ones, old tests are dropped */
export function recordRun(
    cache: DurationCache,
    durations: ReadonlyMap<string, number>,
    { keepRuns = KEEP_RUNS, maxTests = MAX_TESTS }: { keepRuns?: number; maxTests?: number } = {}
): DurationCache {
    const run = cache.run + 1;
    const tests = { ...cache.tests };
    for (const [id, ms] of durations) {
        if (isTime(ms)) {
            tests[id] = { ms, seen: run };
        }
    }
    const kept = Object.entries(tests)
        .filter(([, entry]) => run - entry.seen <= keepRuns)
        .sort(([a, x], [b, y]) => y.seen - x.seen || a.localeCompare(b))
        .slice(0, maxTests);
    return { run, tests: Object.fromEntries(kept) };
}

export interface RunProgress {
    /** Ids of the tests of the run without a result yet */
    remaining: readonly string[];
    /** Tests with a result */
    finished: number;
    /** When the first result came (ms); the build before it is no test time */
    firstResultAt?: number;
    now: number;
    /** Projects whose tests run at the same time */
    parallel: number;
    /** A VSTest project runs: its results come in batches, so neither their count nor their pace says how far it is */
    withheld: boolean;
}

/**
 * The time left: the last durations of the tests still to run; for tests without one the pace of this run since its
 * first result, or else the average of those that have one; divided by the projects running in parallel
 */
export function estimate(cache: DurationCache, progress: RunProgress): Estimate {
    if (progress.withheld) {
        return { kind: 'withheld' };
    }
    if (progress.remaining.length === 0 && progress.finished === 0) {
        return { kind: 'estimating' };
    }
    let known = 0;
    let knownMs = 0;
    for (const id of progress.remaining) {
        const entry = cache.tests[id];
        if (entry) {
            known++;
            knownMs += entry.ms;
        }
    }
    const unknown = progress.remaining.length - known;
    let perUnknown = 0;
    if (unknown > 0) {
        const intervals = progress.finished - 1;
        if (progress.firstResultAt !== undefined && intervals > 0 && progress.now > progress.firstResultAt) {
            perUnknown = (progress.now - progress.firstResultAt) / intervals;
        } else if (known > 0) {
            perUnknown = knownMs / known;
        } else {
            return { kind: 'estimating' };
        }
    }
    return { kind: 'left', ms: (knownMs + unknown * perUnknown) / Math.max(1, progress.parallel) };
}

/** "less than a minute left", "about 2 min left", "about 1 h 5 min left" */
export function formatLeft(ms: number): string {
    if (ms < 60_000) {
        return t('less than a minute left');
    }
    const minutes = Math.round(ms / 60_000);
    if (minutes < 60) {
        return t('about {0} min left', minutes);
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? t('about {0} h left', hours) : t('about {0} h {1} min left', hours, rest);
}

/** The status bar text of a run: "Tests: 48/120 · about 1 min left" */
export function progressText(finished: number, total: number, estimate: Estimate): string {
    const state = estimate.kind === 'withheld' ? t('running…')
        : estimate.kind === 'estimating' ? t('estimating…')
            : formatLeft(estimate.ms);
    return t('Tests: {0}/{1} · {2}', finished, total, state);
}
