// A local folder as a package source, as Visual Studio browses one: Browse searches it, the details (Installed, Updates, Consolidate)
// come from it, Package Source Mapping and a disabled folder are followed
vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }), { virtual: true });
let mappingOn = false;
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => mappingOn } }));
vi.mock('../../../../services/nuget/packageSourceMappingFiles', () => ({
    // The mapping is in the config only when a test turns it on (it is followed with or without the setting, #201)
    readSourceMapping: () => (mappingOn ? { 'nuget.org': ['*'], Folder: ['Contoso.*'] } : {}),
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PackageBrowseService, parseSourceList } from '../../../../services/nuget/packageBrowseService';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';
import { clearFolderCaches } from '../../../../services/nuget/localFolderSource';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';
import { PackageSharedService } from '../../../../services/nuget/packageSharedService';
import { PNG, writePackage } from './nupkgFixture';

let root: string;
let feedDir: string;
const folder = (enabled = true) => ({ name: 'Folder', url: feedDir, enabled, isLocal: true });
const remote = { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false };

beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'browse-folder-'));
    feedDir = path.join(root, 'feed');
    writePackage(feedDir, { id: 'Contoso.Core', version: '1.0.0', description: 'Core helpers' });
    writePackage(path.join(feedDir, 'Contoso.Core'), { id: 'Contoso.Core', version: '1.1.0', description: 'Core helpers' });
    writePackage(feedDir, { id: 'Serilog', version: '99.0.0', description: 'A local Serilog' });
    clearFolderCaches();
    await invalidateNuGetCaches();
    vi.spyOn(NuGetCredentialManager, 'getSourceToken').mockResolvedValue(undefined as any);
});
afterEach(() => {
    vi.restoreAllMocks();
    mappingOn = false;
    fs.rmSync(root, { recursive: true, force: true });
});

describe('Browse with a local folder source', () => {
    it('finds the folder\'s packages when the folder is chosen', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([remote, folder()]);
        const remoteSearch = vi.spyOn(NuGetV3Service, 'searchPackages').mockResolvedValue([]);
        const results = await PackageBrowseService.searchPackages({ query: 'contoso', source: 'Folder' });
        expect(results.map(pkg => [pkg.id, pkg.currentVersion, pkg.source])).toEqual([['Contoso.Core', '1.1.0', 'Folder']]);
        expect(results[0].versions).toEqual(['1.1.0', '1.0.0']);
        expect(remoteSearch).not.toHaveBeenCalled();
    });

    it('searches it under All next to the feeds', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([remote, folder()]);
        vi.spyOn(NuGetV3Service, 'searchPackages').mockResolvedValue([{ id: 'Contoso.Remote', currentVersion: '5.0.0', versions: ['5.0.0'] }]);
        const results = await PackageBrowseService.searchPackages({ query: 'contoso' });
        expect(results.map(pkg => pkg.id).sort()).toEqual(['Contoso.Core', 'Contoso.Remote']);
    });

    it('does not search a disabled folder, chosen or under All (with nothing else enabled, All says there is no source to search, #188)', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder(false)]);
        expect(await PackageBrowseService.searchPackages({ query: 'contoso', source: 'Folder' })).toEqual([]);
        await expect(PackageBrowseService.searchPackages({ query: 'contoso' })).rejects.toThrow(/No package source to search/);
    });

    it('follows Package Source Mapping: the local Serilog is left out, Contoso.Core stays', async () => {
        mappingOn = true;
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder()]);
        expect((await PackageBrowseService.searchPackages({ query: 'serilog', source: 'Folder' })).map(pkg => pkg.id)).toEqual([]);
        expect((await PackageBrowseService.searchPackages({ query: 'contoso', source: 'Folder' })).map(pkg => pkg.id)).toEqual(['Contoso.Core']);
    });
});

describe('the details of a package from a local folder source (Installed, Updates, Consolidate)', () => {
    it('come from the folder, with its versions under its name', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder()]);
        const details = await PackageBrowseService.getPackageDetails('Contoso.Core');
        expect(details).toMatchObject({
            id: 'Contoso.Core', currentVersion: '1.1.0', versions: ['1.1.0', '1.0.0'], folderSource: true,
            sourceName: 'Folder', sourceNames: ['Folder'], sourceVersions: { Folder: ['1.1.0', '1.0.0'] },
        });
    });

    it('see a version dropped into the folder after Refresh', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder()]);
        expect((await PackageBrowseService.getPackageDetails('Contoso.Core'))?.versions).toEqual(['1.1.0', '1.0.0']);
        writePackage(feedDir, { id: 'Contoso.Core', version: '1.2.0' });
        await invalidateNuGetCaches();
        expect((await PackageBrowseService.getPackageDetails('Contoso.Core'))?.versions).toEqual(['1.2.0', '1.1.0', '1.0.0']);
    });

    it('name the folder next to a feed that has the package too', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder(), remote]);
        vi.spyOn(NuGetV3Service as any, 'fetchServiceIndex').mockResolvedValue({ resources: [{ '@type': 'RegistrationsBaseUrl/3.6.0', '@id': 'https://reg/' }] });
        vi.spyOn(NuGetV3Service as any, 'makeRequest').mockResolvedValue({
            statusCode: 200,
            body: JSON.stringify({ items: [{ '@id': 'p', upper: '2.0.0', items: [{ catalogEntry: { '@type': 'PackageDetails', id: 'Contoso.Core', version: '2.0.0' } }] }] }),
        });
        const details = await PackageBrowseService.getPackageDetails('Contoso.Core');
        expect(details?.sourceNames).toEqual(['Folder', 'nuget.org']);
        expect(details?.sourceVersions).toEqual({ Folder: ['1.1.0', '1.0.0'], 'nuget.org': ['2.0.0'] });
    });

    it('reach the Installed and Updates lists with the icon and the mark that the README is in the package', async () => {
        writePackage(feedDir, { id: 'Contoso.Icon', version: '1.0.0', metadata: '<icon>icon.png</icon>', files: [{ name: 'icon.png', data: PNG }] });
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder()]);
        const [core, icon] = await PackageSharedService.enrichWithBrowseMetadata([{ id: 'Contoso.Core', version: '1.0.0' }, { id: 'Contoso.Icon', version: '1.0.0' }]);
        expect(core).toMatchObject({ versions: ['1.1.0', '1.0.0'], folderSource: true, sourceNames: ['Folder'] });
        expect(icon.iconUrl).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    });

    it('are not read from a disabled folder', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([folder(false)]);
        expect(await PackageBrowseService.getPackageDetails('Contoso.Core')).toBeNull();
    });
});

describe('parseSourceList with folder sources', () => {
    it('reads a UNC share and a Windows path as folders', () => {
        const output = [
            '  1.  Share [Enabled]',
            '      \\\\server\\share\\packages',
            '  2.  Drive [Disabled]',
            '      C:\\packages',
        ].join('\n');
        expect(parseSourceList(output)).toEqual([
            { name: 'Share', url: '\\\\server\\share\\packages', enabled: true, isLocal: true },
            { name: 'Drive', url: 'C:\\packages', enabled: false, isLocal: true },
        ]);
    });
});
