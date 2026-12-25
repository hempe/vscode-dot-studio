// The Browse dropdown's sources: a manager opened (or refreshed) right after another read reads them again (#63); the Sources tab
// follows the setting also in the lists of the last time
jest.mock('vscode', () => ({ window: {}, Uri: { joinPath: jest.fn(() => ({})) } }), { virtual: true });
const manageSources = jest.fn(() => false);
jest.mock('../../../../services/shared/settings', () => ({ Settings: { nugetIncludePrerelease: () => false, nugetPackageSources: () => manageSources() } }));
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => ({ solutionPath: '/repo/App.sln' }) } }));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));
jest.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html />' } }));
jest.mock('../../../../services/nuget/nugetManagerService', () => {
    const { PackageBrowseService } = jest.requireActual('../../../../services/nuget/packageBrowseService');
    return {
        NuGetManagerService: {
            getSolutionNuGetData: jest.fn(async () => ({ installedPackages: [], outdatedPackages: [], transitivePackages: [], consolidatePackages: [], projects: [] })),
            getEnabledSources: async () => (await PackageBrowseService.getPackageSources()).filter((s: { enabled: boolean }) => s.enabled).map((s: { name: string }) => ({ name: s.name })),
        },
    };
});

import { NuGetCustomEditorProvider } from '../../../../webview/providers/NuGetCustomEditorProvider';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

const nugetOrg = { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false };
const unreachable = { name: 'Unreachable', url: 'http://127.0.0.1:9/v3/index.json', enabled: true, isLocal: false };

const open = async (provider = new NuGetCustomEditorProvider({} as any, {} as any)) => {
    let receive: (message: unknown) => Promise<void> = async () => { };
    const webview = { options: {}, html: '', postMessage: jest.fn(), onDidReceiveMessage: jest.fn((l: any) => { receive = l; }) };
    const panel = { webview, active: true, onDidDispose: jest.fn(), onDidChangeViewState: jest.fn() };
    await provider.resolveCustomTextEditor({ uri: { toString: () => 'untitled:NuGet.nuget', query: 'context=solution&target=%2Frepo%2FApp.sln' } } as any, panel as any, {} as any);
    return { webview, send: (message: unknown) => receive(message) };
};
const lastSources = (webview: { postMessage: jest.Mock }) => webview.postMessage.mock.calls.map(([m]) => m)
    .filter(m => m.type === 'nugetData' && !m.payload.stale).pop()?.payload.sources;

describe('NuGet manager sources', () => {
    beforeEach(() => { PackageBrowseService.invalidateSources(); manageSources.mockReturnValue(false); });

    it('a nuget.config changed a moment after a read: the manager opened again lists its source', async () => {
        const read = jest.spyOn(PackageBrowseService as any, 'readPackageSources').mockResolvedValue([nugetOrg]);
        const first = await open();
        await first.send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(lastSources(first.webview)).toEqual([{ name: 'nuget.org' }]);

        // the solution's nuget.config gets a source; the manager is closed and opened again within seconds
        read.mockResolvedValue([nugetOrg, unreachable]);
        const second = await open();
        await second.send({ type: 'getNuGetData', payload: { includePrerelease: false } });

        expect(lastSources(second.webview)).toEqual([{ name: 'nuget.org' }, { name: 'Unreachable' }]);
    });

    it('Refresh reads the sources again too', async () => {
        const read = jest.spyOn(PackageBrowseService as any, 'readPackageSources').mockResolvedValue([nugetOrg]);
        const { webview, send } = await open();
        await send({ type: 'getNuGetData', payload: { includePrerelease: false } });

        read.mockResolvedValue([nugetOrg, unreachable]);
        await send({ type: 'refreshNuGet', payload: { includePrerelease: false } });

        expect(lastSources(webview)).toEqual([{ name: 'nuget.org' }, { name: 'Unreachable' }]);
    });

    it('the setting turned off: the lists of the last time shown at once have no Sources tab either', async () => {
        jest.spyOn(PackageBrowseService as any, 'readPackageSources').mockResolvedValue([nugetOrg]);
        manageSources.mockReturnValue(true);
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        const first = await open(provider);
        await first.send({ type: 'getNuGetData', payload: { includePrerelease: false } });

        // shinobi.nuget.packageSources turned off; the manager opened again shows the old lists first (marked stale)
        manageSources.mockReturnValue(false);
        const second = await open(provider);
        await second.send({ type: 'getNuGetData', payload: { includePrerelease: false } });

        const lists = second.webview.postMessage.mock.calls.map(([m]) => m).filter(m => m.type === 'nugetData');
        expect(lists[0].payload.stale).toBe(true);
        expect(lists.map(m => m.payload.manageSources)).toEqual(lists.map(() => false));
    });
});
