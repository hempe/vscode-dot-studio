import { SolutionProject } from '../../types/solution';
import { DebugConfigService } from './debugConfigService';
import { StartupChoice } from './startupProfiles/startupChoice';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';

const log = logger('StartupProject');

/** What Set as Startup Project needs of the solution (`core/Solution`) */
export interface StartupSolution {
    readonly solutionPath: string;
    findSolutionProject(projectPath: string): SolutionProject | undefined;
    refreshStartup(): Promise<void>;
}

/**
 * Set as Startup Project: writes the `Startup` configuration to launch.json (the source of truth) and, like Visual Studio, ends a
 * multi-project startup profile; then the solution reads its startup state again. `askForProfile`: pick the launch profile when
 * the project has several; otherwise `launchProfile` or the configured one. Throws for a project that is not in the solution.
 */
export async function setStartupProject(solution: StartupSolution, projectPath: string, askForProfile = true, launchProfile?: string): Promise<void> {
    try {
        const project = solution.findSolutionProject(projectPath);
        if (!project) {
            log.error(`Project not found. Looking for: ${projectPath}`);
            throw new Error(t('Project not found: {0}', projectPath));
        }

        if (await DebugConfigService.updateStartupConfiguration(projectPath, undefined, askForProfile, launchProfile)) {
            // Like Visual Studio, a single startup project replaces a multi-project startup profile
            await StartupChoice.chooseSingle(solution.solutionPath);
        }
        // The launch.json watcher updates the UI; the solution's own copy is read now
        await solution.refreshStartup();

        log.debug(`Set startup project: ${projectPath} (${project.guid})`);
    } catch (error) {
        log.error('Error setting startup project:', error);
        throw error;
    }
}
