import { Check, is } from "../messageSchema";
import { NodeType } from "..";
import { NodeIdString } from "../nodeId";

export declare type OpenFileActionCmd = {
    readonly action: 'openFile';
    readonly nodeId: NodeIdString;
}

/** Marker click: the Error List narrowed to the files the node's marker counts, and to one severity from its count's link (#93) */
export declare type ShowDiagnosticsActionCmd = {
    readonly action: 'showDiagnostics';
    readonly nodeId: NodeIdString;
    readonly data?: { readonly severity: 'error' | 'warning' | 'info' };
}

export declare type RevealInExplorerActionCmd = {
    readonly action: 'revealInExplorer';
    readonly nodeId: NodeIdString;
}

export declare type BuildActionCmd = {
    readonly action: 'build';
    readonly nodeId: NodeIdString;
}

export declare type RebuildActionCmd = {
    readonly action: 'rebuild';
    readonly nodeId: NodeIdString;
}

export declare type CleanActionCmd = {
    readonly action: 'clean';
    readonly nodeId: NodeIdString;
}

export declare type RestoreNugetsActionCmd = {
    readonly action: 'restoreNugets';
    readonly nodeId: NodeIdString;
}

export declare type DeleteFileActionCmd = {
    readonly action: 'deleteFile';
    readonly nodeId: NodeIdString;
}

export declare type RemoveSolutionItemActionCmd = {
    readonly action: 'removeSolutionItem';
    readonly nodeId: NodeIdString;
}

export declare type AddExistingProjectActionCmd = {
    readonly action: 'addExistingProject';
    readonly nodeId: NodeIdString;
}

export declare type AddNewProjectActionCmd = {
    readonly action: 'addNewProject';
    readonly nodeId: NodeIdString;
}

export declare type ManageNuGetPackagesActionCmd = {
    readonly action: 'manageNuGetPackages';
    readonly nodeId: NodeIdString;
}

export declare type ManageNuGetPackagesForSolutionActionCmd = {
    readonly action: 'manageNuGetPackagesForSolution';
    readonly nodeId: NodeIdString;
}

export declare type ManageDotnetToolsActionCmd = {
    readonly action: 'manageDotnetTools';
    readonly nodeId: NodeIdString;
}

export declare type ConvertToCentralPackageManagementActionCmd = {
    readonly action: 'convertToCentralPackageManagement';
    readonly nodeId: NodeIdString;
}

export declare type MoveSharedPackagesActionCmd = {
    readonly action: 'moveSharedPackages';
    readonly nodeId: NodeIdString;
}

export declare type AddProjectReferenceActionCmd = {
    readonly action: 'addProjectReference';
    readonly nodeId: NodeIdString;
}

export declare type AddAssemblyReferenceActionCmd = {
    readonly action: 'addAssemblyReference';
    readonly nodeId: NodeIdString;
}

export declare type RestoreDependenciesActionCmd = {
    readonly action: 'restoreDependencies';
    readonly nodeId: NodeIdString;
}

export declare type RemoveDependencyActionCmd = {
    readonly action: 'removeDependency';
    readonly nodeId: NodeIdString;
}

export declare type RemoveProjectActionCmd = {
    readonly action: 'removeProject';
    readonly nodeId: NodeIdString;
}

export declare type DeleteProjectActionCmd = {
    readonly action: 'deleteProject';
    readonly nodeId: NodeIdString;
}

export declare type SetStartupProjectActionCmd = {
    readonly action: 'setStartupProject';
    readonly nodeId: NodeIdString;
}

export declare type AddNewItemActionCmd = {
    readonly action: 'addNewItem';
    readonly nodeId: NodeIdString;
}

export declare type AddAspireOrchestratorSupportActionCmd = {
    readonly action: 'addAspireOrchestratorSupport';
    readonly nodeId: NodeIdString;
}

export declare type AddScaffoldedItemActionCmd = {
    readonly action: 'addScaffoldedItem';
    readonly nodeId: NodeIdString;
}

