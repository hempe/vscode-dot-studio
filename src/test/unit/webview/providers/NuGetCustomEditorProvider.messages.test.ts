// The NuGet manager's messages from its webview, the versions of feeds that answer late, Block Updates and opening a manager
// (at a package): which handler gets a message, what the webview is sent, what the user is told when something fails
/** Translations vscode.l10n.t hands back in a test (English when empty) */
const { mockTranslations } = vi.hoisted(() => ({ mockTranslations: new Map<string, string>() }));
vi.mock('vscode', () => ({
    l10n: {
        t: (message: string, ...args: string[]) => (mockTranslations.get(message) ?? message).replace(/\{(\d+)\}/g, (_: string, i: string) => args[Number(i)]),
    },
    window: {
        withProgress: vi.fn((_options: unknown, task: () => Promise<unknown>) => task()),
        showErrorMessage: vi.fn(),
    },
    workspace: { onDidChangeConfiguration: () => ({ dispose() { } }) },
    commands: { executeCommand: vi.fn() },
    ProgressLocation: { Notification: 15 },
    Uri: {
        joinPath: vi.fn(() => ({})),
        from: ({ scheme, path, query }: { scheme: string; path: string; query: string }) => ({ scheme, path, query, toString: () => `${scheme}:${path}?${query}` }),
    },
}));
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetIncludePrerelease: () => false, nugetPackageSources: () => false } }));
vi.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html />' } }));
vi.mock('../../../../webview/providers/nuget/nugetMessageHandlers', () => ({
    ensureActiveSolution: vi.fn(async () => undefined),
    handleSources: vi.fn(async () => undefined),
    handleSearchPackages: vi.fn(async () => undefined),
    getNuGetData: vi.fn(),
    handleGetConsolidatePackages: vi.fn(async () => undefined),
    handleInstallPackage: vi.fn(async () => undefined),
    handleUninstallPackage: vi.fn(async () => undefined),
    handleBulkUpdatePackages: vi.fn(async () => undefined),
    handleBulkConsolidatePackages: vi.fn(async () => undefined),
    getPackageIcon: vi.fn(async () => undefined),
    getPackageReadme: vi.fn(async () => undefined),
}));
vi.mock('../../../../services/nuget/nugetManagerService', () => ({
    NuGetManagerService: { getEnabledSources: vi.fn(async () => [{ name: 'nuget.org' }]), getCachedAdvisories: vi.fn(), getAdvisories: vi.fn(), transitiveDetails: vi.fn(), advisoryReadSettled: vi.fn(async () => undefined) },
}));
vi.mock('../../../../services/nuget/nugetV3Service', () => ({ NuGetV3Service: { onLateSources: vi.fn() } }));
vi.mock('../../../../services/nuget/nugetCaches', () => ({ invalidateNuGetCaches: vi.fn(async () => undefined), onNuGetCachesInvalidated: () => () => undefined }));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { invalidateSources: vi.fn(), getPackageDetails: vi.fn() } }));
vi.mock('../../../../services/nuget/packageGraph', () => ({ readPackageGraphs: vi.fn(), dependencyPaths: vi.fn() }));
vi.mock('../../../../services/project/items/projectItemsService', () => ({
    ProjectItemsService: { instance: { onDidEvaluate: vi.fn(() => ({ dispose: () => undefined })), packagesVersion: vi.fn(() => 1) } },
}));
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({
    setUpdatesBlocked: vi.fn(),
    solutionProjectStates: vi.fn(async () => [{ name: 'A', path: '/repo/A/A.csproj' }]),
}));

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as vscode from 'vscode';
import { waitFor } from '@testing-library/react';
import { NuGetCustomEditorProvider } from '../../../../webview/providers/NuGetCustomEditorProvider';
import * as handlers from '../../../../webview/providers/nuget/nugetMessageHandlers';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { dependencyPaths, readPackageGraphs } from '../../../../services/nuget/packageGraph';
import { setUpdatesBlocked } from '../../../../services/nuget/centralPackageOperations';

const mocked = (fn: unknown) => fn as Mock;
const showErrorMessage = mocked(vscode.window.showErrorMessage);
const executeCommand = mocked(vscode.commands.executeCommand);
const data = (version: string) => ({ installedPackages: [{ id: 'Serilog', currentVersion: version }], outdatedPackages: [], transitivePackages: [], consolidatePackages: [], projects: [] });

