import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { clearPackageAssets, packageIcon, packageReadme, PackageAssetsDeps } from '../../../../services/nuget/packageAssets';
import { NuGetPackage, PackageSource } from '../../../../types/nuget';
import { nupkg, nuspec, PNG } from './nupkgFixture';

// #200: a package's icon and README come from the source it was found on; a private feed's package never gives nuget.org its id

const nugetOrg: PackageSource = { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false };
const company: PackageSource = { name: 'Company', url: 'https://pkgs.company.test/nuget/v3/index.json', enabled: true, isLocal: false };
const folder: PackageSource = { name: 'Local', url: '/packages', enabled: true, isLocal: true };
const pngData = `data:image/png;base64,${PNG.toString('base64')}`;
const markdown = (url: string | null) => url && Buffer.from(url.split(',')[1], 'base64').toString('utf8');

/** Every address a dependency was asked for (a request that names the package) */
let asked: string[];

function deps(over: Partial<PackageAssetsDeps> & { found?: Record<string, NuGetPackage | null> } = {}): PackageAssetsDeps {
    const { found = {}, ...rest } = over;
    return {
        sources: async () => [nugetOrg, company, folder],
        details: async (id, source) => {
            asked.push(`details ${id} ${source?.name ?? 'all'}`);
            return found[`${id}|${source?.name ?? ''}`] ?? found[id] ?? null;
        },
        download: async (source, id, version) => {
            asked.push(`download ${source.name} ${id} ${version}`);
            return undefined;
        },
        fetchFromSource: async (source, url) => {
            asked.push(`fetch ${source.name} ${url}`);
            return undefined;
        },
        globalPackagesFolder: () => undefined,
        folderReadme: async () => undefined,
        ...rest,
    };
}

const fromAll = (sourceNames: string[], extra: Partial<NuGetPackage> = {}): NuGetPackage =>
    ({ id: 'X', currentVersion: '1.0.0', sourceName: sourceNames[0], sourceNames, ...extra });

const nugetOrgAsked = () => asked.filter(entry => /nuget\.org/i.test(entry));

beforeEach(() => {
    asked = [];
    clearPackageAssets();
});

describe('the icon and README of a nuget.org package', () => {
    it('are nuget.org\'s flat container addresses (lower case, normalized version)', async () => {
        const d = deps({ found: { Serilog: fromAll(['nuget.org']) } });
        expect(await packageIcon('Serilog', '4.0', undefined, d)).toBe('https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/icon');
        expect(await packageReadme('Serilog', '4.0', undefined, d)).toBe('https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/readme');
    });

    it('a search result names its source: no lookup is needed', async () => {
        expect(await packageIcon('Serilog', '4.0.0', 'nuget.org', deps())).toBe('https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/icon');
        expect(asked).toEqual([]);
    });
});

describe('a package of a private feed, with nuget.org a source too', () => {
    it('never gets nuget.org\'s addresses, also when nuget.org has a package of the same id after the feed', async () => {
        const d = deps({ found: { 'Company.Core': fromAll(['Company', 'nuget.org']) } });
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBeNull();
        expect(await packageReadme('Company.Core', '1.0.0', undefined, d)).toBeNull();
        expect(nugetOrgAsked()).toEqual([]);
    });

    it('Package Source Mapping decides the source: nuget.org answered first, but may not provide Company.*', async () => {
        const d = deps({ found: { 'Company.Core': { ...fromAll(['Company']), sourceName: 'nuget.org' } } });
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBeNull();
        expect(asked.some(entry => entry.startsWith('download Company Company.Core'))).toBe(true);
    });

    it('shows the feed\'s icon address when it is the package\'s own (another host than the feed)', async () => {
        const d = deps({ found: { 'Company.Core': fromAll(['Company']), 'Company.Core|Company': fromAll(['Company'], { iconUrl: 'https://cdn.company.test/core.png' }) } });
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBe('https://cdn.company.test/core.png');
    });

    it('gives the page an old http:// icon address as https:// (its content security policy loads https and data: images only; check-nuget-manager)', async () => {
        const d = deps({ found: { 'Old.Pkg': fromAll(['Company']), 'Old.Pkg|Company': fromAll(['Company'], { iconUrl: 'http://go.microsoft.com/fwlink/?LinkID=288859' }) } });
        expect(await packageIcon('Old.Pkg', '1.0.0', undefined, d)).toBe('https://go.microsoft.com/fwlink/?LinkID=288859');
    });

    it('reads an icon address on the feed itself with the feed\'s credentials (the page has none) and sends the image', async () => {
        const iconUrl = 'https://pkgs.company.test/nuget/v3/flat/company.core/1.0.0/icon';
        const fetchFromSource = vi.fn(async () => PNG);
        const d = deps({ fetchFromSource, found: { 'Company.Core': fromAll(['Company']), 'Company.Core|Company': fromAll(['Company'], { iconUrl }) } });
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBe(pngData);
        expect(fetchFromSource).toHaveBeenCalledWith(company, iconUrl, expect.any(Number));
    });

    it('reads the embedded icon and README from the .nupkg the feed serves, downloaded once for both', async () => {
        const pkg = nupkg({
            id: 'Company.Core', version: '1.0.0', metadata: '<icon>images\\logo.png</icon><readme>docs/README.md</readme>',
            files: [{ name: 'images/logo.png', data: PNG }, { name: 'docs/README.md', data: '# Company.Core\n\nÄrger? 中文' }],
        });
        const download = vi.fn(async () => pkg);
        const d = deps({ download, found: { 'Company.Core': fromAll(['Company']) } });
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBe(pngData);
        expect(markdown(await packageReadme('Company.Core', '1.0.0', undefined, d))).toBe('# Company.Core\n\nÄrger? 中文');
        expect(download).toHaveBeenCalledTimes(1);
        expect(download).toHaveBeenCalledWith(company, 'Company.Core', '1.0.0');
        expect(nugetOrgAsked()).toEqual([]);
    });

    it('a search result of the feed names it: nuget.org is not asked at all', async () => {
        const d = deps({ found: { 'Company.Core': fromAll(['nuget.org']) } });
        expect(await packageIcon('Company.Core', '1.0.0', 'Company', d)).toBeNull();
        expect(await packageReadme('Company.Core', '1.0.0', 'Company', d)).toBeNull();
        expect(nugetOrgAsked()).toEqual([]);
        expect(asked).toContain('download Company Company.Core 1.0.0');
    });

    it('a failed download is tried again next time', async () => {
        const download = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(nupkg({ id: 'Company.Core', version: '1.0.0', metadata: '<icon>i.png</icon>', files: [{ name: 'i.png', data: PNG }] }));
        const d = deps({ download, found: { 'Company.Core': fromAll(['Company']) } });
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBeNull();
        expect(await packageIcon('Company.Core', '1.0.0', undefined, d)).toBe(pngData);
    });
});

