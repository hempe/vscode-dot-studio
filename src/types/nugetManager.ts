// The NuGet manager's messages (webview/nuget-view <-> NuGetCustomEditorProvider): what its page sends and what it is sent.
// The Solution Explorer's are in commands/backend.ts and commands/ui.ts; a change here concerns only the NuGet manager.
import { LateSources, LocalNuGetPackage, ManagedSource, NuGetPackage, PackageAdvisories, ProjectInfo, SourceMapping } from "./nuget";
import { ErrorCmd } from "./commands/ui";
import { Check, MessageSchema, is } from "./messageSchema";

// What the page sends

export declare type GetPackageReadmeCmd = {
    readonly type: 'getPackageReadme',
    readonly payload: {
        readonly packageId: string,
        readonly version: string,
        /** The source the package was found on, when the page knows it (a search result's): its README is read there */
        readonly source?: string
    }
}

export declare type GetPackageIconCmd = {
    readonly type: 'getPackageIcon',
    readonly payload: {
        readonly packageId: string,
        readonly version: string,
        /** The source the package was found on, when the page knows it (a search result's): its icon is read there */
        readonly source?: string
    }
}

/**
 * The feeds' details of one package, asked when a row still waiting for them is selected: they come in about a second, where the
 * complete lists wait for every package (#224)
 */
export declare type GetPackageDetailsCmd = {
    readonly type: 'getPackageDetails',
    readonly payload: { readonly packageId: string }
}

export declare type GetNuGetDataCmd = {
    readonly type: 'getNuGetData'
    readonly payload: {
        readonly includePrerelease: boolean
    }
}

export declare type SearchPackagesCmd = {
    readonly type: 'searchPackages',
    readonly payload: {
        readonly query: string,
        /** The package source to search (its name); all enabled sources when not set */
        readonly source?: string,
        /** Comes back with the results: an answer to an older search is dropped */
        readonly requestId?: number,
    }
}

/** Asks for the vulnerabilities and deprecations of the installed packages (the answer takes a while: it asks the feeds) */
export declare type GetPackageAdvisoriesCmd = {
    readonly type: 'getPackageAdvisories',
    /** Only what was read last time, if anything, at once; no new read (it asks the feeds, which the lists are still asking, #211) */
    readonly payload?: { readonly lastReadOnly?: boolean },
}

/** The Sources tab (setting `shinobi.nuget.packageSources`): list, add, remove, enable and disable package sources */
export declare type GetSourcesCmd = { readonly type: 'getSources' }
export declare type AddSourceCmd = {
    readonly type: 'addSource',
    readonly payload: { readonly name: string, readonly url: string, readonly location: 'user' | 'solution' }
}
export declare type RemoveSourceCmd = { readonly type: 'removeSource', readonly payload: { readonly name: string } }
export declare type SetSourceEnabledCmd = { readonly type: 'setSourceEnabled', readonly payload: { readonly name: string, readonly enabled: boolean } }
/** Browse... next to the address: a folder picker on the host (answered with `sourceFolderPicked`) */
export declare type PickSourceFolderCmd = { readonly type: 'pickSourceFolder' }
/** Move Passwords to Secret Storage... (#160): runs the command of that name (it asks which passwords) */
export declare type MoveTokensToSecretStorageCmd = { readonly type: 'moveTokensToSecretStorage' }

/** Cancel while an install, update, uninstall or consolidation runs (#198): dotnet is stopped, the files are put back */
export declare type CancelOperationCmd = { readonly type: 'cancelOperation' }

/** The refresh button: the caches of the feeds are dropped and everything is read again */
export declare type RefreshNuGetCmd = {
    readonly type: 'refreshNuGet',
    readonly payload: {
        readonly includePrerelease: boolean
    }
}

export declare type InstallPackageCmd = {
    readonly type: 'installPackage',
    readonly payload: {
        readonly package: LocalNuGetPackage,
        readonly projects: string[],
        readonly version: string
        readonly includePrerelease: boolean
        /**
         * Central Package Management: `shared` (default) changes the central version (asking first when that reaches
         * other projects), `project` writes a VersionOverride ("Set for this project only"); see centralPackagePlan
         */
        readonly versionScope?: 'shared' | 'project'
        /** A multi-targeted project chosen by framework rows (#116): by project path, the frameworks whose references change */
        readonly frameworks?: Readonly<Record<string, readonly string[]>>
    }
}

