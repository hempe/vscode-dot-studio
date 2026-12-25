import * as vscode from 'vscode';
import * as path from 'path';
import { SolutionService } from '../../services/solution/solutionService';
import { restoreToolsCommand } from '../../services/tools/toolRestoreOffer';
import * as features from '../../features/loaders';
import type { CommandContributions, RegistryIds } from './types';
import type { toolsManifest } from './tools.manifest';

/** Manage .NET Tools and Restore Tools */
export const toolsCommands: CommandContributions<RegistryIds<typeof toolsManifest>> = {
    'shinobi.dotnetTools.open': () => async () => (await features.dotnetToolsPanel()).show(),
    'shinobi.dotnetTools.restore': () => async () => {
        const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
        const folder = solutionPath ? path.dirname(solutionPath) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (folder) {
            await restoreToolsCommand(folder);
        }
    },
};
