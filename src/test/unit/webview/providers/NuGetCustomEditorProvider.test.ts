vi.mock('vscode', () => ({
    window: {
        withProgress: vi.fn((_options: unknown, task: () => Promise<unknown>) => task()),
        showInformationMessage: vi.fn(),
        showWarningMessage: vi.fn(),
        showErrorMessage: vi.fn(),
    },
    ProgressLocation: { Notification: 15 },
    workspace: { onDidChangeConfiguration: () => ({ dispose() { } }) },
    Uri: { joinPath: vi.fn(() => ({})) },
}));
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetIncludePrerelease: () => false, nugetPackageSources: () => false } }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => ({ solutionPath: '/repo/App.sln' }) } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));
vi.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html />' } }));
vi.mock('../../../../services/nuget/nugetManagerService', () => ({
    NuGetManagerService: { getSolutionNuGetData: vi.fn(), getProjectNuGetData: vi.fn() },
}));
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({
    changePackageVersions: vi.fn().mockResolvedValue({ cancelled: false, results: [{ success: true, message: 'ok' }] }),
    consolidatePackages: vi.fn().mockResolvedValue({ cancelled: false, results: [{ success: true, message: 'ok' }] }),
    uninstallPackages: vi.fn(),
    setUpdatesBlocked: vi.fn().mockResolvedValue({ cancelled: false, results: [] }),
    solutionProjectStates: vi.fn().mockResolvedValue([{ name: 'A', path: '/repo/A/A.csproj' }, { name: 'B', path: '/repo/B/B.csproj' }]),
}));

import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from "vitest";

import { NuGetCustomEditorProvider } from '../../../../webview/providers/NuGetCustomEditorProvider';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';

// Lets the provider's promise chains finish (works with fake timers too)
const flush = async () => {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
};

