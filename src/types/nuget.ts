/**
 * Types for NuGet Package Manager services using dotnet CLI
 */

/**
 * Where the version of a package reference comes from: the project file (`Version`), the central
 * `PackageVersion` of Central Package Management, the project's `VersionOverride`, or a `GlobalPackageReference`
 */
export type PackageVersionSource = 'project' | 'central' | 'override' | 'global';

/**
 * One row of a package that a multi-targeted project references per target framework (#116): the frameworks one reference of
 * the project file is for, and its version; no version for a framework without a reference
 */
export interface FrameworkRow {
    readonly frameworks: string[];
    readonly version?: string;
}

// ============ BASIC TYPES (Internal Use Only) ============
// These are intermediate types from dotnet CLI commands, before NuGet API enrichment

/**
 * Basic installed package information from dotnet CLI output
 * Represents a package that is currently installed in a project, before NuGet API enrichment
 */
export interface BasicInstalledPackage {
    /** The package identifier (e.g., "Newtonsoft.Json") */
    readonly id: string;
    /** The version currently installed in the project */
    readonly currentVersion: string;
    /** Absolute path to the project file (.csproj) */
    readonly projectPath: string;
    /** Name of the project (filename without extension) */
    readonly projectName: string;
    /** Actual resolved version (may differ from requested version) */
    readonly resolved?: string;
    /** Whether this package was automatically referenced by the framework */
    readonly autoReferenced?: boolean;
    /** Whether this is a transitive dependency (not directly referenced) */
    readonly transitivePackage?: boolean;
    /** Where the version comes from (Central Package Management); undefined while MSBuild has not evaluated the project */
    readonly versionSource?: PackageVersionSource;
    /** The file the version is written in: the project file, or the props file of a central or global version */
    readonly versionFile?: string;
    /** The PackageReference is written in a props file (Directory.Build.props): no "Set for this project only" */
    readonly inherited?: true;
    /** A multi-targeted project references the package per target framework, with versions that differ (#116) */
    readonly frameworkRows?: FrameworkRow[];
}

/**
 * Basic outdated package information from dotnet CLI output
 * Represents a package that has updates available, before NuGet API enrichment
 */
export interface BasicUpdateablePackage {
    /** The package identifier (e.g., "Newtonsoft.Json") */
    readonly id: string;
    /** The version currently installed in the project */
    readonly currentVersion: string;
    /** The latest version available from the package source */
    readonly versions: string[];
    /** Absolute path to the project file (.csproj) */
    readonly projectPath: string;
    /** Name of the project (filename without extension) */
    readonly projectName: string;
}

// ============ FULL TYPES (For UI/API) ============
// These include full metadata from NuGet API

/**
 * Complete NuGet package information with metadata from NuGet API
 * Used for package browsing, search results, and enriched package display
 */
export interface NuGetPackage {
    /** The package identifier (e.g., "Newtonsoft.Json") */
    readonly id: string;
    /** The version being referenced for this context (could be installed, latest, or searched version) */
    readonly currentVersion: string;
    /** Package description from NuGet API */
    readonly description?: string;
    /** Package authors/owners */
    readonly authors?: string[];
    /** Project or repository URL */
    readonly projectUrl?: string;
    /** License information URL */
    readonly licenseUrl?: string;
    /** Package icon URL */
    readonly iconUrl?: string;
    /** Package tags for categorization */
    readonly tags?: string[];
    /** Total download count across all versions */
    readonly totalDownloads?: number;
    /** All available versions (sorted) */
    readonly versions?: string[];
    /** Package source URL or name where this package was found */
    readonly source?: string;
    /** Name of the configured source that gave these details (the first one that has the package), for the feed filter of Updates and Consolidate */
    readonly sourceName?: string;
    /** Names of every configured source that has the package (the mapping allowing), for the feed filter: a package shows under each */
    readonly sourceNames?: readonly string[];
    /** Per source name in `sourceNames`, the versions that source has (the Package source of Installed shows the chosen feed's) */
    readonly sourceVersions?: Readonly<Record<string, readonly string[]>>;
    /** Per version, the packages it depends on (all target frameworks together); from the registration data */
    readonly dependencies?: Readonly<Record<string, readonly PackageDependency[]>>;
    /** The details come from a local folder source: the icon is a `data:` URL in `iconUrl`, the README is read from the `.nupkg` on request */
    readonly folderSource?: boolean;
}

