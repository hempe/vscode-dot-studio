import * as vscode from 'vscode';
import type { FeatureContext } from './featureContext';

/**
 * The features whose code loads when they are first used. Each `import()` here is a webpack chunk (`out/chunks/<name>.js`, the name
 * in the webpackChunkName comment); the activation only loads `out/extension.js`. Code that opens one of these features goes through
 * this file, never through a static import of the feature's module: a static import from the startup code puts the feature back into
 * `extension.js` (the bundle test in `src/test/unit/build/webviewBundle.test.ts` lists what must stay out). A feature that needs the
 * extension's context gets it here as an argument (`feature`), bound into what the loader returns, so it does not matter which
 * caller loads it first; loaded before the activation set the context, the load fails at once.
 * Features with a folder of their own here (httpClient, endpoints) load the same way from their entry.ts.
 */
let context: FeatureContext | undefined;

/** Called once by activate(), before any feature loads */
export function initFeatures(extensionContext: FeatureContext): void {
    context = extensionContext;
}

/** The extension's context, for the features that read it when they run (the Entity Framework forms' memory and secrets) */
export function featureContext(): FeatureContext | undefined {
    return context;
}

/** Loads on the first call and keeps it; a failed load is not kept, the next call tries again */
export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
    let loaded: Promise<T> | undefined;
    return () => loaded ??= load().catch(error => {
        loaded = undefined;
        throw error;
    });
}

/** `lazy` for a feature that needs the extension's context: the load gets it, and fails when the activation has not set it yet */
export function feature<T>(load: (ctx: FeatureContext) => Promise<T>): () => Promise<T> {
    return lazy(async () => {
        if (!context) {
            throw new Error('A feature was loaded before the activation handed over the extension context (initFeatures)');
        }
        return load(context);
    });
}

/** `fn` with the context as its first argument already given */
const withContext = <A extends unknown[], R>(ctx: FeatureContext, fn: (ctx: FeatureContext, ...args: A) => R) => (...args: A): R => fn(ctx, ...args);

// Forms in the editor area: what they are opened with, the context bound
export const publishPanel = feature(async ctx => {
    const { PublishPanel } = await import(/* webpackChunkName: "publish" */ '../webview/providers/PublishPanel');
    return { show: (projectPath: string) => PublishPanel.show(ctx, projectPath) };
});

export const projectPropertiesPanel = feature(async ctx => {
    const { ProjectPropertiesPanel } = await import(/* webpackChunkName: "project-properties" */ '../webview/providers/ProjectPropertiesPanel');
    return {
        show: (projectPath: string) => ProjectPropertiesPanel.show(ctx, projectPath),
        showForActiveEditorOrPick: () => ProjectPropertiesPanel.showForActiveEditorOrPick(ctx),
    };
});

export const filePropertiesPanel = feature(async ctx => {
    const { FilePropertiesPanel } = await import(/* webpackChunkName: "file-properties" */ '../webview/providers/FilePropertiesPanel');
    return { show: (file: string, projectPath: string) => FilePropertiesPanel.show(ctx, file, projectPath) };
});

export const configurationManagerPanel = feature(async ctx => {
    const { ConfigurationManagerPanel } = await import(/* webpackChunkName: "configuration-manager" */ '../webview/providers/ConfigurationManagerPanel');
    return { show: () => ConfigurationManagerPanel.show(ctx) };
});

export const dotnetToolsPanel = feature(async ctx => {
    const { DotnetToolsPanel } = await import(/* webpackChunkName: "dotnet-tools" */ '../webview/providers/DotnetToolsPanel');
    return { show: () => DotnetToolsPanel.show(ctx) };
});

export const startupProjectsPanel = feature(async ctx => {
    const { StartupProjectsPanel } = await import(/* webpackChunkName: "startup-projects" */ '../webview/providers/StartupProjectsPanel');
    return { show: () => StartupProjectsPanel.show(ctx) };
});

export const optionsPanel = feature(async ctx => {
    const { OptionsPanel } = await import(/* webpackChunkName: "options" */ '../webview/providers/OptionsPanel');
    // The manifest's texts in VS Code's language, read once
    const nls = OptionsPanel.loadNls(ctx.extensionUri.fsPath, vscode.env.language);
    return { show: () => OptionsPanel.show(ctx, nls) };
});