describe('NuGetCustomEditorProvider refreshes', () => {
    let evaluated: (projectPath: string) => void;
    let packagesVersion: number;
    let installedVersion: string;

    const openEditor = async (provider: NuGetCustomEditorProvider) => {
        let receive: (message: unknown) => Promise<void> = async () => { };
        let viewState: (event: unknown) => void = () => { };
        const webview = {
            options: {},
            html: '',
            postMessage: vi.fn(),
            onDidReceiveMessage: vi.fn((listener: (message: unknown) => Promise<void>) => { receive = listener; }),
        };
        const panel = {
            webview,
            active: true,
            onDidDispose: vi.fn(),
            onDidChangeViewState: vi.fn((listener: (event: unknown) => void) => { viewState = listener; }),
        };
        const document = { uri: { toString: () => 'untitled:NuGet.nuget', query: 'context=solution&target=%2Frepo%2FApp.sln' } };
        await provider.resolveCustomTextEditor(document as any, panel as any, {} as any);
        await flush();
        return { webview, panel, receive: (message: unknown) => receive(message), viewState: (event: unknown) => viewState(event) };
    };
    const installedVersions = (webview: { postMessage: Mock }) => webview.postMessage.mock.calls
        .map(([message]) => message)
        .filter(message => message.type === 'nugetData')
        .map(message => message.payload.installedPackages[0].version);

    let subscription: { dispose: Mock };
    beforeEach(() => {
        vi.useRealTimers();
        packagesVersion = 1;
        installedVersion = '1.0.0';
        subscription = { dispose: vi.fn() };
        vi.spyOn(ProjectItemsService.instance, 'onDidEvaluate').mockImplementation(listener => { evaluated = listener; return subscription; });
        vi.spyOn(ProjectItemsService.instance, 'packagesVersion').mockImplementation(() => packagesVersion);
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementation(async () => ({
            installedPackages: [{ id: 'Serilog', currentVersion: installedVersion }],
            outdatedPackages: [],
            transitivePackages: [],
            consolidatePackages: [],
            projects: [],
        }));
    });
    afterEach(() => { vi.restoreAllMocks(); });

    test('after Consolidate the Installed data is sent again, with the new versions', async () => {
        const { webview, receive } = await openEditor(new NuGetCustomEditorProvider({} as any, {} as any));
        installedVersion = '2.0.0';
        await receive({ type: 'bulkConsolidatePackages', payload: { packages: [{ id: 'Serilog', currentVersion: '1.0.0', versions: ['2.0.0'] }], includePrerelease: false } });
        expect(installedVersions(webview)).toEqual(['1.0.0', '2.0.0']);
        const types = webview.postMessage.mock.calls.map(([message]) => message.type);
        expect(types.indexOf('nugetData', 1)).toBeLessThan(types.indexOf('bulkConsolidateComplete'));
    });

    test('after a bulk update the Installed data is sent again, with the new versions', async () => {
        const { webview, receive } = await openEditor(new NuGetCustomEditorProvider({} as any, {} as any));
        installedVersion = '2.0.0';
        await receive({
            type: 'bulkUpdatePackages',
            payload: { packages: [{ id: 'Serilog', currentVersion: '1.0.0', versions: ['2.0.0'], projects: [{ path: '/repo/App/App.csproj' }] }], includePrerelease: false },
        });
        expect(installedVersions(webview)).toEqual(['1.0.0', '2.0.0']);
    });

    test('Block Updates (right-click a package row) blocks it in the solution\'s projects of the manager in front, then shows the new data', async () => {
        const { setUpdatesBlocked } = await vi.importMock<typeof import('../../../../services/nuget/centralPackageOperations')>('../../../../services/nuget/centralPackageOperations');
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        const { webview } = await openEditor(provider);
        installedVersion = '[1.0.0]';

        await NuGetCustomEditorProvider.setUpdatesBlocked({ nugetPackageId: 'Serilog' }, true);

        expect(setUpdatesBlocked).toHaveBeenCalledWith('Serilog', ['/repo/A/A.csproj', '/repo/B/B.csproj'], true);
        expect(installedVersions(webview)).toEqual(['1.0.0', '[1.0.0]']);
    });

    test('a failed Block Updates says why', async () => {
        const { setUpdatesBlocked } = await vi.importMock<typeof import('../../../../services/nuget/centralPackageOperations')>('../../../../services/nuget/centralPackageOperations');
        const { window } = await vi.importMock<any>('vscode');
        setUpdatesBlocked.mockResolvedValueOnce({ cancelled: false, results: [{ success: false, message: 'Error installing Serilog: offline' }] });
        await openEditor(new NuGetCustomEditorProvider({} as any, {} as any));

        await NuGetCustomEditorProvider.setUpdatesBlocked({ nugetPackageId: 'Serilog' }, false);

        expect(window.showErrorMessage).toHaveBeenCalledWith('Could not change the updates of Serilog: Error installing Serilog: offline');
    });

    test('an evaluation with new package versions refreshes the open editors once, with their prerelease choice', async () => {
        vi.useFakeTimers();
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        evaluated('/repo/App/App.csproj');
        const { webview, receive } = await openEditor(provider);
        await receive({ type: 'getNuGetData', payload: { includePrerelease: true } });
        (NuGetManagerService.getSolutionNuGetData as Mock).mockClear();
        webview.postMessage.mockClear();

        // Same packages: nothing to show
        evaluated('/repo/App/App.csproj');
        vi.advanceTimersByTime(1000);
        expect(NuGetManagerService.getSolutionNuGetData).not.toHaveBeenCalled();

        // Directory.Packages.props changed: two projects evaluated, one refresh
        packagesVersion = 2;
        installedVersion = '2.0.0';
        evaluated('/repo/App/App.csproj');
        evaluated('/repo/Lib/Lib.csproj');
        vi.advanceTimersByTime(1000);
        await flush();
        expect(NuGetManagerService.getSolutionNuGetData).toHaveBeenCalledTimes(1);
        expect(NuGetManagerService.getSolutionNuGetData).toHaveBeenCalledWith('/repo/App.sln', true, expect.objectContaining({ transitiveDetails: false }));
        expect(installedVersions(webview)).toEqual(['2.0.0']);
    });

    test('a manager that opens again shows the last data at once, marked as old, and then the new', async () => {
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        const first = await openEditor(provider);
        expect(installedVersions(first.webview)).toEqual(['1.0.0']);
        expect(first.webview.postMessage.mock.calls.every(([message]) => !message.payload?.stale)).toBe(true);

        // The tab was closed and opened again, the new data takes a while
        installedVersion = '2.0.0';
        let finish: () => void = () => { };
        const slow = new Promise<unknown>(resolve => { finish = () => resolve({ installedPackages: [{ id: 'Serilog', currentVersion: '2.0.0' }], outdatedPackages: [], transitivePackages: [], consolidatePackages: [], projects: [] }); });
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementationOnce(() => slow);
        const second = await openEditor(provider);
        // Its script runs and asks for the data
        const asked = second.receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        await flush();

        const sent = second.webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === 'nugetData');
        expect(sent).toHaveLength(1);
        expect(sent[0].payload.stale).toBe(true);
        expect(sent[0].payload.installedPackages[0].currentVersion).toBe('1.0.0');

        finish();
        await asked;
        await flush();
        const all = second.webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === 'nugetData');
        expect(all.slice(1).every(message => message.payload.stale === undefined && message.payload.installedPackages[0].currentVersion === '2.0.0')).toBe(true);
        expect(all.length).toBeGreaterThan(1);
    });

    test('the last data reaches a manager that opens again once its script listens (#40: a message posted before was lost)', async () => {
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        await openEditor(provider);

        let finish: () => void = () => { };
        const slow = new Promise<unknown>(resolve => { finish = () => resolve({ installedPackages: [{ id: 'Serilog', currentVersion: '2.0.0' }], outdatedPackages: [], transitivePackages: [], consolidatePackages: [], projects: [] }); });
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementation(() => slow);
        const second = await openEditor(provider);
        // What was posted before the webview's script ran is gone: only what comes after its first request counts
        second.webview.postMessage.mockClear();
        const asked = second.receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        await flush();
        const before = second.webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === 'nugetData');
        expect(before).toHaveLength(1);
        expect(before[0].payload.stale).toBe(true);
        expect(before[0].payload.installedPackages[0].currentVersion).toBe('1.0.0');

        finish();
        await asked;
        await flush();
        const all = second.webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === 'nugetData');
        expect(all[all.length - 1].payload.stale).toBeUndefined();
        expect(all[all.length - 1].payload.installedPackages[0].currentVersion).toBe('2.0.0');
        // Old data is shown once, not again for later requests
        await second.receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        await flush();
        expect(second.webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.payload?.stale)).toHaveLength(1);
    });

    test('requests that come while a refresh runs share one more refresh, with the newest choice', async () => {
        const { webview, receive } = await openEditor(new NuGetCustomEditorProvider({} as any, {} as any));
        const data = { installedPackages: [{ id: 'Serilog', currentVersion: '1.0.0' }], outdatedPackages: [], transitivePackages: [], consolidatePackages: [], projects: [] };
        let finish: () => void = () => { };
        const slow = new Promise<typeof data>(resolve => { finish = () => resolve(data); });
        (NuGetManagerService.getSolutionNuGetData as Mock).mockClear();
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementationOnce(() => slow).mockResolvedValue(data);
        webview.postMessage.mockClear();

        const first = receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        const others = [1, 2, 3, 4].map(i => receive({ type: 'getNuGetData', payload: { includePrerelease: i % 2 === 0 } }));
        await flush();
        expect(NuGetManagerService.getSolutionNuGetData).toHaveBeenCalledTimes(1);

        finish();
        await Promise.all([first, ...others]);
        // The running refresh and one more for the four that came meanwhile, with the last one's choice
        expect(NuGetManagerService.getSolutionNuGetData).toHaveBeenCalledTimes(2);
        expect((NuGetManagerService.getSolutionNuGetData as Mock).mock.calls[1]).toEqual(['/repo/App.sln', true, expect.objectContaining({ transitiveDetails: false })]);
        expect(webview.postMessage.mock.calls.filter(([message]) => message.type === 'nugetData')).toHaveLength(2);
    });

    test('coming to the front re-checks the props files no watcher sees', async () => {
        const onFocus = vi.fn().mockResolvedValue(undefined);
        const { viewState } = await openEditor(new NuGetCustomEditorProvider({} as any, {} as any, onFocus));
        viewState({ webviewPanel: { active: false } });
        expect(onFocus).not.toHaveBeenCalled();
        viewState({ webviewPanel: { active: true } });
        expect(onFocus).toHaveBeenCalledTimes(1);
    });

    test('dispose ends the evaluation subscription and a pending refresh', async () => {
        vi.useFakeTimers();
        const provider = new NuGetCustomEditorProvider({} as any, {} as any);
        await openEditor(provider);
        (NuGetManagerService.getSolutionNuGetData as Mock).mockClear();
        packagesVersion = 2;
        evaluated('/repo/App/App.csproj');
        provider.dispose();
        expect(subscription.dispose).toHaveBeenCalled();
        vi.advanceTimersByTime(1000);
        await flush();
        expect(NuGetManagerService.getSolutionNuGetData).not.toHaveBeenCalled();
    });
});