/** A dependency of a package version: `{ id: 'Google.Protobuf', range: '[3.35.1, )' }` */
export interface PackageDependency {
    readonly id: string;
    readonly range: string;
}

/**
 * Installed package with enriched NuGet API metadata
 * Combines basic installed package info with optional metadata from NuGet API
 */
export type InstalledPackage = BasicInstalledPackage & Partial<Omit<NuGetPackage, 'id' | 'currentVersion'>> & {
    /** Package description from NuGet API */
    readonly description?: string;
    /** Package authors/owners */
    readonly authors?: string[];
    /** Project or repository URL */
    readonly projectUrl?: string;
    /** License information URL */
    readonly licenseUrl?: string;
    /** Package icon URL */
    readonly iconUrl?: string;
    /** Package tags for categorization */
    readonly tags?: string[];
    /** Total download count across all versions */
    readonly totalDownloads?: number;
    /** All available versions (sorted) */
    readonly versions?: string[];
    /** Package source URL or name */
    readonly source?: string;
};

/**
 * Updateable package with enriched NuGet API metadata
 * Combines basic updateable package info with optional metadata from NuGet API
 */
export type UpdateablePackage = BasicUpdateablePackage & Partial<Omit<NuGetPackage, 'id' | 'currentVersion'>> & {
    /** Package description from NuGet API */
    readonly description?: string;
    /** Package authors/owners */
    readonly authors?: string[];
    /** Project or repository URL */
    readonly projectUrl?: string;
    /** License information URL */
    readonly licenseUrl?: string;
    /** Package icon URL */
    readonly iconUrl?: string;
    /** Package tags for categorization */
    readonly tags?: string[];
    /** Total download count across all versions */
    readonly totalDownloads?: number;
    /** All available versions (sorted) */
    readonly versions?: string[];
    /** Package source URL or name */
    readonly source?: string;
}

/**
 * Options for searching packages in NuGet repositories
 */
export interface PackageSearchOptions {
    /** Search query string */
    readonly query: string;
    /** Specific package source to search (optional) */
    readonly source?: string;
    /** Maximum number of results to return */
    readonly take?: number;
    /** Number of results to skip (for pagination) */
    readonly skip?: number;
    /** Only packages of this type (`DotnetTool` for Manage .NET Tools); with it, an empty query lists the most downloaded */
    readonly packageType?: string;
}

/**
 * Options for installing a NuGet package
 */
export interface PackageInstallOptions {
    /** The package identifier to install */
    readonly packageId: string;
    /** Specific version to install (optional, defaults to latest) */
    readonly version?: string;
    /** Path to the project file (.csproj) */
    readonly projectPath: string;
    /** Package source to install from (optional) */
    readonly source?: string;
    /** Whether to allow prerelease versions */
    readonly prerelease?: boolean;
    /** Whether to skip package restore after installation */
    readonly noRestore?: boolean;
}

/**
 * Information about a .NET project and its installed packages
 */
export interface ProjectInfo {
    /** Project name (filename without extension) */
    readonly name: string;
    /** Absolute path to the project file (.csproj) */
    readonly path: string;
    /** Target framework (e.g., "net8.0", "netstandard2.0") */
    readonly framework: string;
    /** All packages installed in this project */
    readonly packages: InstalledPackage[];
}

/**
 * Package source information
 * Represents a configured NuGet package source (like nuget.org, private feeds, etc.)
 */
