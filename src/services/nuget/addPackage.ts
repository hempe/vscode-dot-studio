import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { errorReason } from '../../core/errorReason';
import type { NuGetPackage, PackageOperationResult } from '../../types/nuget';
import { VersionUtils } from '../shared/versionUtils';
import { changePackageVersions } from './centralPackageOperations';
import { PackageBrowseService } from './packageBrowseService';

const log = logger('AddPackage');

/** How long typing pauses before the sources are searched */
export const SEARCH_DELAY_MS = 300;

export interface PackageItem extends vscode.QuickPickItem {
    readonly id: string;
}

export interface VersionItem extends vscode.QuickPickItem {
    readonly version: string;
}

/** The parts of VS Code's quick pick the search uses (a fake in tests) */
export interface SearchPick {
    title: string | undefined;
    placeholder: string | undefined;
    value: string;
    items: readonly PackageItem[];
    busy: boolean;
    matchOnDescription: boolean;
    matchOnDetail: boolean;
    readonly selectedItems: readonly PackageItem[];
    onDidChangeValue(listener: (value: string) => void): unknown;
    onDidAccept(listener: () => void): unknown;
    onDidHide(listener: () => void): unknown;
    show(): void;
    dispose(): void;
}

/** What Add Package... needs from VS Code, the feeds and the NuGet operations; replaced in tests */
export interface AddPackageHost {
    createPick(): SearchPick;
    search(query: string): Promise<readonly NuGetPackage[]>;
    /** Every version the sources the package may come from have (Package Source Mapping followed); `error` when none could answer */
    versions(packageId: string): Promise<{ readonly versions: readonly string[]; readonly error?: string }>;
    pickVersion(items: readonly VersionItem[], title: string): Promise<VersionItem | undefined>;
    /** The NuGet manager's install: Central Package Management writes the version into Directory.Packages.props */
    change(packageId: string, version: string, projectPath: string, signal: AbortSignal): Promise<{ readonly cancelled: boolean; readonly results: readonly PackageOperationResult[] }>;
    progress<T>(title: string, task: (signal: AbortSignal) => Promise<T>): Promise<T>;
    showInfo(message: string): void;
    showError(message: string): void;
}

/** A search result as a row: the id, its latest version, the description below */
export function packageItems(found: readonly NuGetPackage[]): PackageItem[] {
    return found.map(pkg => ({
        id: pkg.id,
        label: pkg.id,
        // The newest stable version (a feed that answers with its prereleases too, as the search does not ask for them), else the newest
        description: [...(pkg.versions ?? [])].filter(version => !VersionUtils.isPrerelease(version)).sort(VersionUtils.compare)[0] ?? pkg.currentVersion,
        ...(pkg.description ? { detail: pkg.description.replace(/\s+/g, ' ').trim() } : {}),
        // The quick pick filters the rows by the text typed: a search result whose id does not contain it (found by tag) stays listed
        alwaysShow: true,
    }));
}

/** The versions, the newest first; the newest stable one is marked and comes first in the list's focus (as Visual Studio's Latest stable) */
export function versionItems(versions: readonly string[]): { items: VersionItem[]; latestStable?: VersionItem } {
    const sorted = [...new Set(versions)].sort(VersionUtils.compare);
    const stable = sorted.find(version => !VersionUtils.isPrerelease(version));
    const items = sorted.map(version => ({
        version,
        label: version,
        ...(version === stable ? { description: t('Latest stable') } : VersionUtils.isPrerelease(version) ? { description: t('Prerelease') } : {}),
    }));
    return { items, latestStable: items.find(item => item.version === stable) };
}

/** A row that says why there is no package to pick (Enter on it does nothing) */
const note = (label: string): PackageItem => ({ id: '', label, alwaysShow: true });

/**
 * The package search of Add Package...: the configured sources are searched as you type (after a short pause, the newest answer only),
 * Enter on a row picks it. Undefined when closed.
 */
