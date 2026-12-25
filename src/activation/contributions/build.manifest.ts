import type { CommandManifest } from './types';

/** package.json's commands of build.ts (`npm run generate:manifest`) */
export const buildManifest = {
    'shinobi.solution.configuration.debug': { title: 'Debug' },
    'shinobi.solution.configuration.debug.active': { title: '✓ Debug' },
    'shinobi.solution.configuration.release': { title: 'Release' },
    'shinobi.solution.configuration.release.active': { title: '✓ Release' },
    'shinobi.solution.configurationMenu': { title: 'Solution Configuration...', category: '.NET' },
    'shinobi.solution.selectConfiguration': { title: 'Select Solution Configuration...', category: '.NET' },
    'shinobi.solution.selectPlatform': { title: 'Select Solution Platform...', category: '.NET' },
    'shinobi.configurationManager.open': { title: 'Configuration Manager...', category: '.NET' },
    'shinobi.solution.selectSdk': { title: 'Select .NET SDK...', category: '.NET' },
    'shinobi.build.runBuildTask': { title: 'Run Build Task', category: '.NET' },
} as const satisfies CommandManifest;