/** New Project, New Item, New Solution: the template wizard */
export const templateWizard = feature(async ctx => {
    const wizard = await import(/* webpackChunkName: "template-wizard" */ '../webview/providers/TemplateWizardPanel');
    return {
        openNewProjectWizard: withContext(ctx, wizard.openNewProjectWizard),
        openNewItemWizard: withContext(ctx, wizard.openNewItemWizard),
        openNewSolutionItemWizard: withContext(ctx, wizard.openNewSolutionItemWizard),
        openNewSolutionWizard: withContext(ctx, wizard.openNewSolutionWizard),
    };
});


/** Add > .NET Aspire Orchestrator Support...: the AppHost and ServiceDefaults projects */
export const aspireOrchestration = () => import(/* webpackChunkName: "aspire-orchestration" */ '../services/aspire/orchestrationCommand');
/** F5 on an Aspire AppHost: the IDE session endpoint that starts its services in debug sessions of their own */
export const aspireServiceDebugging = lazy(() => import(/* webpackChunkName: "aspire-service-debugging" */ '../services/debug/aspire/ide/serviceDebugging'));

/** Add > New Scaffolded Item...: the scaffolding wizard */
export const scaffoldWizard = () => import(/* webpackChunkName: "scaffold-wizard" */ '../webview/providers/ScaffoldWizardPanel');
/** Entity Framework > Reverse Engineer... (the wizard) and Refresh from Database, with EF Core Power Tools' efcpt */
export const reverseEngineer = () => import(/* webpackChunkName: "reverse-engineer" */ '../webview/providers/ReverseEngineerPanel');

/** The refactorings of our server extension (Extract Interface, Pull Members Up, ...): asked for code actions in C# files */
export const refactorings = feature(async ctx => {
    const { Refactorings } = await import(/* webpackChunkName: "refactoring" */ '../services/refactoring/refactorings');
    // Their form (the refactoring chunk too) loads its webview from the extension's folder
    const { RefactoringPanel } = await import(/* webpackChunkName: "refactoring" */ '../webview/providers/RefactoringPanel');
    return new Refactorings(ctx.extensionUri, (title, form) => RefactoringPanel.pick(ctx, title, form));
});

