import * as vscode from 'vscode';
import { logger } from '../core/logger';
import type { PackageSource } from '../types/nuget';
import { lazy } from '../features/loaders';
import * as path from 'path';
import { configStartDir, setFeedSources } from '../services/nuget/feedAuth';
import { FeedSecrets } from '../services/nuget/feedSecrets';
import { onNuGetCachesInvalidated } from '../services/nuget/nugetCaches';
import { userConfigDir } from '../services/nuget/nugetCredentials';
import { SolutionService } from '../services/solution/solutionService';
import { setPackageUpdateNotes } from '../services/nuget/packageNodes';
import { OutdatedPackage, PackageUpdateNotes } from '../services/nuget/packageUpdateNotes';
import { isPackageFile } from '../services/nuget/projectFilePackages';

const log = logger('Extensions');

/** The NuGet Package Manager's custom editor (package.json), registered here so that registering it does not need its code */
export const NUGET_EDITOR_VIEW_TYPE = 'shinobi.nugetPackageManager';

/** The NuGet manager's editor provider, made when the first editor opens */
export type NuGetEditorProvider = Pick<vscode.CustomTextEditorProvider, 'resolveCustomTextEditor'> & vscode.Disposable;

/**
 * What the NuGet wiring of the activation needs, handed in (architecture finding 10): the activation passes the feature loaders
 * (src/features/loaders.ts) and the services; a test passes fakes.
 */
export interface NuGetDeps {
    /** The extension's subscriptions: what is registered here, and what loads later, is released with them */
    subscriptions: { dispose(): unknown }[];
    /** Shows the tree again */
    refreshTree(): void;
    /** `shinobi.nuget.checkForUpdates` */
    checkForUpdates(): boolean;
    /** A project was evaluated again (an update, a restore, its file) */
    projectEvaluated(listener: (projectPath: string) => void): { dispose(): void };
    /** The packages of a project with a newer version (the Updates tab's answer; loads the NuGet manager's service) */
    outdatedForTree(projectPath: string): Promise<readonly OutdatedPackage[]>;
    /** The configured package sources (loads the browse service) */
    packageSources(): Promise<PackageSource[]>;
    /** Loads NuGet in project files (completion, hover, outdated versions underlined) and returns its registrations */
    loadProjectFileNuGet(): Promise<vscode.Disposable[]>;
    /** The watchers of the files Directory.Packages.props imports; `recheck` looks at those outside the workspace */
    createCentralPackageWatchers(): vscode.Disposable & { recheck(): Promise<void> };
    /** Loads and makes the NuGet manager's editor provider; `onFocus` runs when one of its editors gets the focus */
    loadEditorProvider(onFocus: () => Promise<void>): Promise<NuGetEditorProvider>;
}

/**
 * NuGet in project files and Directory.*.props: its code (with the feeds' client) loads with the first such file opened in an
 * editor (nothing to complete or underline before), once; a failed load is tried again with the next such file.
 */
export function projectFileNuGetOnOpen(deps: Pick<NuGetDeps, 'subscriptions' | 'loadProjectFileNuGet'>): (documents: readonly { uri: { scheme: string }; fileName: string }[]) => void {
    let loading: Promise<void> | undefined;
    return documents => {
        if (!loading && documents.some(document => document.uri.scheme === 'file' && isPackageFile(document.fileName))) {
            loading = deps.loadProjectFileNuGet()
                .then(registrations => { deps.subscriptions.push(...registrations); })
                .catch(error => { loading = undefined; log.error('NuGet in project files did not load:', error); });
        }
    };
}

/**
 * The NuGet wiring of the activation: the expired-token message's sources, the newer versions noted under Dependencies > Packages,
 * NuGet in project files, the central package watchers and the NuGet Package Manager's editor (its code loads with the first one).
 * Returns the editor provider's loader (the commands that open the manager need it).
 */
export function registerNuGet(deps: NuGetDeps): { editorProvider(): Promise<NuGetEditorProvider> } {
    // The expired-token message needs the configured sources to know which feed a request went to
    setFeedSources(() => deps.packageSources());

    // Dependencies > Packages notes newer versions (the Updates tab's answer); a new evaluation (an update, a restore) asks again
    const packageUpdateNotes = new PackageUpdateNotes(() => deps.checkForUpdates(), projectPath => deps.outdatedForTree(projectPath));
    setPackageUpdateNotes(packageUpdateNotes);
    deps.subscriptions.push(
        packageUpdateNotes.onDidChange(() => deps.refreshTree()),
        deps.projectEvaluated(projectPath => packageUpdateNotes.invalidate(projectPath)),
        // The tree reads the notes when it shows the packages: shown again, they follow shinobi.nuget.checkForUpdates
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('shinobi.nuget.checkForUpdates')) {
                deps.refreshTree();
            }
        }),
    );

    const projectFileNuGetFor = projectFileNuGetOnOpen(deps);
    projectFileNuGetFor(vscode.workspace.textDocuments);
    deps.subscriptions.push(vscode.workspace.onDidOpenTextDocument(document => projectFileNuGetFor([document])));

    // Files Directory.Packages.props imports (and props outside the workspace, re-checked when the NuGet editor gets focus)
    const centralPackageWatchers = deps.createCentralPackageWatchers();
    deps.subscriptions.push(centralPackageWatchers);

    // The NuGet Package Manager editor, made when the first one opens (a failed load is tried again with the next)
    const editorProvider = lazy(async () => {
        const provider = await deps.loadEditorProvider(() => centralPackageWatchers.recheck());
        deps.subscriptions.push(provider);
        return provider;
    });
    deps.subscriptions.push(vscode.window.registerCustomEditorProvider(NUGET_EDITOR_VIEW_TYPE, {
        resolveCustomTextEditor: async (document, panel, token) => (await editorProvider()).resolveCustomTextEditor(document, panel, token),
    }));
    return { editorProvider };
}

/**
 * Feed tokens in VS Code's Secret Storage (#160): loaded at the start and handed to `dotnet` (the extension's processes, the terminals and
 * tasks) under the source names the NuGet.Configs give; again when the solution, a NuGet.Config or the sources change
 */
export function registerFeedSecrets(context: Pick<vscode.ExtensionContext, 'secrets' | 'environmentVariableCollection' | 'subscriptions'>): void {
    const refresh = () => FeedSecrets.refresh();
    const watch = (watcher: vscode.FileSystemWatcher) => {
        const changed = (uri: vscode.Uri) => {
            if (path.basename(uri.fsPath).toLowerCase() === 'nuget.config') {
                refresh();
            }
        };
        context.subscriptions.push(watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed));
    };
    watch(vscode.workspace.createFileSystemWatcher('**/*.{config,Config,CONFIG}'));
    watch(vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(userConfigDir()), '*')));
    const unregister = onNuGetCachesInvalidated(refresh);
    context.subscriptions.push(SolutionService.onDidChangeActiveSolution(refresh), { dispose: unregister });
    FeedSecrets.init(context.secrets, context.environmentVariableCollection, {
        startDir: configStartDir,
        projectDirs: () => [...SolutionService.getActiveSolution()?.projects.keys() ?? []].map(project => path.dirname(project)),
    }).then(subscription => { context.subscriptions.push(subscription); }, error => log.error('The stored feed tokens could not be loaded:', error));
}
