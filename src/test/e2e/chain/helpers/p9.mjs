// Helpers of package P9 (web requests and references: .http files and Endpoints Explorer, gRPC, OpenAPI, WCF service references): what
// the checks it moves into the chain set up around their parts (a local HTTP server, files read until written, `dotnet build`), made for
// steps. No lib.mjs or Playwright at the top level (list-ids.mjs imports the side tours under jest): lib.mjs is ctx.L.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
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
