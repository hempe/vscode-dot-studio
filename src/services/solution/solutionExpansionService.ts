import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { UnloadedProjects } from './unloadedProjects';
import { SolutionService } from './solutionService';
import { SolutionTreeService } from './solutionTreeService';
import { NodeIdService } from './nodeIdService';
import { NodeType, ProjectNode } from '../../types';
import { Project } from '../../core/Project';
import { NodeIdString } from '../../types/nodeId';
import { contributedChildren } from './treeNodeContributors';
import { pathKey } from '../project/items/projectItems';

const log = logger('SolutionExpansionService');

/**
 * The open rows of the tree per solution, as Visual Studio keeps them in each solution's .suo: solution file (or the solution filter
 * that was opened) → node ids (workspace state)
 */
const EXPANDED_BY_SOLUTION_KEY = 'solutionTreeExpandedBySolution';
/**
 * Before 2.0: one set of open rows for every solution of the workspace. Given to the solution open when the map above is first made,
 * and kept after that as the open rows of the solution open now: what a version before 2.0 reads when someone goes back to it
 */
const LEGACY_EXPANDED_KEY = 'solutionTreeExpanded';
/** 2.0 before its release: the solutions this workspace had shown, by node id (read once, with the set above; no release reads it) */
const LEGACY_SHOWN_KEY = 'solutionTreeShown';

/** The key of a solution or filter file in the stored map: case does not count where the file system ignores it */
export const expansionStateKey = (file: string) => pathKey(path.normalize(file));
const solutionKey = expansionStateKey;

/** What the expansion state needs of the extension context */
type StateContext = Pick<vscode.ExtensionContext, 'workspaceState'>;

/** Where a drop went and what it moved or copied, to show them once the tree is rebuilt */
export interface DropResult {
    /** The node the drop went into (for a file target the folder or project it is in) */
    readonly container: NodeIdString;
    /**
     * In drop order: the path of projects, files, folders and solution items, the name of solution folders (the ids
     * of solution folders and solution items change with their parent, so they are found again by these)
     */
    readonly nodes: readonly { readonly type: NodeType; readonly key: string }[];
}

/** The `DropResult` key of a tree node: its type with its name (solution folders) or path */
function dropKey(node: ProjectNode): string | undefined {
    try {
        const id = NodeIdService.parse(node.nodeId);
        return `${id.type}|${id.type === 'solutionFolder' ? id.name : id.path}`;
    } catch {
        return undefined;
    }
}

/**
 * Service responsible for handling node expansion/collapse operations
 * Extracted from SolutionWebviewProvider to improve maintainability
 */
export class SolutionExpansionService {

