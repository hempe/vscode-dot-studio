// Sends a resolved request with Node's http/https, as Visual Studio's HttpClient does: redirects followed (a 301/302 after a POST and
// a 303 become a GET), a compressed body unpacked (64 MB of it at most), the headers in the case the server wrote them. A localhost URL accepts the
// ASP.NET Core development certificate also where Node does not trust it (Linux: Node has its own certificate list).
import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';
import { t } from '../../core/i18n';
import type { HttpHeader } from './httpFile';

export interface OutgoingRequest {
    method: string;
    url: string;
    headers: HttpHeader[];
    body?: string;
}

export interface HttpResponse {
    status: number;
    statusText: string;
    httpVersion: string;
    headers: HttpHeader[];
    body: Buffer;
    elapsedMs: number;
    /** The URL that answered (after redirects) */
    url: string;
    /** The body was larger than the limit (as it came or unpacked) and holds only its start */
    cut?: boolean;
}

export interface SendOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
    /** The most bytes of a body kept, as it came and unpacked (default MAX_RESPONSE_BYTES) */
    maxBodyBytes?: number;
}

/** HttpClient's default */
const DEFAULT_TIMEOUT_MS = 100_000;
const MAX_REDIRECTS = 50;
/** The most bytes of a response body kept: a few KB of gzip can unpack to gigabytes */
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

export const isLocalhost = (host: string) => /^(localhost|127(\.\d+){3}|\[::1\]|::1)$/i.test(host);

export async function sendRequest(request: OutgoingRequest, options: SendOptions = {}): Promise<HttpResponse> {
    const started = Date.now();
    let current = request;
    for (let redirects = 0; ; redirects++) {
        const response = await once(current, options);
        const location = response.headers.find(header => header.name.toLowerCase() === 'location')?.value;
        const next = location && redirects < MAX_REDIRECTS ? redirectRequest(current, response.status, location) : undefined;
        if (!next) {
            return { ...response, elapsedMs: Date.now() - started };
        }
        current = next;
    }
}

/**
 * The request a redirect leads to, or undefined when it is not followed: not a redirect status, a Location that is no URL, or
 * from https to http (HttpClient does not follow that either). Leaving the origin drops Authorization, Cookie and Host: a token
 * is not handed to another server.
 */
export function redirectRequest(current: OutgoingRequest, status: number, location: string): OutgoingRequest | undefined {
    if (![301, 302, 303, 307, 308].includes(status)) {
        return undefined;
    }
    let from: URL;
    let to: URL;
    try {
        from = new URL(current.url);
        to = new URL(location, current.url);
    } catch {
        return undefined;
    }
    if (from.protocol === 'https:' && to.protocol === 'http:') {
        return undefined;
    }
    const toGet = status === 303 || ((status === 301 || status === 302) && current.method === 'POST');
    const sameOrigin = from.origin === to.origin;
    return {
        method: toGet ? 'GET' : current.method,
        url: to.toString(),
        headers: current.headers.filter(header => !(toGet && /^content-(type|length)$/i.test(header.name))
            && !(!sameOrigin && /^(authorization|cookie|host)$/i.test(header.name))),
        body: toGet ? undefined : current.body,
    };
}

function once(request: OutgoingRequest, options: SendOptions): Promise<Omit<HttpResponse, 'elapsedMs'>> {
    let url: URL;
    try {
        url = new URL(request.url);
    } catch {
        url = new URL('invalid:');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return Promise.reject(new Error(t('{0} is not an http or https URL', request.url)));
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
        const headers: http.OutgoingHttpHeaders = {};
        for (const header of request.headers) {
            const existing = headers[header.name];
            headers[header.name] = existing === undefined ? header.value : `${String(existing)}, ${header.value}`;
        }
        const body = request.body === undefined ? undefined : Buffer.from(request.body, 'utf8');
        if (body && !request.headers.some(header => header.name.toLowerCase() === 'content-length')) {
            headers['Content-Length'] = body.length;
        }
        const transport = url.protocol === 'https:' ? https : http;
        const outgoing = transport.request(url, {
            method: request.method,
            headers,
            signal: options.signal,
            ...(url.protocol === 'https:' && isLocalhost(url.hostname) ? { rejectUnauthorized: false } : {}),
        }, incoming => {
            const maxBytes = options.maxBodyBytes ?? MAX_RESPONSE_BYTES;
            const chunks: Buffer[] = [];
            let size = 0;
            let cut = false;
            let finished = false;
            const finish = () => {
                if (finished) {
                    return;
                }
                finished = true;
                const raw = incoming.rawHeaders;
                const responseHeaders: HttpHeader[] = [];
                for (let i = 0; i + 1 < raw.length; i += 2) {
                    responseHeaders.push({ name: raw[i], value: raw[i + 1] });
                }
                const content: Buffer = Buffer.concat(chunks);
                const answer = (body: Buffer, bodyCut: boolean) => resolve({
                    status: incoming.statusCode ?? 0,
                    statusText: incoming.statusMessage ?? '',
                    httpVersion: incoming.httpVersion,
                    headers: responseHeaders,
                    body,
                    url: url.toString(),
                    cut: bodyCut,
                });
                decode(content, String(incoming.headers['content-encoding'] ?? ''), maxBytes, cut).then(
                    decoded => answer(decoded.body, cut || decoded.cut),
                    () => answer(content, cut), // shown as it came
                );
            };
            incoming.on('data', (chunk: Buffer) => {
                if (cut) {
                    return;
                }
                const room = maxBytes - size;
                chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
                size += Math.min(chunk.length, room);
                if (chunk.length > room) {
                    // The rest is not read: the connection is closed
                    cut = true;
                    finish();
                    incoming.destroy();
                }
            });
            incoming.on('error', error => { if (!finished) { reject(error); } });
            incoming.on('end', finish);
        });
        outgoing.setTimeout(timeoutMs, () => outgoing.destroy(new Error(t('No response within {0} ms', timeoutMs))));
        outgoing.on('error', reject);
        outgoing.end(body);
    });
}

/**
 * The body unpacked as its Content-Encoding says, at most `maxBytes` of it (then `cut`). A body cut while it came ends in the
 * middle of the packed stream: what was unpacked until then is kept.
 */
function decode(body: Buffer, encoding: string, maxBytes: number, inputCut = false): Promise<{ body: Buffer; cut: boolean }> {
    const unpack = (() => {
        switch (encoding.trim().toLowerCase()) {
            case 'gzip': return zlib.createGunzip();
            case 'deflate': return zlib.createInflate();
            case 'br': return zlib.createBrotliDecompress();
            default: return undefined;
        }
    })();
    if (!unpack) {
        return Promise.resolve({ body, cut: false });
    }
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        unpack.on('data', (chunk: Buffer) => {
            if (done) {
                return;
            }
            const room = maxBytes - size;
            if (chunk.length > room) {
                chunks.push(chunk.subarray(0, room));
                done = true;
                unpack.destroy();
                resolve({ body: Buffer.concat(chunks), cut: true });
                return;
            }
            chunks.push(chunk);
            size += chunk.length;
        });
        unpack.on('end', () => {
            if (!done) {
                done = true;
                resolve({ body: Buffer.concat(chunks), cut: false });
            }
        });
        unpack.on('error', error => {
            if (!done) {
                done = true;
                if (inputCut) {
                    resolve({ body: Buffer.concat(chunks), cut: true });
                } else {
                    reject(error);
                }
            }
        });
        unpack.end(body);
    });
}
