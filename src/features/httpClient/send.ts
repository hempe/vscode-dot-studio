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
        if (!location || ![301, 302, 303, 307, 308].includes(response.status) || redirects >= MAX_REDIRECTS) {
            return { ...response, elapsedMs: Date.now() - started };
        }
        const toGet = response.status === 303 || ((response.status === 301 || response.status === 302) && current.method === 'POST');
        current = {
            method: toGet ? 'GET' : current.method,
            url: new URL(location, current.url).toString(),
            headers: toGet ? current.headers.filter(header => !/^content-(type|length)$/i.test(header.name)) : current.headers,
            body: toGet ? undefined : current.body,
        };
    }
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
