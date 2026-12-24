import React, { useEffect, useState, useRef } from 'react';
import { Panels, TextField, Button, Checkbox, Icon } from 'vscrui';
import { Select } from '../shared/Select';
import { logger } from '../shared/logger';
import { LoadingBar } from '../shared/LoadingBar';
import { t } from '../shared/i18n';
import { ensureArray, formatAuthors } from './shared';
import { sendToBackend } from '../shared/backend';
import NugetDetails from './components/NugetDetails';
import NugetHeader from './components/NugetHeader';
import { PackageActions } from './components/PackageActions';
import ProjectList from './components/ProjectList';
import { PackageList } from './components/PackageList';
import { SourcesView } from './components/SourcesView';
import { TwoPanel } from './components/TwoPanel';
import { LabelledCheckbox } from './components/LabelledCheckbox';
import { LateSources, LocalNuGetPackage, ManagedSource, PackageAdvisories, PackageAdvisory, ProjectInfo } from '../../types/nuget';
import { advisoryAcrossVersions, passesAdvisoryFilter } from './advisoryView';
import { mappedSources } from '../../services/nuget/packageSourceMapping';
import { VersionUtils } from '../../services/shared/versionUtils';
import { NuGetViewData, UICmd } from '../../types/commands/ui';
import { canSetForProjectOnly, centralNote } from './versionLabels';
import { OpenAt, openAtTarget } from './openAt';
import { withLateSources, withSourceVersions } from './sourceVersions';
import { baseVersion } from '../../services/nuget/versionRange';
import { offeredVersions, packageRowContext, pendingUpdate, rangeNote, updatesBlocked, updateTarget } from './blockedUpdates';

const log = logger('NuGetReact');

/** The fresh list with the ticks of the shown one: a package ticked before is ticked still, one no longer listed is gone */
function keepTicks<L extends LocalNuGetPackage[] | null | undefined>(fresh: L, shown: LocalNuGetPackage[] | null | undefined): L {
    const ticked = new Set(ensureArray(shown).filter(pkg => pkg.selected).map(pkg => pkg.id));
    return (ticked.size === 0 || !fresh ? fresh : fresh.map(pkg => ticked.has(pkg.id) ? { ...pkg, selected: true } : pkg)) as L;
}