export declare type UnInstallPackageCmd = {
    readonly type: 'uninstallPackage',
    readonly payload: {
        readonly package: LocalNuGetPackage,
        readonly projects: string[],
        readonly includePrerelease: boolean
        /** A multi-targeted project chosen by framework rows (#116): by project path, the frameworks whose references go */
        readonly frameworks?: Readonly<Record<string, readonly string[]>>
    }
}

export declare type BulkUpdatePackagesCmd = {
    readonly type: 'bulkUpdatePackages',
    readonly payload: {
        readonly packages: LocalNuGetPackage[]
        readonly includePrerelease: boolean,
        /** Update Patch / Update Minor (#171): the newest version of at most that size; none (Update Selected, Update All) is the newest */
        readonly size?: 'patch' | 'minor' | 'major',
    }
}

export declare type BulkConsolidatePackagesCmd = {
    readonly type: 'bulkConsolidatePackages',
    readonly payload: {
        readonly packages: LocalNuGetPackage[],
        readonly includePrerelease: boolean
    }
}

export declare type GetConsolidatePackagesCmd = {
    readonly type: 'getConsolidatePackages'
    readonly payload: {
        readonly includePrerelease: boolean
    }
}

/** How one project gets a package through other packages (the hover over its version in the package's project list) */
export declare type GetDependencyPathsCmd = {
    readonly type: 'getDependencyPaths',
    readonly payload: {
        readonly projectPath: string,
        readonly packageId: string,
    }
}

/** How to fix a vulnerable transitive package (#172): the packages that bring it and the versions of them that fix it */
export declare type FindVulnerabilityFixCmd = {
    readonly type: 'findVulnerabilityFix',
    readonly payload: {
        readonly packageId: string,
        /** The versions in use that are vulnerable */
        readonly versions: string[],
        /** The projects to look at (the manager's projects that get the package) */
        readonly projectPaths: string[],
    }
}

/** The NuGet manager's Sources tab (one handler takes them all) */
export declare type NuGetSourcesCmd =
    GetSourcesCmd |
    AddSourceCmd |
    RemoveSourceCmd |
    SetSourceEnabledCmd |
    PickSourceFolderCmd |
    MoveTokensToSecretStorageCmd;

/** What the NuGet manager's webview sends (`NuGetCustomEditorProvider` handles every type) */
export declare type NuGetBackendCmd =
    GetPackageReadmeCmd |
    GetPackageIconCmd |
    GetPackageDetailsCmd |
    GetNuGetDataCmd |
    SearchPackagesCmd |
    InstallPackageCmd |
    UnInstallPackageCmd |
    BulkUpdatePackagesCmd |
    BulkConsolidatePackagesCmd |
    GetConsolidatePackagesCmd |
    GetDependencyPathsCmd |
    FindVulnerabilityFixCmd |
    RefreshNuGetCmd |
    CancelOperationCmd |
    GetPackageAdvisoriesCmd |
    NuGetSourcesCmd;

/** A package as the page sends it back: what the host sent before; only its id is checked (fields the host left out are not the page's fault) */
const isPackage: Check<LocalNuGetPackage> = is.object<{ readonly id: string }>({ id: is.string });
const prerelease = { payload: is.object<{ readonly includePrerelease: boolean }>({ includePrerelease: is.boolean }) };
const packageVersion = { payload: is.object<{ readonly packageId: string; readonly version: string; readonly source?: string }>({ packageId: is.string, version: is.string, source: is.optional(is.string) }) };

