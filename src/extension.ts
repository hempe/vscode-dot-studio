import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { FrameworkDropdownService } from './services/debug/frameworkDropdownService';
import { selectFramework } from './services/debug/selectFramework';
import { SolutionService } from './services/solution/solutionService';
import { SolutionWebviewProvider } from './webview/providers/SolutionWebviewProvider';
import { DiagnosticsService } from './services/diagnostics/diagnosticsService';
import { IconThemeService } from './services/shared/iconThemeService';
import { DotnetTaskProvider, DOTNET_TASK_TYPE } from './services/build/dotnetTaskProvider';
import type { DiagnosticScope } from './services/diagnostics/diagnosticsRollup';
import { ErrorListViewProvider, ERROR_LIST_VIEW } from './webview/providers/ErrorListViewProvider';
import { ErrorListStatusBar } from './services/diagnostics/errorListStatusBar';
import { ERROR_LIST_COMMAND_PREFIX } from './core/contextMenus';
import type { ErrorListRowContext } from './types/errorList';
import { registerNativeContextMenuCommands } from './webview/providers/nativeContextMenu';
import { CentralPackageWatchers, reevaluateProjectsUsing } from './services/nuget/centralPackageWatchers';
import { OwnWrites } from './services/shared/ownWrites';
import { isExcludedProjectFile } from './core/constants';
import { logger as loggerFn, setLogSink } from './core/logger';
import { checkCSharpExtensionWhenDotnet } from './services/shared/csharpExtensionCheck';
import { BuildConfiguration } from './services/build/buildConfiguration';
import { activeProjectBuild } from './services/build/activeBuild';
import { SlnxMigration } from './services/solution/slnxMigration';
import { LegacyConfigOffer, offerLegacyConfigMove } from './services/nuget/legacyConfigOffer';
import { NuGetV3Offer } from './services/nuget/nugetV3Offer';
import { FrameworkChoice } from './services/project/frameworkChoice';
import { applyChosenFramework as applyPickedFramework } from './services/code/projectContext';
import { SolutionDiscovery } from './services/solution/solutionDiscovery';
import { lastAppliedLocation, runSolutionExplorerPlan, solutionExplorerLocationPlan, solutionExplorerStartupPlan } from './services/solution/solutionExplorerLocation';
import { reportPacked } from './services/build/pack';
import { UnloadedProjects } from './services/solution/unloadedProjects';
import { UnloadedVisibility } from './services/solution/unloadedVisibility';
import { ShowAllFiles } from './services/solution/showAllFiles';
import { DebugConfigService } from './services/debug/debugConfigService';
import { initializeTemplates } from './services/templates/templateService';
import { offerToolRestore, restoreToolsCommand } from './services/tools/toolRestoreOffer';
import { registerRenameSync } from './services/code/renameSync';
import { setFeedSources } from './services/nuget/feedAuth';
import { setExtensionStoragePath } from './core/extensionStorage';
import { workspaceHasDotnetFiles } from './services/solution/dotnetWorkspace';
import { dotnetFound } from './services/shared/dotnetPresence';
import { initializeMonoVsTest } from './services/testing/monoVsTest';
import { workspaceFolderOf } from './services/solution/workspaceFolders';
import { DevCertDebugConfigurationProvider, initDevCertCheck, trustDevCertificate } from './services/debug/devCert/devCertCheck';
import { registerInlineValues } from './services/debug/inlineValues/inlineValuesProvider';
import { ExceptionBreakpoints } from './services/debug/exceptionSettings/exceptionBreakpointsTracker';
import type { ExceptionRowContext } from './types/exceptionSettings';
import { EditorConfigHint } from './services/code/editorConfigHint';
import { initAspireHints, showMissingCliAfterFailedBuild } from './services/debug/aspire/aspireHints';
import { isAspireAppHostFile } from './services/debug/aspire/aspireAppHost';
import { StartupChoice } from './services/debug/startupProfiles/startupChoice';
import { refreshStartup, selectStartupProfile, startupProfilesChanged } from './services/debug/startupProfiles/startProfile';
import { registerStartupStatusBar } from './services/debug/startupStatusBar';
import { t } from './core/i18n';
import { staleTempFolders } from './services/solution/tempSolution';
import { explainNoDotnetFiles, explainNoFolder, registerOpenWithoutFolder } from './services/solution/openWithoutFolder';
import { RUN_DEBUG_TYPE, RunAdapterFactory, RunWithoutDebuggerProvider } from './services/debug/run/runWithoutDebugger';
import { NotStartableStartupProvider } from './services/debug/notStartable';
import { stopOrphanedDevServers } from './services/debug/blazor/orphanedDevServer';
import { ClrArchitectureTrackerFactory, ClrStartupProvider } from './services/debug/clrArchitecture';
import { STARTUP_PREBUILD_NO_DEBUG } from './services/debug/launch/x64Debug';
import { Settings } from './services/shared/settings';
import { ProjectItemsService } from './services/project/items/projectItemsService';
import { RatingPrompt } from './services/shared/ratingPromptVsCode';
import { PackageUpdateNotes } from './services/nuget/packageUpdateNotes';
import { setPackageUpdateNotes } from './services/nuget/packageNodes';
import { isPackageFile } from './services/nuget/projectFilePackages';
import { whatToOpen } from './services/solution/openInSolutionExplorer';
import type { Solution } from './core/Solution';
import { applyUnloadedToLanguageServer, offerLanguageServerSolution, rememberLanguageServerStart } from './services/shared/languageServerSolutionVsCode';
import { PROJECT_FILE_GLOB } from './parsers/projectKind';
import { registerHttpClient } from './features/httpClient/entry';
import { ENDPOINTS_VIEW, registerEndpointsExplorer } from './features/endpoints/entry';
import * as features from './features/loaders';
import { REFACTORING_COMMANDS } from './services/refactoring/refactoringCommands';
import type { TestExplorer } from './services/testing/testExplorer';

