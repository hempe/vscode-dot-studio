import React, { useState, useEffect, useCallback, useLayoutEffect, useRef } from 'react';
import { SolutionTreeProps } from '../types';
import { TreeNode, treeRowId } from './TreeNode/TreeNode';
import { LoadingBar } from '../../shared/LoadingBar';
import { logger } from '../../shared/logger';
import { nodeIdToKey, keyToNodeId } from '../../shared/nodeIdUtils';
import { NodeIdString } from '../../../types/nodeId';
import { NodeType, ProjectNode } from '../../../types';
import { ProjectActionCmd } from '../../../types/commands/project-action';
import { SolutionUiCmd } from '../../../types/commands/ui';
import { sendToSolutionBackend } from '../../shared/backend';
import { useHostMessages } from '../../shared/useHostMessages';
import { canDrop, dropNodeIndex, DropNode, isDraggable } from '../../../core/dropRules';
import { DiagnosticsHint } from './DiagnosticsHint';
import { isCopyDrag, isMacPlatform } from '../../shared/dragCopyKey';
import { CLIPBOARD_NODE_TYPES } from './clipboardEvents';
import { t } from '../../shared/i18n';

const log = logger('SolutionTree');
/** The extension's messages the tree handles itself; useVsCodeApi handles the others */
export type TreeMessage = 'startRename' | 'selectNode';
/** The drag's data type; the tree keeps the dragged ids itself (a drag's data cannot be read during dragover) */
export const DRAG_DATA_TYPE = 'application/vnd.shinobi.solution-nodes';
/** Hovering a collapsed folder this long while dragging expands it, as in Visual Studio */
const AUTO_EXPAND_DELAY_MS = 700;
const HINT_OPEN_DELAY_MS = 300;
/** Time to move the mouse from the marker onto the hint */
const HINT_CLOSE_DELAY_MS = 250;

/**
 * A function that keeps its identity across renders and calls the latest `fn`: the rows (TreeNode, memoized) get the same handlers
 * on every render, so a click renders only the rows it changes. For event handlers only (not called during render).
 */
function useStableHandler<T extends (...args: never[]) => unknown>(fn: T): T {
    const latest = useRef(fn);
    useLayoutEffect(() => {
        latest.current = fn;
    });
    return useCallback(((...args: Parameters<T>) => latest.current(...args)) as T, []);
}

/**
 * Drag diagnostics for the Playwright checks (#185): off unless the page has an array `window.__shinobiDragLog`, which a check sets;
 * then the tree's drag handlers push what they saw and what they sent to the extension (names, not node ids)
 */
const dragLog = (event: string, detail: Record<string, unknown>) => {
    const sink = (window as { __shinobiDragLog?: unknown }).__shinobiDragLog;
    if (Array.isArray(sink)) {
        sink.push({ t: Math.round(performance.now()), event, ...detail });
    }
};


/** The focused row's context menu at the row, as a right-click on it opens it; false when no row has the focus */
function openFocusedRowMenu(focusedNodeId: NodeIdString | undefined): boolean {
    const row = focusedNodeId ? document.getElementById(treeRowId(focusedNodeId)) : null;
    if (!row) {
        return false;
    }
    const box = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 24, clientY: box.top + box.height / 2 }));
    return true;
}

