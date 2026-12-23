import * as fs from 'fs';
import * as path from 'path';
import { SolutionProject, PROJECT_TYPE_GUIDS } from '../../types/solution';
import { Solution } from '../../core/Solution';
import { Mutable, ProjectChild, ProjectNode } from '../../types';
import { NodeId, NodeIdService, SolutionFolderNodeId } from './nodeIdService';
import { logger } from '../../core/logger';
import { EXECUTABLE_PROJECT, STARTUP_PROJECT, STARTUP_PROJECT_WITH_PROFILES, LIBRARY_PROJECT, STARTUP_LIBRARY, NOT_STARTABLE_PROJECT, STARTUP_NOT_STARTABLE, UNAVAILABLE_PROJECT, UNLOADED_PROJECT, UNSAVED_SOLUTION, MSBUILD_PROJECT } from '../../core/contextMenus';
import { UnloadedProjects } from './unloadedProjects';
import { UnloadedVisibility, hidesUnloaded } from './unloadedVisibility';
import { ShowAllFiles } from './showAllFiles';
import { projectsNeedingUnloaded } from './projectDependencies';
import { DebugConfigService } from '../debug/debugConfigService';
import { NodeIdString } from '../../types/nodeId';
import { configFileNames } from '../../types/efptConfigFiles';

const log = logger('SolutionTreeService');

/** Whether a project folder has an EF Core Power Tools configuration (`efpt.config.json`, `efpt.<name>.config.json`) */
function hasEfptConfig(projectDir: string): boolean {
    try {
        return configFileNames(fs.readdirSync(projectDir)).length > 0;
    } catch {
        return false;
    }
}

/**
 * Service responsible for building and managing solution tree structures
 * Extracted from SolutionWebviewProvider to improve maintainability
 */
export class SolutionTreeService {

    /**
     * Builds a complete solution tree from Solution data
     */
    static async buildSolutionTree(solution: Solution): Promise<ProjectNode[]> {
        const solutionPath = solution.solutionPath;

        const solutionFile = solution.solutionFile;
        if (!solutionFile) {
            return [];
        }

        // Get the startup project path from cache
        const startupProjectPath = solution.getStartupProject();
        log.debug(`Startup project path from cache: ${startupProjectPath}`);

        // Create project hierarchy map
        const hierarchy = new Map<string, SolutionProject[]>();
        hierarchy.set('ROOT', []);

        // Group projects by their parent GUID (for solution folders)
        for (const project of solutionFile.projects) {
            const parentGuid = solutionFile.nestedProjects.find(np => np.childGuid === project.guid)?.parentGuid;
            const key = parentGuid || 'ROOT';

            if (!hierarchy.has(key)) {
                hierarchy.set(key, []);
            }
            hierarchy.get(key)!.push(project);
        }

        log.debug(`Building lazy-loaded tree structure for: ${solutionPath}`);


        // A solution filter open: its unloaded projects are hidden (unless Show Unloaded Projects / Show All Files)
        const filter = UnloadedProjects.activeFilter(solutionPath);
        // Only the unloaded projects the solution still has
        const unloaded = [...solution.projects.keys()].filter(projectPath => UnloadedProjects.isUnloaded(solutionPath, projectPath));
        const unloadedCount = unloaded.length;
        const showAllFiles = ShowAllFiles.isOn();
        const hide = hidesUnloaded({ filterOpen: !!filter, showUnloaded: UnloadedVisibility.get(), showAllFiles });
        const total = solution.projects.size;
        // Load Direct Dependencies / Load Entire Dependency Tree: from the references the projects have read (no file read per refresh)
        const needsUnloaded = unloadedCount > 0
            ? projectsNeedingUnloaded(new Map([...solution.projects].map(([projectPath, project]) => [projectPath, project.projectReferences])),
                new Set(unloaded))
            : new Set<string>();

        // Add the solution as the root node
        const solutionNode: Mutable<ProjectNode> = {
            type: 'solution',
            name: path.basename(solutionPath, path.extname(solutionPath)),
            fileName: path.basename(solutionPath),
            nodeId: NodeIdService.generateSolutionId(solutionPath),
            ...(solution.isTemporary ? { unsaved: true, contextValue: UNSAVED_SOLUTION } : {}),
            ...(filter && { filterName: path.basename(filter.filterPath, path.extname(filter.filterPath)), loadedProjects: total - unloadedCount, totalProjects: total }),
            hasUnloadedProjects: unloadedCount > 0,
            showsUnloaded: !hide,
            // Show All Files shows the unloaded projects anyway: no Show/Hide Unloaded Projects then
            ...(showAllFiles && { showsAllFiles: true }),
            children: []
        };

        // Get root level projects and solution folders from hierarchy
        const rootProjects = hierarchy.get('ROOT') || [];
        log.debug(`Found ${rootProjects.length} root-level items`);

        // Build tree using lazy loading approach
        solutionNode.children = await this.buildLazyHierarchicalNodes(rootProjects, hierarchy, solution, solutionNode.nodeId, startupProjectPath, hide, needsUnloaded);

        // Sort solution-level items (projects and solution folders)
        solutionNode.children.sort((a: ProjectNode, b: ProjectNode) => {
            // Visual Studio ordering at solution level: Solution Folders -> Projects
            const getTypePriority = (item: ProjectNode) => {
                if (item.type === 'solutionFolder') return 0;  // Solution folders first
                return 1;  // Projects second
            };

            const priorityA = getTypePriority(a);
            const priorityB = getTypePriority(b);

            if (priorityA !== priorityB) {
                return priorityA - priorityB;
            }

            // Within same type, sort alphabetically
            return a.name.localeCompare(b.name);
        });

        return [solutionNode];
    }

