import * as vscode from 'vscode';
import { nugetEditorQuery, parseNuGetEditorQuery } from './nugetEditorUri';
import { Settings } from '../../services/shared/settings';
import { readSourceMapping } from '../../services/nuget/packageSourceMappingFiles';
import { configStartDir } from '../../services/nuget/feedAuth';
import * as path from 'path';
import { NuGetManagerService } from '../../services/nuget/nugetManagerService';
import { NuGetV3Service } from '../../services/nuget/nugetV3Service';
import { invalidateNuGetCaches } from '../../services/nuget/nugetCaches';
import { PackageBrowseService } from '../../services/nuget/packageBrowseService';
import { logger } from '../../core/logger';
import { NuGetWebview } from './views/NuGetWebview';
import { sendToNuGetUi } from './post';
import { dependencyPaths, readPackageGraphs } from '../../services/nuget/packageGraph';
import { vulnerabilityFixFor } from '../../services/nuget/vulnerabilityFixService';
import { NuGetBackendCmd, nugetBackendSchema } from '../../types/nugetManager';
import { receive } from '../../types/messageSchema';
import { assertNever } from '../../core/assertNever';
import type { NuGetViewData } from '../../types/nugetManager';
import { ProjectItemsService } from '../../services/project/items/projectItemsService';

import { ensureActiveSolution, handleSources, handleSearchPackages, getNuGetData, handleGetConsolidatePackages, handleInstallPackage, handleUninstallPackage, handleBulkUpdatePackages, handleBulkConsolidatePackages, getPackageIcon, getPackageReadme, NuGetHost, pickSourceFolder, cancelOperation } from './nuget/nugetMessageHandlers';
import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import type { NugetOpenAtCmd } from '../../types/nugetManager';
import { setUpdatesBlocked, solutionProjectStates } from '../../services/nuget/centralPackageOperations';

type OpenAt = NugetOpenAtCmd['payload'];

const log = logger('NuGetCustomEditorProvider');

/** How long the lists of the project files wait for the complete ones before they go out alone (#199): no flicker when the feeds' details are cached */
const LOCAL_LISTS_GRACE_MS = 300;

/** What a package's entry has from the feeds (PackageSharedService.enrichWithBrowseMetadata) */
const FEED_FIELDS = ['description', 'authors', 'iconUrl', 'projectUrl', 'licenseUrl', 'tags', 'totalDownloads', 'versions',
    'source', 'sourceName', 'sourceNames', 'sourceVersions', 'folderSource'] as const;

/** The lists of the project files with what the last complete lists had from the feeds for the same packages (Refresh keeps them shown) */
export function withKnownDetails(local: NuGetViewData, known: NuGetViewData | undefined): NuGetViewData {
    if (!known) {
        return local;
    }
    const detailsOf = new Map<string, Record<string, unknown>>();
    for (const pkg of [...(known.installedPackages ?? []), ...(known.transitivePackages ?? [])]) {
        const fields = Object.fromEntries(FEED_FIELDS.filter(field => pkg[field] !== undefined).map(field => [field, pkg[field]]));
        detailsOf.set(pkg.id.toLowerCase(), fields);
    }
    const merge = <T extends { id: string }>(packages: readonly T[] | null | undefined): T[] | null | undefined =>
        packages?.map(pkg => ({ ...detailsOf.get(pkg.id.toLowerCase()), ...pkg }));
    return { ...local, installedPackages: merge(local.installedPackages), transitivePackages: merge(local.transitivePackages) };
}

/**
 * Custom editor provider for NuGet Package Manager that opens in the main editor area
 */
