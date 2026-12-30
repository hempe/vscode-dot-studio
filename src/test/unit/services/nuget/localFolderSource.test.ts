import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { clearFolderCaches, folderPackageDetails, folderPackages, folderReadme, localSourcePath, searchFolder } from '../../../../services/nuget/localFolderSource';
import { PNG, writePackage } from './nupkgFixture';

let root: string;
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'local-feed-'));
    clearFolderCaches();
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

/** A flat feed: Contoso.Core (1.0.0, 1.1.0, 2.0.0-beta.1), Contoso.Data (3.0.0) in its <id>/ folder, a symbols package */
function feed(): string {
    const dir = path.join(root, 'feed');
    writePackage(dir, { id: 'Contoso.Core', version: '1.0.0', description: 'Core helpers', tags: 'helpers core' });
    writePackage(dir, {
        id: 'Contoso.Core', version: '1.1.0', description: 'Core helpers, newer', authors: 'Ann, Bob', tags: 'helpers core',
        metadata: '<icon>images/icon.png</icon><readme>docs/README.md</readme><projectUrl>https://contoso.example</projectUrl><license type="expression">MIT</license><dependencies><group targetFramework="net8.0"><dependency id="Contoso.Data" version="3.0.0" /></group></dependencies>',
        files: [{ name: 'images/icon.png', data: PNG }, { name: 'docs/README.md', data: '# Contoso.Core\n\nRead me.' }],
    });
    writePackage(dir, { id: 'Contoso.Core', version: '2.0.0-beta.1', description: 'Core helpers, preview' });
    writePackage(path.join(dir, 'Contoso.Data'), { id: 'Contoso.Data', version: '3.0.0', description: 'Data access', title: 'Contoso Data' });
    fs.writeFileSync(path.join(dir, 'Contoso.Core.1.1.0.symbols.nupkg'), 'symbols');
    fs.writeFileSync(path.join(dir, 'Contoso.Core.1.1.0.snupkg'), 'symbols');
    fs.writeFileSync(path.join(dir, 'readme.txt'), 'not a package');
    return dir;
}