    /**
     * Builds hierarchical nodes using lazy loading approach
     */
    static async buildLazyHierarchicalNodes(
        projects: SolutionProject[],
        hierarchy: Map<string, SolutionProject[]>,
        solution: Solution,
        parentExpansionId: NodeIdString | undefined,
        startupProjectPath?: string | null,
        hideUnloaded = false,
        needsUnloaded: ReadonlySet<string> = new Set()
    ): Promise<ProjectNode[]> {
        const nodes: ProjectNode[] = [];

        for (const project of projects) {
            // Determine the item type based on typeGuid
            const itemType = this.getItemType(project.typeGuid);
            log.debug(`Processing ${itemType}: ${project.name}, type GUID: ${project.typeGuid}`);

            // Ensure path is absolute (for both projects and solution items)
            const absolutePath = this.resolveAbsolutePath(project.path || '', solution.solutionPath);
            log.debug(`Path resolution: ${project.path} -> ${absolutePath}`);

            // Generate expansion ID based on node type
            let nodeId: NodeIdString;
            if (itemType === 'project') {
                nodeId = NodeIdService.generateProjectId(absolutePath);
            } else if (itemType === 'solutionFolder') {
                // Include parent hierarchy in solution folder ID for proper nesting support
                nodeId = NodeIdService.generateSolutionFolderId(
                    project.name || path.basename(project.path || '', path.extname(project.path || '')),
                    solution.solutionPath,
                    project.guid || project.name,
                    parentExpansionId ? (NodeIdService.parse(parentExpansionId) as SolutionFolderNodeId)?.guid : undefined
                );
            } else {
                // Fallback for other types - use temporary ID
                nodeId = NodeIdService.generateTemporaryId(itemType, absolutePath);
            }

            const itemNode: Mutable<ProjectNode> = {
                type: itemType,
                name: project.name || path.basename(project.path || '', path.extname(project.path || '')),
                nodeId: nodeId,
                fileName: itemType === 'project' ? path.basename(absolutePath) : undefined,
                children: [],
                // Add framework information if available
                frameworks: project.targetFrameworks || [],
                // Store original typeGuid for debugging
                typeGuid: project.typeGuid,
                // Mark as not loaded for lazy loading
                isLoaded: false,
                // Mark if this is the startup project (only for actual projects)
                isStartupProject: itemType === 'project' && absolutePath === startupProjectPath,
            };

            if (itemType === 'project' && !fs.existsSync(absolutePath)) {
                // Unavailable, as in Visual Studio: the solution lists it, the file is gone (a branch without it, a failed clone)
                itemNode.isUnavailable = true;
                itemNode.contextValue = UNAVAILABLE_PROJECT;
                itemNode.hasChildren = false;
                itemNode.isStartupProject = false;
            } else if (itemType === 'project' && UnloadedProjects.isUnloaded(solution.solutionPath, absolutePath)) {
                if (hideUnloaded) {
                    // Hidden, as in Visual Studio with a solution filter open (Show Unloaded Projects brings it back)
                    continue;
                }
                // Unloaded: stays in the tree, collapsed and without children, until it is reloaded
                itemNode.isUnloaded = true;
                itemNode.contextValue = UNLOADED_PROJECT;
                itemNode.hasChildren = false;
                itemNode.isStartupProject = false;
            } else if (itemType === 'project') {
                // Check if project nodes actually have children (optimized check)
                try {
                    const projectInstance = solution.getProject(absolutePath);
                    if (projectInstance) {
                        const hasFiles = await projectInstance.hasAnyChildren();
                        itemNode.hasChildren = hasFiles;
                        log.debug(`Project ${project.name} has children: ${hasFiles}`);
                        // Any project can be the startup project, as in Visual Studio (#135): only one that can start gets its launch items
                        if (itemNode.isStartupProject) {
                            itemNode.contextValue = projectInstance.isExecutable
                                ? DebugConfigService.hasLaunchProfileChoice(absolutePath) ? STARTUP_PROJECT_WITH_PROFILES : STARTUP_PROJECT
                                : projectInstance.isLibrary ? STARTUP_LIBRARY : STARTUP_NOT_STARTABLE;
                        } else {
                            itemNode.contextValue = projectInstance.isExecutable ? EXECUTABLE_PROJECT
                                : projectInstance.isLibrary ? LIBRARY_PROJECT : NOT_STARTABLE_PROJECT;
                        }
                        itemNode.isTestProject = projectInstance.isTestProject;
                        itemNode.isWebProject = projectInstance.isWebProject;
                        itemNode.usesEntityFramework = projectInstance.usesEntityFramework;
                        itemNode.usesEntityFramework6 = projectInstance.usesEntityFramework6;
                        // Reverse Engineer generates C#; Refresh from Database once it saved its configuration
                        itemNode.canReverseEngineer = /\.csproj$/i.test(absolutePath);
                        itemNode.hasEfptConfig = itemNode.canReverseEngineer && hasEfptConfig(path.dirname(absolutePath));
                        itemNode.canAddAspireOrchestration = projectInstance.canAddAspireOrchestration;
                        if (projectInstance.kind !== 'dotnet') {
                            // An MSBuild project that is not a .NET project: its files and Build, nothing per type (their #327)
                            itemNode.projectKind = projectInstance.kind;
                            itemNode.contextValue = MSBUILD_PROJECT;
                            itemNode.isStartupProject = false;
                            itemNode.isTestProject = false;
                            itemNode.isWebProject = false;
                            itemNode.usesEntityFramework = false;
                            itemNode.usesEntityFramework6 = false;
                            itemNode.canReverseEngineer = false;
                            itemNode.hasEfptConfig = false;
                            itemNode.canAddAspireOrchestration = false;
                            if (projectInstance.filesFromDisk) {
                                itemNode.filesFromDisk = true;
                            }
                        }
                        if (needsUnloaded.has(path.normalize(absolutePath))) {
                            itemNode.hasUnloadedDependencies = true;
                        }
                    } else {
                        log.warn(`Could not find project instance for: ${absolutePath}`);
                        // For projects, assume they have children if we can't check
                        itemNode.hasChildren = true;
                    }
                } catch (error) {
                    log.warn(`Could not check children for project ${project.name}: ${error}`);
                    // For projects, assume they have children if there's an error
                    itemNode.hasChildren = true;
                }

                // Project always has Dependencies node - this will be provided by the Project class when expanded
            }
            // Handle solution folders - add their children recursively like the original
            else if (itemType === 'solutionFolder') {
                const childProjects = hierarchy.get(project.guid) || [];
                log.debug(`Solution folder ${project.name} has ${childProjects.length} children`);

                if (childProjects.length > 0) {
                    itemNode.children = await this.buildLazyHierarchicalNodes(childProjects, hierarchy, solution, nodeId, startupProjectPath, hideUnloaded, needsUnloaded);
                }

                // Add solution items (files directly in the solution folder)
                const solutionItems = solution.getSolutionItems(project);
                log.debug(`Solution folder ${project.name} has ${solutionItems.length} solution items`);

                if (!itemNode.children) {
                    itemNode.children = [];
                }

                for (const itemPath of solutionItems) {
                    const itemName = path.basename(itemPath);
                    const absoluteItemPath = path.resolve(path.dirname(solution.solutionPath), itemPath);
                    itemNode.children.push({
                        type: 'solutionItem',
                        name: itemName,
                        nodeId: NodeIdService.generateSolutionItemId(
                            itemName,
                            project.guid || project.name,
                            absoluteItemPath
                        )
                    });
                }

                // Sort solution folder children
                if (itemNode.children?.length) {
                    itemNode.children.sort((a: ProjectNode, b: ProjectNode) => {
                        const getTypePriority = (item: ProjectNode) => {
                            if (item.type === 'solutionFolder') return 0;
                            if (item.type === 'project') return 1;
                            if (item.type === 'solutionItem') return 2;
                            return 3;
                        };

                        const priorityA = getTypePriority(a);
                        const priorityB = getTypePriority(b);

                        if (priorityA !== priorityB) {
                            return priorityA - priorityB;
                        }

                        return a.name.localeCompare(b.name);
                    });
                }

                // Set hasChildren based on whether the solution folder has any children
                itemNode.hasChildren = (itemNode.children && itemNode.children.length > 0);
            }

            nodes.push(itemNode);
        }

        return nodes;
    }


