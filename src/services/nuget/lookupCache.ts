import { onNuGetCachesInvalidated } from './nugetCaches';

export interface LookupCacheTimes<T> {
    /** How long a found answer is kept */
    foundMs: number;
    /** How long a failed answer is kept (0: not at all, the next caller asks again) */
    failedMs: number;
    /** Whether an answer is a failure; by default `null` is (a lookup that threw gives null, see `rejections`) */
    failed?: (value: T | null) => boolean;
    /** `'null'` (default): a lookup that throws answers null; `'throw'`: the callers get the rejection and the entry is dropped */
    rejections?: 'null' | 'throw';
    /** The most entries kept; the oldest goes first */
    maxEntries?: number;
}

/**
 * The in-memory cache of the NuGet lookups: by key, kept a while: a found answer for `foundMs`, a failed one only for `failedMs`, so
 * one failure (a feed that did not answer once) is asked again soon instead of hiding the answer for the long time. Callers asking
 * while a lookup runs share it. Keys compare case-insensitively (package ids); the lookup gets the key as it was asked first.
 * Every instance is cleared by `invalidateNuGetCaches()` (Refresh, source edits) until it is disposed; a lookup on its way when it
 * is cleared answers its callers but is not kept.
 */
export class LookupCache<T> {
    private readonly entries = new Map<string, { expires: number; result: Promise<T | null> }>();
    private readonly unregister: () => void;

    constructor(
        private readonly lookup: ((key: string) => Promise<T | null>) | undefined,
        private readonly times: LookupCacheTimes<T>,
        private readonly now: () => number = () => Date.now(),
    ) {
        this.unregister = onNuGetCachesInvalidated(() => this.clear());
    }

    get size(): number {
        return this.entries.size;
    }

    /** The cached answer for the key, else the answer of `lookup` (the one given here, else the constructor's) */
    get(key: string, lookup = this.lookup): Promise<T | null> {
        const id = key.toLowerCase();
        const cached = this.entries.get(id);
        if (cached && this.now() < cached.expires) {
            return cached.result;
        }
        if (!lookup) {
            return Promise.reject(new Error(`LookupCache: no lookup for ${key}`));
        }
        const asked = lookup(key);
        const result = this.times.rejections === 'throw' ? asked : asked.catch(() => null);
        const entry = { expires: this.now() + this.times.foundMs, result };
        this.entries.delete(id);
        this.entries.set(id, entry);
        if (this.times.maxEntries !== undefined && this.entries.size > this.times.maxEntries) {
            this.entries.delete(this.entries.keys().next().value!);
        }
        const failed = this.times.failed ?? ((value: T | null) => value === null);
        const drop = () => { if (this.entries.get(id) === entry) this.entries.delete(id); };
        void result.then(value => {
            if (failed(value)) {
                entry.expires = this.now() + this.times.failedMs;
                if (this.times.failedMs <= 0) drop();
            }
        }, drop);
        return result;
    }

    /** Replaces the answer of the key's entry while it is still the one that gave `asked`; false when it is not (cleared, asked again) */
    replace(key: string, asked: Promise<T | null>, value: T | null): boolean {
        const entry = this.entries.get(key.toLowerCase());
        if (entry?.result !== asked) {
            return false;
        }
        entry.result = Promise.resolve(value);
        return true;
    }

    clear(): void {
        this.entries.clear();
    }

    /** Stops the invalidation reaching this cache (the owner is gone) */
    dispose(): void {
        this.unregister();
        this.entries.clear();
    }
}