let lateSources: (packageId: string) => void;
let provider: NuGetCustomEditorProvider;

interface Editor { webview: { postMessage: Mock }; panel: { active: boolean }; send(message: unknown): Promise<void>; close(): void; sent(type?: string): any[] }

/** Opens a manager on the document URI (as VS Code does for openWith) and lets its first data go out */
async function openEditor(uri: { toString(): string; query: string } = { toString: () => 'untitled:NuGet.nuget', query: 'context=solution&target=%2Frepo%2FApp.sln' }, active = true, waitForData = true): Promise<Editor> {
    let receive: (message: unknown) => Promise<void> = async () => { };
    let closed = () => { };
    // Each listener comes back as a disposable, as in VS Code: closing the editor disposes them
    const disposable = { dispose: () => undefined };
    const webview = { options: {}, html: '', postMessage: vi.fn(), onDidReceiveMessage: vi.fn((listener: (message: unknown) => Promise<void>) => { receive = listener; return disposable; }) };
    const panel = { webview, active, onDidDispose: vi.fn((listener: () => void) => { closed = listener; return disposable; }), onDidChangeViewState: vi.fn(() => disposable) };
    await provider.resolveCustomTextEditor({ uri } as any, panel as any, {} as any);
    if (waitForData) {
        await waitFor(() => expect(webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'nugetData' })));
    }
    return {
        webview, panel,
        send: message => receive(message),
        close: () => closed(),
        sent: type => webview.postMessage.mock.calls.map(([message]) => message).filter(message => !type || message.type === type),
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocked(handlers.getNuGetData).mockImplementation(async () => data('1.0.0'));
    mocked(NuGetV3Service.onLateSources).mockImplementation((listener: (packageId: string) => void) => { lateSources = listener; return () => undefined; });
    provider = new NuGetCustomEditorProvider({} as any, {} as any);
});
afterEach(() => {
    provider.dispose();
    vi.useRealTimers();
});

