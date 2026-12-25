// Helpers of migration package P10 (Publish, scaffolding, Entity Framework): the old checks' own helpers (check-entity-framework.mjs,
// check-scaffolding*.mjs, check-ef-*.mjs, check-publish.mjs) bound to a step's ctx, and `rec`/`labels`, which record an old check's
// assertion under a slug made from its label (the label exactly as assertions.json has it, `#2` included), so that the step declares,
// records and maps the same text. Through `ctx` only (no lib.mjs or Playwright import: list-ids.mjs imports the chapters under jest).
import { exec } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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
    return { until, eventually, formText, openForm, contextsListed, commandLine, choose, selected, runButton, closed, terminal, terminalText, taskEnded, recordTerminal };
}
