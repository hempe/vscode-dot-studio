import React from 'react';
import { Codicon as Icon } from '../../../shared/Codicon';
import { TreeNodeProps } from '../../types';
import { ProjectNode } from '../../../../types';
import { NodeIdString } from '../../../../types/nodeId';
import { RenameInput } from '../RenameInput/RenameInput';
import { logger } from '../../../shared/logger';
import { nodeIdToKey } from '../../../shared/nodeIdUtils';

/** The DOM id of a node's row (the tree's aria-activedescendant names it) */
export const treeRowId = (nodeId: string) => `tree-row-${nodeId}`;
import { sln } from '../../../../core/utils';
import { ASPIRE_ORCHESTRATION_CANDIDATE, CAN_MOVE_DOWN, CAN_MOVE_UP, CSHARP_FILE, CAN_REVERSE_ENGINEER, ENTITY_FRAMEWORK_6_PROJECT, ENTITY_FRAMEWORK_MENU, ENTITY_FRAMEWORK_PROJECT, MIGRATIONS_PROJECT, HAS_EFPT_CONFIG, FILTER_OPEN, IN_COMPILE_ORDER, HAS_UNLOADED_DEPENDENCIES, HAS_UNLOADED_PROJECTS, IN_TEST_PROJECT, IN_WEB_PROJECT, MISSING_ITEM, SHOWS_ALL_FILES, SHOWS_UNLOADED } from '../../../../core/contextMenus';
import { isDraggable } from '../../../../core/dropRules';
import { describeMarker } from './diagnosticMarker';
import { t } from '../../../shared/i18n';
import { IconThemeContext, themeFontFamily } from './IconThemeContext';
import { fontGlyph, resolveThemeIcon } from '../../../shared/iconTheme';
import { iconColor } from '../../iconColors';

const log = logger('TreeNode');

/** The tree-wide state each row compares its id with: a change renders only the rows it concerns (and the rows above them). Not the
 *  renamed node: while a name is edited no row can be dragged, so that renders every row */
const ROW_STATE_KEYS = ['selectedNodeId', 'focusedNodeId', 'dropTargetId'] as const;

/** Whether the node or one of the rows below it (its open descendants) has one of the ids */
function showsAny(node: ProjectNode, ids: ReadonlySet<string>): boolean {
    if (ids.has(node.nodeId)) {
        return true;
    }
    return !!node.expanded && !!node.children?.some(child => showsAny(child, ids));
}

/**
 * React.memo's comparison for a row: equal (no render) when its own props are the same objects and the selection, focus and
 * drop target changed only for rows outside this node's subtree. On a big solution a click or a key rendered every row (500 projects:
 * hundreds of rows for one selected row); now it renders the rows whose state changed and their ancestors. The callbacks must be
 * stable (SolutionTree passes stable ones) and unchanged nodes keep their objects (mergeTreeData).
 */
export function treeNodePropsEqual(prev: TreeNodeProps, next: TreeNodeProps): boolean {
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof TreeNodeProps>;
    const changed = new Set<string>();
    for (const key of keys) {
        if (prev[key] === next[key]) {
            continue;
        }
        if ((ROW_STATE_KEYS as readonly string[]).includes(key)) {
            for (const value of [prev[key], next[key]]) {
                if (typeof value === 'string') changed.add(value);
            }
        } else if (key === 'selectedNodeIds') {
            const before = prev.selectedNodeIds ?? new Set<NodeIdString>();
            const after = next.selectedNodeIds ?? new Set<NodeIdString>();
            before.forEach(id => { if (!after.has(id)) changed.add(id); });
            after.forEach(id => { if (!before.has(id)) changed.add(id); });
        } else {
            return false;
        }
    }
    return changed.size === 0 || !showsAny(next.node, changed);
}

