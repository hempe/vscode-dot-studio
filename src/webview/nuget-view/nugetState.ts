import { LateSources, LocalNuGetPackage, ManagedSource, PackageAdvisories, ProjectInfo } from '../../types/nuget';
import { NuGetUiCmd, NuGetViewData } from '../../types/nugetManager';
import { t } from '../shared/i18n';
import { ensureArray } from './shared';
import { OpenAt } from './openAt';
import { withLateSources } from './sourceVersions';

/**
 * The NuGet manager's state and the one reducer that changes it: each message of the extension (`host`) and each thing the user
 * does is an action. Pure: what goes to the extension (search, install, the advisories request) is sent by the app.
 */
export interface NuGetState {
    readonly data: NuGetViewData;
    readonly activeTab: string;
    /** Starts as the setting shinobi.nuget.includePrerelease says */
    readonly includePrerelease: boolean;
    /** Until the first fresh data: read-only */
    readonly initializing: boolean;
    /** The lists shown are those of the last time, the new ones are on their way (nothing can be changed until they are here) */
    readonly stale: boolean;
    /** Fresh data came (not only the last time's, nor only the project files' while the feeds are asked): the Updates list is complete */
    readonly freshData: boolean;
    /** An install, update, uninstall or search runs */
    readonly loading: boolean;
    /** Refresh was asked and its lists have not come yet (a feed can take 30 s): Updates shows its loading state, not the old list's "No updates" (#223) */
    readonly refreshing: boolean;
    /** An install, update, uninstall or consolidation runs (not a search): the manager offers Cancel (#198) */
    readonly operationRunning: boolean;
    /** What a screen reader is told of an install, uninstall, update or consolidation (a live region): its start and its end */
    readonly announcement: string;
    /** What the host reported as failed (a search, or anything it could not do); shown above the tabs until dismissed */
    readonly errorMessage: string | null;

    // Browse
    readonly searchTerm: string;
    readonly hasSearched: boolean;
    /** The number of the last search sent: answers carry it back, an older one's answer is dropped */
    readonly searchRequest: number;
    /** The package source Browse searches ('' = all enabled sources) */
    readonly selectedSource: string;

    // Installed, Updates, Consolidate
    readonly filterTerm: string;
    /** The package source of Installed, Updates and Consolidate ('' = all), one choice for the three as Visual Studio's one dropdown */
    readonly listSource: string;
    readonly advisoryFilter: { readonly vulnerable: boolean; readonly deprecated: boolean };
    /** Visual Studio's "Transitive packages" section starts collapsed */
    readonly transitiveExpanded: boolean;
    readonly consolidateLoading: boolean;
    readonly consolidateLoaded: boolean;
    /** The projects were read again while the Consolidate list was being read: its answer may be from before, it is asked once more (#216) */
    readonly consolidateReread: boolean;
    /** The packages the running consolidation was asked for: its end unticks these, not one ticked since */
    readonly consolidating: ReadonlySet<string>;
    /** Ticked updates missing from an in-between list (the last time's, or the project files' while the feeds are asked): ticked
     * again when the package comes back, dropped by a complete list without it (#215, as Visual Studio keeps them) */
    readonly heldUpdateTicks: ReadonlySet<string>;

    // The selected package and what is chosen for it
    readonly selectedPackage: LocalNuGetPackage | null;
    readonly selectedIndex: number;
    readonly selectedProjects: Set<string>;
    readonly selectedVersion: string;
    /** Update... on a package in the Solution Explorer: where to land once the data is there */
    readonly openAt: OpenAt | null;

    /** Vulnerabilities and deprecations of the installed versions: read apart from the lists, since asking the feeds takes a while */
    readonly advisories: PackageAdvisories;
    /** The Sources tab (setting shinobi.nuget.packageSources) */
    readonly managedSources: readonly ManagedSource[] | undefined;
    readonly sourcesError: string | undefined;
    /** The folder Browse... picked for a new source's address (a new object each time, so the same folder picked twice fills it again) */
    readonly pickedFolder: { readonly path: string } | undefined;
    /** Feeds that answered after a list was read, by lower-case package id: also joined into the lists that come later (until Refresh) */
    readonly lateSources: ReadonlyMap<string, LateSources>;

