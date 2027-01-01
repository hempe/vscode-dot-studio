// Helpers the chapters and side tours share: the Solution Explorer's rows, capture.sh's start of a scene (the tree collapsed, no editor,
// no question left open), Quick Open, the wizards' template search. Everything through `ctx` (no lib.mjs or Playwright import: list-ids.mjs
// imports the chapters under Vitest).
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { appFramework, writtenFramework } from '../frameworks.mjs';
import { ownHomeEnv } from './runner/fixtures.mjs';

/** The names of the rows with a context (the tree's own element first, then the rows); without the text only a screen reader gets (a
 *  row's problems, ", 2 warnings", in a visually hidden span since the accessibility pass, #94) */
export const names = tree => tree.locator('[data-vscode-context]').evaluateAll(list => list.map(e => {
    let text = e.textContent ?? '';
    for (const hidden of e.querySelectorAll('.visually-hidden')) text = text.replace(hidden.textContent ?? '', '');
    return text.trim();
}));
/** The rows' names only (a row's text also has its icon: a C# file's is a glyph of the theme's icon font) */
export const rowNames = async tree => (await tree.locator('.tree-node .node-name').allTextContents()).map(t => t.trim());
export const focusedRow = async tree => (await tree.locator('.tree-node.focused .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
export const json = value => JSON.stringify(value);
export const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The names of the rows right below `name` (one level deeper), in tree order; without the file icon theme's glyphs (private use
 * characters)
 */
export async function below(tree, name) {
    const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.querySelector('.node-name')?.textContent.replace(/[\ue000-\uf8ff]/g, '').trim() ?? '', depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
    const at = all.findIndex(r => r.name === name);
    const out = [];
    for (let i = at + 1; at >= 0 && i < all.length && all[i].depth > all[at].depth; i++) if (all[i].depth === all[at + 1].depth) out.push(all[i].name);
    return out;
}

/** Whether the row is open (its chevron turned) */
export const isOpen = (ctx, tree, name) => ctx.L.rowByName(tree, name).locator('.expand-icon').first().evaluate(e => !e.style.transform.includes('rotate(0deg)')).catch(() => false);

/** Every row but the first (the solution) is closed */
const onlyRootOpen = tree => tree.locator('.tree-node .expand-icon').evaluateAll(icons => icons.slice(1).every(e => e.style.transform.includes('rotate(0deg)') || e.style.visibility === 'hidden'));

/**
 * The toolbar's Collapse All: every row but the solution closed; the solution keeps showing its folders and projects (Visual Studio's
 * Collapse All; capture.sh's tree_focus then clicked the solution row, which closed it)
 */
export async function collapseAll(ctx, tree) {
    await tree.getByRole('button', { name: 'Collapse All' }).click();
    if (!await ctx.waitFor(() => onlyRootOpen(tree), 15, 200)) throw new Error(`Collapse All left ${json(await names(tree))}`);
}

/** capture.sh's start of a scene: the tree collapsed (the toolbar's Collapse All), then the solution and src opened */
export async function openToSrc(ctx, tree, root = 'Contoso') {
    await collapseAll(ctx, tree);
    await ctx.L.expandPath(ctx.win, tree, [root, 'src']);
}

/**
 * The focus back in the workbench when a webview tab holds it (found by P6: once a Properties webview has the focus, Ctrl+Shift+P no
 * longer reaches the workbench, so every palette command after it timed out, CI 51715702485 5.3-5.10): a click on an empty spot of the
 * status bar takes it (L.freeFocus). Does nothing while the workbench has the focus. L.runCommand and L.openQuickInput do this too.
 */
export async function unstick(ctx) {
    // a real click (lib/workbench.mjs freeFocus): on Windows a focus() in the workbench left the keyboard in the webview (CI 51767174280)
    if (await ctx.L.focusInWebview(ctx.win)) await ctx.L.freeFocus(ctx.win);
}

/**
 * capture.sh's scene_start and reset: a menu or question left open closed (Escape), every editor closed without saving, the
 * notifications cleared
 */
export async function fresh(ctx) {
    const { win, L } = ctx;
    await win.keyboard.press('Escape');
    await win.keyboard.press('Escape');
    if (await win.locator('.tabs-container .tab').count() > 0) {
        // a palette command: the focus out of a webview first (unstick)
        await unstick(ctx);
        // the Save question comes only for an editor with unsaved changes (waited for every time, it made each fresh() 2 s longer:
        // 36 s of the nuget lane)
        const dirty = await win.locator('.tabs-container .tab.dirty').count().catch(() => 1);
        await L.runCommand(win, 'View: Close All Editors');
        const save = dirty ? await L.modal(win, 2) : undefined;
        if (save) await save.press(save.buttons.find(b => /Don't Save/i.test(b)) ?? save.buttons.at(-1));
        await ctx.waitFor(async () => await win.locator('.tabs-container .tab').count() === 0, 10, 200);
    }
    await L.clearToasts(win);
}

/** Quick Open (Ctrl+P) of a file by its path in the workspace; waits until its tab is the active one. Up to three tries: a webview that
 *  takes the focus right after Quick Open opened (the Error List shown just before) closes it (Linux CI 51841314562, S-microsoft-csharp.4) */
export async function quickOpen(ctx, path) {
    const { win, L } = ctx;
    const name = path.split('/').pop();
    const active = () => win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).then(t => t.trim(), () => '');
    let problem;
    for (let attempt = 1; attempt <= 3; attempt++) {
        if (attempt > 1) await win.keyboard.press('Escape');
        try {
            await L.openQuickInput(win, 'Control+p');
            // the mouse off the list: a row's hover covers the row below and takes the click
            await win.mouse.move(1, 1);
            if (!await L.typeIntoQuickInput(win, path)) throw new Error('Quick Open closed before the path was typed');
            await L.pickQuick(win, new RegExp(`^${escapeRegExp(name)}\\b`), 15);
        } catch (error) {
            problem = String(error?.message ?? error).split('\n')[0];
            continue;
        }
        if (await ctx.waitFor(async () => await active() === name, 20, 200)) return;
        problem = `the active tab is ${await active()}`;
    }
    throw new Error(`${path} did not open: ${problem}`);
}

/** The text of the active editor (Monaco's lines as shown) */
export const editorText = async ctx => (await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().innerText().catch(() => '')).replace(/\u00a0/g, ' ');

/** A wizard's template: typed into its search box, then its row clicked (its description shows on the right) */
export async function pickTemplate(ctx, wizard, template) {
    const search = wizard.getByPlaceholder('Search templates');
    await search.click();
    // typed key by key for the eye only where a GIF or the tour video is recorded; otherwise in one go
    const recording = (process.env.CAPTURE && !/^(0|off|false)$/.test(process.env.CAPTURE)) || (process.env.VIDEO && process.env.VIDEO !== '0');
    if (recording) await search.pressSequentially(template, { delay: 30 });
    else await search.fill(template);
    const option = wizard.locator('[role=listbox] [role=option]').filter({ hasText: new RegExp(`^${escapeRegExp(template)}`) }).first();
    await option.waitFor({ timeout: 15000 });
    await option.click();
    return option;
}

/** The C# extension's log of this VS Code start (the newest session folder of the profile), '' without one */
function csharpLog(ctx) {
    const logs = join(ctx.ws.work, 'profile', 'logs');
    const newest = existsSync(logs) ? readdirSync(logs).filter(name => /^\d{8}T\d{6}$/.test(name)).sort().pop() : undefined;
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry === 'C#.log') out.push(readFileSync(full, 'utf8'));
        }
    };
    if (newest) walk(join(logs, newest));
    return out.join('\n');
}