/** The NuGet manager's messages as `NuGetCustomEditorProvider` checks them where they arrive (see messageSchema.ts) */
export const nugetBackendSchema: MessageSchema<NuGetBackendCmd> = {
    getPackageReadme: packageVersion,
    getPackageIcon: packageVersion,
    getPackageDetails: { payload: is.object<GetPackageDetailsCmd['payload']>({ packageId: is.string }) },
    getNuGetData: prerelease,
    searchPackages: { payload: is.object<SearchPackagesCmd['payload']>({ query: is.string, source: is.optional(is.string), requestId: is.optional(is.number) }) },
    installPackage: {
        payload: is.object<InstallPackageCmd['payload']>({
            package: isPackage, projects: is.array(is.string), version: is.string, includePrerelease: is.boolean,
            versionScope: is.optional(is.literal('shared', 'project')), frameworks: is.optional(is.record(is.array(is.string))),
        }),
    },
    uninstallPackage: {
        payload: is.object<UnInstallPackageCmd['payload']>({
            package: isPackage, projects: is.array(is.string), includePrerelease: is.boolean, frameworks: is.optional(is.record(is.array(is.string))),
        }),
    },
    bulkUpdatePackages: {
        payload: is.object<BulkUpdatePackagesCmd['payload']>({ packages: is.array(isPackage), includePrerelease: is.boolean, size: is.optional(is.literal('patch', 'minor', 'major')) }),
    },
    bulkConsolidatePackages: { payload: is.object<BulkConsolidatePackagesCmd['payload']>({ packages: is.array(isPackage), includePrerelease: is.boolean }) },
    getConsolidatePackages: prerelease,
    getDependencyPaths: { payload: is.object<GetDependencyPathsCmd['payload']>({ projectPath: is.string, packageId: is.string }) },
    findVulnerabilityFix: {
        payload: is.object<FindVulnerabilityFixCmd['payload']>({ packageId: is.string, versions: is.array(is.string), projectPaths: is.array(is.string) }),
    },
    refreshNuGet: prerelease,
    cancelOperation: {},
    getPackageAdvisories: { payload: is.optional(is.object<NonNullable<GetPackageAdvisoriesCmd['payload']>>({ lastReadOnly: is.optional(is.boolean) })) },
    getSources: {},
    addSource: { payload: is.object<AddSourceCmd['payload']>({ name: is.string, url: is.string, location: is.optional(is.literal('user', 'solution')) }) },
    removeSource: { payload: is.object<RemoveSourceCmd['payload']>({ name: is.string }) },
    setSourceEnabled: { payload: is.object<SetSourceEnabledCmd['payload']>({ name: is.string, enabled: is.boolean }) },
    pickSourceFolder: {},
    moveTokensToSecretStorage: {},
};

// What the page is sent

export declare type SearchResultsCmd = {
    readonly type: 'searchResults',
    readonly payload: {
        readonly searchResults: NuGetPackage[],
        readonly error?: string,
        /** The requestId of the search this answers */
        readonly requestId?: number,
    }
}

export interface NuGetViewData {
    readonly installedPackages?: (LocalNuGetPackage & { version: string })[] | null;
    /** Packages the projects only get through other packages (Visual Studio's "Transitive packages") */
    readonly transitivePackages?: LocalNuGetPackage[] | null;
    readonly searchResults?: LocalNuGetPackage[] | null;
    readonly updatesAvailable?: LocalNuGetPackage[] | null;
    readonly consolidatePackages?: LocalNuGetPackage[]; // For future consolidation functionality
    readonly projects?: ProjectInfo[] | null;
    readonly projectPath?: string | null;
    /** The enabled package sources, for the source dropdown of Browse */
    readonly sources?: readonly { readonly name: string }[];
    /** Package Source Mapping (patterns by source name), empty without one: the details note names the mapped sources or says none is (NU1100) */
    readonly sourceMapping?: SourceMapping;
    /** The setting `shinobi.nuget.packageSources` is on: the Sources tab shows */
    readonly manageSources?: boolean;
    /** The data of the last time while the new is worked out: shown, but nothing can be changed yet */
    readonly stale?: boolean;
    /**
     * The lists of the project files, sent before the feeds answered (#199): this many sources are still being asked. The installed
     * packages are listed (their details and newer versions follow), Updates is not known yet; the complete lists come without it
     */
    readonly feedsPending?: number;
    /** The enabled sources whose last request failed while the lists were read (a feed down, slow, refusing): the lists may lack their versions */
    readonly sourceProblems?: readonly { readonly source: string; readonly problem: string }[];
}

export declare type PackageAdvisoriesCmd = {
    readonly type: 'packageAdvisories',
    readonly payload: {
        readonly advisories: PackageAdvisories
    }
}

/** Feeds that answered after the lists were read have these packages too: their versions for the Package source dropdown */
export declare type PackageSourceVersionsCmd = {
    readonly type: 'packageSourceVersions',
    readonly payload: {
        readonly packages: readonly LateSources[]
    }
}

/** The feeds' details of one package (getPackageDetails): `details` null when no feed has it or none answered */
export declare type PackageDetailsCmd = {
    readonly type: 'packageDetails',
    readonly payload: {
        readonly packageId: string,
        readonly details: Partial<LocalNuGetPackage> | null
    }
}

/** The feeds' details (description, authors, versions) of the transitive packages the last lists were sent without */
export declare type TransitiveDetailsCmd = {
    readonly type: 'transitiveDetails',
    readonly payload: {
        readonly packages: readonly LocalNuGetPackage[]
    }
}

/** The folder picked with Browse... on the Sources tab, for the address of a new source */
export declare type SourceFolderPickedCmd = {
    readonly type: 'sourceFolderPicked',
    readonly payload: { readonly path: string }
}