    // Icons and READMEs by lower-case package id
    readonly packageIcons: ReadonlyMap<string, string>;
    readonly requestedIcons: ReadonlySet<string>;
    readonly failedIcons: ReadonlySet<string>;
    readonly packageReadmes: ReadonlyMap<string, string>;
    readonly requestedReadmes: ReadonlySet<string>;
}

/** The lists the Updates and Consolidate checkboxes tick in */
export type TickList = 'updatesAvailable' | 'consolidatePackages';

export type NuGetAction =
    | { readonly type: 'host'; readonly message: NuGetUiCmd }
    | { readonly type: 'tabChanged'; readonly tab: string }
    | { readonly type: 'prereleaseChanged'; readonly includePrerelease: boolean }
    | { readonly type: 'searchTermChanged'; readonly searchTerm: string }
    | { readonly type: 'searchSourceChosen'; readonly source: string }
    | { readonly type: 'searchStarted'; readonly requestId: number }
    | { readonly type: 'filterTermChanged'; readonly filterTerm: string }
    | { readonly type: 'listSourceChosen'; readonly source: string }
    | { readonly type: 'advisoryFilterChanged'; readonly filter: Partial<NuGetState['advisoryFilter']> }
    | { readonly type: 'transitiveToggled' }
    | { readonly type: 'errorDismissed' }
    | { readonly type: 'refreshRequested' }
    | { readonly type: 'operationStarted'; readonly announce: string }
    | { readonly type: 'bulkConsolidateStarted'; readonly packageIds: readonly string[]; readonly announce: string }
    | { readonly type: 'consolidateRequested' }
    | { readonly type: 'packageTicked'; readonly list: TickList; readonly packageId: string; readonly checked: boolean }
    | { readonly type: 'allTicked'; readonly list: TickList; readonly packageIds: readonly string[]; readonly checked: boolean }
    | { readonly type: 'packageSelected'; readonly package: LocalNuGetPackage | null; readonly index?: number }
    | { readonly type: 'selectionCleared' }
    | { readonly type: 'projectsSelected'; readonly projects: Set<string> }
    | { readonly type: 'versionChosen'; readonly version: string }
    | { readonly type: 'projectChoiceReset' }
    | { readonly type: 'openAtDone' }
    | { readonly type: 'iconRequested'; readonly key: string }
    | { readonly type: 'readmeRequested'; readonly key: string };

export function initialNuGetState(includePrerelease: boolean): NuGetState {
    return {
        data: { installedPackages: [], searchResults: [], updatesAvailable: [], consolidatePackages: [] },
        activeTab: 'installed',
        includePrerelease,
        initializing: true,
        stale: false,
        freshData: false,
        loading: false,
        refreshing: false,
        operationRunning: false,
        announcement: '',
        errorMessage: null,
        searchTerm: '',
        hasSearched: false,
        searchRequest: 0,
        selectedSource: '',
        filterTerm: '',
        listSource: '',
        advisoryFilter: { vulnerable: false, deprecated: false },
        transitiveExpanded: false,
        consolidateLoading: false,
        consolidateLoaded: false,
        consolidateReread: false,
        consolidating: new Set(),
        heldUpdateTicks: new Set(),
        selectedPackage: null,
        selectedIndex: -1,
        selectedProjects: new Set(),
        selectedVersion: '',
        openAt: null,
        advisories: {},
        managedSources: undefined,
        sourcesError: undefined,
        pickedFolder: undefined,
        lateSources: new Map(),
        packageIcons: new Map(),
        requestedIcons: new Set(),
        failedIcons: new Set(),
        packageReadmes: new Map(),
        requestedReadmes: new Set(),
    };
}

/** The fresh list with the ticks of the shown one: a package ticked before is ticked still, one no longer listed is gone */
function keepTicks<L extends LocalNuGetPackage[] | null | undefined>(fresh: L, shown: LocalNuGetPackage[] | null | undefined,
    held: ReadonlySet<string> = new Set()): L {
    const ticked = new Set([...held, ...ensureArray(shown).filter(pkg => pkg.selected).map(pkg => pkg.id)]);
    return (ticked.size === 0 || !fresh ? fresh : fresh.map(pkg => ticked.has(pkg.id) ? { ...pkg, selected: true } : pkg)) as L;
}