    /**
     * Handles expanding a node in the solution tree
     */
    static async handleExpandNode(
        nodeId: NodeIdString,
        cachedSolutionData: ProjectNode[] | null,
        updateWebviewCallback: () => Promise<void>,
        context: vscode.ExtensionContext
    ): Promise<void> {
        try {
            const node = NodeIdService.parse(nodeId);
            const solution = SolutionService.getActiveSolution();
            if (!solution) {
                log.warn('No active solution for expand operation');
                return;
            }

            // An unloaded project has no children until it is reloaded, an unavailable one (its file is missing) none at all
            if (node.type === 'project' && node.path && (UnloadedProjects.isUnloaded(solution.solutionPath, node.path)
                || SolutionTreeService.findNodeById(nodeId, cachedSolutionData ?? [])?.isUnavailable)) {
                return;
            }

            // First, set loading state and send updated tree
            await this._updateNodeExpansionState(nodeId, true, undefined, cachedSolutionData, true);
            // Remembered open at once, not only once its children are there: a tree rebuilt meanwhile (a file change, a build's output)
            // restores the open rows from what is remembered, and showed this one closed again (the analyzers ask MSBuild, seconds)
            const openNow = this.getExpansionState(context);
            if (!openNow.has(nodeId)) {
                openNow.add(nodeId);
                this.saveExpansionState(openNow, context);
            }
            await updateWebviewCallback();

            let children: ProjectNode[] = [];
            // The features' nodes (analyzers, packages, gRPC and OpenAPI references) expand to what MSBuild and the last restore report
            const dependencyNodes = await contributedChildren(node);

            if (dependencyNodes) {
                children = SolutionTreeService.convertProjectChildrenToProjectNodes(dependencyNodes);
            } else if (node.type === 'solution') {
                // Solution is always expanded when loaded, but check if we need to restore state
                const existingNode = SolutionTreeService.findNodeById(nodeId, cachedSolutionData || []);
                if (existingNode?.children) {
                    log.debug(`Re-expanding solution node: ${nodeId}`);

                    // Restore expansion states for all projects
                    for (const child of existingNode.children) {
                        if (child.type === 'project' && child.expanded) {
                            const projectPath = NodeIdService.parse(child.nodeId).path;
                            if (!projectPath) {
                                log.error(`Could not extract project path from expansion ID: ${child.nodeId}`);
                                continue;
                            }
                            const project = solution.getProject(projectPath);
                            if (project) {
                                // Refresh any expanded folders to catch file system changes
                                await this._refreshExpandedFolders(child.children || [], project);
                            }
                        }
                    }
                }
            } else if (node.type === 'project') {
                const projectPath = node.path;
                if (!projectPath) {
                    log.error(`Could not extract project path from expansion ID: ${nodeId}`);
                    return;
                }

                const existingNode = SolutionTreeService.findNodeById(nodeId, cachedSolutionData || []);
                const project = solution.getProject(projectPath);
                if (project) {
                    const rootChildren = await project.getRootChildren();
                    children = SolutionTreeService.convertProjectChildrenToProjectNodes(rootChildren);

                    if (existingNode?.children && existingNode.children.length > 0) {
                        // Merge with existing expansion states
                        children = this._mergeWithExistingExpansionStates(children, existingNode.children);

                        // Refresh any expanded folders to catch file system changes
                        await this._refreshExpandedFolders(children, project);
                    }

                    // Create lazy folder watcher for the project root directory
                    const projectDir = require('path').dirname(projectPath);
                    if (project.createFolderWatcher) {
                        project.createFolderWatcher(projectDir);
                    }
                }
            } else if (node.type === 'dependencies') {
                // Expanding a Dependencies node - extract project path from expansion ID
                const path = node.path;
                if (!path) {
                    log.error(`Could not extract project path from dependencies expansion ID: ${nodeId}`);
                    return;
                }

                const project = solution.getProject(path);
                if (project) {
                    const dependencies = project.getDependencies();
                    children = SolutionTreeService.convertProjectChildrenToProjectNodes(dependencies);
                }
            } else if (node.type === 'dependencyCategory') {
                // Expanding a Dependency Category node - extract project path from expansion ID
                const path = node.path;
                if (!path) {
                    log.error(`Could not extract project path from dependency category expansion ID: ${nodeId}`);
                    return;
                }

                const project = solution.getProject(path);
                if (project) {
                    try {
                        const categoryDependencies = project.getDependenciesByCategory(node);
                        children = SolutionTreeService.convertProjectChildrenToProjectNodes(categoryDependencies);
                    } catch (error) {
                        log.error(`Failed to parse nodeId for dependency category: ${nodeId}`, error);
                    }
                }
            }
            else if (node.type === 'folder') {
                // Expanding a folder within a project - extract paths from nodeId
                const path = node.path;

                if (!path) {
                    log.error(`Could not extract paths from folder expansion ID: ${nodeId}`);
                    return;
                }

                // A folder of a nested project's folder in the outer project's tree names the outer project
                const project = solution.getProject(node.project ?? path);
                if (project) {
                    const folderChildren = await project.getFolderChildren(path);
                    children = SolutionTreeService.convertProjectChildrenToProjectNodes(folderChildren);

                    // Create lazy folder watcher for this expanded folder
                    if (project.createFolderWatcher) {
                        project.createFolderWatcher(path);
                    }
                }
            } else if (node.type === 'solutionFolder') {
                // Expanding a solution folder - get its children from the solution tree
                if (cachedSolutionData) {
                    const solutionFolderNode = SolutionTreeService.findNodeById(nodeId, cachedSolutionData);
                    if (solutionFolderNode?.children) {
                        children = solutionFolderNode.children;
                    }
                }
            }

            const expandedIds = this.getExpansionState(context);
            // Only nodes whose children load on demand get new ones; the solution's are there from the start, and
            // nested files (Index.cshtml.cs under Index.cshtml) come with their parent
            const loadsChildren = !['solution', 'file', 'solutionItem', 'generatedFile'].includes(node.type);
            await this._updateNodeExpansionState(nodeId, true, loadsChildren ? children : undefined, cachedSolutionData, false, expandedIds);
            if (cachedSolutionData) {
                await this._loadOpenDescendants(SolutionTreeService.findNodeById(nodeId, cachedSolutionData), expandedIds, cachedSolutionData);
            }

            // Update expansion state in persistent storage
            const expandedNodes = this.getExpandedNodePaths(cachedSolutionData || []);

            this.saveExpansionState(expandedNodes, context);

            await updateWebviewCallback();

        } catch (error) {
            log.error('Error expanding node:', error);
            // Reset loading state on error
            await this._updateNodeExpansionState(nodeId, false, undefined, cachedSolutionData, false);
            const open = this.getExpansionState(context);
            if (open.delete(nodeId)) {
                this.saveExpansionState(open, context);
            }
            await updateWebviewCallback();
        }
    }

