import { UnreachableWarnings } from './unreachableWarnings';
import { logger } from '../../core/logger';
import { NuGetPackage, PackageDependency, PackageSearchOptions, PackageSource, upgradeNuGetOrgUrl } from '../../types/nuget';
import { VersionUtils } from '../shared/versionUtils';
import { pickRegistrationUrl } from './httpBody';
import { httpGet } from './httpGet';
import { PersistentCache } from '../../core/persistentCache';
import { BackgroundRefreshQueue } from '../../core/backgroundRefreshQueue';
import * as path from 'path';
import { privateTempDir } from '../../core/privateTemp';
import { extensionStoragePath } from '../../core/extensionStorage';
import { reportRejectedCredentials } from './feedAuth';
import { NuGetCredentialManager } from './nugetCredentialManager';
import type { CatalogVersion } from './vulnerabilityFix';

import { errorReason } from '../../core/errorReason';
import { LookupCache } from './lookupCache';
import { cacheGeneration, onNuGetCachesInvalidated } from './nugetCaches';
import { clearFolderCaches, folderPackageDetails, localSourcePath } from './localFolderSource';
import { SourceDownError, sourceHealth } from './sourceHealth';

const log = logger('NuGetV3Service');

/** The dependencies of a registration catalog entry, every target framework's group in turn */
function dependenciesOf(entry: { dependencyGroups?: { dependencies?: { id?: string; range?: string }[] }[] }): PackageDependency[] {
    return (entry.dependencyGroups ?? []).flatMap(group => (group.dependencies ?? [])
        .filter(dependency => dependency.id)
        .map(dependency => ({ id: dependency.id!, range: dependency.range ?? '' })));
}

/** A source that gave no package, and why: `not found` (404), `status 401`, a network error */
export interface SourceFailure {
    source: string;
    reason: string;
}

/** The answer of a package details lookup: the package, or null with the reasons instead of only null */
export interface PackageDetailsLookup {
    package: NuGetPackage | null;
    /** Each source that was asked and gave no package, with why */
    failures: SourceFailure[];
    /** Set when there is no package because sources failed or there was no source to ask: the one line that says so (such an answer is not kept) */
    error?: string;
}

/** The parts of a V3 service index (`index.json`) the client reads */
export interface ServiceIndex {
    resources?: { '@id'?: string; '@type'?: string }[];
}

/**
 * Service for interacting with NuGet V3 API feeds
 * Handles modern NuGet feeds including nuget.org and Azure DevOps Artifacts
 */
/** Network failures are warned once a session, not once per package */
const unreachable = new UnreachableWarnings();

const health = sourceHealth;
// Refresh asks every source again
onNuGetCachesInvalidated(() => health.clear());

export class NuGetV3Service {
    /** The sources that failed lately (by service index URL): one that is down fails the next lookups at once; Refresh forgets them */
    static readonly health = health;

    // In-memory cache (existing)
    private static requestCache: Map<string, { timestamp: number, promise: Promise<{ body: string, statusCode: number }> }> = new Map();

    // Persistent cache
    private static persistentCache: PersistentCache<{ body: string, statusCode: number }> | null = null;

    // Background refresh queue
    private static refreshQueue = new BackgroundRefreshQueue(async (url: string, accessToken?: string) => {
        const generation = cacheGeneration();
        const data = await this._makeHttpRequest(url, accessToken);
        // Only a good answer replaces the cached one, and not one that was asked for before the caches were cleared
        if (data && data.statusCode === 200 && generation === cacheGeneration()) {
            // Update both caches, under the key the readers use (with the token: a private feed's entry is keyed by it)
            const cacheKey = this.getCacheKey(url, accessToken);
            this.requestCache.set(cacheKey, {
                timestamp: Date.now(),
                promise: Promise.resolve(data)
            });
            await this.persistentCache?.set(cacheKey, data, url);

            // Notify UI (simplified, no rate limiting needed since queue handles timing)
            this.notifyUI(url);
        }
        return data;
    });

    // UI notification callbacks
    private static uiNotificationCallbacks: Array<(url: string) => void> = [];

