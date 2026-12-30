import * as http from 'http';
import * as https from 'https';
import type { TcpNetConnectOpts } from 'net';
import { responseText } from './httpBody';

export interface HttpResult {
    body: string;
    statusCode: number;
    etag?: string;
    /** With `raw`: the body's bytes as they came (`body` is then empty) */
    bytes?: Buffer;
}

export interface HttpGetOptions {
    headers: Record<string, string>;
    /** Time without data before the request fails */
    idleTimeoutMs?: number;
    /** Time for the whole answer, redirects included */
    totalTimeoutMs?: number;
    /** Bytes of the (compressed) answer; more fails the request */
    maxBytes?: number;
    maxRedirects?: number;
    /** The bytes instead of the text (a package, not JSON) */
    raw?: boolean;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** How long a connection to one address (IPv6 or IPv4) may take before the next address is tried (#209) */
const ADDRESS_ATTEMPT_MS = 2500;

/** 30 for 30000, 0.4 for 400 */
const seconds = (ms: number) => String(Math.round(ms / 100) / 10);

/** A request that waited too long: the message says how long (a feed that accepts and never answers), the code is the system's for it */
function timedOut(message: string): Error {
    return Object.assign(new Error(message), { code: 'ETIMEDOUT' });
}

/**
 * Whether credentials sent to the address would cross the network unencrypted: plain `http://` to another machine. `http://`
 * to this machine (localhost, 127.0.0.0/8, [::1]: what browsers count as a secure context) does not leave it.
 */
export function isUnencrypted(url: string | URL): boolean {
    let target: URL;
    try {
        target = typeof url === 'string' ? new URL(url.trim()) : url;
    } catch {
        return /^\s*http:/i.test(String(url));
    }
    if (target.protocol !== 'http:') {
        return false;
    }
    const host = target.hostname.toLowerCase();
    return !(host === 'localhost' || host.endsWith('.localhost') || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || host === '[::1]');
}

/**
 * The headers for a request to `target`: without `Authorization` over unencrypted http to another machine (credentials never
 * cross the network in clear, whatever the source's allowInsecureConnections says), and on a redirect that leaves the origin
 * (`from`) they were meant for.
 */
export function headersFor(target: URL, headers: Record<string, string>, from?: URL): Record<string, string> {
    if (!isUnencrypted(target) && (!from || from.origin === target.origin)) {
        return headers;
    }
    const { Authorization: _dropped, ...withoutAuth } = headers;
    return withoutAuth;
}

/**
 * The options of a GET to `target`. Happy eyeballs with a realistic time per address: Node's 250 ms ran out for the IPv4 connect in a
 * burst of requests, IPv6 had no route, and the request failed with "ETIMEDOUT, ENETUNREACH" while the feed was fine (#209)
 */
export function requestOptions(target: URL, headers: Record<string, string>): http.RequestOptions & Pick<TcpNetConnectOpts, 'autoSelectFamily' | 'autoSelectFamilyAttemptTimeout'> {
    return {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'http:' ? 80 : 443),
        path: target.pathname + target.search,
        method: 'GET',
        headers,
        autoSelectFamily: true,
        autoSelectFamilyAttemptTimeout: ADDRESS_ATTEMPT_MS,
    };
}

/**
 * GET over https or http (a source can be `http://`), following redirects the way a NuGet client does. The
 * `Authorization` header never goes over http to another machine (`headersFor`), and only to the origin it was meant for: a redirect to another host,
 * port or protocol is followed without it. An answer bigger than `maxBytes` or slower than the total time fails.
 */
export function httpGet(url: string, options: HttpGetOptions): Promise<HttpResult> {
    const { idleTimeoutMs = 30000, totalTimeoutMs = 120000, maxBytes = 64 * 1024 * 1024, maxRedirects = 5 } = options;
    const deadline = Date.now() + totalTimeoutMs;

    return new Promise<HttpResult>((resolve, reject) => {
        // Node keeps connections alive: a server that closes an idle one just as the next request is written on it ends that request
        // with "socket hang up" (ECONNRESET) before any answer, which is not the feed failing; such a request is sent again once on a
        // connection of its own (not the pool's, whose other idle connections the server may have closed too), as Node's documentation
        // advises (seen on Windows: the feed-health check then took the feed for down)
        let resent = false;
        const get = (target: URL, headers: Record<string, string>, redirectsLeft: number): void => {
            const client = target.protocol === 'http:' ? http : target.protocol === 'https:' ? https : undefined;
            if (!client) {
                reject(new Error(`Unsupported protocol ${target.protocol}`));
                return;
            }
            // The time without data is our own timer, not the socket's timeout: an agent can put its own timeout on the socket (VS Code's
            // extension host: 5 s), and the request's 'timeout' event then ended a slow search after 5 s as "No answer within 30 s" (#209)
            let idle: ReturnType<typeof setTimeout> | undefined;
            const waiting = () => {
                clearTimeout(idle);
                idle = setTimeout(() => {
                    request.destroy();
                    reject(timedOut(`No answer within ${seconds(idleTimeoutMs)} s`));
                }, idleTimeoutMs);
            };
            const request = client.request({ ...requestOptions(target, headers), ...(resent ? { agent: false } : {}) }, response => {
                waiting();
                const status = response.statusCode ?? 0;
                const location = response.headers['location'];
                if (REDIRECTS.has(status) && location) {
                    response.resume();
                    if (redirectsLeft <= 0) {
                        reject(new Error('Too many redirects'));
                        return;
                    }
                    const next = new URL(location, target);
                    get(next, headersFor(next, headers, target), redirectsLeft - 1);
                    return;
                }
                const chunks: Buffer[] = [];
                let size = 0;
                response.on('data', (chunk: Buffer) => {
                    waiting();
                    size += chunk.length;
                    if (size > maxBytes) {
                        request.destroy();
                        reject(new Error(`The response is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`));
                        return;
                    }
                    chunks.push(chunk);
                });
                response.on('end', () => {
                    try {
                        resolve(options.raw
                            ? { statusCode: status, body: '', bytes: Buffer.concat(chunks), etag: response.headers['etag'] }
                            : { statusCode: status, body: responseText(chunks, response.headers['content-encoding']), etag: response.headers['etag'] });
                    } catch (error) {
                        reject(error);
                    }
                });
                response.on('error', reject);
            });
            request.on('error', (error: NodeJS.ErrnoException) => {
                if (!resent && request.reusedSocket && (error.code === 'ECONNRESET' || /socket hang up/i.test(error.message))) {
                    resent = true;
                    clearTimeout(total);
                    clearTimeout(idle);
                    get(target, headers, redirectsLeft);
                    return;
                }
                reject(error);
            });
            waiting();
            const remaining = deadline - Date.now();
            const total = setTimeout(() => {
                request.destroy();
                reject(timedOut(`No complete answer within ${seconds(totalTimeoutMs)} s`));
            }, Math.max(remaining, 1));
            request.on('close', () => { clearTimeout(total); clearTimeout(idle); });
            request.end();
        };

        try {
            const target = new URL(url);
            get(target, headersFor(target, options.headers), maxRedirects);
        } catch (error) {
            reject(error);
        }
    });
}