const logger = loggerFn('Extensions');

// The custom editors' view types (package.json), here so that registering them does not need their code
const NUGET_EDITOR_VIEW_TYPE = 'shinobi.nugetPackageManager';
const RESX_EDITOR_VIEW_TYPE = 'shinobi.resxEditor';
// The kinds of the refactorings' code actions (Refactorings.metadata in the refactoring chunk)
const REFACTORING_METADATA: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.RefactorExtract, vscode.CodeActionKind.RefactorRewrite, vscode.CodeActionKind.RefactorMove],
};

async function startDebugWithStartupProject(): Promise<void> {
    try {
        // Just use the standard debug start command - launch.json should be configured
        await vscode.commands.executeCommand('workbench.action.debug.start');
    } catch (error) {
        logger.error('Error starting debug:', error);
        vscode.window.showErrorMessage(t('Error starting debug: {0}', error instanceof Error ? error.message : t('Unknown error')));
    }
}

export function activate(context: vscode.ExtensionContext) {
    // All logs go to Output > "Shinobi .NET Studio"; "Developer: Set Log Level" picks how much
    const logChannel = vscode.window.createOutputChannel('Shinobi .NET Studio', { log: true });
    // Messages below the channel's level are dropped before they are built: an object in a debug line is not dumped for nothing
    const levels = { trace: vscode.LogLevel.Trace, debug: vscode.LogLevel.Debug, info: vscode.LogLevel.Info, warn: vscode.LogLevel.Warning, error: vscode.LogLevel.Error };
    setLogSink({
        enabled: level => logChannel.logLevel !== vscode.LogLevel.Off && logChannel.logLevel <= levels[level],
        trace: message => logChannel.trace(message),
        debug: message => logChannel.debug(message),
        info: message => logChannel.info(message),
        warn: message => logChannel.warn(message),
        error: message => logChannel.error(message),
    });
    // What the C# language server opens at its start, read before anything of ours writes dotnet.defaultSolution (#64)
    rememberLanguageServerStart();
    context.subscriptions.push(
        logChannel,
        { dispose: () => setLogSink(undefined) },
        vscode.commands.registerCommand('shinobi.showLog', () => logChannel.show())
    );
    logger.info('.NET Extension is now active!');

    // Not in a folder without .NET (an .xml or .http file activates us anywhere): with the first .NET file or C# document (#144)
    checkCSharpExtensionWhenDotnet(context);
    initDevCertCheck(context);
    registerInlineValues(context);
    // Exception Settings: applied to every .NET debug session; the window loads on first use (features.exceptionSettings)
    ExceptionBreakpoints.register(context);
    // .http files and Endpoints Explorer: their code loads with the first .http file or when the view opens (import() in entry.ts)
    registerHttpClient(context);
    registerEndpointsExplorer(context);
    new EditorConfigHint().register(context);
    initAspireHints(context);
    // An AppHost starts through Microsoft's Aspire extension once it is installed (and as a coreclr program again without it)
    context.subscriptions.push(vscode.extensions.onDidChange(() => {
        const startup = DebugConfigService.getStartupProject();
        if (startup && isAspireAppHostFile(startup)) {
            void DebugConfigService.refreshStartupConfiguration();
        }
    }));

    // The workspace folder a file belongs to (multi-root workspaces)
    const rootOf = (filePath: string) => workspaceFolderOf(filePath)?.uri.fsPath;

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
    // A solution or project file opened without a folder reopens the window on its folder (#103)
    registerOpenWithoutFolder(context);
    UnloadedProjects.initialize(context.workspaceState);
    ShowAllFiles.initialize(context.workspaceState);
    initializeTemplates(context.globalState);
    // The NuGet client's cache (it loads with the first feature that asks a feed)
    setExtensionStoragePath(context.globalStorageUri.fsPath);
    initializeMonoVsTest(context.globalStorageUri.fsPath);
    // The features loaded when first used (src/features/loaders.ts) take what they need of the context from here
    features.initFeatures(context);
    registerRenameSync(context);
    // The expired-token message needs the configured sources to know which feed a request went to
    setFeedSources(async () => (await features.packageBrowse()).PackageBrowseService.getPackageSources());
    // The Test Explorer loads after the activation in a .NET workspace (updateDotnetContext), or with the first request for tests
    let testExplorer: TestExplorer | undefined;
    // features.lazy: a failed load is tried again on the next request, not kept for the session
    const loadTestExplorer = features.lazy(() => features.testing().then(({ createTestExplorer }) => {
        testExplorer = createTestExplorer(context.workspaceState);
        context.subscriptions.push(testExplorer);
        return testExplorer;
    }));
    context.subscriptions.push(
        // The Solution Explorer calls this once the solution is loaded: tests of built projects show right away
        vscode.commands.registerCommand('shinobi.internal.refreshTests', async () => (await loadTestExplorer()).refresh(false)),
        // "Run Tests" / "Debug Tests" in the Solution Explorer context menu
        vscode.commands.registerCommand('shinobi.internal.runTests', async (fsPath: string, debug: boolean) => (await loadTestExplorer()).runTestsAt(fsPath, debug))
    );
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

    // Initialize framework dropdown service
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

    // Dependencies > Packages notes newer versions (the Updates tab's answer); a new evaluation (an update, a restore) asks again
    const packageUpdateNotes = new PackageUpdateNotes(Settings.nugetCheckForUpdates, async projectPath => (await features.nugetManagerService()).NuGetManagerService.outdatedForTree(projectPath));
    setPackageUpdateNotes(packageUpdateNotes);
    context.subscriptions.push(
        packageUpdateNotes.onDidChange(() => solutionWebviewProvider.refresh()),
        ProjectItemsService.instance.onDidEvaluate(projectPath => packageUpdateNotes.invalidate(projectPath)),
    );

    // NuGet in project files and Directory.*.props: completion of ids and versions, the newer version in the hover, outdated versions underlined.
    // Its code (with the feeds' client) loads with the first such file opened in an editor (nothing to complete or underline before)
    let projectFileNuGet: Promise<void> | undefined;
    const projectFileNuGetFor = (documents: readonly vscode.TextDocument[]) => {
        if (!projectFileNuGet && documents.some(document => document.uri.scheme === 'file' && isPackageFile(document.fileName))) {
            projectFileNuGet = features.projectFileNuGet()
                .then(({ ProjectFileNuGet }) => { context.subscriptions.push(...new ProjectFileNuGet().register()); })
                .catch(error => { projectFileNuGet = undefined; logger.error('NuGet in project files did not load:', error); });
        }
    };
    projectFileNuGetFor(vscode.workspace.textDocuments);
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(document => projectFileNuGetFor([document])));

    // Directory.Build.props/targets change what projects contain: every project is evaluated again
    const reevaluateAllProjects = async () => {
        const solution = SolutionService.getActiveSolution();
        await Promise.all([...(solution?.projects.values() ?? [])].map(project => project.reevaluateItems()));
    };
    // Files Directory.Packages.props imports (and props outside the workspace, re-checked when the NuGet editor gets focus)
    const centralPackageWatchers = new CentralPackageWatchers(reevaluateProjectsUsing);
    context.subscriptions.push(centralPackageWatchers);

    // The NuGet Package Manager editor, made when the first one opens
    const nugetEditorProvider = features.lazy(() => features.nugetEditor().then(({ NuGetCustomEditorProvider }) => {
        const provider = new NuGetCustomEditorProvider(context.extensionUri, context, () => centralPackageWatchers.recheck());
        context.subscriptions.push(provider);
        return provider;
    }));

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            SolutionWebviewProvider.viewType,
            solutionWebviewProvider
        )
    );

    // The view is contributed once, to the activity bar container; "vscode.moveViews" puts it in the secondary sidebar or VS Code's
    // Explorer (hosts whose VS Code core has no secondary-sidebar containers, e.g. Trae, would otherwise warn about the view's
    // container not existing and fall back to the Explorer), and back into its own container for "sidebar".
    // Where a view container sits is workbench state, not something the manifest sets: a container can be left in the
    // panel (moved there once), which hides it away from the left and right sidebars. "sidebar" also resets it to its
    // default place, the activity bar, i.e. the left sidebar. The commands: services/solution/solutionExplorerLocation.ts
    // At startup the location only when the setting differs from the one applied last in this profile: its commands take the focus
    // even when the view is already in place, and closed a Quick Open opened meanwhile (#67). Otherwise the view is shown without the
    // focus, as the plan run at every start used to show it (a folder opened for the first time shows VS Code's Explorer)
    // Endpoints Explorer, below the Solution Explorer in our container, goes with it wherever the location puts it: our container is left
    // empty and its activity bar icon goes away. The views moved are stored with the location: one applied before a view joined is
    // applied again, once
    const appliedLocationKey = 'shinobi.solutionExplorer.appliedLocation';
    const appliedViewsKey = 'shinobi.solutionExplorer.appliedViews';
    const movedWith = [ENDPOINTS_VIEW];
    const movedViews = [SolutionWebviewProvider.viewType, ...movedWith];
    const execute = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(command, ...args);
    const applySolutionExplorerLocation = (startup: boolean) => {
        const setting = vscode.workspace.getConfiguration('shinobi.solutionExplorer').get<string>('location', 'sidebar');
        const lastApplied = lastAppliedLocation(context.globalState.get<string>(appliedLocationKey), context.globalState.get<string>(appliedViewsKey), movedViews);
        const plan = startup
            ? solutionExplorerStartupPlan(setting, lastApplied, SolutionWebviewProvider.viewType, movedWith)
            : solutionExplorerLocationPlan(setting, SolutionWebviewProvider.viewType, movedWith);
        // manual is remembered too: a value chosen after it moves the view again, wherever it was dragged
        void context.globalState.update(appliedLocationKey, setting);
        void context.globalState.update(appliedViewsKey, movedViews.join(','));
        void runSolutionExplorerPlan(plan, execute)
            .catch(() => { /* host without these commands: the view stays where it is */ });
    };
    applySolutionExplorerLocation(true);
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('shinobi.solutionExplorer.location')) {
            applySolutionExplorerLocation(false);
        }
    }));

    // The custom editors: their code loads with the first editor of their kind
    context.subscriptions.push(
        // Block updates / Allow updates on a package row of the NuGet manager (the manager is open, so its code is loaded)
        vscode.commands.registerCommand('shinobi.nuget.blockUpdates', async (row?: { nugetPackageId?: string }) =>
            (await features.nugetEditor()).NuGetCustomEditorProvider.setUpdatesBlocked(row, true)),
        vscode.commands.registerCommand('shinobi.nuget.allowUpdates', async (row?: { nugetPackageId?: string }) =>
            (await features.nugetEditor()).NuGetCustomEditorProvider.setUpdatesBlocked(row, false)),
        vscode.window.registerCustomEditorProvider(NUGET_EDITOR_VIEW_TYPE, {
            resolveCustomTextEditor: async (document, panel, token) => (await nugetEditorProvider()).resolveCustomTextEditor(document, panel, token),
        }),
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

    // Register commands
    context.subscriptions.push(
        vscode.commands.registerCommand('shinobi.openNuGetManager', async (projectPath?: string, openAt?: { packageId: string }) => {
            // the provider first: the editor that opens needs it
            await nugetEditorProvider();
            void (await features.nugetEditor()).NuGetCustomEditorProvider.openNuGetManager(projectPath, openAt);
        }),
        vscode.commands.registerCommand('shinobi.openNuGetManagerForSolution', async (solutionPath?: string, openAt?: { packageId: string }) => {
            // the provider first: the editor that opens needs it
            await nugetEditorProvider();
            void (await features.nugetEditor()).NuGetCustomEditorProvider.openNuGetManagerForSolution(solutionPath, openAt);
        }),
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
        vscode.commands.registerCommand('shinobi.solution.selectFramework', () => selectFramework(frameworkDropdownService)),
        vscode.commands.registerCommand('shinobi.solution.configuration.debug', () => BuildConfiguration.set('Debug')),
        vscode.commands.registerCommand('shinobi.solution.configuration.release', () => BuildConfiguration.set('Release')),
        // The checked entries of the configuration menu; choosing the active configuration again does nothing
        vscode.commands.registerCommand('shinobi.solution.configuration.debug.active', () => { }),
        vscode.commands.registerCommand('shinobi.solution.configuration.release.active', () => { }),
        vscode.commands.registerCommand('shinobi.solution.selectConfiguration', async () => {
            const active = BuildConfiguration.active;
            const picked = await vscode.window.showQuickPick(
                BuildConfiguration.available.map(name => ({ label: name, description: name === active ? t('(current)') : undefined })),
                { placeHolder: t('Solution configuration') }
            );
            if (picked) {
                await BuildConfiguration.set(picked.label);
            }
        }),
        vscode.commands.registerCommand('shinobi.solution.selectPlatform', async () => {
            const active = BuildConfiguration.activePlatform;
            const picked = await vscode.window.showQuickPick(
                BuildConfiguration.availablePlatforms.map(name => ({ label: name, description: name === active ? t('(current)') : undefined })),
                { placeHolder: t('Solution platform') }
            );
            if (picked) {
                await BuildConfiguration.setPlatform(picked.label);
            }
        }),
        // The toolbar's configuration button: one menu for what the title bar's configuration menu offers
        vscode.commands.registerCommand('shinobi.solution.configurationMenu', async () => {
            const active = BuildConfiguration.active;
            const items: Array<vscode.QuickPickItem & { run?: string }> = [
                { label: t('Solution configuration'), kind: vscode.QuickPickItemKind.Separator },
                ...BuildConfiguration.available.map(name => ({ label: name, description: name === active ? t('(current)') : undefined, run: `configuration:${name}` })),
            ];
            if (BuildConfiguration.availablePlatforms.length > 1) {
                items.push({ label: t('Platform'), kind: vscode.QuickPickItemKind.Separator },
                    ...BuildConfiguration.availablePlatforms.map(name => ({ label: name, description: name === BuildConfiguration.activePlatform ? t('(current)') : undefined, run: `platform:${name}` })));
            }
            items.push({ label: '', kind: vscode.QuickPickItemKind.Separator },
                { label: `$(symbol-event) ${t('Startup Profile...')}`, run: 'command:shinobi.solution.selectStartupProfile' },
                { label: `$(settings-gear) ${t('Configuration Manager...')}`, run: 'command:shinobi.configurationManager.open' });
            const picked = await vscode.window.showQuickPick(items, { placeHolder: t('Solution configuration: {0}', active) });
            const [kind, ...rest] = (picked?.run ?? '').split(':');
            const value = rest.join(':');
            if (kind === 'configuration') {
                await BuildConfiguration.set(value);
            } else if (kind === 'platform') {
                await BuildConfiguration.setPlatform(value);
            } else if (kind === 'command') {
                await vscode.commands.executeCommand(value);
            }
        }),
        BuildConfiguration.onDidChange(async () => {
            await refreshStartup();
            solutionWebviewProvider.refresh();
        }),
        vscode.commands.registerCommand('shinobi.debug.attachToProcess', async () => (await features.attach()).attachToProcess()),
        vscode.commands.registerCommand('shinobi.debug.exceptionSettings', async () => (await features.exceptionSettings()).ExceptionSettingsPanel.show()),
        // The Exception Settings tab's context menu (the tab is open, so its code is loaded)
        vscode.commands.registerCommand('shinobi.debug.exceptionSettings.continueWhenUnhandled', async (row?: Partial<ExceptionRowContext>) =>
            (await features.exceptionSettings()).ExceptionSettingsPanel.continueWhenUnhandled(row)),
        vscode.commands.registerCommand('shinobi.debug.exceptionSettings.delete', async (row?: Partial<ExceptionRowContext>) =>
            (await features.exceptionSettings()).ExceptionSettingsPanel.deleteTypes(row)),
        vscode.commands.registerCommand('shinobi.debug.breakWhenThrown', async () => (await features.exceptionSettings()).breakWhenThrown()),
        vscode.commands.registerCommand('shinobi.debug.dontBreakOnType', async () => (await features.exceptionSettings()).dontBreakOnType()),
        vscode.commands.registerCommand('shinobi.debug.startWithHotReload', async () => (await features.hotReload()).startWithHotReload()),
        vscode.commands.registerCommand('shinobi.debug.trustDevCertificate', () => trustDevCertificate()),
        vscode.commands.registerCommand('shinobi.solution.selectStartupProfile', () => selectStartupProfile()),
        StartupChoice.onDidChange(async () => {
            await refreshStartup();
            solutionWebviewProvider.refresh();
        }),
        vscode.commands.registerCommand('shinobi.solution.debug', async () => {
            await startDebugWithStartupProject();
        }),
        vscode.commands.registerCommand('shinobi.solution.startWithoutDebugging', () => DebugConfigService.startStartupProject(true)),
        vscode.commands.registerCommand('shinobi.solution.syncWithActiveDocument', () => solutionWebviewProvider.syncWithActiveDocument()),
        vscode.commands.registerCommand('shinobi.solution.collapseAll', () => solutionWebviewProvider.collapseAll()),
        vscode.commands.registerCommand('shinobi.solution.showAllFiles', () => solutionWebviewProvider.toggleShowAllFiles()),
        vscode.commands.registerCommand('shinobi.solution.previewSelectedItems', () => solutionWebviewProvider.togglePreviewSelectedItems()),
        vscode.commands.registerCommand('shinobi.solution.refresh', () => solutionWebviewProvider.refreshFromDisk()),
        // Visual Studio's View > Solution Explorer (Ctrl+Alt+L) and View > Error List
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
        vscode.commands.registerCommand('shinobi.solution.focusSolutionExplorer', async () => {
            await vscode.commands.executeCommand(`${SolutionWebviewProvider.viewType}.focus`);
            // Without a folder the view stays empty: say why (#103)
            await explainNoFolder('solutionExplorer', context.globalState);
        }),
        // Visual Studio's File > Open > Solution: another solution or solution filter of the workspace, or any solution file
        vscode.commands.registerCommand('shinobi.solution.open', async () => {
            const folders = vscode.workspace.workspaceFolders ?? [];
            const found = (await Promise.all(folders.map(async folder => [
                ...await SolutionDiscovery.findSolutionFiles(folder.uri.fsPath, 6),
                ...await SolutionDiscovery.findSolutionFilters(folder.uri.fsPath, 6),
            ]))).flat();
            const activeSolution = SolutionService.getActiveSolution()?.solutionPath;
            // With a filter open, the filter is what is open now
            const active = activeSolution && (UnloadedProjects.activeFilter(activeSolution)?.filterPath ?? activeSolution);
            const browse = { label: `$(folder-opened) ${t('Browse...')}`, description: t('Any .sln, .slnx or .slnf file'), solutionPath: undefined as string | undefined };
            const picked = await vscode.window.showQuickPick([
                ...found.map(solutionPath => ({
                    label: path.basename(solutionPath),
                    description: path.relative(path.dirname(rootOf(solutionPath) ?? ''), path.dirname(solutionPath)) || undefined,
                    detail: solutionPath === active ? t('Open now') : undefined,
                    solutionPath: solutionPath as string | undefined,
                })),
                browse,
            ], { title: t('Open Solution'), placeHolder: t('Pick a solution') });
            let solutionPath = picked?.solutionPath;
            if (picked === browse) {
                const [file] = await vscode.window.showOpenDialog({
                    canSelectMany: false,
                    filters: { [t('Solutions')]: ['sln', 'slnx', 'slnf'] },
                    openLabel: t('Open Solution'),
                }) ?? [];
                solutionPath = file?.fsPath;
            }
            if (solutionPath) {
                const opened = await SolutionService.openSolution(solutionPath);
                await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
                offerLanguageServer(opened);
            }
        }),
        // A solution or project file in VS Code's Explorer: right-click > Open in Solution Explorer
        vscode.commands.registerCommand('shinobi.solution.openInSolutionExplorer', async (uri?: vscode.Uri) => {
            const target = uri?.scheme === 'file' ? await whatToOpen(uri.fsPath) : undefined;
            if (!target) {
                return;
            }
            const opened = target.kind === 'solution'
                ? await SolutionService.openSolution(target.solutionPath)
                : await SolutionService.openTemporary(target.key, target.name, target.projects);
            if (opened) {
                await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
                await vscode.commands.executeCommand(`${SolutionWebviewProvider.viewType}.focus`);
                if (target.kind === 'solution') {
                    offerLanguageServer(opened);
                }
            }
        }),
        vscode.commands.registerCommand('shinobi.configurationManager.open', async () => (await features.configurationManagerPanel()).show()),
        vscode.commands.registerCommand('shinobi.dotnetTools.open', async () => (await features.dotnetToolsPanel()).show()),
        vscode.commands.registerCommand('shinobi.dotnetTools.restore', async () => {
            const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
            const folder = solutionPath ? path.dirname(solutionPath) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            if (folder) {
                await restoreToolsCommand(folder);
            }
        }),
        vscode.commands.registerCommand('shinobi.options.open', async () => (await features.optionsPanel()).show()),
        vscode.commands.registerCommand('shinobi.startupProjects.open', async () => (await features.startupProjectsPanel()).show()),
        vscode.commands.registerCommand('shinobi.projectProperties.open', async () => (await features.projectPropertiesPanel()).showForActiveEditorOrPick()),
        // The refactorings of our server extension: their code loads with the first question for code actions in a C# file
        vscode.languages.registerCodeActionsProvider({ language: 'csharp' }, {
            provideCodeActions: async (document, range, actionContext, token) => (await features.refactorings()).provideCodeActions(document, range, actionContext, token),
        }, REFACTORING_METADATA),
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
        // Another file nesting mode regroups the files of every project
        vscode.workspace.onDidChangeConfiguration(async event => {
            if (event.affectsConfiguration('shinobi.solutionExplorer.fileNesting')) {
                await SolutionService.getActiveSolution()?.forceRefreshAllProjects();
                solutionWebviewProvider.refresh();
            }
            // The Startup configuration in launch.json carries the console: write it again
            if (event.affectsConfiguration('shinobi.debug.console') || event.affectsConfiguration('shinobi.build.maxCpuCount') || event.affectsConfiguration('shinobi.build.reuseNodes')) {
                await DebugConfigService.refreshStartupConfiguration();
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
            const startupProject = task.name === 'StartupPreBuild' && event.exitCode ? DebugConfigService.getStartupProject() : null;
            if (startupProject) {
                showMissingCliAfterFailedBuild(startupProject);
            }
            if (task.definition.type === DOTNET_TASK_TYPE && task.definition.action === 'pack' && event.exitCode === 0) {
                void reportPacked(task.definition.target);
            }
        })
    );

    // Unloaded projects are left out of the build and of the startup profile's launches
    context.subscriptions.push(UnloadedProjects.onDidChange(() => {
        void refreshStartup();
        solutionWebviewProvider.refresh();
        // As in Visual Studio, an unloaded project is gone for IntelliSense too: the C# language server opens a filter of the others
        const solution = SolutionService.getActiveSolution();
        if (solution) {
            void applyUnloadedToLanguageServer(solution.solutionPath, [...solution.projects.keys()]);
        }
    }));
    // Show/Hide Unloaded Projects: only the tree changes (what is loaded stays)
    context.subscriptions.push(UnloadedVisibility.onDidChange(() => solutionWebviewProvider.refresh()));

    // Watch only solution and project files (any MSBuild project: `*.*proj`) to reduce load
    // App.SLN too (#101: Windows file systems ignore case, the glob does not everywhere)
    const solutionWatcher = vscode.workspace.createFileSystemWatcher('**/*.[sS][lL][nN]*');
    const projectWatcher = vscode.workspace.createFileSystemWatcher(PROJECT_FILE_GLOB);

    // Set up handlers for both watchers
    solutionWatcher.onDidCreate((uri) => handleFileChange(uri, 'created'));
    solutionWatcher.onDidChange((uri) => handleFileChange(uri, 'changed'));
    solutionWatcher.onDidDelete((uri) => handleFileChange(uri, 'deleted'));

    projectWatcher.onDidCreate((uri) => handleFileChange(uri, 'created'));
    projectWatcher.onDidChange((uri) => handleFileChange(uri, 'changed'));
    projectWatcher.onDidDelete((uri) => handleFileChange(uri, 'deleted'));


    // Launch profiles: the startup configuration follows its launchSettings.json, and the tree shows
    // "Set Launch Profile..." only while the startup project has several profiles
    // The startup project (and launch profile) in the status bar, like Visual Studio's start button
    const startupStatusBar = registerStartupStatusBar();
    context.subscriptions.push(startupStatusBar);
    const launchSettingsWatcher = vscode.workspace.createFileSystemWatcher('**/Properties/launchSettings.json');
    const handleLaunchSettingsChange = async (uri: vscode.Uri) => {
        if (isExcludedProjectFile(uri.fsPath, rootOf(uri.fsPath))) {
            return;
        }
        const startupProject = DebugConfigService.getStartupProject();
        if ((startupProject && path.dirname(path.dirname(uri.fsPath)) === path.dirname(startupProject))
            || DebugConfigService.hasStartupProfileConfiguration()) {
            await refreshStartup();
        }
        solutionWebviewProvider.refresh();
        startupStatusBar.refresh();
    };
    launchSettingsWatcher.onDidCreate(handleLaunchSettingsChange);
    launchSettingsWatcher.onDidChange(handleLaunchSettingsChange);
    launchSettingsWatcher.onDidDelete(handleLaunchSettingsChange);

    // Directory.Build.props/targets change what every project below contains, Directory.Packages.props its package versions
    const buildPropsWatcher = vscode.workspace.createFileSystemWatcher('**/Directory.{Build.props,Build.targets,Packages.props}');
    const handleBuildPropsChange = async (uri: vscode.Uri) => {
        if (isExcludedProjectFile(uri.fsPath, rootOf(uri.fsPath))) {
            return;
        }
        // Test packages or target frameworks set for the test projects below (Directory.Build.props/targets only)
        testExplorer?.projectFilesChanged([uri.fsPath]);
        // A version the NuGet manager wrote: it evaluates the projects itself, after the restore
        if (OwnWrites.isOwn(uri.fsPath)) {
            return;
        }
        // Directory.Packages.props: only the projects it applies to (#59); Directory.Build.props/targets: every project
        await (/^Directory\.Packages\.props$/i.test(path.basename(uri.fsPath)) ? reevaluateProjectsUsing([uri.fsPath]) : reevaluateAllProjects());
    };
    buildPropsWatcher.onDidCreate(handleBuildPropsChange);
    buildPropsWatcher.onDidChange(handleBuildPropsChange);
    buildPropsWatcher.onDidDelete(handleBuildPropsChange);

    // Add watchers to subscriptions
    context.subscriptions.push(solutionWatcher);
    context.subscriptions.push(projectWatcher);
    context.subscriptions.push(launchSettingsWatcher);
    context.subscriptions.push(buildPropsWatcher);

    logger.info('.NET Extension activation complete!');
}

export function deactivate() {
    logger.info('.NET Extension is being deactivated');

    // Dispose the solution service to clean up active solution
    SolutionService.dispose();
}

/**
 * After Open Solution / Open in Solution Explorer: offers the solution (never the .slnf) to the C# language server. Not while projects
 * are unloaded (a filter): then the unloaded-projects listener has already handed the server a filter of the loaded ones.
 */
function offerLanguageServer(opened: Solution | null): void {
    if (opened && UnloadedProjects.list(opened.solutionPath).length === 0) {
        void offerLanguageServerSolution(opened.solutionPath, [...opened.projects.keys()]);
    }
}
