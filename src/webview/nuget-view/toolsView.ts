import { VersionUtils } from '../../services/shared/versionUtils';
import type { ToolRow, ToolScope } from '../../types/dotnetTools';

/** The newest version of a tool the lists offer (stable ones only unless prerelease is on), else undefined */
export function newestVersion(row: ToolRow, includePrerelease: boolean): string | undefined {
    return (row.versions ?? []).filter(VersionUtils.includePrerelease(includePrerelease)).sort(VersionUtils.compare)[0];
}

/** Updates: the installed tools (each scope on its own) with a newer version */
export function toolUpdates(installed: readonly ToolRow[], includePrerelease: boolean): ToolRow[] {
    return installed.filter(row => {
        const newest = newestVersion(row, includePrerelease);
        return !!newest && VersionUtils.compare(newest, row.currentVersion) < 0;
    });
}

/** Where a tool is installed: the repository's and the global one, by scope */
export function installationsOf(installed: readonly ToolRow[], id: string): Partial<Record<ToolScope, ToolRow>> {
    const result: Partial<Record<ToolScope, ToolRow>> = {};
    for (const row of installed) {
        if (row.id.toLowerCase() === id.toLowerCase() && row.scope) {
            result[row.scope] = row;
        }
    }
    return result;
}

/** What the button of the details does for the chosen scope and version */
export function toolAction(installation: ToolRow | undefined, version: string): 'install' | 'update' | 'installed' {
    if (!installation) {
        return 'install';
    }
    return installation.currentVersion.toLowerCase() === version.toLowerCase() ? 'installed' : 'update';
}

/** A list filter: id, description or authors contain the text */
export function matchesFilter(row: ToolRow, filter: string): boolean {
    const term = filter.trim().toLowerCase();
    return !term || row.id.toLowerCase().includes(term) || (row.description ?? '').toLowerCase().includes(term)
        || (row.authors ?? []).join(', ').toLowerCase().includes(term);
}
