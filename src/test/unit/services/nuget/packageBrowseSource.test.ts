// Browse searches the source the dropdown names (Visual Studio's "Package source")
vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }), { virtual: true });

vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => false } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';

const source = (name: string, enabled = true) => ({ name, url: `https://${name}/index.json`, enabled, isLocal: false });

describe('PackageBrowseService.searchPackages with a source', () => {
    let searched: string[];
    beforeEach(() => {
        searched = [];
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('birs'), source('off', false), source('four'), source('five')]);
        vi.spyOn(PackageBrowseService as any, 'searchSingleSource').mockImplementation(async (s: any) => {
            searched.push(s.name);
            return [{ id: `pkg-from-${s.name}`, currentVersion: '1.0.0', versions: ['1.0.0'] }];
        });
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('searches only the chosen source', async () => {
        const results = await PackageBrowseService.searchPackages({ query: 'serilog', source: 'birs' });
        expect(searched).toEqual(['birs']);
        expect(results.map(result => result.id)).toEqual(['pkg-from-birs']);
    });

    it('reaches a source beyond the first three when it is chosen', async () => {
        await PackageBrowseService.searchPackages({ query: 'serilog', source: 'five' });
        expect(searched).toEqual(['five']);
    });

    it('without a source searches the first three that are enabled feeds and every enabled folder (disabled and folder sources do not use up a place, review A4-18)', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
            source('off', false), { ...source('folder'), isLocal: true }, source('nuget.org'), source('birs'), source('four'), source('five'),
            { ...source('folder2'), isLocal: true }, { ...source('folder-off', false), isLocal: true }]);
        await PackageBrowseService.searchPackages({ query: 'serilog' });
        expect(searched.sort()).toEqual(['birs', 'folder', 'folder2', 'four', 'nuget.org']);
    });

    it('searches a folder source when it is chosen (Visual Studio lists a local folder like a feed)', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([{ ...source('folder'), isLocal: true }]);
        await PackageBrowseService.searchPackages({ query: 'serilog', source: 'folder' });
        expect(searched).toEqual(['folder']);
    });

    it('a chosen source that cannot be reached fails the search with its reason, instead of finding nothing (#61)', async () => {
        vi.spyOn(NuGetV3Service, 'searchPackages').mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9'));
        (PackageBrowseService as any).searchSingleSource.mockRestore();
        vi.spyOn(NuGetCredentialManager, 'getSourceToken').mockResolvedValue(undefined as any);
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('Unreachable')]);
        await expect(PackageBrowseService.searchPackages({ query: 'serilog', source: 'Unreachable' })).rejects.toThrow('Unreachable could not be reached (connect ECONNREFUSED 127.0.0.1:9)');
    });

    it('All: one source that fails leaves the results of the others; all failing fails the search (#61)', async () => {
        (PackageBrowseService as any).searchSingleSource.mockRestore();
        vi.spyOn(NuGetCredentialManager, 'getSourceToken').mockResolvedValue(undefined as any);
        vi.spyOn(NuGetV3Service, 'searchPackages').mockImplementation(async (url: string) => {
            if (url.includes('birs')) {
                return [{ id: 'Found', currentVersion: '1.0.0', versions: ['1.0.0'] }] as any;
            }
            throw new Error('timed out');
        });
        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });
        expect(results.map(result => result.id)).toEqual(['Found']);
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('four')]);
        await expect(PackageBrowseService.searchPackages({ query: 'serilog' })).rejects.toThrow(/nuget\.org timed out/);
    });

    it('does not search a disabled source, even when chosen', async () => {
        await PackageBrowseService.searchPackages({ query: 'serilog', source: 'off' });
        expect(searched).toEqual([]);
    });
});
