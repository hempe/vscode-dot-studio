import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import type { BasicInstalledPackage, PackageOperationResult } from '../../types/nuget';
import { VersionUtils } from '../shared/versionUtils';
import { changePackageVersions } from './centralPackageOperations';
import { PackageBrowseService } from './packageBrowseService';
import { PackageInstalledService } from './packageInstalledService';
import { baseVersion, isBlockedVersion, isNewerVersion, newestAllowed } from './versionRange';

const log = logger('UpdateToLatest');

/** What Update to Latest Version needs from VS Code, the feeds and the NuGet operations; replaced in tests */
export interface UpdateToLatestHost {
    /** The project's packages as its file and last restore give them, without asking a feed */
    packages(projectPath: string): Promise<readonly BasicInstalledPackage[]>;
    /** Every version the sources the package may come from have (Package Source Mapping followed); `error` when none could answer */
    versions(packageId: string): Promise<{ readonly versions: readonly string[]; readonly error?: string }>;
    /** The NuGet manager's install: Central Package Management edits Directory.Packages.props (asking when that reaches other projects) */
    change(packageId: string, version: string, projectPath: string, signal: AbortSignal): Promise<{ readonly cancelled: boolean; readonly results: readonly PackageOperationResult[] }>;
    /** Runs the task under a progress notification with Cancel */
    progress<T>(title: string, task: (signal: AbortSignal) => Promise<T>): Promise<T>;
    showInfo(message: string): void;
    showError(message: string): void;
}

export type UpdateToLatestOutcome = 'updated' | 'upToDate' | 'blocked' | 'notReferenced' | 'notFound' | 'failed' | 'cancelled';

/**
 * Update to Latest Version on a package in the Solution Explorer (#89): the newest version the package's sources have, stable unless the
 * project already uses a prerelease of it (as the NuGet manager's Include prerelease box would be), inside the range the project writes.
 * Installed the way the NuGet manager installs: `dotnet add package` for a project without Central Package Management, the central version
 * in Directory.Packages.props for one with it (asking first when that changes other projects too).
 */
export async function updateToLatest(projectPath: string, packageId: string, host: UpdateToLatestHost = vscodeHost): Promise<UpdateToLatestOutcome> {
    const project = path.basename(projectPath, path.extname(projectPath));
    const reference = (await host.packages(projectPath)).find(pkg => !pkg.transitivePackage && pkg.id.toLowerCase() === packageId.toLowerCase());
    if (!reference) {
        host.showError(t('{0} is not referenced by {1}.', packageId, project));
        return 'notReferenced';
    }
    const written = reference.currentVersion;
    const prerelease = VersionUtils.isPrerelease(baseVersion(written));
    const found = await host.progress(t('Looking for the latest version of {0}...', packageId), () => host.versions(packageId));
    if (!found.versions.length) {
        host.showError(found.error
            ? t('Could not look up {0}: {1}', packageId, found.error)
            : t('{0} was not found on the package sources.', packageId));
        return 'notFound';
    }
    const latest = newestAllowed(written, found.versions, prerelease);
    if (!latest || !isNewerVersion(written, latest)) {
        const newest = newestAllowed(undefined, found.versions, prerelease);
        if (isBlockedVersion(written) && newest && isNewerVersion(written, newest)) {
            host.showInfo(t('Updates of {0} are blocked: the project writes the exact version {1}. Allow Updates in the NuGet Package Manager (Update...) lifts that.', packageId, baseVersion(written)));
            return 'blocked';
        }
        host.showInfo(t('{0} {1} is the latest version.', packageId, baseVersion(written)));
        return 'upToDate';
    }

    log.info(`Updating ${packageId} in ${projectPath} from ${written} to ${latest}`);
    const outcome = await host.progress(t('Updating {0} to {1}...', packageId, latest), signal => host.change(packageId, latest, projectPath, signal));
    if (outcome.cancelled) {
        return 'cancelled';
    }
    const failed = outcome.results.filter(result => !result.success);
    if (failed.length || !outcome.results.length) {
        const why = [...new Set(failed.map(result => result.message?.trim()).filter(Boolean))].join(' ');
        host.showError(why ? t('Could not update {0}: {1}', packageId, why) : t('Could not update {0}. Check logs for details.', packageId));
        return 'failed';
    }
    host.showInfo(t('Updated {0} to {1} in {2}.', packageId, latest, project));
    return 'updated';
}

/** The versions of a package on the sources it may come from: each source's own list together (a private feed may have others) */
export async function sourceVersions(packageId: string): Promise<{ versions: string[]; error?: string }> {
    const lookup = await PackageBrowseService.lookupPackageDetails(packageId);
    const pkg = lookup.package;
    const all = [...(pkg?.versions ?? []), ...Object.values(pkg?.sourceVersions ?? {}).flat()];
    return { versions: [...new Set(all)], ...(lookup.error ? { error: lookup.error } : {}) };
}

/** A progress notification with Cancel, which aborts the task's signal */
export function withCancellableProgress<T>(title: string, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, async (_progress, token) => {
        const controller = new AbortController();
        const subscription = token.onCancellationRequested(() => controller.abort());
        try {
            return await task(controller.signal);
        } finally {
            subscription.dispose();
        }
    }));
}

const vscodeHost: UpdateToLatestHost = {
    packages: projectPath => PackageInstalledService.getProjectPackagesListed(projectPath),
    versions: sourceVersions,
    change: (packageId, version, projectPath, signal) =>
        changePackageVersions([{ id: packageId, version, projects: [projectPath] }], 'shared', undefined, signal),
    progress: withCancellableProgress,
    showInfo: message => void vscode.window.showInformationMessage(message),
    showError: message => void vscode.window.showErrorMessage(message),
};