describe('NuGet manager messages', () => {
    it('hands each message to its handler with the editor\'s project or solution', async () => {
        const editor = await openEditor();
        const context = { type: 'solution', target: '/repo/App.sln' };
        const messages = {
            search: { type: 'searchPackages', payload: { query: 'serilog', includePrerelease: false } },
            sources: { type: 'addSource', payload: { name: 'x', url: 'https://x' } },
            consolidate: { type: 'getConsolidatePackages', payload: { includePrerelease: true } },
            install: { type: 'installPackage', payload: { package: { id: 'Serilog', version: '4.0.0' }, projects: ['/repo/App/App.csproj'], version: '4.0.0', includePrerelease: false } },
            uninstall: { type: 'uninstallPackage', payload: { package: { id: 'Serilog' }, projects: ['/repo/App/App.csproj'], includePrerelease: false } },
        };
        for (const message of Object.values(messages)) {
            await editor.send(message);
        }
        expect(handlers.handleSearchPackages).toHaveBeenCalledWith(messages.search, editor.webview);
        expect(handlers.handleSources).toHaveBeenCalledWith(messages.sources, editor.webview);
        expect(handlers.handleGetConsolidatePackages).toHaveBeenCalledWith(editor.webview, context, true);
        expect(handlers.handleInstallPackage).toHaveBeenCalledWith(messages.install, editor.webview, context, expect.objectContaining({ update: expect.any(Function) }));
        expect(handlers.handleUninstallPackage).toHaveBeenCalledWith(messages.uninstall, editor.webview, context, expect.objectContaining({ update: expect.any(Function) }));
    });

    it('fetches an icon or readme only for a package with a version', async () => {
        const editor = await openEditor();
        await editor.send({ type: 'getPackageIcon', payload: { packageId: 'Serilog', version: '4.0.0', source: 'nuget.org' } });
        await editor.send({ type: 'getPackageIcon', payload: { packageId: 'Serilog', version: '' } });
        await editor.send({ type: 'getPackageReadme', payload: { packageId: 'Serilog', version: '4.0.0' } });
        await editor.send({ type: 'getPackageReadme', payload: { packageId: '', version: '4.0.0' } });
        expect(handlers.getPackageIcon).toHaveBeenCalledTimes(1);
        expect(handlers.getPackageIcon).toHaveBeenCalledWith('Serilog', '4.0.0', editor.webview, 'nuget.org');
        expect(handlers.getPackageReadme).toHaveBeenCalledTimes(1);
        expect(handlers.getPackageReadme).toHaveBeenCalledWith('Serilog', '4.0.0', editor.webview, undefined);
    });

    it('Refresh forgets the cached feed answers, then sends the lists again with the prerelease choice', async () => {
        const editor = await openEditor();
        mocked(handlers.getNuGetData).mockImplementation(async () => data('2.0.0'));
        await editor.send({ type: 'refreshNuGet', payload: { includePrerelease: true } });
        expect(mocked(invalidateNuGetCaches).mock.invocationCallOrder[0]).toBeLessThan(mocked(handlers.getNuGetData).mock.invocationCallOrder[1]);
        expect(handlers.getNuGetData).toHaveBeenLastCalledWith({ type: 'solution', target: '/repo/App.sln' }, true, expect.objectContaining({ transitiveDetails: false }));
        expect(editor.sent('nugetData').pop().payload).toMatchObject({ installedPackages: [{ currentVersion: '2.0.0' }], sources: [{ name: 'nuget.org' }] });
    });

    it('sends the advisories read last time at once, then the new ones', async () => {
        const editor = await openEditor();
        const known = { Serilog: { vulnerable: true } };
        const fresh = { Serilog: { deprecated: true } };
        mocked(NuGetManagerService.getCachedAdvisories).mockReturnValue(known);
        mocked(NuGetManagerService.getAdvisories).mockResolvedValue(fresh);
        await editor.send({ type: 'getPackageAdvisories' });
        expect(editor.sent('packageAdvisories').map(message => message.payload.advisories)).toEqual([known, fresh]);
    });

    it('asked for the last read only (#211: with the lists of the project files), sends it and starts no new read', async () => {
        const editor = await openEditor();
        const known = { Serilog: { vulnerable: true } };
        mocked(NuGetManagerService.getCachedAdvisories).mockReturnValue(known);
        mocked(NuGetManagerService.getAdvisories).mockClear();
        await editor.send({ type: 'getPackageAdvisories', payload: { lastReadOnly: true } });
        expect(editor.sent('packageAdvisories').map(message => message.payload.advisories)).toEqual([known]);
        expect(NuGetManagerService.getAdvisories).not.toHaveBeenCalled();

        // Nothing read before: nothing is sent (an empty set would say the read is done)
        mocked(NuGetManagerService.getCachedAdvisories).mockReturnValue(undefined);
        editor.webview.postMessage.mockClear();
        await editor.send({ type: 'getPackageAdvisories', payload: { lastReadOnly: true } });
        expect(editor.sent('packageAdvisories')).toEqual([]);
        expect(NuGetManagerService.getAdvisories).not.toHaveBeenCalled();
    });

    it('keeps the advisories read last time when the feeds cannot be asked, and sends them once', async () => {
        const editor = await openEditor();
        const known = { Serilog: { vulnerable: true } };
        mocked(NuGetManagerService.getCachedAdvisories).mockReturnValue(known);
        mocked(NuGetManagerService.getAdvisories).mockRejectedValue(new Error('offline'));
        await editor.send({ type: 'getPackageAdvisories' });
        expect(editor.sent('packageAdvisories').map(message => message.payload.advisories)).toEqual([known]);

        // Nothing read before: an empty set, so the table stops waiting
        mocked(NuGetManagerService.getCachedAdvisories).mockReturnValue(undefined);
        editor.webview.postMessage.mockClear();
        await editor.send({ type: 'getPackageAdvisories' });
        expect(editor.sent('packageAdvisories').map(message => message.payload.advisories)).toEqual([{}]);
    });

    it('answers why a package is there with the paths from the project\'s dependency graphs', async () => {
        const editor = await openEditor();
        mocked(readPackageGraphs).mockReturnValue(['net8.0 graph', 'net10.0 graph']);
        mocked(dependencyPaths).mockImplementation((graph: string) => [{ graph }]);
        await editor.send({ type: 'getDependencyPaths', payload: { projectPath: '/repo/A/A.csproj', packageId: 'Newtonsoft.Json' } });
        expect(readPackageGraphs).toHaveBeenCalledWith('/repo/A/A.csproj');
        expect(editor.sent('dependencyPaths')).toEqual([{
            type: 'dependencyPaths',
            payload: { projectPath: '/repo/A/A.csproj', packageId: 'Newtonsoft.Json', paths: [{ graph: 'net8.0 graph' }, { graph: 'net10.0 graph' }] },
        }]);
    });

    it('tells the webview when handling a message failed, with the reason', async () => {
        const editor = await openEditor();
        mocked(handlers.handleSearchPackages).mockRejectedValueOnce(new Error('The feed is offline'));
        await editor.send({ type: 'searchPackages', payload: { query: 'x' } });
        mocked(handlers.handleSearchPackages).mockRejectedValueOnce('no Error object');
        await editor.send({ type: 'searchPackages', payload: { query: 'x' } });
        expect(editor.sent('error').map(message => message.payload.message)).toEqual(['The feed is offline', 'Unknown error']);
    });

    it('ignores a message it does not know', async () => {
        const editor = await openEditor();
        editor.webview.postMessage.mockClear();
        await editor.send({ type: 'somethingNew', payload: {} });
        expect(editor.sent()).toEqual([]);
    });

    it('sends no lists when they cannot be read, and lists without the Browse sources when only those fail', async () => {
        let fail: (error: Error) => void = () => { };
        mocked(handlers.getNuGetData).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
        const editor = await openEditor(undefined, true, false);
        fail(new Error('no solution'));
        // The next request (the script's) is served once the failed one is done; the failed one sent nothing
        mocked(NuGetManagerService.getEnabledSources).mockRejectedValueOnce(new Error('bad nuget.config'));
        await editor.send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(handlers.getNuGetData).toHaveBeenCalledTimes(2);
        expect(editor.sent('nugetData')).toHaveLength(1);
        expect(editor.sent('nugetData')[0].payload).toMatchObject({ installedPackages: [{ currentVersion: '1.0.0' }], sources: [] });
    });

    it('keeps the last lists of six managers: a seventh pushes out the oldest', async () => {
        const uriOf = (i: number) => ({ toString: () => `untitled:NuGet${i}.nuget`, query: `context=project&target=%2Frepo%2FP${i}.csproj` });
        for (let i = 0; i < 7; i++) {
            (await openEditor(uriOf(i))).close();
        }
        // Opened again: the newest six show their old lists at once, the oldest has none
        for (const [i, stale] of [[1, true], [6, true], [0, false]] as const) {
            let finish: () => void = () => { };
            mocked(handlers.getNuGetData).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(data('2.0.0')); }));
            let receive: (message: unknown) => Promise<void> = async () => { };
            const webview = { options: {}, html: '', postMessage: vi.fn(), onDidReceiveMessage: vi.fn((listener: (message: unknown) => Promise<void>) => { receive = listener; }) };
            await provider.resolveCustomTextEditor({ uri: uriOf(i) } as any, { webview, active: true, onDidDispose: vi.fn(), onDidChangeViewState: vi.fn() } as any, {} as any);
            const asked = receive({ type: 'getNuGetData', payload: { includePrerelease: false } });
            const staleSent = () => webview.postMessage.mock.calls.some(([message]) => message.type === 'nugetData' && message.payload.stale);
            if (stale) {
                await waitFor(() => expect(staleSent()).toBe(true));
            }
            finish();
            await asked;
            expect(staleSent()).toBe(stale);
        }
    });
});

