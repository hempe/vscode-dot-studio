/** A package of a project with a newer stable version, as the NuGet manager's Updates tab finds it */
export interface OutdatedPackage {
    readonly id: string;
    readonly latest: string;
}

/**
 * The newer versions Dependencies > Packages notes next to a package ("4.3.0 available"): asked in the background when the tree
 * shows a project's packages, once per project until it changes (an update, a restore), from the same answer as the Updates tab.
 * Nothing is asked while `shinobi.nuget.checkForUpdates` is off. Updating stays the NuGet manager's job (Update... on the package).
 */
export class PackageUpdateNotes {
    private readonly latest = new Map<string, Map<string, string>>();
    private readonly asking = new Set<string>();
    private readonly listeners = new Set<(projectPath: string) => void>();

    constructor(
        private readonly isOn: () => boolean,
        private readonly outdated: (projectPath: string) => Promise<readonly OutdatedPackage[]>,
    ) { }

    /** Fires when the newer versions of a project came in: the tree shows them */
    onDidChange(listener: (projectPath: string) => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    /** The newer version of a package, when known; starts asking for the project's when they are not */
    noteFor(projectPath: string, packageId: string): string | undefined {
        if (!this.isOn()) {
            return undefined;
        }
        const known = this.latest.get(projectPath);
        if (!known) {
            this.ask(projectPath);
            return undefined;
        }
        return known.get(packageId.toLowerCase());
    }

    /** The project changed (an update, a restore, its file): ask again the next time */
    invalidate(projectPath: string): void {
        this.latest.delete(projectPath);
    }

    private ask(projectPath: string): void {
        if (this.asking.has(projectPath)) {
            return;
        }
        this.asking.add(projectPath);
        this.outdated(projectPath).then(packages => {
            this.latest.set(projectPath, new Map(packages.map(pkg => [pkg.id.toLowerCase(), pkg.latest])));
            this.listeners.forEach(listener => listener(projectPath));
        }, () => {
            // Offline, a feed that failed: no note, the next look asks again
        }).finally(() => this.asking.delete(projectPath));
    }
}