    /**
     * Initialize the caching system
     */
    static initializeCache(storagePath = extensionStoragePath()): void {
        if (this.persistentCache) return; // Already initialized

        // The extension's own storage folder (activate() sets it, core/extensionStorage.ts); the shared temp folder only without one
        // (tests), and there this user's private folder: the cache holds responses of private feeds and must not be readable
        // or writable by other users
        const cacheDir = storagePath ? path.join(storagePath, 'nuget-requests') : privateTempDir('cache', 'nuget-requests');

        this.persistentCache = new PersistentCache(cacheDir, {
            maxAge: 24 * 60 * 60 * 1000, // older entries are never used; entries older than 5 minutes are refreshed in the background
            maxEntries: 5000
        });

        log.debug(`Initialized caching system with directory: ${cacheDir}`);
    }

    /** This client's part of `invalidateNuGetCaches()`: the requests (memory and disk); the details and indexes are LookupCaches */
    static async clearRequests(): Promise<void> {
        this.requestCache.clear();
        this.initializeCache();
        await this.persistentCache?.clear();
    }

    private static notifyUI(url: string): void {
        this.uiNotificationCallbacks.forEach(callback => {
            try {
                callback(url);
            } catch (error) {
                log.warn('Error in UI notification callback:', error);
            }
        });
    }

    private static getCacheKey(url: string, accessToken?: string): string {
        return `${url}|${accessToken || ''}`;
    }

    /**
     * Search packages using NuGet V3 API
     */
    static async searchPackages(
        sourceUrl: string,
        options: PackageSearchOptions,
        accessToken?: string
    ): Promise<NuGetPackage[]> {
        try {
            log.debug(`Searching NuGet V3 feed: ${sourceUrl}`);

            // Get service index to find search endpoint
            const serviceIndex = await this.fetchServiceIndex(sourceUrl, accessToken);
            const searchServiceUrl = this.findSearchService(serviceIndex);

            if (!searchServiceUrl) {
                log.warn('No search service found in V3 service index');
                return [];
            }

            // Build search URL with parameters
            const searchUrl = this.buildSearchUrl(searchServiceUrl, options);
            log.debug(`V3 API search URL: ${searchUrl}`);

            // Make authenticated request
            // One search that got no answer is a lookup: the source counts as down only after more in a row (#209)
            const response = await this.makeRequest(searchUrl, accessToken).catch(error => {
                this.health.failed(sourceUrl, errorReason(error), { lookup: true });
                throw error;
            });
            if (response.statusCode !== 200) {
                this.health.failed(sourceUrl, `status ${response.statusCode}`);
                throw new Error(`Search request failed with status code: ${response.statusCode}`);
            }

            const searchResults = JSON.parse(response.body);

            const packages = this.parseSearchResults(searchResults);
            return packages;

        } catch (error) {
            log.error('NuGet V3 search failed:', error);
            throw error;
        }
    }

    /**
     * The `.nupkg` of a package version from a source's package content resource (`PackageBaseAddress/3.0.0`), or undefined
     * when the source has none or does not have the version. Not cached: read once for what is shown (a tool's commands).
     */
    static async downloadPackage(sourceUrl: string, packageId: string, version: string, accessToken?: string, maxBytes = 100 * 1024 * 1024): Promise<Buffer | undefined> {
        const serviceIndex = await this.fetchServiceIndex(upgradeNuGetOrgUrl(sourceUrl), accessToken);
        const base: string | undefined = (serviceIndex?.resources ?? []).find((resource: { '@type'?: string }) => resource['@type'] === 'PackageBaseAddress/3.0.0')?.['@id'];
        if (!base) {
            return undefined;
        }
        const id = packageId.toLowerCase();
        const lowerVersion = version.toLowerCase();
        return this.fetchBytes(`${base.replace(/\/?$/, '/')}${id}/${lowerVersion}/${id}.${lowerVersion}.nupkg`, accessToken, maxBytes);
    }

    /** The bytes at an address of a feed (its package content, an icon it serves), with its credentials; undefined unless it answers 200 */
    static async fetchBytes(url: string, accessToken?: string, maxBytes = 100 * 1024 * 1024): Promise<Buffer | undefined> {
        const result = await this.getBytes(url, accessToken, maxBytes);
        return result.statusCode === 200 ? result.bytes : undefined;
    }

    private static async getBytes(url: string, accessToken: string | undefined, maxBytes: number): Promise<{ statusCode: number; bytes?: Buffer }> {
        const result = await this.getBytesOnce(url, accessToken, maxBytes);
        if (result.statusCode !== 401 && result.statusCode !== 403) {
            return result;
        }
        const retryToken = await NuGetCredentialManager.tokenAfterRejection(url, accessToken);
        return retryToken && retryToken !== accessToken ? this.getBytesOnce(url, retryToken, maxBytes) : result;
    }