// Opening the manager on a restored solution waited for the feeds' details of every transitive package (~100: 16-20 s with an empty
// cache, 30-90 s on a busy machine) with "Initializing..." and no Consolidate tab: the lists go out first, the details follow
describe("the transitive packages' details", () => {
    const bare = { id: 'Deep.Dep', currentVersion: '2.0.0' };
    const detailed = { ...bare, description: 'from the feed' };
    let pending: ((packages: unknown[]) => void)[];

    beforeEach(() => {
        pending = [];
        mocked(handlers.getNuGetData).mockImplementation(async () => ({ ...data('1.0.0'), transitivePackages: [bare] }));
        mocked(NuGetManagerService.transitiveDetails).mockImplementation(() => new Promise(resolve => pending.push(resolve)));
        mocked(NuGetManagerService.advisoryReadSettled).mockImplementation(async () => undefined);
    });

    it('the lists go out without waiting for them; they follow as transitiveDetails', async () => {
        const editor = await openEditor();
        expect(handlers.getNuGetData).toHaveBeenCalledWith({ type: 'solution', target: '/repo/App.sln' }, false, expect.objectContaining({ transitiveDetails: false }));
        expect(editor.sent('nugetData')[0].payload.transitivePackages).toEqual([bare]);
        await waitFor(() => expect(pending).toHaveLength(1));
        expect(NuGetManagerService.transitiveDetails).toHaveBeenCalledWith([bare]);
        expect(editor.sent('transitiveDetails')).toEqual([]);
        pending[0]([detailed]);
        await waitFor(() => expect(editor.sent('transitiveDetails')).toEqual([{ type: 'transitiveDetails', payload: { packages: [detailed] } }]));
    });

    it('a manager opened again shows the lists of the last time with the details', async () => {
        const first = await openEditor();
        await waitFor(() => expect(pending).toHaveLength(1));
        pending[0]([detailed]);
        await waitFor(() => expect(first.sent('transitiveDetails')).toHaveLength(1));
        first.close();
        mocked(handlers.getNuGetData).mockImplementation(() => new Promise(() => undefined));
        const second = await openEditor(undefined, true, false);
        // Its own lists never come here: the old ones are what it shows
        void second.send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        await waitFor(() => expect(second.sent('nugetData')[0]?.payload).toEqual(expect.objectContaining({ stale: true, transitivePackages: [detailed] })));
    });

    it('not after newer lists went out (they bring their own)', async () => {
        const editor = await openEditor();
        await waitFor(() => expect(pending).toHaveLength(1));
        await editor.send({ type: 'refreshNuGet', payload: { includePrerelease: false } });
        await waitFor(() => expect(pending).toHaveLength(2));
        pending[0]([{ ...bare, description: 'old' }]);
        pending[1]([detailed]);
        await waitFor(() => expect(editor.sent('transitiveDetails')).toEqual([{ type: 'transitiveDetails', payload: { packages: [detailed] } }]));
    });

    // The ~100 lookups ran beside `dotnet list package --vulnerable/--deprecated` (the feeds again): the labels come first
    it('are looked up after the read of the vulnerabilities and deprecations of this manager', async () => {
        let advisoriesRead: () => void = () => undefined;
        mocked(NuGetManagerService.advisoryReadSettled).mockImplementation(() => new Promise<void>(resolve => { advisoriesRead = resolve; }));
        const editor = await openEditor();
        expect(editor.sent('nugetData')).toHaveLength(1);
        await waitFor(() => expect(NuGetManagerService.advisoryReadSettled).toHaveBeenCalledWith({ type: 'solution', target: '/repo/App.sln' }));
        expect(NuGetManagerService.transitiveDetails).not.toHaveBeenCalled();
        advisoriesRead();
        await waitFor(() => expect(pending).toHaveLength(1));
        pending[0]([detailed]);
        await waitFor(() => expect(editor.sent('transitiveDetails')).toHaveLength(1));
    });

    it('newer lists while waiting for the advisories: only theirs are looked up', async () => {
        const reads: (() => void)[] = [];
        mocked(NuGetManagerService.advisoryReadSettled).mockImplementation(() => new Promise<void>(resolve => { reads.push(resolve); }));
        const editor = await openEditor();
        await waitFor(() => expect(reads).toHaveLength(1));
        await editor.send({ type: 'refreshNuGet', payload: { includePrerelease: false } });
        await waitFor(() => expect(reads).toHaveLength(2));
        reads.forEach(read => read());
        await waitFor(() => expect(pending).toHaveLength(1));
        pending[0]([detailed]);
        await waitFor(() => expect(editor.sent('transitiveDetails')).toHaveLength(1));
        expect(NuGetManagerService.transitiveDetails).toHaveBeenCalledTimes(1);
    });

    it('nothing to look up: no transitiveDetails', async () => {
        mocked(handlers.getNuGetData).mockImplementation(async () => data('1.0.0'));
        const editor = await openEditor();
        await editor.send({ type: 'refreshNuGet', payload: { includePrerelease: false } });
        expect(NuGetManagerService.transitiveDetails).not.toHaveBeenCalled();
        expect(editor.sent('transitiveDetails')).toEqual([]);
    });
});