    /**
     * Handles collapsing a node in the solution tree
     */
    static async handleCollapseNode(
        nodeId: NodeIdString,
        cachedSolutionData: ProjectNode[] | null,
        updateWebviewCallback: () => Promise<void>,
        context: vscode.ExtensionContext
    ): Promise<void> {
        try {
            const solution = SolutionService.getActiveSolution();
            if (!solution) {
                log.warn('No active solution for collapse operation');
                return;
            }

            const node = NodeIdService.parse(nodeId);
            if (!node) {
                log.error(`Could not parse nodeId for collapse: ${nodeId}`);
                return;
            }
            const nodeType = node.type;
            if (nodeType === 'folder') {
                const pathPortion = node.path;
                if (pathPortion) {
                    const colonIndex = pathPortion.indexOf(':');
                    if (colonIndex !== -1) {
                        const projectPath = pathPortion.substring(0, colonIndex);
                        const folderPath = pathPortion.substring(colonIndex + 1);

                        const projects = solution.getDotNetProjects();
                        for (const project of projects) {
                            if (project.projectPath === projectPath) {
                                project.collapseFolder(folderPath);
                                // Remove lazy folder watcher for this collapsed folder
                                // Note: This would need to be implemented in Project class
                                break;
                            }
                        }
                    }
                }
            }

            // Update backend state: set expanded = false (but preserve children for re-expansion)
            await this._updateNodeExpansionState(nodeId, false, undefined, cachedSolutionData, false);

            // Update expansion state in persistent storage
            const expandedNodes = this.getExpansionState(context);
            if (!expandedNodes.delete(nodeId))
                return; // Node was not in expanded set, no need to update storage

            this.saveExpansionState(expandedNodes, context);

            await updateWebviewCallback();

        } catch (error) {
            log.error('Error collapsing node:', error);
        }
    }

    /** Visual Studio's "Collapse All": collapses every node but the solution, which keeps showing its projects */
    static collapseAll(nodes: ProjectNode[], context: vscode.ExtensionContext): void {
        const collapse = (list: ProjectNode[]) => list.forEach(node => {
            if (node.type !== 'solution') {
                node.expanded = false;
            }
            if (node.children) {
                collapse(node.children);
            }
        });
        collapse(nodes);
        this.saveExpansionState(new Set(nodes.filter(node => node.type === 'solution' && node.expanded).map(node => node.nodeId)), context);
    }

    /**
     * Visual Studio's "Sync with Active Document": expands the solution folders, project, folders and parent
     * file down to a file, loading their children where needed, and remembers them as expanded.
     * When projects are nested in each other's directories, the innermost project wins.
     * Returns the node of the file, or undefined when the file isn't in the solution.
     */
    static async revealPath(
        filePath: string,
        nodes: ProjectNode[],
        context: vscode.ExtensionContext,
        loadChildren: (node: ProjectNode) => Promise<ProjectNode[]> = node => this._loadChildren(node)
    ): Promise<NodeIdString | undefined> {
        const isUnder = (dir: string) => filePath.startsWith(dir) && (filePath[dir.length] === '/' || filePath[dir.length] === path.sep);
        const chains: ProjectNode[][] = [];

        const walk = async (list: ProjectNode[], chain: ProjectNode[]): Promise<void> => {
            for (const node of list) {
                const nodePath = NodeIdService.parse(node.nodeId).path;
                let descend: boolean;
                switch (node.type) {
                    case 'solution':
                    case 'solutionFolder': descend = true; break;
                    case 'project': descend = !!nodePath && isUnder(path.dirname(nodePath)); break;
                    case 'folder': descend = !!nodePath && isUnder(nodePath); break;
                    case 'file':
                    case 'solutionItem':
                        if (nodePath === filePath) {
                            chains.push([...chain, node]);
                            continue;
                        }
                        // Nested files (Index.cshtml.cs under Index.cshtml) come with their parent
                        descend = !!node.children?.length;
                        break;
                    default: descend = false;
                }
                if (!descend) {
                    continue;
                }
                if (!node.children?.length && (node.type === 'project' || node.type === 'folder')) {
                    node.children = await loadChildren(node);
                    node.hasChildren = node.children.length > 0;
                }
                await walk(node.children ?? [], [...chain, node]);
            }
        };
        await walk(nodes, []);

        const projectDepth = (chain: ProjectNode[]) => {
            const project = chain.find(node => node.type === 'project');
            return project ? NodeIdService.parse(project.nodeId).path.length : 0;
        };
        const chain = chains.sort((a, b) => projectDepth(b) - projectDepth(a) || a.length - b.length)[0];
        if (!chain) {
            return undefined;
        }

        const expanded = this.getExpansionState(context);
        for (const node of chain.slice(0, -1)) {
            node.expanded = true;
            expanded.add(node.nodeId);
        }
        this.saveExpansionState(expanded, context);
        return chain[chain.length - 1].nodeId;
    }

