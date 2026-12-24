import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { NuGetPackage, PackageSearchOptions, PackageSource, upgradeNuGetOrgUrl } from '../../types/nuget';
import { NuGetV3Service, PackageDetailsLookup } from './nugetV3Service';
import { LookupCache } from './lookupCache';
import { errorReason } from '../../core/errorReason';
import { describeSourceFailure } from './sourceHealth';
import { VersionUtils } from '../shared/versionUtils';
import { NuGetCredentialManager } from './nugetCredentialManager';
import { Mutable } from '../../types';
import { cliFailureReason, execDotnet } from './dotnetCli';
import { findConfig, machineWideConfigFiles, nugetConfigFiles, userConfigDir } from './nugetCredentials';
import { xmlAttribute } from './configXml';
import { t } from '../../core/i18n';
import { applyLegacyConfig } from './legacyNugetConfig';
import { configStartDir } from './feedAuth';
import { mappedSources, SourceMapping } from './packageSourceMapping';
import { readSourceMapping } from './packageSourceMappingFiles';
import { Settings } from '../shared/settings';
import { SolutionService } from '../solution/solutionService';
import { localSourcePath, searchFolder } from './localFolderSource';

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

        // A local path: C:\, a UNC share \\server\share, a POSIX path, a relative one
        if (trimmedLine.match(/^[A-Za-z]:\\|^\\\\|^\/|^\./)) {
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

/** The user config NuGet writes when there is none: nuget.org as the only source */
const DEFAULT_USER_CONFIG = '<configuration><packageSources><add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" /></packageSources></configuration>';

/**
 * The package sources of NuGet.Config files merged as NuGet merges them (`layers`: their contents, the farthest first: machine-wide,
 * user, then the folders down to the solution's): a later file's `<clear/>` drops every source before it, a source of the same name
 * takes the later address, `<disabledPackageSources>` (with its own `<clear/>`) turns sources off. A layer with `dir` (the folder of its
 * file) has a folder source's relative path resolved against it, as NuGet does.
 */
export function mergeConfigSources(layers: readonly (string | { readonly content: string; readonly dir: string })[]): PackageSource[] {
    let sources: { name: string; url: string }[] = [];
    const disabled = new Map<string, boolean>();
    const elements = (content: string, section: string) =>
        [...(new RegExp(`<${section}\\b[^>]*>([\\s\\S]*?)</${section}>`, 'i').exec(content)?.[1] ?? '').matchAll(/<(clear|add)\b[^>]*>/gi)];
    for (const layer of layers) {
        const { content: text, dir } = typeof layer === 'string' ? { content: layer, dir: undefined } : layer;
        const content = text.replace(/<!--[\s\S]*?-->/g, '');
        for (const element of elements(content, 'packageSources')) {
            if (element[1].toLowerCase() === 'clear') {
                sources = [];
                continue;
            }
            const name = xmlAttribute(element[0], 'key');
            const value = xmlAttribute(element[0], 'value');
            if (!name || !value) {
                continue;
            }
            const url = (dir === undefined ? undefined : localSourcePath(value, dir)) ?? value;
            const known = sources.findIndex(source => source.name.toLowerCase() === name.toLowerCase());
            if (known >= 0) {
                sources[known] = { name, url };
            } else {
                sources.push({ name, url });
            }
        }
        for (const element of elements(content, 'disabledPackageSources')) {
            if (element[1].toLowerCase() === 'clear') {
                disabled.clear();
                continue;
            }
            const name = xmlAttribute(element[0], 'key');
            if (name) {
                disabled.set(name.toLowerCase(), (xmlAttribute(element[0], 'value') ?? '').toLowerCase() === 'true');
            }
        }
    }
    return sources.map(({ name, url }) => ({ name, url, enabled: !disabled.get(name.toLowerCase()), isLocal: !/^https?:\/\//i.test(url) }));
}

/**
 * The sources a search under All uses: the first three enabled feeds (to keep a search quick) and every enabled folder (read from disk,
 * as Visual Studio searches a local folder source)
 */
export function searchableSources<T extends { enabled: boolean; isLocal: boolean }>(sources: readonly T[]): T[] {
    const feeds = sources.filter(source => source.enabled && !source.isLocal).slice(0, 3);
    return sources.filter(source => source.enabled && (source.isLocal || feeds.includes(source)));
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

    /**
     * The package details from one source or all configured ones, with each source that gave none and why. With Package Source Mapping
     * only the sources the mapping lets provide the package are asked, as restore and Visual Studio do (#201): a private package's id never
     * reaches nuget.org. A package no pattern matches is asked from no source (restore fails with NU1100; the manager's note says why).
     * The mapping is followed whether or not the manager manages the sources (the setting): it is NuGet's own rule, not a view of it.
     */
    static async lookupPackageDetails(packageId: string, source?: PackageSource): Promise<PackageDetailsLookup> {
        try {
            const mapping = readSourceMapping(configStartDir());
            const candidates: PackageSource[] = source ? [source] : await this.getPackageSources();
            const allowed = new Set(sourcesProviding(mapping, packageId, candidates.map(candidate => candidate.name)));
            const targetSources = candidates.filter(candidate => allowed.has(candidate.name));
            if (targetSources.length === 0 && candidates.length > 0) {
                log.debug(`Package Source Mapping lets no configured source provide ${packageId}: no source asked`);
                return { package: null, failures: [] };
            }
            const result = await NuGetV3Service.lookupPackageDetails(packageId, targetSources);
            const packageDetails = result.package;
            if (packageDetails?.sourceNames) {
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

    /** The sources by the folder their nuget.config files are read from (one at a time: the solution's). A configuration that
     *  cannot be read fails the callers with dotnet's reason (#188) and is read again by the next one */
    private static readonly sourcesCache = new LookupCache<PackageSource[]>(() => PackageBrowseService.readPackageSources(),
        { foundMs: SOURCES_SHARE_MS, failedMs: SOURCES_SHARE_MS, maxEntries: 1, rejections: 'throw' });

    /** The sources changed (added, removed, enabled, disabled) or may have (a nuget.config edited): the next call reads them again */
    static invalidateSources(): void {
        this.sourcesCache.clear();
    }

    /**
     * The sources NuGet uses for the solution, and only those (#188): what `dotnet nuget list source` reports (none is an answer: a
     * `<clear/>` without feeds), else the NuGet.Config files merged as NuGet merges them. nuget.org only when a config lists it, or when
     * there is no user config at all (NuGet's default one). A configuration that cannot be read is an error, not a reason to ask nuget.org.
     */
    private static async readPackageSources(): Promise<PackageSource[]> {
        const fromCli = await this.getSourcesFromDotnetCli();
        // Plus those of the solution-level .nuget/NuGet.Config, which Visual Studio reads and the CLI does not
        return fromCli ? applyLegacyConfig(fromCli, configStartDir()) : this.getSourcesFromNugetConfigs();
    }

    private static pending: Promise<PackageSource[] | undefined> | null = null;
    private static async getSourcesFromDotnetCli(): Promise<PackageSource[] | undefined> {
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
     * The sources `dotnet nuget list source` reports; undefined when dotnet could not be run (not found, too slow), so that the
     * configs are read here instead. When dotnet ran and failed (an invalid NuGet.Config), that is the answer: it fails with the reason.
     */
    private static async _getSourcesFromDotnetCli(): Promise<PackageSource[] | undefined> {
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
            const { code, killed } = (error ?? {}) as { code?: unknown; killed?: boolean };
            if (typeof code === 'number' && !killed) {
                const reason = cliFailureReason(error);
                log.warn(`dotnet nuget list source failed: ${reason}`);
                throw new Error(t('The package sources could not be read: {0}', reason));
            }
            log.warn('Could not run dotnet to list the sources, reading the NuGet.Config files:', error);
            return undefined;
        }
    }

    /**
     * The sources of the NuGet.Config files dotnet would read for the solution, merged as NuGet does, read here when dotnet cannot be
     * run: the machine-wide configs, the user config (NuGet's default with nuget.org when there is none), the folders from the root
     * down to the solution's (also its `.nuget` folder). The configs next to the solution's projects add the sources they name.
     */
    private static async getSourcesFromNugetConfigs(): Promise<PackageSource[]> {
        const base = configStartDir();
        const userConfig = findConfig(userConfigDir());
        const folderConfigs = nugetConfigFiles(base).filter(file => file !== userConfig);
        const read = (file: string) => {
            try {
                log.debug(`Parsing nuget.config: ${file}`);
                return { content: fs.readFileSync(file, 'utf8'), dir: path.dirname(file) };
            } catch (error) {
                throw new Error(t('The package sources could not be read from {0}: {1}', file, error instanceof Error ? error.message : String(error)));
            }
        };
        const sources = mergeConfigSources([
            ...machineWideConfigFiles().map(read),
            userConfig ? read(userConfig) : DEFAULT_USER_CONFIG,
            ...[...folderConfigs].reverse().map(read),
        ]);

        // The config next to a project of the solution (its restore reads it): the sources it names that are not listed yet
        const realpath = (file: string) => fs.promises.realpath(file).catch(() => file);
        const seen = new Set<string>(await Promise.all([...folderConfigs, ...(userConfig ? [userConfig] : [])].map(realpath)));
        const projectDirs = [...(SolutionService.getActiveSolution()?.projects.keys() ?? [])].map(project => path.dirname(project));
        for (const dir of projectDirs) {
            const file = findConfig(dir);
            const key = file && await realpath(file);
            if (!file || !key || seen.has(key)) {
                continue;
            }
            seen.add(key);
            for (const source of mergeConfigSources([read(file)])) {
                if (!sources.some(known => known.name.toLowerCase() === source.name.toLowerCase())) {
                    sources.push(source);
                }
            }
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

            // One chosen source, or the enabled ones (the first 3 feeds, to keep a search quick, and the folders)
            const chosen = options.source ? sources.filter(source => source.name === options.source) : searchableSources(sources);
            const searched: PackageSource[] = [];
            for (const source of chosen) {
                if (source.enabled) {
                    log.debug(`Searching source: ${source.name} (${source.url})`);
                    searched.push(source);
                    searchPromises.push(this.searchSingleSource(source, options));
                }
            }
            // Nothing to ask (a configuration without an enabled feed or folder): say so, the search did not find nothing (#188). A chosen
            // disabled source finds nothing, as before
            if (searched.length === 0 && !options.source) {
                searchFailure = new Error(t('No package source to search: the NuGet.Config files list no enabled source.'));
                throw searchFailure;
            }

            // Wait for all searches to complete
            const results = await Promise.allSettled(searchPromises);

            const failures: string[] = [];
            results.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                    allResults.push(...result.value.filter(pkg => allowedBySourceMapping(mapping, pkg)));
                } else {
                    const reason = errorReason(result.reason);
                    log.warn(`Search failed for source ${searched[index].name}:`, result.reason);
                    // "Company did not answer within 30 s" (the manager says "Search failed: " before it)
                    failures.push(`${searched[index].name} ${describeSourceFailure(reason)}`);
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
            if (error !== searchFailure) {
                log.error('Error searching across configured sources:', error);
            }
            // The reason goes to the manager; no other source is asked instead (#188: the search text stays within the configured sources)
            throw error;
        }
    }

    /**
     * Search a single package source using NuGet V3 API
     */
    private static async searchSingleSource(source: PackageSource, options: PackageSearchOptions): Promise<NuGetPackage[]> {
        try {
            if (source.isLocal) {
                // A folder of packages: their nuspecs, read from disk
                const found = await searchFolder(localSourcePath(source.url) ?? source.url, options);
                return found.map(pkg => ({ ...pkg, source: source.name }));
            }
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