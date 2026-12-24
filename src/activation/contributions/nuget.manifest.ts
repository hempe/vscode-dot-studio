import type { CommandManifest } from './types';

/** package.json's commands of nuget.ts (`npm run generate:manifest`) */
export const nugetManifest = {
    'shinobi.openNuGetManager': { title: 'Open NuGet Package Manager', category: '.NET' },
    'shinobi.openNuGetManagerForSolution': { title: 'Open NuGet Package Manager for Solution', category: '.NET' },
    'shinobi.nuget.blockUpdates': { title: 'Block Updates', category: '.NET' },
    'shinobi.nuget.allowUpdates': { title: 'Allow Updates', category: '.NET' },
} as const satisfies CommandManifest;
