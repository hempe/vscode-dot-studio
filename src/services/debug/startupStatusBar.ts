import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { Solution } from '../../core/Solution';
import { SolutionService } from '../solution/solutionService';
import { DebugConfigService } from './debugConfigService';
import { readStartupProfiles, StartupChoice } from './startupProfiles/startupChoice';
import { selectStartupProfile, startableProjects } from './startupProfiles/startProfile';
import { startupProjectPickItems, startupStatusBarState } from './startupStatusBarModel';
import { setStartupProject } from './startupProject';
import { startupState } from './startupState';
import { hasLaunchProfileChoice } from './launch/launchProfiles';

export const SELECT_STARTUP_PROJECT_COMMAND = 'shinobi.internal.selectStartupProject';

function hasStartupProfiles(solutionPath: string): boolean {
    const files = readStartupProfiles(solutionPath);
    return files.shared.profiles.length + files.user.profiles.length > 0;
}

/** What F5 starts, now: the single startup project and its launch profile, or the active startup profile */
function currentStartup(solution: Solution) {
    const startup = startupState.snapshot;
    const startupProject = startup.projectPath ?? undefined;
    return {
        startupProject,
        launchProfile: startupProject ? startup.launchProfile : undefined,
        hasProfileChoice: !!startupProject && hasLaunchProfileChoice(startupProject),
        startupProfile: StartupChoice.activeProfileName(solution.solutionPath),
    };
}

/**
 * The status bar's picker: another startup project, a launch profile of the startup project, or a startup profile. `keepOpen`: the pick
 * stays open when the focus moves (the walkthrough's button: VS Code's Welcome page takes the focus back right after a button opened a
 * quick pick, which closed it at once; seen with its own Color Theme pick too)
 */
export async function selectStartupProject(options: { keepOpen?: boolean } = {}): Promise<void> {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        vscode.window.showInformationMessage(t('Open a solution first.'));
        return;
    }
    const current = currentStartup(solution);
    const items = startupProjectPickItems({
        projects: startableProjects(solution),
        ...current,
        hasStartupProfiles: hasStartupProfiles(solution.solutionPath),
    });
    if (items.length === 0) {
        vscode.window.showInformationMessage(t('The solution has no project that can be started.'));
        return;
    }
    const picked = await vscode.window.showQuickPick(items, { placeHolder: t('Startup project'), ignoreFocusOut: options.keepOpen === true });
    const action = picked?.action;
    if (!action) {
        return;
    }
    if (action.kind === 'startupProfile') {
        await selectStartupProfile();
    } else if (action.kind === 'launchProfile') {
        await DebugConfigService.chooseLaunchProfile(action.projectPath);
    } else if (!picked.description) {
        // The current project (marked) again changes nothing; while a startup profile is active none is marked
        await setStartupProject(solution, action.projectPath);
    }
}

/**
 * Visual Studio's start button in the status bar: the startup project (and its launch profile when it has several),
 * or the startup profile when several projects start; a click changes it. Hidden without a solution or a project to start.
 */
export function registerStartupStatusBar(): vscode.Disposable & { refresh(): void } {
    const item = vscode.window.createStatusBarItem('shinobi.startupProject', vscode.StatusBarAlignment.Left, 0);
    item.name = t('Startup Project');
    item.command = SELECT_STARTUP_PROJECT_COMMAND;

    const update = () => {
        const solution = SolutionService.getActiveSolution();
        const state = startupStatusBarState(solution
            ? { solutionOpen: true, ...currentStartup(solution), hasStartableProject: startableProjects(solution).length > 0 }
            : { solutionOpen: false, hasProfileChoice: false, hasStartableProject: false });
        item.text = state.text;
        item.tooltip = state.tooltip;
        if (state.visible) {
            item.show();
        } else {
            item.hide();
        }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleUpdate = () => {
        clearTimeout(timer);
        timer = setTimeout(update, 100);
    };

    let solutionListeners: vscode.Disposable[] = [];
    const listenToSolution = () => {
        solutionListeners.forEach(listener => listener.dispose());
        const solution = SolutionService.getActiveSolution();
        solutionListeners = solution ? [solution.onDidChange(scheduleUpdate), solution.onDidParse(scheduleUpdate)] : [];
        scheduleUpdate();
    };
    listenToSolution();

    const subscriptions = [
        SolutionService.onDidChangeActiveSolution(listenToSolution),
        StartupChoice.onDidChange(scheduleUpdate),
        startupState.onDidChange(scheduleUpdate),
        vscode.commands.registerCommand(SELECT_STARTUP_PROJECT_COMMAND, () => selectStartupProject()),
    ];
    return {
        refresh: scheduleUpdate,
        dispose: () => {
            clearTimeout(timer);
            solutionListeners.forEach(listener => listener.dispose());
            subscriptions.forEach(subscription => subscription.dispose());
            item.dispose();
        },
    };
}
