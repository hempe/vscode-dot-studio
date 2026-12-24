import * as vscode from 'vscode';
import * as path from 'path';
import { FrameworkDropdownService } from './services/debug/frameworkDropdownService';
import { SolutionService } from './services/solution/solutionService';
import { SolutionWebviewProvider } from './webview/providers/SolutionWebviewProvider';
import { DiagnosticsService } from './services/diagnostics/diagnosticsService';
import { IconThemeService } from './services/shared/iconThemeService';
import { DotnetTaskProvider, DOTNET_TASK_TYPE } from './services/build/dotnetTaskProvider';
import { ErrorListViewProvider, ERROR_LIST_VIEW } from './webview/providers/ErrorListViewProvider';
import { ErrorListStatusBar } from './services/diagnostics/errorListStatusBar';
import { ERROR_LIST_COMMAND_PREFIX } from './core/contextMenus';
import type { ErrorListRowContext } from './types/errorList';
import { registerNativeContextMenuCommands } from './webview/providers/nativeContextMenu';
import { CentralPackageWatchers, reevaluateProjectsUsing } from './services/nuget/centralPackageWatchers';
import { OwnWrites } from './services/shared/ownWrites';
<<<<<<< HEAD
import { logger as loggerFn } from './core/logger';
import { checkCSharpExtension } from './services/shared/csharpExtensionCheck';
import { offerLegacyConfigMove } from './services/nuget/legacyConfigOffer';
=======
import { isExcludedProjectFile } from './core/constants';
import { logger as loggerFn, setLogSink } from './core/logger';
import { checkCSharpExtensionWhenDotnet } from './services/shared/csharpExtensionCheck';
import { BuildConfiguration } from './services/build/buildConfiguration';
import { activeProjectBuild } from './services/build/activeBuild';
import { SlnxMigration } from './services/solution/slnxMigration';
import { LegacyConfigOffer, offerLegacyConfigMove } from './services/nuget/legacyConfigOffer';
import { NuGetV3Offer } from './services/nuget/nugetV3Offer';
>>>>>>> origin/1.8
import { FrameworkChoice } from './services/project/frameworkChoice';
import { applyChosenFramework as applyPickedFramework } from './services/code/projectContext';
import { reportPacked } from './services/build/pack';
import { UnloadedProjects } from './services/solution/unloadedProjects';
import { UnloadedVisibility } from './services/solution/unloadedVisibility';
import { offerToolRestore } from './services/tools/toolRestoreOffer';
import { registerRenameSync } from './services/code/renameSync';
import { workspaceHasDotnetFiles } from './services/solution/dotnetWorkspace';
<<<<<<< HEAD
=======
import { dotnetFound } from './services/shared/dotnetPresence';
import { initializeMonoVsTest } from './services/testing/monoVsTest';
>>>>>>> origin/1.8
import { workspaceFolderOf } from './services/solution/workspaceFolders';
import { DevCertDebugConfigurationProvider, initDevCertCheck } from './services/debug/devCert/devCertCheck';
import { registerInlineValues } from './services/debug/inlineValues/inlineValuesProvider';
import { ExceptionBreakpoints } from './services/debug/exceptionSettings/exceptionBreakpointsTracker';
import { EditorConfigHint } from './services/code/editorConfigHint';
import { initAspireHints, showMissingCliAfterFailedBuild } from './services/debug/aspire/aspireHints';
import { isAspireAppHostFile } from './services/debug/aspire/aspireAppHost';
import { startupProfilesChanged } from './services/debug/startupProfiles/startProfile';
import { registerStartupStatusBar } from './services/debug/startupStatusBar';
import { startupState } from './services/debug/startupState';
import { registerOpenWithoutFolder } from './services/solution/openWithoutFolder';
import { RUN_DEBUG_TYPE, RunAdapterFactory, RunWithoutDebuggerProvider } from './services/debug/run/runWithoutDebugger';
import { NotStartableStartupProvider } from './services/debug/notStartable';
import { stopOrphanedDevServers } from './services/debug/blazor/orphanedDevServer';
import { ClrArchitectureTrackerFactory, ClrStartupProvider } from './services/debug/clrArchitecture';
import { STARTUP_PREBUILD_NO_DEBUG } from './services/debug/launch/x64Debug';
import { Settings } from './services/shared/settings';
import { ProjectItemsService } from './services/project/items/projectItemsService';
import { RatingPrompt } from './services/shared/ratingPromptVsCode';
import { applyUnloadedToLanguageServer, rememberLanguageServerStart } from './services/shared/languageServerSolutionVsCode';
import { registerHttpClient } from './features/httpClient/entry';
import { registerEndpointsExplorer } from './features/endpoints/entry';
import * as features from './features/loaders';
import type { TestExplorer } from './services/testing/testExplorer';
import { registerLogging } from './activation/logging';
import { initState } from './activation/state';
import { registerFeatureCommands } from './activation/contributions';
import { registerTreeNodeContributors } from './activation/contributions/treeNodes';
import { registerWatchers } from './activation/watchers';
import { registerSolutionExplorerLocation } from './activation/solutionExplorerLocation';
import { registerStartup } from './activation/startup';
import { registerNuGet } from './activation/nuget';
import { BuildConfiguration } from './services/build/buildConfiguration';
import { StartupChoice } from './services/debug/startupProfiles/startupChoice';

