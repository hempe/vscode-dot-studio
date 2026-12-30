import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import { TextField, Button, Icon } from 'vscrui';
import { Checkbox } from './components/Checkbox';
import { Select } from '../shared/Select';
import { logger } from '../shared/logger';
import { LoadingBar } from '../shared/LoadingBar';
import { t } from '../shared/i18n';
import { ensureArray, formatAuthors } from './shared';
import { sendToNuGetBackend } from '../shared/backend';
import { useHostMessages } from '../shared/useHostMessages';
import NugetDetails from './components/NugetDetails';
import NugetHeader from './components/NugetHeader';
import { PackageActions } from './components/PackageActions';
import { VulnerabilityFix } from './components/VulnerabilityFix';
import ProjectList from './components/ProjectList';
import { PackageList } from './components/PackageList';
import { SourcesView } from './components/SourcesView';
import { TwoPanel } from './components/TwoPanel';
import { TabPanels } from './components/TabPanels';
import { moveIndex, pageSize } from '../shared/rovingFocus';
import { LabelledCheckbox } from './components/LabelledCheckbox';
import { LocalNuGetPackage, PackageAdvisory } from '../../types/nuget';
import { advisoryAcrossVersions, passesAdvisoryFilter } from './advisoryView';
import { mappedSources } from '../../services/nuget/packageSourceMapping';
import { VersionUtils } from '../../services/shared/versionUtils';
import { NuGetUiCmd } from '../../types/nugetManager';
import { canSetForProjectOnly, centralNote } from './versionLabels';
import { openAtTarget } from './openAt';
import { withSourceVersions } from './sourceVersions';
import { enhanceWithInstalledInfo, initialNuGetState, nugetReducer } from './nugetState';
import { baseVersion } from '../../services/nuget/versionRange';
import { offeredVersions, packageRowContext, pendingUpdate, rangeNote, updatesBlocked, updateSizeOf, updateTarget } from './blockedUpdates';
import type { UpdateSize } from '../../types/updateSize';
import { targetPayload } from './frameworkTargets';

const log = logger('NuGetReact');

