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

/**
 * The packages of a list with the late feeds joined: the feeds a package has no versions of yet are added (what the list
 * has stays, so a late answer kept from before a Refresh adds nothing old); a package without per-feed versions stays as it is
 */
export function withLateSources<P extends LocalNuGetPackage>(packages: P[], late: readonly LateSources[]): P[];
export function withLateSources<P extends LocalNuGetPackage>(packages: P[] | null | undefined, late: readonly LateSources[]): P[] | null | undefined;
export function withLateSources<P extends LocalNuGetPackage>(packages: P[] | null | undefined, late: readonly LateSources[]): P[] | null | undefined {
    if (!packages) {
        return packages;
    }
    return packages.map(pkg => {
        const own = pkg.sourceVersions;
        const found = own && late.find(entry => entry.id.toLowerCase() === pkg.id.toLowerCase());
        const added = found ? Object.entries(found.sourceVersions).filter(([name]) => !(name in own)) : [];
        if (!found || added.length === 0) {
            return pkg;
        }
        const names = [...(pkg.sourceNames ?? []), ...added.map(([name]) => name)];
        // In the order the feeds answer in the extension's list (the order of the sources)
        const sourceNames = [...found.sourceNames.filter(name => names.includes(name)), ...names.filter(name => !found.sourceNames.includes(name))];
        return { ...pkg, sourceNames, sourceVersions: { ...own, ...Object.fromEntries(added) } };
    });
}