/** The ticked updates an in-between list lacks: held until the package comes back or a complete list comes without it */
function heldTicks(state: NuGetState, fresh: LocalNuGetPackage[] | null | undefined, inBetween: boolean): Set<string> {
    if (!inBetween) {
        return new Set();
    }
    const listed = new Set(ensureArray(fresh).map(pkg => pkg.id));
    const ticked = [...state.heldUpdateTicks, ...ensureArray(state.data.updatesAvailable).filter(pkg => pkg.selected).map(pkg => pkg.id)];
    return new Set(ticked.filter(id => !listed.has(id)));
}

/** Search results with the projects that have the package installed (Browse shows where it is) */
export function enhanceWithInstalledInfo(searchResults?: LocalNuGetPackage[] | null, installedPackages?: LocalNuGetPackage[] | null): LocalNuGetPackage[] {
    const projectsOf = new Map<string, ProjectInfo[]>();
    for (const pkg of ensureArray(installedPackages)) {
        // The projects array from the backend (already full ProjectInfo); the last entry of an id wins, as before
        if (pkg.projects && pkg.projects.length > 0) {
            projectsOf.set(pkg.id.toLowerCase(), pkg.projects as ProjectInfo[]);
        }
    }
    return ensureArray(searchResults).map(searchPkg => {
        const projects = projectsOf.get(searchPkg.id.toLowerCase());
        return projects ? { ...searchPkg, projects } : searchPkg;
    });
}

function withAdded<T>(set: ReadonlySet<T>, item: T): Set<T> {
    return new Set(set).add(item);
}

function withEntry<K, V>(map: ReadonlyMap<K, V>, key: K, value: V): Map<K, V> {
    return new Map(map).set(key, value);
}

function ticked(list: LocalNuGetPackage[] | null | undefined, tick: (pkg: LocalNuGetPackage) => boolean | undefined): LocalNuGetPackage[] {
    return ensureArray(list).map(pkg => {
        const selected = tick(pkg);
        return selected === undefined ? pkg : { ...pkg, selected };
    });
}

function nugetData(state: NuGetState, payload: NuGetViewData): NuGetState {
    // With the feeds that answered late (a list read before their answer came would lose them: the answer can come before the list does)
    const late = [...state.lateSources.values()];
    const fresh: NuGetViewData = late.length === 0 ? payload : {
        ...payload,
        installedPackages: withLateSources(payload.installedPackages, late),
        transitivePackages: withLateSources(payload.transitivePackages, late),
        updatesAvailable: withLateSources(payload.updatesAvailable, late),
        consolidatePackages: payload.consolidatePackages && withLateSources(payload.consolidatePackages, late),
    };
    const prev = state.data;
    // The host sends no search results and no consolidate list with a refresh (after an install, a restore): keep what is shown.
    // A refresh also comes unasked (a props file changed, an evaluation ended): the ticked packages stay ticked
    const data: NuGetViewData = {
        ...fresh,
        updatesAvailable: keepTicks(fresh.updatesAvailable, prev.updatesAvailable, state.heldUpdateTicks),
        searchResults: fresh.searchResults?.length ? fresh.searchResults : prev.searchResults,
        consolidatePackages: fresh.consolidatePackages?.length ? keepTicks(fresh.consolidatePackages, prev.consolidatePackages) : prev.consolidatePackages,
        sources: fresh.sources ?? prev.sources,
        sourceMapping: fresh.sourceMapping ?? prev.sourceMapping,
        manageSources: fresh.manageSources ?? prev.manageSources,
    };

    let selectedPackage = state.selectedPackage;
    if (selectedPackage) {
        // The same package in the new lists (Browse: its result with the installed projects); one not found stays selected (a
        // refresh can come between)
        const id = selectedPackage.id;
        selectedPackage = fresh.installedPackages?.find(pkg => pkg.id === id)
            ?? fresh.transitivePackages?.find(pkg => pkg.id === id)
            ?? enhanceWithInstalledInfo(fresh.searchResults, fresh.installedPackages).find(pkg => pkg.id === id)
            ?? fresh.updatesAvailable?.find(pkg => pkg.id === id)
            ?? selectedPackage;
    } else if (state.activeTab === 'installed' && fresh.installedPackages && fresh.installedPackages.length > 0) {
        // The first installed package when the data loads with Installed shown (not on another tab: Updates showed the details
        // of an installed package without an update beside its list)
        selectedPackage = fresh.installedPackages[0];
    }

    // Initialization ends with fresh data, not with the data of the last time (it stays read-only until the new data comes)
    return {
        ...state, data, selectedPackage,
        heldUpdateTicks: heldTicks(state, fresh.updatesAvailable, !!payload.stale || !!payload.feedsPending),
        // The projects were read again (an install, an edit outside the manager) and no Consolidate list came with them: the shown one
        // is from before. It stays shown, and the tab asks again (now if it is open, else when it opens); one being read is asked once
        // more after its answer (#216). The last time's lists (stale) are not a new reading
        ...(!payload.stale && !fresh.consolidatePackages?.length
            ? (state.consolidateLoading ? { consolidateReread: true } : { consolidateLoaded: false })
            : {}),
        initializing: !!payload.stale,
        stale: !!payload.stale,
        // The lists read again came (those of the project files say themselves that the sources are still asked)
        refreshing: state.refreshing && !!payload.stale,
        // The lists of the project files (#199) are not the complete ones: Updates is known only once the feeds answered
        freshData: state.freshData || (!payload.stale && !payload.feedsPending),
    };
}

