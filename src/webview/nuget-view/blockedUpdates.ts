import { LocalNuGetPackage } from '../../types/nuget';
import { allowedVersions, compareNewestFirst, isBlockedVersion, isConstrainedVersion, isNewerVersion, newestAllowed } from '../../services/nuget/versionRange';
import { changeSize, UpdateSize, withinSize } from '../../types/updateSize';
import { t } from '../shared/i18n';

/** The `webviewSection` of package rows: their native context menu has Block Updates / Allow Updates (package.json, webview/context) */
export const PACKAGE_ROW_SECTION = 'nugetPackage';

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The versions the projects write for the package (`[4.1.0]`, `[1.0,2.0)`, `4.1.0`): each project's own, else the package's */
export function writtenVersions(pkg: LocalNuGetPackage): string[] {
    const own = (pkg.projects ?? []).flatMap(project => (project.packages ?? []).filter(installed => sameId(installed.id, pkg.id)).map(installed => installed.currentVersion));
    return own.length > 0 ? own : [pkg.currentVersion];
}

/** Every project writes an exact version (`[4.1.0]`): Visual Studio offers no update, Update Selected skips it */
export function updatesBlocked(pkg: LocalNuGetPackage): boolean {
    const written = writtenVersions(pkg);
    return written.length > 0 && written.every(isBlockedVersion);
}

/** The versions the details offer: only those the written range allows (Visual Studio lists the others as blocked, not to be chosen) */
export function offeredVersions(pkg: LocalNuGetPackage, versions: readonly string[]): string[] {
    const written = writtenVersions(pkg).filter(version => isBlockedVersion(version) || isConstrainedVersion(version));
    // In several projects with different ranges: a version any of them allows
    return written.length === 0 ? [...versions] : versions.filter(version => written.some(range => allowedVersions(range, [version]).length > 0));
}

/**
 * The update the Updates tab shows: of the versions the projects write, one that has an update, with the newest version its range
 * allows (the backend lists a package when any of them has one: `[4.1.0]` in one project and `4.0.0` in another is 4.0.0's update).
 * The package's own version (the one the row shows) comes first when it has one: a central `[13.0.1,13.0.3)` beside a VersionOverride
 * `13.0.2` is 13.0.1 -> 13.0.2, the newest inside the range, not the override's 13.0.3.
 * With a size (Update Patch / Update Minor, #171): the newest version of at most that size.
 */
export function pendingUpdate(pkg: LocalNuGetPackage, includePrerelease: boolean, size?: UpdateSize): { from: string; to: string } | undefined {
    const newest = (written: string) => newestAllowed(written, size ? (pkg.versions ?? []).filter(version => withinSize(written, version, size)) : pkg.versions, includePrerelease);
    const own = newest(pkg.currentVersion);
    if (own && isNewerVersion(pkg.currentVersion, own)) {
        return { from: pkg.currentVersion, to: own };
    }
    let best: { from: string; to: string } | undefined;
    for (const from of writtenVersions(pkg)) {
        const to = newest(from);
        if (to && isNewerVersion(from, to) && (!best || compareNewestFirst(to, best.to) < 0)) {
            best = { from, to };
        }
    }
    return best;
}

/** The size of the update the Updates tab shows (patch, minor, major); undefined when there is none */
export function updateSizeOf(pkg: LocalNuGetPackage, includePrerelease: boolean): UpdateSize | undefined {
    const pending = pendingUpdate(pkg, includePrerelease);
    return pending && changeSize(pending.from, pending.to);
}

/** The version the Updates tab offers: the pending update's, else the newest inside the package's written range */
export function updateTarget(pkg: LocalNuGetPackage, includePrerelease: boolean): string | undefined {
    return pendingUpdate(pkg, includePrerelease)?.to ?? newestAllowed(pkg.currentVersion, pkg.versions, includePrerelease);
}

/** The line of the details about a blocked or constrained version; undefined for a plain one */
export function rangeNote(pkg: LocalNuGetPackage): string | undefined {
    if (updatesBlocked(pkg)) {
        return t('Updates are blocked: the project writes the exact version {0}. Right-click the package > Allow Updates to update it again.', writtenVersions(pkg).find(isBlockedVersion)!);
    }
    const range = writtenVersions(pkg).find(isConstrainedVersion);
    return range ? t('Updates stay inside the version range {0} the project writes.', range) : undefined;
}

/** `data-vscode-context` of a package row of Installed or Updates: what its context menu offers */
export function packageRowContext(pkg: LocalNuGetPackage): string {
    return JSON.stringify({ webviewSection: PACKAGE_ROW_SECTION, nugetPackageId: pkg.id, nugetUpdatesBlocked: updatesBlocked(pkg), preventDefaultContextMenuItems: true });
}