export declare type PackageSourcesCmd = {
    readonly type: 'packageSources',
    readonly payload: {
        readonly sources: readonly ManagedSource[],
        /** What went wrong with the last add, remove or change */
        readonly error?: string
    }
}

export declare type NugetDataCmd = {
    readonly type: 'nugetData',
    readonly payload: NuGetViewData
}

/** Update... on a package in the Solution Explorer: the manager shows that package (Updates, or Installed without an update) */
export declare type NugetOpenAtCmd = {
    readonly type: 'nugetOpenAt',
    readonly payload: { readonly packageId: string }
}

/** A NuGet setting changed while the manager is open: it follows (#225) */
export declare type NugetSettingsCmd = {
    readonly type: 'nugetSettings',
    readonly payload: {
        /** `shinobi.nuget.includePrerelease`: Include prerelease takes it */
        readonly includePrerelease: boolean,
        /** `shinobi.nuget.packageSources`: the Sources tab shows */
        readonly manageSources: boolean
    }
}

export declare type ConsolidatePackagesCmd = {
    readonly type: 'consolidatePackages',
    readonly payload: {
        readonly consolidatePackages?: LocalNuGetPackage[] | null
    }
}

export declare type InstallCompleteCmd = {
    readonly type: 'installComplete',
    readonly payload: {
        readonly success: boolean,
        /** Ended by Cancel (#198): the files are as they were; the live region says so */
        readonly cancelled?: boolean,
        readonly packageId: string
    }
}

export declare type UninstallCompleteCmd = {
    readonly type: 'uninstallComplete',
    readonly payload: {
        readonly success: boolean,
        /** Ended by Cancel (#198): the files are as they were; the live region says so */
        readonly cancelled?: boolean,
        readonly packageId: string
    }
}

export declare type BulkUpdateCompleteCmd = {
    readonly type: 'bulkUpdateComplete',
    readonly payload: {
        readonly success: boolean,
        /** Ended by Cancel (#198): the files are as they were; the live region says so */
        readonly cancelled?: boolean,
        readonly error?: string
    }
}

export declare type BulkConsolidateCompleteCmd = {
    readonly type: 'bulkConsolidateComplete',
    readonly payload: {
        readonly success: boolean,
        /** Ended by Cancel (#198): the files are as they were; the live region says so */
        readonly cancelled?: boolean,
        readonly error?: string
    }
}

export declare type PackageIconCmd = {
    readonly type: 'packageIcon',
    readonly payload: {
        readonly packageId: string,
        readonly version: string,
        readonly iconUri: string | null,
    }
}

export declare type PackageReadmeCmd = {
    readonly type: 'packageReadme',
    readonly payload: {
        readonly packageId: string,
        readonly version: string,
        readonly readmeUrl: string | null,
    }
}

export declare type DependencyPathsCmd = {
    readonly type: 'dependencyPaths',
    readonly payload: {
        readonly projectPath: string,
        readonly packageId: string,
        /** Per framework, the hops from what the project references down to the package */
        readonly paths: { readonly framework: string, readonly hops: string[] }[],
    }
}

/** The fix of a vulnerable transitive package (#172) */
export interface VulnerabilityFixResult {
    readonly packageId: string;
    /** Each top-level package that brings it: the lowest version that fixes it (none when no version does) and the projects to update */
    readonly parents: readonly { readonly parentId: string; readonly fromVersion: string; readonly toVersion?: string; readonly projects: readonly string[] }[];
    /** The lowest newer version without a known vulnerability: what a direct reference pins (Visual Studio's way) */
    readonly directVersion?: string;
    /** The projects whose last restore resolved a vulnerable version through other packages */
    readonly projects: readonly string[];
}

export declare type VulnerabilityFixCmd = {
    readonly type: 'vulnerabilityFix',
    readonly payload: VulnerabilityFixResult,
}

/** What the NuGet manager's webview is sent */
export declare type NuGetUiCmd =
    ErrorCmd |
    SearchResultsCmd |
    NugetDataCmd |
    NugetOpenAtCmd |
    NugetSettingsCmd |
    ConsolidatePackagesCmd |
    InstallCompleteCmd |
    UninstallCompleteCmd |
    BulkUpdateCompleteCmd |
    BulkConsolidateCompleteCmd |
    PackageIconCmd |
    PackageReadmeCmd |
    DependencyPathsCmd |
    VulnerabilityFixCmd |
    PackageAdvisoriesCmd |
    PackageSourceVersionsCmd |
    TransitiveDetailsCmd |
    PackageDetailsCmd |
    PackageSourcesCmd |
    SourceFolderPickedCmd;