    /**
     * After a drop, like Visual Studio: opens the node the drop went into (loading its children where needed) and
     * remembers it as expanded, then returns the ids of the moved nodes below it, in drop order. Empty when the tree
     * does not have that node or does not show the moved nodes (yet).
     * @param open false: only look for the moved nodes (the node was opened before, the user may have closed it since)
     */
    static async revealDrop(
        drop: DropResult,
        nodes: ProjectNode[],
        context: vscode.ExtensionContext,
        open = true,
        loadChildren: (node: ProjectNode) => Promise<ProjectNode[]> = node => this._loadChildren(node)
    ): Promise<NodeIdString[]> {
        const container = SolutionTreeService.findNodeById(drop.container, nodes);
        if (!container) {
            return [];
        }
        if (open) {
            if (!container.children?.length && (container.type === 'project' || container.type === 'folder')) {
                container.children = await loadChildren(container);
                container.hasChildren = container.children.length > 0;
            }
            container.expanded = true;
            const expanded = this.getExpansionState(context);
            expanded.add(container.nodeId);
            this.saveExpansionState(expanded, context);
        }

        // Below the container, nested files included (a moved Index.cshtml.cs shows under Index.cshtml)
        const below = new Map<string, NodeIdString>();
        const walk = (list: ProjectNode[] | undefined) => list?.forEach(node => {
            const key = dropKey(node);
            if (key && !below.has(key)) {
                below.set(key, node.nodeId);
            }
            walk(node.children);
        });
        walk(container.children);
        return drop.nodes.map(node => below.get(`${node.type}|${node.key}`)).filter((id): id is NodeIdString => !!id);
    }

    /** The names of the solution folders from the top down to the node (itself included for a solution folder); undefined when it is not in the tree */
    static solutionFolderPath(nodeId: NodeIdString, nodes: ProjectNode[], parents: string[] = []): string[] | undefined {
        for (const node of nodes) {
            const here = node.type === 'solutionFolder' ? [...parents, node.name] : parents;
            if (node.nodeId === nodeId) {
                return here;
            }
            const found = node.children && this.solutionFolderPath(nodeId, node.children, here);
            if (found) {
                return found;
            }
        }
        return undefined;
    }

    /** The name paths of the open solution folders */
    static openSolutionFolderPaths(nodes: ProjectNode[], parents: string[] = []): string[][] {
        return nodes.flatMap(node => {
            const here = node.type === 'solutionFolder' ? [...parents, node.name] : parents;
            const below = this.openSolutionFolderPaths(node.children ?? [], here);
            return node.type === 'solutionFolder' && node.expanded ? [here, ...below] : below;
        });
    }

    /**
     * The folders of `open` after moving the folder `from` into `into` (a path, `[]`: the solution): a `.slnx` folder
     * without an Id has an id made from its path, so a moved folder and the folders in it have new ids and would show
     * collapsed; these are the paths to open again
     */
    static pathsAfterMove(open: readonly string[][], from: readonly string[], into: readonly string[]): string[][] {
        return open
            .filter(folder => from.every((name, i) => folder[i] === name))
            .map(folder => [...into, from[from.length - 1], ...folder.slice(from.length)]);
    }

    /** Opens the solution folders with these name paths (and remembers them as expanded); true when all were found */
    static openSolutionFolders(paths: readonly string[][], nodes: ProjectNode[], context: vscode.ExtensionContext): boolean {
        const expanded = this.getExpansionState(context);
        let all = true;
        for (const folderPath of paths) {
            let list: ProjectNode[] | undefined = nodes[0]?.type === 'solution' ? nodes[0].children : nodes;
            let node: ProjectNode | undefined;
            for (const name of folderPath) {
                node = list?.find(child => child.type === 'solutionFolder' && child.name === name);
                list = node?.children;
            }
            if (node) {
                node.expanded = true;
                expanded.add(node.nodeId);
            } else {
                all = false;
            }
        }
        this.saveExpansionState(expanded, context);
        return all;
    }

    /** Loads the children of a project or folder for revealing a file, with the watcher expanding by hand creates */
    private static async _loadChildren(node: ProjectNode): Promise<ProjectNode[]> {
        const nodePath = NodeIdService.parse(node.nodeId).path;
        const project = SolutionService.getActiveSolution()?.getProject(nodePath);
        if (!project) {
            return [];
        }
        const folder = node.type === 'project' ? path.dirname(nodePath) : nodePath;
        const children = node.type === 'project' ? await project.getRootChildren() : await project.getFolderChildren(nodePath);
        project.createFolderWatcher?.(folder);
        return SolutionTreeService.convertProjectChildrenToProjectNodes(children);
    }

