import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { SolutionService } from '../solution/solutionService';
import { DebugConfigService } from './debugConfigService';

const log = logger('NotStartable');

/** What tells whether a project can be started: a .NET project that builds an executable (a test project on MTP is one) */
export interface StartableKind {
    readonly kind: string;
    readonly hasExecutableOutput: boolean;
}

/** Whether F5 refuses the project: a .NET project whose output is a library (Visual Studio's "cannot be started directly"); unknown ones start */
export function cannotStart(project: StartableKind | undefined): boolean {
    return !!project && project.kind === 'dotnet' && !project.hasExecutableOutput;
}

/** The solution's project at a path, as the refusal needs it */
function projectAt(projectPath: string): StartableKind | undefined {
    return SolutionService.getActiveSolution()?.getProject(projectPath);
}

/**
 * Visual Studio's answer to F5, Ctrl+F5 or Start with Hot Reload on a class library that is the startup project, in a modal dialog like
 * Visual Studio's message box. True when the project cannot start (said); nothing is built.
 */
export function refuseToStart(projectPath: string | null | undefined, project: (projectPath: string) => StartableKind | undefined = projectAt): boolean {
    if (!projectPath || !cannotStart(project(projectPath))) {
        return false;
    }
    log.info(`${projectPath} is a class library: not started`);
    void vscode.window.showErrorMessage(
        t('A project with an Output Type of Class Library cannot be started directly.'),
        { modal: true, detail: t('In order to debug this project, add an executable project to this solution which references the library project. Set the executable project as the startup project.') });
    return true;
}

/**
 * F5 and Ctrl+F5 run the "Startup" configuration of launch.json directly. When the startup project is a class library (any project can
 * be the startup project, as in Visual Studio, #135) the launch ends here, before its preLaunchTask builds anything, with Visual Studio's
 * message. Other configurations (a user's own, Start New Instance's) are left alone.
 */
export class NotStartableStartupProvider implements vscode.DebugConfigurationProvider {
    constructor(
        private readonly startupProject: () => string | null = () => DebugConfigService.getStartupProject(),
        private readonly project: (projectPath: string) => StartableKind | undefined = projectAt,
    ) { }

    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration | undefined {
        if (config.name !== 'Startup' || config.request !== 'launch') {
            return config;
        }
        // undefined ends the launch without a word of VS Code's own; the message is ours
        return refuseToStart(this.startupProject(), this.project) ? undefined : config;
    }
}
