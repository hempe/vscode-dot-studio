import * as http from 'http';
import * as https from 'https';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { execFileSync } from 'child_process';
import { AddressInfo } from 'net';
import { isLocalhost, MAX_RESPONSE_BYTES, redirectRequest, sendRequest } from './send';

describe('redirectRequest (as HttpClient follows a redirect)', () => {
    const headers = [
        { name: 'Authorization', value: 'Bearer secret' },
        { name: 'Cookie', value: 'session=1' },
        { name: 'Accept', value: 'application/json' },
    ];
    const names = (request: { headers: { name: string }[] } | undefined) => request?.headers.map(header => header.name);

    it('keeps the headers on the same origin', () => {
        expect(names(redirectRequest({ method: 'GET', url: 'https://api.local/a', headers }, 302, '/b'))).toEqual(['Authorization', 'Cookie', 'Accept']);
    });

    it('drops Authorization, Cookie and Host when the redirect leaves the origin', () => {
        const next = redirectRequest({ method: 'GET', url: 'https://api.local/a', headers: [...headers, { name: 'Host', value: 'api.local' }] }, 302, 'https://other.example/b');
        expect(next?.url).toBe('https://other.example/b');
        expect(names(next)).toEqual(['Accept']);
    });

    it('does not follow from https to http (the token would go out in clear text)', () => {
        expect(redirectRequest({ method: 'GET', url: 'https://api.local/a', headers }, 302, 'http://api.local/b')).toBeUndefined();
    });

    it('a 302 after a POST becomes a GET without the body and its content headers', () => {
        const next = redirectRequest({ method: 'POST', url: 'http://api.local/a', headers: [{ name: 'Content-Type', value: 'text/plain' }], body: 'x' }, 302, '/b');
        expect(next).toEqual({ method: 'GET', url: 'http://api.local/b', headers: [], body: undefined });
    });
});

