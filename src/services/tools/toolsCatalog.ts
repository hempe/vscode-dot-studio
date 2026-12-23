import { isNuGetOrgUrl, NuGetPackage, PackageSearchOptions, PackageSource } from '../../types/nuget';
import { DotnetToolsState, ToolRow } from '../../types/dotnetTools';
import { findToolManifests, InstalledTool, localToolsFromManifests } from './dotnetTools';
import { toolCommandsFromNupkg } from './nupkgCommands';

/**
 * What the Manage .NET Tools tab shows: the installed tools with their package details, the tools Browse finds and
 * the commands of a tool that is not installed. Through the NuGet manager's services (sources, credentials, search).
 */

export interface ToolsCatalogDeps {
    listGlobal(cwd: string): Promise<InstalledTool[]>;
    details(id: string): Promise<NuGetPackage | null>;
    sources(): Promise<PackageSource[]>;
    search(options: PackageSearchOptions): Promise<NuGetPackage[]>;
    download(sourceUrl: string, id: string, version: string, token?: string): Promise<Buffer | undefined>;
    token(source: PackageSource): Promise<string | undefined>;
    restored(id: string, version: string): boolean;
}

const FLAT = 'https://api.nuget.org/v3-flatcontainer';

/** README and icon are read from nuget.org by package id only when nuget.org is a source (a private id is not sent there) */
function withNuGetOrgLinks<T extends NuGetPackage>(row: T, nugetOrg: boolean): T & { readmeUrl?: string } {
    if (!nugetOrg) {
        return { ...row, iconUrl: undefined };
    }
    const base = `${FLAT}/${row.id.toLowerCase()}/${row.currentVersion.toLowerCase()}`;
    return { ...row, readmeUrl: `${base}/readme`, iconUrl: `${base}/icon` };
}

const usesNuGetOrg = (sources: readonly PackageSource[]) => sources.some(source => source.enabled && isNuGetOrgUrl(source.url));

/** The installed tools (the repository's from `solutionDir` upwards, then the global ones); with `details`, their package details too */
export async function readToolsState(solutionDir: string, repository: string, deps: ToolsCatalogDeps, details: boolean): Promise<DotnetToolsState> {
    const manifests = findToolManifests(solutionDir);
    const [global, sources] = await Promise.all([
        deps.listGlobal(solutionDir).catch(() => []),
        deps.sources().catch(() => [] as PackageSource[]),
    ]);
    const nugetOrg = usesNuGetOrg(sources);
    const tools = [...localToolsFromManifests(manifests), ...global];
    const installed = await Promise.all(tools.map(async (tool): Promise<ToolRow> => {
        const known = details ? await deps.details(tool.id).catch(() => null) : null;
        const row: ToolRow = {
            ...(known ?? {}),
            id: tool.id,
            currentVersion: tool.version,
            scope: tool.scope,
            commands: tool.commands,
            restored: tool.scope === 'global' || deps.restored(tool.id, tool.version),
            manifest: tool.manifest,
        };
        return details ? withNuGetOrgLinks(row, nugetOrg) : row;
    }));
    return {
        repository,
        manifests,
        installed,
        sources: sources.filter(source => source.enabled && !source.isLocal).map(source => source.name),
        complete: details,
    };
}

/** Browse: packages of type DotnetTool; an empty query lists the most downloaded */
export async function searchTools(query: string, source: string, deps: ToolsCatalogDeps): Promise<ToolRow[]> {
    const [found, sources] = await Promise.all([
        deps.search({ query, source: source || undefined, packageType: 'DotnetTool', take: 50 }),
        deps.sources().catch(() => [] as PackageSource[]),
    ]);
    const nugetOrg = usesNuGetOrg(sources);
    // Search results of nuget.org carry their own icon; README from nuget.org as for installed tools
    return found.map(pkg => ({ ...pkg, readmeUrl: nugetOrg ? `${FLAT}/${pkg.id.toLowerCase()}/${pkg.currentVersion.toLowerCase()}/readme` : undefined }));
}

/** The commands of a tool version, from its package: first from the source it was found on, then the other enabled feeds */
export async function readToolCommands(id: string, version: string, sourceName: string | undefined, deps: ToolsCatalogDeps,
    commandsOf: (nupkg: Buffer) => string[] = toolCommandsFromNupkg): Promise<string[]> {
    const sources = (await deps.sources()).filter(source => source.enabled && !source.isLocal);
    const ordered = [...sources.filter(source => source.name === sourceName), ...sources.filter(source => source.name !== sourceName)];
    for (const source of ordered) {
        const nupkg = await deps.download(source.url, id, version, await deps.token(source).catch(() => undefined)).catch(() => undefined);
        if (nupkg) {
            return commandsOf(nupkg);
        }
    }
    return [];
}

/**
 * The commands of tool versions, read once per id and version for a tab's life. A failed read (an error, or no commands: every tool
 * has one, so the package was not downloaded) is not kept: the next question reads again. `clear` (Refresh) forgets them all.
 */
export class ToolCommandsCache {
    private readonly entries = new Map<string, Promise<string[]>>();

    get(id: string, version: string, load: () => Promise<string[]>): Promise<string[]> {
        const key = `${id.toLowerCase()}@${version.toLowerCase()}`;
        let commands = this.entries.get(key);
        if (!commands) {
            const read: Promise<string[]> = load().catch(() => []).then(result => {
                if (result.length === 0 && this.entries.get(key) === read) {
                    this.entries.delete(key);
                }
                return result;
            });
            commands = read;
            this.entries.set(key, commands);
        }
        return commands;
    }

    clear(): void {
        this.entries.clear();
    }
}