/**
 * Until the C# language server has loaded the solution and its own restore (which it runs on a copy without obj) is over: a build
 * started during that restore failed on Shop.Api ("project.assets.json not found", 2.2 on 2026-12-23). True once the C# extension has
 * written no log for 30 s (a run without it).
 */
export async function csharpSettled(ctx, seconds = 240) {
    const settled = text => {
        // the window's C#.log keeps the servers of earlier folders (a reload, Open Folder): only the newest server's lines count, or an
        // earlier server's load and restore passed for this one's (S-odd-paths.10 then built beside the new server's restore)
        const all = text.split('\n');
        const lines = all.slice(Math.max(0, all.findLastIndex(line => /Language server initialized/.test(line))));
        const last = pattern => lines.findLastIndex(line => pattern.test(line));
        const loaded = last(/\[LanguageServerProjectSystem\] Completed \(re\)load of \d+ project/);
        const restoring = last(/\[LanguageServerProjectSystem\] Restoring .*Running dotnet restore/);
        const restored = last(/\[LanguageServerProjectSystem\] Restore complete/);
        return loaded >= 0 && (restoring < 0 || restored > restoring);
    };
    const started = Date.now();
    let quiet = 0;
    const wait = () => ctx.waitFor(() => {
        const text = csharpLog(ctx);
        if (!text && Date.now() - started > 30000) return true;
        // twice in a row a second apart: the restore starts a moment after the first load
        quiet = settled(text) ? quiet + 1 : 0;
        return quiet >= 2;
    }, seconds, 1000);
    return ctx.phase ? ctx.phase('csharp', wait, { what: 'csharpSettled' }) : wait();
}

