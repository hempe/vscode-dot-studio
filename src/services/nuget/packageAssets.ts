import * as fs from 'fs';
import * as path from 'path';
import { isNuGetOrgUrl, NuGetPackage, PackageSource } from '../../types/nuget';
import { normalizeVersion, Nuspec, parseNuspec } from './nuspec';
import { readZipEntries } from './nupkgZip';
import { onNuGetCachesInvalidated } from './nugetCaches';

/**
 * A package's icon and README, from the source the package was found on and never from another one (#200), as Visual Studio shows them:
 * nuget.org's packages from nuget.org (its flat container serves `/icon` and `/readme`); a package of another feed from what is on this
 * machine already (the global packages folder, where restore put it), the feed's own metadata (`iconUrl`) or the `.nupkg` the feed serves
 * (downloaded with the feed's credentials); a folder source's from its package file. A package no source has: from the global packages
 * folder only. No package id is sent to a source it did not come from.
 */

const NUGET_ORG_FLAT = 'https://api.nuget.org/v3-flatcontainer';
/** Icons larger than this are not shown (as for folder sources) */
const ICON_MAX = 512 * 1024;
const README_MAX = 1024 * 1024;
const NUSPEC_MAX = 1024 * 1024;
/** A package larger than this is not downloaded for its icon or README */
export const ASSET_PACKAGE_MAX = 32 * 1024 * 1024;

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };

export interface PackageAssetsDeps {
    /** The configured sources (NuGet's order) */
    sources(): Promise<PackageSource[]>;
    /** The package's details: from all sources (`sourceNames`, Package Source Mapping applied, says which have it), or from the one given */
    details(packageId: string, source?: PackageSource): Promise<NuGetPackage | null>;
    /** The `.nupkg` of the version from the feed's package content resource, with its credentials; undefined when it has none */
    download(source: PackageSource, packageId: string, version: string): Promise<Buffer | undefined>;
    /** The bytes at an address of the feed itself (its icon URL), with its credentials; undefined when it gives none */
    fetchFromSource(source: PackageSource, url: string, maxBytes: number): Promise<Buffer | undefined>;
    /** NuGet's global packages folder (`~/.nuget/packages`, `NUGET_PACKAGES`) */
    globalPackagesFolder(): string | undefined;
    /** The README of a version of a folder source's package */
    folderReadme(source: PackageSource, packageId: string, version: string): Promise<string | undefined>;
}

/** The source a package was found on: the one the page names (a search result's), else the first source that has it (the mapping allowing) */
export async function sourceOfPackage(packageId: string, sourceName: string | undefined, deps: PackageAssetsDeps): Promise<PackageSource | undefined> {
    const enabled = (await deps.sources()).filter(source => source.enabled);
    const named = sourceName ? enabled.find(source => source.name.toLowerCase() === sourceName.toLowerCase()) : undefined;
    if (named) {
        return named;
    }
    const details = await deps.details(packageId).catch(() => null);
    // sourceNames has Package Source Mapping applied (sourceName, the first that answered, does not)
    const names = details?.sourceNames ?? (details?.sourceName ? [details.sourceName] : []);
    return names.map(name => enabled.find(source => source.name === name)).find(source => !!source);
}

const isNuGetOrg = (source: PackageSource) => !source.isLocal && isNuGetOrgUrl(source.url);
const flatUrl = (packageId: string, version: string, file: 'icon' | 'readme') =>
    `${NUGET_ORG_FLAT}/${packageId.toLowerCase()}/${normalizeVersion(version).toLowerCase()}/${file}`;
const sameOrigin = (a: string, b: string) => {
    try {
        return new URL(a).origin === new URL(b).origin;
    } catch {
        return false;
    }
};
const nameInPackage = (entry: string) => {
    try {
        return decodeURIComponent(entry).replace(/\\/g, '/').toLowerCase();
    } catch {
        return entry.replace(/\\/g, '/').toLowerCase();
    }
};

/** An image's type by its first bytes (an icon URL's answer may not say); undefined when it is none of those an icon may be */
function imageType(bytes: Buffer): string | undefined {
    if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
    return undefined;
}

const iconData = (file: string, bytes: Buffer | undefined) => {
    const mime = MIME[path.extname(file).toLowerCase()] ?? (bytes && imageType(bytes));
    return bytes && mime ? `data:${mime};base64,${bytes.toString('base64')}` : undefined;
};
const readmeData = (text: string) => `data:text/markdown;charset=utf-8;base64,${Buffer.from(text, 'utf8').toString('base64')}`;
const httpUrl = (url: string | undefined) => url && /^https?:\/\//i.test(url) ? url : undefined;
/** An address the page loads: https, as its content security policy allows https and data: images only (an old `http://` icon address
 *  is asked over https, as browsers upgrade such images) */
