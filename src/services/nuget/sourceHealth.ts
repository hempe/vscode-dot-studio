import { t } from '../../core/i18n';

/** What kind of failure a source's request had, by its reason (an error's message, `status 500`, `not found`) */
export type SourceFailureKind = 'timeout' | 'unreachable' | 'tls' | 'server' | 'credentials' | 'other';

const TIMEOUT = /No answer within|Request timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i;
const UNREACHABLE = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|socket hang up|Proxy Authentication Required/i;
const TLS = /SSL|TLS|EPROTO|certificate|CERT_|wrong version number/i;
const STATUS = /(?:status(?: code)?:?\s*|HTTP\s*)(\d{3})/i;

export function failureKind(reason: string): SourceFailureKind {
    if (TIMEOUT.test(reason)) return 'timeout';
    if (TLS.test(reason)) return 'tls';
    if (UNREACHABLE.test(reason)) return 'unreachable';
    const status = Number(STATUS.exec(reason)?.[1]);
    if (status >= 500) return 'server';
    if (status === 401 || status === 403) return 'credentials';
    return 'other';
}

/** OpenSSL's reason of a TLS error (`...:SSL routines:<function>:WRONG_VERSION_NUMBER:<file>`) in words; a certificate's message as it is */
function tlsReason(reason: string): string {
    const code = /SSL routines:[^:]*:([A-Za-z_ ]+?)(?::|$)/.exec(reason)?.[1];
    return code ? code.replace(/_/g, ' ').toLowerCase() : reason;
}

/** The reason in words for the manager (after the source's name: "Company did not answer within 30 s") */
export function describeSourceFailure(reason: string): string {
    const status = STATUS.exec(reason)?.[1];
    switch (failureKind(reason)) {
        case 'timeout': return t('did not answer within {0} s', /([\d.]+)\s*s\b/.exec(reason)?.[1] ?? 30);
        case 'unreachable': return t('could not be reached ({0})', reason);
        case 'tls': return t('TLS (https) failed: {0}', tlsReason(reason));
        case 'server': return t('answered with an error (HTTP {0})', status);
        case 'credentials': return t('rejected the credentials (HTTP {0})', status);
        default: return reason;
    }
}

/** A source is not asked again for a while after these (each would wait or fail the same way); a 5xx is quick and often passes, it is asked again */
const DOWN: readonly SourceFailureKind[] = ['timeout', 'unreachable', 'tls'];

/** Failed lookups in a row (no success between) that put a source down: one registration or search request that failed in a burst is
 *  not the source failing (#209: ETIMEDOUT, ENETUNREACH on a machine without an IPv6 route put nuget.org down, Browse failed at once) */
export const LOOKUP_FAILURES_FOR_DOWN = 3;

/**
 * The sources that failed lately, by service index URL. One that is down (no answer, unreachable, TLS) is not asked again for
 * `downMs`: the manager's lookups (one per package, three tries each) would otherwise each wait for their own timeout. A source is
 * down at once after its service index failed. Lookups (`{ lookup: true }`: a package's registration, a search) put it down only after
 * LOOKUP_FAILURES_FOR_DOWN of them failed in a row (no success between) and the source answered nothing within `answeredMs` (a request's
 * longest wait) before the last of them: one request that failed in a burst is not the source failing (#209: ETIMEDOUT, ENETUNREACH on a
 * machine without an IPv6 route; nuget.org with ~270 lookups at once leaving one unanswered put it down for a minute, empty Updates).
 * A success forgets the failures; Refresh clears everything (`invalidateNuGetCaches`). The failures are what the manager shows above
 * its lists (lookups only once they put the source down).
 */
export class SourceHealth {
    private readonly failures = new Map<string, { reason: string; at: number; lookups: number }>();
    private readonly answered = new Map<string, number>();

    constructor(private readonly now: () => number = () => Date.now(), private readonly downMs = 60_000, private readonly answeredMs = 35_000) { }

    /** A request to the source failed: its service index (the source itself), or with `lookup` one request of a lookup */
    failed(url: string, reason: string, { lookup = false }: { lookup?: boolean } = {}): void {
        const at = this.now();
        if (!lookup) {
            this.failures.set(url, { reason, at, lookups: 0 });
            return;
        }
        const earlier = this.failures.get(url);
        // A failure of the source itself stays what is said (and how long it is down) while it counts
        if (earlier && earlier.lookups === 0 && at - earlier.at < this.downMs) {
            return;
        }
        this.failures.set(url, { reason, at, lookups: (earlier && earlier.lookups > 0 ? earlier.lookups : 0) + 1 });
    }

    succeeded(url: string): void {
        this.failures.delete(url);
        this.answered.set(url, this.now());
    }

    /** Whether the failure is the source's: its own request, or enough lookups in a row with no answer from it meanwhile */
    private counts(url: string, failure: { at: number; lookups: number }): boolean {
        if (failure.lookups === 0) {
            return true;
        }
        const answered = this.answered.get(url);
        return failure.lookups >= LOOKUP_FAILURES_FOR_DOWN && (answered === undefined || failure.at - answered > this.answeredMs);
    }

    /** The reason the source is down, while it counts as down */
    down(url: string): string | undefined {
        const failure = this.failures.get(url);
        return failure && this.counts(url, failure) && DOWN.includes(failureKind(failure.reason)) && this.now() - failure.at < this.downMs ? failure.reason : undefined;
    }

    /** Every source whose last request failed, with the reason (a lookup's failure once enough of them came in a row) */
    problems(): { url: string; reason: string }[] {
        return [...this.failures].filter(([url, failure]) => this.counts(url, failure)).map(([url, { reason }]) => ({ url, reason }));
    }

    clear(): void {
        this.failures.clear();
        this.answered.clear();
    }
}

/**
 * What the manager shows above its lists: each enabled source (by name, in the sources' order) whose last request failed, with the
 * reason in words. A failure of a source that is no longer configured is left out.
 */
export function sourceProblemsFor(sources: readonly { name: string; url: string; enabled: boolean }[], problems: readonly { url: string; reason: string }[],
    urlOf: (url: string) => string = url => url): { source: string; problem: string }[] {
    return sources.filter(source => source.enabled).flatMap(source => {
        const failure = problems.find(problem => problem.url === urlOf(source.url));
        return failure ? [{ source: source.name, problem: describeSourceFailure(failure.reason) }] : [];
    });
}

/** The extension's one record (the V3 client writes it and clears it with the NuGet caches; the manager reads it) */
export const sourceHealth = new SourceHealth();

/** A lookup that was not made because its source is down: the reason of the failure that put it down */
export class SourceDownError extends Error {
    constructor(readonly reason: string) {
        super(reason);
    }
}