/** Do Not Disturb is on: the status bar's bell is crossed out (bell-slash, bell-slash-dot). It is kept in the window's storage, so a reset
 *  of the workspace does not turn it off */
export const doNotDisturb = async ctx => await ctx.win.locator('.part.statusbar [class*="codicon-bell-slash"]').count() > 0;

/** The framework the copies target (frameworks.mjs: net10.0 as the sample is written, or PW_TFM / the SDK's own; asked when a step runs) */
export const tfm = () => appFramework();
/** A project's Debug output: `src/Shop.Web/bin/Debug/<tfm>/Shop.Web.dll` */
export const debugOutput = (folder, name) => `${folder}/bin/Debug/${tfm()}/${name}.dll`;

/**
 * A file of the sample (scripts/screenshots/sample) as the workspace copy has it: project, MSBuild and JSON files retargeted to tfm(), as
 * prepareWorkspace's retarget() wrote them (frameworks.mjs); the text a step writes back or compares with ("as in the sample")
 */
export function sampleText(ctx, path) {
    const text = readFileSync(join(ctx.L.repo, 'scripts/screenshots/sample', path), 'utf8');
    return /\.(csproj|fsproj|vbproj|props|targets|json|slnx|sln)$/i.test(path) ? text.replaceAll(writtenFramework, tfm()) : text;
}

/** Contoso's outputs of a Debug build, one per project */
export const contosoOutputs = () => [
    debugOutput('src/Shop.Api', 'Shop.Api'), debugOutput('src/Shop.Core', 'Shop.Core'), 'src/Shop.Generators/bin/Debug/netstandard2.0/Shop.Generators.dll',
    debugOutput('src/Shop.Web', 'Shop.Web'), debugOutput('src/Shop.Worker', 'Shop.Worker'), debugOutput('tests/Shop.Core.Tests', 'Shop.Core.Tests'),
];

/**
 * Deletes a file or folder (absolute path), again while Windows says it is busy: EBUSY/EPERM, or ENOTEMPTY when a file in it is
 * deleted but still held open (a test host, the C# server or a build node that has not let go yet: Windows CI 51822019723, 6.15, bin/Debug
 * of an NUnit project after rmSync's own 10 retries). Waits up to `seconds` for the path to be gone, then throws with the last error.
 */
export async function removeWhenFree(ctx, path, seconds = 60) {
    let error;
    const ok = await ctx.waitFor(() => {
        try { rmSync(path, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); return !existsSync(path); } catch (e) { error = e; return false; }
    }, seconds, 500);
    if (!ok) throw new Error(`${path} could not be deleted in ${seconds} s: ${error?.message}`);
}

/**
 * Build Solution (Ctrl+Shift+B, the default build task) of Contoso with the projects' bin folders deleted first: a chapter that goes on
 * from chapter 2 in the same run has its outputs already, and only new ones show that this build ran. True once every output is there.
 */
export async function buildContoso(ctx, seconds = 780) {
    for (const dir of ['src', 'tests']) {
        for (const project of existsSync(ctx.at(dir)) ? readdirSync(ctx.at(dir)) : []) await removeWhenFree(ctx, ctx.at(dir, project, 'bin'));
    }
    // not during the C# server's own restore of a copy without obj (a build then failed: no project.assets.json)
    if (!await csharpSettled(ctx, 480)) ctx.note('the C# server did not finish loading and restoring the solution');
    await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
    await ctx.win.keyboard.press('Control+Shift+b');
    return ctx.waitFor(() => contosoOutputs().every(p => existsSync(ctx.at(p))), seconds, 1000);
}