export declare type AddServiceReferenceActionCmd = {
    readonly action: 'addServiceReference';
    readonly nodeId: NodeIdString;
}

export declare type UpdateServiceReferenceActionCmd = {
    readonly action: 'updateServiceReference';
    readonly nodeId: NodeIdString;
}

export declare type ConfigureServiceReferenceActionCmd = {
    readonly action: 'configureServiceReference';
    readonly nodeId: NodeIdString;
}

export declare type RemoveServiceReferenceActionCmd = {
    readonly action: 'removeServiceReference';
    readonly nodeId: NodeIdString;
}

export declare type UpdateGrpcReferenceActionCmd = {
    readonly action: 'updateGrpcReference';
    readonly nodeId: NodeIdString;
}

export declare type RemoveGrpcReferenceActionCmd = {
    readonly action: 'removeGrpcReference';
    readonly nodeId: NodeIdString;
}

export declare type UpdateOpenApiReferenceActionCmd = {
    readonly action: 'updateOpenApiReference';
    readonly nodeId: NodeIdString;
}

export declare type ConfigureOpenApiReferenceActionCmd = {
    readonly action: 'configureOpenApiReference';
    readonly nodeId: NodeIdString;
}

export declare type ViewOpenApiGeneratedCodeActionCmd = {
    readonly action: 'viewOpenApiGeneratedCode';
    readonly nodeId: NodeIdString;
}

export declare type RemoveOpenApiReferenceActionCmd = {
    readonly action: 'removeOpenApiReference';
    readonly nodeId: NodeIdString;
}

export declare type ChooseLaunchProfileActionCmd = {
    readonly action: 'chooseLaunchProfile';
    readonly nodeId: NodeIdString;
}

export declare type PasteActionCmd = {
    readonly action: 'paste';
    readonly nodeId: NodeIdString;
}

export declare type StartRenameActionCmd = {
    readonly action: 'startRename';
    readonly nodeId: NodeIdString;
}

export declare type CollapseParentActionCmd = {
    readonly action: 'collapseParent';
    readonly nodeId: NodeIdString;
}

export declare type CancelTemporaryNodeActionCmd = {
    readonly action: 'cancelTemporaryNode';
    readonly nodeId: NodeIdString;
}

export declare type RenameActionCmd = {
    readonly action: 'rename';
    readonly nodeId: NodeIdString;
    readonly data: {
        readonly newName: string;
        readonly type?: NodeType;
        readonly oldName?: string;
    };
}

export declare type AddSolutionFolderActionCmd = {
    readonly action: 'addSolutionFolder';
    readonly nodeId: NodeIdString;
}

export declare type RemoveSolutionFolderActionCmd = {
    readonly action: 'removeSolutionFolder';
    readonly nodeId: NodeIdString;
}

export declare type AddSolutionItemActionCmd = {
    readonly action: 'addSolutionItem';
    readonly nodeId: NodeIdString;
}

export declare type AddFileActionCmd = {
    readonly action: 'addFile';
    readonly nodeId: NodeIdString;
    readonly data: {
        readonly name: string;
        readonly confirmed: boolean;
    };
}

export declare type AddFolderActionCmd = {
    readonly action: 'addFolder';
    readonly nodeId: NodeIdString;
    readonly data: {
        readonly name: string;
        readonly confirmed: boolean;
    };
}

export declare type ExcludeFromProjectActionCmd = {
    readonly action: 'excludeFromProject';
    readonly nodeId: NodeIdString;
}

export declare type IncludeInProjectActionCmd = {
    readonly action: 'includeInProject';
    readonly nodeId: NodeIdString;
}

export declare type RemoveLinkActionCmd = {
    readonly action: 'removeLink';
    readonly nodeId: NodeIdString;
}

export declare type CopyActionCmd = {
    readonly action: 'copy';
    readonly nodeId: NodeIdString;
}

export declare type CutActionCmd = {
    readonly action: 'cut';
    readonly nodeId: NodeIdString;
}