function hostMessage(state: NuGetState, message: NuGetUiCmd): NuGetState {
    switch (message.type) {
        case 'nugetOpenAt':
            return { ...state, openAt: message.payload };
        case 'nugetSettings':
            // The settings as they are now: Include prerelease follows (the lists are read again for it), and the Sources tab
            return {
                ...state,
                includePrerelease: message.payload.includePrerelease,
                data: { ...state.data, manageSources: message.payload.manageSources },
            };
        case 'nugetData':
            return nugetData(state, message.payload);
        case 'searchResults':
            // The answer to an older search (a new one was started while it ran): the newer one is on its way
            if (message.payload?.requestId !== undefined && message.payload.requestId !== state.searchRequest) {
                return state;
            }
            return {
                ...state,
                data: { ...state.data, searchResults: ensureArray(message.payload?.searchResults) },
                loading: false,
                hasSearched: true,
                // A failed search arrives as an empty list with the reason: say so instead of "No results found"
                errorMessage: message.payload?.error ? t('Search failed: {0}', message.payload.error) : null,
            };
        case 'error':
            // Nothing is waiting any more: the loading bar stops and the buttons work again
            return { ...state, loading: false, refreshing: false, operationRunning: false, consolidateLoading: false, initializing: false, errorMessage: message.payload.message };
        case 'packageSources':
            return {
                ...state,
                managedSources: message.payload.sources,
                sourcesError: message.payload.error,
                // The dropdown of Browse follows
                data: { ...state.data, sources: message.payload.sources.filter(source => source.enabled).map(source => ({ name: source.name })) },
            };
        case 'sourceFolderPicked':
            return { ...state, pickedFolder: { path: message.payload.path } };
        case 'packageAdvisories':
            return { ...state, advisories: message.payload.advisories };
        case 'packageSourceVersions': {
            // A feed that answered after the lists were read: its versions for the Package source dropdown
            const late = message.payload.packages;
            const lateSources = new Map(state.lateSources);
            for (const entry of late) {
                lateSources.set(entry.id.toLowerCase(), entry);
            }
            const prev = state.data;
            return {
                ...state,
                lateSources,
                data: {
                    ...prev,
                    installedPackages: withLateSources(prev.installedPackages, late),
                    transitivePackages: withLateSources(prev.transitivePackages, late),
                    updatesAvailable: withLateSources(prev.updatesAvailable, late),
                    consolidatePackages: prev.consolidatePackages && withLateSources(prev.consolidatePackages, late),
                },
                selectedPackage: state.selectedPackage ? withLateSources([state.selectedPackage], late)[0] : state.selectedPackage,
            };
        }
        case 'packageDetails': {
            // The feeds' details of one package asked for while the lists wait for the feeds (#224): its rows that still wait get them
            const { packageId, details } = message.payload;
            if (!details) {
                return state;
            }
            const id = packageId.toLowerCase();
            const fill = <T extends LocalNuGetPackage>(entry: T): T =>
                entry.id.toLowerCase() === id && !entry.sourceName && !entry.sourceNames ? { ...entry, ...details } : entry;
            const fillAll = <T extends LocalNuGetPackage>(entries: readonly T[] | null | undefined) => entries?.map(fill) ?? entries;
            return {
                ...state,
                data: {
                    ...state.data,
                    installedPackages: fillAll(state.data.installedPackages) as typeof state.data.installedPackages,
                    transitivePackages: fillAll(state.data.transitivePackages),
                    updatesAvailable: fillAll(state.data.updatesAvailable),
                },
                selectedPackage: state.selectedPackage && fill(state.selectedPackage),
            };
        }
        case 'transitiveDetails': {
            // The lists came without the feeds' details of the transitive packages (they took the longest): here they are
            const details = new Map(message.payload.packages.map(entry => [entry.id.toLowerCase(), entry] as const));
            const late = [...state.lateSources.values()];
            const transitive = state.data.transitivePackages;
            const withDetails = (entry: LocalNuGetPackage): LocalNuGetPackage => {
                const found = details.get(entry.id.toLowerCase());
                return found ? withLateSources([{ ...entry, ...found }], late)[0] : entry;
            };
            const selected = state.selectedPackage;
            const selectedIsTransitive = !!selected && !!transitive?.some(entry => entry.id.toLowerCase() === selected.id.toLowerCase());
            return {
                ...state,
                data: { ...state.data, transitivePackages: transitive?.map(withDetails) ?? transitive },
                selectedPackage: selected && selectedIsTransitive ? withDetails(selected) : selected,
            };
        }
        case 'packageIcon': {
            const { packageId, version, iconUri } = message.payload;
            if (!packageId || !version) {
                return state;
            }
            const key = packageId.toLowerCase();
            // A package without an icon is not asked again
            return iconUri ? { ...state, packageIcons: withEntry(state.packageIcons, key, iconUri) } : { ...state, failedIcons: withAdded(state.failedIcons, key) };
        }
        case 'packageReadme': {
            const { packageId, version, readmeUrl } = message.payload;
            return packageId && version && readmeUrl ? { ...state, packageReadmes: withEntry(state.packageReadmes, packageId.toLowerCase(), readmeUrl) } : state;
        }
        // The host sends fresh data after a successful change
        case 'installComplete':
            return { ...state, loading: false, operationRunning: false, announcement: message.payload.cancelled
                ? t('Installing {0} was cancelled; the project files are as they were.', message.payload.packageId)
                : message.payload.success ? t('{0} installed.', message.payload.packageId) : t('Installing {0} failed.', message.payload.packageId) };
        case 'uninstallComplete':
            return { ...state, loading: false, operationRunning: false, announcement: message.payload.cancelled
                ? t('Uninstalling {0} was cancelled; the project files are as they were.', message.payload.packageId)
                : message.payload.success ? t('{0} uninstalled.', message.payload.packageId) : t('Uninstalling {0} failed.', message.payload.packageId) };
        case 'bulkUpdateComplete':
            return {
                ...state,
                loading: false,
                operationRunning: false,
                announcement: message.payload.cancelled ? t('The update was cancelled; the project files are as they were.')
                    : message.payload.success ? t('The packages are updated.') : t('Updating the packages failed.'),
                ...(message.payload.success ? { data: { ...state.data, updatesAvailable: ticked(state.data.updatesAvailable, () => false) }, heldUpdateTicks: new Set<string>() } : {}),
            };
        case 'bulkConsolidateComplete': {
            if (!message.payload.success) {
                return { ...state, loading: false, operationRunning: false, announcement: message.payload.cancelled
                    ? t('Consolidating was cancelled; the project files are as they were.') : t('Consolidating the packages failed.') };
            }
            // Read again; untick what was consolidated: the new list comes before the end (the other tabs are refreshed in
            // between), and a package ticked in it meanwhile stays ticked
            const done = state.consolidating;
            return {
                ...state,
                loading: false,
                operationRunning: false,
                announcement: t('The packages are consolidated.'),
                consolidateLoaded: false,
                data: { ...state.data, consolidatePackages: ticked(state.data.consolidatePackages, pkg => done.has(pkg.id) ? false : undefined) },
            };
        }
        case 'consolidatePackages':
            // The list read again (Refresh, after a consolidation) can answer after a package was ticked: the tick stays
            return {
                ...state,
                data: { ...state.data, consolidatePackages: keepTicks(ensureArray(message.payload.consolidatePackages), state.data.consolidatePackages) },
                consolidateLoading: false,
                consolidateLoaded: !state.consolidateReread,
                consolidateReread: false,
            };
        default:
            // dependencyPaths goes to ProjectList, vulnerabilityFix to VulnerabilityFix
            return state;
    }
}

