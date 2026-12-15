import * as vscode from 'vscode';
import { csharpBackend, DOTRUSH_EXTENSION } from './csharpExtensionCheck';
import { logger } from '../../core/logger';

const log = logger('DotRushReload');

/** Changes that come together (a package added: the project file, then Directory.Packages.props) reload once */
export const DOTRUSH_RELOAD_DELAY_MS = 3000;

/**
 * DotRush's server does not watch project files: it picks up a package, a reference or a new project only on a reload of its workspace
 * (its own prompt comes only when the project file is saved in the editor; probed with DotRush 26.11, issue #27). So when a project file
 * or Directory.Build.props/targets/Packages.props changes on disk (the NuGet manager, Add Reference, a git pull), the workspace is
 * reloaded once the changes settle. Nothing with another C# backend: the C# extension's server watches them itself.
 */
export function createDotRushProjectReload(delayMs = DOTRUSH_RELOAD_DELAY_MS): { changed(): void; dispose(): void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
        changed() {
            if (csharpBackend() !== 'dotrush' || !vscode.extensions.getExtension(DOTRUSH_EXTENSION)?.isActive) {
                return;
            }
            if (timer) {
                clearTimeout(timer);
            }
            timer = setTimeout(() => {
                timer = undefined;
                log.info('Project files changed: reloading the DotRush workspace');
                void Promise.resolve(vscode.commands.executeCommand('dotrush.reloadWorkspace'))
                    .catch(error => log.warn('DotRush did not reload its workspace:', error));
            }, delayMs);
        },
        dispose() {
            if (timer) {
                clearTimeout(timer);
            }
        },
    };
}
