// The NuGet manager's state as a pure reducer (1.9, finding #27 of the architecture review): each host message and each
// user action is a state change that can be tested without rendering the app
import { initialNuGetState, nugetReducer, NuGetAction, NuGetState, enhanceWithInstalledInfo } from '../../../../webview/nuget-view/nugetState';
import { LocalNuGetPackage } from '../../../../types/nuget';
import { NuGetUiCmd } from '../../../../types/nugetManager';

const pkg = (id: string, extra: Partial<LocalNuGetPackage> = {}): LocalNuGetPackage & { version: string } =>
    ({ id, currentVersion: '1.0.0', version: '1.0.0', versions: ['1.0.0'], ...extra } as LocalNuGetPackage & { version: string });

const host = (message: NuGetUiCmd): NuGetAction => ({ type: 'host', message });
const run = (state: NuGetState, ...actions: NuGetAction[]) => actions.reduce(nugetReducer, state);
const start = (patch: Partial<NuGetState> = {}): NuGetState => ({ ...initialNuGetState(false), ...patch });

describe('initialNuGetState', () => {
    it('starts on Installed, initializing, with the prerelease choice of the setting', () => {
        const state = initialNuGetState(true);
        expect(state.activeTab).toBe('installed');
        expect(state.initializing).toBe(true);
        expect(state.includePrerelease).toBe(true);
        expect(state.selectedPackage).toBeNull();
        expect(state.selectedIndex).toBe(-1);
    });
});

