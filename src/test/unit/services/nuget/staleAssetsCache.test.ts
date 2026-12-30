import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AssetsFile, refreshStaleAssetsCaches, staleCacheReason } from '../../../../services/nuget/staleAssetsCache';

/** A cache as the SDK writes one: a header, then length-prefixed strings (the length byte may be a letter) */
const cache = (...strings: string[]) => Buffer.concat([Buffer.from('PKGA\x0c\x00\x00\x00\x52\x1a\x90'), ...strings.flatMap(text => [Buffer.from([text.length & 0x7f]), Buffer.from(text)])]);
const FOLDER = '/home/u/.nuget/packages/';
const dll = (id: string, version: string) => `${FOLDER}${id.toLowerCase()}/${version}/lib/net8.0/${id}.dll`;
const assets = (packages: Record<string, string | { compile: string[] }>, targets = ['net8.0']): AssetsFile => {
    const entries = Object.entries(packages).map(([key, value]) => [key, typeof value === 'string' ? { compile: [value] } : value] as const);
    return {
        packageFolders: { [FOLDER]: {} },
        libraries: Object.fromEntries(entries.map(([key]) => [key, { type: 'package', path: key.toLowerCase() }])),
        targets: Object.fromEntries(targets.map(target => [target, Object.fromEntries(entries.map(([key, value]) =>
            [key, { type: 'package', compile: Object.fromEntries(value.compile.map(file => [file, {}])) }]))])),
    };
};

describe('staleCacheReason', () => {
    const before = cache(FOLDER.slice(0, -1), dll('Serilog', '4.0.0'), 'Serilog', 'Serilog/4.0.0');

    it('a cache that names every package of the assets file and no other is current', () => {
        expect(staleCacheReason(before.toString('utf8'), assets({ 'Serilog/4.0.0': 'lib/net8.0/Serilog.dll' }))).toBeUndefined();
    });

    it('install: a package compiled against is missing from the cache', () => {
        expect(staleCacheReason(before.toString('utf8'), assets({ 'Serilog/4.0.0': 'lib/net8.0/Serilog.dll', 'Newtonsoft.Json/13.0.3': 'lib/net6.0/Newtonsoft.Json.dll' })))
            .toBe('Newtonsoft.Json/13.0.3 is missing');
    });

    it('update: the cache names the old version', () => {
        expect(staleCacheReason(before.toString('utf8'), assets({ 'Serilog/4.1.0': 'lib/net8.0/Serilog.dll' }))).toBeDefined();
    });

    it('uninstall: the cache names a package the assets file no longer has', () => {
        expect(staleCacheReason(before.toString('utf8'), assets({}))).toBe('serilog/4.0.0 is not in the assets file');
    });

    it('a package with nothing to compile (`_._`), or compiled in only one of the frameworks, need not be in the cache', () => {
        const text = cache(FOLDER.slice(0, -1)).toString('utf8');
        expect(staleCacheReason(text, assets({ 'Meta/1.0.0': 'lib/net8.0/_._' }))).toBeUndefined();
        const multi = assets({ 'Serilog/4.0.0': 'lib/net8.0/Serilog.dll' }, ['net8.0', 'net9.0']);
        delete multi.targets!['net9.0']['Serilog/4.0.0'];
        expect(staleCacheReason(text, multi)).toBeUndefined();
    });

    it('Windows paths: backslashes and another case in the cache', () => {
        const windows: AssetsFile = { ...assets({ 'Serilog/4.0.0': 'lib/net8.0/Serilog.dll' }), packageFolders: { 'C:\\Users\\u\\.nuget\\packages\\': {} } };
        expect(staleCacheReason(cache('C:\\Users\\u\\.nuget\\packages\\serilog\\4.0.0\\lib\\net8.0\\Serilog.dll').toString('utf8'), windows)).toBeUndefined();
        expect(staleCacheReason(cache('C:\\Users\\u\\.nuget\\packages\\serilog\\3.0.0\\lib\\net8.0\\Serilog.dll').toString('utf8'), windows)).toBeDefined();
    });
});

describe('refreshStaleAssetsCaches', () => {
    let root: string;
    let project: string;
    let assetsPath: string;
    let cachePath: string;
    const at = (file: string, ms: number) => fs.utimesSync(file, ms / 1000, ms / 1000);
    const T = Date.parse('2026-12-30T12:00:00Z');

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-assets-'));
        project = path.join(root, 'App', 'App.csproj');
        assetsPath = path.join(root, 'App', 'obj', 'project.assets.json');
        cachePath = path.join(root, 'App', 'obj', 'Debug', 'net8.0', 'App.assets.cache');
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(project, '<Project />');
        // The restore wrote the new assets at T; the design-time build's cache (from the old assets) came 50 ms later
        fs.writeFileSync(assetsPath, JSON.stringify(assets({ 'Serilog/4.0.0': 'lib/net8.0/Serilog.dll', 'Newtonsoft.Json/13.0.3': 'lib/net6.0/Newtonsoft.Json.dll' })));
        fs.writeFileSync(cachePath, cache(FOLDER.slice(0, -1), dll('Serilog', '4.0.0')));
        at(assetsPath, T);
        at(cachePath, T + 50);
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it('touches the assets file when a newer cache was built from older packages', () => {
        expect(refreshStaleAssetsCaches([project], T - 3000)).toEqual([assetsPath]);
        expect(fs.statSync(assetsPath).mtimeMs).toBeGreaterThan(fs.statSync(cachePath).mtimeMs);
    });

    it('leaves a cache older than the assets file alone (the next build reads the assets file anyway)', () => {
        at(cachePath, T - 1000);
        expect(refreshStaleAssetsCaches([project], T - 3000)).toEqual([]);
        expect(fs.statSync(assetsPath).mtimeMs).toBe(T);
    });

    it('leaves a current cache alone (no reload of the project for nothing)', () => {
        fs.writeFileSync(cachePath, cache(FOLDER.slice(0, -1), dll('Serilog', '4.0.0'), dll('Newtonsoft.Json', '13.0.3')));
        at(cachePath, T + 50);
        expect(refreshStaleAssetsCaches([project], T - 3000)).toEqual([]);
    });

    it('leaves projects alone whose assets file the restore did not write (a no-op restore), and projects without one', () => {
        expect(refreshStaleAssetsCaches([project], T + 10000)).toEqual([]);
        expect(refreshStaleAssetsCaches([path.join(root, 'Other', 'Other.csproj')], T - 3000)).toEqual([]);
    });
});
