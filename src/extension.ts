import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { FrameworkDropdownService } from './services/debug/frameworkDropdownService';
import { SolutionService } from './services/solution/solutionService';
import { SolutionWebviewProvider } from './webview/providers/SolutionWebviewProvider';
import { DiagnosticsService } from './services/diagnostics/diagnosticsService';
import { IconThemeService } from './services/shared/iconThemeService';
import { DotnetTaskProvider, DOTNET_TASK_TYPE } from './services/build/dotnetTaskProvider';
import type { DiagnosticScope } from './services/diagnostics/diagnosticsRollup';
import { ErrorListViewProvider, ERROR_LIST_VIEW } from './webview/providers/ErrorListViewProvider';
import { registerNativeContextMenuCommands } from './webview/providers/nativeContextMenu';
import { NuGetCustomEditorProvider } from './webview/providers/NuGetCustomEditorProvider';
import { ResxEditorProvider } from './webview/providers/ResxEditorProvider';
import { CentralPackageWatchers, reevaluateProjectsUsing } from './services/nuget/centralPackageWatchers';
import { OwnWrites } from './services/shared/ownWrites';
import { isExcludedProjectFile } from './core/constants';
import { logger as loggerFn, setLogSink } from './core/logger';
import { checkCSharpExtension } from './services/shared/csharpExtensionCheck';
import { BuildConfiguration } from './services/build/buildConfiguration';
import { activeProjectBuild } from './services/build/activeBuild';
import { SlnxMigration } from './services/solution/slnxMigration';
import { LegacyConfigOffer, offerLegacyConfigMove } from './services/nuget/legacyConfigOffer';
import { NuGetV3Offer } from './services/nuget/nugetV3Offer';
import { FrameworkChoice } from './services/project/frameworkChoice';
import { applyChosenFramework as applyPickedFramework } from './services/code/projectContext';
import { SolutionDiscovery } from './services/solution/solutionDiscovery';
import { runSolutionExplorerPlan, solutionExplorerLocationPlan, solutionExplorerStartupPlan } from './services/solution/solutionExplorerLocation';
import { reportPacked } from './services/build/pack';
import { UnloadedProjects } from './services/solution/unloadedProjects';
import { UnloadedVisibility } from './services/solution/unloadedVisibility';
import { ShowAllFiles } from './services/solution/showAllFiles';
import { DebugConfigService } from './services/debug/debugConfigService';
import { initializeTemplates } from './services/templates/templateService';
import { openNewSolutionWizard, TemplateWizardPanel } from './webview/providers/TemplateWizardPanel';
import { PublishPanel } from './webview/providers/PublishPanel';
import { ConfigurationManagerPanel } from './webview/providers/ConfigurationManagerPanel';
import { DotnetToolsPanel } from './webview/providers/DotnetToolsPanel';
import { offerToolRestore, restoreToolsCommand } from './services/tools/toolRestoreOffer';
import { OptionsPanel } from './webview/providers/OptionsPanel';
import { StartupProjectsPanel } from './webview/providers/StartupProjectsPanel';
import { ProjectPropertiesPanel } from './webview/providers/ProjectPropertiesPanel';
import { RefactoringPanel } from './webview/providers/RefactoringPanel';
import { CSharpServer, SERVER_EXTENSION_PATHS } from './services/refactoring/csharpServer';
import { TypeRefactoring } from './services/refactoring/typeRefactoring';
import { showRefactoringFailure } from './services/refactoring/applyResult';
import { EXTRACT_INTERFACE } from './services/refactoring/extractInterface';
import { EXTRACT_PARTIAL } from './services/refactoring/extractPartial';
import { EXTRACT_SUPERCLASS } from './services/refactoring/extractSuperclass';
import { PULL_UP } from './services/refactoring/pullUp';
import { USE_BASE_TYPE } from './services/refactoring/useBaseType';
import { PUSH_DOWN } from './services/refactoring/pushDown';
import { CONVERT_TYPE } from './services/refactoring/convertType';
import { EXTRACT_CLASS } from './services/refactoring/extractClass';
import { MOVE_TYPE_NAMESPACE } from './services/refactoring/moveTypeNamespace';
import { CHANGE_SIGNATURE } from './services/refactoring/changeSignature';
import { registerRenameSync } from './services/code/renameSync';
import { ExtractMethodChecked, EXTRACT_METHOD_CHECKED, EXTRACT_LOCAL_FUNCTION_CHECKED } from './services/refactoring/extractMethodChecked';
import { runCodeCleanupOnActiveFile } from './services/code/codeCleanup/activeFileCleanup';
import { TestExplorer } from './services/testing/testExplorer';
import { defaultCoverageDeps } from './services/testing/codeCoverage/coverageDeps';
import { setFeedSources } from './services/nuget/feedAuth';
import { PackageBrowseService } from './services/nuget/packageBrowseService';
import { NuGetV3Service } from './services/nuget/nugetV3Service';
import { workspaceHasDotnetFiles } from './services/solution/dotnetWorkspace';
import { initializeMonoVsTest } from './services/testing/monoVsTest';
import { workspaceFolderOf } from './services/solution/workspaceFolders';
import { attachToProcess } from './services/debug/attach/attachToProcess';
import { startWithHotReload } from './services/debug/hotReload/startWithHotReload';
import { DevCertDebugConfigurationProvider, initDevCertCheck, trustDevCertificate } from './services/debug/devCert/devCertCheck';
import { registerInlineValues } from './services/debug/inlineValues/inlineValuesProvider';
import { EditorConfigHint } from './services/code/editorConfigHint';
import { initAspireHints, showMissingCliAfterFailedBuild } from './services/debug/aspire/aspireHints';
import { isAspireAppHostFile } from './services/debug/aspire/aspireAppHost';
import { StartupChoice } from './services/debug/startupProfiles/startupChoice';
import { refreshStartup, selectStartupProfile, startupProfilesChanged } from './services/debug/startupProfiles/startProfile';
import { registerStartupStatusBar } from './services/debug/startupStatusBar';
import { t } from './core/i18n';
import { sln } from './core/utils';
import { PROJECT_FILE, staleTempFolders } from './services/solution/tempSolution';
import { isSolutionFilter } from './services/solution/solutionFilter';
import { recordPendingOpen } from './services/solution/pendingOpen';
import { RUN_DEBUG_TYPE, RunAdapterFactory, RunWithoutDebuggerProvider } from './services/debug/run/runWithoutDebugger';
import { stopOrphanedDevServers } from './services/debug/blazor/orphanedDevServer';
import { solutionForProject } from './services/solution/solutionForProject';
import { Settings } from './services/shared/settings';
import { NuGetManagerService } from './services/nuget/nugetManagerService';
import { ProjectItemsService } from './services/project/items/projectItemsService';
import { RatingPrompt } from './services/shared/ratingPromptVsCode';
import { PackageUpdateNotes } from './services/nuget/packageUpdateNotes';
import { setPackageUpdateNotes } from './services/nuget/packageNodes';
import { ProjectFileNuGet } from './services/nuget/projectFileNuGet';
import { folderToOpen, whatToOpen } from './services/solution/openInSolutionExplorer';
import type { Solution } from './core/Solution';
import { applyUnloadedToLanguageServer, offerLanguageServerSolution, rememberLanguageServerStart } from './services/shared/languageServerSolutionVsCode';
import { PROJECT_FILE_GLOB } from './parsers/projectKind';
import { registerHttpClient } from './features/httpClient/entry';
import { registerEndpointsExplorer } from './features/endpoints/entry';