    private static getBytesOnce(url: string, accessToken: string | undefined, maxBytes: number): Promise<{ statusCode: number; bytes?: Buffer }> {
        const headers: Record<string, string> = { 'User-Agent': 'DotNet-Extension-VSCode/1.0' };
        if (accessToken) {
            headers['Authorization'] = `Basic ${accessToken}`;
        }
        return httpGet(url, { headers, raw: true, maxBytes });
    }

    /** The details by package id and the sources asked: found for 10 minutes; an answer with an error is not kept */
    private static packageCache = new LookupCache<PackageDetailsLookup>(undefined, { foundMs: 10 * 60 * 1000, failedMs: 0, failed: result => !result || !!result.error });
    /** How long the details wait for the sources before the first that has the package, before they come without them */
    private static readonly SOURCE_GRACE_MS = 500;
    private static readonly lateSourceListeners = new Set<(packageId: string) => void>();

    /** Called with the package id when a source that answered after the details were given has the package too; returns the unsubscribe */
    static onLateSources(listener: (packageId: string) => void): () => void {
        this.lateSourceListeners.add(listener);
        return () => { this.lateSourceListeners.delete(listener); };
    }

    /** Get package details including all versions; null when no source has it or the sources failed (`lookupPackageDetails` says why) */
    static async getPackageDetails(packageId: string, packageSource: PackageSource[]): Promise<NuGetPackage | null> {
        return (await this.lookupPackageDetails(packageId, packageSource)).package;
    }

    /** The package details with each source that gave none and why */
    static lookupPackageDetails(packageId: string, packageSource: PackageSource[]): Promise<PackageDetailsLookup> {
        // Package ids are case-insensitive; the answer depends on the sources asked and their order (the first that has the
        // package gives the details), so a lookup with other sources (another nuget.config, one feed only) is its own entry (#100)
        const cacheKey = JSON.stringify([packageId.toLowerCase(), ...packageSource.map(source => [source.name, source.url, source.enabled, !!source.isLocal])]);
        // A source that answers after the details came adds its name to the cached details (while the cache still holds this lookup),
        // and the open managers are told: the Package source of Installed shows that feed's versions without a Refresh
        // (late answers come after `asked` is set: the lookup waits for all sources before it calls back)
        const asked: Promise<PackageDetailsLookup | null> = this.packageCache.get(cacheKey, () => this._getPackageDetails(packageId, packageSource, complete => {
            if (this.packageCache.replace(cacheKey, asked, complete)) {
                for (const listener of [...this.lateSourceListeners]) listener(packageId);
            }
        }).then(result => {
            if (result.error) {
                // Every source failed: the one line that says so; for unreachable sources once a session, not once per package (#12)
                const reason = result.failures.map(failure => `${failure.source}: ${failure.reason}`).join('; ');
                if (unreachable.shouldWarn(reason)) {
                    log.warn(unreachable.isNetworkFailure(reason) ? `Package sources cannot be reached (${reason}); further packages are not reported` : result.error);
                } else {
                    log.debug(result.error);
                }
            }
            return result;
        }));
        return asked.then(result => result ?? { package: null, failures: [], error: `No package details for ${packageId}` });
    }