    /**
     * Updates the expansion state of a node in the cached tree
     */
    private static async _updateNodeExpansionState(
        nodeId: NodeIdString,
        expanded: boolean,
        children?: ProjectNode[],
        cachedSolutionData?: ProjectNode[] | null,
        isLoading: boolean = false,
        expandedIds?: Set<NodeIdString>,
    ): Promise<void> {
        if (cachedSolutionData) {
            const updates: Partial<ProjectNode> = { expanded, isLoading: isLoading };
            if (children) {
                updates.children = children;
                updates.hasChildren = children.length > 0;
            }
            SolutionTreeService.updateNodeInTree(cachedSolutionData, nodeId, updates, expandedIds);
        }
    }

    /**
     * The rows below a node expanded by hand that are remembered open (marked open by `updateNodeInTree`) get their children, parents
     * first: without them they showed as open rows with nothing in them (a project of a solution shown the first time, whose folders
     * were open under another solution file of the same projects)
     */
    private static async _loadOpenDescendants(node: ProjectNode | null | undefined, expandedIds: Set<NodeIdString>, treeData: ProjectNode[]): Promise<void> {
        for (const child of node?.children ?? []) {
            if (!expandedIds.has(child.nodeId)) {
                continue;
            }
            child.expanded = true;
            if (!child.children?.length && !['solution', 'file', 'solutionItem', 'generatedFile'].includes(child.type)) {
                await this._loadChildrenForNode(child.nodeId, child.type, treeData);
            }
            await this._loadOpenDescendants(SolutionTreeService.findNodeById(child.nodeId, treeData), expandedIds, treeData);
        }
    }

    /**
     * Gets all expanded node IDs from the tree (prioritizes nodeId over path)
     */
    private static getExpandedNodePaths(nodes: ProjectNode[]): Set<NodeIdString> {

        const checkedIds = new Set<NodeIdString>();
        const expandedIds = new Set<NodeIdString>();

        const traverse = (nodeList: ProjectNode[], level: number = 0) => {
            for (const node of nodeList) {
                const nodeId = node.nodeId;
                if (checkedIds.has(nodeId)) continue;
                checkedIds.add(nodeId);
                if (node.expanded) expandedIds.add(nodeId);
                if (node.children) traverse(node.children, level + 1);
            }
        };

        traverse(nodes);

        return expandedIds;
    }

    /**
     * The file the open rows are remembered for: the solution filter when one is open (Visual Studio keeps a filter's user options
     * apart from its solution's), else the solution file. Undefined without an open solution.
     */
    private static _stateFile(): { file: string; solutionPath: string } | undefined {
        const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
        if (!solutionPath) {
            return undefined;
        }
        return { file: UnloadedProjects.activeFilter(solutionPath)?.filterPath ?? solutionPath, solutionPath };
    }

    private static _all(state: vscode.Memento): Record<string, NodeIdString[]> {
        return state.get<Record<string, NodeIdString[]>>(EXPANDED_BY_SOLUTION_KEY) ?? {};
    }

    /** Saves the open rows of the open solution (or filter) */
    static saveExpansionState(expandedNodes: Set<NodeIdString>, context: StateContext): void {
        const target = this._stateFile();
        if (!target) {
            return;
        }
        const all = this._all(context.workspaceState);
        const ids = Array.from(expandedNodes);
        void context.workspaceState.update(EXPANDED_BY_SOLUTION_KEY, { ...all, [solutionKey(target.file)]: ids });
        void context.workspaceState.update(LEGACY_EXPANDED_KEY, ids);
    }

    /** The old key holds the open rows of the solution open now (a version before 2.0 reads them) */
    private static _mirror(state: vscode.Memento, ids: readonly NodeIdString[]): void {
        const legacy = state.get<NodeIdString[]>(LEGACY_EXPANDED_KEY);
        if (!legacy || legacy.length !== ids.length || legacy.some((id, i) => id !== ids[i])) {
            void state.update(LEGACY_EXPANDED_KEY, [...ids]);
        }
    }