export const SolutionTree: React.FC<SolutionTreeProps> = ({ projects, onProjectAction, onExpandNode, onCollapseNode, markers }) => {
    const treeRef = useRef<HTMLDivElement>(null);
    // Backend controls all expansion state - no local expansion management
    // Multi-select: the selected nodes, and where a Shift+click range starts
    const [selection, setSelection] = useState<NodeIdString[]>([]);
    const [selectionAnchor, setSelectionAnchor] = useState<NodeIdString>();
    // Counts the user's selections (clicks, keys); `selectionAtDrop` is the count when a drop was sent. The extension selects what a
    // drop moved once its tree shows it, which on Windows can be seconds later: a selection made since then is kept (#185)
    const userSelections = useRef(0);
    const selectionAtDrop = useRef(0);
    const setSelectedNodeId = (nodeId: NodeIdString | undefined) => {
        userSelections.current++;
        setSelection(nodeId ? [nodeId] : []);
        setSelectionAnchor(nodeId);
    };
    const selectedNodeIds = React.useMemo(() => new Set(selection), [selection]);
    const [focusedNodeId, setFocusedNodeId] = useState<NodeIdString | undefined>();
    const [renamingNodeId, setRenamingNodeId] = useState<NodeIdString | undefined>();
    const [localLoadingNodes, setLocalLoadingNodes] = useState<Set<string>>(new Set());


    // Helper function to find node in tree by node ID
    const findNodeById = useCallback((nodeId: NodeIdString, nodes: ProjectNode[]): ProjectNode | null => {
        for (const node of nodes) {
            if (node.nodeId === nodeId) {
                return node;
            }
            if (node.children) {
                const found = findNodeById(nodeId, node.children);
                if (found) return found;
            }
        }
        return null;
    }, []);

    const handleNodeClick = (nodeId: NodeIdString, modifiers?: { toggle?: boolean; range?: boolean }) => {
        log.debug(`Node clicked: ${nodeId}`);
        userSelections.current++;
        setFocusedNodeId(nodeId);
        if (modifiers?.range && selectionAnchor) {
            const ids = flatNodes.map(item => item.node.nodeId);
            const [from, to] = [ids.indexOf(selectionAnchor), ids.indexOf(nodeId)].sort((a, b) => a - b);
            if (from >= 0) {
                const range = ids.slice(from, to + 1);
                setSelection(current => modifiers.toggle ? [...new Set([...current, ...range])] : range);
                return;
            }
        }
        if (modifiers?.toggle) {
            setSelection(current => current.includes(nodeId) ? current.filter(id => id !== nodeId) : [...current, nodeId]);
            setSelectionAnchor(nodeId);
            return;
        }
        setSelectedNodeId(nodeId);
    };

    const handleNodeContextMenu = (nodeId: NodeIdString) => {
        if (!selectedNodeIds.has(nodeId)) {
            setSelectedNodeId(nodeId);
        }
    };

    const handleNodeFocus = (nodeId: NodeIdString) => {
        log.debug(`Setting focus to: ${nodeId}`);
        setFocusedNodeId(nodeId);
    };

    // Node to scroll to once it is rendered (Sync with Active Document)
    const [revealNodeId, setRevealNodeId] = useState<NodeIdString | undefined>();
    const [revealFocus, setRevealFocus] = useState(false);

    // Rename (menu or F2 key binding) and Sync with Active Document are routed back here by the extension
    useHostMessages<SolutionUiCmd, TreeMessage>({
        startRename: message => {
            setFocusedNodeId(message.payload.nodeId);
            setRenamingNodeId(message.payload.nodeId);
        },
        selectNode: message => {
            // A late selection after a drop (seconds later on Windows) does not replace what the user selected since (#185)
            if (message.payload.afterDrop && userSelections.current !== selectionAtDrop.current) {
                return;
            }
            setSelection(message.payload.nodeIds?.length ? [...message.payload.nodeIds] : [message.payload.nodeId]);
            setSelectionAnchor(message.payload.nodeId);
            setFocusedNodeId(message.payload.nodeId);
            setRevealNodeId(message.payload.nodeId);
            setRevealFocus(message.payload.focus !== false);
        },
    });

    const handleRenameConfirm = (newName: string, nodeId: NodeIdString, nodeType: NodeType, oldName: string) => {
        log.debug(`Rename confirmed: ${oldName} -> ${newName}`);
        setRenamingNodeId(undefined);
        onProjectAction({
            nodeId,
            action: 'rename',
            data: {
                newName: newName,
                oldName: oldName,
                type: nodeType,
            }
        });
    };

    const handleRenameCancel = () => {
        log.debug(`Rename cancelled`);
        setRenamingNodeId(undefined);
    };


    // Flatten tree nodes for keyboard navigation
    const flattenNodes = useCallback((nodes: ProjectNode[], level: number = 0): Array<{ node: ProjectNode, level: number }> => {
        const result: Array<{ node: ProjectNode, level: number }> = [];
        for (const node of nodes) {
            result.push({ node, level });
            if (node.children && node.expanded) {
                result.push(...flattenNodes(node.children, level + 1));
            }
        }
        return result;
    }, []);

    // The extension's tree as it is (mergeTreeData keeps the objects of unchanged nodes, which the memoized rows compare)
    const treeNodes: ProjectNode[] = projects;

    const handleToggleExpand = useCallback((nodeId: NodeIdString, _nodeType: NodeType) => {
        log.debug(`Toggle expand request for nodeId: ${nodeId}`);

        // Find the node to check its current state
        const node = findNodeById(nodeId, treeNodes);
        if (!node) {
            log.warn(`Node not found: ${nodeId}`);
            return;
        }

        if (node.expanded) {
            log.debug(`Requesting collapse: ${nodeId}`);
            onCollapseNode?.(nodeId);
        } else {
            log.debug(`Requesting expand: ${nodeId}`);
            onExpandNode?.(nodeId);
        }
    }, [findNodeById, treeNodes, onCollapseNode, onExpandNode]);
    const flatNodes = React.useMemo(() => flattenNodes(treeNodes), [flattenNodes, treeNodes]);

    // Drag & drop
    const draggedIds = useRef<NodeIdString[]>([]);
    const [dropTargetId, setDropTargetId] = useState<NodeIdString | undefined>();
    const expandTimer = useRef<{ nodeId: NodeIdString; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
    const dropNodes = React.useMemo(() => dropNodeIndex(treeNodes), [treeNodes]);
    /** The last dragover logged (row, effect): dragLog logs a dragover only when that changes */
    const lastDragOver = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (draggedIds.current.length > 0) {
            dragLog('tree update', { dragged: draggedIds.current.length });
        }
    }, [treeNodes]);

    const clearExpandTimer = () => {
        if (expandTimer.current) {
            clearTimeout(expandTimer.current.timer);
            expandTimer.current = undefined;
        }
    };
    useEffect(() => () => clearExpandTimer(), []);

    // The row under the mouse. Not CSS :hover: after a drop Chromium sends a mouseover (and moves :hover) to the row now
    // at the point where the drag started, though the mouse is elsewhere. So from a drag's start nothing is hovered
    // until the mouse really moves: a mousemove with a movement (Chromium's own events after the drop have none)
    // Set on the row's element itself: moving the mouse over the tree must not render every row
    const hoveredElement = useRef<HTMLElement | null>(null);
    const setHoveredNodeId = (nodeId: NodeIdString | undefined, element?: HTMLElement | null) => {
        const next = nodeId ? element ?? null : null;
        if (hoveredElement.current === next) {
            return;
        }
        hoveredElement.current?.classList.remove('hovered');
        hoveredElement.current = next;
        next?.classList.add('hovered');
    };
    // The hint over a marker: opens after a short delay, stays while the mouse is on the marker or on the hint
    const [hint, setHint] = useState<{ nodeId: NodeIdString; anchor: DOMRect; name: string }>();
    const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const scheduleHint = (action: () => void, delay: number) => {
        clearTimeout(hintTimer.current);
        hintTimer.current = setTimeout(action, delay);
    };
    useEffect(() => () => clearTimeout(hintTimer.current), []);
    const handleMarkerHover = (nodeId: NodeIdString, anchor: DOMRect | undefined, name: string) => {
        if (anchor && draggedIds.current.length === 0) {
            scheduleHint(() => setHint({ nodeId, anchor, name }), HINT_OPEN_DELAY_MS);
        } else {
            scheduleHint(() => setHint(undefined), HINT_CLOSE_DELAY_MS);
        }
    };
    const hoverPaused = useRef(false);
    const handleNodeHover = (nodeId: NodeIdString | undefined, e: React.MouseEvent) => {
        if (draggedIds.current.length > 0) {
            return;
        }
        if (hoverPaused.current) {
            if (e.type !== 'mousemove' || (!e.movementX && !e.movementY)) {
                return;
            }
            hoverPaused.current = false;
        }
        setHoveredNodeId(nodeId, nodeId ? e.currentTarget as HTMLElement : null);
    };

    /** The rules' answer for what is dragged over `targetId`; undefined when nothing is dragged */
    const dropVerdict = (targetId: NodeIdString, e: React.DragEvent) => {
        const target = dropNodes.get(targetId);
        const dragged = draggedIds.current.map(id => dropNodes.get(id)).filter((node): node is DropNode => !!node);
        return target && dragged.length > 0 ? canDrop(dragged, target, isCopyDrag(e)) : undefined;
    };

    const handleNodeDragStart = (nodeId: NodeIdString, e: React.DragEvent) => {
        // As for the context menu: a row outside the selection is dragged alone and becomes the selection
        const ids = (selectedNodeIds.has(nodeId) ? selection : [nodeId]).filter(id => {
            const node = dropNodes.get(id);
            return !!node && isDraggable(node);
        });
        const names = (list: readonly NodeIdString[]) => list.map(id => findNodeById(id, treeNodes)?.name ?? '?');
        dragLog('dragstart', { row: names([nodeId])[0], selection: names(selection), dragged: names(ids), renaming: !!renamingNodeId });
        // Also cancels the native drag of an icon image in a row that cannot be dragged
        if (renamingNodeId || ids.length === 0) {
            e.preventDefault();
            return;
        }
        if (!selectedNodeIds.has(nodeId)) {
            setSelectedNodeId(nodeId);
        }
        draggedIds.current = ids;
        hoverPaused.current = true;
        setHoveredNodeId(undefined);
        e.dataTransfer.setData(DRAG_DATA_TYPE, JSON.stringify(ids));
        // `link` too: a project dropped onto Dependencies becomes a reference (a dropEffect not allowed here cancels the drop)
        e.dataTransfer.effectAllowed = 'all';
    };

    const handleNodeDragOver = (nodeId: NodeIdString, e: React.DragEvent) => {
        const verdict = dropVerdict(nodeId, e);
        if (lastDragOver.current !== `${nodeId} ${verdict?.effect} ${verdict?.nodes.length}`) {
            lastDragOver.current = `${nodeId} ${verdict?.effect} ${verdict?.nodes.length}`;
            dragLog('dragover', { row: findNodeById(nodeId, treeNodes)?.name, dragged: draggedIds.current.length, effect: verdict?.nodes.length ? verdict.effect : 'none' });
        }
        if (!verdict || verdict.nodes.length === 0) {
            // No preventDefault: the pointer shows that the drop is not allowed
            setDropTargetId(undefined);
            clearExpandTimer();
            return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = verdict.effect;
        setDropTargetId(nodeId);
        const node = findNodeById(nodeId, treeNodes);
        if (!node || node.expanded || !(node.children?.length || node.hasChildren)) {
            clearExpandTimer();
        } else if (expandTimer.current?.nodeId !== nodeId) {
            clearExpandTimer();
            expandTimer.current = {
                nodeId,
                timer: setTimeout(() => {
                    expandTimer.current = undefined;
                    onExpandNode?.(nodeId);
                }, AUTO_EXPAND_DELAY_MS),
            };
        }
    };

    const endDrag = (source = 'dragend') => {
        dragLog(source, { dragged: draggedIds.current.length });
        lastDragOver.current = undefined;
        draggedIds.current = [];
        setDropTargetId(undefined);
        setHoveredNodeId(undefined);
        clearExpandTimer();
    };

    const handleNodeDrop = (nodeId: NodeIdString, e: React.DragEvent) => {
        const verdict = dropVerdict(nodeId, e);
        dragLog('drop', { row: findNodeById(nodeId, treeNodes)?.name, dragged: draggedIds.current.length, sent: verdict?.nodes.map(node => findNodeById(node.nodeId, treeNodes)?.name) ?? null });
        if (verdict && verdict.nodes.length > 0) {
            e.preventDefault();
            selectionAtDrop.current = userSelections.current;
            sendToSolutionBackend({
                type: 'moveNodes',
                payload: { nodeIds: verdict.nodes.map(node => node.nodeId), targetNodeId: nodeId, copy: verdict.effect === 'copy' },
            });
        }
        endDrag('drop end');
    };

    useEffect(() => {
        if (!revealNodeId || !flatNodes.some(item => item.node.nodeId === revealNodeId)) {
            return;
        }
        if (revealFocus) {
            treeRef.current?.focus({ preventScroll: true });
        }
        treeRef.current?.querySelector('.tree-node.selected')?.scrollIntoView({ block: 'nearest' });
        setRevealNodeId(undefined);
    }, [revealNodeId, revealFocus, flatNodes]);

    // Auto-focus the first node for keyboard navigation if no node is focused
    useEffect(() => {
        if (!focusedNodeId && flatNodes.length > 0) {
            setFocusedNodeId(flatNodes[0].node.nodeId);
        }
    }, [focusedNodeId, flatNodes]);

    // Auto-focus newly created temporary nodes
    useEffect(() => {
        const tempNode = flatNodes.find(item => item.node.isTemporary && item.node.isEditing);
        if (tempNode) {
            setFocusedNodeId(tempNode.node.nodeId);
            setRenamingNodeId(tempNode.node.nodeId);
        }
    }, [flatNodes, setFocusedNodeId]);

    const handleProjectActionWrapper = useCallback((cmd: ProjectActionCmd) => {
        if (cmd.action === 'startRename') {
            setRenamingNodeId(cmd.nodeId);
        } else if (cmd.action === 'collapseParent') {
            // Find the parent of the clicked file and collapse it
            const allNodes = flattenNodes(treeNodes);
            const nodeIndex = allNodes.findIndex(item => item.node.nodeId === cmd.nodeId);
            if (nodeIndex >= 0) {
                const currentLevel = allNodes[nodeIndex].level;
                if (currentLevel > 0) {
                    // Find parent node (previous node with level - 1)
                    for (let i = nodeIndex - 1; i >= 0; i--) {
                        if (allNodes[i].level === currentLevel - 1) {
                            const parentNode = allNodes[i].node;
                            if (parentNode.children && parentNode.expanded) {
                                log.debug(`Collapsing parent: ${parentNode.name}`);
                                handleToggleExpand(parentNode.nodeId, parentNode.type);
                            }
                            break;
                        }
                    }
                }
            }
        } else {
            onProjectAction(cmd);
        }
    }, [treeNodes, flattenNodes, handleToggleExpand, onProjectAction]);


    // Type-to-find: what was typed within a second, like Visual Studio's tree
    const typed = useRef({ text: '', at: 0 });

    // Keep the focused node in view while moving with the keyboard
    useEffect(() => {
        treeRef.current?.querySelector('.tree-node.focused')?.scrollIntoView?.({ block: 'nearest' });
    }, [focusedNodeId]);

    // Ctrl+C, Ctrl+X, Ctrl+V: VS Code's clipboard action reaches the focused webview as these DOM events (not as our key bindings)
    useEffect(() => {
        const handle = (action: keyof typeof CLIPBOARD_NODE_TYPES) => (e: ClipboardEvent) => {
            const editing = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA';
            const node = focusedNodeId && flatNodes.find(item => item.node.nodeId === focusedNodeId)?.node;
            if (editing || !node || !CLIPBOARD_NODE_TYPES[action].includes(node.type)) {
                return;
            }
            e.preventDefault();
            onProjectAction({ action, nodeId: node.nodeId });
        };
        const listeners = (['copy', 'cut', 'paste'] as const).map(action => [action, handle(action)] as const);
        listeners.forEach(([event, listener]) => document.addEventListener(event, listener));
        return () => listeners.forEach(([event, listener]) => document.removeEventListener(event, listener));
    }, [focusedNodeId, flatNodes, onProjectAction]);

    // Keyboard navigation
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Alt with any key is VS Code's (Alt+Enter: Properties, Alt+arrows and others: its key bindings)
            if (!focusedNodeId || e.altKey) {
                return;
            }

            // Don't handle tree navigation if user is editing text (rename input is focused)
            if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
                return;
            }

            // Shift+F10 on macOS: the browser opens no context menu for it there (it does on Windows and Linux, onContextMenu below);
            // VS Code's own trees open the focused row's menu on every system
            if (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && isMacPlatform()) {
                if (openFocusedRowMenu(focusedNodeId)) {
                    e.preventDefault();
                }
                return;
            }

            const currentIndex = flatNodes.findIndex(item => item.node.nodeId === focusedNodeId);
            if (currentIndex === -1) return;

            const focusAt = (index: number) => setFocusedNodeId(flatNodes[Math.max(0, Math.min(flatNodes.length - 1, index))].node.nodeId);

            switch (e.key) {
                case 'Home':
                    e.preventDefault();
                    focusAt(0);
                    return;
                case 'End':
                    e.preventDefault();
                    focusAt(flatNodes.length - 1);
                    return;
                case 'PageDown':
                    e.preventDefault();
                    focusAt(currentIndex + 10);
                    return;
                case 'PageUp':
                    e.preventDefault();
                    focusAt(currentIndex - 10);
                    return;
                case 'ArrowDown':
                    e.preventDefault();
                    if (currentIndex < flatNodes.length - 1) {
                        setFocusedNodeId(flatNodes[currentIndex + 1].node.nodeId);
                    }
                    break;
                case 'ArrowUp':
                    e.preventDefault();
                    if (currentIndex > 0) {
                        setFocusedNodeId(flatNodes[currentIndex - 1].node.nodeId);
                    }
                    break;
                case 'Enter':
                    e.preventDefault();
                    const focusedNode = flatNodes[currentIndex].node;
                    if (focusedNode.type === 'file' || focusedNode.type === 'generatedFile' || focusedNode.type === 'grpcReference' || focusedNode.type === 'openApiReference') {
                        // Open file like double-click
                        onProjectAction({
                            action: 'openFile',
                            nodeId: focusedNode.nodeId
                        });
                    } else if (focusedNode.type === 'solutionFolder') {
                        // Solution folders should only expand/collapse, never open
                        if (focusedNode.children) {
                            handleToggleExpand(focusedNode.nodeId, focusedNode.type);
                        }
                        setSelectedNodeId(focusedNodeId);
                    } else if (focusedNode.type === 'dependencies') {
                        // Dependencies folder should only expand/collapse
                        if (focusedNode.children) {
                            handleToggleExpand(focusedNode.nodeId, focusedNode.type);
                        }
                        setSelectedNodeId(focusedNodeId);
                    } else {
                        // For other node types (projects, regular folders), toggle expansion and select
                        if (focusedNode.children) {
                            handleToggleExpand(focusedNode.nodeId, focusedNode.type);
                        }
                        setSelectedNodeId(focusedNodeId);
                    }
                    break;
                case ' ':
                    e.preventDefault();
                    setSelectedNodeId(focusedNodeId);
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    const currentNode = flatNodes[currentIndex].node;
                    if ((currentNode.children || currentNode.hasChildren) && !currentNode.expanded) {
                        handleToggleExpand(currentNode.nodeId, currentNode.type);
                    } else if (currentNode.expanded && flatNodes[currentIndex + 1]?.level === flatNodes[currentIndex].level + 1) {
                        // Open already: to its first child (VS Code's and Visual Studio's trees)
                        setFocusedNodeId(flatNodes[currentIndex + 1].node.nodeId);
                    }
                    break;
                case 'ArrowLeft':
                    e.preventDefault();
                    const currentNodeLeft = flatNodes[currentIndex].node;
                    if ((currentNodeLeft.children || currentNodeLeft.hasChildren) && currentNodeLeft.expanded) {
                        // If current node has expanded children, collapse it
                        handleToggleExpand(currentNodeLeft.nodeId, currentNodeLeft.type);
                    } else {
                        // If current node has no children or is not expanded, move focus to parent
                        const currentLevel = flatNodes[currentIndex].level;
                        if (currentLevel > 0) {
                            // Find parent node (previous node with level - 1)
                            for (let i = currentIndex - 1; i >= 0; i--) {
                                if (flatNodes[i].level === currentLevel - 1) {
                                    setFocusedNodeId(flatNodes[i].node.nodeId);
                                    break;
                                }
                            }
                        }
                    }
                    break;
                default:
                    if (e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey) {
                        break;
                    }
                    findTyped(e.key.toLowerCase(), currentIndex);
                    break;
            }
        };

        /** Moves the focus to the next visible node whose name starts with what was typed */
        const findTyped = (key: string, currentIndex: number) => {
            const now = Date.now();
            const previous = now - typed.current.at < 1000 ? typed.current.text : '';
            // The same letter again cycles through the matches; more letters narrow the current one
            const cycling = previous.length > 0 && [...previous].every(c => c === key);
            const text = cycling ? key : previous + key;
            typed.current = { text: cycling ? previous + key : text, at: now };
            const start = text.length === 1 ? currentIndex + 1 : currentIndex;
            for (let i = 0; i < flatNodes.length; i++) {
                const candidate = flatNodes[(start + i) % flatNodes.length].node;
                if (candidate.name.toLowerCase().startsWith(text)) {
                    setFocusedNodeId(candidate.nodeId);
                    return;
                }
            }
        };

        // Only listen for keyboard events when the tree has focus
        const tree = treeRef.current;
        tree?.addEventListener('keydown', handleKeyDown);
        return () => tree?.removeEventListener('keydown', handleKeyDown);
    }, [focusedNodeId, flatNodes, handleToggleExpand, onProjectAction]);

    // Tell the extension which node keyboard shortcuts (VS Code key bindings) apply to.
    // Nothing while the view is unfocused or a name is being edited, so keys like Delete reach the input.
    const [windowFocused, setWindowFocused] = useState(() => document.hasFocus());
    useEffect(() => {
        const onFocus = () => setWindowFocused(true);
        const onBlur = () => setWindowFocused(false);
        window.addEventListener('focus', onFocus);
        window.addEventListener('blur', onBlur);
        return () => {
            window.removeEventListener('focus', onFocus);
            window.removeEventListener('blur', onBlur);
        };
    }, []);

    const focusedNode = focusedNodeId ? flatNodes.find(item => item.node.nodeId === focusedNodeId)?.node : undefined;
    const shortcutNode = windowFocused && !renamingNodeId && focusedNode && !focusedNode.isTemporary ? focusedNode : undefined;
    useEffect(() => {
        sendToSolutionBackend({
            type: 'treeFocusChanged',
            payload: shortcutNode ? { nodeId: shortcutNode.nodeId, nodeType: shortcutNode.type } : {}
        });
        // Only the id and type go to the extension: a new node object with the same id is no change
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shortcutNode?.nodeId, shortcutNode?.type]);

    // The extension applies multi-select commands (Delete, Build, ...) to all selected nodes
    useEffect(() => {
        sendToSolutionBackend({ type: 'treeSelectionChanged', payload: { nodeIds: selection } });
    }, [selection]);

    // Check if any node in the tree is loading (backend state or local frontend state)
    const hasLoadingNode = useCallback((nodes: ProjectNode[]): boolean => {
        for (const node of nodes) {
            if (node.isLoading || localLoadingNodes.has(nodeIdToKey(node.nodeId))) {
                return true;
            }
            if (node.children && hasLoadingNode(node.children)) {
                return true;
            }
        }
        return false;
    }, [localLoadingNodes]);

    // Delay showing the loading bar to avoid flashing for quick operations
    const [showLoadingBar, setShowLoadingBar] = useState(false);
    const isLoading = React.useMemo(() => hasLoadingNode(treeNodes), [hasLoadingNode, treeNodes]);

    useEffect(() => {
        let timeout: NodeJS.Timeout;

        if (isLoading) {
            // Show loading bar after 100ms
            timeout = setTimeout(() => {
                setShowLoadingBar(true);
            }, 100);
        } else {
            // Hide loading bar immediately when done
            setShowLoadingBar(false);
        }

        return () => {
            if (timeout) {
                clearTimeout(timeout);
            }
        };
    }, [isLoading]);

    // Clear local loading states when nodes become expanded or backend loading states change
    useEffect(() => {
        // Debounce this effect to prevent rapid state updates
        const timeoutId = setTimeout(() => {
            setLocalLoadingNodes(prev => {
                const newSet = new Set(prev);
                let hasChanges = false;

                // Remove nodes that are now expanded or have backend loading state
                for (const path of prev) {
                    const node = findNodeById(keyToNodeId(path), treeNodes);
                    if (node && (node.expanded || node.isLoading === false)) {
                        newSet.delete(path);
                        hasChanges = true;
                        log.debug(`Clearing local loading state for: ${path}`);
                    }
                }

                return hasChanges ? newSet : prev;
            });
        }, 100); // Debounce to prevent rapid updates

        return () => clearTimeout(timeoutId);
    }, [treeNodes, findNodeById]);

    // The rows' handlers, the same functions on every render (the rows are memoized)
    const stable = {
        projectAction: useStableHandler(handleProjectActionWrapper),
        toggleExpand: useStableHandler(handleToggleExpand),
        nodeClick: useStableHandler(handleNodeClick),
        nodeFocus: useStableHandler(handleNodeFocus),
        renameConfirm: useStableHandler(handleRenameConfirm),
        renameCancel: useStableHandler(handleRenameCancel),
        nodeContextMenu: useStableHandler(handleNodeContextMenu),
        dragStart: useStableHandler(handleNodeDragStart),
        dragOver: useStableHandler(handleNodeDragOver),
        drop: useStableHandler(handleNodeDrop),
        dragEnd: useStableHandler(endDrag),
        hover: useStableHandler(handleNodeHover),
        markerHover: useStableHandler(handleMarkerHover),
    };

    return (
        <div
            ref={treeRef}
            className="solution-tree"
            tabIndex={0}
            // VS Code's tree: the focus stays on the tree, the focused row is its active descendant (screen readers read that row)
            role="tree"
            aria-label={t('Solution Explorer')}
            aria-multiselectable={true}
            aria-activedescendant={focusedNodeId && flatNodes.some(item => item.node.nodeId === focusedNodeId) ? treeRowId(focusedNodeId) : undefined}
            data-vscode-context={JSON.stringify({ preventDefaultContextMenuItems: true })}
            onMouseOver={e => {
                // Below the last row: no row is hovered (a row's own handler sets it)
                if (!(e.target as Element).closest('.tree-node')) {
                    handleNodeHover(undefined, e);
                }
            }}
            onMouseMove={e => {
                if (!(e.target as Element).closest('.tree-node')) {
                    handleNodeHover(undefined, e);
                }
            }}
            onMouseLeave={() => setHoveredNodeId(undefined)}
            onScroll={() => setHint(undefined)}
            onContextMenu={e => {
                // The menu key or Shift+F10: the browser opens the context menu on the focused element, the tree itself, whose menu is
                // empty. It goes to the focused row instead (its menu, at the row), as a right-click on the row would
                if (e.target !== e.currentTarget || !openFocusedRowMenu(focusedNodeId)) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
            }}
            onDragLeave={e => {
                // Leaving the tree, not just moving from one row to the next
                if (!treeRef.current?.contains(e.relatedTarget as Node | null)) {
                    setDropTargetId(undefined);
                    clearExpandTimer();
                }
            }}
        >
            <LoadingBar visible={showLoadingBar} />
            {treeNodes.map((node, index) => (
                <TreeNode
                    key={nodeIdToKey(node.nodeId)}
                    node={node}
                    level={0}
                    posInSet={index + 1}
                    setSize={treeNodes.length}
                    onProjectAction={stable.projectAction}
                    onToggleExpand={stable.toggleExpand}
                    onNodeClick={stable.nodeClick}
                    onNodeFocus={stable.nodeFocus}
                    onRenameConfirm={stable.renameConfirm}
                    onRenameCancel={stable.renameCancel}
                    selectedNodeIds={selectedNodeIds}
                    onNodeContextMenu={stable.nodeContextMenu}
                    focusedNodeId={focusedNodeId}
                    renamingNodeId={renamingNodeId}
                    markers={markers}
                    dropTargetId={dropTargetId}
                    onNodeDragStart={stable.dragStart}
                    onNodeDragOver={stable.dragOver}
                    onNodeDrop={stable.drop}
                    onNodeDragEnd={stable.dragEnd}
                    onNodeHover={stable.hover}
                    onMarkerHover={stable.markerHover}
                />
            ))}
            {hint && markers?.[hint.nodeId] && (
                <DiagnosticsHint
                    name={hint.name}
                    marker={markers[hint.nodeId]}
                    anchor={hint.anchor}
                    onHover={over => over ? clearTimeout(hintTimer.current) : scheduleHint(() => setHint(undefined), HINT_CLOSE_DELAY_MS)}
                    onShow={severity => {
                        setHint(undefined);
                        handleProjectActionWrapper({ action: 'showDiagnostics', nodeId: hint.nodeId, ...(severity ? { data: { severity } } : {}) });
                    }}
                />
            )}
        </div>
    );
};