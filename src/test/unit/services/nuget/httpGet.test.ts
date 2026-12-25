import { afterEach, describe, expect, it } from "vitest";
import * as http from 'http';
import { AddressInfo } from 'net';
import * as net from 'net';
import { headersFor, httpGet, isUnencrypted, requestOptions } from '../../../../services/nuget/httpGet';

describe('httpGet (review A4-13)', () => {
    const servers: http.Server[] = [];
    const seen: { url?: string; authorization?: string }[] = [];

    const serve = async (handler: http.RequestListener): Promise<string> => {
        const server = http.createServer(handler);
        servers.push(server);
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    };
    afterEach(async () => {
        seen.length = 0;
        await Promise.all(servers.splice(0).map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
    });

    // #209: Node's happy eyeballs gave each address 250 ms; in a burst of requests the IPv4 connect took longer, IPv6 had no route, and
    // the request failed with "ETIMEDOUT, ENETUNREACH" while the feed was fine. Each address gets a realistic time before the next is tried
    it('tries the next address family only after a realistic time per address (#209)', () => {
        const options = requestOptions(new URL('https://api.nuget.org/v3/index.json?x=1'), { Accept: 'application/json' });
        expect(options).toMatchObject({ hostname: 'api.nuget.org', port: 443, path: '/v3/index.json?x=1', method: 'GET', autoSelectFamily: true });
        expect(options.autoSelectFamilyAttemptTimeout).toBeGreaterThanOrEqual(2000);
    });

    // #209: in VS Code's extension host a search that took longer than 5 s (the machine busy with dotnet processes) failed after 5 s
    // with "No answer within 30 s": the connection's agent put its own socket timeout on the socket, and the request's 'timeout' event
    // came from it. Our time without data is our own timer, whatever the socket's timeout says
    it('waits for a slow answer up to its own time, whatever socket timeout an agent sets (#209)', async () => {
        const base = await serve((_req, res) => { setTimeout(() => res.end('late'), 1200); });
        const agent = http.globalAgent as http.Agent & { createConnection: (...args: unknown[]) => net.Socket };
        const original = agent.createConnection;
        // an agent that sets a short timeout of its own once the socket is there (VS Code's proxy agent: 5 s)
        agent.createConnection = function (this: unknown, ...args: unknown[]) {
            const socket = original.apply(this, args);
            socket.once('connect', () => setTimeout(() => socket.setTimeout(300), 20));
            return socket;
        };
        try {
            expect(await httpGet(`${base}/slow`, { headers: {} })).toMatchObject({ statusCode: 200, body: 'late' });
        } finally {
            agent.createConnection = original;
        }
    }, 10000);

    it('reads an http:// source', async () => {
        const base = await serve((_req, res) => { res.end('{"ok":true}'); });
        expect(await httpGet(`${base}/index.json`, { headers: {} })).toMatchObject({ statusCode: 200, body: '{"ok":true}' });
    });

    it('asks again once on a new connection when a kept-alive one was closed by the server as it was reused (Windows CI 51689751364)', async () => {
        // Node keeps connections alive; a server that closes an idle one just as the next request is written on it ends that request
        // with "socket hang up" before any answer. Not the feed being down: the feed-health check would count it so for a minute
        const answered = new WeakSet<net.Socket>();
        let requests = 0;
        const base = await serve((req, res) => {
            requests++;
            if (answered.has(req.socket)) { req.socket.destroy(); return; }
            answered.add(req.socket);
            res.end('ok');
        });
        expect((await httpGet(`${base}/first`, { headers: {} })).body).toBe('ok');
        expect((await httpGet(`${base}/second`, { headers: {} })).body).toBe('ok');
        expect(requests).toBe(3);
    });

    it('asks again on a connection of its own, not on another kept-alive one the server closed too (Windows CI 51691544055)', async () => {
        // Two requests at once leave two idle connections in Node's pool; the server closes both. The request sent again must not take the
        // second stale one
        const answered = new WeakSet<net.Socket>();
        const base = await serve((req, res) => {
            if (answered.has(req.socket)) { req.socket.destroy(); return; }
            answered.add(req.socket);
            setTimeout(() => res.end('ok'), 20);
        });
        await Promise.all([httpGet(`${base}/a`, { headers: {} }), httpGet(`${base}/b`, { headers: {} })]);
        expect((await httpGet(`${base}/c`, { headers: {} })).body).toBe('ok');
    });

    it('does not ask again when a new connection is closed (the feed is really failing)', async () => {
        let requests = 0;
        const base = await serve(req => { requests++; req.socket.destroy(); });
        await expect(httpGet(`${base}/a`, { headers: {} })).rejects.toThrow(/socket hang up|ECONNRESET/);
        expect(requests).toBe(1);
    });

    it('gives the bytes as they came when asked for raw (a .nupkg)', async () => {
        const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x80]);
        const base = await serve((_req, res) => { res.end(bytes); });
        const result = await httpGet(`${base}/a.nupkg`, { headers: {}, raw: true });
        expect(result.statusCode).toBe(200);
        expect(result.bytes).toEqual(bytes);
    });

    it('follows redirects, relative ones too, and keeps the credentials on the same origin only', async () => {
        const other = await serve((req, res) => { seen.push({ url: 'other', authorization: req.headers.authorization }); res.end('elsewhere'); });
        const base = await serve((req, res) => {
            seen.push({ url: req.url, authorization: req.headers.authorization });
            if (req.url === '/a') { res.writeHead(301, { location: '/b' }); res.end(); }
            else if (req.url === '/b') { res.writeHead(302, { location: `${other}/c` }); res.end(); }
            else { res.end('b'); }
        });

        // http:// to this machine (127.0.0.1) is not the network: the credentials go as over https
        const result = await httpGet(`${base}/a`, { headers: { Authorization: 'Basic secret' } });

        expect(result.body).toBe('elsewhere');
        expect(seen).toEqual([
            { url: '/a', authorization: 'Basic secret' },
            { url: '/b', authorization: 'Basic secret' },
            { url: 'other', authorization: undefined },
        ]);
    });

    it('never sends credentials over http:// to another machine, redirects included (security review D2)', async () => {
        const base = await serve((req, res) => {
            seen.push({ url: req.url, authorization: req.headers.authorization });
            if (req.url === '/a') { res.writeHead(301, { location: '/b' }); res.end(); }
            else { res.end('b'); }
        });
        // feed.example reaches the local server: every connection goes there
        const port = Number(new URL(base).port);
        const httpModule: typeof http = require('http'); // The module itself: an import (also importActual) gives a namespace of getters only
        const saved = httpModule.globalAgent;
        const agent = new http.Agent();
        agent.createConnection = ((_options: unknown, callback: () => void) => net.createConnection({ host: '127.0.0.1', port }, callback)) as unknown as typeof agent.createConnection;
        httpModule.globalAgent = agent;
        try {
            await httpGet(`http://feed.example:${port}/a`, { headers: { Authorization: 'Basic secret', 'User-Agent': 'x' } });
        } finally {
            httpModule.globalAgent = saved;
            agent.destroy();
        }

        expect(seen).toEqual([{ url: '/a', authorization: undefined }, { url: '/b', authorization: undefined }]);
    });

    it('keeps the credentials over https:// (and http:// to this machine) on the same origin only', () => {
        const headers = { Authorization: 'Basic secret', Accept: 'application/json' };
        const without = { Accept: 'application/json' };
        const feed = new URL('https://feed.example/v3/index.json');
        expect(headersFor(feed, headers)).toEqual(headers);
        expect(headersFor(new URL('https://feed.example/v3/query'), headers, feed)).toEqual(headers);
        expect(headersFor(new URL('https://cdn.example/x'), headers, feed)).toEqual(without);
        expect(headersFor(new URL('https://feed.example:8443/x'), headers, feed)).toEqual(without);
        expect(headersFor(new URL('http://feed.example/x'), headers, feed)).toEqual(without);
        expect(headersFor(new URL('http://feed.example/x'), headers)).toEqual(without);
        expect(headersFor(new URL('http://10.0.0.5:5000/v3/index.json'), headers)).toEqual(without);
        expect(headersFor(new URL('http://localhost:5000/v3/index.json'), headers)).toEqual(headers);
        expect(headersFor(new URL('http://127.0.0.1:5000/v3/index.json'), headers)).toEqual(headers);
        expect(headersFor(new URL('http://[::1]:5000/v3/index.json'), headers)).toEqual(headers);
        // From this machine's http to another host: dropped as any cross-origin redirect
        expect(headersFor(new URL('https://feed.example/x'), headers, new URL('http://localhost:5000/'))).toEqual(without);
    });

    it('tells which addresses are unencrypted', () => {
        expect(isUnencrypted('http://packages.contoso.local/v3/index.json')).toBe(true);
        expect(isUnencrypted('HTTP://Feed.Example/')).toBe(true);
        expect(isUnencrypted('http://192.168.1.10:8080/nuget')).toBe(true);
        expect(isUnencrypted('http://localhost.evil.example/')).toBe(true);
        expect(isUnencrypted('http://127.0.0.1.nip.io/')).toBe(true);
        expect(isUnencrypted('https://feed.example/')).toBe(false);
        expect(isUnencrypted('http://localhost:5555/v3/index.json')).toBe(false);
        expect(isUnencrypted('http://127.0.0.1:5555/')).toBe(false);
        expect(isUnencrypted('http://[::1]:5555/')).toBe(false);
        expect(isUnencrypted('C:\\feeds\\local')).toBe(false);
    });

    it('gives up on a redirect loop', async () => {
        const base = await serve((_req, res) => { res.writeHead(302, { location: '/again' }); res.end(); });
        await expect(httpGet(`${base}/`, { headers: {}, maxRedirects: 3 })).rejects.toThrow('Too many redirects');
    });

    it('refuses an answer bigger than the limit', async () => {
        const base = await serve((_req, res) => { res.end(Buffer.alloc(2 * 1024 * 1024, 97)); });
        await expect(httpGet(`${base}/`, { headers: {}, maxBytes: 1024 * 1024 })).rejects.toThrow('larger than');
    });

    it('stops a slow answer after the total time, however steady the trickle', async () => {
        const base = await serve((_req, res) => {
            res.write('x');
            const timer = setInterval(() => res.write('x'), 50);
            res.on('close', () => clearInterval(timer));
        });
        await expect(httpGet(`${base}/`, { headers: {}, idleTimeoutMs: 1000, totalTimeoutMs: 300 })).rejects.toThrow('No complete answer within 0.3 s');
    });

    it('says how long a feed that accepts and never answers was waited for (a hanging company feed)', async () => {
        const base = await serve(() => { /* accepts, never answers */ });
        const started = Date.now();
        const failed = await httpGet(`${base}/`, { headers: {}, idleTimeoutMs: 400 }).catch(error => error);
        expect(failed).toMatchObject({ message: 'No answer within 0.4 s', code: 'ETIMEDOUT' });
        expect(Date.now() - started).toBeLessThan(3000);
    });

    it('refuses a protocol that is not http or https', async () => {
        await expect(httpGet('ftp://example.org/x', { headers: {} })).rejects.toThrow('Unsupported protocol');
    });
});
