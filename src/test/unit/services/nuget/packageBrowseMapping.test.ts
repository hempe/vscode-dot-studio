// Browse follows Package Source Mapping when the setting is on: a package counts only from a source the mapping lets provide it
vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }));
let enabled = true;
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => enabled } }));
vi.mock('../../../../services/nuget/packageSourceMappingFiles', () => ({
    readSourceMapping: () => ({ 'nuget.org': ['*'], 'Company Feed': ['Company.*'] }),
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allowedBySourceMapping, sourcesProviding, PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

const source = (name: string) => ({ name, url: `https://${name}/index.json`, enabled: true, isLocal: false });
const mapping = { 'nuget.org': ['*'], 'Company Feed': ['Company.*'] };

describe('allowedBySourceMapping', () => {
    it('accepts a package from a source the mapping names, in any case', () => {
        expect(allowedBySourceMapping(mapping, { id: 'Company.Core', source: 'company feed' })).toBe(true);
        expect(allowedBySourceMapping(mapping, { id: 'Newtonsoft.Json', source: 'nuget.org' })).toBe(true);
    });

    it('refuses a package from a source the mapping does not let provide it (a public package with a private id)', () => {
        expect(allowedBySourceMapping(mapping, { id: 'Company.Core', source: 'nuget.org' })).toBe(false);
        expect(allowedBySourceMapping(mapping, { id: 'Newtonsoft.Json', source: 'Company Feed' })).toBe(false);
    });

    it('accepts everything without a mapping, and a result of unknown source', () => {
        expect(allowedBySourceMapping({}, { id: 'X', source: 'any' })).toBe(true);
        expect(allowedBySourceMapping(mapping, { id: 'Company.Core' })).toBe(true);
    });
});

describe('PackageBrowseService.searchPackages with Package Source Mapping', () => {
    beforeEach(() => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('Company Feed')]);
        vi.spyOn(PackageBrowseService as any, 'searchSingleSource').mockImplementation(async (s: any) => [
            { id: 'Company.Core', currentVersion: s.name === 'nuget.org' ? '9.9.9' : '1.0.0', versions: [], source: s.name },
            { id: 'Serilog', currentVersion: '4.0.0', versions: [], source: s.name },
        ]);
    });
    afterEach(() => { vi.restoreAllMocks(); enabled = true; });

    it('keeps the private package from the private feed, though nuget.org has a higher version of that id', async () => {
        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });
        expect(results.map(result => `${result.id} ${result.currentVersion} ${result.source}`).sort()).toEqual([
            'Company.Core 1.0.0 Company Feed',
            'Serilog 4.0.0 nuget.org',
        ]);
    });

    it('keeps the highest version of a package several sources have (review: the lowest was kept)', async () => {
        enabled = false;
        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });
        expect(results.find(result => result.id === 'Company.Core')?.currentVersion).toBe('9.9.9');
    });

    it('does not look at the mapping when the setting is off', async () => {
        enabled = false;
        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });
        expect(results.find(result => result.id === 'Company.Core')?.currentVersion).toBe('9.9.9');
    });
});

describe('sourcesProviding (the feed filter of Updates and Consolidate, #11)', () => {
    it('keeps every source that has the package when there is no mapping', () => {
        expect(sourcesProviding({}, 'Serilog', ['birs', 'nuget.org'])).toEqual(['birs', 'nuget.org']);
    });

    it('keeps only the sources the mapping gives the package to', () => {
        expect(sourcesProviding(mapping, 'Company.Core', ['Company Feed', 'nuget.org'])).toEqual(['Company Feed']);
        expect(sourcesProviding(mapping, 'Serilog', ['Company Feed', 'nuget.org'])).toEqual(['nuget.org']);
    });
});

