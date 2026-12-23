import { logger } from '../../core/logger';

/**
 * The one invalidation of the NuGet caches: Refresh (NuGet manager, Manage .NET Tools) and every edit of the package sources call
 * `invalidateNuGetCaches()`, and every cache of feed answers registers here (the V3 client's requests, package details and
 * service indexes, the list of sources, the shared `dotnet list package` answers, each `LookupCache`). So nothing keeps serving
 * an old answer after a Refresh until its own time runs out.
 */
const log = logger('NuGetCaches');

type Clear = () => void | Promise<void>;

const clears = new Set<Clear>();
let generation = 0;

/** Counts the invalidations: an answer to a request made before one must not be stored after it */
export function cacheGeneration(): number {
    return generation;
}

/** Registers a cache's clear; returns the unregister */
export function onNuGetCachesInvalidated(clear: Clear): () => void {
    clears.add(clear);
    return () => { clears.delete(clear); };
}

/** Clears every NuGet cache (memory and disk), so the next lookups ask the feeds again */
export async function invalidateNuGetCaches(): Promise<void> {
    generation++;
    await Promise.all([...clears].map(clear => Promise.resolve().then(clear).catch(error => log.warn('A NuGet cache could not be cleared:', error))));
}
