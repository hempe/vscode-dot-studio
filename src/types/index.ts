/**
 * Extension-side type definitions
 * These use the extension's branded NodeIdString type
 */

import { Dependency } from "../parsers/projectFileParser";
import { NodeId } from "../services/solution/nodeIdService";
import { NodeIdString } from "./nodeId";

export type NodeType = NodeId['type'];

/**
 * Extension-side ProjectChild interface using extension's NodeIdString
 */
export interface ProjectChild {
    readonly type: NodeType;
    readonly name: string;
    readonly nodeId: NodeIdString;
    readonly hasChildren?: boolean;
    readonly expanded?: boolean;
    readonly children?: ProjectChild[];
    readonly isLoaded?: boolean;
    /** Distinguishes nodes of the same type for context menus, e.g. the dependency category */
    readonly contextValue?: string;
    /** Files the project does not contain (greyed out) or contains from elsewhere (link overlay); undefined for ordinary items */
    readonly itemState?: 'excluded' | 'linked' | 'missing';
    /** Packages under Dependencies: a newer stable version (shown muted after the name) */
    readonly newerVersion?: string;
    /** F# files and folders in the compile order: whether they can move up and down in it (Move Up / Move Down, Add Above / Below) */
    readonly compileOrder?: CompileOrderMoves;
}

/** Where an F# file or folder can move in the compile order: up, down (both false when it is alone in its folder) */
export interface CompileOrderMoves {
    readonly up: boolean;
    readonly down: boolean;
}

/**
 * Extension-side ProjectNode interface using extension's NodeIdString
 */
export interface ProjectNode {
    // is this needed?
    readonly type: NodeType;
    readonly name: string;
    children?: ProjectNode[];
    expanded?: boolean;
    readonly isSolutionFolder?: boolean;
    readonly projectDependencies?: Dependency[];
    readonly frameworks?: string[];
    readonly typeGuid?: string;
    readonly isLoaded?: boolean;
    hasChildren?: boolean;
    readonly isLoading?: boolean;
    readonly isStartupProject?: boolean;
    /** Projects the user unloaded: greyed out, collapsed, left out of solution builds */
    readonly isUnloaded?: boolean;
    /** Projects the solution lists whose file is missing on disk (Visual Studio's "unavailable"): greyed out, left out of builds */
    readonly isUnavailable?: boolean;
    /** The solution is Visual Studio's temporary one (a folder or project opened without a solution), not saved yet */
    readonly unsaved?: boolean;
    /** The solution node while a solution filter (`.slnf`) is open: the filter's name (file name without `.slnf`) */
    readonly filterName?: string;
    /** The solution node while a solution filter is open: how many of its projects are loaded ("3 of 10 projects") */
    readonly loadedProjects?: number;
    /** The solution node while a solution filter is open: how many projects the solution has */
    readonly totalProjects?: number;
    /** The solution node: some of its projects are unloaded (Save As Solution Filter, Show/Hide Unloaded Projects) */
    readonly hasUnloadedProjects?: boolean;
    /** The solution node: unloaded projects are shown in the tree now (Hide Unloaded Projects in the menu, else Show) */
    readonly showsUnloaded?: boolean;
    /** The solution node: Show All Files is on, which shows unloaded projects anyway (no Show/Hide Unloaded Projects then) */
    readonly showsAllFiles?: boolean;
    /** Loaded project nodes: a project they reference (directly or not) is unloaded (Load Direct Dependencies / Entire Dependency Tree) */
    readonly hasUnloadedDependencies?: boolean;
    /** Files the project does not contain (greyed out) or contains from elsewhere (link overlay); undefined for ordinary items */
    readonly itemState?: 'excluded' | 'linked' | 'missing';
    /** Project nodes of test projects: they and everything in them get Run Tests / Debug Tests */
    readonly isTestProject?: boolean;
    /** Packages under Dependencies: a newer stable version, as the NuGet manager's Updates tab finds it (shown muted after the name) */
    readonly newerVersion?: string;
    /** Project nodes of web projects (the web SDK): a web icon, as in Visual Studio */
    readonly isWebProject?: boolean;
    /** Project nodes of MSBuild projects that are not .NET projects: JavaScript (`.esproj`), SQL (`.sqlproj`), any other; their icon */
    readonly projectKind?: 'javascript' | 'sql' | 'msbuild';
    /** Such a project MSBuild could not evaluate here: the tree shows its files without MSBuild (a .NET project: its folder; another kind: what its project file lists), the tooltip says so */
    readonly filesFromDisk?: boolean;
    /** F# files and folders in the compile order: Add Above / Below, and Move Up / Down where they can move */
    readonly compileOrder?: CompileOrderMoves;
    /** Project nodes that reference Entity Framework Core: their menu has the Entity Framework submenu */
    readonly usesEntityFramework?: boolean;
    /** Project nodes that reference Entity Framework 6 (`EntityFramework`): the migration commands with ef6 */
    readonly usesEntityFramework6?: boolean;
    /** Loaded C# project nodes: Entity Framework > Reverse Engineer... can generate code into them */
    readonly canReverseEngineer?: boolean;
    /** Project nodes with an EF Core Power Tools configuration (`efpt.config.json`): Entity Framework > Refresh from Database */
    readonly hasEfptConfig?: boolean;
    /** Web and worker project nodes that can get Add > .NET Aspire Orchestrator Support */
    readonly canAddAspireOrchestration?: boolean;
    readonly nodeId: NodeIdString;
    /** File name of solution and project nodes (`Api.csproj`), whose `name` has no extension */
    readonly fileName?: string;
    readonly isTemporary?: boolean;
    readonly isEditing?: boolean;
    /** Distinguishes nodes of the same type for context menus, e.g. the dependency category */
    readonly contextValue?: string;
}

export interface SolutionData {
    readonly projects: ProjectNode[];
}

/** Diagnostic counts of a file, or rolled up for a tree node */
export interface DiagnosticCounts {
    readonly errors: number;
    readonly warnings: number;
    readonly infos: number;
}

/** Error/warning/info marker of a Solution Explorer node; `severity` is the most severe non-zero count */
export interface NodeMarker extends DiagnosticCounts {
    readonly severity: 'error' | 'warning' | 'info';
}

/** Markers keyed by node ID; nodes without diagnostics are absent */
export type DiagnosticMarkers = Readonly<Record<NodeIdString, NodeMarker>>;

export type Mutable<T> = {
    -readonly [P in keyof T]: T[P];
};