export const App: React.FC = () => {
    // The state is one reducer (nugetState.ts): the extension's messages and what the user does are its actions
    const [state, dispatch] = useReducer(nugetReducer, undefined,
        // Starts as the setting shinobi.nuget.includePrerelease says (passed on the root element)
        () => initialNuGetState(document.getElementById('root')?.dataset.includePrerelease === 'true'));
    const {
        data, searchTerm, hasSearched, loading, refreshing, operationRunning, errorMessage, selectedSource, initializing, stale, openAt, freshData, includePrerelease,
        activeTab, advisories, managedSources, sourcesError, pickedFolder, advisoryFilter, transitiveExpanded, consolidateLoading, consolidateLoaded,
        selectedPackage, selectedIndex, filterTerm, selectedProjects, selectedVersion, packageIcons, requestedIcons, failedIcons,
        packageReadmes, requestedReadmes, listSource, announcement,
    } = state;
    const setSearchTerm = (value: string) => dispatch({ type: 'searchTermChanged', searchTerm: value });
    const setFilterTerm = (value: string) => dispatch({ type: 'filterTermChanged', filterTerm: value });
    const setIncludePrerelease = (value: boolean) => dispatch({ type: 'prereleaseChanged', includePrerelease: value });
    const setListSource = (source: string) => dispatch({ type: 'listSourceChosen', source });
    const setActiveTab = (tab: string) => dispatch({ type: 'tabChanged', tab });
    // ProjectList's effect depends on it: one function for the app's life, as a state setter
    const setSelectedProjects = useCallback((projects: Set<string>) => dispatch({ type: 'projectsSelected', projects }), []);
    // The number of the last search sent: answers carry it back
    const searchRequest = useRef(0);
    const advisoryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const mappedSourcesOf = (pkg: LocalNuGetPackage | null | undefined): string[] | undefined =>
        pkg && data.sourceMapping ? mappedSources(data.sourceMapping, pkg.id) : undefined;
    /** Package Source Mapping maps no source to the package: restore fails with NU1100 (#92) */
    const unmapped = (pkg: LocalNuGetPackage) => mappedSourcesOf(pkg)?.length === 0;
    const advisoryOf = (pkg: LocalNuGetPackage | null | undefined): PackageAdvisory | undefined =>
        pkg ? advisoryAcrossVersions(advisories, pkg.id, pkg.versionsInUse, (pkg as { version?: string }).version ?? pkg.currentVersion) : undefined;
    const selectedItemRef = React.useRef<HTMLDivElement>(null);
    // The lists of the project files while the feeds are asked (#199): the rows without the feeds' details say they are coming
    const feedsPending = data.feedsPending ?? 0;
    // The update lists are being read: after Refresh until its lists come, and while the sources are asked (#199, #223)
    const updatesReading = refreshing || feedsPending > 0;
    const waitingForDetails = (pkg: LocalNuGetPackage): string | undefined =>
        feedsPending > 0 && !pkg.sourceName && !pkg.sourceNames ? t('Loading details...') : undefined;

    // Helper function to determine if a version is prerelease using semver
    const compare = (a: string, b: string): number => VersionUtils.compare(a, b);
    const isPrerelease = (version: string): boolean => VersionUtils.isPrerelease(version);

    // Helper function to filter packages based on search term
    const filterPackages = (packages: LocalNuGetPackage[], searchTerm: string) => {
        if (!searchTerm.trim()) {
            return packages;
        }

        const term = searchTerm.toLowerCase();
        return packages.filter(pkg =>
            pkg.id.toLowerCase().includes(term) ||
            (pkg.description && pkg.description.toLowerCase().includes(term)) ||
            formatAuthors(pkg.authors).toLowerCase().includes(term)
        );
    };

    // Helper function to format version display
    const formatVersionDisplay = (currentVersion: string | undefined, latestVersion: string | undefined) => {
        const current = currentVersion || 'Unknown';
        const latest = latestVersion || 'Unknown';

        // A version range ("[2.0.3, )", "[3.0,4.0)") shows as its lower bound
        const cleanCurrent = baseVersion(current) || current;
        const cleanLatest = baseVersion(latest) || latest;

        return `v${cleanCurrent} → v${cleanLatest}`;
    };

    // Helper function to get version change text for Updates tab
    const getVersionChangeText = (pkg: LocalNuGetPackage): string => {
        // The newest version inside the range the project writes (all of them for a plain version); of a package in several
        // projects, the version that has the update (not the first project's, which may be blocked)
        const pending = pendingUpdate(pkg, includePrerelease);
        return formatVersionDisplay(pending?.from ?? pkg.currentVersion, pending?.to ?? updateTarget(pkg, includePrerelease));
    };

    // The package source of Installed, Updates and Consolidate (listSource): Updates and Consolidate show the packages that feed has
    // (the ones to update from your own feed, say); Installed lists every package, with that feed's versions
    const filteredPackages = filterPackages(ensureArray(data.installedPackages), filterTerm).filter(pkg => passesAdvisoryFilter(advisoryOf(pkg), advisoryFilter))
        .map(pkg => withSourceVersions(pkg, listSource));
    const filteredTransitive = filterPackages(ensureArray(data.transitivePackages), filterTerm).filter(pkg => passesAdvisoryFilter(advisoryOf(pkg), advisoryFilter))
        .map(pkg => withSourceVersions(pkg, listSource));
    // The transitive section starts collapsed; with Vulnerable or Deprecated on it is open, or the flagged ones in it would stay out of sight
    const advisoryFilterActive = advisoryFilter.vulnerable || advisoryFilter.deprecated;
    const transitiveShown = transitiveExpanded || advisoryFilterActive;
    const fromListSource = (pkg: LocalNuGetPackage) => !listSource || (pkg.sourceNames ?? (pkg.sourceName ? [pkg.sourceName] : [])).includes(listSource);
    // With a source chosen, Updates offers that feed's newest version (as Visual Studio): a package it has no newer version of is not listed
    const fromChosenFeed = (pkg: LocalNuGetPackage) => pkg.sourceVersions ? withSourceVersions(pkg, listSource) : pkg;
    // Any project's version with an update, as the backend lists the package
    const hasUpdate = (pkg: LocalNuGetPackage) => !!pendingUpdate(pkg, includePrerelease);
    const filteredUpdates = filterPackages(ensureArray(data.updatesAvailable), filterTerm).filter(fromListSource).map(fromChosenFeed)
        .filter(pkg => !listSource || !pkg.sourceVersions || hasUpdate(pkg));

    // A selected row still waiting for the feeds' details asks for its own (#224): they come in about a second, the complete lists
    // only once every package was looked up. Once per package while the feeds are asked
    const askedDetails = React.useRef(new Set<string>());
    useEffect(() => {
        if (feedsPending === 0) {
            askedDetails.current.clear();
            return;
        }
        const key = selectedPackage?.id.toLowerCase();
        if (selectedPackage && key && waitingForDetails(selectedPackage) && !askedDetails.current.has(key)) {
            askedDetails.current.add(key);
            sendToNuGetBackend({ type: 'getPackageDetails', payload: { packageId: selectedPackage.id } });
        }
    }, [selectedPackage, feedsPending]); // eslint-disable-line react-hooks/exhaustive-deps

    // Fetch data when includePrerelease changes
    useEffect(() => {
        sendToNuGetBackend({ type: 'getNuGetData', payload: { includePrerelease } });
    }, [includePrerelease]);

    // The extension's messages go to the reducer (dependencyPaths goes to ProjectList, vulnerabilityFix to VulnerabilityFix)
    const toReducer = (message: NuGetUiCmd) => dispatch({ type: 'host', message });
    useHostMessages<NuGetUiCmd, Exclude<NuGetUiCmd['type'], 'dependencyPaths' | 'vulnerabilityFix'>>({
        nugetOpenAt: toReducer,
        nugetSettings: toReducer,
        nugetData: message => {
            // One request for the advisories for a burst of data messages (an install sends several); not for the lists of the project
            // files (#199): `dotnet list package --vulnerable/--deprecated` reads the feeds too, and beside the lists' own lookups it
            // made nuget.org stop answering; the complete lists follow
            clearTimeout(advisoryTimer.current);
            if (!message.payload.feedsPending) {
                advisoryTimer.current = setTimeout(() => sendToNuGetBackend({ type: 'getPackageAdvisories' }), 800);
            } else {
                // ... but the labels of the last read, which the host has at hand, show with them (#211)
                sendToNuGetBackend({ type: 'getPackageAdvisories', payload: { lastReadOnly: true } });
            }
            toReducer(message);
        },
        searchResults: toReducer,
        error: toReducer,
        packageSources: toReducer,
        sourceFolderPicked: toReducer,
        packageAdvisories: toReducer,
        packageSourceVersions: toReducer,
        transitiveDetails: toReducer,
        packageDetails: toReducer,
        packageIcon: toReducer,
        packageReadme: toReducer,
        installComplete: toReducer,
        uninstallComplete: toReducer,
        bulkUpdateComplete: toReducer,
        bulkConsolidateComplete: toReducer,
        consolidatePackages: toReducer,
    });

    // Handle filter changes - reset selection if current package is not visible
    useEffect(() => {
        if (selectedPackage && filterTerm) {
            const filteredPackages = filterPackages(ensureArray(data.installedPackages), filterTerm);

            // If selected package is not in filtered results, select first filtered package
            if (!filteredPackages.find(pkg => pkg.id === selectedPackage.id)) {
                dispatch({ type: 'packageSelected', package: filteredPackages.length > 0 ? filteredPackages[0] : null });
            }
        }
    }, [filterTerm, data.installedPackages, selectedPackage]);

    // Reset selected projects and version when package changes
    useEffect(() => {
        dispatch({ type: 'projectChoiceReset' });
    }, [selectedPackage?.id]);

    // Batch load icons and READMEs when packages are available
    useEffect(() => {
        const packagesToLoad = activeTab === 'browse'
            ? ensureArray(data.searchResults)
            : [...ensureArray(data.installedPackages), ...(transitiveExpanded ? ensureArray(data.transitivePackages) : [])];

        // A row of the project files' lists still waiting for its details (#199) is asked for its icon once they came: asking now would
        // look its details up apart from the lists' queue, every package at once, and could flood the feeds
        packagesToLoad.filter(pkg => activeTab === 'browse' || !waitingForDetails(pkg)).forEach((pkg) => {
            requestPackageIcon(pkg);
            requestPackageReadme(pkg);
        });
        // The request functions are new on every render; what they read is in the list
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data.searchResults, data.installedPackages, data.transitivePackages, data.feedsPending, transitiveExpanded, activeTab, packageIcons, requestedIcons, failedIcons, packageReadmes, requestedReadmes]);

    const handleSearch = (source: string = selectedSource) => {
        if (searchTerm.trim()) {
            log.debug('Frontend: Starting search for:', searchTerm);
            const requestId = ++searchRequest.current;
            dispatch({ type: 'searchStarted', requestId });
            sendToNuGetBackend({
                type: 'searchPackages',
                payload: {
                    query: searchTerm,
                    ...(source ? { source } : {}),
                    requestId,
                }
            });
            log.debug('Frontend: Search message sent to backend');
        }
    };

    const handleInstallPackage = (pkg: LocalNuGetPackage, projects: string[], version: string) => {
        dispatch({ type: 'operationStarted', announce: t('Installing {0}...', pkg.id) });
        // A project's framework rows (#116): the project and the frameworks whose references change
        sendToNuGetBackend({
            type: 'installPackage',
            payload: {
                package: pkg,
                ...targetPayload(pkg, data.projects, projects),
                version: version,
                includePrerelease
            }
        });
    };

    // Central Package Management: a VersionOverride in the selected projects instead of a new central version
    const handleSetForProjectOnly = (pkg: LocalNuGetPackage, projects: string[], version: string) => {
        dispatch({ type: 'operationStarted', announce: t('Installing {0}...', pkg.id) });
        sendToNuGetBackend({
            type: 'installPackage',
            payload: {
                package: pkg,
                projects,
                version,
                includePrerelease,
                versionScope: 'project'
            }
        });
    };

    // Central Package Management: where the selected package's version comes from
    const centralNoteBlock = (pkg: LocalNuGetPackage) => {
        const notes = [centralNote(pkg, data.projects), rangeNote(pkg)].filter(Boolean);
        return notes.map(note => (
            <div key={note} style={{ fontSize: '12px', color: 'var(--vscode-descriptionForeground)', marginBottom: '12px' }}>
                {note}
            </div>
        ));
    };

    const handleUninstallPackage = (pkg: LocalNuGetPackage, projects: string[]) => {
        dispatch({ type: 'operationStarted', announce: t('Uninstalling {0}...', pkg.id) });
        sendToNuGetBackend({
            type: 'uninstallPackage',
            payload: {
                package: pkg,
                ...targetPayload(pkg, data.projects, projects),
                includePrerelease
            }
        });
    };

    // Helper function to get package icon URL
    const getPackageIconUrl = (pkg: LocalNuGetPackage): string => {
        // A package of a local folder source carries the icon read from the .nupkg
        if (pkg.iconUrl?.startsWith('data:image/')) {
            return pkg.iconUrl;
        }
        const packageKey = pkg.id.toLowerCase();
        return packageIcons.get(packageKey) || '';
    };

    // The icon of a package: the host reads it from the source the package was found on, never from another one (#200)
    const requestPackageIcon = (pkg: LocalNuGetPackage): void => {
        const packageKey = pkg.id.toLowerCase();

        // Skip if we already have the icon, already requested it, or know it failed
        if (packageIcons.has(packageKey) ||
            requestedIcons.has(packageKey) ||
            failedIcons.has(packageKey) ||
            // a folder source's package carries its own icon (or none)
            pkg.folderSource) {
            return;
        }

        // Mark as requested to prevent duplicates
        dispatch({ type: 'iconRequested', key: packageKey });

        sendToNuGetBackend({
            type: 'getPackageIcon',
            payload: {
                packageId: pkg.id,
                version: pkg.currentVersion,
                // a search result names the source it came from
                ...(pkg.source ? { source: pkg.source } : {}),
            }
        });
    };

    // The README of a package, from the source it was found on (the host reads a private feed's from the package)
    const requestPackageReadme = (pkg: LocalNuGetPackage): void => {
        const packageKey = pkg.id.toLowerCase();

        // Skip if we already have the README or already requested it
        if (packageReadmes.has(packageKey) || requestedReadmes.has(packageKey)) {
            return;
        }

        // Mark as requested to prevent duplicates
        dispatch({ type: 'readmeRequested', key: packageKey });

        sendToNuGetBackend({
            type: 'getPackageReadme',
            payload: {
                packageId: pkg.id,
                version: pkg.currentVersion,
                ...(pkg.source ? { source: pkg.source } : {}),
            }
        });
    };

    // Helper function to get version options for dropdown
    const getVersionOptions = (pkg: LocalNuGetPackage) => {
        if (!pkg.versions || pkg.versions.length === 0) {
            return [{ label: pkg.currentVersion, value: pkg.currentVersion }];
        }

        // Filter versions based on prerelease setting; a blocked or ranged reference offers only the versions its range allows
        let filteredVersions = offeredVersions(pkg, pkg.versions);
        if (!includePrerelease) {
            filteredVersions = filteredVersions.filter(version => !isPrerelease(version));
        }

        // Sort versions in descending order (newest first) using semver
        return filteredVersions
            .slice()
            .sort((a, b) => compare(a, b)) // rcompare for descending order
            .map(version => ({
                label: version,
                value: version
            }));
    };

    // Helper function to handle dropdown version selection
    const handleVersionChange = (value: string | unknown) => {
        if (typeof value === 'string') {
            dispatch({ type: 'versionChosen', version: value });
        } else if (value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') {
            dispatch({ type: 'versionChosen', version: value.value });
        }
    };

    // Fetch detailed package metadata when package is selected
    const selectPackageWithDetails = (pkg: LocalNuGetPackage, index: number) => {
        dispatch({ type: 'packageSelected', package: pkg, index });
    };

    const handlePackageToggle = (pkg: LocalNuGetPackage, checked: boolean) =>
        dispatch({ type: 'packageTicked', list: 'updatesAvailable', packageId: pkg.id, checked });

    const handleConsolidatePackageToggle = (pkg: LocalNuGetPackage, checked: boolean) =>
        dispatch({ type: 'packageTicked', list: 'consolidatePackages', packageId: pkg.id, checked });

    const handleSelectAllUpdates = (checked: boolean) => {
        // Only select/deselect the filtered packages
        dispatch({ type: 'allTicked', list: 'updatesAvailable', packageIds: filteredUpdates.map(pkg => pkg.id), checked });
    };

    // Helper to get select all state for filtered packages only
    const getSelectAllState = () => {
        if (filteredUpdates.length === 0) return false;
        const selectedCount = filteredUpdates.filter(pkg => pkg.selected).length;
        return selectedCount === filteredUpdates.length;
    };

    const selectedUpdatesCount = ensureArray(data.updatesAvailable).filter(pkg => pkg.selected).length;
    const selectedConsolidateCount = ensureArray(data.consolidatePackages).filter(pkg => pkg.selected).length;

    const handleBulkUpdate = () => {
        // Selected is selected: a ticked package a filter hides is updated too
        // the chosen feed's versions where that feed has an update; a ticked package the source hides keeps the versions it was ticked with
        const selectedPackages = ensureArray(data.updatesAvailable).filter(pkg => pkg.selected)
            .map(pkg => { const chosen = fromChosenFeed(pkg); return hasUpdate(chosen) ? chosen : pkg; });
        if (selectedPackages.length > 0) {
            dispatch({ type: 'operationStarted', announce: t('Updating the packages...') });
            sendToNuGetBackend({
                type: 'bulkUpdatePackages',
                payload: {
                    packages: selectedPackages,
                    includePrerelease
                }
            });
        }
    };

    // Update Patch / Update Minor / Update All (#171): the packages the list shows with an update of at most that size (blocked ones have none)
    const updatableUpTo = (size: UpdateSize) => filteredUpdates.filter(pkg => !!pendingUpdate(pkg, includePrerelease, size));
    const updateUpTo = (size: UpdateSize) => {
        const packages = updatableUpTo(size);
        if (packages.length > 0) {
            dispatch({ type: 'operationStarted', announce: t('Updating the packages...') });
            // Update All is the newest version, as Update Selected
            sendToNuGetBackend({ type: 'bulkUpdatePackages', payload: { packages, includePrerelease, ...(size === 'major' ? {} : { size }) } });
        }
    };
    const sizeButton = (size: UpdateSize, label: (count: number) => string) => {
        const count = updatableUpTo(size).length;
        return (
            <Button onClick={() => updateUpTo(size)} disabled={initializing || loading || count === 0} appearance="secondary">
                {label(count)}
            </Button>
        );
    };

    // Consolidate package selection management
    const filteredConsolidate = filterPackages(ensureArray(data.consolidatePackages || []), filterTerm).filter(fromListSource);

    const handleSelectAllConsolidate = (checked: boolean) => {
        // Only select/deselect the filtered packages
        dispatch({ type: 'allTicked', list: 'consolidatePackages', packageIds: filteredConsolidate.map(pkg => pkg.id), checked });
    };

    // Helper to get select all state for filtered consolidate packages
    const getSelectAllConsolidateState = () => {
        if (filteredConsolidate.length === 0) return false;
        const selectedCount = filteredConsolidate.filter(pkg => pkg.selected).length;
        return selectedCount === filteredConsolidate.length;
    };

    const handleBulkConsolidate = () => {
        // Selected is selected: a ticked package a filter hides is consolidated too
        const selectedPackages = ensureArray(data.consolidatePackages).filter(pkg => pkg.selected);
        if (selectedPackages.length > 0) {
            dispatch({ type: 'bulkConsolidateStarted', packageIds: selectedPackages.map(pkg => pkg.id), announce: t('Consolidating the packages...') });
            sendToNuGetBackend({
                type: 'bulkConsolidatePackages',
                payload: {
                    packages: selectedPackages,
                    includePrerelease
                }
            });
        }
    };

    // Cache enhanced search results to avoid multiple processing
    const enhancedSearchResults = React.useMemo(() => {
        return enhanceWithInstalledInfo(data.searchResults, data.installedPackages);
    }, [data.searchResults, data.installedPackages]);

    // Keyboard navigation helpers
    const getCurrentPackageList = () => {
        switch (activeTab) {
            case 'browse':
                // The list that is shown (the keys walk what the rows highlight)
                return enhancedSearchResults;
            case 'installed':
                return [...filteredPackages, ...(transitiveShown ? filteredTransitive : [])];
            case 'updates':
                return filteredUpdates;
            case 'consolidate':
                return filteredConsolidate;
            default:
                return [];
        }
    };

    /**
     * The package list is one Tab stop (TwoPanel): Up/Down move the selection (round, as before), Home/End and Page Up/Page Down too;
     * Space ticks the selected package in Updates and Consolidate, where the rows have checkboxes (#202)
     */
    const handleKeyDown = (event: React.KeyboardEvent) => {
        const packages = getCurrentPackageList();
        // a row's checkbox (after a click on it) keeps its own Space; the arrows still move
        if (packages.length === 0 || event.altKey || (event.key === ' ' && event.target !== event.currentTarget)) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            const newIndex = selectedIndex < packages.length - 1 ? selectedIndex + 1 : 0;
            selectPackageWithDetails(packages[newIndex], newIndex);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            const newIndex = selectedIndex > 0 ? selectedIndex - 1 : packages.length - 1;
            selectPackageWithDetails(packages[newIndex], newIndex);
        } else if (event.key === ' ' && selectedIndex >= 0 && (activeTab === 'updates' || activeTab === 'consolidate')) {
            event.preventDefault();
            const pkg = packages[selectedIndex];
            (activeTab === 'updates' ? handlePackageToggle : handleConsolidatePackageToggle)(pkg, !pkg.selected);
        } else {
            const selectedRow = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[role=option][aria-selected=true]');
            const newIndex = moveIndex(event.key, selectedIndex, packages.length, pageSize(event.currentTarget as HTMLElement, selectedRow));
            if (newIndex !== undefined) {
                event.preventDefault();
                selectPackageWithDetails(packages[newIndex], newIndex);
            }
        }
    };

    // Reset selection when tab changes or search terms change
    React.useEffect(() => {
        dispatch({ type: 'selectionCleared' });
    }, [activeTab, searchTerm, filterTerm]);

    // Update... on a package: the tab first (the effect above clears the selection when the tab changes), then the package
    React.useEffect(() => {
        if (!openAt) {
            return;
        }
        const target = openAtTarget(openAt, { installed: ensureArray(data.installedPackages), updates: ensureArray(data.updatesAvailable), fresh: freshData });
        if (target === 'wait') {
            return;
        }
        if (activeTab !== target.tab) {
            setActiveTab(target.tab);
            return;
        }
        const list = target.tab === 'updates' ? filteredUpdates : filteredPackages;
        const index = target.packageId ? list.findIndex(item => item.id === target.packageId) : -1;
        if (index >= 0) {
            selectPackageWithDetails(list[index], index);
        }
        dispatch({ type: 'openAtDone' });
    }, [openAt, data, freshData, activeTab, filteredUpdates, filteredPackages]);

    // Scroll selected item into view
    React.useEffect(() => {
        if (selectedItemRef.current) {
            selectedItemRef.current.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
            });
        }
    }, [selectedIndex]);

    // The refresh button: the feeds' caches are dropped and the lists are read again (Browse searches again too)
    const refresh = () => {
        dispatch({ type: 'refreshRequested' });
        sendToNuGetBackend({ type: 'refreshNuGet', payload: { includePrerelease } });
        if (activeTab === 'browse' && hasSearched) {
            handleSearch();
        }
    };
    const refreshButton = (
        <>
            {/* #198: an install, update, uninstall or consolidation waiting for a feed can be stopped here, as in the progress notification */}
            {operationRunning && (
                <span style={{ marginLeft: 'auto', display: 'inline-flex' }}>
                    <Button onClick={() => sendToNuGetBackend({ type: 'cancelOperation' })} appearance="secondary">{t('Cancel')}</Button>
                </span>
            )}
            <span title={t('Refresh')} style={{ marginLeft: operationRunning ? undefined : 'auto', display: 'inline-flex' }}>
                <Button onClick={refresh} disabled={loading || initializing} appearance="secondary" aria-label={t('Refresh')}>
                    <Icon name="refresh" />
                </Button>
            </span>
        </>
    );
    const sourceOptions = [{ value: '', label: t('All') }, ...[...(data.sources ?? [])].map(source => ({ value: source.name, label: source.name }))];

    // Package source for Installed, Updates and Consolidate: Updates and Consolidate show the packages that feed gives, Installed its versions (no new search)
    const listSourceSelect = (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <label htmlFor="nuget-list-source" style={{ fontSize: '13px', color: 'var(--vscode-foreground)' }}>{t('Package source:')}</label>
            <Select id="nuget-list-source" aria-label={t('Package source filter')} value={listSource} options={sourceOptions} disabled={initializing}
                onChange={setListSource} />
        </span>
    );

    const browseView = (
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
            {/* Search Input */}
            <div style={{
                paddingBottom: '12px',
                borderBottom: '1px solid var(--vscode-panel-border)',
                background: 'var(--vscode-editor-background)'
            }}>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <TextField
                        placeholder={initializing ? t('Initializing...') : t('Search for packages...')}
                        value={searchTerm}
                        onChange={setSearchTerm}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !initializing) {
                                handleSearch();
                            }
                        }}
                        disabled={initializing}
                        style={{ flex: 1 }}
                    />
                    <Button
                        onClick={() => handleSearch()}
                        disabled={loading || initializing}
                        appearance="primary"
                        aria-label={t('Search')}
                    >
                        <Icon name="search" />
                    </Button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <label htmlFor="nuget-source" style={{ fontSize: '13px', color: 'var(--vscode-foreground)' }}>{t('Package source:')}</label>
                    <Select id="nuget-source" aria-label={t('Package source')} value={selectedSource} options={sourceOptions} disabled={initializing}
                        onChange={source => { dispatch({ type: 'searchSourceChosen', source }); handleSearch(source); }} />
                    <span style={{ width: '8px' }} />
                    <LabelledCheckbox checked={includePrerelease} onChange={setIncludePrerelease} disabled={initializing}>{t('Include prerelease')}</LabelledCheckbox>
                    {refreshButton}
                </div>
            </div>

            <TwoPanel
                onKeyDown={handleKeyDown}
                selection={selectedPackage}
                left={(
                <PackageList
                    getAdvisory={advisoryOf}
                    includePrerelease={includePrerelease}
                    packages={enhancedSearchResults}
                    loading={loading}
                    emptyMessage={t('Search for packages to browse')}
                    loadingMessage={t('Searching for packages...')}
                    searchTerm={searchTerm}
                    hasSearched={hasSearched}
                    selectedIndex={selectedIndex}
                    selectedPackage={selectedPackage}
                    selectedItemRef={selectedItemRef}
                    onPackageSelect={selectPackageWithDetails}
                    getPackageIconUrl={getPackageIconUrl}
                    title={t('Browse')}
                />
                )}
            >
                {selectedPackage => (
                    <>
                    <NugetHeader selectedPackage={selectedPackage} />
                    <ProjectList
                        selectedPackage={selectedPackage}
                        projects={data.projects || []}
                        transitivePackages={data.transitivePackages ?? undefined}
                        advisories={advisories}
                        selectedProjects={selectedProjects}
                        setSelectedProjects={setSelectedProjects}
                        initializing={initializing}
                        projectPath={data.projectPath}
                    />
                    <PackageActions
                        selectedPackage={selectedPackage}
                        selectedVersion={selectedVersion}
                        selectedProjects={selectedProjects}
                        initializing={initializing}
                        loading={loading}
                        totalProjects={data.projects?.length || 0}
                        onVersionChange={handleVersionChange}
                        onInstallUpdate={handleInstallPackage}
                        onUninstall={handleUninstallPackage}
                        getVersionOptions={getVersionOptions}
                        projects={data.projects}
                    />

                    {selectedProjects.size === 0 && (
                        <div style={{
                            fontSize: '12px',
                            color: 'var(--vscode-descriptionForeground)',
                            marginBottom: '16px',
                            fontStyle: 'italic'
                        }}>
                            {t('Select one or more projects to install to')}
                        </div>
                    )}

                    <NugetDetails
                        selectedPackage={selectedPackage}
                        packageReadmes={packageReadmes}
                        advisory={advisoryOf(selectedPackage)}
                        mappedSources={mappedSourcesOf(selectedPackage)}
                    />
                    </>
                )}
            </TwoPanel>
        </div>
    );

    const installedView = (
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
            {/* Search and Filter */}
            <div style={{
                paddingBottom: '12px',
                borderBottom: '1px solid var(--vscode-panel-border)',
                background: 'var(--vscode-editor-background)'
            }}>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <TextField
                        value={filterTerm}
                        onChange={setFilterTerm}
                        placeholder={initializing ? t('Initializing...') : t('Filter installed packages...')}
                        disabled={initializing}
                        style={{ flex: 1 }}
                    />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {listSourceSelect}
                    <LabelledCheckbox checked={includePrerelease} onChange={setIncludePrerelease} disabled={initializing}>{t('Include prerelease')}</LabelledCheckbox>
                    <LabelledCheckbox checked={advisoryFilter.vulnerable} onChange={vulnerable => dispatch({ type: 'advisoryFilterChanged', filter: { vulnerable } })} disabled={initializing}>{t('Vulnerable')}</LabelledCheckbox>
                    <LabelledCheckbox checked={advisoryFilter.deprecated} onChange={deprecated => dispatch({ type: 'advisoryFilterChanged', filter: { deprecated } })} disabled={initializing}>{t('Deprecated')}</LabelledCheckbox>
                    {refreshButton}
                </div>
            </div>

            <TwoPanel
                onKeyDown={handleKeyDown}
                selection={selectedPackage && withSourceVersions(selectedPackage, listSource)}
                left={(
                    <>
                <PackageList
                    getAdvisory={advisoryOf}
                    includePrerelease={includePrerelease}
                    packages={filteredPackages}
                    // Until the first data comes (Initializing...) the list is loading, not empty
                    loading={loading || initializing}
                    emptyMessage={t('No packages installed')}
                    loadingMessage={t('Loading installed packages...')}
                    selectedIndex={selectedIndex}
                    selectedPackage={selectedPackage}
                    selectedItemRef={selectedItemRef}
                    onPackageSelect={selectPackageWithDetails}
                    getPackageIconUrl={getPackageIconUrl}
                    title={t('Top-level packages')}
                    getNote={waitingForDetails}
                    getRowContext={packageRowContext}
                    isBlocked={updatesBlocked}
                    isUnmapped={unmapped}
                />
                {filteredTransitive.length > 0 && (
                    <PackageList
                        getAdvisory={advisoryOf}
                        includePrerelease={includePrerelease}
                        packages={filteredTransitive}
                        emptyMessage=""
                        selectedIndex={selectedIndex}
                        selectedPackage={selectedPackage}
                        selectedItemRef={selectedItemRef}
                        onPackageSelect={selectPackageWithDetails}
                        getPackageIconUrl={getPackageIconUrl}
                        title={t('Transitive packages')}
                        isUnmapped={unmapped}
                        collapsed={!transitiveShown}
                        onToggleCollapsed={() => dispatch({ type: 'transitiveToggled' })}
                        indexOffset={filteredPackages.length}
                        getNote={pkg => pkg.projects && t(pkg.projects.length === 1 ? 'Transitive, in {0} project' : 'Transitive, in {0} projects', pkg.projects.length)}
                    />
                )}
                    </>
                )}
            >
                {selectedPackage => (
                    <>
                    <NugetHeader selectedPackage={selectedPackage} />
                    {selectedPackage.transitiveReferencedBy && (
                        <div style={{ fontSize: '12px', color: 'var(--vscode-descriptionForeground)', marginBottom: '12px' }}>
                            {t('Only referenced through other packages. Hover the version of a project below to see how it gets it.\nInstall it to reference it directly, e.g. to use a newer version.')}
                        </div>
                    )}
                    {/* A vulnerable transitive package: update the package that brings it (#172) */}
                    {selectedPackage.transitiveReferencedBy && (() => {
                        const advisory = advisoryOf(selectedPackage);
                        return advisory?.vulnerabilities?.length ? (
                            <VulnerabilityFix
                                selectedPackage={selectedPackage}
                                advisory={advisory}
                                projectPaths={(data.projects ?? []).map(project => project.path)}
                                installedPackages={ensureArray(data.installedPackages)}
                                onInstall={handleInstallPackage}
                                disabled={initializing || loading}
                            />
                        ) : null;
                    })()}
                    {centralNoteBlock(selectedPackage)}
                    <ProjectList
                        selectedPackage={selectedPackage}
                        projects={data.projects || []}
                        transitivePackages={data.transitivePackages ?? undefined}
                        advisories={advisories}
                        selectedProjects={selectedProjects}
                        setSelectedProjects={setSelectedProjects}
                        initializing={initializing}
                    />
                    <PackageActions
                        selectedPackage={selectedPackage}
                        selectedVersion={selectedVersion}
                        selectedProjects={selectedProjects}
                        initializing={initializing}
                        loading={loading}
                        totalProjects={data.projects?.length || 0}
                        onVersionChange={handleVersionChange}
                        onInstallUpdate={handleInstallPackage}
                        onUninstall={handleUninstallPackage}
                        getVersionOptions={getVersionOptions}
                        projects={data.projects}
                        canUninstall={!selectedPackage.transitiveReferencedBy}
                        onSetForProjectOnly={canSetForProjectOnly(selectedPackage, data.projects, selectedProjects) ? handleSetForProjectOnly : undefined}
                    />
                    <NugetDetails
                        selectedPackage={selectedPackage}
                        packageReadmes={packageReadmes}
                        advisory={advisoryOf(selectedPackage)}
                        mappedSources={mappedSourcesOf(selectedPackage)}
                    />
                    </>
                )}
            </TwoPanel>
        </div>
    );

    const updatesView = (
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
            {/* Search and Filter */}
            <div style={{
                paddingBottom: '12px',
                borderBottom: '1px solid var(--vscode-panel-border)',
                background: 'var(--vscode-editor-background)'
            }}>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <TextField
                        value={filterTerm}
                        onChange={setFilterTerm}
                        placeholder={initializing ? t('Initializing...') : t('Filter packages with updates...')}
                        disabled={initializing}
                        style={{ flex: 1 }}
                    />
                    <Button
                        onClick={handleBulkUpdate}
                        disabled={
                            initializing ||
                            loading ||
                            selectedUpdatesCount === 0
                        }
                        appearance="primary"
                    >
                        {selectedUpdatesCount > 0 ? t('Update Selected ({0})', selectedUpdatesCount) : t('Update Selected')}
                    </Button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                    {sizeButton('patch', count => count > 0 ? t('Update Patch ({0})', count) : t('Update Patch'))}
                    {sizeButton('minor', count => count > 0 ? t('Update Minor ({0})', count) : t('Update Minor'))}
                    {sizeButton('major', count => count > 0 ? t('Update All ({0})', count) : t('Update All'))}
                </div>
                {/* wraps as on Installed: a narrow editor or a long feed name moves Select all to the next line instead of past the edge */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px 16px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {listSourceSelect}
                        <LabelledCheckbox checked={includePrerelease} onChange={setIncludePrerelease} disabled={initializing}>{t('Include prerelease')}</LabelledCheckbox>
                    {refreshButton}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Checkbox
                            checked={getSelectAllState()}
                            onChange={handleSelectAllUpdates}
                            disabled={initializing || filteredUpdates.length === 0}
                        >
                            {t('Select all')}
                        </Checkbox>
                    </div>
                </div>
            </div>

            <TwoPanel
                onKeyDown={handleKeyDown}
                selection={selectedPackage && fromChosenFeed(selectedPackage)}
                left={(
                <PackageList
                    getAdvisory={advisoryOf}
                    includePrerelease={includePrerelease}
                    packages={filteredUpdates}
                    // Until the first data comes (Initializing...) the list is loading, not empty
                    // ... and while the feeds are asked (#199): only they know the newer versions
                    loading={loading || initializing || updatesReading}
                    emptyMessage={t('No updates available')}
                    loadingMessage={feedsPending > 0
                        ? t(feedsPending === 1 ? 'Checking {0} package source...' : 'Checking {0} package sources...', feedsPending)
                        : t('Checking for updates...')}
                    selectedIndex={selectedIndex}
                    selectedPackage={selectedPackage}
                    selectedItemRef={selectedItemRef}
                    onPackageSelect={selectPackageWithDetails}
                    getPackageIconUrl={getPackageIconUrl}
                    showUpdateInfo={true}
                    getVersionChangeText={getVersionChangeText}
                    getUpdateSize={pkg => updateSizeOf(pkg, includePrerelease)}
                    title={t('Updates')}
                    getRowContext={packageRowContext}
                    isBlocked={updatesBlocked}
                    showCheckboxes={true}
                    onPackageToggle={handlePackageToggle}
                />
                )}
            >
                {selectedPackage => (
                    <>
                    <NugetHeader selectedPackage={selectedPackage} />
                    {centralNoteBlock(selectedPackage)}
                    <ProjectList
                        selectedPackage={selectedPackage}
                        projects={data.projects || []}
                        transitivePackages={data.transitivePackages ?? undefined}
                        advisories={advisories}
                        selectedProjects={selectedProjects}
                        setSelectedProjects={setSelectedProjects}
                        initializing={initializing}
                        projectPath={data.projectPath}
                    />
                    <PackageActions
                        selectedPackage={selectedPackage}
                        selectedVersion={selectedVersion}
                        selectedProjects={selectedProjects}
                        initializing={initializing}
                        loading={loading}
                        totalProjects={data.projects?.length || 0}
                        onVersionChange={handleVersionChange}
                        onInstallUpdate={handleInstallPackage}
                        onUninstall={handleUninstallPackage}
                        getVersionOptions={getVersionOptions}
                        projects={data.projects}
                        onSetForProjectOnly={canSetForProjectOnly(selectedPackage, data.projects, selectedProjects) ? handleSetForProjectOnly : undefined}
                    />

                    {selectedProjects.size === 0 && (
                        <div style={{
                            fontSize: '12px',
                            color: 'var(--vscode-descriptionForeground)',
                            marginBottom: '16px',
                            fontStyle: 'italic'
                        }}>
                            {t('Select one or more projects to install to')}
                        </div>
                    )}

                    <NugetDetails
                        selectedPackage={selectedPackage}
                        packageReadmes={packageReadmes}
                        advisory={advisoryOf(selectedPackage)}
                        mappedSources={mappedSourcesOf(selectedPackage)}
                    />
                    </>
                )}
            </TwoPanel>
        </div>
    );

    // Only show consolidate tab if there are multiple projects
    const shouldShowConsolidate = (data.projects?.length || 0) > 1;

    const tabs = [
        { id: 'browse', label: t('Browse') },
        { id: 'installed', label: t('Installed') },
        { id: 'updates', label: t('Updates') },
        ...(shouldShowConsolidate ? [{ id: 'consolidate', label: t('Consolidate') }] : []),
        ...(data.manageSources ? [{ id: 'sources', label: t('Sources') }] : [])
    ];

    // Switch to installed tab if currently on consolidate but it's hidden
    React.useEffect(() => {
        if (activeTab === 'consolidate' && !shouldShowConsolidate) {
            setActiveTab('installed');
        }
    }, [activeTab, shouldShowConsolidate]);

    // Load consolidate data when consolidate tab is accessed
    React.useEffect(() => {
        if (activeTab === 'consolidate' && shouldShowConsolidate && !consolidateLoaded && !consolidateLoading) {
            dispatch({ type: 'consolidateRequested' });
            sendToNuGetBackend({
                type: 'getConsolidatePackages',
                payload: {
                    includePrerelease: includePrerelease
                }
            });
        }
        // Asked once when the tab opens, with the prerelease choice of that moment
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, shouldShowConsolidate, consolidateLoaded, consolidateLoading]);

    const rightSidePanel = (
        <div style={{
            flex: 1,
            padding: '16px',
            overflow: 'auto'
        }}>
            {selectedPackage ? (
                <div>
                    <NugetHeader selectedPackage={selectedPackage} />
                    <ProjectList
                        selectedPackage={selectedPackage}
                        projects={data.projects || []}
                        transitivePackages={data.transitivePackages ?? undefined}
                        advisories={advisories}
                        selectedProjects={selectedProjects}
                        setSelectedProjects={setSelectedProjects}
                        initializing={initializing}
                        projectPath={data.projectPath}
                    />
                    <PackageActions
                        selectedPackage={selectedPackage}
                        selectedVersion={selectedVersion}
                        selectedProjects={selectedProjects}
                        initializing={initializing}
                        loading={loading}
                        onVersionChange={handleVersionChange}
                        onInstallUpdate={handleInstallPackage}
                        onUninstall={handleUninstallPackage}
                        getVersionOptions={getVersionOptions}
                        projects={data.projects}
                    />

                    {selectedProjects.size === 0 && (
                        <div style={{
                            fontSize: '12px',
                            color: 'var(--vscode-descriptionForeground)',
                            marginBottom: '16px',
                            fontStyle: 'italic'
                        }}>
                            {t('Select one or more projects to install to')}
                        </div>
                    )}

                    <NugetDetails
                        selectedPackage={selectedPackage}
                        packageReadmes={packageReadmes}
                        advisory={advisoryOf(selectedPackage)}
                                mappedSources={mappedSourcesOf(selectedPackage)}
                    />
                </div>
            ) : (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    height: '100%',
                    color: 'var(--vscode-descriptionForeground)',
                    fontStyle: 'italic'
                }}>
                    {t('Select a package to view details')}
                </div>
            )}
        </div>
    );

    const consolidateView = (
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
            {/* Search and Filter */}
            <div style={{
                paddingBottom: '12px',
                borderBottom: '1px solid var(--vscode-panel-border)',
                background: 'var(--vscode-editor-background)'
            }}>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <TextField
                        value={filterTerm}
                        onChange={setFilterTerm}
                        placeholder={initializing ? t('Initializing...') : t('Filter packages to consolidate...')}
                        disabled={initializing}
                        style={{ flex: 1 }}
                    />
                    {refreshButton}
                    <Button
                        onClick={handleBulkConsolidate}
                        disabled={
                            initializing ||
                            loading ||
                            consolidateLoading ||
                            selectedConsolidateCount === 0
                        }
                        appearance="primary"
                    >
                        {selectedConsolidateCount > 0 ? t('Consolidate ({0})', selectedConsolidateCount) : t('Consolidate')}
                    </Button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px 16px', flexWrap: 'wrap' }}>
                    {listSourceSelect}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Checkbox
                            checked={getSelectAllConsolidateState()}
                            onChange={handleSelectAllConsolidate}
                            disabled={initializing || consolidateLoading || filteredConsolidate.length === 0}
                        >
                            {t('Select all')}
                        </Checkbox>
                    </div>
                </div>
            </div>

            {/* Two-Panel Layout */}
            <div style={{
                display: 'flex',
                minHeight: 0,
                flex: 1,
                border: '1px solid var(--vscode-panel-border)',
                borderTop: 'none'
            }}>
                {/* Left Panel - Package List */}
                <div
                    style={{
                        width: '40%',
                        borderRight: '1px solid var(--vscode-panel-border)',
                        overflow: 'auto',
                        overscrollBehavior: 'contain',
                        maxHeight: '100%'
                    }}
                >
                    <PackageList
                        getAdvisory={advisoryOf}
                        includePrerelease={includePrerelease}
                        packages={filteredConsolidate}
                        loading={consolidateLoading}
                        emptyMessage={consolidateLoaded ? t('No packages need consolidation') : t('Loading consolidation data...')}
                        loadingMessage={t('Loading consolidation data...')}
                        selectedIndex={selectedIndex}
                        selectedPackage={selectedPackage}
                        selectedItemRef={selectedItemRef}
                        onPackageSelect={selectPackageWithDetails}
                        getPackageIconUrl={getPackageIconUrl}
                        showCheckboxes={true}
                        onPackageToggle={handleConsolidatePackageToggle}
                        title={t('Consolidate')}
                    />
                </div>

                {/* Right Panel - Package Details */}
                <div style={{ width: '60%', overflow: 'auto' }}>
                    {rightSidePanel}
                </div>
            </div>
        </div>
    );

    const sourcesView = (
        <SourcesView
            sources={managedSources}
            error={sourcesError}
            onAdd={(name, url, location) => sendToNuGetBackend({ type: 'addSource', payload: { name, url, location } })}
            onRemove={name => sendToNuGetBackend({ type: 'removeSource', payload: { name } })}
            onSetEnabled={(name, enabled) => sendToNuGetBackend({ type: 'setSourceEnabled', payload: { name, enabled } })}
            onPickFolder={() => sendToNuGetBackend({ type: 'pickSourceFolder' })}
            onMoveTokens={() => sendToNuGetBackend({ type: 'moveTokensToSecretStorage' })}
            pickedFolder={pickedFolder}
        />
    );

    // Read the sources when the tab opens
    useEffect(() => {
        if (activeTab === 'sources' && data.manageSources) {
            sendToNuGetBackend({ type: 'getSources' });
        }
    }, [activeTab, data.manageSources]);

    const views = [
        { id: 'browse', content: browseView },
        { id: 'installed', content: installedView },
        { id: 'updates', content: updatesView },
        { id: 'consolidate', content: consolidateView },
        { id: 'sources', content: sourcesView }
    ];

    const shouldShowLoadingBar = loading || initializing || consolidateLoading || updatesReading;

    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', position: 'relative' }}>
            <LoadingBar visible={shouldShowLoadingBar} />
            {/* Installs, uninstalls, updates and consolidations, for screen readers: the loading bar alone says nothing (always there, so
                a change is read out) */}
            <div role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>
                {announcement}
            </div>
            {stale && (
                <div role="status" style={{ padding: '4px 12px', fontSize: '12px', color: 'var(--vscode-descriptionForeground)' }}>
                    {t('Showing the last result while the lists are read again...')}
                </div>
            )}
            {errorMessage && (
                <div role="alert" style={{
                    display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 12px', fontSize: '12px',
                    background: 'var(--vscode-inputValidation-errorBackground)', border: '1px solid var(--vscode-inputValidation-errorBorder)',
                    color: 'var(--vscode-foreground)'
                }}>
                    <span style={{ flex: 1 }}>{errorMessage}</span>
                    <Button onClick={() => dispatch({ type: 'errorDismissed' })} appearance="secondary">{t('Dismiss')}</Button>
                </div>
            )}
            {(data.sourceProblems?.length ?? 0) > 0 && !initializing && (
                // A feed that is down, slow or refusing: the lists may lack its versions and updates (an empty Updates is not "up to date")
                <div role="alert" data-testid="source-problems" style={{
                    display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 12px', fontSize: '12px',
                    background: 'var(--vscode-inputValidation-warningBackground)', border: '1px solid var(--vscode-inputValidation-warningBorder)',
                    color: 'var(--vscode-foreground)'
                }}>
                    <span style={{ flex: 1 }}>
                        {t('Some package sources could not be read; the lists may lack their versions and updates:')}{' '}
                        {data.sourceProblems!.map(problem => `${problem.source} ${problem.problem}`).join('; ')}
                    </span>
                    <Button onClick={refresh} disabled={loading} appearance="secondary">{t('Refresh')}</Button>
                </div>
            )}
            <TabPanels tabs={tabs} views={views} activeTab={activeTab} onTabChange={setActiveTab} />
        </div>
    );
};
