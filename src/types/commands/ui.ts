import { ToolbarState } from "../toolbar"
import { DiagnosticMarkers, NodeType, ProjectNode } from ".."
import { LateSources, LocalNuGetPackage, ManagedSource, NuGetPackage, PackageAdvisories, ProjectInfo } from "../nuget"
import { SourceMapping } from "../../services/nuget/packageSourceMapping"
import { NodeIdString } from "../nodeId"
import { IconThemePayload } from "../iconTheme"

export declare type ErrorCmd = {
    readonly type: 'error',
    readonly payload: {
        readonly message: string
    }
}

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
    /** With the setting `shinobi.nuget.packageSources`: Package Source Mapping (patterns by source name), empty without one */
    readonly sourceMapping?: SourceMapping;
    /** The setting `shinobi.nuget.packageSources` is on: the Sources tab shows */
    readonly manageSources?: boolean;
    /** The data of the last time while the new is worked out: shown, but nothing can be changed yet */
    readonly stale?: boolean;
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
        readonly packageId: string
    }
}

export declare type UninstallCompleteCmd = {
    readonly type: 'uninstallComplete',
    readonly payload: {
        readonly success: boolean,
        readonly packageId: string
    }
}

export declare type BulkUpdateCompleteCmd = {
    readonly type: 'bulkUpdateComplete',
    readonly payload: {
        readonly success: boolean,
        readonly error?: string
    }
}

export declare type BulkConsolidateCompleteCmd = {
    readonly type: 'bulkConsolidateComplete',
    readonly payload: {
        readonly success: boolean,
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

export declare type HideLoadingCmd = {
    readonly type: 'hideLoading'
}

export declare type ActiveFileChangedCmd = {
    readonly type: 'activeFileChanged'
    readonly payload: {
        readonly filePath: string
    }
}

export declare type SolutionDataCmd = {
    readonly type: 'solutionData',
    readonly payload: {
        readonly projects: ProjectNode[]
    }
}

export declare type AddTemporaryNodeCmd = {
    readonly type: 'addTemporaryNode',
    readonly payload: {
        readonly nodeId: NodeIdString,
        readonly nodeType: NodeType,
        readonly parentNodeId: NodeIdString
    }
}

export declare type RemoveTemporaryNodesCmd = {
    readonly type: 'removeTemporaryNodes',
    readonly payload: {
        readonly parentPath: string,
    }
}

/** Takes one name row of New File / New Folder out of the tree (its name was refused, nothing was created) */
export declare type RemoveTemporaryNodeCmd = {
    readonly type: 'removeTemporaryNode',
    readonly payload: {
        readonly nodeId: NodeIdString,
    }
}

export declare type StartRenameCmd = {
    readonly type: 'startRename',
    readonly payload: {
        readonly nodeId: NodeIdString,
    }
}

/** Selects, focuses and scrolls to a tree node, e.g. after "Sync with Active Document" or a drop */
export declare type SelectNodeCmd = {
    readonly type: 'selectNode',
    readonly payload: {
        readonly nodeId: NodeIdString,
        /** All nodes to select, `nodeId` among them (the nodes a drop moved); without it only `nodeId` */
        readonly nodeIds?: readonly NodeIdString[],
        /** Move the keyboard focus to the tree; not when only following the active editor */
        readonly focus?: boolean,
        /** The nodes a drop moved: the tree ignores it when the user has selected something since the drop */
        readonly afterDrop?: boolean,
    }
}

export declare type DiagnosticsCmd = {
    readonly type: 'diagnostics',
    readonly payload: {
        readonly markers: DiagnosticMarkers,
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

export declare type IconThemeCmd = {
    readonly type: 'iconTheme',
    readonly payload: {
        readonly theme: IconThemePayload | null,
    }
}

/** What the toolbar above the tree shows: configuration, framework or startup profile, Show All Files */
export declare type ToolbarStateCmd = {
    readonly type: 'toolbarState',
    readonly payload: ToolbarState
}

export declare type UICmd =
    ErrorCmd |
    SearchResultsCmd |
    NugetDataCmd |
    NugetOpenAtCmd |
    ConsolidatePackagesCmd |
    InstallCompleteCmd |
    UninstallCompleteCmd |
    BulkUpdateCompleteCmd |
    BulkConsolidateCompleteCmd |
    PackageIconCmd |
    PackageReadmeCmd |
    HideLoadingCmd |
    ActiveFileChangedCmd |
    SolutionDataCmd |
    AddTemporaryNodeCmd |
    RemoveTemporaryNodesCmd |
    RemoveTemporaryNodeCmd |
    StartRenameCmd |
    SelectNodeCmd |
    DiagnosticsCmd |
    DependencyPathsCmd |
    IconThemeCmd |
    ToolbarStateCmd |
    PackageAdvisoriesCmd |
    PackageSourceVersionsCmd |
    PackageSourcesCmd |
    SourceFolderPickedCmd;
