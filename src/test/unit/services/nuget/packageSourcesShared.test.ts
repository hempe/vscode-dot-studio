// The list of package sources is read once for a burst of callers (enriching 150 packages asked for it 150 times, one dotnet process each)
vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => false } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

describe('PackageBrowseService.getPackageSources', () => {
    let reads: number;
    beforeEach(() => {
        reads = 0;
        PackageBrowseService.invalidateSources();
        vi.spyOn(PackageBrowseService as any, 'getSourcesFromDotnetCli').mockImplementation(async () => {
            reads++;
            return [{ name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false }];
        });
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('reads the sources once for callers that come one after the other', async () => {
        await PackageBrowseService.getPackageSources();
        await PackageBrowseService.getPackageSources();
        await Promise.all([PackageBrowseService.getPackageSources(), PackageBrowseService.getPackageSources()]);
        expect(reads).toBe(1);
    });

    it('reads them again after they were changed', async () => {
        await PackageBrowseService.getPackageSources();
        PackageBrowseService.invalidateSources();
        await PackageBrowseService.getPackageSources();
        expect(reads).toBe(2);
    });

    it('reads them again after the time is up', async () => {
        const now = vi.spyOn(Date, 'now');
        now.mockReturnValue(1_000);
        await PackageBrowseService.getPackageSources();
        now.mockReturnValue(1_000 + 6_000);
        await PackageBrowseService.getPackageSources();
        expect(reads).toBe(2);
    });
});

describe('PackageSharedService.enrichWithBrowseMetadata', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('passes on the versions of each source, for the Package source of Installed', async () => {
        const { PackageSharedService } = await vi.importActual<typeof import('../../../../services/nuget/packageSharedService')>('../../../../services/nuget/packageSharedService');
        vi.spyOn(PackageBrowseService, 'getPackageDetails').mockResolvedValue({
            id: 'Serilog', currentVersion: '3.0.0', versions: ['3.0.0'], sourceName: 'nuget.org', sourceNames: ['nuget.org', 'birs'],
            sourceVersions: { 'nuget.org': ['3.0.0'], birs: ['2.0.0'] },
        });

        const [enriched] = await PackageSharedService.enrichWithBrowseMetadata([{ id: 'Serilog', currentVersion: '1.0.0' }]);

        expect(enriched.sourceVersions).toEqual({ 'nuget.org': ['3.0.0'], birs: ['2.0.0'] });
    });
});
