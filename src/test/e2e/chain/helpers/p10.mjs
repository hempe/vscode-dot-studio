// Helpers of migration package P10 (Publish, scaffolding, Entity Framework): the old checks' own helpers (check-entity-framework.mjs,
// check-scaffolding*.mjs, check-ef-*.mjs, check-publish.mjs) bound to a step's ctx, and `rec`/`labels`, which record an old check's
// assertion under a slug made from its label (the label exactly as assertions.json has it, `#2` included), so that the step declares,
// records and maps the same text. Through `ctx` only (no lib.mjs or Playwright import: list-ids.mjs imports the chapters under Vitest).
import { exec } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { homeEnv, recorded } from '../steps-lib.mjs';

/** A short slug of an old check's label: its first eight words and a hash of the whole label (two labels never share one) */
export function slugOf(label) {
    let hash = 0;
    for (const char of label) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    const words = label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 8);
    return [...words, hash.toString(36).slice(0, 4)].join('-');
}
/** The step's `expect` for the old labels it records (steps-lib.mjs recorded()) */
export const labels = list => recorded(list.map(slugOf));
/** Records an old check's `check(label, ok, detail)` */
export const rec = (ctx, label, ok, detail) => ctx.record(slugOf(label), !!ok, detail === undefined ? undefined : String(detail).slice(0, 2000));
/** The old check asserted `label` only under a condition that does not hold in this run */
export const na = (ctx, label, why) => ctx.notApplicable(slugOf(label), why);

/** PATH without a dotnet-ef of the machine (a global tool would answer `dotnet ef --version` before the local one is installed) */
export const pathWithoutDotnetEf = (path = process.env.PATH ?? '') => path.split(delimiter).filter(dir => !['dotnet-ef', 'dotnet-ef.exe'].some(exe => existsSync(join(dir, exe)))).join(delimiter);

/** A shell command in the workspace with the chapter's HOME (homeEnv); its output, also of a failing command (lib.mjs sh) */
export async function sh(ctx, command, { cwd = '', env = {} } = {}) {
    const base = homeEnv(ctx);
    try { return (await promisify(exec)(command, { cwd: ctx.at(cwd), encoding: 'utf8', env: { ...base, PATH: pathWithoutDotnetEf(base.PATH), ...env }, maxBuffer: 64 * 1024 * 1024 })).stdout; } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}`; }
}

/** A file's text, '' while it is missing or locked (Windows, while it is written) */
export const read = path => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };

/** `dotnet` (a path before it, .exe on Windows) in the whitespace-free text of recordTerminal; match with the `i` flag: Windows shows `dotnet.EXE` */
export const DOTNET_NO_SPACE = String.raw`dotnet(?:\.exe)?`;

/**
 * The old checks' helpers bound to the step: until (ctx.waitFor), eventually (checkEventually: polls until it holds, then records), the
 * forms (Entity Framework, scaffolding), the terminal
 */
export function tools(ctx) {
    const { win, L } = ctx;
    const until = (fn, seconds = 30) => ctx.waitFor(fn, seconds, 500);
    /** expect.mjs checkEventually: polls `probe` until `ok(value)` (default truthy) within `timeout` ms (default 5 s), records the label */
    const eventually = async (label, probe, ok = Boolean, { timeout = 5000, detail } = {}) => {
        let last;
        const held = await ctx.waitFor(async () => { last = await probe(); return ok(last); }, timeout / 1000, 250);
        rec(ctx, label, held, detail ? detail(last) : typeof last === 'string' ? last : JSON.stringify(last));
        return held;
    };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    /** Opens <submenu> > <item> of a project; the form's frame once its title is there; `label`: the old check's "(the form ... opens)" */
    const openForm = async (project, item, title, { label, submenu = 'Entity Framework' } = {}) => {
        const tree = await ctx.tree();
        await L.contextMenu(win, tree, project, [submenu, item]);
        const form = await L.findFrame(win, new RegExp(`${title}: ${project.replace(/\./g, '\\.')}`), 60);
        if (label) rec(ctx, label, !!form, `${title}: ${project}`);
        if (!form) throw new Error(`the form ${title}: ${project} did not open`);
        return form;
    };
    /** Until the DbContexts are listed (dotnet ef dbcontext list builds the project) */
    const contextsListed = (form, seconds = 240) => until(async () => !/Looking for DbContexts/.test(await formText(form)) && /DbContext/.test(await formText(form)), seconds);
    const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
    const choose = async (form, id, option) => {
        await form.locator(`#${id}`).click();
        await form.getByRole('option', { name: option, exact: true }).click();
    };
    const selected = (form, id) => form.locator(`#${id}`).innerText({ timeout: 2000 }).catch(() => '');
    const runButton = form => form.getByRole('button', { name: 'Run', exact: true });
    /** Until the form's tab is gone (Run started the command) */
    const closed = (title, seconds = 60) => until(async () => !(await L.findFrame(win, new RegExp(title), 1)), seconds);
    const terminalText = () => L.terminalText(win);
    /** The terminal text on one line: long commands wrap */
    const terminal = async () => (await terminalText()).replace(/\s*\n\s*/g, '');
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText());
    /**
     * Records the terminal from now on (read every 300 ms, so a command line that scrolls out of the visible rows under a long output
     * stays); the returned function stops and gives the rows seen, without any whitespace: a row that wraps at a space loses it
     */
    const recordTerminal = () => {
        const seen = new Set();
        let on = true;
        const readRows = async () => { for (const line of (await terminalText()).split('\n')) seen.add(line); };
        const loop = (async () => { try { while (on) { await readRows(); await new Promise(resolve => setTimeout(resolve, 300)); } } catch { /* the step is over */ } })(); // deliberate: a polling loop
        return async () => { on = false; await loop; await readRows(); return [...seen].join('').replace(/\s+/g, ''); };
    };
    /** The terminal's whole buffer on one line, scrollback included: for a command line that the command's output (EF's SQL log on
     *  Windows) has scrolled out of the visible rows. Read once the task has ended */
    const wholeTerminal = async () => (await L.terminalBuffer(ctx.app, win)).replace(/\s*\n\s*/g, '');
    return { until, eventually, formText, openForm, contextsListed, commandLine, choose, selected, runButton, closed, terminal, terminalText, taskEnded, recordTerminal, wholeTerminal };
}

