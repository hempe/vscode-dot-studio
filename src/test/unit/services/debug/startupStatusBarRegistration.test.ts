// The status bar's start button follows the one "startup changed" event of startupState (architecture findings #2, #9): a
// Set as Startup Project, a launch.json edited by hand or a rewrite after an invalidation shows without a refresh by hand
const mockItem = { text: '', visible: false };
const mockPickOptions: unknown[] = [];
jest.mock('vscode', () => ({
    StatusBarAlignment: { Left: 1 },
    window: {
        createStatusBarItem: () => Object.assign(mockItem, {
            show: () => { mockItem.visible = true; },
            hide: () => { mockItem.visible = false; },
            dispose: () => { },
        }),
        showQuickPick: async (_items: unknown, options: unknown) => { mockPickOptions.push(options); return undefined; },
    },
    commands: { registerCommand: () => ({ dispose: () => { } }) },
}), { virtual: true });

const mockSolution = {
    solutionPath: '/ws/App.slnx',
    onDidChange: () => ({ dispose: () => { } }),
    onDidParse: () => ({ dispose: () => { } }),
};
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => mockSolution, onDidChangeActiveSolution: () => ({ dispose: () => { } }) },
}));
jest.mock('../../../../services/debug/startupProfiles/startupChoice', () => ({
    StartupChoice: { onDidChange: () => ({ dispose: () => { } }), activeProfileName: () => undefined },
    readStartupProfiles: () => ({ shared: { profiles: [] }, user: { profiles: [] } }),
}));
jest.mock('../../../../services/debug/startupProfiles/startProfile', () => ({
    startableProjects: () => ['/ws/Web/Web.csproj', '/ws/Api/Api.csproj'],
    selectStartupProfile: async () => undefined,
}));
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: {} }));
jest.mock('../../../../services/debug/startupProject', () => ({ setStartupProject: async () => undefined }));
jest.mock('../../../../services/debug/launch/launchProfiles', () => ({ hasLaunchProfileChoice: () => false }));

const mockDisk: { projectPath: string | null } = { projectPath: '/ws/Web/Web.csproj' };
jest.mock('../../../../services/debug/startupState', () => {
    const { StartupState } = jest.requireActual('../../../../services/debug/startupState');
    const { NO_STARTUP } = jest.requireActual('../../../../services/debug/launch/startupBuild');
    return { startupState: new StartupState({ folder: () => '/ws', read: () => ({ ...NO_STARTUP, projectPath: mockDisk.projectPath }), delayMs: 100 }) };
});

import { registerStartupStatusBar, selectStartupProject } from '../../../../services/debug/startupStatusBar';
import { startupState } from '../../../../services/debug/startupState';

describe('registerStartupStatusBar', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('shows the startup project, and the new one as soon as the startup state changed', () => {
        const bar = registerStartupStatusBar();
        jest.advanceTimersByTime(100);
        expect(mockItem).toMatchObject({ text: '$(play) Web', visible: true });

        // A write of ours (Set as Startup Project) reads the state back
        mockDisk.projectPath = '/ws/Api/Api.csproj';
        startupState.reload();
        jest.advanceTimersByTime(100);
        expect(mockItem.text).toBe('$(play) Api');

        // launch.json edited by hand: the watcher
        mockDisk.projectPath = null;
        startupState.filesChanged();
        jest.advanceTimersByTime(200);
        expect(mockItem.text).toBe('$(play) Set Startup Project');

        bar.dispose();
        mockDisk.projectPath = '/ws/Web/Web.csproj';
        startupState.reload();
        jest.advanceTimersByTime(200);
        expect(mockItem.text).toBe('$(play) Set Startup Project');
    });
});

describe('selectStartupProject', () => {
    beforeEach(() => { mockPickOptions.length = 0; });

    it('closes when the focus moves (the status bar), stays open for the walkthrough\'s button', async () => {
        await selectStartupProject();
        await selectStartupProject({ keepOpen: true });
        expect(mockPickOptions).toEqual([
            expect.objectContaining({ ignoreFocusOut: false }),
            expect.objectContaining({ ignoreFocusOut: true }),
        ]);
    });
});