describe('versions from feeds that answer late', () => {
    it('sends the open managers the sources and versions of the late packages, once per burst', async () => {
        vi.useFakeTimers();
        const first = await openEditor();
        const second = await openEditor({ toString: () => 'untitled:Other.nuget', query: 'context=project&target=%2Frepo%2FA%2FA.csproj' });
        mocked(PackageBrowseService.getPackageDetails).mockImplementation(async (id: string) => ({
            'Serilog': { sourceNames: ['nuget.org', 'company'], sourceVersions: { company: ['4.1.0'] } },
            'Unknown': null,
            'NoSources': { versions: ['1.0.0'] },
        } as Record<string, unknown>)[id] ?? Promise.reject(new Error('offline')));

        for (const id of ['Serilog', 'Unknown', 'NoSources', 'Broken']) {
            lateSources(id);
        }
        vi.advanceTimersByTime(299);
        expect(PackageBrowseService.getPackageDetails).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        vi.useRealTimers();

        const expected = { type: 'packageSourceVersions', payload: { packages: [{ id: 'Serilog', sourceNames: ['nuget.org', 'company'], sourceVersions: { company: ['4.1.0'] } }] } };
        await waitFor(() => expect(first.sent('packageSourceVersions')).toEqual([expected]));
        await waitFor(() => expect(second.sent('packageSourceVersions')).toEqual([expected]));
        expect(PackageBrowseService.getPackageDetails).toHaveBeenCalledTimes(4);
    });

    it('does not even look when no manager is open', async () => {
        vi.useFakeTimers();
        lateSources('Serilog');
        vi.advanceTimersByTime(1000);
        expect(PackageBrowseService.getPackageDetails).not.toHaveBeenCalled();
    });
});

