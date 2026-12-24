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
import { registerNativeContextMenuCommands } from './webview/providers/nativeContextMenu';
import { CentralPackageWatchers, reevaluateProjectsUsing } from './services/nuget/centralPackageWatchers';
import { OwnWrites } from './services/shared/ownWrites';
import { logger as loggerFn } from './core/logger';
import { checkCSharpExtension } from './services/shared/csharpExtensionCheck';
import { offerLegacyConfigMove } from './services/nuget/legacyConfigOffer';
import { FrameworkChoice } from './services/project/frameworkChoice';
import { applyChosenFramework as applyPickedFramework } from './services/code/projectContext';
import { reportPacked } from './services/build/pack';
import { UnloadedProjects } from './services/solution/unloadedProjects';
import { UnloadedVisibility } from './services/solution/unloadedVisibility';
import { offerToolRestore } from './services/tools/toolRestoreOffer';
import { registerRenameSync } from './services/code/renameSync';
import { setFeedSources } from './services/nuget/feedAuth';
import { workspaceHasDotnetFiles } from './services/solution/dotnetWorkspace';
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
import { stopOrphanedDevServers } from './services/debug/blazor/orphanedDevServer';
import { Settings } from './services/shared/settings';
import { ProjectItemsService } from './services/project/items/projectItemsService';
import { RatingPrompt } from './services/shared/ratingPromptVsCode';
import { PackageUpdateNotes } from './services/nuget/packageUpdateNotes';
import { setPackageUpdateNotes } from './services/nuget/packageNodes';
import { isPackageFile } from './services/nuget/projectFilePackages';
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

const logger = loggerFn('Extensions');

// The custom editors' view types (package.json), here so that registering them does not need their code
const NUGET_EDITOR_VIEW_TYPE = 'shinobi.nugetPackageManager';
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

    // The state stores and storage folders, before anything below uses them
    initState(context);
    // What the features add to the Solution Explorer's tree (test projects, Aspire, Connected Services, packages), before a solution loads
    const unregisterTreeNodes = registerTreeNodeContributors();
    context.subscriptions.push({ dispose: unregisterTreeNodes });

    void checkCSharpExtension(context);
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
        const startup = startupState.project();
        if (startup && isAspireAppHostFile(startup)) {
            void startupState.invalidate('extensions changed');
        }
    }));

    // The workspace folder a file belongs to (multi-root workspaces)
    const rootOf = (filePath: string) => workspaceFolderOf(filePath)?.uri.fsPath;

    // A solution or project file opened without a folder reopens the window on its folder (#103)
    registerOpenWithoutFolder(context);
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
    // Test projects added to or removed from the solution come and go in the Test Explorer
    let solutionParseListener: vscode.Disposable | undefined;
    context.subscriptions.push(SolutionService.onDidChangeActiveSolution(() => {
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
    registerSolutionExplorerLocation(context);

    // The custom editors: their code loads with the first editor of their kind
    context.subscriptions.push(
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

    // The features' commands (src/activation/contributions/) and the Solution Explorer's context menu commands (core/contextMenus.ts)
    context.subscriptions.push(
        ...registerFeatureCommands({
            context,
            solutionExplorer: solutionWebviewProvider,
            errorList,
            frameworkDropdown: frameworkDropdownService,
            testExplorer: loadTestExplorer,
            nugetEditorProvider,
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
        vscode.debug.registerDebugAdapterDescriptorFactory(RUN_DEBUG_TYPE, new RunAdapterFactory()),
        // Stop ends a .NET 11 standalone WebAssembly app debugged by the C# extension (its development server outlived dotnet run, #80)
        stopOrphanedDevServers(),
        // The refactorings of our server extension: their code loads with the first question for code actions in a C# file
        vscode.languages.registerCodeActionsProvider({ language: 'csharp' }, {
            provideCodeActions: async (document, range, actionContext, token) => (await features.refactorings()).provideCodeActions(document, range, actionContext, token),
        }, REFACTORING_METADATA),
        // Another file nesting mode regroups the files of every project
        vscode.workspace.onDidChangeConfiguration(async event => {
            if (event.affectsConfiguration('shinobi.solutionExplorer.fileNesting')) {
                await SolutionService.getActiveSolution()?.forceRefreshAllProjects();
                solutionWebviewProvider.refresh();
            }
            // The Startup configuration in launch.json carries the console: write it again
            if (event.affectsConfiguration('shinobi.debug.console') || event.affectsConfiguration('shinobi.build.maxCpuCount') || event.affectsConfiguration('shinobi.build.reuseNodes')) {
                await startupState.invalidate('settings');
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
            const startupProject = task.name === 'StartupPreBuild' && event.exitCode ? startupState.project() : null;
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
        // The startup configuration leaves them out (its change refreshes the tree); the tree shows them unloaded
        void startupState.invalidate('unloaded projects');
        solutionWebviewProvider.refresh();
        // As in Visual Studio, an unloaded project is gone for IntelliSense too: the C# language server opens a filter of the others
        const solution = SolutionService.getActiveSolution();
        if (solution) {
            void applyUnloadedToLanguageServer(solution.solutionPath, [...solution.projects.keys()]);
        }
    }));
    // Show/Hide Unloaded Projects: only the tree changes (what is loaded stays)
    context.subscriptions.push(UnloadedVisibility.onDidChange(() => solutionWebviewProvider.refresh()));

    // The startup project (and launch profile) in the status bar, like Visual Studio's start button
    const startupStatusBar = registerStartupStatusBar();
    context.subscriptions.push(startupStatusBar);
    // The one "startup changed" event (startupState, set up in activation/state.ts): the tree shows the startup project in bold
    // (the status bar listens itself)
    context.subscriptions.push(startupState.onDidChange(() => solutionWebviewProvider.refresh()));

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