    private static async _getPackageDetails(
        packageId: string,
        packageSources: PackageSource[],
        onLateSources: (complete: PackageDetailsLookup) => void,
    ): Promise<PackageDetailsLookup> {

        // What each source answered: one line when none of them had the package (a private feed saying 404 for a public package
        // is the normal case, a source that cannot be reached is not). Every source is asked at once, since the feed filter of
        // Updates and Consolidate shows a package under each source that has it (#11); but the details do not wait for all of
        // them: a feed that cannot be reached (VPN off) takes three tries and their waits, and the hover, the outdated underline
        // and version completion would wait with it. They come from the first source in order that has the package, once the
        // sources before it have answered or a short wait has passed; a source that answers later joins `sourceNames` in the cache
        const outcomeOf = new Map<PackageSource, string>();
        const answers: (NuGetPackage | null | undefined)[] = packageSources.map(() => undefined);
        const asked = packageSources.map((packageSource, i) =>
            this.getDetailsFromSource(packageId, packageSource, outcomeOf).then(details => { answers[i] = details; }, () => { answers[i] = null; }));
        const all = Promise.all(asked);
        const failures = (): SourceFailure[] => packageSources.filter(packageSource => outcomeOf.has(packageSource))
            .map(packageSource => ({ source: packageSource.name, reason: outcomeOf.get(packageSource)! }));
        const withNames = (): NuGetPackage | null => {
            const found = packageSources.map((packageSource, i) => ({ packageSource, details: answers[i] })).filter(answer => !!answer.details);
            return found.length === 0 ? null
                : {
                    ...found[0].details!, sourceName: found[0].packageSource.name, sourceNames: found.map(answer => answer.packageSource.name),
                    // The Package source of Installed shows the versions of the chosen feed
                    sourceVersions: Object.fromEntries(found.map(answer => [answer.packageSource.name, answer.details!.versions ?? []])),
                };
        };
        // The first source with the package, when every source before it has answered
        const settled = () => {
            for (const answer of answers) {
                if (answer === undefined) return false;
                if (answer) return true;
            }
            return true;
        };
        await new Promise<void>(resolve => {
            let grace: ReturnType<typeof setTimeout> | undefined;
            const check = () => {
                if (settled()) { clearTimeout(grace); resolve(); return; }
                if (!grace && answers.some(answer => !!answer)) grace = setTimeout(resolve, NuGetV3Service.SOURCE_GRACE_MS);
            };
            asked.forEach(answer => void answer.then(check));
            // No source to ask (a nuget.config with <clear/> and no <add>): no answer would ever call check
            check();
        });
        const early = withNames();
        if (early) {
            if (answers.some(answer => answer === undefined)) {
                void all.then(() => {
                    const complete = withNames();
                    // Only a source that has the package changes anything
                    if ((complete?.sourceNames?.length ?? 0) > (early.sourceNames?.length ?? 0)) onLateSources({ package: complete, failures: failures() });
                });
            }
            return { package: early, failures: failures() };
        }
        const outcomes = failures().map(failure => `${failure.source}: ${failure.reason}`);
        if (outcomes.length === 0 && packageSources.some(packageSource => packageSource.enabled && !packageSource.isLocal)) {
            return { package: null, failures: [] };
        }

        return { package: null, failures: failures(), error: `No package details for ${packageId} (${outcomes.join('; ') || 'no source to ask'})` };
    }

    /** The package from one source: null when the source does not have it (or no answer, then `outcomeOf` says why) */
    private static async getDetailsFromSource(packageId: string, packageSource: PackageSource, outcomeOf: Map<PackageSource, string>): Promise<NuGetPackage | null> {
        {
            if (!packageSource.enabled) return null;
            if (packageSource.isLocal) {
                // A folder of packages: the nuspecs of its files, read from disk (no registration service, no retries)
                const details = await folderPackageDetails(localSourcePath(packageSource.url) ?? packageSource.url, packageId);
                if (!details) outcomeOf.set(packageSource, 'not found');
                return details;
            }
            const accessToken = await NuGetCredentialManager.getSourceToken(packageSource);
            let outcome = 'no answer';

            for (let i = 0; i < 3; i++) {
                try {
                    const sourceUrl = upgradeNuGetOrgUrl(packageSource.url);
                    const serviceIndex = await this.fetchServiceIndex(sourceUrl, accessToken);
                    const registrationUrl = this.findRegistrationService(serviceIndex);

                    if (!registrationUrl) {
                        log.warn('No registration service found in V3 service index');
                        return null;
                    }

                    const packageUrl = `${registrationUrl}${packageId.toLowerCase()}/index.json`;
                    const response = await this.makeRequest(packageUrl, accessToken);

                    if (response.statusCode >= 500 || !response.statusCode) {
                        outcome = `status ${response.statusCode}`;
                        log.debug(`Package details for ${packageId} from ${packageSource.name}: ${outcome}, trying again`);
                        await new Promise(r => setTimeout(r, 100));
                        continue;
                    }

                    if (response.statusCode !== 200) {
                        outcome = response.statusCode === 404 ? 'not found' : `status ${response.statusCode}`;
                        break;
                    }
                    this.health.succeeded(sourceUrl);

                    const packageData = JSON.parse(response.body);

                    if (!packageData.items || packageData.items.length === 0) {
                        return null;
                    }

                    // 🧮 Find the page with the highest `upper` version
                    const pages: any[] = packageData.items.filter((i: any) => i['@id'] && i.upper);
                    if (pages.length === 0) {
                        return null;
                    }

                    // Newest pages first (VersionUtils.compare sorts descending)
                    const latestPages = pages.sort((a: any, b: any) => VersionUtils.compare(a.upper, b.upper)).slice(0, 2);

                    const allItems: any[] = [];
                    for (const latestPage of latestPages) {

                        if (Array.isArray(latestPage.items) && latestPage.items.length > 0) {
                            allItems.push(...latestPage.items);
                        } else if (latestPage['@id']) {
                            // 🔗 Fetch only the latest page
                            const subResponse = await this.makeRequest(latestPage['@id'], accessToken);
                            if (subResponse.statusCode === 200) {
                                const subData = JSON.parse(subResponse.body);
                                allItems.push(...(subData.items || []));
                            } else {
                                log.warn(`Failed to fetch latest page ${latestPage['@id']}, status ${subResponse.statusCode}`);
                            }
                        }
                    }
                    if (allItems.length === 0) {
                        return null;
                    }

                    const details = this.parsePackageDetails(allItems, packageUrl);
                    return details;

                } catch (error) {
                    outcome = errorReason(error);
                    // The source is down (this lookup's own failure or an earlier one's): trying again would wait for the same timeout
                    if (error instanceof SourceDownError) {
                        break;
                    }
                    // A failed service index is recorded as the source's failure already (fetchServiceIndex); the registration request
                    // of one package is a lookup: the source is down only after more in a row (#209)
                    this.health.failed(upgradeNuGetOrgUrl(packageSource.url), outcome, { lookup: true });
                    if (this.health.down(upgradeNuGetOrgUrl(packageSource.url))) {
                        break;
                    }
                    log.debug(`Package details for ${packageId} from ${packageSource.name} failed (${outcome}), trying again`);
                    await new Promise(res => setTimeout(res, 1000 * (i + 1))); // Exponential backoff
                }
            }
            if (/^status [5]\d\d$/.test(outcome)) {
                this.health.failed(upgradeNuGetOrgUrl(packageSource.url), outcome);
            }
            outcomeOf.set(packageSource, outcome);
            return null;
        }
    }

