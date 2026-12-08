import { UnreachableWarnings } from './unreachableWarnings';

// Without network every package lookup fails the same way: one warning per source and reason, not one per package (#12)
describe('UnreachableWarnings', () => {
    it('warns once for the same unreachable sources, whatever the package', () => {
        const once = new UnreachableWarnings();
        expect(once.shouldWarn('nuget.org: getaddrinfo ENOTFOUND api.nuget.org')).toBe(true);
        expect(once.shouldWarn('nuget.org: getaddrinfo ENOTFOUND api.nuget.org')).toBe(false);
        expect(once.shouldWarn('nuget.org: connect ECONNREFUSED 10.0.0.1:443')).toBe(true);
    });

    it('keeps warning per package for what is not a network failure (a package a feed does not have)', () => {
        const once = new UnreachableWarnings();
        expect(once.shouldWarn('Private: 404 Not Found')).toBe(true);
        expect(once.shouldWarn('Private: 404 Not Found')).toBe(true);
    });

    it('knows the usual network failures: DNS, refused, timeout, reset, proxy', () => {
        const once = new UnreachableWarnings();
        for (const reason of ['EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'ENETUNREACH', 'EHOSTUNREACH', 'socket hang up', 'Proxy Authentication Required']) {
            expect(once.isNetworkFailure(`nuget.org: ${reason}`)).toBe(true);
        }
        expect(once.isNetworkFailure('nuget.org: 401 Unauthorized')).toBe(false);
    });
});
