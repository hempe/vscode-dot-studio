import * as fs from 'fs';
import * as path from 'path';
import { NuGetPackage, PackageSearchOptions } from '../../types/nuget';
import { VersionUtils } from '../shared/versionUtils';
import { normalizeVersion, Nuspec, parseNuspec } from './nuspec';
import { readZipFileEntries } from './nupkgZip';

export { localSourcePath } from './localSourcePath';

/**
 * A local folder (or UNC share) as a package source, as Visual Studio reads one: the `.nupkg` files of the flat layout (`*.nupkg` in the
 * folder, and `<id>/<id>.<version>.nupkg`) or of the hierarchical layout `nuget add` creates (`<id>/<version>/<id>.<version>.nupkg`). Id, version and metadata come from each package's nuspec, not from the file names.
 */

/** A package file of a folder source */
export interface FolderPackage {
    readonly id: string;
    readonly version: string;
    readonly file: string;
    readonly spec: Nuspec;
}

/** How long the list of a folder's files is shared (the manager asks for every installed package in turn) */
const LISTING_MS = 3000;
/** Icons larger than this are not shown */
const ICON_MAX = 512 * 1024;
const README_MAX = 1024 * 1024;
const NUSPEC_MAX = 1024 * 1024;
/** Packages read at once */
const PARALLEL = 8;

/** Per package file: its nuspec (and icon, once asked for), valid while the file's time and size stay the same */
const packages = new Map<string, { mtimeMs: number; size: number; spec: Nuspec | undefined; icon?: Promise<string> }>();
const listings = new Map<string, { at: number; request: Promise<FolderPackage[]> }>();

/** Drops what was read of the folders (Refresh); `keepPackages`: only the folders' file lists, the packages are read again only when changed */
export function clearFolderCaches(options: { keepPackages?: boolean } = {}): void {
    listings.clear();
    if (!options.keepPackages) {
        packages.clear();
    }
}

const isPackageFile = (name: string) => /\.nupkg$/i.test(name) && !/\.symbols\.nupkg$/i.test(name);

async function entries(dir: string): Promise<fs.Dirent[]> {
    try {
        return await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
        return [];
    }
}

/**
 * The `.nupkg` files of the folder, as NuGet's restore reads them: a folder with `.nupkg` files directly in it is a flat feed (those and
 * the ones in `<id>/` folders); otherwise it is the hierarchical `<id>/<version>/` one. NuGet does not mix them: in a flat feed a package
 * in `<id>/<version>/` is not found by restore, so it is not listed here either.
 */
async function packageFiles(dir: string): Promise<string[]> {
    const root = await entries(dir);
    const folders = root.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => path.join(dir, entry.name));
    const files = (folder: string, found: fs.Dirent[]) => found.filter(entry => entry.isFile() && isPackageFile(entry.name)).map(entry => path.join(folder, entry.name));
    const flat = files(dir, root);
    const below = await Promise.all(folders.map(async folder => ({ folder, found: await entries(folder) })));
    const byId = below.flatMap(({ folder, found }) => files(folder, found));
    if (flat.length > 0) {
        return [...flat, ...byId];
    }
    const versions = below.flatMap(({ folder, found }) => found.filter(entry => entry.isDirectory()).map(entry => path.join(folder, entry.name)));
    // A package of the hierarchical layout counts, as for NuGet, once its `.nupkg.sha512` is there (`nuget add` writes it last)
    const hierarchical = (await Promise.all(versions.map(async folder => {
        const found = await entries(folder);
        const hashes = new Set(found.filter(entry => entry.isFile()).map(entry => entry.name.toLowerCase()));
        return files(folder, found).filter(file => hashes.has(`${path.basename(file).toLowerCase()}.sha512`));
    }))).flat();
    // Like NuGet: the hierarchical layout when it has packages, otherwise the <id>/ folders of a flat one
    return hierarchical.length > 0 ? hierarchical : byId;
}

const nameInPackage = (entry: string) => {
    try {
        return decodeURIComponent(entry).replace(/\\/g, '/').toLowerCase();
    } catch {
        return entry.replace(/\\/g, '/').toLowerCase();
    }
};

async function readPackage(file: string): Promise<FolderPackage | undefined> {
    let stat: fs.Stats;
    try {
        stat = await fs.promises.stat(file);
    } catch {
        return undefined;
    }
    let cached = packages.get(file);
    if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
        const found = await readZipFileEntries(file, name => !name.includes('/') && /\.nuspec$/i.test(name), NUSPEC_MAX);
        const [xml] = found.values();
        cached = { mtimeMs: stat.mtimeMs, size: stat.size, spec: xml ? parseNuspec(xml.toString('utf8')) : undefined };
        packages.set(file, cached);
    }
    return cached.spec ? { id: cached.spec.id, version: cached.spec.version, file, spec: cached.spec } : undefined;
}