    /**
     * Every version of a package with its dependencies per target framework and whether the feed marks it vulnerable (the registration's
     * catalog entries, all pages), from the first source in order that has it (#172: which version of a parent fixes a vulnerable
     * package). Undefined when no source could say; folders of packages are not read.
     */
    static async getCatalogVersions(packageId: string, packageSources: PackageSource[]): Promise<CatalogVersion[] | undefined> {
        for (const packageSource of packageSources.filter(source => source.enabled && !source.isLocal)) {
            try {
                const accessToken = await NuGetCredentialManager.getSourceToken(packageSource);
                const serviceIndex = await this.fetchServiceIndex(upgradeNuGetOrgUrl(packageSource.url), accessToken);
                const registrationUrl = this.findRegistrationService(serviceIndex);
                if (!registrationUrl) continue;
                const index = await this.makeRequest(`${registrationUrl}${packageId.toLowerCase()}/index.json`, accessToken);
                if (index.statusCode !== 200) continue;
                const pages: any[] = JSON.parse(index.body).items ?? [];
                const leaves: any[] = [];
                // A package with hundreds of versions has a page per 64: the first 20 pages are plenty
                for (const page of pages.slice(0, 20)) {
                    if (Array.isArray(page.items) && page.items.length > 0) {
                        leaves.push(...page.items);
                    } else if (page['@id']) {
                        const answer = await this.makeRequest(page['@id'], accessToken);
                        if (answer.statusCode === 200) leaves.push(...(JSON.parse(answer.body).items ?? []));
                    }
                }
                const versions = leaves.map(leaf => leaf.catalogEntry).filter(entry => entry?.version).map((entry: any): CatalogVersion => ({
                    version: String(entry.version),
                    dependencyGroups: (entry.dependencyGroups ?? []).map((group: any) => ({
                        ...(group.targetFramework ? { targetFramework: String(group.targetFramework) } : {}),
                        dependencies: (group.dependencies ?? []).filter((d: any) => d?.id).map((d: any) => ({ id: String(d.id), ...(d.range ? { range: String(d.range) } : {}) })),
                    })),
                    ...(Array.isArray(entry.vulnerabilities) && entry.vulnerabilities.length > 0 ? { vulnerable: true } : {}),
                }));
                if (versions.length > 0) return versions;
            } catch (error) {
                log.debug(`Catalog versions of ${packageId} from ${packageSource.name}: ${errorReason(error)}`);
            }
        }
        return undefined;
    }