export const App: React.FC = () => {
    const [data, setData] = useState<NuGetViewData>({
        installedPackages: [],
        searchResults: [],
        updatesAvailable: [],
        consolidatePackages: []
    });
    const [searchTerm, setSearchTerm] = useState('');
    const [hasSearched, setHasSearched] = useState(false);
    const [loading, setLoading] = useState(false);
    // What the host reported as failed (a search, or anything it could not do); shown above the tabs until dismissed
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    // The package source Browse searches ('' = all enabled sources)
    const [selectedSource, setSelectedSource] = useState('');
    const [initializing, setInitializing] = useState(true);
    // The lists shown are those of the last time, the new ones are on their way (nothing can be changed until they are here)
    const [stale, setStale] = useState(false);
    // The number of the last search sent: answers carry it back
    const searchRequest = useRef(0);
    // Update... on a package in the Solution Explorer: where to land once the data is there; and whether fresh data came
    const [openAt, setOpenAt] = useState<OpenAt | null>(null);
    const [freshData, setFreshData] = useState(false);
    // Starts as the setting shinobi.nuget.includePrerelease says (passed on the root element)
    const [includePrerelease, setIncludePrerelease] = useState(() => document.getElementById('root')?.dataset.includePrerelease === 'true');
    const [activeTab, setActiveTab] = useState('installed');
    // The message handler is set up once: it reads the shown tab from here
    const activeTabRef = useRef(activeTab);
    useEffect(() => {
        activeTabRef.current = activeTab;
    }, [activeTab]);
    // Vulnerabilities and deprecations of the installed versions: read apart from the lists, since asking the feeds takes a while
    const [advisories, setAdvisories] = useState<PackageAdvisories>({});
    // The Sources tab (setting shinobi.nuget.packageSources)
    const [managedSources, setManagedSources] = useState<readonly ManagedSource[] | undefined>(undefined);
    const [sourcesError, setSourcesError] = useState<string | undefined>(undefined);
    // The folder Browse... picked for a new source's address (a new object each time, so the same folder picked twice fills it again)
    const [pickedFolder, setPickedFolder] = useState<{ path: string } | undefined>(undefined);
    const [advisoryFilter, setAdvisoryFilter] = useState({ vulnerable: false, deprecated: false });
    const advisoryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const mappedSourcesOf = (pkg: LocalNuGetPackage | null | undefined): string[] | undefined =>
        pkg && data.sourceMapping ? mappedSources(data.sourceMapping, pkg.id) : undefined;
    const advisoryOf = (pkg: LocalNuGetPackage | null | undefined): PackageAdvisory | undefined =>
        pkg ? advisoryAcrossVersions(advisories, pkg.id, pkg.versionsInUse, (pkg as { version?: string }).version ?? pkg.currentVersion) : undefined;
    // Visual Studio's "Transitive packages" section starts collapsed
    const [transitiveExpanded, setTransitiveExpanded] = useState(false);
    const [consolidateLoading, setConsolidateLoading] = useState(false);
    const [consolidateLoaded, setConsolidateLoaded] = useState(false);
    const [selectedPackage, setSelectedPackage] = useState<LocalNuGetPackage | null>(null);
    const selectedPackageRef = useRef<LocalNuGetPackage | null>(null);
    /** Feeds that answered after a list was read, by package id: also joined into the lists that come later (until Refresh) */
    const lateSourcesRef = useRef(new Map<string, LateSources>());
    // The packages the running consolidation was asked for: its end unticks these, not one ticked since
    const consolidating = useRef<Set<string>>(new Set());

    // Keep ref in sync with state
    useEffect(() => {
        selectedPackageRef.current = selectedPackage;
    }, [selectedPackage]);
    const [selectedIndex, setSelectedIndex] = useState<number>(-1);
    const [filterTerm, setFilterTerm] = useState('');
    const [selectedProjects, setSelectedProjects] = useState<Set<string>>(new Set());
    const [selectedVersion, setSelectedVersion] = useState('');
    const selectedItemRef = React.useRef<HTMLDivElement>(null);
    const [packageIcons, setPackageIcons] = useState<Map<string, string>>(new Map());
    const [requestedIcons, setRequestedIcons] = useState<Set<string>>(new Set());
    const [failedIcons, setFailedIcons] = useState<Set<string>>(new Set());
    const [packageReadmes, setPackageReadmes] = useState<Map<string, string>>(new Map());
    const [requestedReadmes, setRequestedReadmes] = useState<Set<string>>(new Set());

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

    // The package source of Installed, Updates and Consolidate ('' = all), one choice for the three as Visual Studio's one dropdown. Updates and
    // Consolidate show the packages that feed has (the ones to update from your own feed, say); Installed lists every package, with that feed's versions
    const [listSource, setListSource] = useState('');
    // Compute filtered package lists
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

    // Fetch data when includePrerelease changes
    useEffect(() => {
        sendToBackend({ type: 'getNuGetData', payload: { includePrerelease } });
    }, [includePrerelease]);

    // Set up message listener (only once)
    useEffect(() => {
        const handleMessage = (event: MessageEvent) => {
            const message = event.data as UICmd;
            log.debug('NuGet React: Received message:', message);

            switch (message.type) {
                case 'nugetOpenAt':
                    setOpenAt(message.payload);
                    break;

                case 'nugetData':
                    log.debug('NuGet React: Setting data to:', message.payload);
                    // One request for a burst of data messages (an install sends several)
                    clearTimeout(advisoryTimer.current);
                    advisoryTimer.current = setTimeout(() => sendToBackend({ type: 'getPackageAdvisories' }), 800);
                    // Backend now sends properly grouped data; with the feeds that answered late (a list read before their answer came
                    // would lose them: the answer can come before the list does)
                    const late = [...lateSourcesRef.current.values()];
                    const safeData = late.length === 0 ? message.payload : {
                        ...message.payload,
                        installedPackages: withLateSources(message.payload.installedPackages, late),
                        transitivePackages: withLateSources(message.payload.transitivePackages, late),
                        updatesAvailable: withLateSources(message.payload.updatesAvailable, late),
                        consolidatePackages: message.payload.consolidatePackages && withLateSources(message.payload.consolidatePackages, late),
                    };

                    log.debug('NuGet React: Processed installed packages:', safeData.installedPackages);
                    log.debug('NuGet React: Processed consolidate packages:', safeData.consolidatePackages);

                    // The host sends no search results and no consolidate list with a refresh (after an install, a restore): keep what is shown.
                    // A refresh also comes unasked (a props file changed, an evaluation ended): the ticked packages stay ticked
                    setData(prev => ({
                        ...safeData,
                        updatesAvailable: keepTicks(safeData.updatesAvailable, prev.updatesAvailable),
                        searchResults: safeData.searchResults?.length ? safeData.searchResults : prev.searchResults,
                        consolidatePackages: safeData.consolidatePackages?.length ? keepTicks(safeData.consolidatePackages, prev.consolidatePackages) : prev.consolidatePackages,
                        sources: safeData.sources ?? prev.sources,
                        sourceMapping: safeData.sourceMapping ?? prev.sourceMapping,
                        manageSources: safeData.manageSources ?? prev.manageSources,
                    }));

                    // Try to preserve selected package after data refresh, or auto-select first package
                    if (selectedPackageRef.current) {
                        // Find the same package in updated data to preserve selection (check all arrays)
                        // For Browse tab, we need to check the enhanced search results too
                        const freshEnhancedResults = enhanceWithInstalledInfo(safeData.searchResults, safeData.installedPackages);

                        log.debug('NuGet React: Looking for package in refresh data:', {
                            selectedPackageId: selectedPackageRef.current.id,
                            installedPackagesCount: safeData.installedPackages?.length ?? 0,
                            installedPackageIds: safeData.installedPackages?.map(p => p.id) ?? []
                        });

                        const updatedPackage =
                            safeData.installedPackages?.find(pkg => pkg.id === selectedPackageRef.current!.id) ||
                            safeData.transitivePackages?.find(pkg => pkg.id === selectedPackageRef.current!.id) ||
                            freshEnhancedResults?.find(pkg => pkg.id === selectedPackageRef.current!.id) ||
                            safeData.updatesAvailable?.find(pkg => pkg.id === selectedPackageRef.current!.id);

                        if (updatedPackage) {
                            log.debug('NuGet React: Preserving selection after data refresh:', {
                                packageId: updatedPackage.id,
                                oldVersion: selectedPackageRef.current.currentVersion,
                                newVersion: updatedPackage.currentVersion
                            });
                            setSelectedPackage(updatedPackage);
                        } else {
                            // Keep the existing selection even if not found in fresh data
                            // This handles cases where data refresh timing might cause temporary mismatches
                            log.warn('NuGet React: Package not found in fresh data, keeping existing selection:', {
                                selectedPackageId: selectedPackageRef.current.id,
                                availablePackages: safeData.installedPackages?.map(p => ({ id: p.id, version: p.version }))
                            });
                        }
                    } else if (activeTabRef.current === 'installed' && safeData.installedPackages && safeData.installedPackages.length > 0) {
                        // Auto-select the first installed package when the data loads with Installed shown (not on another tab: Updates
                        // showed the details of an installed package without an update beside its list)
                        log.debug('NuGet React: Auto-selecting package:', safeData.installedPackages[0]);
                        setSelectedPackage(safeData.installedPackages[0]);
                    }

                    // Mark initialization as complete (not with the data of the last time: it stays read-only until the new data comes)
                    setInitializing(!!message.payload.stale);
                    setStale(!!message.payload.stale);
                    if (!message.payload.stale) {
                        setFreshData(true);
                    }
                    break;
                case 'searchResults':
                    // The answer to an older search (a new one was started while it ran): the newer one is on its way
                    if (message.payload?.requestId !== undefined && message.payload.requestId !== searchRequest.current) {
                        break;
                    }
                    const searchResults = message.payload?.searchResults;
                    log.debug('NuGet React: Setting searchResults to:', searchResults);
                    setData(prev => ({ ...prev, searchResults: ensureArray(searchResults) }));
                    setLoading(false);
                    setHasSearched(true);
                    // A failed search arrives as an empty list with the reason: say so instead of "No results found"
                    setErrorMessage(message.payload?.error ? t('Search failed: {0}', message.payload.error) : null);
                    break;
                case 'error':
                    // Nothing is waiting any more: the loading bar stops and the buttons work again
                    setLoading(false);
                    setConsolidateLoading(false);
                    setInitializing(false);
                    setErrorMessage(message.payload.message);
                    break;
                case 'packageSources':
                    setManagedSources(message.payload.sources);
                    setSourcesError(message.payload.error);
                    // The dropdown of Browse follows
                    setData(prev => ({ ...prev, sources: message.payload.sources.filter(source => source.enabled).map(source => ({ name: source.name })) }));
                    break;
                case 'sourceFolderPicked':
                    setPickedFolder({ path: message.payload.path });
                    break;
                case 'packageAdvisories':
                    setAdvisories(message.payload.advisories);
                    break;
                case 'packageSourceVersions': {
                    // A feed that answered after the lists were read: its versions for the Package source dropdown
                    const late = message.payload.packages;
                    for (const entry of late) {
                        lateSourcesRef.current.set(entry.id.toLowerCase(), entry);
                    }
                    setData(prev => ({
                        ...prev,
                        installedPackages: withLateSources(prev.installedPackages, late),
                        transitivePackages: withLateSources(prev.transitivePackages, late),
                        updatesAvailable: withLateSources(prev.updatesAvailable, late),
                        consolidatePackages: prev.consolidatePackages && withLateSources(prev.consolidatePackages, late),
                    }));
                    setSelectedPackage(prev => prev ? withLateSources([prev], late)[0] : prev);
                    break;
                }
                case 'packageIcon':
                    if (message.payload.packageId && message.payload.version) {
                        const iconKey = `${message.payload.packageId}@${message.payload.version}`;
                        const packageKey = message.payload.packageId.toLowerCase(); // Use only package ID for caching

                        if (message.payload.iconUri) {
                            setPackageIcons(prev => {
                                const newMap = new Map(prev);
                                newMap.set(packageKey, message.payload.iconUri!);
                                return newMap;
                            });
                            log.debug(`Icon received for ${iconKey}: success`);
                        } else {
                            // Mark this package as having no icon to avoid future requests
                            setFailedIcons(prev => new Set(prev).add(packageKey));
                            log.debug(`Icon failed for ${iconKey} - won't retry`);
                        }
                    }
                    break;
                case 'packageReadme':
                    if (message.payload.packageId && message.payload.version) {
                        const readmeKey = `${message.payload.packageId}@${message.payload.version}`;
                        const packageKey = message.payload.packageId.toLowerCase();

                        if (message.payload.readmeUrl) {
                            setPackageReadmes(prev => {
                                const newMap = new Map(prev);
                                newMap.set(packageKey, message.payload.readmeUrl!);
                                return newMap;
                            });
                            log.debug(`README URL received for ${readmeKey}: ${message.payload.readmeUrl}`);
                        } else {
                            log.debug(`README not available for ${readmeKey}`);
                        }
                    }
                    break;
                case 'installComplete':
                case 'uninstallComplete':
                    // Clear loading state when install/uninstall operations complete
                    setLoading(false);
                    log.debug(`NuGet React: ${message.type} - success: ${message.payload.success}`);

                    // The host sends fresh data after a successful change
                    break;
                case 'bulkUpdateComplete':
                    // Handle bulk update completion
                    setLoading(false);
                    log.debug(`NuGet React: Bulk update complete - success: ${message.payload.success}`);

                    // Refresh data and clear selections after successful bulk update
                    if (message.payload.success) {
                        // Clear all selections after successful update
                        setData(prevData => ({
                            ...prevData,
                            updatesAvailable: prevData.updatesAvailable?.map(p => ({ ...p, selected: false })) ?? []
                        }));
                    }
                    break;

                case 'bulkConsolidateComplete':
                    // Handle bulk consolidate completion
                    setLoading(false);
                    log.debug(`NuGet React: Bulk consolidate complete - success: ${message.payload.success}`);

                    // Refresh data and clear selections after successful bulk consolidate
                    if (message.payload.success) {
                        log.debug(`NuGet React: Refreshing data after successful bulk consolidate`);
                        // Reset consolidate loaded state to trigger a fresh reload
                        setConsolidateLoaded(false);
                        // Untick what was consolidated: the new list comes before the end (the other tabs are refreshed in between),
                        // and a package ticked in it meanwhile stays ticked
                        const done = consolidating.current;
                        setData(prevData => ({
                            ...prevData,
                            consolidatePackages: prevData.consolidatePackages?.map(p => done.has(p.id) ? { ...p, selected: false } : p) || []
                        }));
                    }
                    break;
                case 'consolidatePackages':
                    log.debug('NuGet React: Received consolidate packages:', message.payload.consolidatePackages);
                    // The list read again (Refresh, after a consolidation) can answer after a package was ticked: the tick stays
                    setData(prev => ({ ...prev, consolidatePackages: keepTicks(ensureArray(message.payload.consolidatePackages), prev.consolidatePackages) }));
                    setConsolidateLoading(false);
                    setConsolidateLoaded(true);
                    break;
            }
        };

        window.addEventListener('message', handleMessage);
        return () => window.removeEventListener('message', handleMessage);
    }, []);

    // Handle filter changes - reset selection if current package is not visible
    useEffect(() => {
        if (selectedPackage && filterTerm) {
            const filteredPackages = filterPackages(ensureArray(data.installedPackages), filterTerm);

            // If selected package is not in filtered results, select first filtered package
            if (!filteredPackages.find(pkg => pkg.id === selectedPackage.id)) {
                setSelectedPackage(filteredPackages.length > 0 ? filteredPackages[0] : null);
            }
        }
    }, [filterTerm, data.installedPackages, selectedPackage]);

    // Reset selected projects and version when package changes
    useEffect(() => {
        setSelectedProjects(new Set());
        setSelectedVersion('');
    }, [selectedPackage?.id]);

    // Batch load icons and READMEs when packages are available
    useEffect(() => {
        const packagesToLoad = activeTab === 'browse'
            ? ensureArray(data.searchResults)
            : [...ensureArray(data.installedPackages), ...(transitiveExpanded ? ensureArray(data.transitivePackages) : [])];

        packagesToLoad.forEach((pkg) => {
            requestPackageIcon(pkg);
            requestPackageReadme(pkg);
        });
        // The request functions are new on every render; what they read is in the list
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data.searchResults, data.installedPackages, data.transitivePackages, transitiveExpanded, activeTab, packageIcons, requestedIcons, failedIcons, packageReadmes, requestedReadmes]);

    const handleSearch = (source: string = selectedSource) => {
        if (searchTerm.trim()) {
            log.debug('Frontend: Starting search for:', searchTerm);
            setLoading(true);
            setErrorMessage(null);
            sendToBackend({
                type: 'searchPackages',
                payload: {
                    query: searchTerm,
                    ...(source ? { source } : {}),
                    requestId: ++searchRequest.current,
                }
            });
            log.debug('Frontend: Search message sent to backend');
        }
    };

    const handleInstallPackage = (pkg: LocalNuGetPackage, projects: string[], version: string) => {
        setLoading(true);
        sendToBackend({
            type: 'installPackage',
            payload: {
                package: pkg,
                projects: projects,
                version: version,
                includePrerelease
            }
        });
    };

    // Central Package Management: a VersionOverride in the selected projects instead of a new central version
    const handleSetForProjectOnly = (pkg: LocalNuGetPackage, projects: string[], version: string) => {
        setLoading(true);
        sendToBackend({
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
        setLoading(true);
        sendToBackend({
            type: 'uninstallPackage',
            payload: {
                package: pkg,
                projects: projects,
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

    // Helper function to request package icon from backend
    const requestPackageIcon = (pkg: LocalNuGetPackage): void => {
        const packageKey = pkg.id.toLowerCase();

        // Skip if we already have the icon, already requested it, or know it failed
        if (packageIcons.has(packageKey) ||
            requestedIcons.has(packageKey) ||
            failedIcons.has(packageKey) ||
            // a folder source's package has its own icon (or none): never nuget.org's of the same id
            pkg.folderSource ||
            !isNuGetOrgPackage(pkg)) {
            return;
        }

        // Mark as requested to prevent duplicates
        setRequestedIcons(prev => new Set(prev).add(packageKey));

        sendToBackend({
            type: 'getPackageIcon',
            payload: {
                packageId: pkg.id,
                version: pkg.currentVersion
            }
        });
    };

    // Helper function to request package README from backend
    const requestPackageReadme = (pkg: LocalNuGetPackage): void => {
        const packageKey = pkg.id.toLowerCase();

        // Skip if we already have the README or already requested it
        if (packageReadmes.has(packageKey) ||
            requestedReadmes.has(packageKey) ||
            // a folder source's package: the host reads the README from the .nupkg
            !(isNuGetOrgPackage(pkg) || pkg.folderSource)) {
            return;
        }

        // Mark as requested to prevent duplicates
        setRequestedReadmes(prev => new Set(prev).add(packageKey));

        sendToBackend({
            type: 'getPackageReadme',
            payload: {
                packageId: pkg.id,
                version: pkg.currentVersion
            }
        });
    };

    // Helper function to determine if package is from NuGet.org
    const isNuGetOrgPackage = (pkg: LocalNuGetPackage): boolean => {
        // Check if source information is available
        if (pkg.source) {
            // Check for NuGet.org URLs (both V2 and V3)
            const nugetOrgUrls = [
                'https://api.nuget.org/v3/index.json',
                'https://www.nuget.org/api/v2',
                'https://api.nuget.org/v3',
                'nuget.org'
            ];

            const source = pkg.source.toLowerCase();
            return nugetOrgUrls.some(url => source.includes(url.toLowerCase()));
        }

        // Fallback: assume NuGet.org if no source information
        // Most packages without explicit source info are likely from NuGet.org
        return true;
    };

    // Helper function to enhance search results with installed package information
    const enhanceWithInstalledInfo = (searchResults?: LocalNuGetPackage[] | null, installedPackages?: LocalNuGetPackage[] | null): LocalNuGetPackage[] => {
        // Group installed packages by ID and extract their projects array
        const installedMap = new Map<string, LocalNuGetPackage>();
        const projectsMap = new Map<string, ProjectInfo[]>();

        ensureArray(installedPackages).forEach(pkg => {
            const key = pkg.id.toLowerCase();

            // Store the package info
            if (!installedMap.has(key)) {
                installedMap.set(key, pkg);
            }

            // Use the projects array from the backend (already contains full ProjectInfo)
            if (pkg.projects && pkg.projects.length > 0) {
                projectsMap.set(key, pkg.projects);
            }
        });

        return ensureArray(searchResults).map(searchPkg => {
            const key = searchPkg.id.toLowerCase();
            const installedPkg = installedMap.get(key);
            const projects = projectsMap.get(key);

            if (installedPkg && projects && projects.length > 0) {
                // Merge installation info into search result
                return {
                    ...searchPkg,
                    projects: projects
                };
            }
            return searchPkg;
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
            setSelectedVersion(value);
        } else if (value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') {
            setSelectedVersion(value.value);
        }
    };

    // Fetch detailed package metadata when package is selected
    const selectPackageWithDetails = (pkg: LocalNuGetPackage, index: number) => {
        setSelectedPackage(pkg);
        setSelectedIndex(index);
    };

    const handlePackageToggle = (pkg: LocalNuGetPackage, checked: boolean) => {
        setData(prevData => ({
            ...prevData,
            updatesAvailable: prevData.updatesAvailable?.map(p =>
                p.id === pkg.id ? { ...p, selected: checked } : p
            ) ?? []
        }));
    };

    const handleConsolidatePackageToggle = (pkg: LocalNuGetPackage, checked: boolean) => {
        setData(prevData => ({
            ...prevData,
            consolidatePackages: prevData.consolidatePackages?.map(p =>
                p.id === pkg.id ? { ...p, selected: checked } : p
            ) || []
        }));
    };

    const handleSelectAllUpdates = (checked: boolean) => {
        // Only select/deselect the filtered packages
        const filteredPackageIds = new Set(filteredUpdates.map(pkg => pkg.id));

        setData(prevData => ({
            ...prevData,
            updatesAvailable: prevData.updatesAvailable?.map(p =>
                filteredPackageIds.has(p.id) ? { ...p, selected: checked } : p
            ) ?? []
        }));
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
            setLoading(true);
            sendToBackend({
                type: 'bulkUpdatePackages',
                payload: {
                    packages: selectedPackages,
                    includePrerelease
                }
            });
        }
    };

    // Consolidate package selection management
    const filteredConsolidate = filterPackages(ensureArray(data.consolidatePackages || []), filterTerm).filter(fromListSource);

    const handleSelectAllConsolidate = (checked: boolean) => {
        // Only select/deselect the filtered packages
        const filteredPackageIds = new Set(filteredConsolidate.map(pkg => pkg.id));

        setData(prevData => ({
            ...prevData,
            consolidatePackages: prevData.consolidatePackages?.map(p =>
                filteredPackageIds.has(p.id) ? { ...p, selected: checked } : p
            ) || []
        }));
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
            setLoading(true);
            consolidating.current = new Set(selectedPackages.map(pkg => pkg.id));
            sendToBackend({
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

    const handleKeyDown = (event: React.KeyboardEvent) => {
        const packages = getCurrentPackageList();
        if (packages.length === 0) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            const newIndex = selectedIndex < packages.length - 1 ? selectedIndex + 1 : 0;
            selectPackageWithDetails(packages[newIndex], newIndex);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            const newIndex = selectedIndex > 0 ? selectedIndex - 1 : packages.length - 1;
            selectPackageWithDetails(packages[newIndex], newIndex);
        }
    };

    // Reset selection when tab changes or search terms change
    React.useEffect(() => {
        setSelectedIndex(-1);
        setSelectedPackage(null);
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
        setOpenAt(null);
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
        lateSourcesRef.current.clear();
        sendToBackend({ type: 'refreshNuGet', payload: { includePrerelease } });
        setErrorMessage(null);
        setConsolidateLoaded(false);
        if (activeTab === 'browse' && hasSearched) {
            handleSearch();
        }
    };
    const refreshButton = (
        <span title={t('Refresh')} style={{ marginLeft: 'auto', display: 'inline-flex' }}>
            <Button onClick={refresh} disabled={loading || initializing} appearance="secondary">
                <Icon name="refresh" />
            </Button>
        </span>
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
                    >
                        <Icon name="search" />
                    </Button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <label htmlFor="nuget-source" style={{ fontSize: '13px', color: 'var(--vscode-foreground)' }}>{t('Package source:')}</label>
                    <Select id="nuget-source" aria-label={t('Package source')} value={selectedSource} options={sourceOptions} disabled={initializing}
                        onChange={source => { setSelectedSource(source); handleSearch(source); }} />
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
                    <LabelledCheckbox checked={advisoryFilter.vulnerable} onChange={vulnerable => setAdvisoryFilter(prev => ({ ...prev, vulnerable }))} disabled={initializing}>{t('Vulnerable')}</LabelledCheckbox>
                    <LabelledCheckbox checked={advisoryFilter.deprecated} onChange={deprecated => setAdvisoryFilter(prev => ({ ...prev, deprecated }))} disabled={initializing}>{t('Deprecated')}</LabelledCheckbox>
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
                    getRowContext={packageRowContext}
                    isBlocked={updatesBlocked}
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
                        collapsed={!transitiveShown}
                        onToggleCollapsed={() => setTransitiveExpanded(expanded => !expanded)}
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
                        />
                        <label style={{
                            fontSize: '13px',
                            color: 'var(--vscode-foreground)',
                            cursor: (initializing || filteredUpdates.length === 0) ? 'default' : 'pointer'
                        }} onClick={() => !initializing && filteredUpdates.length > 0 && handleSelectAllUpdates(!getSelectAllState())}>
                            {t('Select all')}
                        </label>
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
                    loading={loading || initializing}
                    emptyMessage={t('No updates available')}
                    loadingMessage={t('Checking for updates...')}
                    selectedIndex={selectedIndex}
                    selectedPackage={selectedPackage}
                    selectedItemRef={selectedItemRef}
                    onPackageSelect={selectPackageWithDetails}
                    getPackageIconUrl={getPackageIconUrl}
                    showUpdateInfo={true}
                    getVersionChangeText={getVersionChangeText}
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
            setConsolidateLoading(true);
            sendToBackend({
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
                        />
                        <label style={{
                            fontSize: '13px',
                            color: 'var(--vscode-foreground)',
                            cursor: (initializing || consolidateLoading || filteredConsolidate.length === 0) ? 'default' : 'pointer'
                        }} onClick={() => !initializing && !consolidateLoading && filteredConsolidate.length > 0 && handleSelectAllConsolidate(!getSelectAllConsolidateState())}>
                            {t('Select all')}
                        </label>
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
            onAdd={(name, url, location) => sendToBackend({ type: 'addSource', payload: { name, url, location } })}
            onRemove={name => sendToBackend({ type: 'removeSource', payload: { name } })}
            onSetEnabled={(name, enabled) => sendToBackend({ type: 'setSourceEnabled', payload: { name, enabled } })}
            onPickFolder={() => sendToBackend({ type: 'pickSourceFolder' })}
            pickedFolder={pickedFolder}
        />
    );

    // Read the sources when the tab opens
    useEffect(() => {
        if (activeTab === 'sources' && data.manageSources) {
            sendToBackend({ type: 'getSources' });
        }
    }, [activeTab, data.manageSources]);

    const views = [
        { id: 'browse', content: browseView },
        { id: 'installed', content: installedView },
        { id: 'updates', content: updatesView },
        { id: 'consolidate', content: consolidateView },
        { id: 'sources', content: sourcesView }
    ];

    const shouldShowLoadingBar = loading || initializing || consolidateLoading;

    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', position: 'relative' }}>
            <style>{`
                /* The tab strip keeps its height (left aligned), the open tab fills the rest of the editor */
                .nuget-panels { display: flex; flex-direction: column; flex-grow: 1; min-height: 0; }
                .nuget-panels .vscrui-panels__tablist { display: flex; align-self: flex-start; flex: none; }
                .nuget-panels .vscrui-panels__views { display: flex; flex-direction: row; flex-grow: 1; min-height: 0; }
                .nuget-panels .vscrui-view:not([hidden]) { display: flex; flex-grow: 1; min-height: 0; min-width: 0; }
                .nuget-panels [role="tab"][aria-selected="true"] {
                    border-bottom: 2px solid var(--vscode-focusBorder) !important;
                }
                .nuget-panels [role="tab"] {
                    border-bottom: 2px solid transparent;
                }
                .nuget-panels .tabs button[aria-selected="true"] {
                    border-bottom: 2px solid var(--vscode-focusBorder) !important;
                }
                .nuget-panels .tabs button {
                    border-bottom: 2px solid transparent;
                }
            `}</style>
            <LoadingBar visible={shouldShowLoadingBar} />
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
                    <Button onClick={() => setErrorMessage(null)} appearance="secondary">{t('Dismiss')}</Button>
                </div>
            )}
            <Panels
                className="nuget-panels"
                tabs={tabs}
                views={views}
                activeTab={activeTab}
                onTabChange={setActiveTab}
            />
        </div>
    );
};