const logger = loggerFn('Extensions');

// The resource editor's view type (package.json), here so that registering it does not need its code
const RESX_EDITOR_VIEW_TYPE = 'shinobi.resxEditor';
// The kinds of the refactorings' code actions (Refactorings.metadata in the refactoring chunk)
const REFACTORING_METADATA: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.RefactorExtract, vscode.CodeActionKind.RefactorRewrite, vscode.CodeActionKind.RefactorMove],
};

/**
 * The activation: each part is a registration with its dependencies handed in (src/activation/), in this order. The features'
 * commands are registered from their contributions (src/activation/contributions/), not here; src/test/unit/activation/activate.test.ts
 * runs this with a fake VS Code.
 */
export function activate(context: vscode.ExtensionContext) {
    registerLogging(context);
    // What the C# language server opens at its start, read before anything of ours writes dotnet.defaultSolution (#64)
    rememberLanguageServerStart();
    logger.info('.NET Extension is now active!');

<<<<<<< HEAD
    // The state stores and storage folders, before anything below uses them
    initState(context);
    // What the features add to the Solution Explorer's tree (test projects, Aspire, Connected Services, packages), before a solution loads
    const unregisterTreeNodes = registerTreeNodeContributors();
    context.subscriptions.push({ dispose: unregisterTreeNodes });

    void checkCSharpExtension(context);
=======
    // Not in a folder without .NET (an .xml or .http file activates us anywhere): with the first .NET file or C# document (#144)
    checkCSharpExtensionWhenDotnet(context);
>>>>>>> origin/1.8
    initDevCertCheck(context);
    registerInlineValues(context);
    // Exception Settings: applied to every .NET debug session; the window loads on first use (features.exceptionSettings)
    ExceptionBreakpoints.register(context);
    // .http files and Endpoints Explorer: their code loads with the first .http file or when the view opens (import() in entry.ts)
    registerHttpClient(context);
    registerEndpointsExplorer(context);
    new EditorConfigHint().register(context);
    initAspireHints(context);

    // The workspace folder a file belongs to (multi-root workspaces)
    const rootOf = (filePath: string) => workspaceFolderOf(filePath)?.uri.fsPath;

<<<<<<< HEAD
=======
    // Handle specific file changes for targeted updates
    const handleFileChange = (uri: vscode.Uri, changeType: 'created' | 'changed' | 'deleted') => {
        if (isExcludedProjectFile(uri.fsPath, rootOf(uri.fsPath)))
            return;

        const filePath = uri.fsPath;
        const fileName = filePath.split('/').pop() || '';
        logger.debug(`File ${changeType}: ${fileName}`);

        // The solution watcher (**/*.sln*, any case) also sees the startup profiles (.slnLaunch, .slnLaunch.user)
        void startupProfilesChanged(filePath).then(changed => changed && solutionWebviewProvider.refresh());

        // A solution or project file that appears turns the .NET features on (a solution created into an open folder)
        if (changeType === 'created') {
            void updateDotnetContext();
        }

        // Let the solution provider handle the specific file change
        solutionWebviewProvider.handleFileChange(filePath, changeType);
        // The startup project's file: F5 of a .NET Framework app may now build it for x64, or no longer (#134)
        if (changeType === 'changed') {
            DebugConfigService.startupProjectFileChanged(filePath);
        }
        // A test project file changed (TargetFrameworks, its test packages): the Test Explorer looks at it again, without a build
        testExplorer?.projectFilesChanged([filePath]);
    };

    // Context for when the workspace has .NET files: this extension also activates for its commands in other workspaces
    // (Create New Project... in a Node folder), where F5 and Ctrl+F5 have to stay VS Code's own
    const updateDotnetContext = async () => {
        const has = await workspaceHasDotnetFiles((vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath));
        await vscode.commands.executeCommand('setContext', 'shinobi.workspaceHasDotnetFiles', has);
        // The Error List's counts in the status bar: where the Error List view is (after the await: made by then, see below)
        errorListStatusBar.setDotnetWorkspace(has);
        if (has) {
            // What waits for a .NET window starts now: the C# extension check, the rename relay's wait for the C# server (#144)
            dotnetFound();
        }
        // The Testing view lists the tests also while the Solution Explorer is closed: its code loads after the activation, not in it
        // (after the await above: activate() has made loadTestExplorer by then)
        if (has) {
            loadTestExplorer().catch(error => logger.error('Loading the Test Explorer failed:', error));
        }
    };
    void updateDotnetContext();
    // A folder added to the workspace may bring the .NET files
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => void updateDotnetContext()));

    BuildConfiguration.initialize(context.workspaceState);
    // The tree evaluates each project in the configuration it builds in for the toolbar's solution configuration
    ProjectItemsService.instance.useBuild(activeProjectBuild);
    StartupChoice.initialize(context.workspaceState);
    SlnxMigration.initialize(context.workspaceState);
    LegacyConfigOffer.initialize(context.workspaceState);
    NuGetV3Offer.initialize(context.workspaceState);
    FrameworkChoice.initialize(context.workspaceState);
    SolutionDiscovery.initialize(context.workspaceState, context.globalState);
    // Visual Studio's temporary solutions (a folder or project without a solution); those not opened for 30 days go
    const temporaryRoot = path.join(context.globalStorageUri.fsPath, 'temp-solutions');
    SolutionService.setTemporaryRoot(temporaryRoot);
    for (const stale of staleTempFolders(temporaryRoot, Date.now())) {
        fs.promises.rm(stale, { recursive: true, force: true }).catch(error => logger.warn(`Could not delete ${stale}:`, error));
    }
