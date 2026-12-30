import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { SolutionService } from '../solution/solutionService';
import { startupState } from './startupState';
import { runsOnlyOnWindows } from '../project/windowsTargeting';

const log = logger('NotStartable');

/** What tells whether a project can be started: a .NET project that builds an executable (a test project on MTP is one) */
export interface StartableKind {
    readonly kind: string;
    readonly hasExecutableOutput: boolean;
    /** Its target frameworks: one for Windows only (`net10.0-windows`, WPF, Windows Forms) starts only on Windows */
    readonly frameworks?: readonly string[];
    readonly name?: string;
}

/** Where F5 runs and the framework it runs (the solution's choice), for the refusal of a Windows app on Linux and macOS */
export interface StartContext {
    readonly platform: NodeJS.Platform;
    readonly framework?: string | null;
}

function startContext(): StartContext {
    return { platform: process.platform, framework: SolutionService.getActiveSolution()?.getActiveFramework() };
}

/** Whether F5 refuses the project: a .NET project whose output is a library (Visual Studio's "cannot be started directly"); unknown ones start */
export function cannotStart(project: StartableKind | undefined): boolean {
    return !!project && project.kind === 'dotnet' && !project.hasExecutableOutput;
}

/** The solution's project at a path, as the refusal needs it */
function projectAt(projectPath: string): StartableKind | undefined {
    return SolutionService.getActiveSolution()?.getProject(projectPath);
}

/** Why F5 refuses the project, if it does: a class library, or a Windows app away from Windows */
function refusal(projectPath: string | null | undefined, project: (projectPath: string) => StartableKind | undefined, context: () => StartContext): 'library' | 'windows' | undefined {
    if (!projectPath) {
        return undefined;
    }
    const startable = project(projectPath);
    if (cannotStart(startable)) {
        return 'library';
    }
    return startable && startable.kind === 'dotnet' && runsOnlyOnWindowsElsewhere(startable, context()) ? 'windows' : undefined;
}

/**
 * Visual Studio's answer to F5, Ctrl+F5 or Start with Hot Reload on a class library that is the startup project, in a modal dialog like
 * Visual Studio's message box. True when the project cannot start (said); nothing is built.
 */
export function refuseToStart(
    projectPath: string | null | undefined,
    project: (projectPath: string) => StartableKind | undefined = projectAt,
    context: () => StartContext = startContext,
): boolean {
    const why = refusal(projectPath, project, context);
    if (why === 'windows') {
        const startable = project(projectPath!)!;
        log.info(`${projectPath} targets Windows only: not started on ${context().platform}`);
        void vscode.window.showErrorMessage(
            t('{0} runs only on Windows.', startable.name ?? projectPath!),
            { modal: true, detail: t('It targets Windows (WPF, Windows Forms or another Windows API), so its app needs the Windows Desktop runtime, which exists only on Windows. It can be built here with EnableWindowsTargeting; to run or debug it, use Windows.') });
        return true;
    }
    if (why !== 'library') {
        return false;
    }
    log.info(`${projectPath} is a class library: not started`);
    void vscode.window.showErrorMessage(
        t('A project with an Output Type of Class Library cannot be started directly.'),
        { modal: true, detail: t('In order to debug this project, add an executable project to this solution which references the library project. Set the executable project as the startup project.') });
    return true;
}

/**
 * A Windows app (its framework `net10.0-windows`: WPF, Windows Forms) on Linux and macOS: with EnableWindowsTargeting it builds there, but
 * its app needs the Windows Desktop runtime, which exists only on Windows; started, it ends at once with "framework not found". Said
 * before the build, in a modal dialog as the class library's.
 */
function runsOnlyOnWindowsElsewhere(project: StartableKind, context: StartContext): boolean {
    return context.platform !== 'win32' && runsOnlyOnWindows(project.frameworks ?? [], context.framework);
}

/**
 * Whether F5 or Ctrl+F5 on this configuration ends with NotStartableStartupProvider's message (the "Startup" configuration of a startup
 * project that cannot start), said by it. The providers of a debug type run before the `*` ones: NoCSharpDebugConfigurationProvider
 * leaves such a start to it, so Visual Studio's message comes, not the question to install a C# extension (Windows CI has none).
 */
export function refusedAsStartup(
    config: vscode.DebugConfiguration,
    startupProject: () => string | null = () => startupState.project(),
    project: (projectPath: string) => StartableKind | undefined = projectAt,
    context: () => StartContext = startContext,
): boolean {
    return config.name === 'Startup' && config.request === 'launch' && !!refusal(startupProject(), project, context);
}

/**
 * F5 and Ctrl+F5 run the "Startup" configuration of launch.json directly. When the startup project is a class library (any project can
 * be the startup project, as in Visual Studio, #135) the launch ends here, before its preLaunchTask builds anything, with Visual Studio's
 * message. Other configurations (a user's own, Start New Instance's) are left alone.
 */
export class NotStartableStartupProvider implements vscode.DebugConfigurationProvider {
    constructor(
        private readonly startupProject: () => string | null = () => startupState.project(),
        private readonly project: (projectPath: string) => StartableKind | undefined = projectAt,
        private readonly context: () => StartContext = startContext,
    ) { }

    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration | undefined {
        if (config.name !== 'Startup' || config.request !== 'launch') {
            return config;
        }
        // undefined ends the launch without a word of VS Code's own; the message is ours
        return refuseToStart(this.startupProject(), this.project, this.context) ? undefined : config;
    }
}