export declare type EditProjectFileActionCmd = {
    readonly action: 'editProjectFile';
    readonly nodeId: NodeIdString;
}

export declare type AddExistingItemActionCmd = {
    readonly action: 'addExistingItem';
    readonly nodeId: NodeIdString;
}

/** F# compile order: Move Up / Move Down, Add Above / Add Below > New Item... / Existing Item... on a compiled file or a folder */
export declare type CompileOrderActionCmd = {
    readonly action: 'moveUp' | 'moveDown' | 'addNewItemAbove' | 'addNewItemBelow' | 'addExistingItemAbove' | 'addExistingItemBelow';
    readonly nodeId: NodeIdString;
}

export declare type RemoveFromProjectActionCmd = {
    readonly action: 'removeFromProject';
    readonly nodeId: NodeIdString;
}

/** Add Package... on a project's Packages node (#91): the search quick pick */
export declare type AddPackageActionCmd = {
    readonly action: 'addPackage';
    readonly nodeId: NodeIdString;
}

export declare type UpdatePackageActionCmd = {
    readonly action: 'updatePackage' | 'updateToLatestVersion';
    readonly nodeId: NodeIdString;
}

export declare type AddExistingItemAsLinkActionCmd = {
    readonly action: 'addExistingItemAsLink';
    readonly nodeId: NodeIdString;
}

export declare type StartNewInstanceActionCmd = {
    readonly action: 'startNewInstance';
    readonly nodeId: NodeIdString;
}

export declare type StartWithoutDebuggingActionCmd = {
    readonly action: 'startWithoutDebugging';
    readonly nodeId: NodeIdString;
}

export declare type StartWithHotReloadActionCmd = {
    readonly action: 'startWithHotReload';
    readonly nodeId: NodeIdString;
}

export declare type RunTestsActionCmd = {
    readonly action: 'runTests';
    readonly nodeId: NodeIdString;
}

export declare type DebugTestsActionCmd = {
    readonly action: 'debugTests';
    readonly nodeId: NodeIdString;
}

export declare type OpenInTerminalActionCmd = {
    readonly action: 'openInTerminal';
    readonly nodeId: NodeIdString;
}

export declare type CopyFullPathActionCmd = {
    readonly action: 'copyFullPath';
    readonly nodeId: NodeIdString;
}

export declare type ManageUserSecretsActionCmd = {
    readonly action: 'manageUserSecrets';
    readonly nodeId: NodeIdString;
}

export declare type OpenLaunchSettingsActionCmd = {
    readonly action: 'openLaunchSettings';
    readonly nodeId: NodeIdString;
}

export declare type PackActionCmd = {
    readonly action: 'pack';
    readonly nodeId: NodeIdString;
}

export declare type AddMigrationActionCmd = {
    readonly action: 'addMigration';
    readonly nodeId: NodeIdString;
}

export declare type UpdateDatabaseActionCmd = {
    readonly action: 'updateDatabase';
    readonly nodeId: NodeIdString;
}

export declare type RemoveMigrationActionCmd = {
    readonly action: 'removeMigration';
    readonly nodeId: NodeIdString;
}

export declare type EnableMigrationsActionCmd = {
    readonly action: 'enableMigrations';
    readonly nodeId: NodeIdString;
}

export declare type GenerateScriptActionCmd = {
    readonly action: 'generateScript';
    readonly nodeId: NodeIdString;
}

export declare type ListMigrationsActionCmd = {
    readonly action: 'listMigrations';
    readonly nodeId: NodeIdString;
}

export declare type BundleMigrationsActionCmd = {
    readonly action: 'bundleMigrations';
    readonly nodeId: NodeIdString;
}

export declare type OptimizeDbContextActionCmd = {
    readonly action: 'optimizeDbContext';
    readonly nodeId: NodeIdString;
}

export declare type DropDatabaseActionCmd = {
    readonly action: 'dropDatabase';
    readonly nodeId: NodeIdString;
}

