// Sends a resolved request with Node's http/https, as Visual Studio's HttpClient does: redirects followed (a 301/302 after a POST and
// a 303 become a GET), a compressed body unpacked, the headers in the case the server wrote them. A localhost URL accepts the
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
}

export interface SendOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
}

/** HttpClient's default */
const DEFAULT_TIMEOUT_MS = 100_000;
const MAX_REDIRECTS = 50;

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
            const chunks: Buffer[] = [];
            incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
            incoming.on('error', reject);
            incoming.on('end', () => {
                const raw = incoming.rawHeaders;
                const responseHeaders: HttpHeader[] = [];
                for (let i = 0; i + 1 < raw.length; i += 2) {
                    responseHeaders.push({ name: raw[i], value: raw[i + 1] });
                }
                let content: Buffer = Buffer.concat(chunks);
                try {
                    content = decode(content, String(incoming.headers['content-encoding'] ?? ''));
                } catch {
                    // shown as it came
                }
                resolve({
                    status: incoming.statusCode ?? 0,
                    statusText: incoming.statusMessage ?? '',
                    httpVersion: incoming.httpVersion,
                    headers: responseHeaders,
                    body: content,
                    url: url.toString(),
                });
            });
        });
        outgoing.setTimeout(timeoutMs, () => outgoing.destroy(new Error(t('No response within {0} ms', timeoutMs))));
        outgoing.on('error', reject);
        outgoing.end(body);
    });
}

function decode(body: Buffer, encoding: string): Buffer {
    switch (encoding.trim().toLowerCase()) {
        case 'gzip': return zlib.gunzipSync(body);
        case 'deflate': return zlib.inflateSync(body);
        case 'br': return zlib.brotliDecompressSync(body);
        default: return body;
    }
}
