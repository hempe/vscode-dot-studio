// What the host does with the toolbar's messages: its buttons run commands, its configuration menu sets the configuration or
// platform, and nothing the webview makes up is run
const mockExecuted: string[] = [];
vi.mock('vscode', () => ({
    commands: { executeCommand: async (command: string) => { mockExecuted.push(command); } },
    window: {}, workspace: { workspaceFolders: [], getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
    Uri: { joinPath: () => ({}) }, EventEmitter: class { event = () => ({ dispose() { } }); fire() { } dispose() { } },
}), { virtual: true });
const mockSet = vi.fn();
const mockSetPlatform = vi.fn();
vi.mock('../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: {
        available: ['Debug', 'Release'], availablePlatforms: ['Any CPU', 'x64'], active: 'Debug', activePlatform: 'Any CPU',
        set: (...args: unknown[]) => mockSet(...args), setPlatform: (...args: unknown[]) => mockSetPlatform(...args),
        onDidChange: () => ({ dispose() { } }),
    },
    solutionConfigurations: () => [], solutionPlatforms: () => [],
}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));
vi.mock('../../../../services/shared/settings', () => ({ Settings: {} }));
vi.mock('../../../../services/debug/startupProfiles/startProfile', () => ({ refreshStartup: async () => { } }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { SolutionWebviewProvider } from '../../../../webview/providers/SolutionWebviewProvider';

const provider = () => new SolutionWebviewProvider({} as any, { workspaceState: { get: () => [], update: async () => { } } } as any,
    {} as any, { onDidChange: () => ({ dispose() { } }) } as any, { onDidChange: () => ({ dispose() { } }) } as any);
const send = (payload: object) => (provider() as any)._handleMessage({ type: 'toolbarAction', payload });

beforeEach(() => { mockExecuted.length = 0; mockSet.mockReset(); mockSetPlatform.mockReset(); });

describe('toolbar messages on the host', () => {
    it('runs the command of a button', async () => {
        await send({ action: 'debug' });
        await send({ action: 'configurationManager' });
        expect(mockExecuted).toEqual(['shinobi.solution.debug', 'shinobi.configurationManager.open']);
    });

    it('sets the configuration or the platform the menu picked', async () => {
        await send({ action: 'setConfiguration', value: 'Release' });
        await send({ action: 'setPlatform', value: 'x64' });
        expect(mockSet).toHaveBeenCalledWith('Release');
        expect(mockSetPlatform).toHaveBeenCalledWith('x64');
    });

    it('sets the framework the menu picked, only when the startup project has it', async () => {
        const setActiveFramework = vi.fn(async () => { });
        const instance = provider() as any;
        instance._frameworkService = { getFrameworkOptions: () => [{ label: 'Auto', value: undefined }, { label: '.NET 10.0', value: 'net10.0' }], setActiveFramework };
        const message = (payload: object) => instance._handleMessage({ type: 'toolbarAction', payload });
        await message({ action: 'setFramework', value: 'net10.0' });
        await message({ action: 'setFramework', value: '' });
        await message({ action: 'setFramework', value: 'net1.0' });
        expect(setActiveFramework.mock.calls).toEqual([['net10.0'], [undefined]]);
    });

    it('ignores a configuration or platform the solution does not have, and an action that is no button', async () => {
        await send({ action: 'setConfiguration', value: 'Nope' });
        await send({ action: 'setPlatform', value: 'arm' });
        await send({ action: 'workbench.action.quit' });
        await send({ action: 'setConfiguration' });
        expect(mockSet).not.toHaveBeenCalled();
        expect(mockSetPlatform).not.toHaveBeenCalled();
        expect(mockExecuted).toEqual([]);
    });
});
