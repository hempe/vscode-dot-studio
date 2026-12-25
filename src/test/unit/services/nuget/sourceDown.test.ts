vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] } }), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
const mockTokenAfterRejection = vi.fn(async (): Promise<string | undefined> => undefined);
vi.mock('../../../../services/nuget/nugetCredentialManager', () => ({ NuGetCredentialManager: { getSourceToken: async () => undefined, tokenAfterRejection: () => mockTokenAfterRejection() } }));
vi.mock('../../../../services/nuget/feedAuth', () => ({ reportRejectedCredentials: vi.fn(async () => undefined) }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';

// A company feed that does not answer: each package's lookup (the manager enriches every installed package, three tries each) waited for
// its own timeout, and the manager stayed "Initializing..." for minutes (probe 2026-12-24: about 3 minutes for one package on a hanging feed).
// After the first failure the source counts as down: the other lookups fail at once with its reason, and Refresh asks it again.
describe('a package source that is down', () => {
    const feed = { name: 'Company', url: 'https://feed.example/v3/index.json', enabled: true, isLocal: false };
    const timeout = () => Object.assign(new Error('No answer within 30 s'), { code: 'ETIMEDOUT' });

    beforeEach(async () => {
        vi.restoreAllMocks();
        await invalidateNuGetCaches();
    });

    it('is asked once, not once per package and try, and the lookups say why', async () => {
        const request = vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async () => { throw timeout(); });

        const lookups = await Promise.all(['A', 'B', 'C'].map(id => NuGetV3Service.lookupPackageDetails(id, [feed])));

        expect(request).toHaveBeenCalledTimes(1);
        for (const lookup of lookups) {
            expect(lookup.package).toBeNull();
            expect(lookup.failures).toEqual([{ source: 'Company', reason: 'No answer within 30 s' }]);
        }
        expect(NuGetV3Service.health.problems()).toEqual([{ url: feed.url, reason: 'No answer within 30 s' }]);

        // A lookup later (within the minute) does not wait again either
        await NuGetV3Service.lookupPackageDetails('D', [feed]);
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('is asked again after Refresh, and a feed that answers again is no longer a problem', async () => {
        const request = vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async () => { throw timeout(); });
        await NuGetV3Service.lookupPackageDetails('A', [feed]);

        await invalidateNuGetCaches();
        request.mockImplementation(async (url: unknown) => url === feed.url
            ? { statusCode: 200, body: JSON.stringify({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': 'https://feed.example/reg/' }] }) }
            : { statusCode: 200, body: JSON.stringify({ items: [{ '@id': 'p', lower: '1.0.0', upper: '1.0.0', items: [{ catalogEntry: { '@type': 'PackageDetails', id: 'A', version: '1.0.0', description: 'd' } }] }] }) });

        const lookup = await NuGetV3Service.lookupPackageDetails('A', [feed]);

        expect(lookup.package?.currentVersion).toBe('1.0.0');
        expect(NuGetV3Service.health.problems()).toEqual([]);
    });

    // #209: the service index answers; one package's registration request fails (a connection that timed out in a burst). The source is
    // not down: the next search is sent and lists its packages
    it('one failed registration request does not put the source down: the next search still asks it (#209)', async () => {
        const index = { statusCode: 200, body: JSON.stringify({ resources: [
            { '@type': 'RegistrationsBaseUrl', '@id': 'https://feed.example/reg/' },
            { '@type': 'SearchQueryService', '@id': 'https://feed.example/query' }] }) };
        let failedOnce = false;
        const request = vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: unknown) => {
            if (url === feed.url) return index;
            if (String(url).includes('/reg/') && !failedOnce) {
                failedOnce = true;
                throw Object.assign(new Error('ETIMEDOUT, ENETUNREACH'), { code: 'ETIMEDOUT' });
            }
            if (String(url).startsWith('https://feed.example/query')) {
                return { statusCode: 200, body: JSON.stringify({ data: [{ id: 'Serilog', version: '4.0.0', versions: [{ version: '4.0.0' }] }] }) };
            }
            return { statusCode: 404, body: '' };
        });

        await NuGetV3Service.lookupPackageDetails('A', [feed]);
        expect(NuGetV3Service.health.down(feed.url)).toBeUndefined();

        const found = await NuGetV3Service.searchPackages(feed.url, { query: 'Serilog' } as any);
        expect(found.map(p => p.id)).toEqual(['Serilog']);
        expect(request.mock.calls.some(([url]) => String(url).startsWith('https://feed.example/query'))).toBe(true);
    });

    it('a search names the source and the problem in words', async () => {
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async () => ({ statusCode: 503, body: '' }));
        await expect(NuGetV3Service.searchPackages(feed.url, { query: 'Feed' } as any)).rejects.toThrow('status code: 503');
        // Named in the manager, but asked again next time: a 5xx is quick and often passes
        expect(NuGetV3Service.health.problems()).toEqual([{ url: feed.url, reason: 'status 503' }]);
        expect(NuGetV3Service.health.down(feed.url)).toBeUndefined();
    });

    // A 401 is not "down": the credential plugins' retry (#194) happens inside the request and is never blocked, and a feed that keeps
    // refusing is named but asked again next time (a new token may be entered)
    const index = { statusCode: 200, body: JSON.stringify({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': 'https://feed.example/reg/' }] }) };
    const registration = { statusCode: 200, body: JSON.stringify({ items: [{ '@id': 'p', lower: '1.0.0', upper: '1.0.0', items: [{ catalogEntry: { '@type': 'PackageDetails', id: 'A', version: '1.0.0', description: 'd' } }] }] }) };

    it('a 401 that a credential plugin\'s token answers leaves no problem and nothing down', async () => {
        mockTokenAfterRejection.mockResolvedValue('from-plugin');
        vi.spyOn(NuGetV3Service as any, 'makeCachedRequest').mockImplementation(async (url: unknown, token: unknown) =>
            token !== 'from-plugin' ? { statusCode: 401, body: '' } : url === feed.url ? index : registration);

        const lookup = await NuGetV3Service.lookupPackageDetails('A', [feed]);

        expect(lookup.package?.currentVersion).toBe('1.0.0');
        expect(NuGetV3Service.health.problems()).toEqual([]);
    });

    it('a 401 the plugins cannot answer is named, but the next lookup asks the feed (and the plugins) again', async () => {
        mockTokenAfterRejection.mockResolvedValue(undefined);
        const request = vi.spyOn(NuGetV3Service as any, 'makeCachedRequest').mockImplementation(async () => ({ statusCode: 401, body: '' }));

        await NuGetV3Service.lookupPackageDetails('A', [feed]);
        expect(NuGetV3Service.health.problems()).toEqual([{ url: feed.url, reason: expect.stringMatching(/status( code:)? 401/) }]);
        expect(NuGetV3Service.health.down(feed.url)).toBeUndefined();
        const before = request.mock.calls.length;
        const askedPlugins = mockTokenAfterRejection.mock.calls.length;

        await NuGetV3Service.lookupPackageDetails('B', [feed]);
        expect(request.mock.calls.length).toBeGreaterThan(before);
        expect(mockTokenAfterRejection.mock.calls.length).toBeGreaterThan(askedPlugins);
    });
});
