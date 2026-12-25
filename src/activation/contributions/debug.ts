import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { selectFramework } from '../../services/debug/selectFramework';
import { DebugConfigService } from '../../services/debug/debugConfigService';
import { trustDevCertificate } from '../../services/debug/devCert/devCertCheck';
import { selectStartupProfile } from '../../services/debug/startupProfiles/startProfile';
import { selectStartupProject } from '../../services/debug/startupStatusBar';
import * as features from '../../features/loaders';
import { Settings } from '../../services/shared/settings';
import type { ExceptionRowContext } from '../../types/exceptionSettings';
import type { CommandContributions, RegistryIds } from './types';
import type { debugManifest } from './debug.manifest';

const log = logger('Extensions');

async function startDebugWithStartupProject(): Promise<void> {
    try {
        // Just use the standard debug start command - launch.json should be configured
        await vscode.commands.executeCommand('workbench.action.debug.start');
    } catch (error) {
        log.error('Error starting debug:', error);
        vscode.window.showErrorMessage(t('Error starting debug: {0}', error instanceof Error ? error.message : t('Unknown error')));
    }
}

/** Ctrl+F5 with Hot Reload (`shinobi.debug.hotReloadOnStartWithoutDebugging`, #98): the startup project runs under dotnet watch */
function underWatch(): ((projectPath: string) => Promise<boolean>) | undefined {
    return Settings.hotReloadOnStartWithoutDebugging()
        ? async projectPath => (await features.hotReload()).startWithoutDebuggingUnderWatch(projectPath)
        : undefined;
}

/** Starting, the startup project and profile, the framework, attaching, Exception Settings, Hot Reload, the development certificate */
export const debugCommands: CommandContributions<RegistryIds<typeof debugManifest>> = {
    'shinobi.solution.selectFramework': deps => () => selectFramework(deps.frameworkDropdown),
    'shinobi.debug.attachToProcess': () => async () => (await features.attach()).attachToProcess(),
    'shinobi.debug.exceptionSettings': () => async () => (await features.exceptionSettings()).show(),
    // The Exception Settings tab's context menu (the tab is open, so its code is loaded)
    'shinobi.debug.exceptionSettings.continueWhenUnhandled': () => async (row?: Partial<ExceptionRowContext>) =>
        (await features.exceptionSettings()).continueWhenUnhandled(row),
    'shinobi.debug.exceptionSettings.delete': () => async (row?: Partial<ExceptionRowContext>) =>
        (await features.exceptionSettings()).deleteTypes(row),
    'shinobi.debug.breakWhenThrown': () => async () => (await features.exceptionSettings()).breakWhenThrown(),
    'shinobi.debug.dontBreakOnType': () => async () => (await features.exceptionSettings()).dontBreakOnType(),
    'shinobi.debug.startWithHotReload': () => async () => (await features.hotReload()).startWithHotReload(),
    'shinobi.debug.trustDevCertificate': () => () => trustDevCertificate(),
    // The status bar's picker, for the palette and the walkthrough (whose button asks for `{ keepOpen: true }`)
    'shinobi.solution.selectStartupProject': () => (options?: unknown) =>
        selectStartupProject({ keepOpen: typeof options === 'object' && options !== null && (options as { keepOpen?: unknown }).keepOpen === true }),
    'shinobi.solution.selectStartupProfile': () => () => selectStartupProfile(),
    'shinobi.solution.debug': () => () => startDebugWithStartupProject(),
    'shinobi.solution.startWithoutDebugging': () => () => DebugConfigService.startStartupProject(true, underWatch()),
    // A file-based app (#170): F5 and Ctrl+F5 in its editor, the editor title's Run menu (which passes the file)
    'shinobi.debug.debugFile': () => async (uri?: vscode.Uri) => (await features.fileBasedApp()).startFile(false, uri),
    'shinobi.debug.runFile': () => async (uri?: vscode.Uri) => (await features.fileBasedApp()).startFile(true, uri),
    'shinobi.startupProjects.open': () => async () => (await features.startupProjectsPanel()).show(),
};
