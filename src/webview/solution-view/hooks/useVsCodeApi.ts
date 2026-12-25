import { useEffect, useState, useCallback } from 'react';
import type { ToolbarAction, ToolbarChoice, ToolbarState } from '../../../types/toolbar';
import { logger } from '../../shared/logger';
import { sendToSolutionBackend } from '../../shared/backend';
import { useHostMessages } from '../../shared/useHostMessages';
import { NodeIdString } from '../../../types/nodeId';
import { DiagnosticMarkers, NodeType, ProjectNode, SolutionData } from '../../../types';
import { RecentSolutionItem, SolutionUiCmd } from '../../../types/commands/ui';
import type { TreeMessage } from '../components/SolutionTree';
import { IconThemePayload } from '../../../types/iconTheme';
import { ProjectActionCmd } from '../../../types/commands/project-action';

// Helper function to update a node in the tree structure
/**
 * Smart merge of tree data that preserves React component instances where possible
 * This prevents unnecessary re-renders and maintains expansion visual state
 */
export const mergeTreeData = (currentData: SolutionData | null, newData: SolutionData): SolutionData => {
    if (!currentData || !currentData.projects) {
        // No current data, use new data as-is
        return newData;
    }

    // Create a map of current nodes by nodeId for fast lookup
    const currentNodesMap = new Map<string, any>();

    const buildNodeMap = (nodes: any[]) => {
        for (const node of nodes) {
            if (node.nodeId) {
                currentNodesMap.set(node.nodeId, node);
            }
            if (node.children) {
                buildNodeMap(node.children);
            }
        }
    };

    buildNodeMap(currentData.projects);

    // Recursively merge nodes, preserving object references where nothing changed: a node is the current object when its own
    // properties (e.g. isStartupProject or contextValue after "Set as Startup Project") and all its children are the same, and an
    // array of children the current array when every child is. The extension sends the whole tree after each change (a project
    // opened, an evaluation done), and the rows (TreeNode, memoized) render again only where the objects differ (big solutions)
    const mergeNodes = (newNodes: any[], currentNodes: any[] | undefined): any[] => {
        const merged = newNodes.map(newNode => {
            const currentNode = currentNodesMap.get(newNode.nodeId);
            const children = newNode.children ? mergeNodes(newNode.children, currentNode?.children) : undefined;
            if (currentNode && children === currentNode.children) {
                const { children: _currentChildren, ...currentProps } = currentNode;
                const { children: _newChildren, ...newProps } = newNode;
                if (JSON.stringify(currentProps) === JSON.stringify(newProps)) {
                    return currentNode;
                }
            }
            return { ...newNode, children };
        });
        return currentNodes && merged.length === currentNodes.length && merged.every((node, i) => node === currentNodes[i]) ? currentNodes : merged;
    };

    // Merge the tree structure
    const mergedProjects = mergeNodes(newData.projects, currentData.projects);

    return {
        ...newData,
        projects: mergedProjects
    };
};
// Helper function to add a temporary node for creation
const addTemporaryNodeToTree = (
    solutionData: SolutionData,
    parentNodeId: NodeIdString,
    nodeId: NodeIdString,
    nodeType: NodeType): SolutionData => {
    const tempNode: ProjectNode = {
        nodeId: nodeId,
        type: nodeType,
        name: '',
        isTemporary: true,
        isEditing: true,
        hasChildren: false,
        expanded: false
    };

    const addTempNodeToParent = (nodes: any[]): any[] => {
        return nodes.map(node => {
            if (node.nodeId === parentNodeId) {
                // Found the parent, add the temporary node to its children in proper order
                let newChildren: any[];

                if (!node.children || node.children.length === 0) {
                    // Empty parent, just add the temp node
                    newChildren = [tempNode];
                } else {
                    // Insert temp node in proper position based on type
                    // Files go at the end
                    newChildren = [...node.children, tempNode];
                }

                return {
                    ...node,
                    children: newChildren,
                    expanded: true // Ensure parent is expanded to show the new temp node
                };
            }
            if (node.children) {
                return {
                    ...node,
                    children: addTempNodeToParent(node.children)
                };
            }
            return node;
        });
    };

    return {
        ...solutionData,
        projects: addTempNodeToParent(solutionData.projects)
    };
};

// Helper function to remove a temporary node from the tree
const removeTemporaryNodeFromTree = (solutionData: SolutionData, nodeId: NodeIdString): SolutionData => {
    const nodeIdString = nodeId;
    // New objects on the way to the removed node, the others kept: the rows are memoized by their node objects
    const removeNodeById = (nodes: any[]): any[] => {
        let changed = false;
        const kept: any[] = [];
        for (const node of nodes) {
            if (node.nodeId === nodeIdString && node.isTemporary) {
                changed = true; // Remove this temporary node
                continue;
            }
            const children = node.children ? removeNodeById(node.children) : node.children;
            if (children !== node.children) {
                changed = true;
                kept.push({ ...node, children });
            } else {
                kept.push(node);
            }
        }
        return changed ? kept : nodes;
    };

    return {
        ...solutionData,
        projects: removeNodeById(solutionData.projects)
    };
};