describe('the packages of a local folder source', () => {
    it('lists a flat folder (and its <id>/ folders), without symbols packages', async () => {
        const list = await folderPackages(feed());
        expect(list.map(entry => `${entry.id} ${entry.version}`).sort()).toEqual(['Contoso.Core 1.0.0', 'Contoso.Core 1.1.0', 'Contoso.Core 2.0.0-beta.1', 'Contoso.Data 3.0.0']);
    });

    it('lists the hierarchical <id>/<version>/ layout of nuget add', async () => {
        const dir = path.join(root, 'v3');
        writePackage(dir, { id: 'Contoso.Core', version: '1.0.0' }, 'hierarchical');
        writePackage(dir, { id: 'Contoso.Core', version: '1.1.0' }, 'hierarchical');
        writePackage(dir, { id: 'Contoso.Data', version: '3.0.0' }, 'hierarchical');
        expect((await folderPackages(dir)).map(entry => `${entry.id} ${entry.version}`).sort()).toEqual(['Contoso.Core 1.0.0', 'Contoso.Core 1.1.0', 'Contoso.Data 3.0.0']);
    });

    it('in the hierarchical layout, counts a package only with its .nupkg.sha512, as NuGet does (restore does not find it without)', async () => {
        const dir = path.join(root, 'v3-partial');
        writePackage(dir, { id: 'Complete', version: '1.0.0' }, 'hierarchical');
        const half = writePackage(dir, { id: 'Half', version: '1.0.0' }, 'hierarchical');
        fs.rmSync(`${half}.sha512`);
        expect((await folderPackages(dir)).map(entry => entry.id)).toEqual(['Complete']);
    });

    it('does not mix the layouts, as NuGet\'s restore does not: with .nupkg files at the top, <id>/<version>/ packages are not found', async () => {
        const dir = path.join(root, 'mixed');
        writePackage(dir, { id: 'Flat.One', version: '1.0.0' });
        writePackage(dir, { id: 'Deep.One', version: '1.0.0' }, 'hierarchical');
        expect((await folderPackages(dir)).map(entry => entry.id)).toEqual(['Flat.One']);
    });

    it('also reads <id>/<id>.<version>.nupkg (one folder per package)', async () => {
        const dir = path.join(root, 'byid');
        writePackage(path.join(dir, 'Foo'), { id: 'Foo', version: '1.0.0' });
        expect((await folderPackages(dir)).map(entry => entry.id)).toEqual(['Foo']);
    });

    it('takes id and version from the nuspec, not the file name', async () => {
        const dir = path.join(root, 'renamed');
        const file = writePackage(dir, { id: 'Real.Id', version: '1.0' });
        fs.renameSync(file, path.join(dir, 'whatever.nupkg'));
        expect((await folderPackages(dir)).map(entry => `${entry.id} ${entry.version}`)).toEqual(['Real.Id 1.0.0']);
    });

    it('is empty for a folder that does not exist', async () => {
        expect(await folderPackages(path.join(root, 'missing'))).toEqual([]);
    });

    it('sees a version dropped into the folder once the caches are cleared (Refresh)', async () => {
        const dir = feed();
        expect((await folderPackages(dir)).length).toBe(4);
        writePackage(dir, { id: 'Contoso.Data', version: '3.1.0' });
        clearFolderCaches();
        expect((await folderPackages(dir)).length).toBe(5);
    });

    it('reads a package again when its file changed, and not when it did not', async () => {
        const dir = path.join(root, 'changing');
        const file = writePackage(dir, { id: 'Foo', version: '1.0.0', description: 'first' });
        expect((await folderPackageDetails(dir, 'Foo'))?.description).toBe('first');
        const spy = vi.spyOn(fs.promises, 'open');
        clearFolderCaches({ keepPackages: true });
        await folderPackageDetails(dir, 'Foo');
        expect(spy).not.toHaveBeenCalled();
        writePackage(dir, { id: 'Foo', version: '1.0.0', description: 'second, longer' });
        fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
        clearFolderCaches({ keepPackages: true });
        expect((await folderPackageDetails(dir, 'Foo'))?.description).toBe('second, longer');
        spy.mockRestore();
    });
});

describe('searching a local folder source', () => {
    it('finds packages by id, description or tags, one result per id with all its versions', async () => {
        const results = await searchFolder(feed(), { query: 'contoso' });
        expect(results.map(pkg => pkg.id)).toEqual(['Contoso.Core', 'Contoso.Data']);
        const core = results[0];
        expect(core.versions).toEqual(['2.0.0-beta.1', '1.1.0', '1.0.0']);
        // the newest stable version is shown, with its metadata
        expect(core.currentVersion).toBe('1.1.0');
        expect(core.description).toBe('Core helpers, newer');
        expect(core.authors).toEqual(['Ann', 'Bob']);
        expect(core.folderSource).toBe(true);
        expect((await searchFolder(feed(), { query: 'access' })).map(pkg => pkg.id)).toEqual(['Contoso.Data']);
        expect((await searchFolder(feed(), { query: 'helpers' })).map(pkg => pkg.id)).toEqual(['Contoso.Core']);
    });

    it('matches any of several words, packages whose id matches first', async () => {
        const results = await searchFolder(feed(), { query: 'data helpers' });
        expect(results.map(pkg => pkg.id)).toEqual(['Contoso.Data', 'Contoso.Core']);
    });

    it('shows the newest prerelease for a package that has no stable version', async () => {
        const dir = path.join(root, 'pre');
        writePackage(dir, { id: 'Only.Preview', version: '0.1.0-alpha' });
        writePackage(dir, { id: 'Only.Preview', version: '0.2.0-alpha' });
        const [only] = await searchFolder(dir, { query: 'preview' });
        expect(only.currentVersion).toBe('0.2.0-alpha');
    });

    it('lists all packages for an empty query, and pages with skip and take', async () => {
        expect((await searchFolder(feed(), { query: '' })).length).toBe(2);
        expect((await searchFolder(feed(), { query: '', skip: 1, take: 1 })).map(pkg => pkg.id)).toEqual(['Contoso.Data']);
    });

    it('keeps to the package type when one is asked for', async () => {
        const dir = path.join(root, 'tools');
        writePackage(dir, { id: 'Tool.One', version: '1.0.0', metadata: '<packageTypes><packageType name="DotnetTool" /></packageTypes>' });
        writePackage(dir, { id: 'Lib.One', version: '1.0.0' });
        expect((await searchFolder(dir, { query: 'one', packageType: 'DotnetTool' })).map(pkg => pkg.id)).toEqual(['Tool.One']);
    });
});

