/** What a failed request says when the source could not be reached at all (DNS, refused, timeout, reset, a proxy) */
const NETWORK_FAILURE = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up|Proxy Authentication Required/i;

/**
 * Without network every package lookup fails with the same reason: one warning for those sources and that reason per session, not
 * one per package (#12). A failure that is about the package (a feed without it, 404) is warned each time, as before.
 */
export class UnreachableWarnings {
    private readonly warned = new Set<string>();

    isNetworkFailure(reason: string): boolean {
        return NETWORK_FAILURE.test(reason);
    }

    shouldWarn(reason: string): boolean {
        if (!this.isNetworkFailure(reason)) {
            return true;
        }
        if (this.warned.has(reason)) {
            return false;
        }
        this.warned.add(reason);
        return true;
    }
}