export class NuGetCustomEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
    public static readonly viewType = 'shinobi.nugetPackageManager';
    private readonly _host: NuGetHost = { update: (webview, context, includePrerelease) => this._updateWebview(webview, context, includePrerelease) };
    private readonly _webviewPanels = new Map<string, {
        panel: vscode.WebviewPanel; context: { type: 'project' | 'solution', target: string }; includePrerelease: boolean;
        /** A NuGet setting changed before the webview's script listened: it is told when it does (#225) */
        settingsChanged?: boolean
    }>();
    // The packages version of each project last seen: a new one (Directory.Packages.props changed) refreshes the open editors
    private readonly _packageVersions = new Map<string, number>();
    private _refreshTimer?: ReturnType<typeof setTimeout>;
    private readonly _evaluations: { dispose(): void };
    private readonly _lateSources: () => void;
    private readonly _settings: { dispose(): void };
    private readonly _latePackages = new Set<string>();
    private _lateTimer?: ReturnType<typeof setTimeout>;

    /** @param _onFocus re-checks props files no watcher sees (outside the workspace) when an editor gets focus */
    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _extensionContext: vscode.ExtensionContext,
        private readonly _onFocus: () => Promise<void> = async () => { }
    ) {
        this._evaluations = ProjectItemsService.instance.onDidEvaluate(projectPath => this._packagesEvaluated(projectPath));
        this._lateSources = NuGetV3Service.onLateSources(packageId => this._sourcesAnsweredLate(packageId));
        // A manager opened right after a settings change read the old value (VS Code takes a moment to read a changed settings file):
        // the open managers follow the change (#225)
        this._settings = vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('shinobi.nuget.includePrerelease') || event.affectsConfiguration('shinobi.nuget.packageSources')) {
                this._settingsChanged();
            }
        });
        NuGetCustomEditorProvider.instance = this;
    }

    dispose(): void {
        this._evaluations.dispose();
        this._settings.dispose();
        this._lateSources();
        if (this._lateTimer) {
            clearTimeout(this._lateTimer);
            this._lateTimer = undefined;
        }
        if (this._refreshTimer) {
            clearTimeout(this._refreshTimer);
            this._refreshTimer = undefined;
        }
    }

    /**
     * A feed that answered after the lists were read has the package too: the open editors get its versions (the Package source of
     * Installed, Updates and Consolidate shows them) without reading the lists again; once per burst of late answers
     */
    private _sourcesAnsweredLate(packageId: string): void {
        if (this._webviewPanels.size === 0) {
            return;
        }
        this._latePackages.add(packageId);
        if (this._lateTimer) {
            return;
        }
        this._lateTimer = setTimeout(() => {
            this._lateTimer = undefined;
            const ids = [...this._latePackages];
            this._latePackages.clear();
            void (async () => {
                // From the cache, which has the late feeds now, with Package Source Mapping applied as for the lists
                const found = await Promise.all(ids.map(id => PackageBrowseService.getPackageDetails(id).catch(() => null)));
                const packages = found.flatMap((details, i) => details?.sourceNames && details.sourceVersions
                    ? [{ id: ids[i], sourceNames: details.sourceNames, sourceVersions: details.sourceVersions }] : []);
                if (packages.length === 0) {
                    return;
                }
                for (const { panel } of this._webviewPanels.values()) {
                    sendToNuGetUi(panel.webview, { type: 'packageSourceVersions', payload: { packages } });
                }
            })();
        }, 300);
    }

    /** The NuGet settings as they are now, to the open managers (one whose script does not listen yet is told when it does) */
    private _settingsChanged(): void {
        for (const entry of this._webviewPanels.values()) {
            if (this._listening.has(entry.panel.webview)) {
                this._sendSettings(entry.panel.webview);
            } else {
                entry.settingsChanged = true;
            }
        }
    }

    private _sendSettings(webview: vscode.Webview): void {
        sendToNuGetUi(webview, { type: 'nugetSettings', payload: { includePrerelease: Settings.nugetIncludePrerelease(), manageSources: Settings.nugetPackageSources() } });
    }

    /** New package versions of a project: the open editors show them (once per burst of evaluations) */
    private _packagesEvaluated(projectPath: string): void {
        const version = ProjectItemsService.instance.packagesVersion(projectPath);
        if (this._packageVersions.get(projectPath) === version) {
            return;
        }
        this._packageVersions.set(projectPath, version);
        if (this._webviewPanels.size === 0) {
            return;
        }
        if (this._refreshTimer) {
            clearTimeout(this._refreshTimer);
        }
        this._refreshTimer = setTimeout(() => {
            this._refreshTimer = undefined;
            for (const { panel, context, includePrerelease } of this._webviewPanels.values()) {
                void this._updateWebview(panel.webview, context, includePrerelease);
            }
        }, 500);
    }

    /**
     * Called when our custom editor is opened.
     */
    public async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken
    ): Promise<void> {
        // Parse context and target from the document URI
        const context = this._getContextFromUri(document.uri);

        // Store the webview panel for message handling and refreshes
        const entry: { panel: vscode.WebviewPanel; context: typeof context; includePrerelease: boolean; settingsChanged?: boolean } = { panel: webviewPanel, context, includePrerelease: Settings.nugetIncludePrerelease() };
        this._webviewPanels.set(document.uri.toString(), entry);

        // The listeners of this editor go with it
        const listeners: vscode.Disposable[] = [];
        listeners.push(webviewPanel.onDidDispose(() => {
            this._webviewPanels.delete(document.uri.toString());
            listeners.forEach(listener => listener.dispose());
        }));

        // Props files outside the workspace have no watcher: look at them when the editor comes to the front
        listeners.push(webviewPanel.onDidChangeViewState(event => {
            if (event.webviewPanel.active) {
                void this._onFocus();
            }
        }));

        // Setup initial content for the webview
        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this._extensionUri, 'out', 'webview'),
                this._extensionContext.globalStorageUri // Allow access to icon cache
            ]
        };

        webviewPanel.webview.html = NuGetWebview.getHtmlForWebview(this._extensionUri, webviewPanel.webview, Settings.nugetIncludePrerelease());

        // Handle messages from the webview (a message its contract does not allow is logged and dropped)
        listeners.push(webviewPanel.webview.onDidReceiveMessage(receive(nugetBackendSchema, problem => log.warn(problem),
            (message: NuGetBackendCmd) => {
                if (message.type === 'getNuGetData') {
                    entry.includePrerelease = message.payload.includePrerelease;
                    // The webview listens now (a message sent before its script ran would be lost): Update... can be told,
                    // and the lists of the last time shown while the new ones are read (#40)
                    this._listening.add(webviewPanel.webview);
                    this._showLastData(webviewPanel.webview, context, message.payload.includePrerelease);
                    this._showLocalLists(webviewPanel.webview);
                    this.deliverOpenAt(document.uri.toString());
                    if (entry.settingsChanged) {
                        entry.settingsChanged = false;
                        this._sendSettings(webviewPanel.webview);
                    }
                }
                return this._handleMessage(message, context, webviewPanel.webview);
            }
        )));

        // Send initial data when webview is ready
        void this._updateWebview(webviewPanel.webview, context, false);
    }

    private async _handleMessage(message: NuGetBackendCmd, context: { type: 'project' | 'solution', target: string }, webview: vscode.Webview) {

        try {
            // Add debug logging to see if messages are reaching the provider
            log.debug('NuGetCustomEditorProvider received message:', message);

            switch (message.type) {
                case 'getNuGetData':
                    await this._updateWebview(webview, context, message.payload.includePrerelease);
                    break;

                case 'searchPackages':
                    await handleSearchPackages(message, webview);
                    break;

                case 'cancelOperation':
                    cancelOperation(webview);
                    break;

                case 'refreshNuGet':
                    await invalidateNuGetCaches();
                    await this._updateWebview(webview, context, message.payload.includePrerelease);
                    break;

                case 'getPackageAdvisories': {
                    // After the lists: asking the feeds takes a while; a project or solution without a restore reports nothing
                    // What was read last time goes out at once; the new read follows and replaces it
                    const known = context ? NuGetManagerService.getCachedAdvisories(context) : undefined;
                    if (known) {
                        sendToNuGetUi(webview, { type: 'packageAdvisories', payload: { advisories: known } });
                    }
                    // With the lists of the project files (#211): the labels of the last read while the feeds are asked; the new read
                    // comes with the complete lists
                    if (message.payload?.lastReadOnly) {
                        break;
                    }
                    const advisories = context ? await NuGetManagerService.getAdvisories(context).catch(error => {
                        log.warn('Could not read the vulnerabilities and deprecations:', error);
                        return known ?? {};
                    }) : {};
                    log.debug(`advisories read: ${Object.keys(advisories).length} entries`);
                    if (advisories !== known) {
                        sendToNuGetUi(webview, { type: 'packageAdvisories', payload: { advisories } });
                    }
                    break;
                }

                case 'getDependencyPaths': {
                    const { projectPath, packageId } = message.payload;
                    const paths = readPackageGraphs(projectPath).flatMap(graph => dependencyPaths(graph, packageId));
                    sendToNuGetUi(webview, { type: 'dependencyPaths', payload: { projectPath, packageId, paths } });
                    break;
                }

                case 'findVulnerabilityFix': {
                    const { packageId, versions, projectPaths } = message.payload;
                    sendToNuGetUi(webview, { type: 'vulnerabilityFix', payload: await vulnerabilityFixFor(packageId, versions, projectPaths) });
                    break;
                }

                case 'getSources':
                case 'addSource':
                case 'removeSource':
                case 'setSourceEnabled':
                    await handleSources(message, webview);
                    break;

                case 'moveTokensToSecretStorage':
                    await vscode.commands.executeCommand('shinobi.nuget.moveTokensToSecretStorage');
                    break;

                case 'pickSourceFolder':
                    await pickSourceFolder(webview);
                    break;

                case 'getConsolidatePackages':
                    await handleGetConsolidatePackages(webview, context, message.payload.includePrerelease);
                    break;

                case 'installPackage':
                    await handleInstallPackage(message, webview, context, this._host);
                    break;

                case 'uninstallPackage':
                    await handleUninstallPackage(message, webview, context, this._host);
                    break;

                case 'bulkUpdatePackages':
                    await handleBulkUpdatePackages(message, webview, context, this._host);
                    break;

                case 'bulkConsolidatePackages':
                    await handleBulkConsolidatePackages(message, webview, context, this._host);
                    break;

                case 'getPackageIcon':
                    const { packageId, version, source } = message.payload;
                    if (packageId && version) {
                        await getPackageIcon(packageId, version, webview, source);
                    }
                    break;

                case 'getPackageReadme':
                    const readmePayload = message.payload;
                    if (readmePayload.packageId && readmePayload.version) {
                        await getPackageReadme(readmePayload.packageId, readmePayload.version, webview, readmePayload.source);
                    }
                    break;

                default:
                    // A message of an older webview (or of the Solution Explorer's): the type says it cannot come
                    assertNever(message, unknown => log.warn('Unknown message command:', (unknown as { type?: unknown })?.type));
            }
        } catch (error) {
            log.error('Error handling message:', error);
            sendToNuGetUi(webview, {
                type: 'error',
                payload: {
                    message: error instanceof Error ? error.message : t('Unknown error')
                }
            });
        }
    }

    // Per editor: the refresh that is running, and the one queued behind it (it reads everything again, so one is enough)
    private readonly _running = new Map<vscode.Webview, Promise<void>>();
    private readonly _queued = new Map<vscode.Webview, { context: { type: 'project' | 'solution', target: string }; includePrerelease: boolean; done: Promise<void> }>();

    /**
     * Sends the editor its data. One refresh runs at a time per editor; requests that come meanwhile (a burst of evaluations
     * at start, one per project after an update) share one more refresh afterwards, with the newest arguments. Each
     * refresh enriches every installed package, so refreshes on top of each other only slow each other down.
     */
    private _updateWebview(
        webview: vscode.Webview | null | undefined,
        context: { type: 'project' | 'solution', target: string },
        includePrerelease: boolean): Promise<void> {
        if (!webview) {
            return Promise.resolve();
        }
        const running = this._running.get(webview);
        if (!running) {
            const run = this._sendData(webview, context, includePrerelease).finally(() => {
                if (this._running.get(webview) === run) {
                    this._running.delete(webview);
                }
            });
            this._running.set(webview, run);
            return run;
        }
        const queued = this._queued.get(webview);
        if (queued) {
            queued.context = context;
            queued.includePrerelease = includePrerelease;
            return queued.done;
        }
        const entry = { context, includePrerelease, done: Promise.resolve() };
        entry.done = running.then(() => {
            this._queued.delete(webview);
            return this._updateWebview(webview, entry.context, entry.includePrerelease);
        });
        this._queued.set(webview, entry);
        return entry.done;
    }

    // The last data sent per manager (in memory, for this session): a manager that opens, or comes back after its tab was closed, shows
    // the previous lists at once, marked as old, while the new ones are worked out (the solution's take half a minute on a big one)
    private readonly _lastData = new Map<string, NuGetViewData>();
    /** The webviews that were sent lists (old or new): old lists are shown once, and never after new ones */
    private readonly _showedData = new WeakSet<vscode.Webview>();
    /** The webviews whose script listens (they asked for their data): what is posted before that is lost (#40) */
    private readonly _listening = new WeakSet<vscode.Webview>();

    /** Shows the lists of the last time, marked as old, to a webview that listens and has no lists yet */
    private _showLastData(webview: vscode.Webview, context: { type: 'project' | 'solution', target: string }, includePrerelease: boolean) {
        const previous = this._lastData.get(`${context.type}|${context.target}|${includePrerelease}`);
        if (previous && this._listening.has(webview) && !this._showedData.has(webview)) {
            // The Sources tab as the setting is now, not as it was when these lists were read
            sendToNuGetUi(webview, { type: 'nugetData', payload: { ...previous, manageSources: Settings.nugetPackageSources(), stale: true } });
            this._showedData.add(webview);
        }
    }

    /** The lists of the project files (#199) posted to a webview before its script listened, until the complete lists are read */
    private readonly _localLists = new WeakMap<vscode.Webview, NuGetViewData>();

    /** Posts the lists of the project files again to a webview that listens now: the first post was lost, and the complete lists wait for the feeds */
    private _showLocalLists(webview: vscode.Webview) {
        const local = this._localLists.get(webview);
        if (local) {
            this._localLists.delete(webview);
            sendToNuGetUi(webview, { type: 'nugetData', payload: local });
        }
    }

    /** How many times each webview was sent new lists: the transitive packages' details of older lists are not sent after newer ones */
    private readonly _listsSent = new WeakMap<vscode.Webview, number>();

    /** The feeds' details of the transitive packages the lists went out without, once the feeds gave them */
    private async _sendTransitiveDetails(
        webview: vscode.Webview, context: { type: 'project' | 'solution', target: string }, cacheKey: string, lists: NuGetViewData, sent: number) {
        const transitive = lists.transitivePackages ?? [];
        if (transitive.length === 0) {
            return;
        }
        try {
            // After the vulnerabilities and deprecations the manager asks for next: their `dotnet list package` reads the feeds too, and
            // the labels matter more than these descriptions (at most 30 s, a big solution's read can take minutes)
            await NuGetManagerService.advisoryReadSettled(context);
            if (this._listsSent.get(webview) !== sent) {
                return;
            }
            const started = Date.now();
            log.debug(`transitive details: looking up ${transitive.length} packages`);
            const packages = await NuGetManagerService.transitiveDetails(transitive);
            log.debug(`transitive details: done in ${Date.now() - started} ms`);
            if (this._listsSent.get(webview) !== sent) {
                return;
            }
            sendToNuGetUi(webview, { type: 'transitiveDetails', payload: { packages } });
            // The lists of the last time (shown at once when the manager opens again) with them
            if (this._lastData.get(cacheKey) === lists) {
                this._lastData.set(cacheKey, { ...lists, transitivePackages: packages });
            }
        } catch (error) {
            log.warn('Could not read the details of the transitive packages:', error);
        }
    }

    private async _sendData(
        webview: vscode.Webview,
        context: { type: 'project' | 'solution', target: string },
        includePrerelease: boolean) {

        const cacheKey = `${context.type}|${context.target}|${includePrerelease}`;
        this._showLastData(webview, context, includePrerelease);
        try {
            // The sources as they are now (a nuget.config changed since the last load, #63); the lookups of this load share the one read
            PackageBrowseService.invalidateSources();
            // The dropdown of Browse; a feed that cannot be listed must not keep the lists away
            const enabledSources = Promise.resolve().then(() => NuGetManagerService.getEnabledSources()).catch(() => []);
            const manageSources = Settings.nugetPackageSources();
            // Always (#201): the details are asked only from the mapped sources, so the note says which, or why none was asked (NU1100)
            // (a mapping that cannot be read must not keep the lists away)
            const sourceMapping = (() => {
                try {
                    return readSourceMapping(configStartDir());
                } catch (error) {
                    log.warn('Could not read the Package Source Mapping:', error);
                    return undefined;
                }
            })();
            // #199: the lists of the project files go out at once, unless the complete ones follow within a moment (details cached)
            let complete = false;
            const onLocalLists = (local: NuGetViewData) => {
                const known = this._lastData.get(cacheKey);
                void new Promise(resolve => setTimeout(resolve, LOCAL_LISTS_GRACE_MS)).then(async () => {
                    if (complete) {
                        return;
                    }
                    const sources = await enabledSources;
                    const sourceProblems = await Promise.resolve().then(() => NuGetManagerService.sourceProblems()).catch(() => []);
                    // Checked again right before sending: never after the complete lists
                    if (complete) {
                        return;
                    }
                    const payload = { ...withKnownDetails(local, known), sources, manageSources, sourceMapping, sourceProblems, feedsPending: Math.max(sources.length, 1) };
                    sendToNuGetUi(webview, { type: 'nugetData', payload });
                    this._showedData.add(webview);
                    // Posted before the script listened, they are lost: its first request shows them (not the complete lists after a feed's timeout)
                    if (!this._listening.has(webview)) {
                        this._localLists.set(webview, payload);
                    }
                    log.debug('the lists of the project files went out, the feeds are still asked');
                });
            };
            // Get NuGet data based on context (project vs solution); the feeds' details of the transitive packages (one lookup per
            // package, ~100 on a restored solution: 16-20 s with an empty cache) are not waited for, they follow (transitiveDetails)
            const nugetData = await getNuGetData(context, includePrerelease, { transitiveDetails: false, onLocalLists }).finally(() => {
                complete = true;
                this._localLists.delete(webview);
            });
            const sources = await enabledSources;
            // The feeds that failed while the lists were read: said above the lists, or an empty Updates looks like "all up to date"
            const sourceProblems = await Promise.resolve().then(() => NuGetManagerService.sourceProblems()).catch(() => []);

            const fresh = { ...nugetData, sources, manageSources, sourceMapping, sourceProblems };
            const cache = this._lastData;
            cache.delete(cacheKey);
            cache.set(cacheKey, fresh);
            // A few managers at most: the oldest goes
            while (cache.size > 6) {
                cache.delete(cache.keys().next().value!);
            }
            sendToNuGetUi(webview, { type: 'nugetData', payload: fresh });
            log.debug('the lists went out');
            const sent = (this._listsSent.get(webview) ?? 0) + 1;
            this._listsSent.set(webview, sent);
            // New lists went out (perhaps before the script listened: then its own request brings them again): no old ones after them
            this._showedData.add(webview);
            void this._sendTransitiveDetails(webview, context, cacheKey, fresh, sent);

        } catch (error) {
            log.error('Error updating NuGet webview:', error);
        }
    }

    /** Update... on a package, waiting for its editor (keyed by the document URI) */
    private static readonly pendingOpenAt = new Map<string, OpenAt>();
    private static instance: NuGetCustomEditorProvider | undefined;

    private isOpen(uri: string): boolean {
        return this._webviewPanels.has(uri);
    }

    /** Tells the editor of the document, when it is open, which package to show */
    private deliverOpenAt(uri: string): void {
        const openAt = NuGetCustomEditorProvider.pendingOpenAt.get(uri);
        const entry = this._webviewPanels.get(uri);
        if (openAt && entry) {
            NuGetCustomEditorProvider.pendingOpenAt.delete(uri);
            sendToNuGetUi(entry.panel.webview, { type: 'nugetOpenAt', payload: openAt });
        }
    }

    /**
     * Block Updates / Allow Updates on a package row (its native context menu passes the row's `data-vscode-context`): in the
     * manager in front, for its project or every project of the solution that references the package; then its lists again
     */
    public static async setUpdatesBlocked(row: { nugetPackageId?: string } | undefined, block: boolean): Promise<void> {
        const provider = NuGetCustomEditorProvider.instance;
        const entries = provider ? [...provider._webviewPanels.values()] : [];
        const entry = entries.find(candidate => candidate.panel.active) ?? (entries.length === 1 ? entries[0] : undefined);
        const id = row?.nugetPackageId;
        if (!provider || !entry || !id) {
            return;
        }
        try {
            const projects = entry.context.type === 'project' ? [entry.context.target] : (await solutionProjectStates()).map(state => state.path);
            const outcome = await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: block ? t('Blocking updates of {0}...', id) : t('Allowing updates of {0}...', id) },
                () => setUpdatesBlocked(id, projects, block));
            if (outcome.cancelled) {
                return;
            }
            const failed = outcome.results.filter(result => !result.success);
            if (failed.length > 0) {
                vscode.window.showErrorMessage(t('Could not change the updates of {0}: {1}', id, failed.map(result => result.message).join('; ')));
            }
        } catch (error) {
            vscode.window.showErrorMessage(t('Could not change the updates of {0}: {1}', id, errorReason(error)));
        }
        await provider._updateWebview(entry.panel.webview, entry.context, entry.includePrerelease);
    }

    /**
     * Static method to open the NuGet Package Manager in the editor for a specific project
     */
    public static async openNuGetManager(projectPath?: string, openAt?: OpenAt): Promise<void> {
        try {
            await ensureActiveSolution();

            // Create a virtual document for the NuGet Package Manager
            // The tab's title, in VS Code's language; the .nuget picks the editor (customEditors' *.nuget)
            const fileName = (projectPath
                ? t('NuGet Package Manager - {0}', path.basename(projectPath, path.extname(projectPath)))
                : t('NuGet Package Manager')) + '.nuget';

            const uri = vscode.Uri.from({ scheme: 'untitled', path: fileName, query: nugetEditorQuery({ type: 'project', target: projectPath || '' }) });

            // Update... on a package: a manager that was open already gets it now; a new one when its webview asks for data (a message
            // sent before its script runs is lost)
            const wasOpen = !!NuGetCustomEditorProvider.instance?.isOpen(uri.toString());
            if (openAt) {
                NuGetCustomEditorProvider.pendingOpenAt.set(uri.toString(), openAt);
            }
            // Open the document with our custom editor
            await vscode.commands.executeCommand('vscode.openWith', uri, NuGetCustomEditorProvider.viewType);
            if (wasOpen) {
                NuGetCustomEditorProvider.instance?.deliverOpenAt(uri.toString());
            }

        } catch (error) {
            vscode.window.showErrorMessage(t('Error opening NuGet Package Manager: {0}', errorReason(error)));
        }
    }

    /**
     * Static method to open the NuGet Package Manager in the editor for an entire solution
     */
    public static async openNuGetManagerForSolution(solutionPath?: string, openAt?: OpenAt): Promise<void> {
        try {
            await ensureActiveSolution();

            // Create a virtual document for the Solution NuGet Package Manager
            const fileName = (solutionPath
                ? t('NuGet Package Manager - {0} Solution', path.basename(solutionPath, path.extname(solutionPath)))
                : t('NuGet Package Manager - Solution')) + '.nuget';

            const uri = vscode.Uri.from({ scheme: 'untitled', path: fileName, query: nugetEditorQuery({ type: 'solution', target: solutionPath || '' }) });

            // At a package (the quick fix of an outdated version in Directory.Packages.props): as for a project's manager
            const wasOpen = !!NuGetCustomEditorProvider.instance?.isOpen(uri.toString());
            if (openAt) {
                NuGetCustomEditorProvider.pendingOpenAt.set(uri.toString(), openAt);
            }
            await vscode.commands.executeCommand('vscode.openWith', uri, NuGetCustomEditorProvider.viewType);
            if (wasOpen) {
                NuGetCustomEditorProvider.instance?.deliverOpenAt(uri.toString());
            }

        } catch (error) {
            vscode.window.showErrorMessage(t('Error opening NuGet Package Manager for Solution: {0}', errorReason(error)));
        }
    }

    /**
     * Parse context information from the document URI
     */
    private _getContextFromUri(uri: vscode.Uri): { type: 'project' | 'solution', target: string } {
        return parseNuGetEditorQuery(uri.query);
    }


}