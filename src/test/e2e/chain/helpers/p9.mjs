// Helpers of package P9 (web requests and references: .http files and Endpoints Explorer, gRPC, OpenAPI, WCF service references): what
// the checks it moves into the chain set up around their parts (a local HTTP server, files read until written, `dotnet build`), made for
// steps. No lib.mjs or Playwright at the top level (list-ids.mjs imports the side tours under Vitest): lib.mjs is ctx.L.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { gzipSync } from 'node:zlib';
import { git } from '../runner/checkpoints.mjs';
import { runIn } from '../steps-lib.mjs';

/**
 * A local HTTP server for a side tour (lib.mjs startServer, but unref'd: a side tour that fails before its clean-up step must not keep
 * the runner's process alive): { url (no trailing slash), close }. Started by a side tour's first step, closed by its last.
 */
export async function startServer(handler) {
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    server.unref();
    return { url: `http://127.0.0.1:${server.address().port}`, port: server.address().port, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/** A file of the workspace ('' when missing or busy) */
export const readIn = (ctx, path) => { try { return existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : ''; } catch { return ''; } };

/** WINDOWS FILE RULE: a written file is read until it has what is expected (at most `seconds`); its text then (or as it is at the end) */
export async function waitFile(ctx, path, ok, seconds = 30) {
    let text = '';
    await ctx.waitFor(() => { text = readIn(ctx, path); return !!text && ok(text); }, seconds);
    return readIn(ctx, path);
}

/** The notifications' texts as JSON (a failure's detail) */
export const toastText = async ctx => JSON.stringify(await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []));

/** `dotnet <args>` in the workspace with the side tour's own HOME (steps-lib.mjs runIn): its output, stdout and stderr together */
export async function dotnet(ctx, args, seconds = 600) {
    const { code, out } = await runIn(ctx, 'dotnet', args, { seconds });
    return `${out}${code === 0 ? '' : `\n(exit code ${code})`}`;
}

/**
 * The workspace's files as at the side tour's start (the runner's mark `start`): tracked files as they were, files added since removed
 * (bin and obj stay). An old check that began each part on a fresh copy of its fixture: the step starts with this. Close the editors
 * first (steps-lib.mjs fresh()), so that no editor writes an old text back. (P12's helper of the same name.)
 */
export function backToStart(ctx) {
    git(ctx.ws.folder, ['read-tree', '--reset', '-u', 'refs/tags/start']);
    git(ctx.ws.folder, ['clean', '-q', '-fd']);
}

/** Polls `fn` until truthy, at most `seconds` (the old checks' `until`) */
export const until = (ctx, fn, seconds = 30) => ctx.waitFor(fn, seconds);

/**
 * check-http-client.mjs's test server for the .http client: records every request ({ method, url, headers, body }) in `received`, holds
 * /hang open (`hanging`), and answers /xml, /text, /png, /gzip, /redirect -> /final, /empty (204), /headers (X-Session) and anything else
 * with JSON. Started by a side tour's first step, closed (hanging requests ended) by its last.
 */
export async function httpTestServer() {
    const received = [];
    const hanging = [];
    const server = await startServer((req, res) => {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            received.push({ method: req.method, url: req.url, headers: req.headers, body });
            const path = req.url.split('?')[0];
            if (path === '/hang') { hanging.push(res); return; }
            if (path === '/xml') { res.writeHead(200, { 'Content-Type': 'application/xml' }); res.end('<root><item id="7">seven</item></root>'); return; }
            if (path === '/text') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('plain words'); return; }
            if (path === '/png') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])); return; }
            if (path === '/gzip') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }); res.end(gzipSync(JSON.stringify({ packed: 'unpacked' }))); return; }
            if (path === '/redirect') { res.writeHead(302, { Location: '/final' }); res.end(); return; }
            if (path === '/final') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('landed after the redirect'); return; }
            if (path === '/empty') { res.writeHead(204); res.end(); return; }
            const headers = { 'Content-Type': 'application/json', 'X-Served-By': 'test-server', ...(path === '/headers' ? { 'X-Session': 's-42' } : {}) };
            res.writeHead(200, headers);
            res.end(JSON.stringify({ token: 'tok-123', method: req.method, url: req.url }));
        });
    });
    /** The last request to `path` (without its query) */
    const last = path => [...received].reverse().find(r => r.url.split('?')[0] === path);
    return { ...server, received, hanging, last, close: () => { for (const res of hanging) res.destroy(); server.close(); } };
}

/** A port nothing listens on (taken and given back at once) */
export const freePort = () => new Promise(resolve => {
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/** The "Send request" lenses of the active editor (the extension's own; REST Client's say "Send Request") */
export const sendRequestLenses = win => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: /^\s*Send request\s*$/ });

/**
 * check-http-first-lens.mjs's lensesAfterQuickBlur: opens `name` by Quick Open, takes the focus from its editor to the Command Palette at
 * once and waits (with a deadline) for its lenses; records `focus-moved`, returns the seconds or undefined
 */
