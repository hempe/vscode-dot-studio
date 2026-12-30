import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';

const log = logger('StaleAssetsCache');

/**
 * The SDK's package assets cache (`obj/<configuration>/<framework>/<project>.assets.cache`, written by `ResolvePackageAssets`) is
 * reused while it is newer than `obj/project.assets.json` and was made for the same settings (the project's package references are
 * among them). The NuGet manager writes the project file (or Directory.Packages.props) first and restores after: the C# server sees
 * the file change and runs a design-time build of the new project file. When that build reads the old assets file just before our
 * restore writes the new one, and writes its cache just after, the cache holds the old packages and is newer than the new assets:
 * every later build (and the server) uses it, and the package just installed is missing (CS0246); after an update the old version is
 * compiled against, after an uninstall the removed package stays. Touching the assets file makes the SDK build the cache again.
 *
 * `dotnet build --no-incremental` and `dotnet restore --force` do not help. See docs/superpowers/upstream/sdk-stale-assets-cache.md.
 */

/** `project.assets.json` as far as the check reads it */
export interface AssetsFile {
    packageFolders?: Record<string, unknown>;
    libraries?: Record<string, { type?: string; path?: string }>;
    targets?: Record<string, Record<string, { type?: string; compile?: Record<string, unknown> }>>;
}

const normalize = (text: string) => text.replace(/\\/g, '/').toLowerCase();
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Why the cache's content does not match the assets file, or undefined when it does. The cache stores the full paths of the
 * package files it resolved (`<package folder>/<id>/<version>/lib/...`): a package the assets file compiles against in every
 * framework must be named there, and every package named there must be in the assets file. A wrong answer costs little: a
 * cache taken for stale is built again by the next build.
 */
export function staleCacheReason(cacheText: string, assets: AssetsFile): string | undefined {
    const text = normalize(cacheText);
    const libraries = Object.entries(assets.libraries ?? {}).filter(([, library]) => library.type === 'package' && library.path);
    const known = new Set(libraries.map(([, library]) => normalize(library.path!)));
    const targets = Object.values(assets.targets ?? {});
    for (const [key, library] of libraries) {
        const compiled = targets.length > 0 && targets.every(target => Object.keys(target[key]?.compile ?? {}).some(file => !file.endsWith('_._')));
        if (compiled && !text.includes(`/${normalize(library.path!)}/`)) {
            return `${key} is missing`;
        }
    }
    for (const folder of Object.keys(assets.packageFolders ?? {})) {
        const prefix = normalize(folder).replace(/\/+$/, '');
        // `<folder>/<id>/<version>/`: a path segment ends at a slash or at a byte outside text (the length of the next string)
        const pattern = new RegExp(`${escapeRegExp(prefix)}/([^/\\x00-\\x1f]+)/([^/\\x00-\\x1f]+)/`, 'g');
        for (const match of text.matchAll(pattern)) {
            if (!known.has(`${match[1]}/${match[2]}`)) {
                return `${match[1]}/${match[2]} is not in the assets file`;
            }
        }
    }
    return undefined;
}

/** The `*.assets.cache` files below `obj` (`<configuration>/<framework>[/<runtime>]`) */
function assetsCaches(objDir: string, depth = 4): string[] {
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(objDir, { withFileTypes: true });
    } catch {
        return [];
    }
    return entries.flatMap(entry => entry.isDirectory()
        ? (depth > 1 ? assetsCaches(path.join(objDir, entry.name), depth - 1) : [])
        : entry.name.endsWith('.assets.cache') ? [path.join(objDir, entry.name)] : []);
}

const mtime = (file: string) => {
    try {
        return fs.statSync(file).mtimeMs;
    } catch {
        return undefined;
    }
};

/**
 * Touches `obj/project.assets.json` of each project whose assets file a restore wrote since `since` (ms) and that has a cache newer
 * than it built from other packages. Returns the assets files touched. Projects with another `BaseIntermediateOutputPath` are left
 * alone (their `obj` is elsewhere).
 */
export function refreshStaleAssetsCaches(projectPaths: readonly string[], since: number): string[] {
    const touched: string[] = [];
    for (const projectPath of new Set(projectPaths)) {
        const objDir = path.join(path.dirname(projectPath), 'obj');
        const assetsPath = path.join(objDir, 'project.assets.json');
        const assetsTime = mtime(assetsPath);
        // Not written by this restore (a no-op leaves it alone): no design-time build can have raced it. 2 s for coarse file times
        if (assetsTime === undefined || assetsTime < since - 2000) {
            continue;
        }
        const newer = assetsCaches(objDir).filter(cache => (mtime(cache) ?? 0) > assetsTime);
        if (newer.length === 0) {
            continue;
        }
        let assets: AssetsFile;
        try {
            assets = JSON.parse(fs.readFileSync(assetsPath, 'utf8')) as AssetsFile;
        } catch {
            continue;
        }
        for (const cache of newer) {
            let reason: string | undefined;
            try {
                reason = staleCacheReason(fs.readFileSync(cache).toString('utf8'), assets);
            } catch {
                continue;
            }
            if (reason) {
                log.info(`${cache} was written from older packages than ${assetsPath} (${reason}): the assets file is touched so that the next build reads it`);
                try {
                    // Later than every cache, also one written in this millisecond or with a clock ahead (a network share)
                    const time = new Date(Math.max(Date.now(), ...newer.map(file => Math.ceil(mtime(file) ?? 0) + 1)));
                    fs.utimesSync(assetsPath, time, time);
                    touched.push(assetsPath);
                } catch (error) {
                    log.warn(`Could not touch ${assetsPath}:`, error);
                }
                break;
            }
        }
    }
    return touched;
}

/**
 * After a restore that started at `since`: checks the projects now and once more after `laterMs` (the C# server's design-time build
 * may still be writing its cache when the restore ends)
 */
export function guardAssetsCaches(projectPaths: readonly string[], since: number, laterMs = 5000): void {
    if (projectPaths.length === 0) {
        return;
    }
    refreshStaleAssetsCaches(projectPaths, since);
    setTimeout(() => refreshStaleAssetsCaches(projectPaths, since), laterMs).unref?.();
}