describe('sendRequest', () => {
    let server: http.Server;
    let base = '';
    const seen: Array<{ method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }> = [];

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
                seen.push({ method: req.method, url: req.url, headers: req.headers, body });
                if (req.url === '/redirect') {
                    res.writeHead(302, { Location: '/json' });
                    res.end();
                } else if (req.url === '/gzip') {
                    res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Type': 'text/plain' });
                    res.end(zlib.gzipSync('unzipped'));
                } else if (req.url === '/deflate') {
                    res.writeHead(200, { 'Content-Encoding': 'deflate', 'Content-Type': 'text/plain' });
                    res.end(zlib.deflateSync('inflated'));
                } else if (req.url === '/br') {
                    res.writeHead(200, { 'Content-Encoding': 'br', 'Content-Type': 'text/plain' });
                    res.end(zlib.brotliCompressSync('unbrotlied'));
                } else if (req.url?.startsWith('/bomb/')) {
                    const encoding = req.url.slice('/bomb/'.length);
                    const zeros = Buffer.alloc(encoding === 'big' ? 65 * 1024 * 1024 : 1024 * 1024);
                    const packed = encoding === 'deflate' ? zlib.deflateSync(zeros) : encoding === 'br' ? zlib.brotliCompressSync(zeros) : zlib.gzipSync(zeros);
                    res.writeHead(200, { 'Content-Encoding': encoding === 'big' ? 'gzip' : encoding, 'Content-Type': 'application/octet-stream' });
                    res.end(packed);
                } else if (req.url === '/gzip-big') {
                    res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Type': 'application/octet-stream' });
                    res.end(zlib.gzipSync(crypto.randomBytes(100_000)));
                } else if (req.url === '/plain-big') {
                    res.writeHead(200, { 'Content-Type': 'text/plain' });
                    res.end(Buffer.alloc(100_000, 'x'));
                } else if (req.url === '/slow') {
                    setTimeout(() => res.end('late'), 2000);
                } else {
                    res.writeHead(201, 'Created', { 'Content-Type': 'application/json', 'X-Custom': 'yes' });
                    res.end(JSON.stringify({ echo: body }));
                }
            });
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => { server.closeAllConnections?.(); server.close(); });
    beforeEach(() => { seen.length = 0; });

    it('sends method, headers and body; returns status, headers in their case, body and time', async () => {
        const response = await sendRequest({ method: 'POST', url: `${base}/json`, headers: [{ name: 'Content-Type', value: 'application/json' }], body: '{"a":1}' });
        expect(seen[0]).toMatchObject({ method: 'POST', url: '/json', body: '{"a":1}' });
        expect(seen[0].headers['content-type']).toBe('application/json');
        expect(response.status).toBe(201);
        expect(response.statusText).toBe('Created');
        expect(response.httpVersion).toBe('1.1');
        expect(response.headers).toContainEqual({ name: 'X-Custom', value: 'yes' });
        expect(response.body.toString()).toBe('{"echo":"{\\"a\\":1}"}');
        expect(response.elapsedMs).toBeGreaterThanOrEqual(0);
    });

    it('follows a redirect (a 302 after a POST becomes a GET, as HttpClient does)', async () => {
        const response = await sendRequest({ method: 'POST', url: `${base}/redirect`, headers: [], body: 'x' });
        expect(seen.map(s => [s.method, s.url])).toEqual([['POST', '/redirect'], ['GET', '/json']]);
        expect(response.status).toBe(201);
    });

    it('unpacks a gzip body', async () => {
        const response = await sendRequest({ method: 'GET', url: `${base}/gzip`, headers: [] });
        expect(response.body.toString()).toBe('unzipped');
    });

    it('unpacks a deflate and a br body', async () => {
        expect((await sendRequest({ method: 'GET', url: `${base}/deflate`, headers: [] })).body.toString()).toBe('inflated');
        expect((await sendRequest({ method: 'GET', url: `${base}/br`, headers: [] })).body.toString()).toBe('unbrotlied');
    });

    it('unpacks at most the limit and says the body was cut (a few KB of gzip can unpack to gigabytes)', async () => {
        for (const encoding of ['gzip', 'deflate', 'br']) {
            const response = await sendRequest({ method: 'GET', url: `${base}/bomb/${encoding}`, headers: [] }, { maxBodyBytes: 1000 });
            expect([encoding, response.body.length, response.cut]).toEqual([encoding, 1000, true]);
        }
        const whole = await sendRequest({ method: 'GET', url: `${base}/gzip`, headers: [] }, { maxBodyBytes: 1000 });
        expect([whole.body.toString(), whole.cut]).toEqual(['unzipped', false]);
    });

    it('reads at most the limit of a body that is not packed either', async () => {
        const response = await sendRequest({ method: 'GET', url: `${base}/plain-big`, headers: [] }, { maxBodyBytes: 1000 });
        expect([response.body.length, response.cut]).toEqual([1000, true]);
    });

    it('a packed body cut while it came keeps what was unpacked of it', async () => {
        const response = await sendRequest({ method: 'GET', url: `${base}/gzip-big`, headers: [] }, { maxBodyBytes: 50_000 });
        expect(response.cut).toBe(true);
        expect(response.body.length).toBeGreaterThan(0);
        expect(response.body.length).toBeLessThanOrEqual(50_000);
    });

    it('the limit is 64 MB', async () => {
        const response = await sendRequest({ method: 'GET', url: `${base}/bomb/big`, headers: [] });
        expect([response.body.length, response.cut]).toEqual([MAX_RESPONSE_BYTES, true]);
        expect(MAX_RESPONSE_BYTES).toBe(64 * 1024 * 1024);
    });

    it('a timeout is an error that says so', async () => {
        await expect(sendRequest({ method: 'GET', url: `${base}/slow`, headers: [] }, { timeoutMs: 200 })).rejects.toThrow(/200/);
    });

    it('an URL that is not http(s) is an error', async () => {
        await expect(sendRequest({ method: 'GET', url: 'localhost:5000/x', headers: [] })).rejects.toThrow(/localhost:5000\/x/);
    });

    it('can be cancelled', async () => {
        const controller = new AbortController();
        const sending = sendRequest({ method: 'GET', url: `${base}/slow`, headers: [] }, { signal: controller.signal });
        setTimeout(() => controller.abort(), 50);
        await expect(sending).rejects.toThrow();
    });

    it('localhost in every form counts as localhost; other hosts do not', () => {
        for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '[::1]']) {
            expect(isLocalhost(host)).toBe(true);
        }
        for (const host of ['example.com', 'localhost.example.com', '10.0.0.1', '128.0.0.1']) {
            expect(isLocalhost(host)).toBe(false);
        }
    });

    // The ASP.NET Core development certificate is self-signed for localhost; Node does not trust it on Linux. A self-signed certificate
    // made with openssl stands in for it (no key in the repository); skipped where openssl is not on PATH.
    const openssl = (() => { try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
    (openssl ? it : it.skip)('https://localhost with a self-signed certificate (as the development certificate) is accepted', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-https-'));
        try {
            execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
                '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost',
                '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
            const secure = https.createServer({ key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) },
                (_req, res) => res.end('secure'));
            await new Promise<void>(resolve => secure.listen(0, '127.0.0.1', resolve));
            try {
                const port = (secure.address() as AddressInfo).port;
                expect((await sendRequest({ method: 'GET', url: `https://localhost:${port}/`, headers: [] })).body.toString()).toBe('secure');
                expect((await sendRequest({ method: 'GET', url: `https://127.0.0.1:${port}/`, headers: [] })).body.toString()).toBe('secure');
            } finally {
                secure.closeAllConnections?.();
                secure.close();
            }
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
