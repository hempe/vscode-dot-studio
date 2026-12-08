/** Where Update... on a package in the Solution Explorer should land in the NuGet manager */
export interface OpenAt {
    readonly packageId: string;
}

interface Lists {
    readonly installed: readonly { readonly id: string }[];
    readonly updates: readonly { readonly id: string }[];
    /** The host sent fresh data (not the last time's, shown while it works): the Updates list is complete */
    readonly fresh: boolean;
}

/**
 * Visual Studio's Update... on a package (NuGet 5.9): the Updates tab with the package selected; when it has no update, Installed
 * with it selected (or without a selection when the project lost it). 'wait' while the lists are not known yet.
 */
export function openAtTarget(openAt: OpenAt, lists: Lists): { tab: 'updates' | 'installed'; packageId?: string } | 'wait' {
    const find = (list: Lists['installed']) => list.find(item => item.id.toLowerCase() === openAt.packageId.toLowerCase());
    const update = find(lists.updates);
    if (update) {
        return { tab: 'updates', packageId: update.id };
    }
    // Not known yet: the updates are still worked out, or the lookup failed and sent no lists (a later refresh brings them)
    if (!lists.fresh || lists.installed.length === 0) {
        return 'wait';
    }
    const installed = find(lists.installed);
    return installed ? { tab: 'installed', packageId: installed.id } : { tab: 'installed' };
}
