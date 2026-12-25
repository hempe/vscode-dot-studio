// The NuGet manager's host side: every message the manager's webview can send has a handler, and an editor that closes leaves
// no listener behind
type Listener = (value: any) => any;

const mockListeners: Record<string, Listener[]> = {};
const mockOn = (name: string) => (listener: Listener) => {
    (mockListeners[name] ??= []).push(listener);
    return { dispose: () => { mockListeners[name] = (mockListeners[name] ?? []).filter(entry => entry !== listener); } };
};
const fire = (name: string, value?: unknown) => Promise.all([...(mockListeners[name] ?? [])].map(listener => listener(value)));
const listening = (name: string) => (mockListeners[name] ?? []).length;

jest.mock('vscode', () => ({
    window: { showWarningMessage: jest.fn(), showErrorMessage: jest.fn() },
    commands: { executeCommand: jest.fn(async () => undefined) },
    Uri: { joinPath: jest.fn(() => ({})) },
}), { virtual: true });
jest.mock('../../../../services/shared/settings', () => ({ Settings: { nugetIncludePrerelease: () => false, nugetPackageSources: () => false } }));
jest.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html />' } }));
jest.mock('../../../../services/nuget/nugetManagerService', () => ({
    NuGetManagerService: {
        getEnabledSources: () => [],
        getCachedAdvisories: () => undefined,
        getAdvisories: jest.fn(async () => ({})),
    },
}));
jest.mock('../../../../services/nuget/nugetV3Service', () => ({ NuGetV3Service: { onLateSources: () => () => undefined } }));
jest.mock('../../../../services/nuget/nugetCaches', () => ({ invalidateNuGetCaches: jest.fn(async () => undefined), onNuGetCachesInvalidated: () => () => undefined }));
jest.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { invalidateSources: () => undefined } }));
jest.mock('../../../../services/nuget/packageGraph', () => ({ readPackageGraphs: jest.fn(() => []), dependencyPaths: () => [] }));
jest.mock('../../../../services/project/items/projectItemsService', () => ({
    ProjectItemsService: { instance: { onDidEvaluate: () => ({ dispose: () => undefined }), packagesVersion: () => 1 } },
}));
jest.mock('../../../../services/nuget/centralPackageOperations', () => ({ setUpdatesBlocked: jest.fn(), solutionProjectStates: jest.fn() }));

const mockHandlers: Record<string, jest.Mock> = {
    ensureActiveSolution: jest.fn(async () => undefined),
    handleSources: jest.fn(async () => undefined),
    handleSearchPackages: jest.fn(async () => undefined),
    getNuGetData: jest.fn(async () => ({})),
    handleGetConsolidatePackages: jest.fn(async () => undefined),
    handleInstallPackage: jest.fn(async () => undefined),
    handleUninstallPackage: jest.fn(async () => undefined),
    handleBulkUpdatePackages: jest.fn(async () => undefined),
    handleBulkConsolidatePackages: jest.fn(async () => undefined),
    getPackageIcon: jest.fn(async () => undefined),
    getPackageReadme: jest.fn(async () => undefined),
    pickSourceFolder: jest.fn(async () => undefined),
    cancelOperation: jest.fn(() => undefined),
};
jest.mock('../../../../webview/providers/nuget/nugetMessageHandlers', () => new Proxy({}, {
    get: (_target, name: string) => (...args: unknown[]) => mockHandlers[name](...args),
}));

import { NuGetCustomEditorProvider } from '../../../../webview/providers/NuGetCustomEditorProvider';
import { NuGetBackendCmd, nugetBackendSchema } from '../../../../types/nugetManager';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { readPackageGraphs } from '../../../../services/nuget/packageGraph';
import { Contract, contractTest, logged, requestContract, samplesOf } from '../../helpers/contractTest';