>>>>>>> origin/1.8
    // A solution or project file opened without a folder reopens the window on its folder (#103)
    registerOpenWithoutFolder(context);
    registerRenameSync(context);

    // The Test Explorer loads after the activation in a .NET workspace (updateDotnetContext), or with the first request for tests
    let testExplorer: TestExplorer | undefined;
    // features.lazy: a failed load is tried again on the next request, not kept for the session
    const loadTestExplorer = features.lazy(() => features.testing().then(({ createTestExplorer }) => {
        testExplorer = createTestExplorer(context.workspaceState);
        context.subscriptions.push(testExplorer);
        return testExplorer;
    }));
    // Test projects added to or removed from the solution come and go in the Test Explorer
    let solutionParseListener: vscode.Disposable | undefined;
    context.subscriptions.push(SolutionService.onDidChangeActiveSolution(() => {
        // A solution opened from outside the folder (Open Solution...) makes this a .NET window too
        if (SolutionService.getActiveSolution()) {
            dotnetFound();
        }
        solutionParseListener?.dispose();
        solutionParseListener = SolutionService.getActiveSolution()?.onDidParse(() => testExplorer?.solutionChanged());
    }), { dispose: () => solutionParseListener?.dispose() });

    const frameworkDropdownService = new FrameworkDropdownService();

    // Create and register webview providers
    const diagnosticsService = new DiagnosticsService();
    context.subscriptions.push(
        diagnosticsService,
        vscode.tasks.registerTaskProvider(DOTNET_TASK_TYPE, new DotnetTaskProvider())
    );

    const errorList = new ErrorListViewProvider(context.extensionUri, diagnosticsService);
    context.subscriptions.push(
        errorList,
        vscode.window.registerWebviewViewProvider(ERROR_LIST_VIEW, errorList, { webviewOptions: { retainContextWhenHidden: true } })
    );
    const errorListStatusBar = new ErrorListStatusBar(diagnosticsService);
    context.subscriptions.push(errorListStatusBar);

    // Context for when the workspace has .NET files: this extension also activates for its commands in other workspaces
    // (Create New Project... in a Node folder), where F5 and Ctrl+F5 have to stay VS Code's own
    const updateDotnetContext = async () => {
        const has = await workspaceHasDotnetFiles((vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath));
        await vscode.commands.executeCommand('setContext', 'shinobi.workspaceHasDotnetFiles', has);
        // The Error List's counts in the status bar: where the Error List view is
        errorListStatusBar.setDotnetWorkspace(has);
        // The Testing view lists the tests also while the Solution Explorer is closed: its code loads after the activation, not in it
        if (has) {
            loadTestExplorer().catch(error => logger.error('Loading the Test Explorer failed:', error));
        }
    };
    void updateDotnetContext();

    const iconThemeService = new IconThemeService();
    context.subscriptions.push(iconThemeService);

    const solutionWebviewProvider = new SolutionWebviewProvider(
        context.extensionUri,
        context,
        frameworkDropdownService,
        diagnosticsService,
        iconThemeService
    );

    // After a clone: the tools of the repository's tool manifest are not on this machine yet (one message, Restore Tools)
    context.subscriptions.push(SolutionService.onDidChangeActiveSolution(() => {
        const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
        if (solutionPath) {
            void offerToolRestore(path.dirname(solutionPath)).catch(error => logger.warn('Could not check the .NET tools:', error));
        }
    }));

    // Asks for a review rarely and late (14 days, 5 days of use, twice at most), in the store this editor installs from
    const ratingPrompt = new RatingPrompt(context.globalState);
    context.subscriptions.push(SolutionService.onDidChangeActiveSolution(() => {
        if (SolutionService.getActiveSolution()) {
            ratingPrompt.solutionOpened();
        }
    }));

    // NuGet: newer versions under Dependencies > Packages, NuGet in project files, the central package watchers, the NuGet manager's editor
    const nuget = registerNuGet({
        subscriptions: context.subscriptions,
        refreshTree: () => solutionWebviewProvider.refresh(),
        checkForUpdates: Settings.nugetCheckForUpdates,
        projectEvaluated: listener => ProjectItemsService.instance.onDidEvaluate(listener),
        outdatedForTree: async projectPath => (await features.nugetManagerService()).NuGetManagerService.outdatedForTree(projectPath),
        packageSources: async () => (await features.packageBrowse()).PackageBrowseService.getPackageSources(),
        loadProjectFileNuGet: async () => new (await features.projectFileNuGet()).ProjectFileNuGet().register(),
        createCentralPackageWatchers: () => new CentralPackageWatchers(reevaluateProjectsUsing),
        loadEditorProvider: async onFocus => new (await features.nugetEditor()).NuGetCustomEditorProvider(context.extensionUri, context, onFocus),
    });

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            SolutionWebviewProvider.viewType,
            solutionWebviewProvider
        )
    );
    registerSolutionExplorerLocation(context);

    // The custom editors (the NuGet manager's: registerNuGet): their code loads with the first editor of their kind
    context.subscriptions.push(
        // .resx files open in the resource editor, as in Visual Studio (Reopen Editor With... > Text Editor for the XML)
        vscode.window.registerCustomEditorProvider(RESX_EDITOR_VIEW_TYPE, {
            resolveCustomTextEditor: async (document, panel) => {
                const { ResxEditorProvider } = await features.resxEditor();
                return new ResxEditorProvider(context.extensionUri).resolveCustomTextEditor(document, panel);
            },
        })
    );

    const applyChosenFramework = (documents: readonly vscode.TextDocument[]) => {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            return Promise.resolve();
        }
        return applyPickedFramework(documents, solution, solutionPath => FrameworkChoice.get(solutionPath), (command, ...args) => vscode.commands.executeCommand(command, ...args));
    };

    // The features' commands (src/activation/contributions/) and the Solution Explorer's context menu commands (core/contextMenus.ts)
    context.subscriptions.push(
        ...registerFeatureCommands({
            context,
            solutionExplorer: solutionWebviewProvider,
            errorList,
            frameworkDropdown: frameworkDropdownService,
            testExplorer: loadTestExplorer,
            nugetEditorProvider: nuget.editorProvider,
            rootOf,
        }),
        ...registerNativeContextMenuCommands(solutionWebviewProvider),
    );

    context.subscriptions.push(
        // The framework chosen for the solution is also the C# language context of the files of every project that targets it: of the open
        // files when it is chosen, and of each file as its editor comes to the front (the C# extension starts a file on its first framework)
        FrameworkChoice.onDidChange(() => {
            void applyChosenFramework(vscode.workspace.textDocuments);
            // Open Dependencies rows (Packages, Analyzers, Frameworks) show the picked framework's; they kept the old one until closed (#53)
            solutionWebviewProvider.refresh();
        }),
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor) {
                void applyChosenFramework([editor.document]);
            }
        }),
        // Start without debugging where the debugger would attach anyway (netcoredbg of the Open VSX C# extension)
        vscode.debug.registerDebugConfigurationProvider('coreclr', new RunWithoutDebuggerProvider()),
        // F5 runs the launch configuration directly: the HTTPS development certificate is checked when it is resolved
        vscode.debug.registerDebugConfigurationProvider('coreclr', new DevCertDebugConfigurationProvider()),
        // A class library as startup project (#135): F5 and Ctrl+F5 say Visual Studio's message before anything is built (any debug type: clr, mono too)
        vscode.debug.registerDebugConfigurationProvider('*', new NotStartableStartupProvider()),
        vscode.debug.registerDebugAdapterDescriptorFactory(RUN_DEBUG_TYPE, new RunAdapterFactory()),
        // F5 on a .NET Framework app that runs as a 32-bit or ARM64 process: the clr debugger debugs x64 only, we say why and what to change (#134)
        vscode.debug.registerDebugAdapterTrackerFactory('clr', new ClrArchitectureTrackerFactory(folder => DebugConfigService.retryStartupForX64(folder))),
        // Ctrl+F5 when F5 builds a .NET Framework app for x64: the normal build, as before; F5 on an x86 or Prefer32Bit the user
        // chose: our message before the build, no session (#134)
        vscode.debug.registerDebugConfigurationProvider('clr', new ClrStartupProvider({ startupBuild: () => DebugConfigService.startupBuild() })),
        // Stop ends a .NET 11 standalone WebAssembly app debugged by the C# extension (its development server outlived dotnet run, #80)
        stopOrphanedDevServers(),
        // The refactorings of our server extension: their code loads with the first question for code actions in a C# file
        vscode.languages.registerCodeActionsProvider({ language: 'csharp' }, {
            provideCodeActions: async (document, range, actionContext, token) => (await features.refactorings()).provideCodeActions(document, range, actionContext, token),
        }, REFACTORING_METADATA),