export async function lensesAfterQuickBlur(ctx, name, lensLocator) {
    const { win, L } = ctx;
    await win.keyboard.press('Control+p');
    if (!await L.quickInput(win)) throw new Error('Quick Open did not open');
    await win.keyboard.type(name);
    await L.pickQuick(win, new RegExp(`^${name.replace(/\./g, '\\.')}\\b`));
    // the file's editor has the focus: VS Code's lens question is pending now
    await win.locator('.editor-group-container.active .monaco-editor.focused').waitFor({ timeout: 15000 });
    await win.keyboard.press('Control+Shift+p');
    const started = Date.now();
    const away = await L.quickInput(win, 5) && await win.locator('.monaco-editor.focused').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
    ctx.record('focus-moved', away, `${name}: the focus did not move to the Command Palette`);
    const shown = await lensLocator(win).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
    return shown ? (Date.now() - started) / 1000 : undefined;
}

/** check-http-first-lens's round: `names` opened one after the other (each closed before the next), each left for the Command Palette */
export async function firstLensRound(ctx, names, lensLocator) {
    for (const [index, name] of names.entries()) {
        const seconds = await lensesAfterQuickBlur(ctx, name, lensLocator);
        const which = index === 0 ? 'the first .http file (its opening loads the client)' : 'another .http file (the client loaded)';
        ctx.note(`${name}: ${seconds === undefined ? 'no lenses' : `lenses after ${seconds.toFixed(1)} s`}`);
        ctx.record('lenses-shown', seconds !== undefined, `${which}: none within 15 s`);
        await ctx.win.keyboard.press('Escape');
        await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
        await ctx.win.locator('.tabs-container .tab').first().waitFor({ state: 'detached', timeout: 10000 });
    }
}

/**
 * A server that answers every GET with `totalMB` MB of application/octet-stream (more than the client's 64 MB limit, send.ts
 * MAX_RESPONSE_BYTES), streamed in 1 MB chunks as the socket takes them (never held in memory). `stats()`: the requests, the bytes
 * written, whether the client closed the connection before the end (`closedEarly`) and whether the whole body went out (`finished`).
 */
export async function bigResponseServer(totalMB = 80) {
    const chunk = Buffer.alloc(1024 * 1024, 0x61);
    const state = { requests: 0, written: 0, closedEarly: false, finished: false };
    const server = await startServer((req, res) => {
        state.requests++;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(totalMB * chunk.length) });
        let sent = 0;
        res.on('close', () => { if (!state.finished) state.closedEarly = true; });
        const pump = () => {
            while (sent < totalMB && !res.destroyed) {
                sent++;
                state.written += chunk.length;
                if (sent === totalMB) { res.end(chunk, () => { state.finished = true; }); return; }
                if (!res.write(chunk)) { res.once('drain', pump); return; }
            }
        };
        pump();
    });
    return { ...server, total: totalMB * chunk.length, stats: () => ({ ...state }) };
}