// #199: the installed packages are listed from the project files at once; the feeds' details and the updates follow
describe('NuGetCustomEditorProvider: the lists before the feeds answer', () => {
    const waitFor = async (condition: () => boolean, ms = 3000) => {
        const deadline = Date.now() + ms;
        while (!condition() && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        return condition();
    };
    const lists = (description?: string) => ({
        installedPackages: [{ id: 'Serilog', currentVersion: '1.0.0', ...(description ? { description, versions: ['1.0.0', '2.0.0'] } : {}) }],
        outdatedPackages: description ? [{ id: 'Serilog', currentVersion: '1.0.0', versions: ['1.0.0', '2.0.0'] }] : [],
        transitivePackages: [],
        projects: [],
    });
    let editors = 0;
    const open = async (provider = new NuGetCustomEditorProvider({} as any, {} as any)) => {
        let receive: (message: unknown) => Promise<void> = async () => { };
        const webview = { options: {}, html: '', postMessage: vi.fn(), onDidReceiveMessage: vi.fn((listener: (message: unknown) => Promise<void>) => { receive = listener; }) };
        const panel = { webview, active: true, onDidDispose: vi.fn(), onDidChangeViewState: vi.fn() };
        const document = { uri: { toString: () => `untitled:NuGet${++editors}.nuget`, query: 'context=solution&target=%2Frepo%2FApp.sln' } };
        await provider.resolveCustomTextEditor(document as any, panel as any, {} as any);
        return { provider, webview, receive: (message: unknown) => receive(message) };
    };
    const sentLists = (webview: { postMessage: Mock }) => webview.postMessage.mock.calls.map(([message]) => message)
        .filter(message => message.type === 'nugetData').map(message => message.payload);

    beforeEach(() => {
        vi.useRealTimers();
        vi.spyOn(ProjectItemsService.instance, 'onDidEvaluate').mockImplementation(() => ({ dispose: vi.fn() }));
        vi.spyOn(ProjectItemsService.instance, 'packagesVersion').mockImplementation(() => 1);
    });
    afterEach(() => { vi.restoreAllMocks(); });

    test('a feed that does not answer: Installed lists the packages of the project files, marked as waiting for the feeds, then the complete lists', async () => {
        let finish: () => void = () => { };
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementation(async (_target: string, _pre: boolean, options: any) => {
            options.onLocalLists?.(lists());
            await new Promise<void>(resolve => { finish = resolve; });
            return lists('from the feed');
        });
        const { webview } = await open();

        expect(await waitFor(() => sentLists(webview).length === 1)).toBe(true);
        const first = sentLists(webview)[0];
        expect(first.installedPackages.map((pkg: { id: string }) => pkg.id)).toEqual(['Serilog']);
        expect(first.feedsPending).toBeGreaterThan(0);
        expect(first.updatesAvailable).toEqual([]);

        finish();
        expect(await waitFor(() => sentLists(webview).length === 2)).toBe(true);
        const complete = sentLists(webview)[1];
        expect(complete.feedsPending).toBeUndefined();
        expect(complete.installedPackages[0].description).toBe('from the feed');
        expect(complete.updatesAvailable.map((pkg: { id: string }) => pkg.id)).toEqual(['Serilog']);
    });

    test('half lists posted before the script listened reach it with its first request, not only the complete ones 30 s later', async () => {
        let finish: () => void = () => { };
        let calls = 0;
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementation(async (_target: string, _pre: boolean, options: any) => {
            // the first read waits for the feed; the request queued behind it reads at once (the feed answered meanwhile)
            if (calls++ === 0) {
                options.onLocalLists?.(lists());
                await new Promise<void>(resolve => { finish = resolve; });
            }
            return lists('from the feed');
        });
        const { webview, receive } = await open();
        expect(await waitFor(() => sentLists(webview).length === 1)).toBe(true);
        // posted before the webview's script ran: lost (CI 51841314562, S-offline.9: the manager showed nothing until the feed's timeout)
        webview.postMessage.mockClear();

        const asked = receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(await waitFor(() => sentLists(webview).length === 1)).toBe(true);
        expect(sentLists(webview)[0].feedsPending).toBeGreaterThan(0);
        expect(sentLists(webview)[0].installedPackages.map((pkg: { id: string }) => pkg.id)).toEqual(['Serilog']);

        finish();
        await asked;
        const all = sentLists(webview);
        expect(all[all.length - 1].feedsPending).toBeUndefined();
        // once the complete lists went out, a later request does not bring the half ones back
        const count = all.length;
        await receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        await flush();
        expect(sentLists(webview).slice(count).some(payload => payload.feedsPending)).toBe(false);
    });

    test('feeds that answer at once (their details cached): only the complete lists go out, no half ones before them', async () => {
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementation(async (_target: string, _pre: boolean, options: any) => {
            options.onLocalLists?.(lists());
            return lists('from the feed');
        });
        vi.useFakeTimers();
        const { webview } = await open();

        // Past the grace the half lists wait for the complete ones (300 ms)
        await vi.advanceTimersByTimeAsync(1000);
        expect(sentLists(webview)).toHaveLength(1);
        expect(sentLists(webview)[0].feedsPending).toBeUndefined();
    });

    test('the half lists keep the feed details the manager had already (no flicker on Refresh)', async () => {
        (NuGetManagerService.getSolutionNuGetData as Mock).mockResolvedValueOnce(lists('from the feed'));
        const { webview, receive } = await open();
        expect(await waitFor(() => sentLists(webview).length === 1)).toBe(true);

        let finish: () => void = () => { };
        (NuGetManagerService.getSolutionNuGetData as Mock).mockImplementation(async (_target: string, _pre: boolean, options: any) => {
            options.onLocalLists?.(lists());
            await new Promise<void>(resolve => { finish = resolve; });
            return lists('from the feed');
        });
        const asked = receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(await waitFor(() => sentLists(webview).some(payload => payload.feedsPending))).toBe(true);
        const half = sentLists(webview).find(payload => payload.feedsPending);
        expect(half.installedPackages[0]).toMatchObject({ id: 'Serilog', description: 'from the feed', versions: ['1.0.0', '2.0.0'] });
        finish();
        await asked;
    });
});