/** The packages of a folder source (none when it does not exist); each file's nuspec is read once while the file stays the same */
export function folderPackages(dir: string): Promise<FolderPackage[]> {
    const key = path.resolve(dir);
    const listed = listings.get(key);
    if (listed && Date.now() - listed.at < LISTING_MS) {
        return listed.request;
    }
    const request = (async () => {
        const files = await packageFiles(key);
        const read: (FolderPackage | undefined)[] = [];
        for (let i = 0; i < files.length; i += PARALLEL) {
            read.push(...await Promise.all(files.slice(i, i + PARALLEL).map(readPackage)));
        }
        return read.filter((pkg): pkg is FolderPackage => !!pkg);
    })();
    listings.set(key, { at: Date.now(), request });
    return request;
}

/** The versions of each package id (case-insensitive), newest first, one file per version */
function byId(list: readonly FolderPackage[]): FolderPackage[][] {
    const groups = new Map<string, Map<string, FolderPackage>>();
    for (const pkg of list) {
        const versions = groups.get(pkg.id.toLowerCase()) ?? new Map<string, FolderPackage>();
        if (!versions.has(pkg.version.toLowerCase())) {
            versions.set(pkg.version.toLowerCase(), pkg);
        }
        groups.set(pkg.id.toLowerCase(), versions);
    }
    return [...groups.values()].map(versions => [...versions.values()].sort((a, b) => VersionUtils.compare(a.version, b.version)));
}

/** The version a list shows: the newest stable one, or the newest prerelease when there is none */
const shown = (versions: readonly FolderPackage[]) => versions.find(pkg => !VersionUtils.isPrerelease(pkg.version)) ?? versions[0];

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };

/** The package's own icon (`<icon>`) as a `data:` URL, the old `<iconUrl>`, or '' */
function iconOf(pkg: FolderPackage): Promise<string> {
    const cached = packages.get(pkg.file);
    if (cached?.icon) {
        return cached.icon;
    }
    const icon = pkg.spec.icon;
    const mime = icon && MIME[path.extname(icon).toLowerCase()];
    const request = !icon || !mime ? Promise.resolve(pkg.spec.iconUrl ?? '')
        : readZipFileEntries(pkg.file, name => nameInPackage(name) === icon.toLowerCase(), ICON_MAX)
            .then(found => {
                const [bytes] = found.values();
                return bytes ? `data:${mime};base64,${bytes.toString('base64')}` : '';
            });
    if (cached) {
        cached.icon = request;
    }
    return request;
}

async function toPackage(versions: readonly FolderPackage[]): Promise<NuGetPackage> {
    const latest = shown(versions);
    const spec = latest.spec;
    return {
        id: spec.id,
        currentVersion: latest.version,
        description: spec.description ?? '',
        authors: spec.authors,
        projectUrl: spec.projectUrl ?? '',
        licenseUrl: spec.licenseUrl ?? '',
        iconUrl: await iconOf(latest),
        tags: spec.tags,
        totalDownloads: 0,
        versions: versions.map(pkg => pkg.version),
        dependencies: Object.fromEntries(versions.map(pkg => [pkg.version, pkg.spec.dependencies])),
        folderSource: true,
    };
}

/**
 * Searches a folder source like Visual Studio: packages with any of the query's words in their id, title, description or tags (all
 * packages for an empty query), those whose id matches first, then by id; one result per package with all its versions
 */
export async function searchFolder(dir: string, options: Pick<PackageSearchOptions, 'query' | 'skip' | 'take' | 'packageType'>): Promise<NuGetPackage[]> {
    const terms = options.query.toLowerCase().split(/\s+/).filter(Boolean);
    const ranked = byId(await folderPackages(dir))
        .filter(versions => !options.packageType || versions.some(pkg => pkg.spec.packageTypes.some(type => type.toLowerCase() === options.packageType!.toLowerCase())))
        .map(versions => {
            const spec = shown(versions).spec;
            const id = spec.id.toLowerCase();
            const text = [spec.title, spec.description, ...spec.tags].join(' ').toLowerCase();
            const rank = terms.length === 0 || terms.some(term => id.includes(term)) ? 0 : terms.some(term => text.includes(term)) ? 1 : -1;
            return { versions, rank, id };
        })
        .filter(found => found.rank >= 0)
        .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
    const skip = options.skip ?? 0;
    return Promise.all(ranked.slice(skip, skip + (options.take ?? 20)).map(found => toPackage(found.versions)));
}

/** The details of a package in a folder source (versions newest first, the newest stable version's metadata), or null */
export async function folderPackageDetails(dir: string, packageId: string): Promise<NuGetPackage | null> {
    const versions = byId(await folderPackages(dir)).find(group => group[0].id.toLowerCase() === packageId.toLowerCase());
    return versions ? toPackage(versions) : null;
}

/** The README a package version of a folder source has (`<readme>` in its nuspec), or undefined */
export async function folderReadme(dir: string, packageId: string, version: string): Promise<string | undefined> {
    const wanted = normalizeVersion(version).toLowerCase();
    const pkg = (await folderPackages(dir)).find(found => found.id.toLowerCase() === packageId.toLowerCase() && found.version.toLowerCase() === wanted);
    const readme = pkg?.spec.readme?.toLowerCase();
    if (!pkg || !readme) {
        return undefined;
    }
    const [bytes] = (await readZipFileEntries(pkg.file, name => nameInPackage(name) === readme, README_MAX)).values();
    return bytes?.toString('utf8');
}