const logger = loggerFn('Extensions');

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

    void checkCSharpExtension(context);
    initDevCertCheck(context);
    registerInlineValues(context);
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
        // Not in bin, obj, node_modules...; a project under build/ or packages/ counts (#75)
        if (isExcludedProjectFile(uri.fsPath, rootOf(uri.fsPath)))
            return;

        const filePath = uri.fsPath;
        const fileName = filePath.split('/').pop() || '';
        logger.debug(`File ${changeType}: ${fileName}`);

        // The **/*.sln* watcher also sees the startup profiles (.slnLaunch, .slnLaunch.user)
        void startupProfilesChanged(filePath).then(changed => changed && solutionWebviewProvider.refresh());

        // A solution or project file that appears turns the .NET features on (a solution created into an open folder)
        if (changeType === 'created') {
            void updateDotnetContext();
        }

        // Let the solution provider handle the specific file change
        solutionWebviewProvider.handleFileChange(filePath, changeType);
        // A test project file changed (TargetFrameworks, its test packages): the Test Explorer looks at it again, without a build
        testExplorer.projectFilesChanged([filePath]);
    };

    // Context for when the workspace has .NET files: this extension also activates for its commands in other workspaces
    // (Create New Project... in a Node folder), where F5 and Ctrl+F5 have to stay VS Code's own
    const updateDotnetContext = async () => {
        const has = await workspaceHasDotnetFiles((vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath));
        await vscode.commands.executeCommand('setContext', 'shinobi.workspaceHasDotnetFiles', has);
    };
    void updateDotnetContext();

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
    void openFileWithoutFolder(context.globalState);
    UnloadedProjects.initialize(context.workspaceState);
    ShowAllFiles.initialize(context.workspaceState);
    initializeTemplates(context.globalState);
    NuGetV3Service.initializeCache(context.globalStorageUri.fsPath);
    initializeMonoVsTest(context.globalStorageUri.fsPath);
    TemplateWizardPanel.extensionUri = context.extensionUri;
    PublishPanel.extensionUri = context.extensionUri;
    PublishPanel.state = context.workspaceState;
    ConfigurationManagerPanel.extensionUri = context.extensionUri;
    DotnetToolsPanel.extensionUri = context.extensionUri;
    OptionsPanel.extensionUri = context.extensionUri;
    OptionsPanel.manifest = context.extension.packageJSON;
    OptionsPanel.nls = OptionsPanel.loadNls(context.extensionUri.fsPath, vscode.env.language);
    StartupProjectsPanel.extensionUri = context.extensionUri;
    ProjectPropertiesPanel.extensionUri = context.extensionUri;
    RefactoringPanel.extensionUri = context.extensionUri;
    const csharpServer = new CSharpServer(SERVER_EXTENSION_PATHS.map(dll => vscode.Uri.joinPath(context.extensionUri, dll).fsPath));
    const checkedExtractions = [EXTRACT_METHOD_CHECKED, EXTRACT_LOCAL_FUNCTION_CHECKED].map(extraction => new ExtractMethodChecked(csharpServer, extraction));
    const typeRefactorings = [EXTRACT_INTERFACE, EXTRACT_PARTIAL, EXTRACT_SUPERCLASS, PULL_UP, USE_BASE_TYPE, PUSH_DOWN, CONVERT_TYPE, EXTRACT_CLASS, MOVE_TYPE_NAMESPACE, CHANGE_SIGNATURE].map(spec => new TypeRefactoring(csharpServer, spec));
    registerRenameSync(context);
    // The expired-token message needs the configured sources to know which feed a request went to
    setFeedSources(() => PackageBrowseService.getPackageSources());
    // The durations of the last test runs, for the time estimate in the status bar
    const testDurationsKey = 'shinobi.tests.durations';
    const testExplorer = new TestExplorer({
        durations: { get: () => context.workspaceState.get(testDurationsKey), update: value => context.workspaceState.update(testDurationsKey, value) },
        coverage: defaultCoverageDeps,
    });
    context.subscriptions.push(
        testExplorer,
        // The Solution Explorer calls this once the solution is loaded: tests of built projects show right away
        vscode.commands.registerCommand('shinobi.internal.refreshTests', () => testExplorer.refresh(false)),
        // "Run Tests" / "Debug Tests" in the Solution Explorer context menu
        vscode.commands.registerCommand('shinobi.internal.runTests', (fsPath: string, debug: boolean) => testExplorer.runTestsAt(fsPath, debug))
    );
    // Test projects added to or removed from the solution come and go in the Test Explorer
    let solutionParseListener: vscode.Disposable | undefined;
    context.subscriptions.push(SolutionService.onDidChangeActiveSolution(() => {
        solutionParseListener?.dispose();
        solutionParseListener = SolutionService.getActiveSolution()?.onDidParse(() => testExplorer.solutionChanged());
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
    const packageUpdateNotes = new PackageUpdateNotes(Settings.nugetCheckForUpdates, projectPath => NuGetManagerService.outdatedForTree(projectPath));
    setPackageUpdateNotes(packageUpdateNotes);
    context.subscriptions.push(
        packageUpdateNotes.onDidChange(() => solutionWebviewProvider.refresh()),
        ProjectItemsService.instance.onDidEvaluate(projectPath => packageUpdateNotes.invalidate(projectPath)),
    );

    // NuGet in project files and Directory.*.props: completion of ids and versions, the newer version in the hover, outdated versions underlined
    context.subscriptions.push(...new ProjectFileNuGet().register());

    // Directory.Build.props/targets change what projects contain: every project is evaluated again
    const reevaluateAllProjects = async () => {
        const solution = SolutionService.getActiveSolution();
        await Promise.all([...(solution?.projects.values() ?? [])].map(project => project.reevaluateItems()));
    };
    // Files Directory.Packages.props imports (and props outside the workspace, re-checked when the NuGet editor gets focus)
    const centralPackageWatchers = new CentralPackageWatchers(reevaluateProjectsUsing);
    context.subscriptions.push(centralPackageWatchers);

    // Create NuGet custom editor provider
    const nugetCustomEditorProvider = new NuGetCustomEditorProvider(
        context.extensionUri,
        context,
        () => centralPackageWatchers.recheck()
    );
    context.subscriptions.push(nugetCustomEditorProvider, ...NuGetCustomEditorProvider.registerCommands());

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
    const appliedLocationKey = 'shinobi.solutionExplorer.appliedLocation';
    const execute = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(command, ...args);
    const applySolutionExplorerLocation = (startup: boolean) => {
        const setting = vscode.workspace.getConfiguration('shinobi.solutionExplorer').get<string>('location', 'sidebar');
        const plan = startup
            ? solutionExplorerStartupPlan(setting, context.globalState.get<string>(appliedLocationKey), SolutionWebviewProvider.viewType)
            : solutionExplorerLocationPlan(setting, SolutionWebviewProvider.viewType);
        // manual is remembered too: a value chosen after it moves the view again, wherever it was dragged
        void context.globalState.update(appliedLocationKey, setting);
        void runSolutionExplorerPlan(plan, execute)
            .catch(() => { /* host without these commands: the view stays where it is */ });
    };
    applySolutionExplorerLocation(true);
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('shinobi.solutionExplorer.location')) {
            applySolutionExplorerLocation(false);
        }
    }));

    // Register custom editor provider
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(
            NuGetCustomEditorProvider.viewType,
            nugetCustomEditorProvider
        )
    );
    // .resx files open in the resource editor, as in Visual Studio (Reopen Editor With... > Text Editor for the XML)
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(ResxEditorProvider.viewType, new ResxEditorProvider(context.extensionUri))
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
        vscode.commands.registerCommand('shinobi.openNuGetManager', (projectPath?: string, openAt?: { packageId: string }) => {
            void NuGetCustomEditorProvider.openNuGetManager(projectPath, openAt);
        }),
        vscode.commands.registerCommand('shinobi.openNuGetManagerForSolution', (solutionPath?: string, openAt?: { packageId: string }) => {
            void NuGetCustomEditorProvider.openNuGetManagerForSolution(solutionPath, openAt);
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
        vscode.commands.registerCommand('shinobi.solution.selectFramework', async () => {
            const frameworkOptions = frameworkDropdownService.getFrameworkOptions();
            const currentFramework = frameworkDropdownService.getActiveFramework();

            const quickPickItems = frameworkOptions.map(option => ({
                label: option.label,
                description: option.description,
                detail: option.detail,
                picked: option.value === currentFramework || (!currentFramework && option.value === undefined)
            }));

            const selection = await vscode.window.showQuickPick(quickPickItems, {
                placeHolder: t('Select target framework')
            });

            if (selection) {
                const selectedOption = frameworkOptions.find(option => option.label === selection.label);
                await frameworkDropdownService.setActiveFramework(selectedOption?.value);
            }
        }),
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
        vscode.commands.registerCommand('shinobi.debug.attachToProcess', () => attachToProcess()),
        vscode.commands.registerCommand('shinobi.debug.startWithHotReload', () => startWithHotReload()),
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
        vscode.debug.registerDebugAdapterDescriptorFactory(RUN_DEBUG_TYPE, new RunAdapterFactory()),
        // Stop ends a .NET 11 standalone WebAssembly app debugged by the C# extension (its development server outlived dotnet run, #80)
        stopOrphanedDevServers(),
        vscode.commands.registerCommand('shinobi.solution.focusSolutionExplorer', () => vscode.commands.executeCommand(
            `${SolutionWebviewProvider.viewType}.focus`)),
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
        vscode.commands.registerCommand('shinobi.configurationManager.open', () => ConfigurationManagerPanel.show()),
        vscode.commands.registerCommand('shinobi.dotnetTools.open', () => DotnetToolsPanel.show()),
        vscode.commands.registerCommand('shinobi.dotnetTools.restore', async () => {
            const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
            const folder = solutionPath ? path.dirname(solutionPath) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            if (folder) {
                await restoreToolsCommand(folder);
            }
        }),
        vscode.commands.registerCommand('shinobi.options.open', () => OptionsPanel.show()),
        vscode.commands.registerCommand('shinobi.startupProjects.open', () => StartupProjectsPanel.show()),
        vscode.commands.registerCommand('shinobi.projectProperties.open', () => ProjectPropertiesPanel.showForActiveEditorOrPick()),
        ...checkedExtractions.flatMap(extraction => [
            vscode.languages.registerCodeActionsProvider({ language: 'csharp' }, extraction, ExtractMethodChecked.metadata),
            vscode.commands.registerCommand(extraction.extraction.command, (uri: vscode.Uri, range: vscode.Range) => extraction.run(uri, range).catch(error => showRefactoringFailure(extraction.extraction.title, error))),
        ]),
        ...typeRefactorings.flatMap(refactoring => [
            vscode.languages.registerCodeActionsProvider({ language: 'csharp' }, refactoring, TypeRefactoring.metadata),
            vscode.commands.registerCommand(refactoring.spec.command, (uri: vscode.Uri, position: vscode.Position) => refactoring.run(uri, position).catch(error => showRefactoringFailure(refactoring.spec.actionTitle, error))),
        ]),
        vscode.commands.registerCommand('shinobi.codeCleanup.file', () => runCodeCleanupOnActiveFile()),
        vscode.commands.registerCommand('shinobi.solution.new', () => openNewSolutionWizard()),
        vscode.commands.registerCommand('shinobi.internal.errorList.showScope', (name: string, scope: DiagnosticScope) => errorList.showScope(name, scope)),
        vscode.commands.registerCommand('shinobi.errorList.show', () => vscode.commands.executeCommand(`${ERROR_LIST_VIEW}.focus`)),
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
                || task.name === 'StartupPreBuild') {
                solutionWebviewProvider.refresh();
            }
            // A failed restore or build with a .nuget/NuGet.Config next to the solution: dotnet does not read it
            const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
            if (solutionPath && event.exitCode !== undefined && event.exitCode !== 0
                && ((task.definition.type === DOTNET_TASK_TYPE && ['build', 'rebuild', 'restore'].includes(task.definition.action)) || task.name === 'StartupPreBuild')) {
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
    const solutionWatcher = vscode.workspace.createFileSystemWatcher('**/*.sln*');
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
        testExplorer.projectFilesChanged([uri.fsPath]);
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

/**
 * A solution or project file opened with no folder (a double-click in the file manager, `code App.slnx`): the window reopens on the
 * file's folder, where the Solution Explorer opens that solution; a project opens with the solution in its folder or the one above that
 * lists it, else as a temporary solution (Visual Studio does the same)
 */
async function openFileWithoutFolder(globalState: vscode.Memento): Promise<void> {
    if (vscode.workspace.workspaceFolders?.length) {
        return;
    }
    const file = vscode.window.activeTextEditor?.document.uri;
    if (file?.scheme !== 'file' || !(sln(file.fsPath) || isSolutionFilter(file.fsPath) || PROJECT_FILE.test(file.fsPath))) {
        return;
    }
    // A project of a solution in its folder or the one above opens with that solution, in the solution's folder (Visual Studio's search)
    const target = (PROJECT_FILE.test(file.fsPath) ? await solutionForProject(file.fsPath) : undefined) ?? file.fsPath;
    // A solution filter: the folder that also holds its solution
    const folder = await folderToOpen(target);
    await recordPendingOpen(globalState, folder, target);
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceReuseWindow: true });
}
