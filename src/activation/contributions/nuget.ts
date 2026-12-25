import * as features from '../../features/loaders';
import type { CommandContributions, RegistryIds } from './types';
import type { nugetManifest } from './nuget.manifest';

/** The NuGet Package Manager */
export const nugetCommands: CommandContributions<RegistryIds<typeof nugetManifest>> = {
    'shinobi.openNuGetManager': deps => async (projectPath?: string, openAt?: { packageId: string }) => {
        // the provider first: the editor that opens needs it
        await deps.nugetEditorProvider();
        void (await features.nugetEditor()).NuGetCustomEditorProvider.openNuGetManager(projectPath, openAt);
    },
    'shinobi.openNuGetManagerForSolution': deps => async (solutionPath?: string, openAt?: { packageId: string }) => {
        // the provider first: the editor that opens needs it
        await deps.nugetEditorProvider();
        void (await features.nugetEditor()).NuGetCustomEditorProvider.openNuGetManagerForSolution(solutionPath, openAt);
    },
    // Block updates / Allow updates on a package row of the NuGet manager (the manager is open, so its code is loaded)
    'shinobi.nuget.blockUpdates': () => async (row?: { nugetPackageId?: string }) =>
        (await features.nugetEditor()).NuGetCustomEditorProvider.setUpdatesBlocked(row, true),
    'shinobi.nuget.allowUpdates': () => async (row?: { nugetPackageId?: string }) =>
        (await features.nugetEditor()).NuGetCustomEditorProvider.setUpdatesBlocked(row, false),
    // Feed tokens in VS Code's Secret Storage (#160)
    'shinobi.nuget.moveTokensToSecretStorage': () => async () => (await features.feedTokenCommands()).moveTokensToSecretStorage(),
    'shinobi.nuget.forgetFeedTokens': () => async () => (await features.feedTokenCommands()).forgetFeedTokens(),
};
