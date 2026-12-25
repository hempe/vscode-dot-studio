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

/**
 * The sources that failed lately, by service index URL. One that is down (no answer, unreachable, TLS) is not asked again for
 * `downMs`: the manager's lookups (one per package, three tries each) would otherwise each wait for their own timeout. A success
 * forgets the failure; Refresh clears everything (`invalidateNuGetCaches`). The failures are what the manager shows above its lists.
 * A timeout of a source that answered another request within `answeredMs` (a request's longest wait) is one slow request, not the source
 * down: nuget.org with hundreds of lookups at once leaves one of them unanswered now and then, and counting that put all of nuget.org
 * down for a minute (empty Updates).
 */
export class SourceHealth {
    private readonly failures = new Map<string, { reason: string; at: number }>();
    private readonly answered = new Map<string, number>();

    constructor(private readonly now: () => number = () => Date.now(), private readonly downMs = 60_000, private readonly answeredMs = 35_000) { }

    failed(url: string, reason: string): void {
        const answered = this.answered.get(url);
        if (failureKind(reason) === 'timeout' && answered !== undefined && this.now() - answered <= this.answeredMs) {
            return;
        }
        this.failures.set(url, { reason, at: this.now() });
    }

    succeeded(url: string): void {
        this.failures.delete(url);
        this.answered.set(url, this.now());
    }

    /** The reason the source is down, while it counts as down */
    down(url: string): string | undefined {
        const failure = this.failures.get(url);
        return failure && DOWN.includes(failureKind(failure.reason)) && this.now() - failure.at < this.downMs ? failure.reason : undefined;
    }

    /** Every source whose last request failed, with the reason */
    problems(): { url: string; reason: string }[] {
        return [...this.failures].map(([url, { reason }]) => ({ url, reason }));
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
