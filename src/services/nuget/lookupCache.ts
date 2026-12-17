/**
 * Lookups by key, kept a while: a found answer for `foundMs`, a failed one (null, or the lookup threw) only for `failedMs`, so one
 * failure (a feed that did not answer once) is asked again soon instead of hiding the answer for the long time. Callers asking
 * while a lookup runs share it. Keys compare case-insensitively (package ids); the lookup gets the key as it was asked first.
 */
export class LookupCache<T> {
    private readonly entries = new Map<string, { expires: number; result: Promise<T | null> }>();

    constructor(
        private readonly lookup: (key: string) => Promise<T | null>,
        private readonly times: { foundMs: number; failedMs: number },
        private readonly now: () => number = Date.now,
    ) { }

    get(key: string): Promise<T | null> {
        const cached = this.entries.get(key.toLowerCase());
        if (cached && this.now() < cached.expires) {
            return cached.result;
        }
        const result = this.lookup(key).catch(() => null);
        const entry = { expires: this.now() + this.times.foundMs, result };
        this.entries.set(key.toLowerCase(), entry);
        void result.then(value => {
            if (value === null) {
                entry.expires = this.now() + this.times.failedMs;
            }
        });
        return result;
    }
}
