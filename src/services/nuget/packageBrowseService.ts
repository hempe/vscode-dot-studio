import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { NuGetPackage, PackageSearchOptions, PackageSource, upgradeNuGetOrgUrl } from '../../types/nuget';
import { NuGetV3Service, PackageDetailsLookup } from './nugetV3Service';
import { LookupCache } from './lookupCache';
import { errorReason } from '../../core/errorReason';
import { VersionUtils } from '../shared/versionUtils';
import { NuGetCredentialManager } from './nugetCredentialManager';
import { Mutable } from '../../types';
import { execDotnet } from './dotnetCli';
import { applyLegacyConfig } from './legacyNugetConfig';
import { configStartDir } from './feedAuth';
import { mappedSources, SourceMapping } from './packageSourceMapping';
import { readSourceMapping } from './packageSourceMappingFiles';
import { Settings } from '../shared/settings';
import { SolutionService } from '../solution/solutionService';

const log = logger('PackageBrowseService');
/** How long the list of sources is shared between callers */
const SOURCES_SHARE_MS = 5000;

/** The sources in the output of `dotnet nuget list source --format detailed` (English) */
export function parseSourceList(stdout: string): PackageSource[] {
    const sources: PackageSource[] = [];
    const lines = stdout.split('\n').filter(line => line.trim());

    let currentSource: Mutable<Partial<PackageSource>> = {};
    const flush = () => {
        if (currentSource.name && currentSource.url) {
            sources.push({
                name: currentSource.name,
                url: currentSource.url,
                enabled: currentSource.enabled ?? true,
                isLocal: currentSource.isLocal ?? false
            });
        }
    };

    for (const line of lines) {
        const trimmedLine = line.trim();

        // Source number and name (e.g., "1.  ACME [Enabled]" or "2.  nuget.org [Disabled]")
        const sourceMatch = trimmedLine.match(/^(\d+)\.\s+(.+?)\s+\[(Enabled|Disabled)\]$/);
        if (sourceMatch) {
            flush();
            currentSource = { name: sourceMatch[2], enabled: sourceMatch[3] === 'Enabled' };
            continue;
        }

        if (trimmedLine.startsWith('http')) {
            currentSource.url = trimmedLine;
            currentSource.isLocal = false;
            continue;
        }

        // A local path
        if (trimmedLine.match(/^[A-Za-z]:\\|^\/|^\./)) {
            currentSource.url = trimmedLine;
            currentSource.isLocal = true;
        }
    }
    flush();
    return sources;
}

/**
 * Service for browsing and searching NuGet packages using NuGet V3 API
 * Supports all standard NuGet feeds including public and private sources
 */
/** Whether the Package Source Mapping lets the package's source provide it (no mapping: every source may) */
export function allowedBySourceMapping(mapping: SourceMapping, pkg: { id: string; source?: string }): boolean {
    const allowed = mappedSources(mapping, pkg.id);
    return !allowed || !pkg.source || allowed.some(name => name.toLowerCase() === pkg.source!.toLowerCase());
}

/** The names of the sources that have the package and may provide it: Package Source Mapping restricts it (no mapping: every source) */
export function sourcesProviding(mapping: SourceMapping, packageId: string, haveIt: readonly string[]): string[] {
    const allowed = mappedSources(mapping, packageId)?.map(name => name.toLowerCase());
    return allowed ? haveIt.filter(name => allowed.includes(name.toLowerCase())) : [...haveIt];
}

/** The sources a search can use: enabled feeds (the V3 protocol; a folder of packages has no search service) */
export function searchableSources<T extends { enabled: boolean; isLocal: boolean }>(sources: readonly T[]): T[] {
    return sources.filter(source => source.enabled && !source.isLocal);
}

export class PackageBrowseService {

    /**
     * Search for packages across all configured NuGet sources
     * Uses NuGet V3 API to search public and private feeds
     */
    static async searchPackages(options: PackageSearchOptions): Promise<NuGetPackage[]> {
        // Tools: an empty search lists the most downloaded (Browse of Manage .NET Tools when it opens)
        if (!options.packageType && (!options.query || options.query.trim().length < 2)) {
            return [];
        }

        log.debug(`Searching packages across configured sources for: ${options.query}`);
        return this.searchAcrossConfiguredSources(options);
    }

    /**
     * Get detailed package information including all versions; null when no source has it or they failed (`lookupPackageDetails` says why)
     */
    static async getPackageDetails(packageId: string, source?: PackageSource): Promise<NuGetPackage | null> {
        return (await this.lookupPackageDetails(packageId, source)).package;
    }