export declare type CheckPendingModelChangesActionCmd = {
    readonly action: 'checkPendingModelChanges';
    readonly nodeId: NodeIdString;
}

export declare type DbContextInfoActionCmd = {
    readonly action: 'dbContextInfo';
    readonly nodeId: NodeIdString;
}

export declare type ReverseEngineerActionCmd = {
    readonly action: 'reverseEngineer';
    readonly nodeId: NodeIdString;
}

export declare type RefreshFromDatabaseActionCmd = {
    readonly action: 'refreshFromDatabase';
    readonly nodeId: NodeIdString;
}

export declare type UnloadProjectActionCmd = {
    readonly action: 'unloadProject';
    readonly nodeId: NodeIdString;
}

export declare type ReloadProjectActionCmd = {
    readonly action: 'reloadProject';
    readonly nodeId: NodeIdString;
}

export declare type LoadDirectDependenciesActionCmd = {
    readonly action: 'loadDirectDependencies';
    readonly nodeId: NodeIdString;
}

export declare type LoadEntireDependencyTreeActionCmd = {
    readonly action: 'loadEntireDependencyTree';
    readonly nodeId: NodeIdString;
}

export declare type ShowUnloadedProjectsActionCmd = {
    readonly action: 'showUnloadedProjects';
    readonly nodeId: NodeIdString;
}

export declare type HideUnloadedProjectsActionCmd = {
    readonly action: 'hideUnloadedProjects';
    readonly nodeId: NodeIdString;
}

export declare type SaveAsSolutionFilterActionCmd = {
    readonly action: 'saveAsSolutionFilter';
    readonly nodeId: NodeIdString;
}

export declare type PublishActionCmd = {
    readonly action: 'publish';
    readonly nodeId: NodeIdString;
}

export declare type ConfigurationManagerActionCmd = {
    readonly action: 'configurationManager';
    readonly nodeId: NodeIdString;
}

export declare type CodeCleanupActionCmd = {
    readonly action: 'codeCleanup';
    readonly nodeId: NodeIdString;
}

/** Generate TypeScript Interface on a C# file: the TypeScript of its types */
export declare type GenerateTypeScriptInterfaceActionCmd = {
    readonly action: 'generateTypeScriptInterface';
    readonly nodeId: NodeIdString;
}

export declare type SyncNamespacesActionCmd = {
    readonly action: 'syncNamespaces';
    readonly nodeId: NodeIdString;
}

/** Remove Unused References... on a project or its Dependencies node */
export declare type RemoveUnusedReferencesActionCmd = {
    readonly action: 'removeUnusedReferences';
    readonly nodeId: NodeIdString;
}

export declare type StartupProjectsActionCmd = {
    readonly action: 'startupProjects';
    readonly nodeId: NodeIdString;
}

/** The project's Properties tab */
export declare type PropertiesActionCmd = {
    readonly action: 'properties';
    readonly nodeId: NodeIdString;
}

/** The Properties tab of a file (Visual Studio's Properties window, F4) */
export declare type FilePropertiesActionCmd = {
    readonly action: 'fileProperties';
    readonly nodeId: NodeIdString;
}

/** Save Solution As... on a temporary solution */
export declare type SaveSolutionAsActionCmd = {
    readonly action: 'saveSolutionAs';
    readonly nodeId: NodeIdString;
}

/**
 * Union type of all project action commands
 */
