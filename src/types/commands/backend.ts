import { NodeType } from "..";
import { NodeIdString } from "../nodeId";
import { ProjectActionCmd, isProjectAction } from "./project-action";
import { TOOLBAR_ACTIONS, TOOLBAR_CHOICES, ToolbarAction, ToolbarChoice } from "../toolbar";
import { MessageSchema, is } from "../messageSchema";

export declare type GetSolutionDataCmd = {
    readonly type: 'getSolutionData'
}

/** The empty view's "Getting started" link: VS Code's walkthrough of this extension */
export declare type OpenGettingStartedCmd = {
    readonly type: 'openGettingStarted'
}

export declare type ProjectActionBackendCmd = {
    readonly type: 'projectAction',
    readonly payload: ProjectActionCmd
}

export declare type ExpandNodeCmd = {
    readonly type: 'expandNode',
    readonly payload: {
        readonly nodeId: NodeIdString,
    }
}

export declare type CollapseNodeCmd = {
    readonly type: 'collapseNode',
    readonly payload: {
        readonly nodeId: NodeIdString,
    }
}

/** Focused tree node while the tree has keyboard focus and no rename is in progress; empty otherwise */
export declare type TreeFocusChangedCmd = {
    readonly type: 'treeFocusChanged',
    readonly payload: {
        readonly nodeId?: NodeIdString,
        readonly nodeType?: NodeType
    }
}

/** The nodes selected in the tree (Ctrl/Shift+click), for commands that act on all of them */
export declare type TreeSelectionChangedCmd = {
    readonly type: 'treeSelectionChanged',
    readonly payload: {
        readonly nodeIds: NodeIdString[]
    }
}

/** Drag & drop in the tree: the dragged nodes that fit the target; the extension checks the drop again */
export declare type MoveNodesCmd = {
    readonly type: 'moveNodes',
    readonly payload: {
        readonly nodeIds: NodeIdString[],
        readonly targetNodeId: NodeIdString,
        /** Ctrl (Cmd on macOS) was held over files and folders */
        readonly copy: boolean
    }
}

/** A button of the toolbar above the tree */
export declare type ToolbarActionCmd = {
    readonly type: 'toolbarAction',
    readonly payload: {
        readonly action: ToolbarAction
    } | {
        /** A choice of the configuration menu: the configuration or platform picked */
        readonly action: ToolbarChoice
        readonly value: string
    }
}

/** An entry of the recent projects and solutions shown when no solution is open: open it (the host opens only files of its list) */
export declare type OpenRecentSolutionCmd = {
    readonly type: 'openRecentSolution',
    readonly payload: {
        readonly path: string
        /** Ctrl+click (Cmd+click on macOS): in a new window */
        readonly newWindow?: boolean
    }
}

/** Pin to Top / Unpin on an entry of the recent projects and solutions (the host changes only files of its list) */
export declare type PinRecentSolutionCmd = {
    readonly type: 'pinRecentSolution',
    readonly payload: {
        readonly path: string
        readonly pinned: boolean
    }
}

/** What the Solution Explorer's webview sends (`SolutionWebviewProvider` handles every type) */
export declare type SolutionBackendCmd =
    GetSolutionDataCmd |
    ProjectActionBackendCmd |
    ExpandNodeCmd |
    CollapseNodeCmd |
    TreeFocusChangedCmd |
    TreeSelectionChangedCmd |
    MoveNodesCmd |
    ToolbarActionCmd |
    OpenGettingStartedCmd |
    OpenRecentSolutionCmd |
    PinRecentSolutionCmd;

/** The Solution Explorer's messages as `SolutionWebviewProvider` checks them where they arrive (see types/messageSchema.ts) */
export const solutionBackendSchema: MessageSchema<SolutionBackendCmd> = {
    getSolutionData: {},
    openGettingStarted: {},
    projectAction: { payload: isProjectAction },
    expandNode: { payload: is.object<ExpandNodeCmd['payload']>({ nodeId: is.string }) },
    collapseNode: { payload: is.object<CollapseNodeCmd['payload']>({ nodeId: is.string }) },
    treeFocusChanged: { payload: is.object<TreeFocusChangedCmd['payload']>({ nodeId: is.optional(is.string), nodeType: is.optional(is.string) }) },
    treeSelectionChanged: { payload: is.object<TreeSelectionChangedCmd['payload']>({ nodeIds: is.array(is.string) }) },
    moveNodes: { payload: is.object<MoveNodesCmd['payload']>({ nodeIds: is.array(is.string), targetNodeId: is.string, copy: is.optional(is.boolean) }) },
    openRecentSolution: { payload: is.object<OpenRecentSolutionCmd['payload']>({ path: is.string, newWindow: is.optional(is.boolean) }) },
    pinRecentSolution: { payload: is.object<PinRecentSolutionCmd['payload']>({ path: is.string, pinned: is.boolean }) },
    toolbarAction: {
        payload: is.either(
            is.object<{ readonly action: ToolbarAction }>({ action: is.literal(...TOOLBAR_ACTIONS) }),
            is.object<{ readonly action: ToolbarChoice; readonly value: string }>({ action: is.literal(...TOOLBAR_CHOICES), value: is.string }),
        ),
    },
};