// A self-signed certificate (EC P-256, valid until 2126) for localhost, 127.0.0.1, ::1 and ::ffff:127.0.0.1, made with `openssl req
// -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 36500 -subj /CN=localhost -addext subjectAltName=...`. A test key
// trusted nowhere: a client refuses it unless it accepts any certificate (send.ts does for a localhost URL only). Its names cover both
// addresses the side tour uses, so that a refusal is about trust, not about the name.
const selfSignedCert = `-----BEGIN CERTIFICATE-----
MIIBnTCCAUSgAwIBAgIUaDvDY3t92lMpUFxvrvVRPLnnkA4wCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIyNTA0NTAxNVoYDzIxMjYxMjAx
MDQ1MDE1WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAAR7rkYGpCaVwm8s1m46tNSUyrpOPCfBEWpJb97WPUtxbeH/yGp374xk
E0gD1i7nxqavIla/i7m46Jp5+qw9Oi3jo3IwcDAdBgNVHQ4EFgQU1BzimFVPuyWg
8oWB5BYDHh6O5dkwDwYDVR0TAQH/BAUwAwEB/zA+BgNVHREENzA1gglsb2NhbGhv
c3SHBH8AAAGHEAAAAAAAAAAAAAAAAAAAAAGHEAAAAAAAAAAAAAD//38AAAEwCgYI
KoZIzj0EAwIDRwAwRAIgYKAjH5aKLF9nFV3UoCLe3/xoIABaK9ZCULgemSCKZXgC
IH46UNNzKI6Y4wH9SeolMpNPAolT26lkJFp11rX07ghW
-----END CERTIFICATE-----
`;
const selfSignedKey = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgJWe+PGVyv8ni6OGT
HWqf/MHclqpBxc4Cbe6vHBYRZ4GhRANCAAR7rkYGpCaVwm8s1m46tNSUyrpOPCfB
EWpJb97WPUtxbeH/yGp374xkE0gD1i7nxqavIla/i7m46Jp5+qw9Oi3j
-----END PRIVATE KEY-----
`;

/**
 * An HTTPS server with the self-signed certificate above on every address (`::`, dual stack: localhost as ::1 or 127.0.0.1, and
 * ::ffff:127.0.0.1): `received` the paths of the requests that got through TLS, `tlsErrors` the handshakes that failed. Answers
 * text/plain "secure hello". Unref'd like startServer.
 */
export async function selfSignedHttpsServer() {
    const received = [];
    const tlsErrors = [];
    const server = createHttpsServer({ cert: selfSignedCert, key: selfSignedKey }, (req, res) => {
        received.push(req.url);
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('secure hello');
    });
    server.on('tlsClientError', error => tlsErrors.push(error.code ?? error.message));
    await new Promise(resolve => server.listen(0, '::', resolve));
    server.unref();
    return { port: server.address().port, received, tlsErrors, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/** The text of the response tab "Response <source>" (the editor group whose active tab it is) */
export const responseTabText = async (win, source) => (await win.locator('.editor-group-container')
    .filter({ has: win.locator('.tab.active', { hasText: `Response ${source}` }) })
    .locator('.monaco-editor .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');

/**
 * Opens the workspace file `name` by its full path in Quick Open; true once its tab is the active one. A file written just before: Quick
 * Open's file search may not know it yet ("No matching results" for big.http in the full web lane on Linux, P9-fix run 1, and for big.http
 * and cert-localhost.http on Windows), so its full path is typed: Quick Open looks an absolute path up on disk, not in its index. And Quick
 * Open may not open or close again: in a window just started the Solution Explorer's webview takes the focus once it has loaded, and
 * Ctrl+P then goes into the webview (web lane on Linux, CI 51822019723 and locally, S-http-no-solution.2: its row focused, no Quick Open,
 * locator.click waited 30 s). So it is opened by lib openQuickInput (the focus freed by a real click first), the row is clicked with a
 * short timeout, and the whole is tried again (at most `attempts` times) until the file's tab is active.
 */
export async function openFile(ctx, name, attempts = 3) {
    const { win, L } = ctx;
    const pattern = new RegExp(`^${name.replace(/\./g, '\\.')}\\b`);
    const active = () => win.locator('.tab.active', { hasText: name }).count().then(n => n > 0, () => false);
    for (let attempt = 1; attempt <= attempts; attempt++) {
        // lib openQuickInput: the focus out of a webview first, by a real click (the key went into the Solution Explorer otherwise)
        const widget = await L.openQuickInput(win, 'Control+p').catch(() => undefined);
        if (widget) {
            await win.keyboard.type(ctx.at(name));
            let index = -1;
            await ctx.waitFor(async () => (index = (await L.quickItems(win)).findIndex(item => pattern.test(item))) >= 0 || !await widget.isVisible().catch(() => false), attempt < attempts ? 10 : 15, 250);
            if (index >= 0) await widget.locator('.quick-input-list .monaco-list-row').nth(index).click({ timeout: 3000 }).catch(() => {});
        }
        if (await ctx.waitFor(active, 10, 250)) return true;
        await win.keyboard.press('Escape');
        await win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
    return false;
}

/** Opens the workspace file `name` (openFile) and clicks its first "Send request" lens */
export async function openAndSend(ctx, name) {
    const { win } = ctx;
    if (!await openFile(ctx, name)) throw new Error(`${name} did not open from Quick Open`);
    const lens = sendRequestLenses(win);
    if (!await ctx.waitFor(async () => await lens.count() > 0, 20)) throw new Error(`${name}: no "Send request" lens`);
    await lens.first().click();
}

/**
 * Picks a menu item of the row (a locator) that opens a quick pick, until the pick shows a row matching `expected`; the pick's rows then
 * (lib.mjs quickItems). In the full web lane on Linux (51fd3d33) Add > Service Reference... on a window just launched ran the action
 * (the log has it) but no quick pick was there 15 s later: it closed again or never showed. The menu is opened and picked again (at most
 * `attempts` times; Escape first closes what may be left); the action only asks, so running it again changes nothing.
 */
export async function menuQuickPick(L, win, row, path, expected, attempts = 3, seconds = 15) {
    const widget = win.locator('.quick-input-widget');
    for (let attempt = 1; ; attempt++) {
        await L.contextMenuOn(win, row, path);
        let items = [];
        const deadline = Date.now() + seconds * 1000;
        while (Date.now() < deadline) {
            if (await widget.isVisible().catch(() => false)) {
                items = await L.quickItems(win);
                if (items.some(item => expected.test(item))) return items;
            }
            await win.waitForTimeout(250);
        }
        if (attempt >= attempts) throw new Error(`no quick pick with ${expected} after ${path.join(' > ')} (${attempts} times; last rows ${JSON.stringify(items)})`);
        await win.keyboard.press('Escape');
        await widget.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
}
