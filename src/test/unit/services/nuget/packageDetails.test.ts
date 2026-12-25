vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] } }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/nuget/nugetCredentialManager', () => ({ NuGetCredentialManager: { getSourceToken: async () => undefined } }));

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { waitFor } from '@testing-library/react';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';

const entry = (version: string, authors: string) => ({
    catalogEntry: { '@type': 'PackageDetails', id: 'Pkg', version, authors, description: 'd' },
});

describe('NuGetV3Service.getPackageDetails', () => {
    it('reads the authors from registration pages that are not inlined', async () => {
        const pages: Record<string, unknown> = {
            'https://feed/index.json': { resources: [{ '@type': 'RegistrationsBaseUrl', '@id': 'https://feed/reg/' }] },
            'https://feed/reg/pkg/index.json': { items: [
                { '@id': 'https://feed/reg/pkg/page/0.json', lower: '0.1.0', upper: '0.9.0' },
                { '@id': 'https://feed/reg/pkg/page/1.json', lower: '1.0.0', upper: '2.0.0' },
                { '@id': 'https://feed/reg/pkg/page/2.json', lower: '0.0.1', upper: '0.0.9' },
                { '@id': 'https://feed/reg/pkg/page/3.json', lower: '0.0.1', upper: '0.0.5' },
            ] },
            'https://feed/reg/pkg/page/0.json': { items: [entry('0.5.0', '')] },
            'https://feed/reg/pkg/page/1.json': { items: [entry('1.0.0', 'Ann, Bob'), entry('2.0.0', 'Ann, Bob')] },
        };
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) =>
            url in pages ? { body: JSON.stringify(pages[url]), statusCode: 200 } : { body: '', statusCode: 404 });

        const details = await NuGetV3Service.getPackageDetails('Pkg', [{ name: 'f', url: 'https://feed/index.json', enabled: true } as any]);

        expect(details?.currentVersion).toBe('2.0.0');
        expect(details?.authors).toEqual(['Ann', 'Bob']);
    });

    it('keeps the dependencies of each version, all target frameworks together', async () => {
        const withDependencies = (version: string, protobuf: string) => ({
            catalogEntry: {
                '@type': 'PackageDetails', id: 'Grpc.AspNetCore', version, dependencyGroups: [
                    { targetFramework: 'net8.0', dependencies: [{ id: 'Google.Protobuf', range: protobuf }, { id: 'Grpc.Tools', range: `[${version}, )` }] },
                    { targetFramework: 'net9.0', dependencies: [{ id: 'Google.Protobuf', range: protobuf }] },
                    { targetFramework: 'net10.0' },
                ],
            },
        });
        const pages: Record<string, unknown> = {
            'https://deps/index.json': { resources: [{ '@type': 'RegistrationsBaseUrl', '@id': 'https://deps/reg/' }] },
            'https://deps/reg/grpc.aspnetcore/index.json': { items: [
                { '@id': 'https://deps/reg/grpc.aspnetcore/page/0.json', lower: '2.71.0', upper: '2.84.0', items: [withDependencies('2.71.0', '[3.30.2, )'), withDependencies('2.84.0', '[3.35.1, )')] },
            ] },
        };
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) =>
            url in pages ? { body: JSON.stringify(pages[url]), statusCode: 200 } : { body: '', statusCode: 404 });

        const details = await NuGetV3Service.getPackageDetails('Grpc.AspNetCore', [{ name: 'deps', url: 'https://deps/index.json', enabled: true } as any]);

        expect(details?.dependencies?.['2.84.0']).toEqual([
            { id: 'Google.Protobuf', range: '[3.35.1, )' }, { id: 'Grpc.Tools', range: '[2.84.0, )' }, { id: 'Google.Protobuf', range: '[3.35.1, )' },
        ]);
        expect(details?.dependencies?.['2.71.0']?.[0]).toEqual({ id: 'Google.Protobuf', range: '[3.30.2, )' });
    });

    it('does not wait on a folder source listed before the feed (review A4-14)', async () => {
        const asked: string[] = [];
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            asked.push(url);
            if (url === 'https://slow/index.json') {
                return { body: JSON.stringify({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': 'https://slow/reg/' }] }), statusCode: 200 };
            }
            return url === 'https://slow/reg/pkg2/index.json'
                ? { body: JSON.stringify({ items: [{ '@id': 'x', lower: '1.0.0', upper: '1.0.0', items: [entry('1.0.0', 'Ann')] }] }), statusCode: 200 }
                : { body: '', statusCode: 404 };
        });
        const started = Date.now();

        const details = await NuGetV3Service.getPackageDetails('Pkg2', [
            { name: 'folder', url: '/srv/packages', enabled: true, isLocal: true } as any,
            { name: 'slow', url: 'https://slow/index.json', enabled: true, isLocal: false } as any,
        ]);

        expect(details?.currentVersion).toBe('1.0.0');
        expect(asked.some(url => url.includes('/srv/packages'))).toBe(false);
        expect(Date.now() - started).toBeLessThan(1500);
    });
});