    /**
     * The open rows of the open solution (or filter). One not shown before opens expanded, as in Visual Studio: its row open with
     * its projects and solution folders listed, those closed; that is remembered at once, so a solution row closed on purpose stays
     * closed. A workspace from before 2.0 (one set for all solutions) gives its set to the solution open when it is first read.
     */
    static getExpansionState(context: StateContext): Set<NodeIdString> {
        const target = this._stateFile();
        if (!target) {
            return new Set();
        }
        const state = context.workspaceState;
        const all = this._all(state);
        const stored = all[solutionKey(target.file)];
        if (stored) {
            this._mirror(state, stored);
            return new Set(stored);
        }
        const solutionId = NodeIdService.generateSolutionId(target.solutionPath);
        // The old set is a solution's only before the map exists (a workspace from before 2.0); after that it mirrors the open solution
        const migrating = state.get(EXPANDED_BY_SOLUTION_KEY) === undefined;
        const legacy = migrating ? state.get<NodeIdString[]>(LEGACY_EXPANDED_KEY) : undefined;
        const legacyShown = migrating ? state.get<NodeIdString[]>(LEGACY_SHOWN_KEY) : undefined;
        const expanded = new Set<NodeIdString>(legacy ?? []);
        // Shown before: recorded as such, or (a version that did not record them) open rows remembered
        const shown = legacyShown ? legacyShown.includes(solutionId) : expanded.size > 0;
        if (!shown) {
            expanded.add(solutionId);
        }
        void state.update(EXPANDED_BY_SOLUTION_KEY, { ...all, [solutionKey(target.file)]: [...expanded] });
        this._mirror(state, [...expanded]);
        if (legacyShown !== undefined) {
            void state.update(LEGACY_SHOWN_KEY, undefined);
        }
        return expanded;
    }

    /** The workspace state, for what runs without the extension context (a renamed solution) */
    private static _state?: vscode.Memento;

    static initialize(state: vscode.Memento): void {
        this._state = state;
    }

    /**
     * A renamed solution file keeps its open rows: they move to the new file, and its solution row (whose node id changes with its
     * path) stays open or closed as it was, also in the sets of its filters
     */
    static async solutionRenamed(oldPath: string, newPath: string): Promise<void> {
        const state = this._state;
        if (!state) {
            return;
        }
        const oldId = NodeIdService.generateSolutionId(oldPath);
        const newId = NodeIdService.generateSolutionId(newPath);
        const all: Record<string, NodeIdString[]> = {};
        for (const [file, ids] of Object.entries(this._all(state))) {
            all[file] = ids.map(id => id === oldId ? newId : id);
        }
        const oldKey = solutionKey(oldPath);
        const newKey = solutionKey(newPath);
        if (oldKey !== newKey && all[oldKey]) {
            all[newKey] = all[oldKey];
            delete all[oldKey];
        }
        await state.update(EXPANDED_BY_SOLUTION_KEY, all);
        const legacy = state.get<NodeIdString[]>(LEGACY_EXPANDED_KEY);
        if (legacy?.includes(oldId)) {
            await state.update(LEGACY_EXPANDED_KEY, legacy.map(id => id === oldId ? newId : id));
        }
    }

    /**
     * Restores expansion states for a tree
     */
    static async restoreExpansionStates(
        treeData: ProjectNode[],
        context: StateContext
    ): Promise<Set<NodeIdString>> {

        try {

            // Log current tree structure for debugging
            const logTreeStructure = (nodes: any[], indent = 0) => {
                for (const node of nodes) {
                    if (node.children && node.children.length > 0) {
                        logTreeStructure(node.children, indent + 1);
                    }
                }
            };
            logTreeStructure(treeData);

            // Get saved expansion paths from workspace state
            const expansionPaths = this.getExpansionState(context);

            if (!expansionPaths || expansionPaths.size === 0) {
                return new Set();
            }


            log.debug(`Restoring expansion states for ${expansionPaths.size} nodes:`);

            // Filter out broken/old nodeIds and track valid ones
            const validExpansionPaths = new Set<NodeIdString>();
            const brokenNodeIds: NodeIdString[] = [];

            for (const expandedId of expansionPaths) {
                // Try to parse the nodeId to see if it's valid
                try {
                    // First check if it's an old string-based nodeId
                    if (!NodeIdService.isValid(expandedId)) {
                        log.debug(`Removing old string-based nodeId: ${expandedId}`);
                        brokenNodeIds.push(expandedId);
                        continue;
                    }

                    // Try to parse as new format
                    const node = NodeIdService.parse(expandedId);

                    // Check if the node actually exists in the tree
                    const nodeType = node.type;
                    if (nodeType === 'temporary') {
                        // The node of a file or folder being created: it never exists again
                        brokenNodeIds.push(expandedId);
                    } else if (nodeType) {
                        validExpansionPaths.add(expandedId);
                    } else {
                        log.debug(`Removing nodeId not found in tree: ${expandedId}`);
                        brokenNodeIds.push(expandedId);
                    }
                } catch (error) {
                    log.debug(`Removing invalid nodeId: ${expandedId} - ${error}`);
                    brokenNodeIds.push(expandedId);
                }
            }

            // Clean up broken nodeIds from saved state
            if (brokenNodeIds.length > 0) {
                log.debug(`Cleaning up ${brokenNodeIds.length} broken/outdated nodeIds from expansion state`);
                this.saveExpansionState(validExpansionPaths, context);
            }

            await this._open(validExpansionPaths, treeData);
            // Log final tree structure after restoration
            logTreeStructure(treeData);
            return validExpansionPaths;
        } catch (error) {
            log.error('Error restoring expansion states:', error);
            return new Set();
        }
    }

