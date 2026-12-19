import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { findToolManifests, isToolRestored, localToolsFromManifests } from './dotnetTools';
import { restoreWithProgress } from './toolInstallOffer';

/** The manifests already asked about in this session (one message, not one per solution load) */
const offered = new Set<string>();

/**
 * After a clone the repository's tools are listed in its manifest but not on the machine: one message offering
 * `dotnet tool restore` (Visual Studio does not restore tools either; the NuGet restore does not cover them)
 */
export async function offerToolRestore(solutionDir: string): Promise<void> {
    const manifests = findToolManifests(solutionDir);
    const key = manifests.join('|');
    if (manifests.length === 0 || offered.has(key)) {
        return;
    }
    const missing = localToolsFromManifests(manifests).filter(tool => !isToolRestored(tool.id, tool.version));
    if (missing.length === 0) {
        return;
    }
    offered.add(key);
    const restore = t('Restore Tools');
    const answer = await vscode.window.showInformationMessage(
        t("The repository's tool manifest lists .NET tools that are not restored on this machine: {0}.", missing.map(tool => tool.id).join(', ')), restore);
    if (answer === restore) {
        await restoreWithProgress(solutionDir);
    }
}

/** .NET: Restore Tools */
export async function restoreToolsCommand(solutionDir: string): Promise<boolean> {
    if (findToolManifests(solutionDir).length === 0) {
        void vscode.window.showInformationMessage(t('There is no tool manifest (dotnet-tools.json) for this solution.'));
        return false;
    }
    if (!await restoreWithProgress(solutionDir)) {
        return false;
    }
    void vscode.window.showInformationMessage(t('The .NET tools are restored.'));
    return true;
}