describe('NuGetV3Service.getPackageDetails: what is logged', async () => {
    const { setLogSink } = await vi.importActual<typeof import('../../../../core/logger')>('../../../../core/logger') as typeof import('../../../../core/logger');
    let lines: [string, string][];
    beforeEach(() => {
        lines = [];
        const record = (level: string) => (message: string) => { lines.push([level, message]); };
        setLogSink({ trace: record('trace'), debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error') });
        (NuGetV3Service as any).packageCache.clear();
    });
    // A feed that failed counts as down for a minute (SourceHealth): each test starts with none
    afterEach(() => { setLogSink(undefined); vi.restoreAllMocks(); NuGetV3Service.health.clear(); });

    const index = (host: string) => ({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': `https://${host}/reg/` }] });
    const source = (name: string, host: string) => ({ name, url: `https://${host}/index.json`, enabled: true } as any);
    const serve = (answers: Record<string, { statusCode: number; body?: unknown }>) =>
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            const answer = answers[url] ?? { statusCode: 404 };
            return { statusCode: answer.statusCode, body: JSON.stringify(answer.body ?? {}) };
        });

    it('a 404 from the first feed is expected when the next one has the package: nothing above debug', async () => {
        serve({
            'https://private/index.json': { statusCode: 200, body: index('private') },
            'https://public/index.json': { statusCode: 200, body: index('public') },
            'https://public/reg/serilog/index.json': { statusCode: 200, body: { items: [{ '@id': 'p0', lower: '1.0.0', upper: '2.0.0', items: [entry('2.0.0', 'x')] }] } },
        });

        const details = await NuGetV3Service.getPackageDetails('Serilog', [source('birs', 'private'), source('nuget.org', 'public')]);

        expect(details?.currentVersion).toBe('2.0.0');
        expect(details?.sourceName).toBe('nuget.org');
        expect(lines.filter(([level]) => level !== 'debug')).toEqual([]);
    });

    it('a package on two sources names both, asks each source once and caches the answer (#11)', async () => {
        const pkg = { statusCode: 200, body: { items: [{ '@id': 'p0', lower: '1.0.0', upper: '2.0.0', items: [entry('2.0.0', 'x')] }] } };
        const spy = serve({
            'https://private/index.json': { statusCode: 200, body: index('private') },
            'https://public/index.json': { statusCode: 200, body: index('public') },
            'https://other/index.json': { statusCode: 200, body: index('other') },
            'https://private/reg/serilog/index.json': pkg,
            'https://public/reg/serilog/index.json': pkg,
        });
        const sources = [source('birs', 'private'), source('nuget.org', 'public'), source('other', 'other')];

        const details = await NuGetV3Service.getPackageDetails('Serilog', sources);
        await NuGetV3Service.getPackageDetails('Serilog', sources);

        expect(details?.sourceName).toBe('birs');
        expect(details?.sourceNames).toEqual(['birs', 'nuget.org']);
        expect(spy.mock.calls.filter(([url]) => String(url).includes('/reg/'))).toHaveLength(3);
    });

    it('details do not wait for a feed that cannot be reached when another feed has the package (review: VPN off)', async () => {
        const pkg = { statusCode: 200, body: { items: [{ '@id': 'p0', lower: '1.0.0', upper: '2.0.0', items: [entry('2.0.0', 'x')] }] } };
        let releaseHung: () => void = () => undefined;
        const hung = new Promise<void>(resolve => { releaseHung = resolve; });
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            if (String(url).startsWith('https://private/')) {
                await hung;
                throw new Error('ETIMEDOUT');
            }
            const answer = ({ 'https://public/index.json': { statusCode: 200, body: index('public') }, 'https://public/reg/serilog/index.json': pkg } as Record<string, { statusCode: number; body: unknown }>)[url] ?? { statusCode: 404, body: {} };
            return { statusCode: answer.statusCode, body: JSON.stringify(answer.body) };
        });
        const started = Date.now();

        for (const sources of [[source('nuget.org', 'public'), source('birs', 'private')], [source('birs', 'private'), source('nuget.org', 'public')]]) {
            (NuGetV3Service as any).packageCache.clear();
            const details = await NuGetV3Service.getPackageDetails('Serilog', sources);
            expect(details?.currentVersion).toBe('2.0.0');
            expect(details?.sourceName).toBe('nuget.org');
            expect(details?.sourceNames).toEqual(['nuget.org']);
        }
        expect(Date.now() - started).toBeLessThan(2000);
        releaseHung();
    });

    it('a feed that answers late still joins the names of the cached details', async () => {
        const pkg = { statusCode: 200, body: { items: [{ '@id': 'p0', lower: '1.0.0', upper: '2.0.0', items: [entry('2.0.0', 'x')] }] } };
        let releaseSlow: () => void = () => undefined;
        const slow = new Promise<void>(resolve => { releaseSlow = resolve; });
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            if (String(url).startsWith('https://private/')) await slow;
            const host = String(url).split('/')[2];
            const body = String(url).endsWith('/index.json') && !String(url).includes('/reg/') ? index(host) : pkg.body;
            return { statusCode: 200, body: JSON.stringify(body) };
        });
        const sources = [source('nuget.org', 'public'), source('birs', 'private')];

        const told: string[] = [];
        const stop = NuGetV3Service.onLateSources(id => told.push(id));
        const first = await NuGetV3Service.getPackageDetails('Serilog', sources);
        expect(first?.sourceNames).toEqual(['nuget.org']);
        expect(told).toEqual([]);
        releaseSlow();
        // The open managers are told, so the Package source of Installed gets the late feed's versions without a Refresh
        await waitFor(() => expect(told).toEqual(['Serilog']));
        stop();

        const second = await NuGetV3Service.getPackageDetails('Serilog', sources);
        expect(second?.sourceName).toBe('nuget.org');
        expect(second?.sourceNames).toEqual(['nuget.org', 'birs']);
    });

    it('keeps the versions of each source that has the package: the Package source of Installed shows that feed\'s versions', async () => {
        serve({
            'https://private/index.json': { statusCode: 200, body: index('private') },
            'https://public/index.json': { statusCode: 200, body: index('public') },
            'https://private/reg/serilog/index.json': { statusCode: 200, body: { items: [{ '@id': 'p0', lower: '1.0.0', upper: '2.0.0', items: [entry('1.0.0', 'x'), entry('2.0.0', 'x')] }] } },
            'https://public/reg/serilog/index.json': { statusCode: 200, body: { items: [{ '@id': 'p0', lower: '1.0.0', upper: '3.0.0', items: [entry('1.0.0', 'x'), entry('3.0.0', 'x')] }] } },
        });

        const details = await NuGetV3Service.getPackageDetails('Serilog', [source('birs', 'private'), source('nuget.org', 'public'), source('other', 'other')]);

        expect(details?.sourceVersions).toEqual({ birs: ['2.0.0', '1.0.0'], 'nuget.org': ['3.0.0', '1.0.0'] });
    });

    it('Refresh forgets the details of a package, for a version published meanwhile', async () => {
        let newest = '1.0.0';
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            const body = url === 'https://public/index.json' ? index('public')
                : { items: [{ '@id': 'p0', lower: '1.0.0', upper: newest, items: [entry(newest, 'x')] }] };
            return { statusCode: 200, body: JSON.stringify(body) };
        });
        const feeds = [source('nuget.org', 'public')];

        expect((await NuGetV3Service.getPackageDetails('Serilog', feeds))?.currentVersion).toBe('1.0.0');
        newest = '2.0.0';
        expect((await NuGetV3Service.getPackageDetails('Serilog', feeds))?.currentVersion).toBe('1.0.0');
        await invalidateNuGetCaches();
        expect((await NuGetV3Service.getPackageDetails('Serilog', feeds))?.currentVersion).toBe('2.0.0');
    });

    it('no source has the package: one warning that says what each answered', async () => {
        serve({
            'https://private/index.json': { statusCode: 200, body: index('private') },
            'https://public/index.json': { statusCode: 200, body: index('public') },
        });

        const details = await NuGetV3Service.getPackageDetails('Nope', [source('birs', 'private'), source('nuget.org', 'public')]);

        expect(details).toBeNull();
        expect(lines.filter(([level]) => level !== 'debug')).toEqual([['warn', '[NuGetV3Service] No package details for Nope (birs: not found; nuget.org: not found)']]);
    });
});

