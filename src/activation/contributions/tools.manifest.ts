import type { CommandManifest } from './types';

/** package.json's commands of tools.ts (`npm run generate:manifest`) */
export const toolsManifest = {
    'shinobi.dotnetTools.open': { title: 'Manage .NET Tools...', category: '.NET' },
    'shinobi.dotnetTools.restore': { title: 'Restore Tools', category: '.NET' },
} as const satisfies CommandManifest;
