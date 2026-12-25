// Helpers of package P9 (web requests and references: .http files and Endpoints Explorer, gRPC, OpenAPI, WCF service references): what
// the checks it moves into the chain set up around their parts (a local HTTP server, files read until written, `dotnet build`), made for
// steps. No lib.mjs or Playwright at the top level (list-ids.mjs imports the side tours under jest): lib.mjs is ctx.L.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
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