describe('nugetReducer: host messages', () => {
    it('nugetData: the lists come, initializing ends, the first installed package is selected on Installed', () => {
        const state = run(start(), host({ type: 'nugetData', payload: { installedPackages: [pkg('A'), pkg('B')], projects: [] } }));
        expect(state.data.installedPackages?.map(p => p.id)).toEqual(['A', 'B']);
        expect(state.initializing).toBe(false);
        expect(state.stale).toBe(false);
        expect(state.freshData).toBe(true);
        expect(state.selectedPackage?.id).toBe('A');
    });

    it('nugetData of the last time (stale): shown but still initializing, not fresh', () => {
        const state = run(start(), host({ type: 'nugetData', payload: { installedPackages: [pkg('A')], stale: true } }));
        expect(state.initializing).toBe(true);
        expect(state.stale).toBe(true);
        expect(state.freshData).toBe(false);
    });

    it('nugetData of the project files while the feeds are asked (#199): usable at once, but Updates is not complete yet', () => {
        const half = run(start(), host({ type: 'nugetData', payload: { installedPackages: [pkg('A')], updatesAvailable: [], feedsPending: 2 } }));
        expect(half.initializing).toBe(false);
        expect(half.freshData).toBe(false);
        expect(half.data.feedsPending).toBe(2);
        expect(half.selectedPackage?.id).toBe('A');

        const complete = run(half, host({ type: 'nugetData', payload: { installedPackages: [pkg('A')], updatesAvailable: [] } }));
        expect(complete.freshData).toBe(true);
        expect(complete.data.feedsPending).toBeUndefined();
    });

    it('an install, update, uninstall or consolidation runs until its end comes (#198: the manager offers Cancel meanwhile)', () => {
        for (const [started, end] of [
            [{ type: 'operationStarted' }, { type: 'installComplete', payload: { success: false, packageId: 'A' } }],
            [{ type: 'operationStarted' }, { type: 'uninstallComplete', payload: { success: false, packageId: 'A' } }],
            [{ type: 'operationStarted' }, { type: 'bulkUpdateComplete', payload: { success: false } }],
            [{ type: 'bulkConsolidateStarted', packageIds: ['A'] }, { type: 'bulkConsolidateComplete', payload: { success: false } }],
            [{ type: 'operationStarted' }, { type: 'error', payload: { message: 'no' } }],
        ] as const) {
            const running = run(start(), started as never);
            expect(running.operationRunning).toBe(true);
            expect(run(running, host(end as never)).operationRunning).toBe(false);
        }
        // A cancelled one is announced as cancelled, not as failed
        const cancelled = run(start(), { type: 'operationStarted', announce: '' } as never, host({ type: 'installComplete', payload: { success: false, packageId: 'A', cancelled: true } }));
        expect(cancelled.announcement).toBe('Installing A was cancelled; the project files are as they were.');
                // A search is no operation to cancel
        expect(run(start(), { type: 'searchStarted', requestId: 1 }).operationRunning).toBe(false);
    });

    it('nugetData on another tab selects nothing', () => {
        const state = run(start({ activeTab: 'updates' }), host({ type: 'nugetData', payload: { installedPackages: [pkg('A')] } }));
        expect(state.selectedPackage).toBeNull();
    });

    it('nugetData keeps the selection with the fresh package, and keeps it when the package is not in the new lists', () => {
        const selected = start({ selectedPackage: pkg('B') });
        expect(run(selected, host({ type: 'nugetData', payload: { installedPackages: [pkg('A'), pkg('B', { currentVersion: '2.0.0' })] } })).selectedPackage?.currentVersion).toBe('2.0.0');
        expect(run(selected, host({ type: 'nugetData', payload: { installedPackages: [pkg('A')] } })).selectedPackage?.id).toBe('B');
    });

    it('nugetData without search results or consolidate list keeps the shown ones, and the ticks of packages still listed', () => {
        const before = start({
            data: { searchResults: [pkg('S')], updatesAvailable: [pkg('U', { selected: true }), pkg('V', { selected: true })], consolidatePackages: [pkg('C', { selected: true })], sources: [{ name: 'feed' }] },
        });
        const state = run(before, host({ type: 'nugetData', payload: { searchResults: [], updatesAvailable: [pkg('U')], consolidatePackages: [] } }));
        expect(state.data.searchResults?.map(p => p.id)).toEqual(['S']);
        expect(state.data.updatesAvailable).toEqual([pkg('U', { selected: true })]);
        expect(state.data.consolidatePackages?.[0].selected).toBe(true);
        expect(state.data.sources).toEqual([{ name: 'feed' }]);
    });

    it('a tick stays while the package is only missing from an in-between list (the project files\' lists, feeds still asked), as in Visual Studio', () => {
        const ticked = start({ freshData: true, data: { updatesAvailable: [pkg('A', { selected: true }), pkg('B', { selected: true }), pkg('C')] } });
        // An unasked refresh: first the lists of the project files (no updates known yet), then the complete ones
        const between = run(ticked, host({ type: 'nugetData', payload: { updatesAvailable: [], feedsPending: 2 } }));
        const complete = run(between, host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A'), pkg('B'), pkg('C')] } }));
        expect(complete.data.updatesAvailable?.filter(p => p.selected).map(p => p.id)).toEqual(['A', 'B']);
    });

    it('a tick stays while the package is only missing from the lists of the last time (stale), or from an in-between list that has the other', () => {
        const ticked = start({ freshData: true, data: { updatesAvailable: [pkg('A', { selected: true }), pkg('B', { selected: true })] } });
        const state = run(ticked,
            host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A')], stale: true } }),
            host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A')], feedsPending: 1 } }),
            host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A'), pkg('B')] } }));
        expect(state.data.updatesAvailable?.filter(p => p.selected).map(p => p.id)).toEqual(['A', 'B']);
    });

    it('a tick goes when a complete list no longer has the package (it left for good), and does not come back later', () => {
        const ticked = start({ freshData: true, data: { updatesAvailable: [pkg('A', { selected: true }), pkg('B', { selected: true })] } });
        const gone = run(ticked, host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A')] } }));
        expect(gone.data.updatesAvailable?.filter(p => p.selected).map(p => p.id)).toEqual(['A']);
        const back = run(gone, host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A'), pkg('B')] } }));
        expect(back.data.updatesAvailable?.filter(p => p.selected).map(p => p.id)).toEqual(['A']);
    });

    it('a tick held over an in-between list is not brought back after the update that cleared the ticks', () => {
        const ticked = start({ freshData: true, data: { updatesAvailable: [pkg('A', { selected: true })] } });
        const state = run(ticked,
            host({ type: 'nugetData', payload: { updatesAvailable: [], feedsPending: 1 } }),
            host({ type: 'bulkUpdateComplete', payload: { success: true } }),
            host({ type: 'nugetData', payload: { updatesAvailable: [pkg('A')] } }));
        expect(state.data.updatesAvailable?.[0].selected).toBeFalsy();
    });

    it('nugetData joins the feeds that answered late into the new lists', () => {
        const late = { id: 'A', sourceNames: ['feed', 'company'], sourceVersions: { company: ['9.0.0'] } };
        const state = run(start(),
            host({ type: 'packageSourceVersions', payload: { packages: [late] } }),
            host({ type: 'nugetData', payload: { installedPackages: [pkg('A', { sourceNames: ['feed'], sourceVersions: { feed: ['1.0.0'] } })] } }));
        expect(state.data.installedPackages?.[0].sourceNames).toEqual(['feed', 'company']);
    });

    it('searchResults: the answer of the last search is shown, an older one is dropped', () => {
        const searching = run(start(), { type: 'searchStarted', requestId: 2 });
        expect(searching.loading).toBe(true);
        expect(run(searching, host({ type: 'searchResults', payload: { searchResults: [pkg('Old')], requestId: 1 } }))).toBe(searching);
        const answered = run(searching, host({ type: 'searchResults', payload: { searchResults: [pkg('New')], requestId: 2 } }));
        expect(answered.data.searchResults?.map(p => p.id)).toEqual(['New']);
        expect(answered.loading).toBe(false);
        expect(answered.hasSearched).toBe(true);
        expect(answered.errorMessage).toBeNull();
    });

    it('searchResults with an error says why', () => {
        const state = run(start(), { type: 'searchStarted', requestId: 1 }, host({ type: 'searchResults', payload: { searchResults: [], error: 'offline', requestId: 1 } }));
        expect(state.errorMessage).toBe('Search failed: offline');
    });

    it('error: nothing waits any more, and the message is shown', () => {
        const state = run(start({ loading: true, consolidateLoading: true }), host({ type: 'error', payload: { message: 'broken' } }));
        expect(state).toMatchObject({ loading: false, consolidateLoading: false, initializing: false, errorMessage: 'broken' });
    });

    it('packageSources: the Sources tab and the enabled ones in the Browse dropdown', () => {
        const state = run(start(), host({ type: 'packageSources', payload: { sources: [{ name: 'a', url: 'u', enabled: true }, { name: 'b', url: 'v', enabled: false }], error: 'nope' } }));
        expect(state.managedSources?.map(s => s.name)).toEqual(['a', 'b']);
        expect(state.sourcesError).toBe('nope');
        expect(state.data.sources).toEqual([{ name: 'a' }]);
    });

    it('packageAdvisories', () => {
        const advisories = { A: { '1.0.0': { vulnerabilities: [] } } } as any;
        expect(run(start(), host({ type: 'packageAdvisories', payload: { advisories } })).advisories).toBe(advisories);
    });

    it('packageSourceVersions: the lists and the selected package get the late feed', () => {
        const late = { id: 'a', sourceNames: ['feed', 'company'], sourceVersions: { company: ['9.0.0'] } };
        const own = { sourceNames: ['feed'], sourceVersions: { feed: ['1.0.0'] } };
        const state = run(start({ data: { installedPackages: [pkg('A', own)] }, selectedPackage: pkg('A', own) }),
            host({ type: 'packageSourceVersions', payload: { packages: [late] } }));
        expect(state.data.installedPackages?.[0].sourceNames).toEqual(['feed', 'company']);
        expect(state.selectedPackage?.sourceNames).toEqual(['feed', 'company']);
        expect(state.lateSources.get('a')).toBe(late);
    });

    it('nugetData without the transitive packages\' details ends initializing (Consolidate shows); transitiveDetails adds them', () => {
        // The lists come before the feeds gave the details of ~100 transitive packages (16-20 s, "Initializing..." all that time)
        const bare = { id: 'Deep.Dep', currentVersion: '2.0.0' } as LocalNuGetPackage;
        let state = run(start(), host({ type: 'nugetData', payload: { installedPackages: [pkg('A')], transitivePackages: [bare], projects: [{ name: 'A' }, { name: 'B' }] as never } }));
        expect(state.initializing).toBe(false);
        expect(state.data.projects).toHaveLength(2);
        state = run({ ...state, selectedPackage: bare, lateSources: new Map([['deep.dep', { id: 'deep.dep', sourceNames: ['nuget.org', 'company'], sourceVersions: { company: ['2.0.0'] } }]]) },
            host({ type: 'transitiveDetails', payload: { packages: [{ ...bare, description: 'from the feed', authors: ['Me'], sourceNames: ['nuget.org'], sourceVersions: { 'nuget.org': ['2.0.0'] } }, { id: 'Gone', currentVersion: '1.0.0' } as LocalNuGetPackage] } }));
        expect(state.data.transitivePackages).toEqual([expect.objectContaining({ id: 'Deep.Dep', description: 'from the feed', authors: ['Me'], sourceNames: ['nuget.org', 'company'] })]);
        expect(state.selectedPackage).toEqual(expect.objectContaining({ id: 'Deep.Dep', description: 'from the feed' }));
        expect(state.data.installedPackages?.map(p => p.id)).toEqual(['A']);
    });

    it('transitiveDetails leaves a selected package that is not transitive alone', () => {
        const state = run(start({ data: { transitivePackages: [pkg('T')] }, selectedPackage: pkg('A') }),
            host({ type: 'transitiveDetails', payload: { packages: [pkg('T', { description: 'd' }), pkg('A', { description: 'other' })] } }));
        expect(state.selectedPackage).toEqual(pkg('A'));
        expect(state.data.transitivePackages?.[0].description).toBe('d');
    });

    it('packageIcon and packageReadme: by lower-case id; a package without an icon is not asked again', () => {
        let state = run(start(), host({ type: 'packageIcon', payload: { packageId: 'Serilog', version: '1', iconUri: 'icon://s' } }));
        expect(state.packageIcons.get('serilog')).toBe('icon://s');
        state = run(state, host({ type: 'packageIcon', payload: { packageId: 'None', version: '1', iconUri: null } }));
        expect(state.failedIcons.has('none')).toBe(true);
        state = run(state, host({ type: 'packageReadme', payload: { packageId: 'Serilog', version: '1', readmeUrl: 'https://r' } }));
        expect(state.packageReadmes.get('serilog')).toBe('https://r');
        expect(run(state, host({ type: 'packageReadme', payload: { packageId: 'X', version: '1', readmeUrl: null } }))).toBe(state);
    });

    it('installComplete and uninstallComplete end the loading state', () => {
        expect(run(start({ loading: true }), host({ type: 'installComplete', payload: { success: true, packageId: 'A' } })).loading).toBe(false);
        expect(run(start({ loading: true }), host({ type: 'uninstallComplete', payload: { success: false, packageId: 'A' } })).loading).toBe(false);
    });

    it('bulkUpdateComplete unticks the updates after success only', () => {
        const ticked = start({ loading: true, data: { updatesAvailable: [pkg('U', { selected: true })] } });
        expect(run(ticked, host({ type: 'bulkUpdateComplete', payload: { success: true } })).data.updatesAvailable?.[0].selected).toBe(false);
        const failed = run(ticked, host({ type: 'bulkUpdateComplete', payload: { success: false } }));
        expect(failed.loading).toBe(false);
        expect(failed.data.updatesAvailable?.[0].selected).toBe(true);
    });

    it('bulkConsolidateComplete unticks what it consolidated, not a package ticked since, and has the list read again', () => {
        const state = run(start({ consolidateLoaded: true, data: { consolidatePackages: [pkg('A', { selected: true }), pkg('B', { selected: true })] } }),
            { type: 'bulkConsolidateStarted', packageIds: ['A'], announce: 'Consolidating the packages...' },
            host({ type: 'bulkConsolidateComplete', payload: { success: true } }));
        expect(state.data.consolidatePackages?.map(p => [p.id, p.selected])).toEqual([['A', false], ['B', true]]);
        expect(state.consolidateLoaded).toBe(false);
        expect(state.loading).toBe(false);
    });

    // #216: an edit outside the manager (dotnet add in a terminal) is read again by the host, which sends the lists without the
    // Consolidate list: the shown one is from before, so the tab asks again (open now, or when it is next opened)
    it('a refresh from the host marks a loaded Consolidate list stale, and keeps showing it meanwhile (#216)', () => {
        const state = run(start({ consolidateLoaded: true, data: { consolidatePackages: [pkg('A', { selected: true })] } }),
            host({ type: 'nugetData', payload: { updatesAvailable: [] } }));
        expect(state.consolidateLoaded).toBe(false);
        expect(state.data.consolidatePackages?.map(p => [p.id, p.selected])).toEqual([['A', true]]);
    });

    it('the last time\'s lists (stale) do not mark the Consolidate list stale (#216)', () => {
        const state = run(start({ consolidateLoaded: true }), host({ type: 'nugetData', payload: { stale: true, updatesAvailable: [] } as never }));
        expect(state.consolidateLoaded).toBe(true);
    });

    it('a refresh while the Consolidate list is being read: its answer may be from before, so it is asked once more, not in a loop (#216)', () => {
        let state = run(start({ consolidateLoading: true }), host({ type: 'nugetData', payload: { updatesAvailable: [] } }));
        expect(state.consolidateLoading).toBe(true);
        state = run(state, host({ type: 'consolidatePackages', payload: { consolidatePackages: [pkg('A')] } }));
        expect(state).toMatchObject({ consolidateLoading: false, consolidateLoaded: false });
        expect(state.data.consolidatePackages?.map(p => p.id)).toEqual(['A']);
        // the second answer, with no refresh between: loaded
        state = run(state, { type: 'consolidateRequested' }, host({ type: 'consolidatePackages', payload: { consolidatePackages: [pkg('A'), pkg('B')] } }));
        expect(state).toMatchObject({ consolidateLoading: false, consolidateLoaded: true });
    });

    it('consolidatePackages: the list with the ticks kept, loaded', () => {
        const state = run(start({ consolidateLoading: true, data: { consolidatePackages: [pkg('A', { selected: true })] } }),
            host({ type: 'consolidatePackages', payload: { consolidatePackages: [pkg('A'), pkg('B')] } }));
        expect(state.data.consolidatePackages?.map(p => [p.id, !!p.selected])).toEqual([['A', true], ['B', false]]);
        expect(state.consolidateLoading).toBe(false);
        expect(state.consolidateLoaded).toBe(true);
    });

    it('nugetOpenAt is kept until it is done', () => {
        const state = run(start(), host({ type: 'nugetOpenAt', payload: { packageId: 'A' } }));
        expect(state.openAt).toEqual({ packageId: 'A' });
        expect(run(state, { type: 'openAtDone' }).openAt).toBeNull();
    });

    it('a message the manager does not handle changes nothing', () => {
        const state = start();
        expect(run(state, host({ type: 'dependencyPaths', payload: { projectPath: 'p', packageId: 'A', paths: [] } }))).toBe(state);
    });
});

describe('nugetReducer: what the user does', () => {
    it('refresh: the late feeds are forgotten, the message goes, Consolidate is read again', () => {
        const state = run(start({ errorMessage: 'x', consolidateLoaded: true, lateSources: new Map([['a', { id: 'a', sourceNames: [], sourceVersions: {} }]]) }), { type: 'refreshRequested' });
        expect(state.lateSources.size).toBe(0);
        expect(state.errorMessage).toBeNull();
        expect(state.consolidateLoaded).toBe(false);
    });

    it('ticks: one package, and all of the shown ones of a list', () => {
        let state = start({ data: { updatesAvailable: [pkg('A'), pkg('B'), pkg('C')], consolidatePackages: [pkg('X')] } });
        state = run(state, { type: 'packageTicked', list: 'updatesAvailable', packageId: 'B', checked: true });
        expect(state.data.updatesAvailable?.map(p => !!p.selected)).toEqual([false, true, false]);
        state = run(state, { type: 'allTicked', list: 'updatesAvailable', packageIds: ['A', 'C'], checked: true });
        expect(state.data.updatesAvailable?.map(p => !!p.selected)).toEqual([true, true, true]);
        state = run(state, { type: 'packageTicked', list: 'consolidatePackages', packageId: 'X', checked: true });
        expect(state.data.consolidatePackages?.[0].selected).toBe(true);
    });

    it('selection: a package with its row, cleared, and the projects and version chosen for it', () => {
        let state = run(start(), { type: 'packageSelected', package: pkg('A'), index: 3 });
        expect(state.selectedPackage?.id).toBe('A');
        expect(state.selectedIndex).toBe(3);
        state = run(state, { type: 'projectsSelected', projects: new Set(['p']) }, { type: 'versionChosen', version: '2.0.0' });
        expect(state.selectedProjects).toEqual(new Set(['p']));
        expect(state.selectedVersion).toBe('2.0.0');
        state = run(state, { type: 'projectChoiceReset' });
        expect(state.selectedProjects.size).toBe(0);
        expect(state.selectedVersion).toBe('');
        state = run(state, { type: 'selectionCleared' });
        expect(state.selectedPackage).toBeNull();
        expect(state.selectedIndex).toBe(-1);
    });

    it('icons and READMEs asked for are remembered', () => {
        const state = run(start(), { type: 'iconRequested', key: 'a' }, { type: 'readmeRequested', key: 'b' });
        expect(state.requestedIcons.has('a')).toBe(true);
        expect(state.requestedReadmes.has('b')).toBe(true);
    });

    it('the simple choices', () => {
        const state = run(start(),
            { type: 'tabChanged', tab: 'browse' },
            { type: 'searchTermChanged', searchTerm: 'seri' },
            { type: 'filterTermChanged', filterTerm: 'f' },
            { type: 'searchSourceChosen', source: 'feed' },
            { type: 'listSourceChosen', source: 'company' },
            { type: 'prereleaseChanged', includePrerelease: true },
            { type: 'advisoryFilterChanged', filter: { vulnerable: true } },
            { type: 'transitiveToggled' },
            { type: 'operationStarted', announce: 'Installing Serilog...' },
            { type: 'consolidateRequested' },
            { type: 'errorDismissed' });
        expect(state).toMatchObject({
            activeTab: 'browse', searchTerm: 'seri', filterTerm: 'f', selectedSource: 'feed', listSource: 'company', includePrerelease: true,
            advisoryFilter: { vulnerable: true, deprecated: false }, transitiveExpanded: true, loading: true, consolidateLoading: true, errorMessage: null,
        });
    });
});

describe('what a screen reader is told of an operation (#94)', () => {
    const host = (message: unknown) => ({ type: 'host', message } as const);
    it('an install: its start, then its end', () => {
        let state = run(start(), { type: 'operationStarted', announce: 'Installing Serilog...' });
        expect(state.announcement).toBe('Installing Serilog...');
        state = run(state, host({ type: 'installComplete', payload: { success: true, packageId: 'Serilog' } }) as any);
        expect(state.announcement).toBe('Serilog installed.');
        state = run(state, host({ type: 'installComplete', payload: { success: false, packageId: 'Serilog' } }) as any);
        expect(state.announcement).toBe('Installing Serilog failed.');
    });

    it('an uninstall, an update and a consolidation say how they ended', () => {
        expect(run(start(), host({ type: 'uninstallComplete', payload: { success: true, packageId: 'Serilog' } }) as any).announcement).toBe('Serilog uninstalled.');
        expect(run(start(), host({ type: 'bulkUpdateComplete', payload: { success: true } }) as any).announcement).toBe('The packages are updated.');
        expect(run(start(), host({ type: 'bulkUpdateComplete', payload: { success: false } }) as any).announcement).toBe('Updating the packages failed.');
        expect(run(start(), host({ type: 'bulkConsolidateComplete', payload: { success: true } }) as any).announcement).toBe('The packages are consolidated.');
        expect(run(start(), host({ type: 'bulkConsolidateComplete', payload: { success: false } }) as any).announcement).toBe('Consolidating the packages failed.');
    });
});

describe('enhanceWithInstalledInfo', () => {
    it('gives a search result the projects that have the package installed', () => {
        const projects = [{ name: 'App', path: '/App.csproj' }] as any;
        const results = enhanceWithInstalledInfo([pkg('serilog'), pkg('Other')], [pkg('Serilog', { projects })]);
        expect(results[0].projects).toBe(projects);
        expect(results[1].projects).toBeUndefined();
    });
});

describe('nugetReducer: a NuGet setting changed while the manager is open (#225)', () => {
    it('Include prerelease and the Sources tab follow the settings', () => {
        const state = run(start({ data: { installedPackages: [pkg('A')], manageSources: false } }),
            host({ type: 'nugetSettings', payload: { includePrerelease: true, manageSources: true } }));
        expect(state.includePrerelease).toBe(true);
        expect(state.data.manageSources).toBe(true);
        expect(state.data.installedPackages?.map(p => p.id)).toEqual(['A']);
    });
});
