import type { CommandManifest } from './types';

/** The Getting Started walkthrough of package.json (`contributes.walkthroughs`): `<extension id>#<walkthrough id>` */
export const GETTING_STARTED_WALKTHROUGH = 'shinobi.dotnet-studio#gettingStarted';

/** package.json's commands of solution.ts (`npm run generate:manifest`) */
export const solutionManifest = {
    'shinobi.solution.syncWithActiveDocument': { title: 'Sync with Active Document', category: '.NET', icon: '$(arrow-swap)' },
    'shinobi.solution.refresh': { title: 'Refresh Solution Explorer', category: '.NET', icon: '$(refresh)' },
    'shinobi.solution.collapseAll': { title: 'Collapse All', category: '.NET', icon: '$(collapse-all)' },
    'shinobi.solution.showAllFiles': {
        title: 'Show All Files', category: '.NET', icon: '$(files)',
        toggled: { condition: 'shinobi.solutionExplorer.showAllFiles', icon: '$(files)', tooltip: 'Hide the files the project does not contain' },
    },
    'shinobi.solution.previewSelectedItems': { title: 'Preview Selected Items', category: '.NET', icon: '$(open-preview)' },
    'shinobi.solution.open': { title: 'Open Solution...', category: '.NET', icon: '$(folder-opened)' },
    'shinobi.solution.openRecent': { title: 'Recent Projects and Solutions...', category: '.NET', icon: '$(history)' },
    'shinobi.solution.openInSolutionExplorer': { title: 'Open in Solution Explorer', category: '.NET' },
    'shinobi.solution.focusSolutionExplorer': { title: 'Focus Solution Explorer', category: '.NET' },
    'shinobi.gettingStarted': { title: 'Getting Started', category: '.NET' },
} as const satisfies CommandManifest;