/**
 * Publish to Azure App Service against a stand-in (as check-publish.mjs and capture.sh): Azure Resource Manager and the apps' Kudu on one
 * local server with invented subscriptions and apps, the Azure CLI's sign-in by a stand-in `az` first in VS Code's PATH, a stand-in
 * xdg-open for the site (the desktop's browser must not open; it writes down the URLs it gets). VS Code gets the addresses at its start
 * (chapter 8's launch), so the port and the folder are fixed for the run; the server and `az` are made by the step that needs them.
 * Chapter 8 and its part 08c-publish.mjs share it (this module is loaded once per run).
 */
export const AZURE_PORT = 41000 + (process.pid % 2000);
export const AZURE_URL = `http://127.0.0.1:${AZURE_PORT}`;
export const FAKE_BIN = join(tmpdir(), `shinobi-chain-fake-az-${process.pid}`);
export const AZURE_ENV = {
    SHINOBI_AZURE_ARM_URL: `${AZURE_URL}/arm`, SHINOBI_AZURE_KUDU_URL: `${AZURE_URL}/kudu/{host}`,
    PATH: `${FAKE_BIN}${delimiter}${process.env.PATH}`, ...(process.platform === 'linux' ? { BROWSER: join(FAKE_BIN, 'xdg-open') } : {}),
};
/** The site opener writes down what it got (Linux only: elsewhere only VS Code's question is seen) */
export const RECORDS_BROWSER = process.platform === 'linux';
// (lib.mjs launch puts its own stand-in browser first in VS Code's PATH, which writes <work>/opened-urls.log; ours gets what the steps
// start outside VS Code)
export const openedUrls = ctx => `${read(join(FAKE_BIN, 'opened-urls.log'))}${read(join(ctx.ws.work, 'opened-urls.log'))}`;
export const AZURE_PROD = 'b3f6a1c2-4d5e-4f60-9a7b-1c2d3e4f5a6b';
export const AZURE_DEV = 'e7c1d2b3-8a9f-4e10-b2c3-d4e5f6a7b8c9';
const azureSite = (sub, group, name, kind) => ({
    id: `/subscriptions/${sub}/resourceGroups/${group}/providers/Microsoft.Web/sites/${name}`, name, kind, location: 'West Europe',
    properties: { resourceGroup: group, defaultHostName: `${name}.azurewebsites.net`, hostNameSslStates: [
        { name: `${name}.azurewebsites.net`, hostType: 'Standard' }, { name: `${name}.scm.azurewebsites.net`, hostType: 'Repository' }] },
});
export const AZURE_SITES = {
    [AZURE_PROD]: [azureSite(AZURE_PROD, 'contoso-shop-rg', 'contoso-shop', 'app,linux'), azureSite(AZURE_PROD, 'contoso-shop-rg', 'contoso-shop-staging', 'app,linux'),
        azureSite(AZURE_PROD, 'contoso-shop-rg', 'contoso-shop-jobs', 'functionapp,linux'), azureSite(AZURE_PROD, 'contoso-tools-rg', 'contoso-status', 'app,linux'),
        azureSite(AZURE_PROD, 'contoso-legacy-rg', 'contoso-intranet', 'app')],
    [AZURE_DEV]: [azureSite(AZURE_DEV, 'contoso-dev-rg', 'contoso-shop-dev', 'app,linux')],
};
/** The Azure CLI's token (its upn names the account) */
export const AZURE_TOKEN = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ upn: 'alex.morgan@contoso.com' })).toString('base64url')}.sig`;
let azure;
/**
 * The stand-in for Azure (ARM and Kudu) and the stand-in `az` (signed in as alex.morgan@contoso.com). Its state: `deployed` counts the
 * finished zip deploys, `uploads` what Kudu received ({ host, query, authorization, type, body }), `refuse` makes Kudu answer 403
 */
export async function startAzure() {
    if (azure) return azure;
    mkdirSync(FAKE_BIN, { recursive: true });
    const answer = JSON.stringify({ accessToken: AZURE_TOKEN, subscription: AZURE_PROD, tenant: 't', tokenType: 'Bearer' });
    if (process.platform === 'win32') writeFileSync(join(FAKE_BIN, 'az.cmd'), `@echo ${answer}\r\n`);
    else {
        writeFileSync(join(FAKE_BIN, 'az'), `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 });
        writeFileSync(join(FAKE_BIN, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${join(FAKE_BIN, 'opened-urls.log')}'\n`, { mode: 0o755 });
    }
    const state = { deployed: 0, polls: 0, uploads: [], refuse: false };
    const server = createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
        if (url.pathname === '/arm/subscriptions') return send(200, { value: [
            { subscriptionId: AZURE_PROD, displayName: 'Contoso Production', state: 'Enabled', tenantId: 't' },
            { subscriptionId: AZURE_DEV, displayName: 'Contoso Sandbox', state: 'Enabled', tenantId: 't' }] });
        const list = /^\/arm\/subscriptions\/([^/]+)\/providers\/Microsoft\.Web\/sites$/.exec(url.pathname);
        if (list) return send(200, { value: AZURE_SITES[list[1]] ?? [] });
        const found = Object.values(AZURE_SITES).flat().find(site => url.pathname === `/arm${site.id}`);
        if (found) return send(200, found);
        const deploy = /^\/kudu\/([^/]+)\/api\/zipdeploy$/.exec(url.pathname);
        if (deploy && req.method === 'POST') {
            const chunks = [];
            req.on('data', chunk => chunks.push(chunk));
            req.on('end', () => {
                state.uploads.push({ host: deploy[1], query: url.search, authorization: req.headers.authorization, type: req.headers['content-type'], body: Buffer.concat(chunks) });
                if (state.refuse) return send(403, { Message: 'Authorization failed for this request.' });
                state.polls = 0;
                return send(202, {}, { Location: `${AZURE_URL}/kudu/${deploy[1]}/api/deployments/latest` });
            });
            return undefined;
        }
        if (/^\/kudu\/[^/]+\/api\/deployments\/latest$/.test(url.pathname)) {
            if (++state.polls < 3) return send(202, { complete: false, status: 1, progress: 'Extracting the zip' });
            state.deployed++;
            return send(200, { complete: true, status: 4, status_text: '' });
        }
        return send(404, { error: { code: 'NotFound', message: `no ${url.pathname}` } });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(AZURE_PORT, '127.0.0.1', resolve); });
    azure = { state, close: () => { server.closeAllConnections?.(); server.close(); azure = undefined; } };
    return azure;
}
/** Stops the stand-in (a step that is done with it) */
export const stopAzure = () => azure?.close();
process.once('exit', () => { azure?.close(); rmSync(FAKE_BIN, { recursive: true, force: true }); });