    /** The feeds' service indexes, by URL and token (a tokenless request is not shared with a token one): 10 minutes; a failed one is asked again */
    private static serviceIndexCache = new LookupCache<ServiceIndex>(undefined, { foundMs: 10 * 60 * 1000, failedMs: 0, rejections: 'throw' });

    /**
     * Fetch NuGet V3 service index
     */
    private static fetchServiceIndex(sourceUrl: string, accessToken?: string): Promise<ServiceIndex> {
        // A source that did not answer moments ago is not waited for again (each package's lookup would wait for its own timeout)
        const down = this.health.down(sourceUrl);
        if (down) {
            return Promise.reject(new SourceDownError(down));
        }
        return this.serviceIndexCache.get(this.getCacheKey(sourceUrl, accessToken), async () => {
            log.debug(`Fetching V3 service index from: ${sourceUrl}`);
            const response = await this.makeRequest(sourceUrl, accessToken).catch(error => {
                this.health.failed(sourceUrl, errorReason(error));
                throw error;
            });
            if (response.statusCode === 200) {
                this.health.succeeded(sourceUrl);
                return JSON.parse(response.body) as ServiceIndex;
            }
            this.health.failed(sourceUrl, `status ${response.statusCode}`);
            throw new Error(`Failed to fetch service index, status code: ${response.statusCode}`);
        }) as Promise<ServiceIndex>;
    }

    /**
     * Find search service URL from service index
     */
    private static findSearchService(serviceIndex: ServiceIndex): string | null {
        try {
            const resources = serviceIndex.resources || [];
            const searchResource = resources.find(resource =>
                resource['@type']?.includes('SearchQueryService') ||
                resource['@type']?.includes('SearchGalleryQueryService')
            );

            return searchResource?.['@id'] || null;
        } catch (error) {
            log.error('Error finding search service:', error);
            return null;
        }
    }

    /**
     * Find package registration service URL
     */
    private static findRegistrationService(serviceIndex: ServiceIndex): string | null {
        try {
            return pickRegistrationUrl(serviceIndex.resources || []);
        } catch (error) {
            log.error('Error finding registration service:', error);
            return null;
        }
    }

    /**
     * Build search URL with query parameters
     */
    private static buildSearchUrl(baseUrl: string, options: PackageSearchOptions): string {
        const url = new URL(baseUrl);
        url.searchParams.set('q', options.query);
        url.searchParams.set('take', (options.take || 20).toString());
        // Also the packages with SemVer 2.0.0 versions (dotted prerelease labels, build metadata)
        url.searchParams.set('semVerLevel', '2.0.0');

        if (options.skip) {
            url.searchParams.set('skip', options.skip.toString());
        }
        if (options.packageType) {
            url.searchParams.set('packageType', options.packageType);
        }

        return url.toString();
    }

    /**
     * A request with the caches; a 401/403 is tried once more with what the credential plugins give (NuGet asks them after
     * a 401 too), and explained to the user when that fails as well
     */
    private static async makeRequest(url: string, accessToken?: string): Promise<{ body: string, statusCode: number }> {
        const result = await this.makeCachedRequest(url, accessToken);
        if (result.statusCode !== 401 && result.statusCode !== 403) {
            return result;
        }
        const retryToken = await NuGetCredentialManager.tokenAfterRejection(url, accessToken);
        const retried = retryToken && retryToken !== accessToken ? await this.makeCachedRequest(url, retryToken) : result;
        if (retried.statusCode === 401 || retried.statusCode === 403) {
            // Expired or missing token: explain what to do
            void reportRejectedCredentials(url, retried.statusCode);
        }
        return retried;
    }

    /**
     * Make HTTP request with multi-tier caching and ETag support
     */
    private static async makeCachedRequest(url: string, accessToken?: string): Promise<{ body: string, statusCode: number }> {
        // Initialize cache if not done yet
        if (!this.persistentCache) {
            this.initializeCache();
        }

        // Note: The simplified background queue doesn't need activity marking

        const cacheKey = this.getCacheKey(url, accessToken);
        const allowedCacheTime = 5 * 60 * 1000; // 5 minutes for fresh cache

        // 1. Check in-memory cache first
        const memoryCache = this.requestCache.get(cacheKey);
        // A 404 (the feed does not have the package) is an answer like any other: updating several projects does not ask again
        if (memoryCache && (Date.now() - memoryCache.timestamp) < allowedCacheTime) {
            log.debug(`Using fresh in-memory cache for ${url}`);
            return memoryCache.promise;
        }

        // Callers that ask for the same URL within moments share one lookup and one request: the entry is stored
        // before anything is awaited, not after the disk cache answered (two callers would both find nothing)
        const entry: { timestamp: number; promise: Promise<{ body: string, statusCode: number }> } = { timestamp: Date.now(), promise: undefined as never };
        entry.promise = this.loadRequest(url, accessToken, cacheKey, entry);
        this.requestCache.set(cacheKey, entry);
        return entry.promise;
    }