export function nugetReducer(state: NuGetState, action: NuGetAction): NuGetState {
    switch (action.type) {
        case 'host':
            return hostMessage(state, action.message);
        case 'tabChanged':
            return { ...state, activeTab: action.tab };
        case 'prereleaseChanged':
            return { ...state, includePrerelease: action.includePrerelease };
        case 'searchTermChanged':
            return { ...state, searchTerm: action.searchTerm };
        case 'searchSourceChosen':
            return { ...state, selectedSource: action.source };
        case 'searchStarted':
            return { ...state, loading: true, errorMessage: null, searchRequest: action.requestId };
        case 'filterTermChanged':
            return { ...state, filterTerm: action.filterTerm };
        case 'listSourceChosen':
            return { ...state, listSource: action.source };
        case 'advisoryFilterChanged':
            return { ...state, advisoryFilter: { ...state.advisoryFilter, ...action.filter } };
        case 'transitiveToggled':
            return { ...state, transitiveExpanded: !state.transitiveExpanded };
        case 'errorDismissed':
            return { ...state, errorMessage: null };
        case 'refreshRequested':
            // The host drops its caches: the late feeds are asked again with the lists
            return { ...state, lateSources: new Map(), errorMessage: null, consolidateLoaded: false, refreshing: true };
        case 'operationStarted':
            return { ...state, loading: true, operationRunning: true, announcement: action.announce };
        case 'bulkConsolidateStarted':
            return { ...state, loading: true, operationRunning: true, announcement: action.announce, consolidating: new Set(action.packageIds) };
        case 'consolidateRequested':
            return { ...state, consolidateLoading: true };
        case 'packageTicked':
            return { ...state, data: { ...state.data, [action.list]: ticked(state.data[action.list], pkg => pkg.id === action.packageId ? action.checked : undefined) } };
        case 'allTicked': {
            const ids = new Set(action.packageIds);
            // Select all unticked also drops what an in-between list hides (it would come back ticked)
            const cleared = action.list === 'updatesAvailable' && !action.checked;
            return { ...state, data: { ...state.data, [action.list]: ticked(state.data[action.list], pkg => ids.has(pkg.id) ? action.checked : undefined) },
                ...(cleared ? { heldUpdateTicks: new Set<string>() } : {}) };
        }
        case 'packageSelected':
            return { ...state, selectedPackage: action.package, ...(action.index !== undefined ? { selectedIndex: action.index } : {}) };
        case 'selectionCleared':
            return { ...state, selectedPackage: null, selectedIndex: -1 };
        case 'projectsSelected':
            return { ...state, selectedProjects: action.projects };
        case 'versionChosen':
            return { ...state, selectedVersion: action.version };
        case 'projectChoiceReset':
            return { ...state, selectedProjects: new Set(), selectedVersion: '' };
        case 'openAtDone':
            return { ...state, openAt: null };
        case 'iconRequested':
            return { ...state, requestedIcons: withAdded(state.requestedIcons, action.key) };
        case 'readmeRequested':
            return { ...state, requestedReadmes: withAdded(state.requestedReadmes, action.key) };
    }
}
