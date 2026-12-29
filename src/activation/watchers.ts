import type * as vscode from 'vscode';
import * as path from 'path';
import { isExcludedProjectFile } from '../core/constants';
import { logger } from '../core/logger';
import { FileChange, watchFiles } from '../services/shared/watchFiles';
import { PROJECT_FILE_GLOB } from '../parsers/projectKind';

const log = logger('Extensions');

/**
 * The workspace-wide file watchers of the activation. The handlers are exported functions with their dependencies handed in, so a
 * test can call them (architecture finding 10: they were closures in activate(), reachable only through a real file watcher).
 */
export interface WatcherDeps {
    /** The workspace folder a file belongs to (multi-root workspaces) */
    rootOf(filePath: string): string | undefined;
    /** Shows the tree again */
    refreshTree(): void;
    /** The startup project and profile in the status bar */
    refreshStatusBar(): void;
    /** A solution or project file appeared: whether the workspace has .NET files is asked again */
    updateDotnetContext(): Promise<void>;
    /** The Solution Explorer's own handling of a solution or project file */
    solutionFileChanged(filePath: string, changeType: FileChange): void;
    /** Test projects among the files changed (the Test Explorer, when it is loaded) */
    testProjectFilesChanged(files: string[]): void;
    /** The startup profiles (.slnLaunch, .slnLaunch.user) changed: true when the tree has to show it */
    startupProfilesChanged(filePath: string): Promise<boolean>;
    /** The startup project and whether a startup profile starts several projects (startupState) */
    startup(): { projectPath?: string | null; profileCompound?: boolean };
    /** The Startup configuration may be stale: written again once, then the one "startup changed" event (startupState) */
    invalidateStartup(reason: string): Promise<unknown>;
    /** launch.json or tasks.json changed on disk: the startup state reads them again */
    startupFilesChanged(): void;
    /** A file the extension wrote itself (the NuGet manager's versions) */
    isOwnWrite(filePath: string): boolean;
    /** The projects a Directory.Packages.props applies to are evaluated again (#59) */
    reevaluateProjectsUsing(files: string[]): Promise<unknown>;
    /** Every project of the open solution is evaluated again */
    reevaluateAllProjects(): Promise<unknown>;
}

/** The startup profiles of a solution (Visual Studio's multi-project launch profiles) */
const STARTUP_PROFILES_FILE = /\.slnLaunch(\.user)?$/i;

/** A solution or project file was created, changed or deleted */
export function solutionOrProjectFileChanged(uri: vscode.Uri, changeType: FileChange, deps: WatcherDeps): void {
    const filePath = uri.fsPath;
    // The solution watcher (**/*.sln*, any case) also sees the startup profiles (.slnLaunch, .slnLaunch.user). The .user one ends in
    // an extension skipped below (leftovers), yet Configure Startup Projects... writes there: its deletion goes back to the single
    // startup project, as in Visual Studio
    if (STARTUP_PROFILES_FILE.test(filePath)) {
        log.debug(`Startup profiles ${changeType}: ${path.basename(filePath)}`);
        void deps.startupProfilesChanged(filePath).then(changed => changed && deps.refreshTree());
        return;
    }
    if (isExcludedProjectFile(filePath, deps.rootOf(filePath))) {
        return;
    }
    log.debug(`File ${changeType}: ${filePath.split('/').pop() || ''}`);
    // A solution or project file that appears turns the .NET features on (a solution created into an open folder)
    if (changeType === 'created') {
        void deps.updateDotnetContext();
    }
    deps.solutionFileChanged(filePath, changeType);
    // A test project file changed (TargetFrameworks, its test packages): the Test Explorer looks at it again, without a build
    deps.testProjectFilesChanged([filePath]);
}

/**
 * Launch profiles: the startup configuration follows its launchSettings.json, and the tree shows "Set Launch Profile..." only while the
 * startup project has several profiles
 */
export async function launchSettingsChanged(uri: vscode.Uri, deps: WatcherDeps): Promise<void> {
    if (isExcludedProjectFile(uri.fsPath, deps.rootOf(uri.fsPath))) {
        return;
    }
    const startup = deps.startup();
    if ((startup.projectPath && path.dirname(path.dirname(uri.fsPath)) === path.dirname(startup.projectPath))
        || startup.profileCompound) {
        await deps.invalidateStartup('launchSettings.json');
    }
    deps.refreshTree();
    deps.refreshStatusBar();
}

/** Directory.Build.props/targets change what every project below contains, Directory.Packages.props its package versions */
export async function buildPropsChanged(uri: vscode.Uri, deps: WatcherDeps): Promise<void> {
    if (isExcludedProjectFile(uri.fsPath, deps.rootOf(uri.fsPath))) {
        return;
    }
    // Test packages or target frameworks set for the test projects below (Directory.Build.props/targets only)
    deps.testProjectFilesChanged([uri.fsPath]);
    // A version the NuGet manager wrote: it evaluates the projects itself, after the restore
    if (deps.isOwnWrite(uri.fsPath)) {
        return;
    }
    // Directory.Packages.props: only the projects it applies to (#59); Directory.Build.props/targets: every project
    await (/^Directory\.Packages\.props$/i.test(path.basename(uri.fsPath)) ? deps.reevaluateProjectsUsing([uri.fsPath]) : deps.reevaluateAllProjects());
}

/** The watchers and their listeners go into `subscriptions` (released with the extension, finding 12) */
export function registerWatchers(subscriptions: vscode.Disposable[], deps: WatcherDeps): void {
    const solutionOrProject = (uri: vscode.Uri, changeType: FileChange) => solutionOrProjectFileChanged(uri, changeType, deps);
    // Watch only solution and project files (any MSBuild project: `*.*proj`) to reduce load
    // App.SLN too (#101: Windows file systems ignore case, the glob does not everywhere)
    watchFiles('**/*.[sS][lL][nN]*', solutionOrProject, subscriptions);
    watchFiles(PROJECT_FILE_GLOB, solutionOrProject, subscriptions);
    watchFiles('**/Properties/launchSettings.json', uri => launchSettingsChanged(uri, deps), subscriptions);
    watchFiles('**/Directory.{Build.props,Build.targets,Packages.props}', uri => buildPropsChanged(uri, deps), subscriptions);
    // launch.json and tasks.json: the source of truth of the startup project (startupState caches them)
    watchFiles('**/.vscode/{launch,tasks}.json', () => deps.startupFilesChanged(), subscriptions);
}
