import { LocalNuGetPackage } from '../../types/nuget';
import { allowedVersions, isBlockedVersion, isConstrainedVersion, newestAllowed } from '../../services/nuget/versionRange';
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

/** The update the Updates tab shows: the newest version inside the written range */
export function updateTarget(pkg: LocalNuGetPackage, includePrerelease: boolean): string | undefined {
    return newestAllowed(pkg.currentVersion, pkg.versions, includePrerelease);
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