    /**
     * Rows opened or closed while the tree was rebuilt: restoreExpansionStates read the open rows before the user changed them (a
     * Collapse All, a row opened while a file change rebuilt the tree), so the rebuilt tree is brought to what is remembered now. Call it
     * right before the tree becomes the shown one: after its last check it returns without waiting for anything.
     */
    static async followChangesSince(applied: Set<NodeIdString>, treeData: ProjectNode[], context: StateContext): Promise<void> {
        let done = applied;
        // a few rounds: each may load children, and the user may go on meanwhile
        for (let round = 0; round < 5; round++) {
            const now = this.getExpansionState(context);
            const opened = [...now].filter(id => !done.has(id));
            const closed = [...done].filter(id => !now.has(id));
            if (opened.length === 0 && closed.length === 0) {
                return;
            }
            for (const id of closed) {
                SolutionTreeService.updateNodeInTree(treeData, id, { expanded: false });
            }
            done = now;
            if (opened.length > 0) {
                await this._open(new Set(opened), treeData);
            }
        }
    }

    /** Opens the rows `ids` in the tree and loads their children */
    private static async _open(ids: Set<NodeIdString>, treeData: ProjectNode[]): Promise<void> {
        // Restore expansion states and load children for valid nodes
        // Parents before their children: a folder is found in the tree only once the node around it has loaded its children.
        // The path does not tell the order (a project's .csproj path is longer than the paths of its folders), so a node
        // that is not in the tree yet waits for the next pass, which comes when another one has loaded its children
        let pending = [...ids].sort((a, b) => (NodeIdService.parse(a).path?.length ?? 0) - (NodeIdService.parse(b).path?.length ?? 0));
        while (pending.length > 0) {
            const waiting: NodeIdString[] = [];
            for (const expandedId of pending) {
                const nodeType = NodeIdService.parse(expandedId).type;
                if (!nodeType) {
                    continue;
                }
                log.debug(`Restoring expansion for: ${expandedId} (${nodeType})`);

                // Set expanded = true in the tree
                if (!SolutionTreeService.updateNodeInTree(treeData, expandedId, { expanded: true })) {
                    waiting.push(expandedId);
                    continue;
                }

                // Load children for the expanded node
                await this._loadChildrenForNode(expandedId, nodeType, treeData);

                log.debug(`Successfully restored and loaded children for: ${expandedId}`);
            }
            // None was found: they are gone (a folder that was deleted or moved, expected after a rebuild or a delete: no error on every refresh)
            if (waiting.length === pending.length) {
                waiting.forEach(id => log.debug(`Failed to update expansion state for node: ${id}`));
                break;
            }
            pending = waiting;
        }
    }

    /**
     * Refreshes expanded folders to catch file system changes while preserving expansion state
     */
    private static async _refreshExpandedFolders(children: ProjectNode[], project: Project): Promise<void> {
        for (const child of children) {
            // An open node of a feature (the Connected Services node of gRPC and OpenAPI references) asks the feature again
            const featureNodes = child.expanded && child.type !== 'folder' ? await contributedChildren(NodeIdService.parse(child.nodeId)) : undefined;
            if (featureNodes) {
                child.children = SolutionTreeService.convertProjectChildrenToProjectNodes(featureNodes);
                continue;
            }
            if (child.type === 'folder' && child.expanded && child.children) {
                const path = NodeIdService.parse(child.nodeId).path;
                if (!path) {
                    log.error(`Could not extract project path from expansion ID: ${child.nodeId}`);
                    continue;
                }

                log.debug(`Refreshing expanded folder: ${path}`);
                try {
                    // Get fresh folder contents
                    const folderChildren = await project.getFolderChildren(path);
                    const freshChildren = SolutionTreeService.convertProjectChildrenToProjectNodes(folderChildren);

                    // Merge with existing expansion states
                    child.children = this._mergeWithExistingExpansionStates(freshChildren, child.children);

                    // Recursively refresh nested expanded folders
                    await this._refreshExpandedFolders(child.children, project);
                } catch (error) {
                    log.warn(`Failed to refresh expanded folder: ${path}`, error);
                }
            }
        }
    }

    /**
     * Merges fresh children with existing expansion states
     */
    private static _mergeWithExistingExpansionStates(freshChildren: ProjectNode[], existingChildren: ProjectNode[]): ProjectNode[] {
        const result: ProjectNode[] = [];

        for (const freshChild of freshChildren) {
            const existing = existingChildren.find(child => child.nodeId === freshChild.nodeId);

            if (existing) {
                // Preserve expansion state and children if expanded
                result.push({
                    ...freshChild,
                    expanded: existing.expanded,
                    children: existing.expanded && existing.children ? existing.children : freshChild.children
                });
            } else {
                result.push(freshChild);
            }
        }

        return result;
    }