export type ProjectActionCmd =
    | OpenFileActionCmd
    | ShowDiagnosticsActionCmd
    | RevealInExplorerActionCmd
    | BuildActionCmd
    | RebuildActionCmd
    | CleanActionCmd
    | RestoreNugetsActionCmd
    | DeleteFileActionCmd
    | RemoveSolutionItemActionCmd
    | AddExistingProjectActionCmd
    | AddNewProjectActionCmd
    | ManageNuGetPackagesActionCmd
    | ManageNuGetPackagesForSolutionActionCmd
    | ManageDotnetToolsActionCmd
    | ConvertToCentralPackageManagementActionCmd
    | MoveSharedPackagesActionCmd
    | AddProjectReferenceActionCmd
    | AddAssemblyReferenceActionCmd
    | RestoreDependenciesActionCmd
    | RemoveDependencyActionCmd
    | RemoveProjectActionCmd
    | DeleteProjectActionCmd
    | SetStartupProjectActionCmd
    | ChooseLaunchProfileActionCmd
    | AddServiceReferenceActionCmd
    | AddAspireOrchestratorSupportActionCmd
    | AddScaffoldedItemActionCmd
    | AddNewItemActionCmd
    | UpdateServiceReferenceActionCmd
    | ConfigureServiceReferenceActionCmd
    | RemoveServiceReferenceActionCmd
    | UpdateGrpcReferenceActionCmd
    | RemoveGrpcReferenceActionCmd
    | UpdateOpenApiReferenceActionCmd
    | ConfigureOpenApiReferenceActionCmd
    | ViewOpenApiGeneratedCodeActionCmd
    | RemoveOpenApiReferenceActionCmd
    | PasteActionCmd
    | StartRenameActionCmd
    | CollapseParentActionCmd
    | CancelTemporaryNodeActionCmd
    | RenameActionCmd
    | AddSolutionFolderActionCmd
    | RemoveSolutionFolderActionCmd
    | AddSolutionItemActionCmd
    | AddFileActionCmd
    | AddFolderActionCmd
    | CopyActionCmd
    | ExcludeFromProjectActionCmd
    | IncludeInProjectActionCmd
    | RemoveLinkActionCmd
    | CutActionCmd
    | EditProjectFileActionCmd
    | AddExistingItemActionCmd
    | AddExistingItemAsLinkActionCmd
    | UpdatePackageActionCmd
    | AddPackageActionCmd
    | RemoveFromProjectActionCmd
    | CompileOrderActionCmd
    | StartNewInstanceActionCmd
    | StartWithoutDebuggingActionCmd
    | StartWithHotReloadActionCmd
    | RunTestsActionCmd
    | DebugTestsActionCmd
    | OpenInTerminalActionCmd
    | CopyFullPathActionCmd
    | ManageUserSecretsActionCmd
    | PackActionCmd
    | AddMigrationActionCmd
    | UpdateDatabaseActionCmd
    | RemoveMigrationActionCmd
    | EnableMigrationsActionCmd
    | GenerateScriptActionCmd
    | ListMigrationsActionCmd
    | BundleMigrationsActionCmd
    | OptimizeDbContextActionCmd
    | DropDatabaseActionCmd
    | CheckPendingModelChangesActionCmd
    | DbContextInfoActionCmd
    | ReverseEngineerActionCmd
    | RefreshFromDatabaseActionCmd
    | UnloadProjectActionCmd
    | ReloadProjectActionCmd
    | LoadDirectDependenciesActionCmd
    | LoadEntireDependencyTreeActionCmd
    | ShowUnloadedProjectsActionCmd
    | HideUnloadedProjectsActionCmd
    | SaveAsSolutionFilterActionCmd
    | OpenLaunchSettingsActionCmd
    | PublishActionCmd
    | ConfigurationManagerActionCmd
    | StartupProjectsActionCmd
    | SaveSolutionAsActionCmd
    | CodeCleanupActionCmd
    | SyncNamespacesActionCmd
    | RemoveUnusedReferencesActionCmd
    | GenerateTypeScriptInterfaceActionCmd
    | PropertiesActionCmd
    | FilePropertiesActionCmd;

const onNode = { nodeId: is.string };
// Without data: the name row is shown first (the context menu's New File / New Folder); with it: the name was typed
const named = { nodeId: is.string, data: is.optional(is.object<AddFileActionCmd['data']>({ name: is.string, confirmed: is.boolean })) };

