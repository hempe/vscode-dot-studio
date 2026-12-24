vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }), { virtual: true });
vi.mock('../../../../services/nuget/feedAuth', () => ({ reportRejectedCredentials: vi.fn(), reportRejectedInOutput: vi.fn(), configStartDir: () => '/nowhere' }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { cacheGeneration, invalidateNuGetCaches, onNuGetCachesInvalidated } from '../../../../services/nuget/nugetCaches';
import { LookupCache } from '../../../../services/nuget/lookupCache';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { PackageInstalledService } from '../../../../services/nuget/packageInstalledService';

// Finding 19 of the architecture review: six caches, each with its own invalidation; Refresh reached four of them
describe('the one invalidation of the NuGet caches', () => {
    it('calls every registered cache, and no longer one that unregistered', async () => {
        const first = vi.fn();
        const second = vi.fn(async () => undefined);
        const stopFirst = onNuGetCachesInvalidated(first);
        const stopSecond = onNuGetCachesInvalidated(second);
        await invalidateNuGetCaches();
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);
        stopFirst();
        await invalidateNuGetCaches();
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(2);
        stopSecond();
    });

    it('counts up the generation before the caches are told, so an answer asked for before is not stored', async () => {
        const before = cacheGeneration();
        let seen = -1;
        const stop = onNuGetCachesInvalidated(() => { seen = cacheGeneration(); });
        await invalidateNuGetCaches();
        expect(seen).toBe(before + 1);
        stop();
    });

    it('waits for a cache that clears asynchronously (the disk cache), and one that fails does not stop the others', async () => {
        let cleared = false;
        const stopSlow = onNuGetCachesInvalidated(() => new Promise<void>(resolve => setTimeout(() => { cleared = true; resolve(); }, 10)));
        const stopBroken = onNuGetCachesInvalidated(() => { throw new Error('broken'); });
        const after = vi.fn();
        const stopAfter = onNuGetCachesInvalidated(after);
        await invalidateNuGetCaches();
        expect(cleared).toBe(true);
        expect(after).toHaveBeenCalled();
        stopSlow(); stopBroken(); stopAfter();
    });

    it('clears a LookupCache (the hover, underline and version completion of project files)', async () => {
        const lookup = vi.fn(async () => ({ id: 'Serilog' }));
        const cache = new LookupCache<{ id: string }>(lookup, { foundMs: 600_000, failedMs: 30_000 });
        await cache.get('serilog');
        await invalidateNuGetCaches();
        await cache.get('serilog');
        expect(lookup).toHaveBeenCalledTimes(2);
        cache.dispose();
    });

    it('does not reach a LookupCache once it is disposed', async () => {
        const cache = new LookupCache<{ id: string }>(async () => ({ id: 'Serilog' }), { foundMs: 600_000, failedMs: 30_000 });
        cache.dispose();
        const clear = vi.spyOn(cache, 'clear');
        await invalidateNuGetCaches();
        expect(clear).not.toHaveBeenCalled();
    });
});

describe('Refresh and source edits clear all of the NuGet caches', () => {
    const service = NuGetV3Service as any;
    let dir: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-caches-'));
        service.persistentCache = null;
        service.initializeCache(dir);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        service.persistentCache = null;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('the requests, the package details and the service indexes of the V3 client (memory and disk)', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockImplementation(async (url: any) =>
            url.endsWith('index.json') && !url.includes('/reg/')
                ? { statusCode: 200, body: JSON.stringify({ resources: [{ '@type': 'RegistrationsBaseUrl', '@id': 'https://feed/reg/' }] }) }
                : { statusCode: 404, body: '' });
        const source = { name: 'feed', url: 'https://feed/index.json', enabled: true, isLocal: false };
        await NuGetV3Service.getPackageDetails('Serilog', [source]);
        const asked = http.mock.calls.length;
        await NuGetV3Service.getPackageDetails('Serilog', [source]);
        expect(http.mock.calls.length).toBe(asked);

        await invalidateNuGetCaches();
        await NuGetV3Service.getPackageDetails('Serilog', [source]);
        expect(http.mock.calls.length).toBe(2 * asked);
    });

    it('the list of sources', async () => {
        const read = vi.spyOn(PackageBrowseService as any, 'readPackageSources').mockResolvedValue([]);
        await PackageBrowseService.getPackageSources();
        await PackageBrowseService.getPackageSources();
        expect(read).toHaveBeenCalledTimes(1);
        await invalidateNuGetCaches();
        await PackageBrowseService.getPackageSources();
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('the shared answers of `dotnet list package`', async () => {
        const list = vi.spyOn(PackageInstalledService as any, 'listProjectPackages').mockResolvedValue([]);
        await PackageInstalledService.getProjectPackages('/nowhere/App.csproj');
        await PackageInstalledService.getProjectPackages('/nowhere/App.csproj');
        expect(list).toHaveBeenCalledTimes(1);
        await invalidateNuGetCaches();
        await PackageInstalledService.getProjectPackages('/nowhere/App.csproj');
        expect(list).toHaveBeenCalledTimes(2);
    });
});
