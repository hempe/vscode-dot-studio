import { ToolbarState } from "../toolbar"
import { DiagnosticMarkers, NodeType, ProjectNode } from ".."
import { NodeIdString } from "../nodeId"
import { IconThemePayload } from "../iconTheme"

export declare type ErrorCmd = {
    readonly type: 'error',
    readonly payload: {
        readonly message: string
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

/** What the Solution Explorer's webview is sent */
/** Recent Projects and Solutions, pinned ones first, then newest first: the Solution Explorer lists them while no solution is open */
export declare type RecentSolutionsCmd = {
    readonly type: 'recentSolutions',
    readonly payload: {
        readonly items: readonly RecentSolutionItem[]
    }
}

export interface RecentSolutionItem {
    /** The file: what `openRecentSolution` sends back */
    readonly path: string
    /** Its name and the folder it is in, as shown */
    readonly name: string
    readonly folder: string
    /** Pinned to the top (Visual Studio's start window): listed first */
    readonly pinned: boolean
}

export declare type SolutionUiCmd =
    ErrorCmd |
    HideLoadingCmd |
    ActiveFileChangedCmd |
    SolutionDataCmd |
    AddTemporaryNodeCmd |
    RemoveTemporaryNodesCmd |
    RemoveTemporaryNodeCmd |
    StartRenameCmd |
    SelectNodeCmd |
    DiagnosticsCmd |
    IconThemeCmd |
    ToolbarStateCmd |
    RecentSolutionsCmd;