<<<<<<< HEAD
=======
        ...REFACTORING_COMMANDS.map(command => vscode.commands.registerCommand(command, async (...args: unknown[]) => (await features.refactorings()).run(command, args))),
        vscode.commands.registerCommand('shinobi.codeCleanup.file', async () => (await features.activeFileCleanup()).runCodeCleanupOnActiveFile()),
        vscode.commands.registerCommand('shinobi.solution.new', async () => (await features.templateWizard()).openNewSolutionWizard()),
        vscode.commands.registerCommand('shinobi.internal.errorList.showScope', (name: string, scope: DiagnosticScope) => errorList.showScope(name, scope)),
        // The Error List's row menu (core/contextMenus.ts): the row's data-vscode-context is the argument
        vscode.commands.registerCommand(`${ERROR_LIST_COMMAND_PREFIX}copy`, (row?: ErrorListRowContext) => errorList.copy(row)),
        vscode.commands.registerCommand(`${ERROR_LIST_COMMAND_PREFIX}showErrorHelp`, (row?: ErrorListRowContext) => errorList.showErrorHelp(row)),
        vscode.commands.registerCommand(`${ERROR_LIST_COMMAND_PREFIX}goToLocation`, (row?: ErrorListRowContext) => errorList.goToLocation(row)),
        // Without a folder (#103) or in one without .NET files the view is hidden and focusing it does nothing: say why instead
        vscode.commands.registerCommand('shinobi.errorList.show', async () => await explainNoFolder('errorList', context.globalState)
            || await explainNoDotnetFiles()
            || vscode.commands.executeCommand(`${ERROR_LIST_VIEW}.focus`)),
        vscode.commands.registerCommand('shinobi.internal.refreshSolution', () => {
            // Clear cache to force fresh data rebuild (needed for startup project changes)
            solutionWebviewProvider.refresh();
        }),
        ...registerNativeContextMenuCommands(solutionWebviewProvider),
