import * as vscode from 'vscode';

/**
 * The features whose code loads when they are first used. Each `import()` here is a webpack chunk (`out/chunks/<name>.js`, the name
 * in the webpackChunkName comment); the activation only loads `out/extension.js`. Code that opens one of these features goes through
 * this file, never through a static import of the feature's module: a static import from the startup code puts the feature back into
 * `extension.js` (the bundle test in `src/test/unit/build/webviewBundle.test.ts` lists what must stay out). On its first load a
 * feature gets here what it needs of the extension's context (its static fields), so it does not matter which caller loads it first.
 * Features with a folder of their own here (httpClient, endpoints) load the same way from their entry.ts.
 */
let context: vscode.ExtensionContext | undefined;

/** Called once by activate(), before any feature loads */
export function initFeatures(extensionContext: vscode.ExtensionContext): void {
    context = extensionContext;
}

/** The extension's context, for features that need more than the static fields set below */
export function featureContext(): vscode.ExtensionContext | undefined {
    return context;
}

/** One load per feature; a load that failed is tried again on the next use */
/** Loads on the first call and keeps it; a failed load is not kept, the next call tries again */
export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
    let loaded: Promise<T> | undefined;
    return () => loaded ??= load().catch(error => {
        loaded = undefined;
        throw error;
    });
}

// Forms in the editor area. Without a context (unit tests) nothing is set; `??=`: a value set before stays
export const publishPanel = lazy(async () => {
    const { PublishPanel } = await import(/* webpackChunkName: "publish" */ '../webview/providers/PublishPanel');
    if (context) {
        PublishPanel.extensionUri ??= context.extensionUri;
        PublishPanel.state ??= context.workspaceState;
    }
    return PublishPanel;
});

export const projectPropertiesPanel = lazy(async () => {
    const { ProjectPropertiesPanel } = await import(/* webpackChunkName: "project-properties" */ '../webview/providers/ProjectPropertiesPanel');
    if (context) {
        ProjectPropertiesPanel.extensionUri ??= context.extensionUri;
    }
    return ProjectPropertiesPanel;
});

export const filePropertiesPanel = lazy(async () => {
    const { FilePropertiesPanel } = await import(/* webpackChunkName: "file-properties" */ '../webview/providers/FilePropertiesPanel');
    if (context) {
        FilePropertiesPanel.extensionUri ??= context.extensionUri;
    }
    return FilePropertiesPanel;
});

export const configurationManagerPanel = lazy(async () => {
    const { ConfigurationManagerPanel } = await import(/* webpackChunkName: "configuration-manager" */ '../webview/providers/ConfigurationManagerPanel');
    if (context) {
        ConfigurationManagerPanel.extensionUri ??= context.extensionUri;
    }
    return ConfigurationManagerPanel;
});

export const dotnetToolsPanel = lazy(async () => {
    const { DotnetToolsPanel } = await import(/* webpackChunkName: "dotnet-tools" */ '../webview/providers/DotnetToolsPanel');
    if (context) {
        DotnetToolsPanel.extensionUri ??= context.extensionUri;
    }
    return DotnetToolsPanel;
});

export const startupProjectsPanel = lazy(async () => {
    const { StartupProjectsPanel } = await import(/* webpackChunkName: "startup-projects" */ '../webview/providers/StartupProjectsPanel');
    if (context) {
        StartupProjectsPanel.extensionUri ??= context.extensionUri;
    }
    return StartupProjectsPanel;
});

export const optionsPanel = lazy(async () => {
    const { OptionsPanel } = await import(/* webpackChunkName: "options" */ '../webview/providers/OptionsPanel');
    if (context) {
        OptionsPanel.extensionUri ??= context.extensionUri;
        OptionsPanel.manifest ??= context.extension.packageJSON;
        OptionsPanel.nls ??= OptionsPanel.loadNls(context.extensionUri.fsPath, vscode.env.language);
    }
    return OptionsPanel;
});