describe('the details of a package in a local folder source', () => {
    it('has the versions newest first, the dependencies per version and the newest stable version\'s metadata', async () => {
        const details = await folderPackageDetails(feed(), 'contoso.core');
        expect(details).toMatchObject({
            id: 'Contoso.Core',
            currentVersion: '1.1.0',
            versions: ['2.0.0-beta.1', '1.1.0', '1.0.0'],
            projectUrl: 'https://contoso.example',
            licenseUrl: 'https://licenses.nuget.org/MIT',
            tags: ['helpers', 'core'],
            folderSource: true,
            dependencies: { '2.0.0-beta.1': [], '1.1.0': [{ id: 'Contoso.Data', range: '3.0.0' }], '1.0.0': [] },
        });
    });

    it('carries the icon of the package as a data: URL', async () => {
        const details = await folderPackageDetails(feed(), 'Contoso.Core');
        expect(details?.iconUrl).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
        expect((await folderPackageDetails(feed(), 'Contoso.Data'))?.iconUrl).toBe('');
    });

    it('is null for a package the folder does not have', async () => {
        expect(await folderPackageDetails(feed(), 'Nope')).toBeNull();
    });

    it('reads the README the nuspec names', async () => {
        expect(await folderReadme(feed(), 'Contoso.Core', '1.1.0')).toBe('# Contoso.Core\n\nRead me.');
        expect(await folderReadme(feed(), 'Contoso.Core', '1.0.0')).toBeUndefined();
        expect(await folderReadme(feed(), 'Nope', '1.0.0')).toBeUndefined();
    });
});

describe('localSourcePath', () => {
    it('resolves a relative path against the folder of the NuGet.Config that names it', () => {
        expect(localSourcePath('packages', path.join(root, 'sln'))).toBe(path.join(root, 'sln', 'packages'));
        expect(localSourcePath('./packages', path.join(root, 'sln'))).toBe(path.join(root, 'sln', 'packages'));
        expect(localSourcePath('../feed', path.join(root, 'sln'))).toBe(path.join(root, 'feed'));
    });

    it('keeps full paths of Windows and POSIX as they are', () => {
        expect(localSourcePath('/srv/packages', '/elsewhere')).toBe('/srv/packages');
        expect(localSourcePath('C:\\packages', '/elsewhere')).toBe('C:\\packages');
        expect(localSourcePath('\\\\server\\share\\packages', '/elsewhere')).toBe('\\\\server\\share\\packages');
    });

    it('reads file: URLs', () => {
        // A file: URL names a drive on Windows (file:///C:/...); without one Node refuses it there, as NuGet would not find it either
        const url = process.platform === 'win32' ? 'file:///C:/srv/packages' : 'file:///srv/packages';
        const expected = process.platform === 'win32' ? 'C:\\srv\\packages' : '/srv/packages';
        expect(localSourcePath(url)).toBe(path.normalize(expected));
    });

    it('is undefined for an http source', () => {
        expect(localSourcePath('https://api.nuget.org/v3/index.json')).toBeUndefined();
    });
});