>>>>>>> origin/1.8
        // Another file nesting mode regroups the files of every project
        vscode.workspace.onDidChangeConfiguration(async event => {
            if (event.affectsConfiguration('shinobi.solutionExplorer.fileNesting')) {
                await SolutionService.getActiveSolution()?.forceRefreshAllProjects();
                solutionWebviewProvider.refresh();
            }
            // The toolbar button follows the setting, also when it is changed in the Settings editor
            if (event.affectsConfiguration('shinobi.solutionExplorer.previewSelectedItems')) {
                solutionWebviewProvider.refreshToolbar();
            }
        }),
        // Builds write new source generator output (Dependencies > Analyzers), restores a new package graph
        vscode.tasks.onDidEndTaskProcess(event => {
            const task = event.execution.task;
            if ((task.definition.type === DOTNET_TASK_TYPE && ['build', 'rebuild', 'restore'].includes(task.definition.action))
                || task.name === 'StartupPreBuild' || task.name === STARTUP_PREBUILD_NO_DEBUG) {
                solutionWebviewProvider.refresh();
            }
            // A failed restore or build with a .nuget/NuGet.Config next to the solution: dotnet does not read it
            const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
            if (solutionPath && event.exitCode !== undefined && event.exitCode !== 0
                && ((task.definition.type === DOTNET_TASK_TYPE && ['build', 'rebuild', 'restore'].includes(task.definition.action)) || task.name === 'StartupPreBuild' || task.name === STARTUP_PREBUILD_NO_DEBUG)) {
                void offerLegacyConfigMove(solutionPath, 'restoreFailed');
            }
            // F5 on an Aspire 17 AppHost without the Aspire CLI: the build fails with ASPIRE009, say what to install
            const startupProject = task.name === 'StartupPreBuild' && event.exitCode ? startupState.project() : null;
            if (startupProject) {
                showMissingCliAfterFailedBuild(startupProject);
            }
            if (task.definition.type === DOTNET_TASK_TYPE && task.definition.action === 'pack' && event.exitCode === 0) {
                void reportPacked(task.definition.target);
            }
        })
    );

    // The startup project: what makes its Startup configuration stale, the tree's bold project, the status bar (Visual Studio's start button)
    const startupStatusBar = registerStartup(context.subscriptions, {
        startup: startupState,
        buildConfigurationChanged: listener => BuildConfiguration.onDidChange(listener),
        startupChoiceChanged: listener => StartupChoice.onDidChange(listener),
        unloadedProjectsChanged: listener => UnloadedProjects.onDidChange(listener),
        unloadedVisibilityChanged: listener => UnloadedVisibility.onDidChange(listener),
        extensionsChanged: listener => vscode.extensions.onDidChange(listener),
        configurationChanged: listener => vscode.workspace.onDidChangeConfiguration(listener),
        isAspireAppHost: isAspireAppHostFile,
        activeSolution: () => SolutionService.getActiveSolution(),
        applyUnloadedToLanguageServer,
        refreshTree: () => solutionWebviewProvider.refresh(),
        createStatusBar: registerStartupStatusBar,
    });

    // Solution and project files, launchSettings.json, Directory.Build.props/targets and Directory.Packages.props
    registerWatchers(context.subscriptions, {
        rootOf,
        refreshTree: () => solutionWebviewProvider.refresh(),
        refreshStatusBar: () => startupStatusBar.refresh(),
        updateDotnetContext,
        solutionFileChanged: (filePath, changeType) => solutionWebviewProvider.handleFileChange(filePath, changeType),
        testProjectFilesChanged: files => testExplorer?.projectFilesChanged(files),
        startupProfilesChanged,
        startup: () => startupState.snapshot,
        invalidateStartup: reason => startupState.invalidate(reason),
        startupFilesChanged: () => startupState.filesChanged(),
        isOwnWrite: filePath => OwnWrites.isOwn(filePath),
        reevaluateProjectsUsing,
        // Directory.Build.props/targets change what projects contain: every project is evaluated again
        reevaluateAllProjects: async () => {
            const solution = SolutionService.getActiveSolution();
            await Promise.all([...(solution?.projects.values() ?? [])].map(project => project.reevaluateItems()));
        },
    });

    logger.info('.NET Extension activation complete!');
}

export function deactivate() {
    logger.info('.NET Extension is being deactivated');

    // Dispose the solution service to clean up active solution
    SolutionService.dispose();
}