/** An editor of the solution's manager; its listeners are counted on channels named after it */
async function openEditor(provider: NuGetCustomEditorProvider, name = 'editor') {
    const webview = {
        options: {},
        html: '',
        postMessage: jest.fn(async () => true),
        onDidReceiveMessage: (listener: Listener) => mockOn(`${name}:message`)(listener),
    };
    const panel = {
        webview,
        active: true,
        onDidDispose: (listener: Listener) => mockOn(`${name}:disposed`)(listener),
        onDidChangeViewState: (listener: Listener) => mockOn(`${name}:viewState`)(listener),
    };
    const document = { uri: { toString: () => `untitled:${name}.nuget`, query: 'context=solution&target=%2Frepo%2FApp.sln' } };
    await provider.resolveCustomTextEditor(document as any, panel as any, {} as any);
    // The data the editor loads when it opens goes out first
    for (let turn = 0; !webview.postMessage.mock.calls.some(([message]: any[]) => message?.type === 'nugetData'); turn++) {
        if (turn > 200) {
            throw new Error('the editor never sent its data');
        }
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    return { webview, send: (message: unknown) => fire(`${name}:message`, message) };
}

const pkg = { id: 'Serilog', currentVersion: '1.0.0' } as any;
const called = (mock: unknown) => () => (mock as jest.Mock).mock.calls.length > 0;
// One message per type: a type missing here is a compile error, so a new message needs its handler and this line
const contract: Contract<NuGetBackendCmd, unknown> = {
    getNuGetData: { message: { type: 'getNuGetData', payload: { includePrerelease: false } }, reached: called(mockHandlers.getNuGetData) },
    searchPackages: { message: { type: 'searchPackages', payload: { query: 'serilog' } }, reached: called(mockHandlers.handleSearchPackages) },
    refreshNuGet: { message: { type: 'refreshNuGet', payload: { includePrerelease: false } }, reached: called(invalidateNuGetCaches) },
    cancelOperation: { message: { type: 'cancelOperation' }, reached: called(mockHandlers.cancelOperation) },
    getPackageAdvisories: { message: { type: 'getPackageAdvisories' }, reached: called(NuGetManagerService.getAdvisories) },
    getDependencyPaths: { message: { type: 'getDependencyPaths', payload: { projectPath: '/repo/A/A.csproj', packageId: 'Serilog' } }, reached: called(readPackageGraphs) },
    findVulnerabilityFix: {
        message: { type: 'findVulnerabilityFix', payload: { packageId: 'Acme.Crypto', versions: ['1.0.0'], projectPaths: ['/repo/A/A.csproj'] } },
        reached: called(readPackageGraphs),
    },
    getSources: { message: { type: 'getSources' }, reached: called(mockHandlers.handleSources) },
    addSource: { message: { type: 'addSource', payload: { name: 'feed', url: 'https://feed', location: 'user' } }, reached: called(mockHandlers.handleSources) },
    removeSource: { message: { type: 'removeSource', payload: { name: 'feed' } }, reached: called(mockHandlers.handleSources) },
    setSourceEnabled: { message: { type: 'setSourceEnabled', payload: { name: 'feed', enabled: false } }, reached: called(mockHandlers.handleSources) },
    pickSourceFolder: { message: { type: 'pickSourceFolder' }, reached: called(mockHandlers.pickSourceFolder) },
    moveTokensToSecretStorage: { message: { type: 'moveTokensToSecretStorage' }, reached: () => (jest.requireMock('vscode').commands.executeCommand as jest.Mock).mock.calls.some(([id]) => id === 'shinobi.nuget.moveTokensToSecretStorage') },
    getConsolidatePackages: { message: { type: 'getConsolidatePackages', payload: { includePrerelease: false } }, reached: called(mockHandlers.handleGetConsolidatePackages) },
    installPackage: {
        message: { type: 'installPackage', payload: { package: pkg, projects: ['/repo/A/A.csproj'], version: '2.0.0', includePrerelease: false } },
        reached: called(mockHandlers.handleInstallPackage),
    },
    uninstallPackage: {
        message: { type: 'uninstallPackage', payload: { package: pkg, projects: ['/repo/A/A.csproj'], includePrerelease: false } },
        reached: called(mockHandlers.handleUninstallPackage),
    },
    bulkUpdatePackages: { message: { type: 'bulkUpdatePackages', payload: { packages: [pkg], includePrerelease: false } }, reached: called(mockHandlers.handleBulkUpdatePackages) },
    bulkConsolidatePackages: { message: { type: 'bulkConsolidatePackages', payload: { packages: [pkg], includePrerelease: false } }, reached: called(mockHandlers.handleBulkConsolidatePackages) },
    getPackageIcon: { message: { type: 'getPackageIcon', payload: { packageId: 'Serilog', version: '1.0.0' } }, reached: called(mockHandlers.getPackageIcon) },
    getPackageReadme: { message: { type: 'getPackageReadme', payload: { packageId: 'Serilog', version: '1.0.0' } }, reached: called(mockHandlers.getPackageReadme) },
};

beforeEach(() => {
    for (const key of Object.keys(mockListeners)) {
        delete mockListeners[key];
    }
    jest.clearAllMocks();
});

describe('the contract with the manager (every message of NuGetBackendCmd has a handler)', () => {
    contractTest({
        contract,
        open: async () => {
            const { send, webview } = await openEditor(new NuGetCustomEditorProvider({} as any, {} as any));
            // The data the editor loads when it opens does not count
            mockHandlers.getNuGetData.mockClear();
            return { receiver: undefined, send, posted: () => webview.postMessage.mock.calls.map(([message]: unknown[]) => message) };
        },
        foreign: { type: 'moveNodes' },
    });

    describe('checked where it arrives', () => {
        requestContract(nugetBackendSchema, samplesOf(contract));

        it('a message with a payload the contract does not allow is logged and reaches no handler', async () => {
            const { send } = await openEditor(new NuGetCustomEditorProvider({} as any, {} as any));
            jest.clearAllMocks();
            const lines = await logged(async () => {
                await send({ type: 'installPackage', payload: { package: 'Serilog', projects: [], version: '1.0.0', includePrerelease: false } });
                await send({ type: 'searchPackages', payload: { query: 7 } });
                await send({ type: 'removeSource' });
            });
            expect(lines.filter(line => /ignored: its field payload/.test(line))).toHaveLength(3);
            expect(Object.values(mockHandlers).filter(handler => handler.mock.calls.length > 0)).toEqual([]);
        });
    });
});

describe('listeners of an editor', () => {
    it('an editor that closes leaves no listener behind, and the other editors keep theirs', async () => {
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        await openEditor(provider, 'first');
        await openEditor(provider, 'second');
        await fire('first:disposed');
        expect(listening('first:message')).toBe(0);
        expect(listening('first:viewState')).toBe(0);
        expect(listening('first:disposed')).toBe(0);
        expect(listening('second:message')).toBe(1);
        expect(listening('second:viewState')).toBe(1);
    });
});