    /**
     * Updates a specific node in the tree structure using expansion ID
     */
    static updateNodeInTree(nodes: ProjectNode[], nodeId: NodeIdString, updates: Partial<ProjectNode>, expandedIds?: Set<NodeIdString>): boolean {
        let changed = false;
        for (const node of nodes) {
            if (node.nodeId === nodeId) {
                Object.assign(node, updates);
                if (!expandedIds)
                    return true

                changed = true;
            }

            if (expandedIds && !node.expanded && expandedIds.has(node.nodeId)) {
                node.expanded = true;
            }

            if (node.children) {
                changed = this.updateNodeInTree(node.children, nodeId, updates, expandedIds) || changed;
            }
        }

        return changed;
    }


    /**
     * Finds a node in the tree by expansion ID
     */
    static findNodeById(nodeId: NodeIdString, nodes: ProjectNode[]): ProjectNode | null {
        for (const node of nodes) {
            if (node.nodeId === nodeId) {
                return node;
            }
            if (node.children) {
                const found = this.findNodeById(nodeId, node.children);
                if (found) return found;
            }
        }
        return null;
    }

    /**
     * Converts Project children to ProjectNode format
     * This method handles the generic project children from Project class methods
     */
    static convertProjectChildrenToProjectNodes(children: ProjectChild[]): ProjectNode[] {
        return children.map(child => {
            return {
                type: child.type,
                name: child.name,
                nodeId: child.nodeId,
                contextValue: child.contextValue,
                itemState: child.itemState,
                ...(child.newerVersion ? { newerVersion: child.newerVersion } : {}),
                ...(child.compileOrder ? { compileOrder: child.compileOrder } : {}),
                isLoaded: child.isLoaded,
                hasChildren: child.hasChildren || !!child.children?.length,
                expanded: child.expanded,
                children: child.children ? this.convertProjectChildrenToProjectNodes(child.children) : undefined
            };
        });
    }


    // Private helper methods

    private static getItemType(typeGuid?: string): NodeId['type'] {
        if (!typeGuid) return 'project';

        // Solution folder type GUID
        if (typeGuid === PROJECT_TYPE_GUIDS.SOLUTION_FOLDER) {
            return 'solutionFolder';
        }

        // All other project types are treated as 'project'
        return 'project';
    }

    private static resolveAbsolutePath(itemPath: string, solutionPath: string): string {
        if (path.isAbsolute(itemPath)) {
            return itemPath;
        }

        // For solution folders, the path is usually just the folder name
        // For projects, it's a relative path to the .csproj file
        return path.resolve(path.dirname(solutionPath), itemPath);
    }
}