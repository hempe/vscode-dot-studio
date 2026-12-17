import * as path from 'path';
import { t } from '../../core/i18n';

/** What the startup status bar item shows: Visual Studio's start button (startup project and launch profile) */
export interface StartupStatusInput {
    readonly solutionOpen: boolean;
    /** The single startup project (path of its project file) */
    readonly startupProject?: string;
    /** Its launch profile (launchSettings.json) */
    readonly launchProfile?: string;
    /** Whether the startup project has several launch profiles: only then the profile is shown */
    readonly hasProfileChoice: boolean;
    /** The active multi-project startup profile (.slnLaunch), which replaces the single project */
    readonly startupProfile?: string;
    /** Whether the solution has a project that can be started */
    readonly hasStartableProject: boolean;
}

export interface StartupStatusState {
    readonly visible: boolean;
    readonly text: string;
    readonly tooltip: string;
}

const projectName = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));

export function startupStatusBarState(input: StartupStatusInput): StartupStatusState {
    const hidden = { visible: false, text: '', tooltip: '' };
    if (!input.solutionOpen) {
        return hidden;
    }
    if (input.startupProfile) {
        return { visible: true, text: `$(play) ${input.startupProfile}`, tooltip: t('Startup profile: {0} — click to change', input.startupProfile) };
    }
    if (input.startupProject) {
        const name = projectName(input.startupProject);
        if (input.hasProfileChoice && input.launchProfile) {
            return {
                visible: true,
                text: `$(play) ${name}: ${input.launchProfile}`,
                tooltip: t('Startup project: {0}, launch profile {1} — click to change', name, input.launchProfile),
            };
        }
        return { visible: true, text: `$(play) ${name}`, tooltip: t('Startup project: {0} — click to change', name) };
    }
    if (input.hasStartableProject) {
        return { visible: true, text: `$(play) ${t('Set Startup Project')}`, tooltip: t('No startup project — click to choose one') };
    }
    return hidden;
}

export type StartupPickAction =
    | { kind: 'project'; projectPath: string }
    | { kind: 'launchProfile'; projectPath: string }
    | { kind: 'startupProfile' };

export interface StartupProjectPick {
    label: string;
    description?: string;
    action: StartupPickAction;
}

export interface StartupPickInput {
    /** The projects that can be started, in the solution's order */
    readonly projects: readonly string[];
    readonly startupProject?: string;
    readonly launchProfile?: string;
    readonly hasProfileChoice: boolean;
    /** Whether the solution has .slnLaunch profiles */
    readonly hasStartupProfiles: boolean;
    readonly startupProfile?: string;
}

const samePath = (a: string, b: string) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();

/**
 * The status bar item's picker: the projects that can start (the current one marked, like Visual Studio's startup
 * item list), then the launch profiles of the startup project and the solution's startup profiles when there are any
 */
export function startupProjectPickItems(input: StartupPickInput): StartupProjectPick[] {
    const projects = [...input.projects];
    if (input.startupProject && !projects.some(project => samePath(project, input.startupProject!))) {
        projects.push(input.startupProject);
    }
    const isCurrent = (project: string) => !input.startupProfile && !!input.startupProject && samePath(project, input.startupProject);
    const items: StartupProjectPick[] = projects.map(projectPath => ({
        label: projectName(projectPath),
        description: isCurrent(projectPath) ? t('(current)') : undefined,
        action: { kind: 'project', projectPath },
    }));
    if (input.startupProject && input.hasProfileChoice && !input.startupProfile) {
        items.push({ label: `$(rocket) ${t('Launch Profile...')}`, description: input.launchProfile, action: { kind: 'launchProfile', projectPath: input.startupProject } });
    }
    if (input.hasStartupProfiles) {
        items.push({ label: `$(symbol-event) ${t('Startup Profile...')}`, description: input.startupProfile, action: { kind: 'startupProfile' } });
    }
    return items;
}
