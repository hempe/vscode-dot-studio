// A NuGet setting changed just before or while a manager is open: the manager follows it (#225)
const settings = { includePrerelease: false, manageSources: false };
let configurationChanged: (event: { affectsConfiguration(section: string): boolean }) => void = () => { };
vi.mock('vscode', () => ({
    window: {},
    Uri: { joinPath: vi.fn(() => ({})) },
    workspace: { onDidChangeConfiguration: (listener: typeof configurationChanged) => { configurationChanged = listener; return { dispose() { } }; } },
}));
vi.mock('../../../../services/shared/settings', () => ({
    Settings: { nugetIncludePrerelease: () => settings.includePrerelease, nugetPackageSources: () => settings.manageSources },
}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => ({ solutionPath: '/repo/App.sln' }) } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));
vi.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html />' } }));
vi.mock('../../../../services/nuget/nugetManagerService', () => ({
    NuGetManagerService: {
        getSolutionNuGetData: vi.fn(async () => ({ installedPackages: [], outdatedPackages: [], transitivePackages: [], consolidatePackages: [], projects: [] })),
        getEnabledSources: async () => [],
    },
}));

import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { NuGetCustomEditorProvider } from '../../../../webview/providers/NuGetCustomEditorProvider';

const open = async (provider: NuGetCustomEditorProvider) => {
    let receive: (message: unknown) => Promise<void> = async () => { };
    const webview = { options: {}, html: '', postMessage: vi.fn(), onDidReceiveMessage: vi.fn((l: any) => { receive = l; }) };
    const panel = { webview, active: true, onDidDispose: vi.fn(), onDidChangeViewState: vi.fn() };
    await provider.resolveCustomTextEditor({ uri: { toString: () => 'untitled:NuGet.nuget', query: 'context=solution&target=%2Frepo%2FApp.sln' } } as any, panel as any, {} as any);
    return { webview, send: (message: unknown) => receive(message) };
};
const settingsMessages = (webview: { postMessage: Mock }) => webview.postMessage.mock.calls.map(([m]) => m).filter(m => m.type === 'nugetSettings');
const change = (section: string) => configurationChanged({ affectsConfiguration: s => s === section });

describe('NuGet manager settings (#225)', () => {
    beforeEach(() => { settings.includePrerelease = false; settings.manageSources = false; });

    it('an open manager is told the new value of Include prerelease and the Sources tab', async () => {
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        const { webview, send } = await open(provider);
        await send({ type: 'getNuGetData', payload: { includePrerelease: false } });

        settings.includePrerelease = true;
        settings.manageSources = true;
        change('shinobi.nuget.includePrerelease');

        expect(settingsMessages(webview)).toEqual([{ type: 'nugetSettings', payload: { includePrerelease: true, manageSources: true } }]);
        provider.dispose();
    });

    it('a manager opened with the old value, whose script did not listen yet when the change came, is told once it does', async () => {
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        const { webview, send } = await open(provider);
        settings.includePrerelease = true;
        change('shinobi.nuget.includePrerelease');
        expect(settingsMessages(webview)).toEqual([]);

        await send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(settingsMessages(webview)).toEqual([{ type: 'nugetSettings', payload: { includePrerelease: true, manageSources: false } }]);
        provider.dispose();
    });

    it('other settings do not concern it', async () => {
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        const { webview, send } = await open(provider);
        await send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        change('editor.fontSize');
        expect(settingsMessages(webview)).toEqual([]);
        provider.dispose();
    });
});
