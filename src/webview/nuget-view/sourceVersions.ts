import { LocalNuGetPackage } from './shared';

/**
 * The package with the versions of the chosen package source, as Visual Studio's Installed tab shows them: the package stays
 * listed when that source does not have it (then only its installed version is offered). '' (All): the versions of the first
 * source that has it, what the details always showed.
 */
export function withSourceVersions<P extends LocalNuGetPackage>(pkg: P, source: string): P {
    if (!pkg.sourceVersions) {
        return pkg;
    }
    const versions = source ? pkg.sourceVersions[source] ?? [] : (pkg.sourceName && pkg.sourceVersions[pkg.sourceName]) || pkg.versions;
    return versions === pkg.versions ? pkg : { ...pkg, versions: [...(versions ?? [])] };
}