describe('PackageBrowseService.getPackageDetails with Package Source Mapping', () => {
    afterEach(() => { vi.restoreAllMocks(); enabled = true; });

    it('keeps the versions of the mapped sources only: the Package source of Installed offers no version from a source the mapping refuses', async () => {
        const { NuGetV3Service } = await vi.importActual<typeof import('../../../../services/nuget/nugetV3Service')>('../../../../services/nuget/nugetV3Service');
        vi.spyOn(NuGetV3Service, 'lookupPackageDetails').mockResolvedValue({ package: {
            id: 'Company.Core', currentVersion: '9.9.9', versions: ['9.9.9'], sourceName: 'nuget.org', sourceNames: ['nuget.org', 'Company Feed'],
            sourceVersions: { 'nuget.org': ['9.9.9'], 'Company Feed': ['1.0.0'] },
        }, failures: [] });

        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('Company Feed')]);
        const details = await PackageBrowseService.getPackageDetails('Company.Core');

        expect(details?.sourceNames).toEqual(['Company Feed']);
        expect(details?.sourceVersions).toEqual({ 'Company Feed': ['1.0.0'] });
    });
});

describe('PackageBrowseService.lookupPackageDetails: the reason with the answer', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('passes on why each source gave no package', async () => {
        const { NuGetV3Service } = await vi.importActual<typeof import('../../../../services/nuget/nugetV3Service')>('../../../../services/nuget/nugetV3Service');
        const failures = [{ source: 'Company Feed', reason: 'status 401' }];
        vi.spyOn(NuGetV3Service, 'lookupPackageDetails').mockResolvedValue({ package: null, failures, error: 'No package details for Company.X (Company Feed: status 401)' });

        const result = await PackageBrowseService.lookupPackageDetails('Company.X', source('Company Feed') as any);

        expect(result).toEqual({ package: null, failures, error: 'No package details for Company.X (Company Feed: status 401)' });
        expect(await PackageBrowseService.getPackageDetails('Company.X', source('Company Feed') as any)).toBeNull();
    });

    it('a lookup that throws is a failure with its reason, not an exception', async () => {
        const { NuGetV3Service } = await vi.importActual<typeof import('../../../../services/nuget/nugetV3Service')>('../../../../services/nuget/nugetV3Service');
        vi.spyOn(NuGetV3Service, 'lookupPackageDetails').mockRejectedValue(new Error('boom'));

        const result = await PackageBrowseService.lookupPackageDetails('X', source('nuget.org') as any);

        expect(result.package).toBeNull();
        expect(result.error).toBe('boom');
    });
});

describe('PackageBrowseService.lookupPackageDetails asks only the sources the mapping names (#201)', () => {
    let asked: string[][];
    beforeEach(async () => {
        asked = [];
        const { NuGetV3Service } = await vi.importActual<typeof import('../../../../services/nuget/nugetV3Service')>('../../../../services/nuget/nugetV3Service');
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('Company Feed')]);
        vi.spyOn(NuGetV3Service, 'lookupPackageDetails').mockImplementation(async (id: any, sources: any) => {
            asked.push(sources.map((s: any) => s.name));
            return { package: { id, currentVersion: '1.0.0', versions: ['1.0.0'], sourceName: sources[0]?.name, sourceNames: sources.map((s: any) => s.name) }, failures: [] };
        });
    });
    afterEach(() => { vi.restoreAllMocks(); enabled = true; });

    it('never sends a private id to nuget.org: only the private feed is asked', async () => {
        const result = await PackageBrowseService.lookupPackageDetails('Company.Core');
        expect(asked).toEqual([['Company Feed']]);
        expect(result.package?.sourceNames).toEqual(['Company Feed']);
    });

    it('asks nuget.org only for a public package', async () => {
        await PackageBrowseService.lookupPackageDetails('Serilog');
        expect(asked).toEqual([['nuget.org']]);
    });

    it('follows the mapping also when the sources setting is off (restore does)', async () => {
        enabled = false;
        await PackageBrowseService.lookupPackageDetails('Company.Core');
        expect(asked).toEqual([['Company Feed']]);
    });

    it('does not ask a chosen source the mapping does not let provide the package', async () => {
        const result = await PackageBrowseService.lookupPackageDetails('Company.Core', source('nuget.org') as any);
        expect(asked).toEqual([]);
        expect(result).toEqual({ package: null, failures: [] });
    });
});