/** What the Solution Explorer's page may send as a projectAction (checked where it arrives, see types/messageSchema.ts) */
export const isProjectAction: Check<ProjectActionCmd> = is.variants<ProjectActionCmd, 'action'>('action', {
    openFile: onNode,
    showDiagnostics: { nodeId: is.string, data: is.optional(is.object<NonNullable<ShowDiagnosticsActionCmd['data']>>({ severity: is.literal('error', 'warning', 'info') })) },
    revealInExplorer: onNode,
    build: onNode,
    rebuild: onNode,
    clean: onNode,
    restoreNugets: onNode,
    deleteFile: onNode,
    removeSolutionItem: onNode,
    addExistingProject: onNode,
    addNewProject: onNode,
    manageNuGetPackages: onNode,
    manageNuGetPackagesForSolution: onNode,
    manageDotnetTools: onNode,
    convertToCentralPackageManagement: onNode,
    moveSharedPackages: onNode,
    addProjectReference: onNode,
    addAssemblyReference: onNode,
    restoreDependencies: onNode,
    removeDependency: onNode,
    removeProject: onNode,
    deleteProject: onNode,
    setStartupProject: onNode,
    addNewItem: onNode,
    addAspireOrchestratorSupport: onNode,
    addScaffoldedItem: onNode,
    addServiceReference: onNode,
    updateServiceReference: onNode,
    configureServiceReference: onNode,
    removeServiceReference: onNode,
    updateGrpcReference: onNode,
    removeGrpcReference: onNode,
    updateOpenApiReference: onNode,
    configureOpenApiReference: onNode,
    viewOpenApiGeneratedCode: onNode,
    removeOpenApiReference: onNode,
    chooseLaunchProfile: onNode,
    paste: onNode,
    startRename: onNode,
    collapseParent: onNode,
    cancelTemporaryNode: onNode,
    rename: { nodeId: is.string, data: is.object<RenameActionCmd['data']>({ newName: is.string, type: is.optional(is.string), oldName: is.optional(is.string) }) },
    addSolutionFolder: onNode,
    removeSolutionFolder: onNode,
    addSolutionItem: onNode,
    addFile: named,
    addFolder: named,
    excludeFromProject: onNode,
    includeInProject: onNode,
    removeLink: onNode,
    copy: onNode,
    cut: onNode,
    editProjectFile: onNode,
    addExistingItem: onNode,
    moveUp: onNode,
    moveDown: onNode,
    addNewItemAbove: onNode,
    addNewItemBelow: onNode,
    addExistingItemAbove: onNode,
    addExistingItemBelow: onNode,
    removeFromProject: onNode,
    updatePackage: onNode,
    updateToLatestVersion: onNode,
    addPackage: onNode,
    addExistingItemAsLink: onNode,
    startNewInstance: onNode,
    startWithoutDebugging: onNode,
    startWithHotReload: onNode,
    runTests: onNode,
    debugTests: onNode,
    openInTerminal: onNode,
    copyFullPath: onNode,
    manageUserSecrets: onNode,
    openLaunchSettings: onNode,
    pack: onNode,
    addMigration: onNode,
    updateDatabase: onNode,
    removeMigration: onNode,
    enableMigrations: onNode,
    generateScript: onNode,
    listMigrations: onNode,
    bundleMigrations: onNode,
    optimizeDbContext: onNode,
    dropDatabase: onNode,
    checkPendingModelChanges: onNode,
    dbContextInfo: onNode,
    reverseEngineer: onNode,
    refreshFromDatabase: onNode,
    unloadProject: onNode,
    reloadProject: onNode,
    loadDirectDependencies: onNode,
    loadEntireDependencyTree: onNode,
    showUnloadedProjects: onNode,
    hideUnloadedProjects: onNode,
    saveAsSolutionFilter: onNode,
    publish: onNode,
    configurationManager: onNode,
    codeCleanup: onNode,
    syncNamespaces: onNode,
    removeUnusedReferences: onNode,
    generateTypeScriptInterface: onNode,
    startupProjects: onNode,
    properties: onNode,
    fileProperties: onNode,
    saveSolutionAs: onNode,
});