/** A row's name without the file icon theme's glyphs (private use characters) */
const plainName = text => (text ?? '').replace(/[\ue000-\uf8ff]/g, '').replace(/\s+/g, ' ').trim();
/** The visible rows: { name, depth } in tree order */
const rowList = tree => tree.locator('.tree-node').evaluateAll(l => l.map(e => ({
    name: (e.querySelector('.node-name')?.textContent ?? '').replace(/[\ue000-\uf8ff]/g, '').replace(/\s+/g, ' ').trim(),
    depth: parseFloat(getComputedStyle(e).paddingLeft) || 0,
})));
/** Whether a row's name matches: exactly, or its start for a name ending in * (a package row carries its version) */
const matches = (name, wanted) => wanted.endsWith('*') ? name.startsWith(wanted.slice(0, -1)) : name === wanted;

/**
 * Expands a path of rows where names repeat (Dependencies, Packages of several projects): each name is the first row with that name (or
 * starting with it, a name ending in *) below the row of the name before it; a row open already is left alone
 */
export async function expandUnder(ctx, tree, names) {
    let from = -1;
    for (const wanted of names) {
        let index = -1;
        await ctx.waitFor(async () => { index = (await rowList(tree)).findIndex((r, i) => i > from && matches(r.name, wanted)); return index >= 0; }, 30, 300);
        if (index < 0) throw new Error(`no row ${wanted} below row ${from}: ${json((await rowList(tree)).map(r => r.name))}`);
        const row = tree.locator('.tree-node').nth(index);
        const closed = () => row.locator('.expand-icon').first().evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false);
        // a row whose children are read later (a generator's files after a build) gets its chevron then
        const expandable = () => row.locator('.expand-icon').first().evaluate(e => e.style.visibility !== 'hidden').catch(() => false);
        if (!await ctx.waitFor(expandable, 30, 300)) throw new Error(`the row ${wanted} has nothing to expand`);
        if (await closed()) {
            await ctx.L.closeHint(ctx.win, tree);
            await row.locator('.expand-icon').first().click();
            await ctx.waitFor(async () => !await closed(), 10, 200);
        }
        // its children are read after it opened: until the row after it is one of them (else the next name is found further down)
        await ctx.waitFor(async () => { const all = await rowList(tree); return all[index + 1] && all[index + 1].depth > all[index].depth; }, 30, 300);
        from = index;
    }
}

/** The names of the rows one level below the first row matching `name` (as expandUnder matches), [] while it has none */
export async function rowsUnder(tree, name) {
    const all = await rowList(tree);
    const at = all.findIndex(r => matches(r.name, name));
    const out = [];
    for (let i = at + 1; at >= 0 && i < all.length && all[i].depth > all[at].depth; i++) if (all[i].depth === all[at + 1].depth) out.push(plainName(all[i].name));
    return out;
}

/**
 * The environment of a command a step runs in a chapter with `launch: { ownHome: true }`: the chapter's own HOME (fixtures.mjs), never
 * the user's NuGet.Config; no display and no browser (an app started from it must not reach the desktop)
 */
export function homeEnv(ctx) {
    const env = { ...process.env, ...ownHomeEnv(ctx.ws), BROWSER: 'true', DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER: '1', DBUS_SESSION_BUS_ADDRESS: 'disabled:', MSBUILDDISABLENODEREUSE: '1' };
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    return env;
}

