import type * as vscode from 'vscode';

/** An event of the extension's state stores (a static `onDidChange`): the listener's arguments are not used here */
type Event = (listener: () => void) => { dispose(): void };

/**
 * What the startup wiring of the activation needs, handed in (architecture finding 10: these were closures and static calls in
 * activate(), seen only in the real editor). The activation passes startupState, the state stores' events and the status bar.
 */
export interface StartupDeps {
    /** What F5 starts (startupState): the startup project, the one "startup changed" event, and the invalidation that writes it again */
    startup: {
        project(): string | null;
        invalidate(reason: string): Promise<unknown>;
        onDidChange: Event;
    };
    /** The solution configuration of the toolbar (BuildConfiguration) */
    buildConfigurationChanged: Event;
    /** The startup project or profile chosen (StartupChoice) */
    startupChoiceChanged: Event;
    /** Projects unloaded or reloaded (UnloadedProjects) */
    unloadedProjectsChanged: Event;
    /** Show/Hide Unloaded Projects (UnloadedVisibility) */
    unloadedVisibilityChanged: Event;
    /** Extensions installed or removed (vscode.extensions.onDidChange) */
    extensionsChanged: Event;
    /** Settings changed (vscode.workspace.onDidChangeConfiguration) */
    configurationChanged(listener: (event: { affectsConfiguration(section: string): boolean }) => unknown): { dispose(): void };
    /** Whether a project is an Aspire AppHost (it starts through Microsoft's Aspire extension once that is installed) */
    isAspireAppHost(projectPath: string): boolean;
    /** The open solution: its file and its projects */
    activeSolution(): { solutionPath: string; projects: ReadonlyMap<string, unknown> } | undefined;
    /** The C# language server opens a filter of the loaded projects (an unloaded project is gone for IntelliSense too) */
    applyUnloadedToLanguageServer(solutionPath: string, projectPaths: readonly string[]): Promise<unknown>;
    /** Shows the tree again */
    refreshTree(): void;
    /** Makes the startup project's status bar item (it listens to startupState itself) */
    createStatusBar(): vscode.Disposable & { refresh(): void };
}

/** The settings the Startup configuration in launch.json and its build task in tasks.json carry: a change writes them again */
export const STARTUP_SETTINGS = ['shinobi.debug.console', 'shinobi.build.maxCpuCount', 'shinobi.build.reuseNodes', 'shinobi.build.emitGeneratedFiles'];

/** Unloaded projects changed: left out of the startup configuration and the C# language server, shown unloaded in the tree */
export function unloadedProjectsChanged(deps: StartupDeps): void {
    // The startup configuration leaves them out (its change refreshes the tree); the tree shows them unloaded
    void deps.startup.invalidate('unloaded projects');
    deps.refreshTree();
    // As in Visual Studio, an unloaded project is gone for IntelliSense too: the C# language server opens a filter of the others
    const solution = deps.activeSolution();
    if (solution) {
        void deps.applyUnloadedToLanguageServer(solution.solutionPath, [...solution.projects.keys()]);
    }
}

/** Extensions changed: an AppHost starts through Microsoft's Aspire extension once it is installed (and as a coreclr program again without it) */
export function extensionsChanged(deps: StartupDeps): void {
    const startup = deps.startup.project();
    if (startup && deps.isAspireAppHost(startup)) {
        void deps.startup.invalidate('extensions changed');
    }
}

/**
 * The startup project's wiring: every source that makes the Startup configuration stale (the solution configuration, the startup
 * choice, unloaded projects, extensions, settings; launchSettings.json and the startup profiles are the watchers'), the tree that shows
 * the startup project in bold, and the status bar (Visual Studio's start button). The disposables go into `subscriptions`; the status
 * bar is returned for the watchers.
 */
export function registerStartup(subscriptions: { dispose(): unknown }[], deps: StartupDeps): { refresh(): void } {
    const statusBar = deps.createStatusBar();
    subscriptions.push(
        deps.buildConfigurationChanged(() => void deps.startup.invalidate('solution configuration')),
        deps.startupChoiceChanged(() => void deps.startup.invalidate('startup choice')),
        deps.unloadedProjectsChanged(() => unloadedProjectsChanged(deps)),
        // Show/Hide Unloaded Projects: only the tree changes (what is loaded stays)
        deps.unloadedVisibilityChanged(() => deps.refreshTree()),
        deps.extensionsChanged(() => extensionsChanged(deps)),
        // The Startup configuration in launch.json carries the console and the build switches: write it again
        deps.configurationChanged(event => {
            if (STARTUP_SETTINGS.some(section => event.affectsConfiguration(section))) {
                return deps.startup.invalidate('settings');
            }
            return undefined;
        }),
        statusBar,
        // The one "startup changed" event: the tree shows the startup project in bold (the status bar listens itself)
        deps.startup.onDidChange(() => deps.refreshTree()),
    );
    return statusBar;
}