describe('the global packages folder (restored packages)', () => {
    let root: string;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-'));
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    function restore(id: string, version: string, metadata: string, files: Record<string, string | Buffer>) {
        const dir = path.join(root, id.toLowerCase(), version);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${id.toLowerCase()}.nuspec`), nuspec({ id, version, metadata }));
        for (const [name, data] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
            fs.writeFileSync(path.join(dir, name), data);
        }
    }

    it('gives a private package\'s icon and README without a download', async () => {
        restore('Company.Core', '1.0.0', '<icon>icon.png</icon><readme>README.md</readme>', { 'icon.png': PNG, 'README.md': '# Hi' });
        const d = deps({ globalPackagesFolder: () => root, found: { 'Company.Core': fromAll(['Company']) } });
        expect(await packageIcon('Company.Core', '1.0', undefined, d)).toBe(pngData);
        expect(markdown(await packageReadme('Company.Core', '1.0', undefined, d))).toBe('# Hi');
        expect(asked.filter(entry => entry.startsWith('download'))).toEqual([]);
    });

    it('a restored package without an icon or README has none: the feed is not asked for its .nupkg (Windows CI 51681752444)', async () => {
        restore('Secret.Lib', '1.0.0', '<description>Secret.Lib from the private feed</description>', {});
        const d = deps({ globalPackagesFolder: () => root, found: { 'Secret.Lib': fromAll(['Company']) } });
        expect(await packageIcon('Secret.Lib', '1.0.0', undefined, d)).toBeNull();
        expect(await packageReadme('Secret.Lib', '1.0.0', undefined, d)).toBeNull();
        expect(asked.filter(entry => !entry.startsWith('details'))).toEqual([]);
    });

    it('a restored package\'s old http:// <iconUrl> goes to the page as https://', async () => {
        restore('WindowsAzure.Storage', '9.3.3', '<iconUrl>http://go.microsoft.com/fwlink/?LinkID=288890</iconUrl>', {});
        expect(await packageIcon('WindowsAzure.Storage', '9.3.3', undefined, deps({ globalPackagesFolder: () => root })))
            .toBe('https://go.microsoft.com/fwlink/?LinkID=288890');
    });

    it('is the only place asked for a package no source has', async () => {
        restore('Gone.Pkg', '2.0.0', '<icon>icon.png</icon>', { 'icon.png': PNG });
        const d = deps({ globalPackagesFolder: () => root });
        expect(await packageIcon('Gone.Pkg', '2.0.0', undefined, d)).toBe(pngData);
        expect(await packageReadme('Gone.Pkg', '2.0.0', undefined, d)).toBeNull();
        expect(asked).toEqual(['details Gone.Pkg all', 'details Gone.Pkg all']);
    });

    it('does not read a file outside the package\'s folder', async () => {
        fs.writeFileSync(path.join(root, 'secret.png'), PNG);
        restore('Evil.Pkg', '1.0.0', '<icon>../../secret.png</icon>', {});
        expect(await packageIcon('Evil.Pkg', '1.0.0', undefined, deps({ globalPackagesFolder: () => root }))).toBeNull();
    });
});

describe('a folder source\'s package', () => {
    it('has the icon of its details and the README read from its file', async () => {
        const folderReadme = vi.fn(async () => '# Local');
        const d = deps({ folderReadme, found: { 'Contoso.Core': fromAll(['Local']), 'Contoso.Core|Local': fromAll(['Local'], { iconUrl: pngData }) } });
        expect(await packageIcon('Contoso.Core', '1.1.0', undefined, d)).toBe(pngData);
        expect(markdown(await packageReadme('Contoso.Core', '1.1.0', undefined, d))).toBe('# Local');
        expect(folderReadme).toHaveBeenCalledWith(folder, 'Contoso.Core', '1.1.0');
        expect(nugetOrgAsked()).toEqual([]);
    });
});

describe('no source to ask', () => {
    it('gives nothing when the sources cannot be read', async () => {
        const d = deps({ sources: async () => { throw new Error('broken config'); } });
        await expect(packageIcon('Company.Core', '1.0.0', undefined, d)).rejects.toThrow('broken config');
    });
});