// Helper function to remove all temporary nodes from a specific parent
const removeTemporaryNodesFromParent = (solutionData: SolutionData, parentPath: string): SolutionData => {
    const removeTemporaryFromNode = (nodes: any[]): any[] => {
        return nodes.map(node => {
            if (node.nodeId === parentPath && node.children) {
                // Remove all temporary children from this parent
                return {
                    ...node,
                    children: node.children.filter((child: any) => !child.isTemporary)
                };
            }
            if (node.children) {
                return {
                    ...node,
                    children: removeTemporaryFromNode(node.children)
                };
            }
            return node;
        });
    };

    return {
        ...solutionData,
        projects: removeTemporaryFromNode(solutionData.projects)
    };
};

const log = logger('useVsCodeApi');
export const useVsCodeApi = () => {
    const [solutionData, setSolutionData] = useState<SolutionData | null>(null);
    const [loading, setLoading] = useState(true);
    const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
    // Why the solution could not be loaded (the host's message), until data arrives
    const [loadError, setLoadError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [markers, setMarkers] = useState<DiagnosticMarkers>({} as DiagnosticMarkers);
    const [iconTheme, setIconTheme] = useState<IconThemePayload | null>(null);
    // Recent Projects and Solutions, listed while no solution is open
    const [recent, setRecent] = useState<readonly RecentSolutionItem[]>([]);

    // The extension's messages (startRename and selectNode go to the tree: SolutionTree)
    useHostMessages<SolutionUiCmd, Exclude<SolutionUiCmd['type'], TreeMessage>>({
        toolbarState: message => setToolbar(message.payload),
        hideLoading: () => {
            setLoading(false);
            setRefreshing(false);
        },
        solutionData: message => {
            setSolutionData(prev => mergeTreeData(prev, message.payload));
            setLoadError(null);
            setLoading(false);
            setRefreshing(false);
        },
        error: message => {
            log.debug('Received error:', message.payload.message);
            setLoadError(message.payload.message);
            setLoading(false);
        },
        addTemporaryNode: message => {
            log.debug('Adding temporary node:', message);
            setSolutionData(prev => {
                if (!prev) return prev;
                const parentNodeId = message.payload.parentNodeId;
                if (parentNodeId) {
                    return addTemporaryNodeToTree(prev, parentNodeId, message.payload.nodeId, message.payload.nodeType);
                } else {
                    log.error('Could not find nodeId for parentNodeId:', message.payload.parentNodeId);
                }
                return prev;
            });
        },
        removeTemporaryNodes: message => {
            log.debug('Removing temporary nodes from parent:', message.payload.parentPath);
            setSolutionData(prev => {
                if (!prev) return prev;
                const parentNodeId = message.payload.parentPath;
                if (parentNodeId) {
                    return removeTemporaryNodesFromParent(prev, parentNodeId);
                }
                return prev;
            });
        },
        removeTemporaryNode: message => setSolutionData(prev => prev && removeTemporaryNodeFromTree(prev, message.payload.nodeId)),
        // Nothing in the tree shows the active file, so an editor switch does not render the tree
        activeFileChanged: () => undefined,
        // The markers come with every tree the extension sends: the same ones again keep the object, so no row renders for them
        diagnostics: message => setMarkers(prev => JSON.stringify(prev) === JSON.stringify(message.payload.markers) ? prev : message.payload.markers),
        iconTheme: message => setIconTheme(message.payload.theme),
        recentSolutions: message => setRecent(message.payload.items),
    });

    useEffect(() => {
        // The listener above is added first (effects run in order): the answer cannot come before it
        log.debug('Hook initialized, requesting solution data');
        sendToSolutionBackend({ type: 'getSolutionData' });
    }, []);

    const handleProjectAction = useCallback((cmd: ProjectActionCmd) => {
        log.debug('Project action requested:', cmd);

        if (cmd.action === 'cancelTemporaryNode') {
            // Handle temporary node cancellation locally
            setSolutionData(prev => {
                if (!prev) return prev;
                return removeTemporaryNodeFromTree(prev, cmd.nodeId);
            });
        } else {
            sendToSolutionBackend({
                type: 'projectAction',
                payload: cmd
            });
        }
    }, []);

    const expandNode = useCallback((nodeId: NodeIdString) => {
        log.debug('Expanding node:', nodeId);
        sendToSolutionBackend({ type: 'expandNode', payload: { nodeId: nodeId } });
    }, []);

    const collapseNode = useCallback((nodeId: NodeIdString) => {
        log.debug('Collapsing node:', nodeId);
        sendToSolutionBackend({ type: 'collapseNode', payload: { nodeId: nodeId } });
    }, []);

    const toolbarChoose = useCallback((choice: ToolbarChoice, value: string) => {
        sendToSolutionBackend({ type: 'toolbarAction', payload: { action: choice, value } });
    }, []);

    const openRecent = useCallback((filePath: string, newWindow = false) => {
        sendToSolutionBackend({ type: 'openRecentSolution', payload: { path: filePath, ...(newWindow ? { newWindow } : {}) } });
    }, []);

    const pinRecent = useCallback((filePath: string, pinned: boolean) => {
        sendToSolutionBackend({ type: 'pinRecentSolution', payload: { path: filePath, pinned } });
    }, []);

    const toolbarAction = useCallback((action: ToolbarAction) => {
        sendToSolutionBackend({ type: 'toolbarAction', payload: { action } });
    }, []);

    return {
        solutionData,
        loadError,
        toolbar,
        toolbarAction,
        toolbarChoose,
        loading,
        refreshing,
        markers,
        iconTheme,
        recent,
        openRecent,
        pinRecent,
        handleProjectAction,
        expandNode,
        collapseNode
    };
};