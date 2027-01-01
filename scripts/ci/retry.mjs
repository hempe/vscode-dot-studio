// Retries of downloads in CI (the Marketplace, open-vsx.org): a 5xx answer or a network error is the server's trouble, not ours, and is
// tried again a few times with a short pause; anything else (a 404, a wrong checksum, a bad argument) fails at once.
// Windows CI 53180295297 (lane cpm): `code --install-extension ms-dotnettools.csharp` got "Server returned 503" and the lane failed.

/** Network errors worth another try (Node's fetch wraps them in `cause`) */
const NETWORK_CODES = /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|ENETUNREACH|EHOSTUNREACH|UND_ERR_[A-Z_]+)$/;
/** The same in a command's output (the VS Code CLI prints "Server returned 503" or the error code) */
const TRANSIENT_TEXT = /Server returned 5\d\d|\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH)\b|socket hang up|fetch failed|net::ERR_/i;

/** Whether an error is the server's or the network's trouble: an HTTP status of 500 or more, a network error code, or such a message */
export function isTransient(error) {
    if (!error) return false;
    if (typeof error.status === 'number') return error.status >= 500;
    for (let e = error; e; e = e.cause) {
        if (typeof e.code === 'string' && NETWORK_CODES.test(e.code)) return true;
    }
    return TRANSIENT_TEXT.test(`${error.message ?? ''}\n${error.output ?? ''}`);
}

/**
 * Runs `fn` and, when it fails with a transient error (isTransient), again after a pause, up to `tries` times and only while the next
 * try starts before the deadline; each retry is logged. Any other error, and the last one, is thrown.
 */
export async function withRetry(what, fn, { tries = 3, deadlineMs = 120_000, pausesMs = [5_000, 20_000], log = console.error, sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now } = {}) {
    const deadline = now() + deadlineMs;
    for (let attempt = 1; ; attempt++) {
        try {
            return await fn(attempt);
        } catch (error) {
            const pause = pausesMs[Math.min(attempt - 1, pausesMs.length - 1)] ?? 0;
            if (attempt >= tries || !isTransient(error) || now() + pause >= deadline) throw error;
            log(`${what} failed (try ${attempt} of ${tries}: ${String(error?.message ?? error).split('\n')[0]}); again in ${Math.round(pause / 1000)} s`);
            await sleep(pause);
        }
    }
}

/** fetch() that throws on an answer that is not ok, with its `status` (so isTransient tells a 503 from a 404) */
export async function fetchOk(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw Object.assign(new Error(`${url}: ${response.status} ${response.statusText}`.trim()), { status: response.status });
    return response;
}

/** fetchOk with withRetry: the body read inside the retry too (`read`: 'json', 'arrayBuffer' or 'text'), as a download can break midway */
export function fetchWithRetry(url, read, options, retry) {
    return withRetry(`Downloading ${url}`, async () => (await fetchOk(url, options))[read](), retry);
}