    /**
     * Loads children for a specific node during restoration
     */
    private static async _loadChildrenForNode(nodeId: NodeIdString, nodeType: NodeType, treeData: ProjectNode[]): Promise<void> {
        try {
            const solution = SolutionService.getActiveSolution();
            if (!solution) {
                return;
            }

            let children: ProjectNode[] = [];
            const parsedNode = NodeIdService.parse(nodeId);
            const dependencyNodes = await contributedChildren(parsedNode);

            if (dependencyNodes) {
                children = SolutionTreeService.convertProjectChildrenToProjectNodes(dependencyNodes);
            } else if (nodeType === 'solution') {
                // Solution children are already loaded in the initial tree
                return;
            } else if (nodeType === 'project' && SolutionTreeService.findNodeById(nodeId, treeData)?.isUnavailable) {
                // Its file is missing: nothing to show, also when it was open before
                return;
            } else if (nodeType === 'project') {
                const path = NodeIdService.parse(nodeId).path;
                if (!path) {
                    log.error(`Could not extract project path from expansion ID: ${nodeId}`);
                    return;
                }

                const project = solution.getProject(path);
                if (project) {
                    const rootChildren = await project.getRootChildren();
                    children = SolutionTreeService.convertProjectChildrenToProjectNodes(rootChildren);
                }
            } else if (nodeType === 'dependencies') {
                // Expanding a Dependencies node - get the project and load its dependencies
                const path = NodeIdService.parse(nodeId).path;
                if (!path) {
                    log.error(`Could not extract project path from dependencies expansion ID: ${nodeId}`);
                    return;
                }

                log.debug(`Loading children for dependencies node. ProjectPath: ${path}`);
                const project = solution.getProject(path);
                if (project) {
                    const dependencies = project.getDependencies();
                    children = SolutionTreeService.convertProjectChildrenToProjectNodes(dependencies);
                    log.debug(`Loaded ${children.length} dependency categories for ${path}`);
                } else {
                    log.warn(`Could not find project for dependencies: ${path}`);
                }
            } else if (nodeType === 'dependencyCategory') {
                // Expanding a Dependency Category node - get dependencies for that specific category
                const path = NodeIdService.parse(nodeId).path;
                if (!path) {
                    log.error(`Could not extract project path from dependency category expansion ID: ${nodeId}`);
                    return;
                }

                log.debug(`Loading children for dependency category node. ProjectPath: ${path}, CategoryId: ${nodeId}`);
                const project = solution.getProject(path);
                if (project) {
                    try {
                        const nodeData = NodeIdService.parse(nodeId);
                        const categoryDependencies = project.getDependenciesByCategory(nodeData);
                        children = SolutionTreeService.convertProjectChildrenToProjectNodes(categoryDependencies);
                        log.debug(`Loaded ${children.length} dependencies for category ${nodeId}`);
                    } catch (error) {
                        log.error(`Failed to parse nodeId for dependency category: ${nodeId}`, error);
                    }
                } else {
                    log.warn(`Could not find project for dependency category: ${path}`);
                }
            } else if (nodeType === 'folder') {
                const folder = NodeIdService.parse(nodeId);
                const path = folder.path;

                if (!path) {
                    log.error(`Could not extract paths from folder expansion ID: ${nodeId}`);
                    return;
                }

                const project = solution.getProject((folder.type === 'folder' ? folder.project : undefined) ?? path);
                if (project) {
                    const folderChildren = await project.getFolderChildren(path);
                    children = SolutionTreeService.convertProjectChildrenToProjectNodes(folderChildren);
                    // the watcher expanding it by hand creates: without it, files made in a folder that came back open never show
                    project.createFolderWatcher?.(path);
                }
            }

            if (children.length > 0) {
                // What was restored below it before (a deeper folder found earlier) stays open
                const existing = SolutionTreeService.findNodeById(nodeId, treeData)?.children;
                if (existing?.length) {
                    children = this._mergeWithExistingExpansionStates(children, existing);
                }
                // Update the node in the tree with its children
                SolutionTreeService.updateNodeInTree(treeData, nodeId, {
                    children,
                    hasChildren: true,
                    isLoaded: true
                });

                // Recursively restore expansion states for project-specific nodes
                if (nodeType === 'project') {
                    const path = NodeIdService.parse(nodeId).path;
                    if (path) {
                        const project = solution.getProject(path);
                        if (project) {
                            // Create folder watcher for restored expanded folders
                            const projectDir = require('path').dirname(path);
                            if (project.createFolderWatcher) {
                                project.createFolderWatcher(projectDir);
                            }
                        }
                    }
                }
            }

        } catch (error) {
            log.error('Error loading children for node:', error);
        }
    }
}