describe('Block Updates', () => {
    it('does nothing without a package, or when no manager is in front of several', async () => {
        await NuGetCustomEditorProvider.setUpdatesBlocked(undefined, true);
        await openEditor(undefined, false);
        await openEditor({ toString: () => 'untitled:Other.nuget', query: 'context=project&target=%2Frepo%2FA%2FA.csproj' }, false);
        await NuGetCustomEditorProvider.setUpdatesBlocked({ nugetPackageId: 'Serilog' }, true);
        expect(setUpdatesBlocked).not.toHaveBeenCalled();
    });

    it('blocks in the project of a project\'s manager; cancelled, it says nothing and keeps the lists', async () => {
        const editor = await openEditor({ toString: () => 'untitled:A.nuget', query: 'context=project&target=%2Frepo%2FA%2FA.csproj' });
        editor.webview.postMessage.mockClear();
        mocked(setUpdatesBlocked).mockResolvedValueOnce({ cancelled: true, results: [] });
        await NuGetCustomEditorProvider.setUpdatesBlocked({ nugetPackageId: 'Serilog' }, true);
        expect(setUpdatesBlocked).toHaveBeenCalledWith('Serilog', ['/repo/A/A.csproj'], true);
        expect(vscode.window.withProgress).toHaveBeenCalledWith({ location: 15, title: 'Blocking updates of Serilog...' }, expect.any(Function));
        expect(showErrorMessage).not.toHaveBeenCalled();
        expect(editor.sent('nugetData')).toEqual([]);
    });

    it('says why when the change fails, and shows the lists again', async () => {
        const editor = await openEditor();
        editor.webview.postMessage.mockClear();
        mocked(setUpdatesBlocked).mockRejectedValueOnce(new Error('Directory.Packages.props is read-only'));
        await NuGetCustomEditorProvider.setUpdatesBlocked({ nugetPackageId: 'Serilog' }, false);
        expect(vscode.window.withProgress).toHaveBeenCalledWith({ location: 15, title: 'Allowing updates of Serilog...' }, expect.any(Function));
        expect(showErrorMessage).toHaveBeenCalledWith('Could not change the updates of Serilog: Directory.Packages.props is read-only');
        expect(editor.sent('nugetData')).toHaveLength(1);
    });
});