    /** Answers a request from the disk cache (refreshing a stale entry in the background) or from the feed */
    private static async loadRequest(url: string, accessToken: string | undefined, cacheKey: string,
        entry: { timestamp: number; promise: Promise<{ body: string, statusCode: number }> }): Promise<{ body: string, statusCode: number }> {
        const allowedCacheTime = 5 * 60 * 1000;

        // 2. Check persistent cache
        const persistentEntry = await this.persistentCache?.get(cacheKey);
        if (persistentEntry) {
            const age = Date.now() - persistentEntry.timestamp;

            if (age < allowedCacheTime) {
                // Fresh persistent cache - update memory cache and use it
                log.debug(`Using fresh persistent cache for ${url}`);
                const promise = Promise.resolve(persistentEntry.data);
                this.requestCache.set(cacheKey, { timestamp: persistentEntry.timestamp, promise });
                return promise;
            } else {
                // Stale persistent cache - use it but queue a refresh
                log.debug(`Using stale persistent cache for ${url}, queuing background refresh`);
                try {
                    this.refreshQueue?.enqueue(url, accessToken); // Background refresh
                } catch (error) {
                    log.warn('Failed to enqueue background refresh:', error);
                }

                // Update memory cache with stale data
                const promise = Promise.resolve(persistentEntry.data);
                this.requestCache.set(cacheKey, { timestamp: persistentEntry.timestamp, promise });
                return promise;
            }
        }

        // 3. No cache available - make fresh request
        log.debug(`Making fresh request to ${url}`);
        const generation = cacheGeneration();
        const sent = Date.now();
        // The feed's own time (a wait in our queues is logged by the queue, #227)
        const promise = this._makeHttpRequestWithETag(url, accessToken).then(
            result => { log.debug(`${url}: ${result.statusCode} in ${Date.now() - sent} ms`); return result; },
            error => { log.debug(`${url}: failed in ${Date.now() - sent} ms`); throw error; });

        // Forgets this request's entry, not that of a newer request for the same URL made after the caches were cleared
        const forget = () => { if (this.requestCache.get(cacheKey) === entry) { this.requestCache.delete(cacheKey); } };

        return promise
            .then(async (result) => {
                // Cache the result if successful
                if (generation !== cacheGeneration()) {
                    // The caches were cleared (Refresh) while this was on its way: the caller gets the answer, nothing keeps it
                    return result;
                }
                if (result.statusCode === 200) {
                    await this.persistentCache?.set(cacheKey, result, url, this.extractETag(result));
                } else if (result.statusCode === 304) {
                    // Not modified - this should only happen when we have a persistentEntry
                    // but TypeScript doesn't know that, so let's check again
                    const currentEntry = await this.persistentCache?.get(cacheKey);
                    if (currentEntry) {
                        log.debug(`Got 304 Not Modified for ${url}, updating cache timestamp`);
                        await this.persistentCache?.set(cacheKey, currentEntry.data, url, currentEntry.etag);
                        return currentEntry.data;
                    }
                } else if (result.statusCode >= 500) {
                    // Server error - remove from memory cache
                    forget();
                } else if (result.statusCode === 401 || result.statusCode === 403) {
                    // Expired or missing token: don't remember the answer (makeRequest tries once more or explains)
                    forget();
                }
                return result;
            })
            .catch(error => {
                forget();
                throw error;
            });
    }

    /**
     * Make HTTP request with ETag support
     */
    private static async _makeHttpRequestWithETag(url: string, accessToken?: string, etag?: string): Promise<{ body: string, statusCode: number, etag?: string }> {
        return new Promise<{ body: string, statusCode: number, etag?: string }>((resolve, reject) => {
            const headers: Record<string, string> = {
                'Accept': 'application/json',
                'Accept-Encoding': 'gzip',
                'User-Agent': 'DotNet-Extension-VSCode/1.0'
            };

            if (accessToken) {
                // As NuGet sends stored credentials: Basic with base64(Username:ClearTextPassword)
                headers['Authorization'] = `Basic ${accessToken}`;
            }

            // Add If-None-Match header if we have an ETag
            if (etag) {
                headers['If-None-Match'] = etag;
            }

            httpGet(url, { headers }).then(resolve, reject);
        });
    }

