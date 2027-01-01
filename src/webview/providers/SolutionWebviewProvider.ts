import * as vscode from 'vscode';
import * as path from 'path';
import { ShowAllFiles } from '../../services/solution/showAllFiles';
import { TOOLBAR_ACTIONS, TOOLBAR_COMMANDS, ToolbarState } from '../../types/toolbar';
import { SolutionService } from '../../services/solution/solutionService';
import { SolutionTreeService } from '../../services/solution/solutionTreeService';
import { SolutionActionService } from '../../services/solution/solutionActionService';
import { DropResult, SolutionExpansionService } from '../../services/solution/solutionExpansionService';
import { FrameworkDropdownService } from '../../services/debug/frameworkDropdownService';
import { NodeIdService } from '../../services/solution/nodeIdService';
import { ProjectNode, SolutionData } from '../../types';
import { logger } from '../../core/logger';
import { SolutionWebView } from './views/SolutionWebview';
import { SimpleDebounceManager } from '../../services/shared/debounceManager';
import { NodeIdString } from '../../types/nodeId';
import { sendToSolutionUi } from './post';
import { SolutionBackendCmd, solutionBackendSchema } from '../../types/commands/backend';
import { receive } from '../../types/messageSchema';
import { assertNever } from '../../core/assertNever';
import { ProjectActionCmd } from '../../types/commands/project-action';
import { sln } from '../../core/utils';
import * as fs from 'fs';
import { t } from '../../core/i18n';
import { UnloadedProjects } from '../../services/solution/unloadedProjects';
import { filterHash, isSolutionFilter } from '../../services/solution/solutionFilter';
import { pathKey } from '../../services/project/items/projectItems';
import { FOCUSED_NODE_TYPE_CONTEXT, MenuCommandAction, menuCommands, nodeTypesWithAction, MSBUILD_PROJECT, msbuildProjectOffers } from '../../core/contextMenus';
import { DiagnosticsService } from '../../services/diagnostics/diagnosticsService';
import { computeMarkers, scopeOf } from '../../services/diagnostics/diagnosticsRollup';
import { ProjectItemsService } from '../../services/project/items/projectItemsService';
import { IconThemeService } from '../../services/shared/iconThemeService';
import { BuildConfiguration, solutionConfigurations, solutionPlatforms } from '../../services/build/buildConfiguration';
import { StartupChoice } from '../../services/debug/startupProfiles/startupChoice';
import { DebugConfigService } from '../../services/debug/debugConfigService';
import { startupState } from '../../services/debug/startupState';
import { FrameworkChoice } from '../../services/project/frameworkChoice';
import { Solution } from '../../core/Solution';
import { Settings } from '../../services/shared/settings';
import { solutionClipboard } from '../../services/solution/actions/fileActions';
import { notInTreeReason } from '../../services/solution/actions/loadActions';
import { PreviewSelectedItems } from '../../services/solution/previewSelectedItems';
import { solutionWorkspaceFolder } from '../../services/solution/workspaceFolders';
import { RecentSolutions } from '../../services/solution/recentSolutions';
import { openRecent } from '../../services/solution/recentSolutionsCommand';

import { handleAddNewItemAction, handleAddFileAction, handleAddFolderAction, handleCreateFileAction, handleCreateFolderAction, NewItemHost } from './solution/newItemHandlers';
import { isMsbuildProjectFile } from '../../parsers/projectKind';

const log = logger('SolutionWebviewProvider');

/** How long after a drop the tree still looks for the moved nodes to select them (a moved file waits for MSBuild) */
const DROP_REVEAL_MS = 10000;