    /** The package details from one source or all configured ones (Package Source Mapping applied), with each source that gave none and why */
    static async lookupPackageDetails(packageId: string, source?: PackageSource): Promise<PackageDetailsLookup> {
        try {
            const targetSources: PackageSource[] = source ? [source] : await this.getPackageSources();
            const result = await NuGetV3Service.lookupPackageDetails(packageId, targetSources);
            const packageDetails = result.package;
            if (packageDetails?.sourceNames) {
                const mapping = Settings.nugetPackageSources() ? readSourceMapping(configStartDir()) : {};
                const sourceNames = sourcesProviding(mapping, packageId, packageDetails.sourceNames);
                const sourceVersions = packageDetails.sourceVersions
                    && Object.fromEntries(Object.entries(packageDetails.sourceVersions).filter(([name]) => sourceNames.includes(name)));
                return { ...result, package: { ...packageDetails, sourceNames, ...(sourceVersions ? { sourceVersions } : {}) } };
            }
            return result;
        } catch (error) {
            log.warn(`Failed to get package details for ${packageId} (network issues during VS Code initialization are common):`, error);
            return { package: null, failures: [], error: errorReason(error) };
        }
    }

    /**
     * Get configured package sources from multiple nuget.config locations
     * Searches in: root/.nuget/nuget.config, project folders, and global configs
     */
    static async getPackageSources(): Promise<PackageSource[]> {
        // The manager asks for every package it enriches (hundreds per refresh): `dotnet nuget list source` runs once per few seconds, not for each
        return (await this.sourcesCache.get(configStartDir()))!;
    }

    /** The sources by the folder their nuget.config files are read from (one at a time: the solution's) */
    private static readonly sourcesCache = new LookupCache<PackageSource[]>(() => PackageBrowseService.readPackageSources(),
        { foundMs: SOURCES_SHARE_MS, failedMs: SOURCES_SHARE_MS, maxEntries: 1 });

    /** The sources changed (added, removed, enabled, disabled) or may have (a nuget.config edited): the next call reads them again */
    static invalidateSources(): void {
        this.sourcesCache.clear();
    }

    private static async readPackageSources(): Promise<PackageSource[]> {
        try {
            // First try to get sources using dotnet CLI (respects all nuget.config files)
            // plus those of the solution-level .nuget/NuGet.Config, which Visual Studio reads and the CLI does not
            const sources = applyLegacyConfig(await this.getSourcesFromDotnetCli(), configStartDir());
            if (sources.length > 0) {
                return sources;
            }

            // Fallback: manually parse nuget.config files
            return await this.getSourcesFromNugetConfigs();

        } catch (error) {
            log.error('Error getting package sources:', error);
            // Return default nuget.org source
            return [{
                name: 'nuget.org',
                url: 'https://api.nuget.org/v3/index.json',
                enabled: true,
                isLocal: false
            }];
        }
    }

    private static pending: Promise<PackageSource[]> | null = null;
    private static async getSourcesFromDotnetCli(): Promise<PackageSource[]> {
        if (this.pending) {
            return this.pending;
        }
        this.pending = this._getSourcesFromDotnetCli();
        try {
            const result = await this.pending;
            return result;
        } finally {
            this.pending = null;
        }
    }

    /**
     * Get sources using dotnet CLI (recommended method)
     */
    private static async _getSourcesFromDotnetCli(): Promise<PackageSource[]> {
        try {
            // From the folder NuGet reads its configs from for the solution (where the credentials are read too), and in English:
            // the parser reads `[Enabled]`, the CLI otherwise follows the language of the system
            const { stdout } = await execDotnet(['nuget', 'list', 'source', '--format', 'detailed'], {
                timeout: 10000,
                cwd: configStartDir(),
                env: { ...process.env, DOTNET_CLI_UI_LANGUAGE: 'en' },
            });

            const sources = parseSourceList(stdout);
            log.debug(`Found ${sources.length} package sources from dotnet CLI`);
            return sources;

        } catch (error) {
            log.warn('Failed to get sources from dotnet CLI:', error);
            return [];
        }
    }

    /**
     * The nuget.config files dotnet would read for the solution, read here when `dotnet nuget list source` gives nothing: the
     * solution folder (also its `.nuget` folder) and the folders of the solution's projects, in any spelling (NuGet.Config)
     */
    private static async getSourcesFromNugetConfigs(): Promise<PackageSource[]> {
        const sources: PackageSource[] = [];
        const base = configStartDir();
        const projectDirs = [...(SolutionService.getActiveSolution()?.projects.keys() ?? [])].map(project => path.dirname(project));
        const seen = new Set<string>();
        for (const dir of [base, path.join(base, '.nuget'), ...projectDirs]) {
            const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
            for (const name of names.filter(entry => entry.toLowerCase() === 'nuget.config')) {
                const configPath = path.join(dir, name);
                const key = await fs.promises.realpath(configPath).catch(() => configPath);
                if (seen.has(key)) {
                    continue;
                }
                seen.add(key);
                try {
                    log.debug(`Parsing nuget.config: ${configPath}`);
                    sources.push(...await this.parseNugetConfig(configPath));
                } catch (error) {
                    log.warn(`Failed to parse ${configPath}:`, error);
                }
            }
        }

        // Add default nuget.org if no sources found
        if (sources.length === 0) {
            sources.push({
                name: 'nuget.org',
                url: 'https://api.nuget.org/v3/index.json',
                enabled: true,
                isLocal: false
            });
        }

        return sources;
    }