describe('NuGetV3Service.getPackageDetails: no package sources (nuget.config with <clear/> only)', () => {
    beforeEach(() => { (NuGetV3Service as any).packageCache.clear(); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('answers at once instead of waiting forever, and does not keep the lookup in the cache', async () => {
        const spy = vi.spyOn(NuGetV3Service as any, 'makeRequest');
        const timeout = new Promise(resolve => setTimeout(() => resolve('waited'), 1000));

        const details = await Promise.race([NuGetV3Service.getPackageDetails('Serilog', []), timeout]);

        expect(details).toBeNull();
        expect(spy).not.toHaveBeenCalled();
        expect((NuGetV3Service as any).packageCache.size).toBe(0);
    });
});

describe('NuGetV3Service.getPackageDetails: the cache knows which sources were asked (#100)', () => {
    beforeEach(() => { (NuGetV3Service as any).packageCache.clear(); });
    afterEach(() => { vi.restoreAllMocks(); });

    const feed = (name: string) => ({ name, url: `https://${name}/index.json`, enabled: true, isLocal: false } as any);
    // Both feeds have Pkg; each answers with its own latest version
    const serveBoth = () => vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
        const host = /^https:\/\/([^/]+)\//.exec(url)?.[1];
        if (url === `https://${host}/index.json`) {
            return { body: JSON.stringify({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': `https://${host}/reg/` }] }), statusCode: 200 };
        }
        if (url === `https://${host}/reg/pkg/index.json`) {
            const version = host === 'private' ? '9.0.0' : '1.0.0';
            return { body: JSON.stringify({ items: [{ '@id': 'x', lower: version, upper: version, items: [entry(version, 'Ann')] }] }), statusCode: 200 };
        }
        return { body: '', statusCode: 404 };
    });

    it('a lookup with more sources does not get the answer of one with fewer', async () => {
        serveBoth();

        const one = await NuGetV3Service.getPackageDetails('Pkg', [feed('nuget')]);
        const all = await NuGetV3Service.getPackageDetails('Pkg', [feed('nuget'), feed('private')]);

        expect(one?.sourceNames).toEqual(['nuget']);
        expect(all?.sourceNames).toEqual(['nuget', 'private']);
        expect(all?.sourceVersions?.private).toEqual(['9.0.0']);
    });

    it("another solution with other sources (nuget.config) gets its own feed's answer", async () => {
        serveBoth();

        const first = await NuGetV3Service.getPackageDetails('Pkg', [feed('nuget')]);
        const second = await NuGetV3Service.getPackageDetails('Pkg', [feed('private')]);

        expect(first?.sourceName).toBe('nuget');
        expect(second?.sourceName).toBe('private');
        expect(second?.currentVersion).toBe('9.0.0');
    });

    it('the same sources share the answer, whatever the casing of the id', async () => {
        const spy = serveBoth();

        await NuGetV3Service.getPackageDetails('Pkg', [feed('nuget')]);
        const asked = spy.mock.calls.length;
        const again = await NuGetV3Service.getPackageDetails('PKG', [feed('nuget')]);

        expect(spy.mock.calls.length).toBe(asked);
        expect(again?.sourceName).toBe('nuget');
    });
});

describe('NuGetV3Service: a 404 is remembered', async () => {
    const fs = await vi.importActual<typeof import('fs')>('fs') as typeof import('fs');
    const os = await vi.importActual<typeof import('os')>('os') as typeof import('os');
    const path = await vi.importActual<typeof import('path')>('path') as typeof import('path');
    let dir: string;
    let requests: string[];
    let now: MockInstance;

    beforeEach(async () => {
        await invalidateNuGetCaches();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-404-'));
        NuGetV3Service.initializeCache(dir);
        requests = [];
        now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        vi.spyOn(NuGetV3Service as any, '_makeHttpRequestWithETag').mockImplementation(async (url: any) => {
            requests.push(url);
            return { statusCode: 404, body: '' };
        });
    });
    afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

    const ask = () => (NuGetV3Service as any).makeRequest('https://private/reg/serilog/index.json');

    it('asks the feed once for the projects of an update, and again only after five minutes', async () => {
        await ask();
        await ask();
        now.mockReturnValue(1_000_000 + 4 * 60 * 1000);
        await ask();
        expect(requests).toHaveLength(1);

        now.mockReturnValue(1_000_000 + 6 * 60 * 1000);
        await ask();
        expect(requests).toHaveLength(2);
    });

    it('Refresh forgets it, for a package published meanwhile', async () => {
        await ask();
        await invalidateNuGetCaches();
        await ask();
        expect(requests).toHaveLength(2);
    });
});

// Finding 20 of the architecture review: "not on any feed", "feed unreachable" and "401" all came back as null
describe('NuGetV3Service.lookupPackageDetails: failures are results with a reason', () => {
    beforeEach(() => { (NuGetV3Service as any).packageCache.clear(); });
    afterEach(() => { vi.restoreAllMocks(); });

    const feed = (name: string) => ({ name, url: `https://${name}/index.json`, enabled: true, isLocal: false } as any);
    const indexOf = (host: string) => ({ statusCode: 200, body: JSON.stringify({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': `https://${host}/reg/` }] }) });

    it('names each source and why it gave no package, and is not kept', async () => {
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            if (url === 'https://private/index.json') return indexOf('private');
            if (url === 'https://public/index.json') return indexOf('public');
            if (url === 'https://private/reg/nope/index.json') return { statusCode: 401, body: '' };
            return { statusCode: 404, body: '' };
        });

        const result = await NuGetV3Service.lookupPackageDetails('Nope', [feed('private'), feed('public')]);

        expect(result.package).toBeNull();
        expect(result.failures).toEqual([
            { source: 'private', reason: 'status 401' },
            { source: 'public', reason: 'not found' },
        ]);
        expect(result.error).toBe('No package details for Nope (private: status 401; public: not found)');
        expect((NuGetV3Service as any).packageCache.size).toBe(0);
    });

    it("a package found on one source comes with the other source's reason", async () => {
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: any) => {
            if (url === 'https://a/index.json') return indexOf('a');
            if (url === 'https://b/index.json') return indexOf('b');
            if (url === 'https://b/reg/pkg/index.json') return { statusCode: 200, body: JSON.stringify({ items: [{ '@id': 'x', lower: '1.0.0', upper: '1.0.0', items: [entry('1.0.0', 'Ann')] }] }) };
            return { statusCode: 404, body: '' };
        });

        const result = await NuGetV3Service.lookupPackageDetails('Pkg', [feed('a'), feed('b')]);

        expect(result.package?.sourceName).toBe('b');
        expect(result.failures).toEqual([{ source: 'a', reason: 'not found' }]);
        expect(result.error).toBeUndefined();
    });

    it('getPackageDetails is the package of the lookup', async () => {
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockResolvedValue({ statusCode: 404, body: '' });
        expect(await NuGetV3Service.getPackageDetails('Nope', [feed('a')])).toBeNull();
    });
});