describe('opening a manager', () => {
    /** VS Code's openWith: opens the manager on the URI unless one is open on it */
    function openWithOpens(open: Map<string, Editor>) {
        executeCommand.mockImplementation(async (_command: string, uri: { toString(): string; query: string }) => {
            if (!open.has(uri.toString())) {
                open.set(uri.toString(), await openEditor(uri));
            }
        });
    }

    it('opens a project\'s manager in the NuGet editor, named after the project', async () => {
        await NuGetCustomEditorProvider.openNuGetManager('/repo/App/App.csproj');
        expect(handlers.ensureActiveSolution).toHaveBeenCalled();
        const [command, uri, viewType] = executeCommand.mock.calls[0];
        expect([command, uri.scheme, uri.path, viewType]).toEqual(['vscode.openWith', 'untitled', 'NuGet Package Manager - App.nuget', 'shinobi.nugetPackageManager']);
        expect(new URLSearchParams(uri.query).get('target')).toBe('/repo/App/App.csproj');
    });

    it('names the tab in VS Code\'s language, the .nuget that picks the editor kept', async () => {
        mockTranslations.set('NuGet Package Manager - {0}', 'NuGet-Paket-Manager - {0}');
        mockTranslations.set('NuGet Package Manager - {0} Solution', 'NuGet-Paket-Manager - Projektmappe {0}');
        mockTranslations.set('NuGet Package Manager - Solution', 'NuGet-Paket-Manager - Projektmappe');
        mockTranslations.set('NuGet Package Manager', 'NuGet-Paket-Manager');
        try {
            await NuGetCustomEditorProvider.openNuGetManager('/repo/App/App.csproj');
            await NuGetCustomEditorProvider.openNuGetManagerForSolution('/repo/Shop.slnx');
            await NuGetCustomEditorProvider.openNuGetManagerForSolution();
            await NuGetCustomEditorProvider.openNuGetManager();
        } finally {
            mockTranslations.clear();
        }
        expect(executeCommand.mock.calls.map(([, uri]) => uri.path)).toEqual([
            'NuGet-Paket-Manager - App.nuget',
            'NuGet-Paket-Manager - Projektmappe Shop.nuget',
            'NuGet-Paket-Manager - Projektmappe.nuget',
            'NuGet-Paket-Manager.nuget',
        ]);
    });

    it('opens the solution\'s manager, named after the solution, or a plain one without a path', async () => {
        await NuGetCustomEditorProvider.openNuGetManagerForSolution('/repo/Shop.slnx');
        await NuGetCustomEditorProvider.openNuGetManagerForSolution();
        await NuGetCustomEditorProvider.openNuGetManager();
        expect(executeCommand.mock.calls.map(([, uri]) => [uri.path, new URLSearchParams(uri.query).get('context')])).toEqual([
            ['NuGet Package Manager - Shop Solution.nuget', 'solution'],
            ['NuGet Package Manager - Solution.nuget', 'solution'],
            ['NuGet Package Manager.nuget', 'project'],
        ]);
    });

    it('a new manager opened at a package shows it once its script asks for the data', async () => {
        const open = new Map<string, Editor>();
        openWithOpens(open);
        await NuGetCustomEditorProvider.openNuGetManager('/repo/App/App.csproj', { packageId: 'Serilog' });
        const editor = [...open.values()][0];
        expect(editor.sent('nugetOpenAt')).toEqual([]);

        await editor.send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(editor.sent('nugetOpenAt')).toEqual([{ type: 'nugetOpenAt', payload: { packageId: 'Serilog' } }]);
        // Once
        await editor.send({ type: 'getNuGetData', payload: { includePrerelease: false } });
        expect(editor.sent('nugetOpenAt')).toHaveLength(1);
    });

    it('a manager that is open already goes to the package at once', async () => {
        const open = new Map<string, Editor>();
        openWithOpens(open);
        await NuGetCustomEditorProvider.openNuGetManagerForSolution('/repo/Shop.sln');
        const editor = [...open.values()][0];
        await NuGetCustomEditorProvider.openNuGetManagerForSolution('/repo/Shop.sln', { packageId: 'Serilog' });
        expect(editor.sent('nugetOpenAt')).toEqual([{ type: 'nugetOpenAt', payload: { packageId: 'Serilog' } }]);

        await NuGetCustomEditorProvider.openNuGetManager('/repo/App/App.csproj');
        const project = [...open.values()][1];
        await NuGetCustomEditorProvider.openNuGetManager('/repo/App/App.csproj', { packageId: 'Polly' });
        expect(project.sent('nugetOpenAt')).toEqual([{ type: 'nugetOpenAt', payload: { packageId: 'Polly' } }]);
    });

    it('says why a manager could not be opened', async () => {
        mocked(handlers.ensureActiveSolution).mockRejectedValueOnce(new Error('No solution is open'));
        await NuGetCustomEditorProvider.openNuGetManager('/repo/App/App.csproj');
        executeCommand.mockRejectedValueOnce(new Error('No editor for shinobi.nugetPackageManager'));
        await NuGetCustomEditorProvider.openNuGetManagerForSolution('/repo/Shop.sln');
        expect(showErrorMessage.mock.calls).toEqual([
            ['Error opening NuGet Package Manager: No solution is open'],
            ['Error opening NuGet Package Manager for Solution: No editor for shinobi.nugetPackageManager'],
        ]);
    });
});