/** New Project, New Item, New Solution: the template wizard */
export const templateWizard = lazy(async () => {
    const wizard = await import(/* webpackChunkName: "template-wizard" */ '../webview/providers/TemplateWizardPanel');
    if (context) {
        wizard.TemplateWizardPanel.extensionUri ??= context.extensionUri;
    }
    return wizard;
});


/** Add > .NET Aspire Orchestrator Support...: the AppHost and ServiceDefaults projects */
export const aspireOrchestration = () => import(/* webpackChunkName: "aspire-orchestration" */ '../services/aspire/orchestrationCommand');

/** Add > New Scaffolded Item...: the scaffolding wizard */
export const scaffoldWizard = () => import(/* webpackChunkName: "scaffold-wizard" */ '../webview/providers/ScaffoldWizardPanel');
/** Entity Framework > Reverse Engineer... (the wizard) and Refresh from Database, with EF Core Power Tools' efcpt */
export const reverseEngineer = () => import(/* webpackChunkName: "reverse-engineer" */ '../webview/providers/ReverseEngineerPanel');

/** The refactorings of our server extension (Extract Interface, Pull Members Up, ...): asked for code actions in C# files */
export const refactorings = lazy(async () => {
    const { Refactorings } = await import(/* webpackChunkName: "refactoring" */ '../services/refactoring/refactorings');
    // Their form (the refactoring chunk too) loads its webview from the extension's folder
    const { RefactoringPanel } = await import(/* webpackChunkName: "refactoring" */ '../webview/providers/RefactoringPanel');
    if (context) {
        RefactoringPanel.extensionUri ??= context.extensionUri;
    }
    return new Refactorings(context?.extensionUri, (title, form) => RefactoringPanel.pick(title, form));
});

// Solution Explorer actions that are rarely used
export const codeCleanup = () => import(/* webpackChunkName: "code-cleanup" */ '../services/code/codeCleanup/codeCleanup');
export const activeFileCleanup = () => import(/* webpackChunkName: "code-cleanup" */ '../services/code/codeCleanup/activeFileCleanup');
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
export const attach = () => import(/* webpackChunkName: "attach" */ '../services/debug/attach/attachToProcess');
/** Exception Settings: the window, and Break When Thrown / Don't Break on This Type from an exception stop */
export const exceptionSettings = lazy(async () => {
    const { ExceptionSettingsPanel } = await import(/* webpackChunkName: "exception-settings" */ '../webview/providers/ExceptionSettingsPanel');
    const commands = await import(/* webpackChunkName: "exception-settings" */ '../services/debug/exceptionSettings/exceptionSettingsCommands');
    if (context) {
        ExceptionSettingsPanel.extensionUri ??= context.extensionUri;
    }
    return { ExceptionSettingsPanel, ...commands };
});
export const hotReload = () => import(/* webpackChunkName: "hot-reload" */ '../services/debug/hotReload/startWithHotReload');

/** The NuGet services behind the manager (also the tree's "newer version" notes) */
export const nugetManagerService = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/nugetManagerService');
/** The NuGet Package Manager editor */
export const nugetEditor = () => import(/* webpackChunkName: "nuget" */ '../webview/providers/NuGetCustomEditorProvider');
/** The configured package sources and the feeds' client */
export const packageBrowse = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/packageBrowseService');
/** Install, update, uninstall (also Remove on a package in the tree) */
export const centralPackageOperations = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/centralPackageOperations');
/** NuGet in project files (completion, hover, outdated versions underlined): loaded with the first project file in an editor */
export const projectFileNuGet = () => import(/* webpackChunkName: "nuget" */ '../services/nuget/projectFileNuGet');
/** The .resx editor */
export const resxEditor = () => import(/* webpackChunkName: "resx-editor" */ '../webview/providers/ResxEditorProvider');
/** The Test Explorer (loaded right after the activation in a .NET workspace, off the activation's path) */
export const testing = () => import(/* webpackChunkName: "testing" */ '../services/testing/testExplorerFeature');
