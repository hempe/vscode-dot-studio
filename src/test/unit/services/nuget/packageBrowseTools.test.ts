// Browse of Manage .NET Tools: the same search, of packages of type DotnetTool only; an empty search lists the popular ones
vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => false } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';

describe('searching .NET tools', () => {
    const urls: string[] = [];
    beforeEach(() => {
        urls.length = 0;
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([{ name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false }]);
        vi.spyOn(NuGetCredentialManager, 'getSourceToken').mockResolvedValue(undefined as any);
        vi.spyOn(NuGetV3Service as any, 'fetchServiceIndex').mockResolvedValue({ resources: [{ '@id': 'https://search.test/query', '@type': 'SearchQueryService' }] });
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockImplementation(async (url: unknown) => {
            urls.push(String(url));
            return { statusCode: 200, body: JSON.stringify({ data: [{ id: 'dotnet-ef', version: '10.0.1', versions: [{ version: '10.0.1' }] }] }) };
        });
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('asks the feed for packages of type DotnetTool', async () => {
        const results = await PackageBrowseService.searchPackages({ query: 'ef', packageType: 'DotnetTool' });
        expect(results.map(r => r.id)).toEqual(['dotnet-ef']);
        expect(new URL(urls[0]).searchParams.get('packageType')).toBe('DotnetTool');
    });

    it('searches with an empty query for tools (the most downloaded first), not for packages', async () => {
        expect(await PackageBrowseService.searchPackages({ query: '', packageType: 'DotnetTool' })).toHaveLength(1);
        expect(new URL(urls[0]).searchParams.get('q')).toBe('');
        expect(await PackageBrowseService.searchPackages({ query: '' })).toEqual([]);
    });

    it('a package search does not filter by type', async () => {
        await PackageBrowseService.searchPackages({ query: 'serilog' });
        expect(new URL(urls[0]).searchParams.has('packageType')).toBe(false);
    });
});

describe('downloading a package', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('reads the .nupkg from the source\'s package content resource, with the credentials', async () => {
        vi.spyOn(NuGetV3Service as any, 'fetchServiceIndex').mockResolvedValue({ resources: [{ '@id': 'https://feed.test/flat/', '@type': 'PackageBaseAddress/3.0.0' }] });
        const get = vi.spyOn(NuGetV3Service as any, 'getBytes').mockResolvedValue({ statusCode: 200, bytes: Buffer.from('PK') });
        expect(await NuGetV3Service.downloadPackage('https://feed.test/index.json', 'Dotnet-EF', '10.0.1-Preview', 'token')).toEqual(Buffer.from('PK'));
        expect(get).toHaveBeenCalledWith('https://feed.test/flat/dotnet-ef/10.0.1-preview/dotnet-ef.10.0.1-preview.nupkg', 'token', 100 * 1024 * 1024);
    });

    it('has nothing when the source has no package content resource or the package is not there', async () => {
        vi.spyOn(NuGetV3Service as any, 'fetchServiceIndex').mockResolvedValue({ resources: [] });
        expect(await NuGetV3Service.downloadPackage('https://feed.test/index.json', 'a', '1.0.0')).toBeUndefined();
        vi.spyOn(NuGetV3Service as any, 'fetchServiceIndex').mockResolvedValue({ resources: [{ '@id': 'https://feed.test/flat', '@type': 'PackageBaseAddress/3.0.0' }] });
        vi.spyOn(NuGetV3Service as any, 'getBytes').mockResolvedValue({ statusCode: 404, bytes: Buffer.alloc(0) });
        expect(await NuGetV3Service.downloadPackage('https://feed.test/index.json', 'a', '1.0.0')).toBeUndefined();
    });
});