const pageUrl = (url: string | undefined) => httpUrl(url)?.replace(/^http:\/\//i, 'https://');

/** What a package has, read from its nuspec and files: the icon (data: URL, or the old `<iconUrl>`) and the README */
interface Assets {
    icon?: string;
    readme?: string;
}

function assetsOf(spec: Nuspec | undefined, read: (file: string, maxBytes: number) => Buffer | undefined): Assets {
    if (!spec) {
        return {};
    }
    const icon = spec.icon ? iconData(spec.icon, read(spec.icon, ICON_MAX)) : undefined;
    const readme = spec.readme ? read(spec.readme, README_MAX)?.toString('utf8') : undefined;
    return { icon: icon ?? pageUrl(spec.iconUrl), readme };
}

/** The package as restore extracted it into the global packages folder (`<id>/<version>/<id>.nuspec` and its files); undefined when it
 *  is not there. A package found there is the package: what it lacks (no icon, no README) no feed has either */
function fromGlobalFolder(packageId: string, version: string, deps: PackageAssetsDeps): Assets | undefined {
    const root = deps.globalPackagesFolder();
    if (!root) {
        return undefined;
    }
    const dir = path.join(root, packageId.toLowerCase(), normalizeVersion(version).toLowerCase());
    const readFile = (file: string, maxBytes: number) => {
        try {
            const full = path.resolve(dir, file);
            // A path in the nuspec stays inside the package's folder
            if (!full.startsWith(path.resolve(dir) + path.sep) || fs.statSync(full).size > maxBytes) {
                return undefined;
            }
            return fs.readFileSync(full);
        } catch {
            return undefined;
        }
    };
    const nuspec = readFile(`${packageId.toLowerCase()}.nuspec`, NUSPEC_MAX);
    return nuspec ? assetsOf(parseNuspec(nuspec.toString('utf8')), readFile) : undefined;
}

/** The icon and README of the package as the feed serves it, read once per feed, id and version (both come from one download) */
const fromPackage = new Map<string, Promise<Assets>>();
const FROM_PACKAGE_MAX = 500;

function fromFeedPackage(source: PackageSource, packageId: string, version: string, deps: PackageAssetsDeps): Promise<Assets> {
    const key = JSON.stringify([source.url, packageId.toLowerCase(), normalizeVersion(version).toLowerCase()]);
    let assets = fromPackage.get(key);
    if (!assets) {
        assets = deps.download(source, packageId, version).then(nupkg => {
            if (!nupkg) {
                return {};
            }
            const [nuspec] = readZipEntries(nupkg, name => /^[^/\\]+\.nuspec$/i.test(name), NUSPEC_MAX).values();
            const spec = nuspec ? parseNuspec(nuspec.toString('utf8')) : undefined;
            return assetsOf(spec, (file, maxBytes) => {
                const [bytes] = readZipEntries(nupkg, name => nameInPackage(name) === file.toLowerCase(), maxBytes).values();
                return bytes;
            });
        });
        // A failed download is asked again next time
        assets.catch(() => fromPackage.delete(key));
        if (fromPackage.size >= FROM_PACKAGE_MAX) {
            fromPackage.delete(fromPackage.keys().next().value!);
        }
        fromPackage.set(key, assets);
    }
    return assets;
}

/** Forgets the icons and READMEs read from feeds' packages (Refresh, a source changed) */
export function clearPackageAssets(): void {
    fromPackage.clear();
}
onNuGetCachesInvalidated(clearPackageAssets);

/** The icon the list shows for the package version: an address or a `data:` URL; null when its source has none */
export async function packageIcon(packageId: string, version: string, sourceName: string | undefined, deps: PackageAssetsDeps): Promise<string | null> {
    const source = await sourceOfPackage(packageId, sourceName, deps);
    if (source && isNuGetOrg(source)) {
        return flatUrl(packageId, version, 'icon');
    }
    const local = fromGlobalFolder(packageId, version, deps);
    if (local || !source) {
        return local?.icon ?? null;
    }
    const details = await deps.details(packageId, source).catch(() => null);
    const iconUrl = httpUrl(details?.iconUrl);
    if (source.isLocal) {
        // A folder source's details carry the package's own icon
        return details?.iconUrl || null;
    }
    if (iconUrl) {
        if (!sameOrigin(iconUrl, source.url)) {
            // The package's own address for its icon (the old `<iconUrl>`), as Visual Studio shows it
            return pageUrl(iconUrl)!;
        }
        // The feed's address (Azure Artifacts and others serve it): with the feed's credentials, which the page does not have
        const bytes = await deps.fetchFromSource(source, iconUrl, ICON_MAX).catch(() => undefined);
        const data = bytes && imageType(bytes) ? `data:${imageType(bytes)};base64,${bytes.toString('base64')}` : undefined;
        if (data) {
            return data;
        }
    }
    return (await fromFeedPackage(source, packageId, version, deps).catch(() => ({} as Assets))).icon ?? null;
}

/** The README of the package version: nuget.org's address or a `data:` URL of its text; null when its source has none */
export async function packageReadme(packageId: string, version: string, sourceName: string | undefined, deps: PackageAssetsDeps): Promise<string | null> {
    const source = await sourceOfPackage(packageId, sourceName, deps);
    if (source && isNuGetOrg(source)) {
        return flatUrl(packageId, version, 'readme');
    }
    const local = fromGlobalFolder(packageId, version, deps);
    if (local || !source) {
        return local?.readme !== undefined ? readmeData(local.readme) : null;
    }
    const readme = source.isLocal
        ? await deps.folderReadme(source, packageId, version).catch(() => undefined)
        : (await fromFeedPackage(source, packageId, version, deps).catch(() => ({} as Assets))).readme;
    return readme !== undefined ? readmeData(readme) : null;
}