    /**
     * Parse a nuget.config XML file
     */
    private static async parseNugetConfig(configPath: string): Promise<PackageSource[]> {
        const sources: PackageSource[] = [];

        try {
            const configContent = fs.readFileSync(configPath, 'utf8');

            // Simple XML parsing for packageSources
            const packageSourcesMatch = configContent.match(/<packageSources[^>]*>([\s\S]*?)<\/packageSources>/);
            if (!packageSourcesMatch) {
                return sources;
            }

            const packageSourcesXml = packageSourcesMatch[1];

            // Extract add elements
            const addMatches = packageSourcesXml.matchAll(/<add\s+key="([^"]+)"\s+value="([^"]+)"[^>]*\/?>|<add\s+value="([^"]+)"\s+key="([^"]+)"[^>]*\/?>/g);

            for (const match of addMatches) {
                const key = match[1] || match[4];
                const value = match[2] || match[3];

                if (key && value) {
                    sources.push({
                        name: key,
                        url: value,
                        enabled: true, // TODO: Check for disabled sources
                        isLocal: !value.startsWith('http')
                    });
                }
            }

            log.debug(`Parsed ${sources.length} sources from ${configPath}`);

        } catch (error) {
            log.error(`Error parsing nuget.config ${configPath}:`, error);
        }

        return sources;
    }

    /**
     * Search across all configured NuGet sources
     * This respects nuget.config and private feeds
     */
    private static async searchAcrossConfiguredSources(options: PackageSearchOptions): Promise<NuGetPackage[]> {
        let searchFailure: Error | undefined;
        try {
            // Get all configured sources from nuget.config
            const sources = await this.getPackageSources();
            log.debug(`Found ${sources.length} configured package sources`);

            const allResults: NuGetPackage[] = [];
            const searchPromises: Promise<NuGetPackage[]>[] = [];
            // With Package Source Mapping (and the setting), a result counts only from a source the mapping lets provide the package
            const mapping = Settings.nugetPackageSources() ? readSourceMapping(configStartDir()) : {};

            // One chosen source, or the enabled ones (the first 3, to keep a search quick)
            const chosen = options.source ? sources.filter(source => source.name === options.source) : searchableSources(sources).slice(0, 3);
            const searched: PackageSource[] = [];
            for (const source of chosen) {
                if (source.enabled && !source.isLocal) {
                    log.debug(`Searching source: ${source.name} (${source.url})`);
                    searched.push(source);
                    searchPromises.push(this.searchSingleSource(source, options));
                }
            }

            // Wait for all searches to complete
            const results = await Promise.allSettled(searchPromises);

            const failures: string[] = [];
            results.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                    allResults.push(...result.value.filter(pkg => allowedBySourceMapping(mapping, pkg)));
                } else {
                    const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
                    log.warn(`Search failed for source ${searched[index].name}:`, result.reason);
                    failures.push(`${searched[index].name}: ${reason}`);
                }
            });
            // Every searched source failed: the search failed (the manager says why), it did not find nothing (#61)
            if (failures.length > 0 && failures.length === results.length) {
                searchFailure = new Error(failures.join('; '));
                throw searchFailure;
            }

            // Remove duplicates based on package ID
            const uniquePackages = this.deduplicatePackages(allResults);
            log.debug(`Found ${uniquePackages.length} unique packages across all sources`);

            return uniquePackages.slice(0, options.take || 20);

        } catch (error) {
            if (error === searchFailure) {
                throw error;
            }
            log.error('Error searching across configured sources:', error);
            // Ultimate fallback - try nuget.org V3 API directly
            try {
                const accessToken = await NuGetCredentialManager.getSourceToken({ name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false });
                return await NuGetV3Service.searchPackages('https://api.nuget.org/v3/index.json', options, accessToken);
            } catch (fallbackError) {
                log.error('Fallback search also failed:', fallbackError);
                return [];
            }
        }
    }

    /**
     * Search a single package source using NuGet V3 API
     */
    private static async searchSingleSource(source: PackageSource, options: PackageSearchOptions): Promise<NuGetPackage[]> {
        try {
            const accessToken = await NuGetCredentialManager.getSourceToken(source);

            // Upgrade nuget.org V2 URLs to V3 for better functionality
            const upgradedUrl = upgradeNuGetOrgUrl(source.url);

            log.debug(`Using NuGet V3 API for: ${source.name}`);
            const found = await NuGetV3Service.searchPackages(upgradedUrl, options, accessToken);
            return found.map(pkg => ({ ...pkg, source: source.name }));

        } catch (error) {
            // The caller tells a source that failed from one that found nothing (#61)
            log.error(`Error searching source ${source.name}:`, error);
            throw error;
        }
    }

    /**
     * Remove duplicate packages based on ID, keeping the one with highest version
     */
    private static deduplicatePackages(packages: NuGetPackage[]): NuGetPackage[] {
        const packageMap = new Map<string, NuGetPackage>();

        for (const pkg of packages) {
            const existing = packageMap.get(pkg.id.toLowerCase());
            // compare sorts descending: negative when the new one is the higher version
            if (!existing || VersionUtils.compare(pkg.currentVersion, existing.currentVersion) < 0) {
                packageMap.set(pkg.id.toLowerCase(), pkg);
            }
        }

        return Array.from(packageMap.values());
    }

}