    /**
     * Legacy method for background refresh (without ETag)
     */
    private static async _makeHttpRequest(url: string, accessToken?: string): Promise<{ body: string, statusCode: number }> {
        const result = await this._makeHttpRequestWithETag(url, accessToken);
        return { body: result.body, statusCode: result.statusCode };
    }

    private static extractETag(result: { body: string, statusCode: number, etag?: string }): string | undefined {
        return result.etag;
    }

    /**
     * Parse V3 API search results
     */
    private static parseSearchResults(searchResults: any): NuGetPackage[] {
        try {
            const packages: NuGetPackage[] = [];
            const data = searchResults.data || [];

            for (const item of data) {
                // Get all available versions
                const versions = item.versions || [];
                const allVersions = versions.map((v: any) => v.version).filter(Boolean);

                // Use the top-level version as it represents the latest according to search API
                // The search API should return the appropriate latest version based on prerelease parameter
                const displayVersion = item.version || '';

                packages.push({
                    id: item.id || '',
                    currentVersion: displayVersion,
                    description: item.description || '',
                    authors: item.authors || [],
                    projectUrl: item.projectUrl,
                    licenseUrl: item.licenseUrl,
                    iconUrl: item.iconUrl,
                    tags: item.tags || [],
                    totalDownloads: item.totalDownloads || 0,
                    versions: allVersions
                });
            }

            return packages;

        } catch (error) {
            log.error('Error parsing V3 search results:', error);
            return [];
        }
    }

    /**
     * Parse package details from registration data
     */
    private static parsePackageDetails(flatEntries: any[], packageUrl: string): NuGetPackage | null {
        try {

            if (flatEntries.length === 0) {
                return null;
            }

            // Extract all catalog entries
            const catalogEntries = flatEntries
                .map((i: { catalogEntry: any }) => i.catalogEntry)
                .filter(Boolean);

            if (catalogEntries.length === 0) {
                return null;
            }

            // Filter for relevant types
            const validEntries: any[] = catalogEntries.filter((e: any) => {
                const types = Array.isArray(e["@type"])
                    ? e["@type"]
                    : typeof e["@type"] === "string"
                        ? [e["@type"]]
                        : [];
                return types.some(t => t.includes("PackageDetails") || t.includes("Package"));
            });

            if (validEntries.length === 0) {
                return null;
            }

            // Newest first
            const sorted = validEntries.sort((a: any, b: any) => {
                try {
                    return VersionUtils.compare(a?.version ?? "0.0.0", b?.version ?? "0.0.0");
                } catch {
                    return 0;
                }
            });

            // Pick the highest version (using version utilities)
            const entry = sorted.slice()[0];

            // Normalize authors
            const authors =
                typeof entry.authors === "string"
                    ? entry.authors.split(",").map((a: string) => a.trim())
                    : Array.isArray(entry.authors)
                        ? entry.authors
                        : [];

            // Normalize tags
            const tags =
                Array.isArray(entry.tags)
                    ? entry.tags
                    : typeof entry.tags === "string"
                        ? entry.tags.split(/\s+/).filter(Boolean)
                        : [];

            return {
                id: entry.id ?? "",
                currentVersion: entry.version ?? "",
                description: entry.description ?? "",
                authors,
                projectUrl: entry.projectUrl ?? "",
                licenseUrl: entry.licenseUrl ?? "",
                iconUrl: entry.iconUrl ?? "",
                source: entry.source,
                tags,
                totalDownloads: 0, // still not exposed by registration API
                versions: sorted.filter(x => x.version).map(x => x.version),
                dependencies: Object.fromEntries(sorted.filter(x => x.version).map(x => [x.version, dependenciesOf(x)])),
            };
        } catch (error) {
            log.error(`Error parsing package details: ${packageUrl}`, error, flatEntries);
            return null;
        }
    }
}

// The requests (memory and disk) go with the other NuGet caches on Refresh and source edits
onNuGetCachesInvalidated(() => NuGetV3Service.clearRequests());
// A folder source's listing (a package dropped into it shows after Refresh; a package file is read again only when it changed)
onNuGetCachesInvalidated(() => clearFolderCaches({ keepPackages: true }));