/** Runs a command in the workspace (or `cwd` below it) with homeEnv; { code, out } once it ended (at most `seconds`, then killed) */
export function runIn(ctx, command, args, { cwd = '', seconds = 300 } = {}) {
    const run = () => new Promise(resolve => {
        const child = spawn(command, args, { cwd: ctx.at(cwd), env: homeEnv(ctx), stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    });
    return ctx.phase ? ctx.phase('dotnet', run, { what: `${command} ${args.slice(0, 3).join(' ')}` }) : run();
}

/** A webview's frame whose text matches (the NuGet manager, a form), or undefined after `seconds` */
export async function frameWith(ctx, pattern, seconds = 60) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (pattern.test(await frame.locator('body').innerText({ timeout: 1000 }).catch(() => ''))) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}

/**
 * Type-to-find in the Solution Explorer (as a person navigates, and as capture.sh's tree_select did): types the name and waits until its
 * row has the focus. The tree joins letters typed within 1 s into one search (SolutionTree.tsx), so a name typed sooner after the one
 * before first lets that second pass.
 */
export async function typeToFind(ctx, tree, name) {
    const since = Date.now() - (ctx.state.lastTyped ?? 0);
    if (since < 1100) await new Promise(resolve => setTimeout(resolve, 1100 - since));
    await ctx.win.keyboard.type(name);
    ctx.state.lastTyped = Date.now();
    if (!await ctx.waitFor(async () => await focusedRow(tree) === name, 10, 200)) throw new Error(`type-to-find "${name}" focused ${await focusedRow(tree)}`);
}

/** The Testing view's rows (VS Code's own view: plain DOM in the window) */
export const testRows = ctx => ctx.win.locator('.part.sidebar .pane-body .monaco-list-row');
/** The names of the Testing view's rows on screen: the label without its description and a run's duration (a span of their own) */
export const testRowNames = ctx => testRows(ctx).evaluateAll(list => list.map(e => {
    // the row's text without its description; a row without one has its name only (and maybe a run's duration: "1.0ms")
    const description = e.querySelector('.test-label-description')?.textContent ?? '';
    const text = e.innerText.replace(/\s+/g, ' ').trim();
    const name = description ? text.replace(description.replace(/\s+/g, ' ').trim(), '') : text;
    return name.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, '').trim();
})).catch(() => []);
/** The Testing view's row named `name` (the last one on screen of that name), or undefined while none shows */
export async function testRow(ctx, name) {
    const at = (await testRowNames(ctx)).lastIndexOf(name);
    return at < 0 ? undefined : testRows(ctx).nth(at);
}
/**
 * The Testing view collapsed: only the top rows (the projects) stay. Its Collapse All Tests is no command of the palette; the list's own
 * Collapse All is its key (Ctrl+Left, list.collapseAll) with the list focused
 */
export async function collapseTests(ctx) {
    await ctx.win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
    await ctx.win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Control+ArrowLeft');
    const collapsed = () => testRows(ctx).evaluateAll(list => list.every(e => e.getAttribute('aria-level') === '1')).catch(() => false);
    if (!await ctx.waitFor(collapsed, 10, 200)) throw new Error(`Collapse All Tests left ${json(await testRowNames(ctx))}`);
}
/** Opens the Testing view's rows of `names` in turn (each a child of the one before) */
export async function expandTests(ctx, names) {
    for (const name of names) {
        let row;
        if (!await ctx.waitFor(async () => !!(row = await testRow(ctx, name)), 30, 300)) throw new Error(`no row ${name} in the Testing view: ${json(await testRowNames(ctx))}`);
        if (await row.getAttribute('aria-expanded') === 'false') {
            await row.click();
            await ctx.waitFor(async () => await (await testRow(ctx, name))?.getAttribute('aria-expanded', { timeout: 1000 }) === 'true', 10, 200);
        }
    }
}

/**
 * The assertions a step records from inside its `run` (a check moved in nearly as it was: its `check(label, ok, detail)` calls become
 * `ctx.record('<slug>', ok, detail)`), declared as the step's `expect` so that list-ids.mjs sees their IDs without VS Code:
 * `expect: recorded(['tab-opens', 'saved'])` gives `<step>/tab-opens` and `<step>/saved`. A slug recorded more than once (a loop over
 * .sln and .slnx) passes only when every record passed; one `run` did not reach fails ("not recorded"), or is NOT RUN when the step
 * failed before it. Plain `expect` entries can stand beside them. An assertion the old check made only under a condition that does not
 * hold in this run is `ctx.notApplicable('<slug>', '<why>')` (NOT RUN, "n/a: <why>"), never a `ctx.record(slug, true)`.
 */
/**
 * A "nothing happens" check: true when `present` never became true within `ms` (polled every 250 ms). The one place such a wait is
 * stated: ABSENT_MS is the shortest the chain waits for something not to come (it came within a second when it did, #142's pick)
 */
export const ABSENT_MS = 2000;
export async function absentFor(ctx, present, ms = ABSENT_MS) {
    return !await ctx.waitFor(present, ms / 1000, 250);
}
/** Whether a quick pick (with a row matching `pattern`, any row without one) is open now in `win` (no wait: quickItems(win, 0)) */
export const pickOpen = (ctx, win = ctx.win, pattern) => async () => (await ctx.L.quickItems(win, 0)).some(item => !pattern || pattern.test(item));

export const recorded = slugs => slugs.map(slug => ({ id: slug, recorded: true, check: async ctx => ctx.recorded(slug) }));