export interface PackageSource {
    /** Display name of the package source */
    readonly name: string;
    /** URL of the package source API */
    readonly url: string;
    /** Whether this source is currently enabled */
    readonly enabled: boolean;
    /** Whether this is a local file system source */
    readonly isLocal: boolean;
}


/** Whether a source URL is nuget.org's (the feed that icons and READMEs are read from) */
export function isNuGetOrgUrl(sourceUrl: string): boolean {
    try {
        const host = new URL(sourceUrl).hostname.toLowerCase();
        return host === 'nuget.org' || host.endsWith('.nuget.org');
    } catch {
        return false;
    }
}

/**
 * Upgrade nuget.org V2 URLs to V3 for better functionality
 */
export function upgradeNuGetOrgUrl(sourceUrl: string): string {
    // Upgrade old nuget.org V2 URLs to V3
    if (sourceUrl.includes('nuget.org') && sourceUrl.includes('/api/v2')) {
        return 'https://api.nuget.org/v3/index.json';
    }

    // Upgrade www.nuget.org URLs to api.nuget.org V3
    if (sourceUrl.includes('www.nuget.org')) {
        return 'https://api.nuget.org/v3/index.json';
    }

    return sourceUrl;
}

/**
 * Result of a package operation (install, update, uninstall)
 */
export interface PackageOperationResult {
    /** Whether the operation completed successfully */
    readonly success: boolean;
    /** Human-readable message describing the result */
    readonly message: string;
    /** Package identifier that was operated on (optional) */
    readonly packageId?: string;
    /** Version that was operated on (optional) */
    readonly version?: string;
    /** Project path where the operation occurred (optional) */
    readonly projectPath?: string;
    /** Ended by Cancel (#198): not a failure to report */
    readonly cancelled?: boolean;
}

/** What `dotnet list package --vulnerable` and `--deprecated` report about one version of a package */
export interface PackageAdvisory {
    /** The versions in use that the vulnerabilities are for (set when a package is used in several versions) */
    readonly vulnerableVersions?: readonly string[];
    readonly vulnerabilities?: readonly { readonly severity: string; readonly url: string }[];
    readonly deprecation?: { readonly reasons: readonly string[]; readonly alternative?: { readonly id: string; readonly range?: string } };
}

/** By `advisoryKey` */
export type PackageAdvisories = Readonly<Record<string, PackageAdvisory>>;

/** The key of a package version in `PackageAdvisories` */
export function advisoryKey(id: string, version: string): string {
    return `${id.toLowerCase()}|${version}`;
}

/** A package source for the Sources tab: where it is defined tells which NuGet.Config a removal edits */
export interface ManagedSource {
    readonly name: string;
    readonly url: string;
    readonly enabled: boolean;
    /** The NuGet.Config that adds it; undefined for a source of the machine-wide config or when not found */
    readonly file?: string;
}

/** A package as the NuGet manager's lists show it (the message contract carries these) */
export interface LocalNuGetPackage extends NuGetPackage {
    selected?: boolean;
    projectName?: string;
    /** Transitive packages: the top-level packages that bring it in */
    transitiveReferencedBy?: string[];
    /** Every version of the package the projects use (the list shows one); an advisory may be for another than the shown one */
    versionsInUse?: string[];
    /** Transitive packages: the version(s) each project gets, by project path */
    projectVersions?: Record<string, string[]>;
    /** Installed packages: where the version comes from (Central Package Management) */
    versionSource?: PackageVersionSource;
    /** Installed packages: the file the version is written in */
    versionFile?: string;
    projects?: {
        name: string;
        path: string;
        framework: string;
        packages: InstalledPackage[];
    }[];
}

/** What a feed that answered after the list was read adds to a package: the extension posts it (`packageSourceVersions`) */
export interface LateSources {
    readonly id: string;
    readonly sourceNames: readonly string[];
    readonly sourceVersions: Readonly<Record<string, readonly string[]>>;
}

/** Package Source Mapping (`<packageSourceMapping>` in NuGet.Config): the patterns by source name */
export type SourceMapping = Readonly<Record<string, readonly string[]>>;
