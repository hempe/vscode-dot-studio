import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { DurationCache, estimate, progressText, readDurations, recordRun } from './testTimeEstimate';

/** Where the durations of the last runs are kept (the workspace state) */
export interface DurationStore {
    get(): unknown;
    update(value: DurationCache): void | Thenable<void>;
}

/** The durations in memory only, when no workspace state is given (tests) */
export function memoryDurationStore(): DurationStore {
    let value: unknown;
    return { get: () => value, update: next => { value = next; } };
}

/** How often the text follows the clock while no result comes (a pace changes with time) */
const TICK_MS = 1000;
/** Results closer together than this update the text once, on the next tick */
const MIN_UPDATE_MS = 250;

/**
 * The status bar item of a test run: "Tests: 48/120 · about 1 min left", from the durations of the last run, the
 * pace of this one, or held back while a VSTest project runs. Gone when the run ends; the run's durations are stored then.
 */
export class TestRunStatus {
    private readonly item: vscode.StatusBarItem;
    private readonly cache: DurationCache;
    private readonly expected = new Set<string>();
    private readonly finished = new Set<string>();
    private readonly durations = new Map<string, number>();
    private firstResultAt: number | undefined;
    private running = 0;
    private vstest = 0;
    private shownAt = Number.NEGATIVE_INFINITY;
    private readonly timer: ReturnType<typeof setInterval>;
    private ended = false;

    /** `ids`: the tests the run will run, as far as they are known */
    constructor(private readonly store: DurationStore, ids: Iterable<string> = [], private readonly now: () => number = Date.now) {
        this.cache = readDurations(store.get());
        for (const id of ids) {
            this.expected.add(id);
        }
        this.item = vscode.window.createStatusBarItem('shinobi.testRunEstimate', vscode.StatusBarAlignment.Left, 0);
        this.item.name = t('Test Run Time Estimate');
        this.item.tooltip = t('Time left of the test run, from how long its tests took last time');
        this.update();
        this.item.show();
        this.timer = setInterval(() => this.update(), TICK_MS);
    }

    /** Tests the run will run (more come as projects are discovered) */
    expect(ids: Iterable<string>): void {
        for (const id of ids) {
            this.expected.add(id);
        }
        this.update();
    }

    /** A test has its result; `ms` its duration when the framework gave one */
    result(id: string, ms?: number): void {
        if (this.firstResultAt === undefined) {
            this.firstResultAt = this.now();
        }
        this.finished.add(id);
        if (ms !== undefined) {
            this.durations.set(id, ms);
        }
        if (this.now() - this.shownAt >= MIN_UPDATE_MS) {
            this.update();
        }
    }

    /** A project's tests start; `vstest` for VSTest projects, whose results come in batches */
    projectStarted(vstest: boolean): void {
        this.running++;
        this.vstest += vstest ? 1 : 0;
        this.update();
    }

    projectEnded(vstest: boolean): void {
        this.running = Math.max(0, this.running - 1);
        this.vstest = Math.max(0, this.vstest - (vstest ? 1 : 0));
        this.update();
    }

    /** The run ended or was cancelled: the item goes, the durations it got are stored */
    end(): void {
        if (this.ended) {
            return;
        }
        this.ended = true;
        clearInterval(this.timer);
        this.item.dispose();
        if (this.durations.size > 0) {
            void this.store.update(recordRun(this.cache, this.durations));
        }
    }

    private update(): void {
        if (this.ended) {
            return;
        }
        const remaining = [...this.expected].filter(id => !this.finished.has(id));
        const total = new Set([...this.expected, ...this.finished]).size;
        const left = estimate(this.cache, {
            remaining,
            finished: this.finished.size,
            firstResultAt: this.firstResultAt,
            now: this.now(),
            parallel: this.running,
            withheld: this.vstest > 0,
        });
        this.item.text = `$(loading~spin) ${progressText(this.finished.size, total, left)}`;
        this.shownAt = this.now();
    }
}