// Solution Explorer actions that are rarely used
export const codeCleanup = () => import(/* webpackChunkName: "code-cleanup" */ '../services/code/codeCleanup/codeCleanup');
export const activeFileCleanup = () => import(/* webpackChunkName: "code-cleanup" */ '../services/code/codeCleanup/activeFileCleanup');
/** Remove Unused References...: the analysis in our server extension and its dialog */
export const removeUnusedReferences = feature(async ctx => {
    const { findUnusedReferences } = await import(/* webpackChunkName: "unused-references" */ '../services/references/removeUnusedReferences');
    const { UnusedReferencesPanel } = await import(/* webpackChunkName: "unused-references" */ '../webview/providers/UnusedReferencesPanel');
    return {
        run: async (projectPath: string) => {
            const rows = await findUnusedReferences(projectPath);
            if (rows) {
                UnusedReferencesPanel.show(ctx, projectPath, rows);
            }
        },
    };
});
/** Edit > Paste Special > Paste JSON / XML As Classes */
export const pasteAsClasses = () => import(/* webpackChunkName: "paste-as-classes" */ '../services/code/pasteAsClasses/pasteAsClasses');
export const syncNamespaces = () => import(/* webpackChunkName: "sync-namespaces" */ '../services/code/namespaceSync/runSyncNamespaces');
/** Entity Framework > <command>...: the form of each command, and Run */
export const efForm = () => import(/* webpackChunkName: "entity-framework" */ '../webview/providers/EfFormPanel');
export const serviceReferences = () => import(/* webpackChunkName: "service-references" */ '../services/serviceReferences/serviceReferenceService');
/** Configure Service Reference...: the form of a WCF reference's address and options */
export const serviceReferenceConfig = () => import(/* webpackChunkName: "service-references" */ '../webview/providers/ServiceReferenceConfigPanel');
export const grpcReferences = () => import(/* webpackChunkName: "service-references" */ '../services/grpc/grpcReferenceService');
export const openApiReferences = () => import(/* webpackChunkName: "service-references" */ '../services/openapi/openApiReferenceService');
/** Add Service Reference > OpenAPI and Configure OpenAPI Reference...: Visual Studio's OpenAPI dialog */
export const openApiForm = () => import(/* webpackChunkName: "service-references" */ '../webview/providers/OpenApiReferencePanel');
export const convertToCentralPackages = () => import(/* webpackChunkName: "convert-cpm" */ '../services/nuget/convertToCentralCommand');
/** Move Shared Packages to Directory.Build.props... on the solution */
export const sharedPackages = () => import(/* webpackChunkName: "shared-packages" */ '../services/nuget/sharedPackagesCommand');
export const attach = () => import(/* webpackChunkName: "attach" */ '../services/debug/attach/attachToProcess');
/** Exception Settings: the window, its rows' context menu, and Break When Thrown / Don't Break on This Type from an exception stop */
export const exceptionSettings = feature(async ctx => {
    const { ExceptionSettingsPanel } = await import(/* webpackChunkName: "exception-settings" */ '../webview/providers/ExceptionSettingsPanel');
    const commands = await import(/* webpackChunkName: "exception-settings" */ '../services/debug/exceptionSettings/exceptionSettingsCommands');
    return {
        ...commands,
        show: () => ExceptionSettingsPanel.show(ctx),
        continueWhenUnhandled: (row: Parameters<typeof ExceptionSettingsPanel.continueWhenUnhandled>[0]) => ExceptionSettingsPanel.continueWhenUnhandled(row),
        deleteTypes: (row: Parameters<typeof ExceptionSettingsPanel.deleteTypes>[0]) => ExceptionSettingsPanel.deleteTypes(row),
    };
});
/** Report Issue...: collects the versions and the log for a new GitHub issue */
export const issueReporter = feature(async ctx => {
    const { reportIssue } = await import(/* webpackChunkName: "report-issue" */ '../services/support/reportIssueCommand');
    return { report: (options?: { title?: string; description?: string }) => reportIssue(ctx.extension, options ?? {}) };
});
export const hotReload = () => import(/* webpackChunkName: "hot-reload" */ '../services/debug/hotReload/startWithHotReload');
/** Select .NET SDK...: the solution's global.json (#176) */
export const selectSdk = () => import(/* webpackChunkName: "select-sdk" */ '../services/build/sdk/selectSdk');
/** F5 and Ctrl+F5 on a single .cs file, a file-based app (#170) */
export const fileBasedApp = () => import(/* webpackChunkName: "file-based-app" */ '../services/debug/fileBasedApp/startFile');

/** The NuGet services behind the manager (also the tree's "newer version" notes) */
export const nugetManagerService = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/nugetManagerService');
/** The NuGet Package Manager editor */
export const nugetEditor = () => import(/* webpackChunkName: "nuget" */ '../webview/providers/NuGetCustomEditorProvider');
/** The configured package sources and the feeds' client */
export const packageBrowse = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/packageBrowseService');
/** Move NuGet Feed Passwords to Secret Storage..., Remove NuGet Feed Tokens from Secret Storage... (#160) */
export const feedTokenCommands = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/feedTokenCommands');
/** Install, update, uninstall (also Remove on a package in the tree) */
export const centralPackageOperations = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/centralPackageOperations');
/** Update to Latest Version on a package in the tree */
export const updateToLatest = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/updateToLatest');
/** Add Package... on a project's Packages node */
export const addPackage = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/addPackage');
/** NuGet in project files (completion, hover, outdated versions underlined): loaded with the first project file in an editor */
export const projectFileNuGet = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/projectFileNuGet');
/** The .resx editor */
export const resxEditor = () => import(/* webpackChunkName: "resx-editor" */ '../webview/providers/ResxEditorProvider');
/** The EditorConfig designer (.editorconfig) */
export const editorConfigEditor = () => import(/* webpackChunkName: "editorconfig-editor" */ '../webview/providers/EditorConfigEditorProvider');
/** The Test Explorer (loaded right after the activation in a .NET workspace, off the activation's path) */
export const testing = () => import(/* webpackChunkName: "testing" */ '../services/testing/testExplorerFeature');
