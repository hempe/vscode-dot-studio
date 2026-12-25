import { LOOKUP_FAILURES_FOR_DOWN, SourceHealth, describeSourceFailure, failureKind, sourceProblemsFor } from '../../../../services/nuget/sourceHealth';

// A feed that is down (no answer, refused, a proxy's TLS, 500) is remembered for a while: the lookups after the first fail at once with the
// same reason instead of each waiting for its own timeout (a manager with 30 packages on a hanging feed initialised for minutes)
describe('SourceHealth', () => {
    const feed = 'https://feed.example/v3/index.json';

    it('remembers a source that did not answer and forgets it after the time or a success', () => {
        let now = 0;
        const health = new SourceHealth(() => now, 60_000);
        expect(health.down(feed)).toBeUndefined();
        health.failed(feed, 'No answer within 30 s');
        expect(health.down(feed)).toBe('No answer within 30 s');
        now = 59_000;
        expect(health.down(feed)).toBe('No answer within 30 s');
        now = 61_000;
        expect(health.down(feed)).toBeUndefined();
        health.failed(feed, 'connect ECONNREFUSED 127.0.0.1:443');
        health.succeeded(feed);
        expect(health.down(feed)).toBeUndefined();
    });

    // Reconciled with #209's counting: the lookups count only in a row (three) and only when the source answered nothing within 35 s
    it('timed-out lookups of a source that answered within the last 35 s do not put it down (nuget.org with 273 lookups at once, check-nuget-manager)', () => {
        let now = 0;
        const health = new SourceHealth(() => now, 60_000);
        const lookups = () => { for (let i = 0; i < LOOKUP_FAILURES_FOR_DOWN; i++) health.failed(feed, 'No answer within 30 s', { lookup: true }); };
        health.succeeded(feed);
        now = 30_000;
        lookups();
        expect(health.down(feed)).toBeUndefined();
        expect(health.problems()).toEqual([]);
        // no answer for longer than a request waits: down
        now = 70_000;
        lookups();
        expect(health.down(feed)).toBe('No answer within 30 s');
    });

    it('a failed service index puts the source down at once, also right after an answer', () => {
        let now = 0;
        const health = new SourceHealth(() => now, 60_000);
        health.succeeded(feed);
        now = 1_000;
        health.failed(feed, 'No answer within 30 s');
        expect(health.down(feed)).toBe('No answer within 30 s');
    });

    it('does not mark a source down for answers about the package or the credentials, or a quick 5xx', () => {
        const health = new SourceHealth(() => 0, 60_000);
        health.failed(feed, 'not found');
        health.failed(feed, 'status 401');
        expect(health.down(feed)).toBeUndefined();
        health.failed(feed, 'status 503');
        expect(health.down(feed)).toBeUndefined();
    });

    // #209: one registration request that failed (ETIMEDOUT, ENETUNREACH in a burst, no IPv6 route) put nuget.org down for a minute and
    // the next Browse search failed at once while the feed was fine
    it('one failed lookup does not put a source down; three in a row without a success do (#209)', () => {
        const health = new SourceHealth(() => 0, 60_000);
        health.failed(feed, 'ETIMEDOUT, ENETUNREACH', { lookup: true });
        expect(health.down(feed)).toBeUndefined();
        expect(health.problems()).toEqual([]);
        health.failed(feed, 'ETIMEDOUT, ENETUNREACH', { lookup: true });
        expect(health.down(feed)).toBeUndefined();
        health.failed(feed, 'No answer within 30 s', { lookup: true });
        expect(health.down(feed)).toBe('No answer within 30 s');
        expect(health.problems()).toEqual([{ url: feed, reason: 'No answer within 30 s' }]);
    });

    it('a success between failed lookups starts the count again (#209)', () => {
        const health = new SourceHealth(() => 0, 60_000);
        health.failed(feed, 'ETIMEDOUT', { lookup: true });
        health.failed(feed, 'ETIMEDOUT', { lookup: true });
        health.succeeded(feed);
        health.failed(feed, 'ETIMEDOUT', { lookup: true });
        health.failed(feed, 'ETIMEDOUT', { lookup: true });
        expect(health.down(feed)).toBeUndefined();
    });

    it('a failed lookup does not hide that the source itself (its service index) failed', () => {
        const health = new SourceHealth(() => 0, 60_000);
        health.failed(feed, 'No answer within 30 s');
        health.failed(feed, 'status 404', { lookup: true });
        expect(health.down(feed)).toBe('No answer within 30 s');
    });

    it('lists the problems for the manager by source until they are cleared', () => {
        const health = new SourceHealth(() => 0, 60_000);
        health.failed(feed, 'status 500');
        health.failed('https://other/v3/index.json', 'status 401');
        expect(health.problems()).toEqual([
            { url: feed, reason: 'status 500' },
            { url: 'https://other/v3/index.json', reason: 'status 401' },
        ]);
        health.clear();
        expect(health.problems()).toEqual([]);
        expect(health.down(feed)).toBeUndefined();
    });
});

describe('failureKind and describeSourceFailure', () => {
    it.each([
        ['No answer within 30 s', 'timeout', 'did not answer within 30 s'],
        ['getaddrinfo ENOTFOUND feed.example', 'unreachable', 'could not be reached (getaddrinfo ENOTFOUND feed.example)'],
        ['connect ECONNREFUSED 127.0.0.1:443', 'unreachable', 'could not be reached (connect ECONNREFUSED 127.0.0.1:443)'],
        ['write EPROTO 40B8:error:0A00010B:SSL routines:ssl3_get_record:wrong version number', 'tls', 'TLS (https) failed: wrong version number'],
        ['write EPROTO 10496900866368:error:100000f7:SSL routines:OPENSSL_internal:WRONG_VERSION_NUMBER:../../third_party/boringssl/src/ssl/tls_record.cc:127:', 'tls', 'TLS (https) failed: wrong version number'],
        ['unable to get local issuer certificate', 'tls', 'TLS (https) failed: unable to get local issuer certificate'],
        ['self-signed certificate', 'tls', 'TLS (https) failed: self-signed certificate'],
        ['Failed to fetch service index, status code: 503', 'server', 'answered with an error (HTTP 503)'],
        ['status 500', 'server', 'answered with an error (HTTP 500)'],
        ['status 401', 'credentials', 'rejected the credentials (HTTP 401)'],
        ['Failed to fetch service index, status code: 403', 'credentials', 'rejected the credentials (HTTP 403)'],
        ['not found', 'other', 'not found'],
    ])('%s is %s', (reason, kind, text) => {
        expect(failureKind(reason)).toBe(kind);
        expect(describeSourceFailure(reason)).toBe(text);
    });
});

describe('sourceProblemsFor', () => {
    it('names the enabled sources whose last request failed, in their order, with the reason in words', () => {
        const sources = [
            { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true },
            { name: 'Company', url: 'https://feed.example/v3/index.json', enabled: true },
            { name: 'Old', url: 'https://old.example/v3/index.json', enabled: false },
        ];
        const problems = [
            { url: 'https://old.example/v3/index.json', reason: 'status 500' },
            { url: 'https://feed.example/v3/index.json', reason: 'No answer within 30 s' },
            { url: 'https://gone.example/v3/index.json', reason: 'status 500' },
        ];
        expect(sourceProblemsFor(sources, problems)).toEqual([{ source: 'Company', problem: 'did not answer within 30 s' }]);
    });
});