const TreeNodeRow: React.FC<TreeNodeProps> = ({
    node,
    level,
    inTestProject,
    inWebProject,
    onProjectAction,
    onToggleExpand,
    onNodeClick,
    onNodeFocus,
    onNodeContextMenu,
    onRenameConfirm,
    onRenameCancel,
    selectedNodeId,
    selectedNodeIds,
    focusedNodeId,
    renamingNodeId,
    markers,
    dropTargetId,
    onNodeDragStart,
    onNodeDragOver,
    onNodeDrop,
    onNodeDragEnd,
    onNodeHover,
    onMarkerHover,
    posInSet,
    setSize
}) => {
    // The single-click action waits for a possible double click; a row removed meanwhile must not act
    const clickTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const clearClickTimeout = () => {
        if (clickTimeout.current) {
            clearTimeout(clickTimeout.current);
            clickTimeout.current = null;
        }
    };
    React.useEffect(() => clearClickTimeout, []);
    // Whether the row is open now, for the click's delayed toggle (the handlers are stable and see the latest tree, #197)
    const expandedNow = React.useRef(!!node.expanded);
    expandedNow.current = !!node.expanded;

    const nodeIdentifier = node.nodeId;
    const isInTestProject = inTestProject || node.isTestProject;
    // Web projects and their folders offer Add New Scaffolded Item... (not an unloaded project: its menu has no Add items)
    const isInWebProject = inWebProject || (node.type === 'project' && node.isWebProject === true && !node.isUnloaded);
    const isRenaming = renamingNodeId === nodeIdentifier || (node.isTemporary && node.isEditing);
    // Nodes with a move can be dragged, not while a name is being edited (the input needs the mouse)
    const canDrag = isDraggable(node) && !renamingNodeId && !node.isLoading;

    const handleClick = (e: React.MouseEvent) => {
        log.debug(`Single click on ${node.type}: ${node.name} (nodeId: ${nodeIdentifier})`);

        // Don't handle clicks if node is loading or is temporary
        if (node.isLoading || node.isTemporary) {
            log.debug(`Node ${node.name} is loading or temporary, ignoring click`);
            return;
        }

        // Ctrl/Cmd+click and Shift+click change the selection only, like Visual Studio
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
            onNodeClick(nodeIdentifier, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
            return;
        }

        clearClickTimeout();

        // Select and focus at once, as Visual Studio does: a key pressed right after the click (Ctrl+C, F2, Delete) acts on this
        // row (#121; it waited 250 ms for a possible double click and acted on the row focused before)
        onNodeClick(nodeIdentifier);

        // Expanding waits for a possible double click (which opens the file instead); folders open at once
        if (node.children?.length || node.hasChildren) {
            const wasExpanded = !!node.expanded;
            clickTimeout.current = setTimeout(() => {
                clickTimeout.current = null;
                // Opened or closed meanwhile (Right or Left right after the click, #197): the click's toggle is done already
                if (expandedNow.current !== wasExpanded) {
                    return;
                }
                log.debug(`Toggling expansion for: ${node.name}`);
                onToggleExpand(nodeIdentifier, node.type);
            }, ['folder', 'solutionFolder', 'dependencyCategory', 'dependencies'].includes(node.type) ? 0 : 250);
        }
    };

    const handleDoubleClick = () => {
        log.debug(`Double click on ${node.type}: ${node.name} (nodeId: ${nodeIdentifier})`);

        // Don't handle clicks if node is loading or is temporary
        if (node.isLoading || node.isTemporary) {
            log.debug(`Node ${node.name} is loading or temporary, ignoring double click`);
            return;
        }

        // The single click action is not wanted: this is a double click
        clearClickTimeout();

        // Double click opens file for file types, project files, and solution files
        if (node.type === 'file' || node.type === 'generatedFile' || node.type === 'solutionItem' || node.type === 'project' || node.type === 'solution' || node.type === 'grpcReference' || node.type === 'openApiReference') {
            log.debug(`Opening file: ${node.name}`);
            onProjectAction({
                action: 'openFile',
                nodeId: nodeIdentifier
            });
        } else {
            log.debug(`Double click on ${node.type} - no action needed`);
        }
    };

    const handleContextMenu = (e: React.MouseEvent) => {
        if (node.isTemporary) {
            // Suppress the native menu while a new file/folder is being named
            e.preventDefault();
            return;
        }
        // Don't prevent default: VS Code shows the native webview/context menu for this row
        onNodeContextMenu?.(nodeIdentifier);
        onNodeFocus(nodeIdentifier);
    };

    const handleRenameConfirmLocal = (newName: string) => {
        if (node.isTemporary) {
            log.debug(`Creating new ${node.type}: ${newName}`);
            if (node.type === 'file') {
                onProjectAction({
                    action: 'addFile',
                    nodeId: nodeIdentifier,
                    data: {
                        name: newName,
                        confirmed: true
                    }
                });
            } else if (node.type === 'folder') {
                onProjectAction({
                    action: 'addFolder',
                    nodeId: nodeIdentifier,
                    data: {
                        name: newName,
                        confirmed: true
                    }
                });
            }
        } else {
            log.debug(`Renaming ${node.name} to ${newName}`);
            onRenameConfirm(newName, nodeIdentifier, node.type, node.name);
        }
    };

    const handleRenameCancelLocal = () => {
        if (node.isTemporary) {
            log.debug(`Cancelling creation of temporary ${node.type}: ${node.name}`);
            // For temporary nodes, trigger removal action
            onProjectAction({
                action: 'cancelTemporaryNode',
                nodeId: node.nodeId
            });
        } else {
            log.debug(`Cancelling rename for: ${node.name}`);
            onRenameCancel();
        }
    };


    const getIconConfig = () => {
        switch (node.type) {
            case 'solution': return {
                icon: 'project',
                color: iconColor('solution'), // Updated solution color
                border: true
            };
            case 'solutionFolder':
                return {
                    icon: node.expanded ? 'folder-opened' : 'folder',
                    color: iconColor('folder') // Folder color
                };
            case 'project': {
                // MSBuild projects that are not .NET projects: braces in JavaScript yellow for a JavaScript project (.esproj; the codicons
                // have no JavaScript logo), a database for a SQL database project, the plain project icon for the others
                if (node.projectKind === 'javascript') return { icon: 'json', color: iconColor('javascript'), border: true };
                if (node.projectKind === 'sql') return { icon: 'database', color: iconColor('sql'), border: true };
                if (node.projectKind === 'msbuild') return { icon: 'project', color: iconColor('msbuild'), border: true };
                // As in Visual Studio: the kind of project by its icon (web, test, else code), the language by its colour
                const fileName = (node.fileName || '').toLowerCase();
                const color = fileName.endsWith('.vbproj') ? iconColor('vb') // Visual Basic purple
                    : fileName.endsWith('.fsproj') ? iconColor('fsharp') // F# blue
                        : iconColor('csharp'); // C# green
                const icon = node.isTestProject ? 'beaker' : node.isWebProject ? 'globe' : 'file-code';
                return { icon, color, border: true };
            }
            case 'folder':
                // Special folder names with specific icons
                if (node.name === 'Dependencies') return { icon: 'references', color: iconColor('neutral') };
                if (node.name === 'Properties') return { icon: 'wrench', color: iconColor('neutral') };
                if (node.name === 'wwwroot') return { icon: 'globe', color: iconColor('neutral') };
                if (node.name === 'Connected Services') return { icon: 'plug', color: iconColor('neutral') };
                return {
                    icon: node.expanded ? 'folder-opened' : 'folder',
                    color: iconColor('folder') // Folder color
                };
            case 'file':
            case 'generatedFile':
                // File type specific icons matching Visual Studio dark theme
                const fileName = node.name.toLowerCase();

                // C# files - Green color for code files
                if (fileName.endsWith('.cs')) {
                    return { icon: 'file-code', color: iconColor('csharp') };
                }

                // VB.NET files
                if (fileName.endsWith('.vb')) return { icon: 'file-code', color: iconColor('vb') };

                // F# files
                if (fileName.endsWith('.fs') || fileName.endsWith('.fsx')) return { icon: 'file-code', color: iconColor('fsharp') };

                // Configuration files
                if (fileName === 'appsettings.json' || fileName.startsWith('appsettings.')) return { icon: 'settings-gear', color: iconColor('neutral') };
                if (fileName.endsWith('.config')) return { icon: 'settings-gear', color: iconColor('neutral') };
                if (fileName === 'web.config' || fileName === 'app.config') return { icon: 'settings-gear', color: iconColor('neutral') };

                // Project/build files
                if (fileName.endsWith('.csproj') || fileName.endsWith('.vbproj') || fileName.endsWith('.fsproj')) return { icon: 'project', color: iconColor('neutral') };
                if (sln(fileName)) return { icon: 'project', color: iconColor('vb') };
                if (fileName === 'global.asax') return { icon: 'globe', color: iconColor('neutral') };

                // Web files
                if (fileName.endsWith('.cshtml') || fileName.endsWith('.vbhtml')) return { icon: 'file-code', color: iconColor('neutral') };
                if (fileName.endsWith('.aspx') || fileName.endsWith('.ascx')) return { icon: 'globe', color: iconColor('neutral') };
                if (fileName.endsWith('.master')) return { icon: 'globe', color: iconColor('neutral') };
                if (fileName.endsWith('.css')) return { icon: 'file-code', color: iconColor('neutral') };
                if (fileName.endsWith('.js')) return { icon: 'file-code', color: iconColor('neutral') };
                if (fileName.endsWith('.ts')) return { icon: 'file-code', color: iconColor('typescript') };
                if (fileName.endsWith('.html') || fileName.endsWith('.htm')) return { icon: 'file-code', color: iconColor('neutral') };

                // Resources
                if (fileName.endsWith('.resx')) return { icon: 'file-code', color: iconColor('neutral') };
                if (fileName.endsWith('.xaml')) return { icon: 'file-code', color: iconColor('neutral') };

                // Data files - JSON as gray
                if (fileName.endsWith('.json')) return { icon: 'json', color: iconColor('neutral') };
                if (fileName.endsWith('.xml')) return { icon: 'file-code', color: iconColor('neutral') };
                if (fileName.endsWith('.sql')) return { icon: 'database', color: iconColor('neutral') };

                // Documentation
                if (fileName.endsWith('.md')) return { icon: 'markdown', color: iconColor('neutral') };
                if (fileName.endsWith('.txt')) return { icon: 'file-text', color: iconColor('neutral') };
                if (fileName === 'readme.md' || fileName === 'readme.txt') return { icon: 'info', color: iconColor('neutral') };

                // Build/CI files
                if (fileName.endsWith('.yml') || fileName.endsWith('.yaml')) return { icon: 'file-code', color: iconColor('neutral') };
                if (fileName === 'dockerfile' || fileName.startsWith('dockerfile.')) return { icon: 'package', color: iconColor('neutral') };

                // Default file icon
                return { icon: 'file', color: iconColor('neutral') };

            case 'dependencies': return { icon: 'references', color: iconColor('neutral') };
            case 'dependencyCategory':
                // An icon per category, by its kind (contextValue): the name is in VS Code's language
                if (node.contextValue === 'analyzers') return { icon: 'search', color: iconColor('neutral') };
                if (node.contextValue === 'packages') return { icon: 'package', color: iconColor('neutral') };
                if (node.contextValue === 'projects') return { icon: 'project', color: iconColor('neutral') };
                if (node.contextValue === 'assemblies') return { icon: 'library', color: iconColor('neutral') };
                if (node.contextValue === 'frameworks') return { icon: 'server-environment', color: iconColor('neutral') };
                return { icon: 'folder', color: iconColor('folder') };
            case 'dependency':
            case 'transitivePackage': return { icon: 'package', color: iconColor('neutral') };
            case 'transitiveProject': return { icon: 'file-code', color: iconColor('neutral') };
            case 'analyzer': return { icon: 'search', color: iconColor('neutral') };
            case 'sourceGenerator': return { icon: 'gear', color: iconColor('neutral') };
            case 'connectedServices': return { icon: 'plug', color: iconColor('neutral') };
            case 'frameworkReference': return { icon: 'server-environment', color: iconColor('neutral') };
            case 'grpcReference': return { icon: 'radio-tower', color: iconColor('neutral') };
            case 'openApiReference': return { icon: 'globe', color: iconColor('neutral') };
            default: return { icon: 'file', color: iconColor('neutral') };
        }
    };

    const paddingLeft = level * 16;
    const isSelected = selectedNodeId === nodeIdentifier || !!selectedNodeIds?.has(nodeIdentifier);
    const isFocused = focusedNodeId === nodeIdentifier;
    const marker = markers?.[nodeIdentifier];
    const markerTitle = marker ? describeMarker(marker) : undefined;
    // A node with problems has the squiggle and, instead of the native tooltip, a hint (DiagnosticsHint) with its name and a link to the Error List
    const markerProps = {
        onMouseEnter: (e: React.MouseEvent) => onMarkerHover?.(nodeIdentifier, (e.currentTarget as HTMLElement).getBoundingClientRect(), node.name),
        onMouseLeave: () => onMarkerHover?.(nodeIdentifier, undefined, node.name),
    };

    // Memoize icon configuration to prevent multiple calls during render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const iconConfig = React.useMemo(() => getIconConfig(), [node.type, node.name, node.fileName, node.isTestProject, node.isWebProject, node.projectKind, nodeIdentifier, node.expanded]);

    // Files and folders use the user's file icon theme when it has an icon for them; solutions and
    // projects only when the theme has one for their file type, otherwise the built-in icons are nicer
    const iconTheme = React.useContext(IconThemeContext);
    const themeIcon = React.useMemo(() => {
        switch (node.type) {
            case 'file':
            case 'generatedFile':
            case 'solutionItem':
                return resolveThemeIcon(iconTheme, node.name, 'file');
            case 'folder':
            case 'solutionFolder':
                return resolveThemeIcon(iconTheme, node.name, 'folder', !!node.expanded);
            case 'solution':
            case 'project':
                return node.fileName ? resolveThemeIcon(iconTheme, node.fileName, 'file', false, true) : undefined;
            default:
                return undefined;
        }
    }, [iconTheme, node.type, node.name, node.fileName, node.expanded]);
    const themeFont = themeIcon?.fontCharacter
        ? iconTheme?.fonts.find(font => font.id === themeIcon.fontId) ?? iconTheme?.fonts[0]
        : undefined;

    return (
        <div>
            <div
                id={treeRowId(nodeIdentifier)}
                // A tree item as VS Code's tree has it (role, level, place among its siblings, open or closed, selected); the focus stays
                // on the tree, which names this row as its aria-activedescendant
                role="treeitem"
                aria-level={level + 1}
                aria-posinset={posInSet}
                aria-setsize={setSize}
                aria-expanded={(node.children?.length || node.hasChildren) ? !!node.expanded : undefined}
                aria-selected={isSelected}
                className={`tree-node ${node.type} ${isSelected ? 'selected' : ''} ${isFocused ? 'focused' : ''} ${node.isUnloaded || node.isUnavailable ? 'unloaded' : ''} ${node.itemState ?? ''} ${dropTargetId === nodeIdentifier ? 'drop-target' : ''}`}
                style={{ paddingLeft, cursor: node.isLoading ? 'wait' : 'pointer' }}
                onClick={handleClick}
                onDoubleClick={handleDoubleClick}
                onContextMenu={handleContextMenu}
                draggable={canDrag}
                onDragStart={e => onNodeDragStart?.(nodeIdentifier, e)}
                onDragOver={e => onNodeDragOver?.(nodeIdentifier, e)}
                onDrop={e => onNodeDrop?.(nodeIdentifier, e)}
                onDragEnd={() => onNodeDragEnd?.()}
                onMouseOver={e => onNodeHover?.(nodeIdentifier, e)}
                onMouseMove={e => onNodeHover?.(nodeIdentifier, e)}
                data-vscode-context={node.isTemporary ? undefined : JSON.stringify({
                    webviewSection: 'node',
                    nodeType: node.type,
                    contextValue: node.contextValue,
                    ...(isInTestProject && { [IN_TEST_PROJECT]: true }),
                    ...(isInWebProject && { [IN_WEB_PROJECT]: true }),
                    ...((node.usesEntityFramework || node.usesEntityFramework6 || node.canReverseEngineer) && { [ENTITY_FRAMEWORK_MENU]: true }),
                    ...(node.usesEntityFramework && { [ENTITY_FRAMEWORK_PROJECT]: true }),
                    ...(node.usesEntityFramework6 && { [ENTITY_FRAMEWORK_6_PROJECT]: true }),
                    ...((node.usesEntityFramework || node.usesEntityFramework6) && { [MIGRATIONS_PROJECT]: true }),
                    ...(node.canReverseEngineer && { [CAN_REVERSE_ENGINEER]: true }),
                    ...(node.hasEfptConfig && { [HAS_EFPT_CONFIG]: true }),
                    ...(node.canAddAspireOrchestration && { [ASPIRE_ORCHESTRATION_CANDIDATE]: true }),
                    ...(node.filterName && { [FILTER_OPEN]: true }),
                    ...(node.hasUnloadedProjects && { [HAS_UNLOADED_PROJECTS]: true }),
                    ...(node.showsUnloaded && { [SHOWS_UNLOADED]: true }),
                    ...(node.showsAllFiles && { [SHOWS_ALL_FILES]: true }),
                    ...(node.hasUnloadedDependencies && { [HAS_UNLOADED_DEPENDENCIES]: true }),
                    ...(node.compileOrder && { [IN_COMPILE_ORDER]: true }),
                    ...(node.compileOrder?.up && { [CAN_MOVE_UP]: true }),
                    ...(node.compileOrder?.down && { [CAN_MOVE_DOWN]: true }),
                    // not on a file missing on disk: there is nothing to read the types from
                    ...(node.type === 'file' && /\.cs$/i.test(node.name) && node.contextValue !== MISSING_ITEM && { [CSHARP_FILE]: true }),
                    nodeId: nodeIdentifier,
                    preventDefaultContextMenuItems: true
                })}
            >
                {(node.children?.length || node.hasChildren) ? (
                    <Icon
                        icon="chevron-right"
                        className="expand-icon"
                        width="16"
                        height="16"
                        style={{
                            display: 'inline-flex',
                            minWidth: '16px',
                            minHeight: '16px',
                            transform: node.expanded ? 'rotate(90deg)' : 'rotate(0deg)'
                        }}
                    />
                ) : (
                    <span className="expand-icon-placeholder"></span>
                )}
                <div
                    className="node-icon"
                    style={{
                        ...(iconConfig.border && !themeIcon ? {
                            width: '16px',
                            height: '9px',
                            position: 'relative',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderWidth: '3px 1px 2px 1px',
                            borderStyle: 'solid',
                            borderColor: 'var(--vscode-descriptionForeground)',
                            borderRadius: '2px',
                            marginBottom: '3px'
                        } : {
                            width: '16px',
                            height: '16px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        })
                    }}
                >
                    {themeIcon?.svg ? (
                        <img src={themeIcon.svg} width="16" height="16" alt="" style={{ display: 'block' }} />
                    ) : themeIcon?.fontCharacter && themeFont ? (
                        <span className="theme-glyph" style={{ fontFamily: themeFontFamily(themeFont.id), color: themeIcon.fontColor }}>
                            <span style={{ fontSize: themeIcon.fontSize ?? themeFont.size }}>{fontGlyph(themeIcon.fontCharacter)}</span>
                        </span>
                    ) : (
                        <Icon
                            icon={iconConfig.icon}
                            width={iconConfig.border ? "15" : "16"}
                            height={iconConfig.border ? "15" : "16"}
                            style={{
                                color: iconConfig.color,
                                display: 'block',
                                minWidth: iconConfig.border ? "15px" : "16px",
                                minHeight: iconConfig.border ? "15px" : "16px",
                                ...(iconConfig.border && {
                                    position: 'absolute',
                                    bottom: '-6px',
                                    left: '0px',
                                    background: 'var(--vscode-editor-background)'
                                })
                            }}
                        />
                    )}
                    {node.itemState === 'linked' && (
                        <span className="link-overlay"><Icon icon="link" width="10" height="10" style={{ display: 'block' }} /></span>
                    )}
                    {node.type === 'solution' && node.filterName && (
                        <span className="filter-overlay" title={node.filterName}>
                            <Icon icon="filter" width="10" height="10" style={{ display: 'block' }} />
                        </span>
                    )}
                    {node.itemState === 'missing' && (
                        <span className="missing-overlay" title={t('The file is missing on disk')}>
                            <Icon icon="warning" width="10" height="10" style={{ display: 'block', color: 'var(--vscode-editorWarning-foreground)' }} />
                        </span>
                    )}
                </div>
                {isRenaming ? (
                    <RenameInput
                        initialValue={node.name}
                        onConfirm={handleRenameConfirmLocal}
                        onCancel={handleRenameCancelLocal}
                    />
                ) : (
                    <>
                        <span
                            className={`node-name ${node.isStartupProject ? 'startup-project' : ''} ${marker ? `diagnostic-${marker.severity}` : ''}`}
                            {...(marker ? markerProps : { title: node.filesFromDisk ? t('{0}: MSBuild could not read this project here, so the tree shows its files without MSBuild', node.name) : node.name })}
                        
                        >{node.isUnavailable ? `${node.name} ${t('(unavailable)')}` : node.isUnloaded ? `${node.name} ${t('(unloaded)')}` : node.unsaved ? `${node.name} ${t('(not saved)')}` : node.name}</span>
                        {node.type === 'solution' && node.filterName && (
                            // A solution filter is open: its name and how much of the solution it loads
                            <span className="node-note" style={{ marginLeft: '6px', color: 'var(--vscode-descriptionForeground)', fontSize: '0.92em' }}>
                                {t(node.totalProjects === 1 ? '{0} ({1} of {2} project)' : '{0} ({1} of {2} projects)',
                                    node.filterName, node.loadedProjects ?? 0, node.totalProjects ?? 0)}
                            </span>
                        )}
                        {/* What the squiggle, the missing-file badge and the funnel show, for a screen reader (the row's name is its text) */}
                        {(markerTitle || node.itemState === 'missing') && (
                            <span className="visually-hidden">
                                {[node.itemState === 'missing' ? t('The file is missing on disk') : undefined, markerTitle].filter(Boolean).map(text => `, ${text}`).join('')}
                            </span>
                        )}
                        {node.newerVersion && (
                            // A newer stable version of the package (the NuGet manager's Updates tab); Update... opens it there
                            <span className="node-note" style={{ marginLeft: '6px', color: 'var(--vscode-descriptionForeground)', fontSize: '0.92em' }}>
                                {t('{0} available', node.newerVersion)}
                            </span>
                        )}
                    </>
                )}
            </div>
            {node.expanded && node.children && (
                <div className="tree-children" role="group">
                    {node.children.map((child, index, siblings) => (
                        <TreeNode
                            key={nodeIdToKey(child.nodeId)}
                            node={child}
                            level={level + 1}
                            posInSet={index + 1}
                            setSize={siblings.length}
                            inTestProject={isInTestProject}
                            inWebProject={isInWebProject}
                            onProjectAction={onProjectAction}
                            onToggleExpand={onToggleExpand}
                            onNodeClick={onNodeClick}
                            onNodeFocus={onNodeFocus}
                            onNodeContextMenu={onNodeContextMenu}
                            onRenameConfirm={onRenameConfirm}
                            onRenameCancel={onRenameCancel}
                            selectedNodeId={selectedNodeId}
                            selectedNodeIds={selectedNodeIds}
                            focusedNodeId={focusedNodeId}
                            renamingNodeId={renamingNodeId}
                            markers={markers}
                            dropTargetId={dropTargetId}
                            onNodeDragStart={onNodeDragStart}
                            onNodeDragOver={onNodeDragOver}
                            onNodeDrop={onNodeDrop}
                            onNodeDragEnd={onNodeDragEnd}
                            onNodeHover={onNodeHover}
                            onMarkerHover={onMarkerHover}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

export const TreeNode = React.memo(TreeNodeRow, treeNodePropsEqual);