export function searchPackage(host: Pick<AddPackageHost, 'createPick' | 'search'>, project: string, delayMs = SEARCH_DELAY_MS): Promise<PackageItem | undefined> {
    const pick = host.createPick();
    pick.title = t('Add Package to {0}', project);
    pick.placeholder = t('Search the package sources (type at least 2 characters)');
    pick.matchOnDescription = true;
    pick.matchOnDetail = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest = 0;
    return new Promise(resolve => {
        const done = (item: PackageItem | undefined) => {
            clearTimeout(timer);
            latest++;
            // Settled first: dispose() fires onDidHide, whose done(undefined) would otherwise settle it before the picked item
            resolve(item);
            pick.dispose();
        };
        pick.onDidChangeValue(value => {
            clearTimeout(timer);
            const query = value.trim();
            const request = ++latest;
            if (query.length < 2) {
                pick.items = [];
                pick.busy = false;
                return;
            }
            pick.busy = true;
            timer = setTimeout(() => {
                host.search(query).then(found => {
                    if (request !== latest) {
                        return;
                    }
                    pick.items = found.length ? packageItems(found) : [note(t('No package found for "{0}"', query))];
                    pick.busy = false;
                }, error => {
                    if (request !== latest) {
                        return;
                    }
                    log.warn(`Search for ${query} failed:`, error);
                    pick.items = [note(t('Search failed: {0}', errorReason(error)))];
                    pick.busy = false;
                });
            }, delayMs);
        });
        pick.onDidAccept(() => {
            const selected = pick.selectedItems[0];
            if (selected?.id && !pick.busy) {
                done(selected);
            }
        });
        pick.onDidHide(() => done(undefined));
        pick.show();
    });
}

/**
 * Add Package... on a project's Packages node (#91): search the configured sources as you type, pick the package, then its version
 * (the newest stable one first), installed the way the NuGet manager installs.
 */
export async function addPackage(projectPath: string, host: AddPackageHost = vscodeHost): Promise<'installed' | 'closed' | 'notFound' | 'failed' | 'cancelled'> {
    const project = path.basename(projectPath, path.extname(projectPath));
    const chosen = await searchPackage(host, project);
    if (!chosen) {
        return 'closed';
    }
    const found = await host.progress(t('Looking for the versions of {0}...', chosen.id), () => host.versions(chosen.id));
    if (!found.versions.length) {
        host.showError(found.error ? t('Could not look up {0}: {1}', chosen.id, found.error) : t('{0} was not found on the package sources.', chosen.id));
        return 'notFound';
    }
    const { items, latestStable } = versionItems(found.versions);
    const ordered = latestStable ? [latestStable, ...items.filter(item => item !== latestStable)] : items;
    const version = await host.pickVersion(ordered, t('Version of {0}', chosen.id));
    if (!version) {
        return 'closed';
    }

    log.info(`Adding ${chosen.id} ${version.version} to ${projectPath}`);
    const outcome = await host.progress(t('Installing {0}...', chosen.id), signal => host.change(chosen.id, version.version, projectPath, signal));
    if (outcome.cancelled) {
        return 'cancelled';
    }
    const failed = outcome.results.filter(result => !result.success);
    if (failed.length || !outcome.results.length) {
        const why = [...new Set(failed.map(result => result.message?.trim()).filter(Boolean))].join(' ');
        host.showError(why ? t('Could not install {0}: {1}', chosen.id, why) : t('Could not install {0}. Check logs for details.', chosen.id));
        return 'failed';
    }
    host.showInfo(t('Installed {0} {1} in {2}.', chosen.id, version.version, project));
    return 'installed';
}

async function sourceVersions(packageId: string): Promise<{ versions: string[]; error?: string }> {
    const lookup = await PackageBrowseService.lookupPackageDetails(packageId);
    const pkg = lookup.package;
    const all = [...(pkg?.versions ?? []), ...Object.values(pkg?.sourceVersions ?? {}).flat()];
    return { versions: [...new Set(all)], ...(lookup.error ? { error: lookup.error } : {}) };
}

const vscodeHost: AddPackageHost = {
    createPick: () => vscode.window.createQuickPick<PackageItem>(),
    search: query => PackageBrowseService.searchPackages({ query, take: 25 }),
    versions: sourceVersions,
    pickVersion: (items, title) => Promise.resolve(vscode.window.showQuickPick(items, { title, placeHolder: t('Pick the version to install') })),
    change: (packageId, version, projectPath, signal) =>
        changePackageVersions([{ id: packageId, version, projects: [projectPath] }], 'shared', undefined, signal),
    progress: (title, task) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, async (_progress, token) => {
        const controller = new AbortController();
        const subscription = token.onCancellationRequested(() => controller.abort());
        try {
            return await task(controller.signal);
        } finally {
            subscription.dispose();
        }
    })),
    showInfo: message => void vscode.window.showInformationMessage(message),
    showError: message => void vscode.window.showErrorMessage(message),
};
