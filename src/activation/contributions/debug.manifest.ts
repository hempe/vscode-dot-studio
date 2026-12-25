import type { CommandManifest } from './types';

/** package.json's commands of debug.ts (`npm run generate:manifest`) */
export const debugManifest = {
    'shinobi.solution.selectFramework': { title: 'Select Framework', category: '.NET', icon: '$(symbol-namespace)' },
    'shinobi.solution.selectStartupProject': { title: 'Set Startup Project...', category: '.NET' },
    'shinobi.solution.selectStartupProfile': { title: 'Select Startup Profile...', category: '.NET' },
    'shinobi.startupProjects.open': { title: 'Configure Startup Projects...', category: '.NET' },
    'shinobi.debug.attachToProcess': { title: 'Attach to Process...', category: '.NET' },
    'shinobi.debug.trustDevCertificate': { title: 'Trust HTTPS Development Certificate', category: '.NET' },
    'shinobi.debug.startWithHotReload': { title: 'Start with dotnet watch (Hot Reload)', category: '.NET' },
    'shinobi.debug.exceptionSettings': { title: 'Exception Settings', category: '.NET' },
    'shinobi.debug.exceptionSettings.continueWhenUnhandled': {
        title: 'Continue When Unhandled in User Code', category: '.NET', toggled: { condition: 'exceptionContinuesUnhandled' },
    },
    'shinobi.debug.exceptionSettings.delete': { title: 'Delete', category: '.NET' },
    'shinobi.debug.breakWhenThrown': { title: 'Break When This Exception Type Is Thrown', category: '.NET' },
    'shinobi.debug.dontBreakOnType': { title: 'Don\'t Break on This Exception Type', category: '.NET' },
    'shinobi.solution.debug': { title: 'Start Debugging', category: '.NET', icon: '$(debug-start)' },
    'shinobi.solution.startWithoutDebugging': { title: 'Start Without Debugging', category: '.NET', icon: '$(run)' },
    'shinobi.debug.debugFile': { title: 'Debug C# File', category: '.NET', icon: '$(debug-alt)' },
    'shinobi.debug.runFile': { title: 'Run C# File', category: '.NET', icon: '$(run)' },
} as const satisfies CommandManifest;
