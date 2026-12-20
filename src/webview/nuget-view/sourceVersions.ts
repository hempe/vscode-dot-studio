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

/** What a feed that answered after the list was read adds to a package: the extension posts it (`packageSourceVersions`) */
export interface LateSources {
    readonly id: string;
    readonly sourceNames: readonly string[];
    readonly sourceVersions: Readonly<Record<string, readonly string[]>>;
}

/** The packages of a list with the late feeds joined (a package without per-feed versions stays as it is) */
export function withLateSources<P extends LocalNuGetPackage>(packages: P[], late: readonly LateSources[]): P[];
export function withLateSources<P extends LocalNuGetPackage>(packages: P[] | null | undefined, late: readonly LateSources[]): P[] | null | undefined;
export function withLateSources<P extends LocalNuGetPackage>(packages: P[] | null | undefined, late: readonly LateSources[]): P[] | null | undefined {
    if (!packages) {
        return packages;
    }
    return packages.map(pkg => {
        const found = pkg.sourceVersions && late.find(entry => entry.id.toLowerCase() === pkg.id.toLowerCase());
        return found ? { ...pkg, sourceNames: [...found.sourceNames], sourceVersions: found.sourceVersions } : pkg;
    });
}