export class SolutionWebviewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'shinobi-solution-webview';

    private _view?: vscode.WebviewView;
    private _focusedNodeId?: NodeIdString;
    /** Visual Studio's Preview Selected Items: the focused file opens in the preview tab, the focus stays in the tree */
    private readonly _preview = new PreviewSelectedItems(Settings.previewSelectedItems, async (filePath, type) => {
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(filePath), { preview: true, preserveFocus: true });
        if (type === 'generatedFile') {
            // Like Visual Studio's generated documents (and Open): the next build overwrites them
            await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');
        }
    });
    /** Nodes selected with Ctrl/Shift+click, reported by the webview */
    private _selectedNodeIds: NodeIdString[] = [];

    private _solutionChangeListener?: vscode.Disposable;
    private _solutionParseListener?: vscode.Disposable;
    private _solutionFrameworksListener?: vscode.Disposable;
    private _solutionCloseListener?: vscode.Disposable;
    /** The solution `_solutionChangeListener` listens to; another one is loaded e.g. after renaming the solution */
    private _listenedSolution?: Solution;
    private _activeEditorListener?: vscode.Disposable;
    private readonly _diagnosticsListener: vscode.Disposable;
    private readonly _recentListener: { dispose(): void };
    private readonly _iconThemeListener: vscode.Disposable;
    /** The webview has the current icon theme; reset when the webview (re)loads or the theme changes */
    private _iconThemeSent = false;
    private _localResourceRoots?: string;

    // Cache for solution tree data to improve expand performance
    private _cachedSolutionData?: ProjectNode[];
    private readonly _updateViewDebouncer: SimpleDebounceManager;
    /** A drop whose target opens and whose moved nodes are selected once the tree is rebuilt (and shows them) */
    /** Solution folders to open again once the tree is rebuilt after a drop moved them (their ids changed with their path) */
    private _reopenFolders?: { readonly paths: string[][]; readonly until: number };
    private _dropToReveal?: { readonly drop: DropResult; readonly until: number; opened: boolean };
    /** A file Add New Item created: selected once the tree has it (#124) */
    private _createdToReveal?: { readonly path: string; readonly until: number };
    private get webview(): vscode.Webview | undefined {
        return this._view?.webview;
    }

    public static Instance: SolutionWebviewProvider | null = null;
    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _context: vscode.ExtensionContext,
        private readonly _frameworkService: FrameworkDropdownService,
        private readonly _diagnostics: DiagnosticsService,
        private readonly _iconTheme: IconThemeService
    ) {
        SolutionWebviewProvider.Instance = this;
        this._updateViewDebouncer = new SimpleDebounceManager(async () => {
            try {
                log.debug('Debounced updateView triggered');

                // Load data asynchronously to prevent blocking
                log.debug('Loading solution data...');

                const solutionData = await this._getSolutionData();

                const restored = await SolutionExpansionService.restoreExpansionStates(solutionData, this._context);
                if (this._reopenFolders) {
                    const done = SolutionExpansionService.openSolutionFolders(this._reopenFolders.paths, solutionData, this._context);
                    if (done || Date.now() > this._reopenFolders.until) {
                        this._reopenFolders = undefined;
                    }
                }
                const dropped = await this._revealDrop(solutionData);
                const created = await this._findCreated(solutionData);
                // Rows opened or closed while this tree was built (they went to the tree shown until now) are opened or closed in it
                // too; it becomes the one expand and collapse work on at once, before anything else can come in between
                await SolutionExpansionService.followChangesSince(restored, solutionData, this._context);
                this._cachedSolutionData = solutionData;
                await this._sendSolutionData(solutionData);
                if (dropped.length > 0) {
                    sendToSolutionUi(this.webview, { type: 'selectNode', payload: { nodeId: dropped[0], nodeIds: dropped, focus: false, afterDrop: true } });
                }
                if (created) {
                    sendToSolutionUi(this.webview, { type: 'selectNode', payload: { nodeId: created, focus: false } });
                }
                // Note: hideLoading is not needed here - the solutionData message handler
                // will automatically set loading=false in useVsCodeApi.ts (line 388-389)
            } catch (error) {
                log.error('Error updating solution webview:', error);
                sendToSolutionUi(this.webview, {
                    type: 'error',
                    payload: {
                        message: error instanceof Error && error.message ? error.message : t('Unknown error')
                    }
                });

                // Hide loading bar on error
                sendToSolutionUi(this.webview, { type: 'hideLoading', });
            }
        }, 100);
        this._diagnosticsListener = _diagnostics.onDidChange(() => this._sendDiagnostics());
        this._recentListener = RecentSolutions.onDidChange(() => this._sendRecentSolutions());
        this._iconThemeListener = _iconTheme.onDidChange(() => {
            this._iconThemeSent = false;
            this._sendIconTheme();
        });
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;
        this._iconThemeSent = false;
        this._localResourceRoots = undefined;

        this._applyWebviewOptions();

        webviewView.webview.html = SolutionWebView.getHtmlForWebview(this._extensionUri, webviewView.webview);

        // The listeners of this view go with it: the view is resolved twice (sidebar and secondary sidebar) and again after
        // a move, and disposing an older view must not drop the listeners of one resolved after it (#129)
        const listeners: vscode.Disposable[] = [];
        listeners.push(webviewView.webview.onDidReceiveMessage(receive(solutionBackendSchema, problem => log.warn(problem), message => this._handleMessage(message))));

        // A hidden view can't have focus, so stop keyboard shortcuts from targeting it
        listeners.push(webviewView.onDidChangeVisibility(() => {
            if (!webviewView.visible) {
                this._focusedNodeId = undefined;
                vscode.commands.executeCommand('setContext', FOCUSED_NODE_TYPE_CONTEXT, '');
            }
        }));

        // Track active editor changes to highlight the active file in the tree (a view that is resolved again, after it
        // was disposed, must not leave the listener of the old one behind)
        this._activeEditorListener?.dispose();
        const activeEditorListener = vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor && this._view?.visible && Settings.trackActiveItem()) {
                void this.syncWithActiveDocument({ track: true });
            }
            if (editor && this._view) {
                const activeFilePath = editor.document.uri.fsPath;
                sendToSolutionUi(this.webview, {
                    type: 'activeFileChanged',
                    payload: {
                        filePath: activeFilePath
                    }
                });
            }
        });
        this._activeEditorListener = activeEditorListener;
        listeners.push(activeEditorListener);
        listeners.push(webviewView.onDidDispose(() => {
            listeners.forEach(listener => listener.dispose());
            if (this._activeEditorListener === activeEditorListener) {
                this._activeEditorListener = undefined;
            }
            if (this._view === webviewView) {
                this._view = undefined;
            }
        }));

        // Send current active file on initial load
        if (vscode.window.activeTextEditor && this._view) {
            const activeFilePath = vscode.window.activeTextEditor.document.uri.fsPath;
            sendToSolutionUi(this.webview, {
                type: 'activeFileChanged',
                payload: {
                    filePath: activeFilePath
                }
            });
        }

        void this._sendCachedData();
    }

    /** Tree node that keyboard shortcuts apply to, if the tree has focus */
    public get focusedNodeId(): NodeIdString | undefined {
        return this._focusedNodeId;
    }

    /**
     * Runs a tree node action invoked from the native (`webview/context`) context menu.
     */
    public async runNodeAction(action: ProjectActionCmd['action'], nodeId: NodeIdString): Promise<void> {
        if (action === 'rename') {
            // Rename is an inline edit in the tree, so hand it back to the webview
            sendToSolutionUi(this.webview, { type: 'startRename', payload: { nodeId } });
            return;
        }
        // A key binding on an MSBuild project that is not a .NET project (Alt+Enter, Ctrl+Shift+A): only what its menu offers
        if (SolutionTreeService.findNodeById(nodeId, this._cachedSolutionData ?? [])?.contextValue === MSBUILD_PROJECT && !msbuildProjectOffers(action)) {
            log.debug(`${action} is not offered on ${nodeId}`);
            return;
        }
        // On a node of a multi-selection, commands of Visual Studio's multi-select act on all selected nodes
        // that offer them (a menu only knows the clicked node)
        if (this._selectedNodeIds.length > 1 && this._selectedNodeIds.includes(nodeId)
            && SolutionActionService.multiSelectActions.includes(action) && action in menuCommands) {
            const types = nodeTypesWithAction(action as MenuCommandAction);
            const targets = this._selectedNodeIds.filter(id => types.includes(NodeIdService.parse(id).type));
            if (targets.length > 1) {
                await SolutionActionService.handleMultiAction(action, targets);
                if (!['copy', 'cut', 'build', 'rebuild', 'clean'].includes(action)) {
                    await this._triggerImmediateTreeRefresh(`${action} on ${targets.length} nodes`);
                }
                return;
            }
        }
        await this._handleMessage({ type: 'projectAction', payload: { action, nodeId } as ProjectActionCmd });
    }

    /** Visual Studio's "Collapse All" in the title bar */
    public async collapseAll(): Promise<void> {
        if (!this._cachedSolutionData) {
            return;
        }
        SolutionExpansionService.collapseAll(this._cachedSolutionData, this._context);
        await this._sendCachedData();
    }

    /** Visual Studio's "Show All Files" in the title bar */
    /**
     * Visual Studio's Refresh: the solution file, every project (its file and folders) and MSBuild's items are read again, for
     * changes the watchers did not see (a branch switch, a props file outside the workspace)
     */
    public async refreshFromDisk(): Promise<void> {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            return;
        }
        await solution.refresh();
        await Promise.all([...solution.projects.values()].map(project => Promise.all([project.refresh(), project.reevaluateItems()])));
        this.refresh();
    }

    /**
     * A drop, or Paste of cut projects and solution folders: moves them (the drop rules), keeps the solution folders that were open
     * open at their new place, and opens the target and selects what moved
     */
    private async _moveNodes(nodeIds: readonly NodeIdString[], targetNodeId: NodeIdString, copy: boolean): Promise<void> {
        const tree = this._cachedSolutionData ?? [];
        const open = SolutionExpansionService.openSolutionFolderPaths(tree);
        const into = SolutionExpansionService.solutionFolderPath(targetNodeId, tree) ?? [];
        const reopen = copy ? [] : nodeIds.flatMap(id => {
            const from = SolutionTreeService.findNodeById(id, tree)?.type === 'solutionFolder' ? SolutionExpansionService.solutionFolderPath(id, tree) : undefined;
            return from ? SolutionExpansionService.pathsAfterMove(open, from, into) : [];
        });
        const drop = await SolutionActionService.moveNodes(nodeIds, targetNodeId, copy);
        if (drop && reopen.length > 0) {
            this._reopenFolders = { paths: reopen, until: Date.now() + DROP_REVEAL_MS };
        }
        if (drop) {
            this._dropToReveal = { drop, until: Date.now() + DROP_REVEAL_MS, opened: false };
        }
        // Solution nodes change the solution file, files and folders the disk: refresh both ways, like the other operations
        const solution = SolutionService.getActiveSolution();
        if (solution) {
            this.handleFileChange(solution.solutionPath, 'changed');
        }
        await this._triggerImmediateTreeRefresh(`drop of ${nodeIds.length} node(s)`);
    }

    /** The toolbar's Preview Selected Items button (a user setting, as Visual Studio keeps it for every solution) */
    public async togglePreviewSelectedItems(): Promise<void> {
        await vscode.workspace.getConfiguration('shinobi.solutionExplorer')
            .update('previewSelectedItems', !Settings.previewSelectedItems(), vscode.ConfigurationTarget.Global);
        this.refreshToolbar();
    }

    /** The toolbar shows the settings again (a setting changed) */
    public refreshToolbar(): void {
        const solution = SolutionService.getActiveSolution();
        if (solution) {
            this._updateDescription(solution);
        }
    }

    public async toggleShowAllFiles(): Promise<void> {
        await ShowAllFiles.toggle();
        const solution = SolutionService.getActiveSolution();
        await Promise.all([...(solution?.projects.values() ?? [])].map(project => project.reloadFileTree()));
        this.refresh();
    }

    /**
     * Visual Studio's "Sync with Active Document": selects the file of the active editor in the tree.
     * Tracking the active item (`shinobi.solutionExplorer.trackActiveItem`) does the same quietly,
     * without moving the focus and without a message for files outside the solution.
     */
    public async syncWithActiveDocument({ track = false } = {}): Promise<void> {
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        const uri = vscode.window.activeTextEditor?.document.uri
            ?? (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? input.uri : undefined);
        if (!uri || uri.scheme !== 'file' || !this._view || !this._cachedSolutionData) {
            return;
        }
        const nodeId = await SolutionExpansionService.revealPath(uri.fsPath, this._cachedSolutionData, this._context);
        if (!nodeId) {
            if (!track) {
                vscode.window.showInformationMessage(notInTreeReason(uri.fsPath, SolutionService.getActiveSolution()));
            }
            return;
        }
        if (!track) {
            this._view.show(false);
        }
        await this._sendCachedData();
        sendToSolutionUi(this.webview, { type: 'selectNode', payload: { nodeId, focus: !track } });
    }

    private async _handleMessage(message: SolutionBackendCmd) {
        log.debug('Received message:', message);

        switch (message.type) {
            case 'toolbarAction':
                // Only the commands of the toolbar buttons and the choices of its menu, whatever the webview sends
                if ('value' in message.payload) {
                    const { action, value } = message.payload;
                    if (action === 'setConfiguration' && BuildConfiguration.available.includes(value)) {
                        await BuildConfiguration.set(value);
                    } else if (action === 'setPlatform' && BuildConfiguration.availablePlatforms.includes(value)) {
                        await BuildConfiguration.setPlatform(value);
                    } else if (action === 'setFramework') {
                        const option = this._frameworkService.getFrameworkOptions().find(candidate => (candidate.value ?? '') === value);
                        if (option) {
                            await this._frameworkService.setActiveFramework(option.value);
                            // The Dependencies tree and the toolbar follow the choice
                            this.refresh();
                        }
                    }
                } else if (message.payload?.action && TOOLBAR_ACTIONS.includes(message.payload.action)) {
                    await vscode.commands.executeCommand(TOOLBAR_COMMANDS[message.payload.action]);
                }
                break;

            case 'openGettingStarted':
                await vscode.commands.executeCommand('shinobi.gettingStarted');
                break;

            case 'openRecentSolution':
                // Only a file of the list, whatever the webview sends
                if (RecentSolutions.has(message.payload.path)) {
                    await openRecent(message.payload.path, this._context.globalState, { newWindow: message.payload.newWindow === true });
                }
                break;

            case 'pinRecentSolution':
                if (RecentSolutions.has(message.payload.path)) {
                    await RecentSolutions.setPinned(message.payload.path, message.payload.pinned);
                }
                break;

            case 'getSolutionData':
                log.debug('Handling getSolutionData request');
                // The page asks when it (re)loads (shown again, or reloaded for a new icon theme's folder): it starts without the icon theme (#55)
                this._iconThemeSent = false;
                await this._sendCachedData();
                break;

            case 'projectAction':
                if (message.payload.action && message.payload.nodeId) {
                    log.debug('Handling projectAction:', message.payload);

                    // Handle addFile and addFolder specially - create temporary node in edit mode or create actual file/folder
                    if (message.payload.action === 'addFile') {
                        if (message.payload.data?.confirmed) {
                            await handleCreateFileAction(message.payload.nodeId, message.payload.data.name, this._newItemHost);
                        } else {
                            await handleAddFileAction(message.payload.nodeId, this._newItemHost);
                        }
                    } else if (message.payload.action === 'showDiagnostics') {
                        const node = SolutionTreeService.findNodeById(message.payload.nodeId, this._cachedSolutionData ?? []);
                        if (node) {
                            const scope = scopeOf(node, projectPath => ProjectItemsService.instance.get(projectPath)?.linkedEntries() ?? []);
                            await vscode.commands.executeCommand('shinobi.internal.errorList.showScope', node.name, scope, message.payload.data?.severity);
                        }
                    } else if (message.payload.action === 'addNewItem') {
                        await handleAddNewItemAction(message.payload.nodeId, undefined, file => this._revealCreated(file));
                    } else if (message.payload.action === 'addNewItemAbove' || message.payload.action === 'addNewItemBelow') {
                        await handleAddNewItemAction(message.payload.nodeId, message.payload.action === 'addNewItemAbove' ? 'above' : 'below', file => this._revealCreated(file));

                    } else if (message.payload.action === 'addFolder') {
                        if (message.payload.data?.confirmed) {
                            await handleCreateFolderAction(message.payload.nodeId, message.payload.data.name, this._newItemHost);
                        } else {
                            await handleAddFolderAction(message.payload.nodeId, this._newItemHost);
                        }
                    } else if (message.payload.action === 'paste' && solutionClipboard.current.length > 0
                        && ['solution', 'solutionFolder'].includes(NodeIdService.parse(message.payload.nodeId).type)) {
                        // Visual Studio's Paste of a cut project or solution folder: a move in the solution, shown like a drop
                        const cut = solutionClipboard.current;
                        solutionClipboard.current = [];
                        await this._moveNodes(cut, message.payload.nodeId, false);
                    } else {
                        await SolutionActionService.handleProjectAction(message.payload);

                        // Trigger the same file change handling that the file watcher would do for operations that modify the .sln file
                        const solutionFileOperations = ['addSolutionFolder', 'removeSolutionFolder', 'addSolutionItem', 'removeSolutionItem'];
                        if (solutionFileOperations.includes(message.payload.action)) {
                            const solution = SolutionService.getActiveSolution();
                            if (solution) {
                                log.debug(`Triggering immediate file change handling after ${message.payload.action} operation`);
                                this.handleFileChange(solution.solutionPath, 'changed');
                            }
                        }

                        // Trigger immediate tree refresh for file/folder operations that affect the filesystem
                        const operationsThatAffectTree = ['deleteFile', 'rename', 'removeProject', 'deleteProject', 'addExistingItem', 'addExistingItemAbove', 'addExistingItemBelow'];
                        if (operationsThatAffectTree.includes(message.payload.action)) {
                            const nodeId = NodeIdService.parse(message.payload.nodeId);
                            if (!nodeId.path) {
                                log.error('Invalid node ID, cannot extract path for immediate refresh:', message.payload.nodeId);
                                return;
                            }
                            const fileName = path.basename(nodeId.path);
                            await this._triggerImmediateTreeRefresh(`${message.payload.action} operation: ${fileName}`);
                        }
                    }
                }
                break;

            case 'treeSelectionChanged':
                this._selectedNodeIds = message.payload.nodeIds;
                break;

            case 'treeFocusChanged':
                this._focusedNodeId = message.payload.nodeId;
                await vscode.commands.executeCommand('setContext', FOCUSED_NODE_TYPE_CONTEXT, message.payload.nodeType ?? '');
                {
                    // A file missing on disk has nothing to preview (the editor would only say it was not found)
                    const focused = message.payload.nodeId ? SolutionTreeService.findNodeById(message.payload.nodeId, this._cachedSolutionData ?? []) : undefined;
                    const previewable = message.payload.nodeId && focused?.itemState !== 'missing';
                    this._preview.focusChanged(previewable ? message.payload.nodeType : undefined, previewable ? NodeIdService.parse(message.payload.nodeId!)?.path : undefined);
                }
                break;

            case 'moveNodes': {
                const { nodeIds, targetNodeId, copy } = message.payload;
                if (!Array.isArray(nodeIds) || typeof targetNodeId !== 'string') {
                    log.warn('moveNodes without nodes or target ignored');
                    break;
                }
                await this._moveNodes(nodeIds, targetNodeId, copy === true);
                break;
            }

            case 'expandNode':
                if (message.payload.nodeId) {
                    log.debug('Handling expandNode request:', message.payload.nodeId);
                    await SolutionExpansionService.handleExpandNode(
                        message.payload.nodeId!,
                        this._cachedSolutionData || null,
                        () => this._sendCachedData(),
                        this._context
                    );
                }
                break;

            case 'collapseNode':
                if (message.payload.nodeId) {
                    log.debug('Handling collapseNode request:', message.payload.nodeId);
                    await SolutionExpansionService.handleCollapseNode(
                        message.payload.nodeId!,
                        this._cachedSolutionData || null,
                        () => this._sendCachedData(),
                        this._context
                    );
                }
                break;

            default:
                // A message of an older webview (or of the NuGet manager's): the type says it cannot come
                assertNever(message, unknown => log.debug('Unknown message command:', unknown));
        }
    }

    private async _getSolutionData(): Promise<ProjectNode[]> {
        log.debug('Getting solution data...');

        const workspaceRoot = solutionWorkspaceFolder()?.uri.fsPath || '';
        log.debug('Workspace root:', workspaceRoot);

        // First check if we already have an active solution for the same workspace
        let solution = SolutionService.getActiveSolution();

        // The solution closed because its file was deleted: the tree stays empty (no discovery, which could open another solution or
        // ask which one) until the file comes back or a solution is opened
        if (!solution && SolutionService.closedSolutionPath) {
            log.debug('The solution file was deleted, showing no solution');
            return [];
        }

        // A loaded solution stays, also one opened from outside the workspace folder (Open Solution...)
        if (!solution || !solution.solutionPath) {
            log.debug('No active solution, discovering solution...');
            solution = await SolutionService.discoverAndInitializeSolution() || undefined;
        } else {
            log.debug('Reusing existing active solution:', solution.solutionPath);
        }
        if (solution) {
            ShowAllFiles.setSolution(solution.solutionPath);
        }
        if (!solution) {
            log.debug('No solution found or failed to initialize');
            return [];
        }

        BuildConfiguration.setAvailable(solutionConfigurations(solution.solutionFile));
        BuildConfiguration.setAvailablePlatforms(solutionPlatforms(solution.solutionFile));

        // Listen to the solution once per loaded solution (it is replaced e.g. after a rename)
        if (this._listenedSolution !== solution) {
            this._solutionChangeListener?.dispose();
            this._solutionParseListener?.dispose();
            this._solutionFrameworksListener?.dispose();
            this._solutionCloseListener?.dispose();
            this._listenedSolution = solution;
            // Bring the startup configuration in line with the active configuration and the MSBuild
            // output path once per solution, e.g. when the configuration changed in another session
            StartupChoice.updateContext(solution.solutionPath);
            void startupState.invalidate('solution opened');
            void vscode.commands.executeCommand('shinobi.internal.refreshTests');
            // A project the startup profile names was added or removed: its launches follow (refreshes run one after another;
            // a refresh does not touch the solution file, so this does not loop)
            this._solutionParseListener = solution.onDidParse(() => void startupState.invalidate('project list'));
            // TargetFrameworks of the startup project edited: F5 follows without a reload (GitHub issue #57)
            this._solutionFrameworksListener = solution.onDidChangeProjectFrameworks(projectPath => void (startupState.snapshot.profileCompound
                ? startupState.invalidate('target frameworks')
                : DebugConfigService.startupFrameworksChanged(projectPath, FrameworkChoice.get(solution.solutionPath))));
            this._solutionChangeListener = solution.onDidChange(() => {
                log.debug('Solution changed (including launch.json), updating tree...');
                this._updateViewDebouncer.trigger();
            });
            // Its file was deleted and stayed gone: the tree empties (SolutionService no longer has it as the active solution)
            this._solutionCloseListener = solution.onDidClose(() => this._updateViewDebouncer.trigger());
        }

        // Solution path available for potential future use

        // Get solution file data
        const solutionData = solution.solutionFile;
        if (!solutionData) {
            log.debug('Failed to get solution data');
            return [];
        }

        log.debug('Got solution data:', solutionData);

        this._frameworkService.setSolution(solution);
        this._updateDescription(solution);

        // Convert solution data to tree structure for the React component
        return await SolutionTreeService.buildSolutionTree(solution);
    }

    /**
     * Shows the active configuration and framework next to the view title, like Visual Studio's toolbar;
     * the startup profile's name instead of the framework while a profile is active
     */
    private _updateDescription(solution: Solution) {
        if (this._view) {
            const platform = BuildConfiguration.availablePlatforms.length > 1 ? BuildConfiguration.activePlatform : undefined;
            const startup = StartupChoice.activeProfileName(solution.solutionPath) ?? solution.getActiveFramework();
            this._view.description = [[BuildConfiguration.active, platform].filter(Boolean).join(' | '), startup].filter(Boolean).join(' · ');
            this._toolbarState = {
                configuration: [BuildConfiguration.active, platform].filter(Boolean).join(' | '),
                configurations: BuildConfiguration.available,
                activeConfiguration: BuildConfiguration.active,
                platforms: BuildConfiguration.availablePlatforms,
                activePlatform: BuildConfiguration.activePlatform,
                frameworks: this._frameworkService.getFrameworkOptions().map(option => ({
                    value: option.value ?? '', label: option.label, checked: option.value === this._frameworkService.getActiveFramework(),
                })),
                ...(startup ? { startup } : {}),
                showAllFiles: ShowAllFiles.isOn(),
                previewSelectedItems: Settings.previewSelectedItems(),
            };
            this._sendToolbarState();
        }
    }

    /** What the new file and folder handlers use of this provider */
    private get _newItemHost(): NewItemHost {
        return { webview: this.webview, context: this._context, refreshTree: reason => this._triggerImmediateTreeRefresh(reason) };
    }

    /** Recent Projects and Solutions, which the view lists while no solution is open (VS's start window) */
    private _sendRecentSolutions(): void {
        if (this._view) {
            const items = RecentSolutions.entries().map(({ file, pinned }) => ({ path: file, name: path.basename(file), folder: path.dirname(file), pinned }));
            sendToSolutionUi(this.webview, { type: 'recentSolutions', payload: { items } });
        }
    }

    private _toolbarState: ToolbarState | undefined;

    /** The state of the toolbar above the tree (configuration, framework or startup profile, Show All Files) */
    private _sendToolbarState(): void {
        if (this._view && this._toolbarState) {
            sendToSolutionUi(this.webview, { type: 'toolbarState', payload: this._toolbarState });
        }
    }

    public refresh() {
        log.debug('Refresh called');

        // Use incremental update instead of full refresh
        this._updateViewDebouncer.trigger();
    }

    /**
     * Sends cached data to webview without reloading solution - used for node expansion
     */
    private async _sendCachedData() {
        log.debug('Sending cached data to webview (no reload)');

        if (!this._view) {
            log.debug('No webview available, skipping send');
            return;
        }

        if (!this._cachedSolutionData) {
            log.debug('No cached data available, falling back to full reload');
            return this._updateViewDebouncer.trigger();
        }

        try {
            // Send cached data with expansion states already applied
            await this._sendSolutionData(this._cachedSolutionData);

            // Note: hideLoading is not needed here - the solutionData message handler
            // will automatically set loading=false in useVsCodeApi.ts (line 388-389)

        } catch (error) {
            log.error('Error sending cached data:', error);
        }
    }

    public handleFileChange(filePath: string, changeType: 'created' | 'changed' | 'deleted') {
        const fileName = path.basename(filePath);

        // Handle different types of file changes
        if (isSolutionFilter(filePath)) {
            this.solutionFilterChanged(filePath, changeType);
        } else if (sln(filePath)) {
            const active = SolutionService.getActiveSolution()?.solutionPath;
            // (compared as the file system does: VS Code's watcher may spell a Windows path in another case than the solution's)
            if (changeType === 'deleted' && active && pathKey(path.normalize(filePath)) === pathKey(path.normalize(active))) {
                // The open solution's file was deleted: the tree stays as it is. A replaced file (git checkout, an editor's safe
                // write) comes back at once and the Solution reloads; one that stays gone closes it (`onDidClose` above)
                return;
            }
            const reopening = changeType === 'deleted' ? undefined : SolutionService.reopenIfReappeared(filePath);
            if (reopening) {
                // The file of the solution that closed when it was deleted is back: it opens again, then the tree follows
                void reopening.then(() => this._updateViewDebouncer.trigger());
            } else {
                this._updateViewDebouncer.trigger(); // Full refresh with expansion state preservation
            }
        } else if (isMsbuildProjectFile(fileName)) {
            log.debug(`Project file ${changeType}: ${fileName}`);
            this._updateViewDebouncer.trigger(); // Simple full refresh
        } else {
            // All other files - use simple full refresh
            log.debug(`File ${changeType}: ${fileName}`);
            this._updateViewDebouncer.trigger(); // Simple full refresh
        }
    }

    /**
     * The open solution filter changed on disk (a pull): it opens again, as Visual Studio reloads a changed filter. Not when the content
     * is what it was opened with (the extension wrote it). Deleted: the session stays as it is.
     */
    private solutionFilterChanged(filePath: string, changeType: 'created' | 'changed' | 'deleted'): void {
        const active = SolutionService.getActiveSolution()?.solutionPath;
        const open = active ? UnloadedProjects.activeFilter(active) : undefined;
        if (!open || changeType === 'deleted' || pathKey(path.normalize(filePath)) !== pathKey(open.filterPath)) {
            return;
        }
        let content: string;
        try {
            content = fs.readFileSync(filePath, 'utf8');
        } catch (error) {
            log.warn(`Could not read ${filePath}:`, error);
            return;
        }
        if (filterHash(content) === open.hash) {
            return;
        }
        log.info(`${path.basename(filePath)} changed, opening it again`);
        void SolutionService.openSolution(open.filterPath).then(() => this._updateViewDebouncer.trigger());
    }

    /**
     * Centralized method to send solution data with expansion states already applied
     * This ensures expansion states are always restored before sending data to UI
     */
    private async _sendSolutionData(projects: ProjectNode[]): Promise<void> {

        if (!this._view) {
            return;
        }

        const data: SolutionData = { projects };
        sendToSolutionUi(this.webview, {
            type: 'solutionData',
            payload: data
        });
        this._sendDiagnostics(projects);
        this._sendToolbarState();
        // Shown only without a solution (an empty tree)
        if (projects.length === 0) {
            this._sendRecentSolutions();
        }
        if (!this._iconThemeSent) {
            this._sendIconTheme();
        }
    }

    /** Lets the webview load our bundle and the files of the user's icon theme */
    private _applyWebviewOptions(): void {
        if (!this._view) {
            return;
        }
        const themeRoot = this._iconTheme.themeRoot;
        const localResourceRoots = [
            vscode.Uri.joinPath(this._extensionUri, 'out', 'webview'),
            ...(themeRoot ? [themeRoot] : [])
        ];
        const key = localResourceRoots.map(uri => uri.toString()).join('|');
        if (key !== this._localResourceRoots) {
            this._localResourceRoots = key;
            this._view.webview.options = { enableScripts: true, localResourceRoots };
        }
    }

    /** Sends the user's file icon theme; the webview falls back to its own icons without one */
    private _sendIconTheme(): void {
        if (!this._view) {
            return;
        }
        this._applyWebviewOptions();
        this._iconThemeSent = true;
        sendToSolutionUi(this.webview, {
            type: 'iconTheme',
            payload: { theme: this._iconTheme.payloadFor(this._view.webview) }
        });
    }

    /** Sends the error/warning markers for the given (or last sent) tree */
    private _sendDiagnostics(projects: ProjectNode[] | undefined = this._cachedSolutionData): void {
        if (!this._view || !projects) {
            return;
        }
        sendToSolutionUi(this.webview, {
            type: 'diagnostics',
            payload: { markers: computeMarkers(projects, this._diagnostics.counts, projectPath => ProjectItemsService.instance.get(projectPath)?.linkedEntries() ?? []) }
        });
    }

    /**
     * After a drop, like Visual Studio: the node it went into opens (once) and the moved nodes get selected. A moved
     * file shows only once MSBuild evaluated its project again, so later rebuilds look for them, for a while.
     */
    private async _revealDrop(tree: ProjectNode[]): Promise<NodeIdString[]> {
        const pending = this._dropToReveal;
        if (!pending) {
            return [];
        }
        if (Date.now() > pending.until) {
            this._dropToReveal = undefined;
            return [];
        }
        const revealed = await SolutionExpansionService.revealDrop(pending.drop, tree, this._context, !pending.opened);
        pending.opened = true;
        if (revealed.length > 0) {
            this._dropToReveal = undefined;
        }
        return revealed;
    }

    /**
     * After Add New Item, like Visual Studio: the new file's folders open and the file gets selected (the editor keeps the
     * focus). The file shows once its project has picked it up, so later rebuilds look for it, for a while.
     */
    private _revealCreated(file: string): void {
        this._createdToReveal = { path: file, until: Date.now() + DROP_REVEAL_MS };
        void this._triggerImmediateTreeRefresh('new item');
    }

    private async _findCreated(tree: ProjectNode[]): Promise<NodeIdString | undefined> {
        const pending = this._createdToReveal;
        if (!pending) {
            return undefined;
        }
        if (Date.now() > pending.until) {
            this._createdToReveal = undefined;
            return undefined;
        }
        const nodeId = await SolutionExpansionService.revealPath(pending.path, tree, this._context);
        if (nodeId) {
            this._createdToReveal = undefined;
        }
        return nodeId;
    }

    /**
     * Triggers an immediate refresh of the tree after a file operation
     */
    private async _triggerImmediateTreeRefresh(reason: string): Promise<void> {
        try {
            log.debug(`Triggering immediate tree refresh: ${reason}`);

            // Force all projects to refresh their file trees (this will reload folder contents)
            const solution = SolutionService.getActiveSolution();
            if (solution) {
                await solution.forceRefreshAllProjects();
            }

            // Force a complete tree update with expansion state preservation
            await this._updateViewDebouncer.trigger();
        } catch (error) {
            log.error('Error triggering immediate tree refresh:', error);
        }
    }

    /**
     * Dispose of resources
     */
    dispose(): void {
        this._preview.dispose();
        this._diagnosticsListener.dispose();
        this._recentListener.dispose();
        this._iconThemeListener.dispose();
        if (this._solutionChangeListener) {
            this._solutionChangeListener.dispose();
            this._solutionChangeListener = undefined;
        }
        this._solutionParseListener?.dispose();
        this._solutionParseListener = undefined;
        this._solutionFrameworksListener?.dispose();
        this._solutionFrameworksListener = undefined;
        this._solutionCloseListener?.dispose();
        this._solutionCloseListener = undefined;
        if (this._activeEditorListener) {
            this._activeEditorListener.dispose();
            this._activeEditorListener = undefined;
        }
    }
}