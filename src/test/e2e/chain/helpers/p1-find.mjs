// P1's helpers for finding and opening solutions (side/find.mjs, side/temporary-solution.mjs): layouts written into a folder, Developer:
// Reload Window as "the next start", the tree's solution row, the Create a New Project wizard, and a short VS Code of a step's own for
// the parts that need another process start (a file passed on the command line, an empty window, a multi-root workspace). Everything
// through `ctx` (no lib.mjs or Playwright import: list-ids.mjs imports the side tours under Vitest).
import { cpSync, mkdirSync, mkdtempSync, readdirSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appFramework } from '../../frameworks.mjs';
import { ownHomeEnv } from '../runner/fixtures.mjs';

/** A console project `dir/Name/Name.csproj` with a Program.cs (the old checks' project()) */
export function project(dir, name) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, `${name}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${appFramework()}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
    writeFileSync(join(dir, name, 'Program.cs'), `System.Console.WriteLine("${name}");\n`);
}

/** A .slnx in `dir` listing the given project paths (relative, forward slashes) */
export function slnx(dir, file, projects) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, file), `<Solution>\n${projects.map(p => `  <Project Path="${p}" />`).join('\n')}\n</Solution>\n`);
}

export const solutionFileIn = dir => existsSync(dir) ? readdirSync(dir).find(f => /\.slnx?$/.test(f)) : undefined;

/** The name of the tree's solution row (its first row) */
export const rootName = async tree => (await tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();

/** Until a Solution Explorer frame of `win` shows the solution `name` at its top */
export function waitForRoot(ctx, win, name, seconds = 60) {
    return ctx.waitFor(async () => {
        for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await rootName(frame) === name) return true;
        }
        return false;
    }, seconds, 250);
}

export const windowTitle = win => win.title().catch(() => '');
export const titles = app => Promise.all(app.windows().map(windowTitle)).then(JSON.stringify);

/** The window of `app` whose title names the folder (the same window after its reload, or a new one), or undefined after the wait */
export async function windowOn(ctx, app, folderName, seconds = 60) {
    let found;
    await ctx.waitFor(async () => {
        for (const page of app.windows()) if (new RegExp(`\\b${folderName}\\b`).test(await windowTitle(page))) { found = page; return true; }
        return false;
    }, seconds, 250);
    return found;
}

/**
 * Developer: Reload Window: the old checks' second launch() of the same folder (the workspace state, which remembers the opened
 * solution, survives a reload as it does a restart). Waits until the page has really been reloaded and the workbench is back.
 */
export async function reloadWindow(ctx) {
    return ctx.phase ? ctx.phase('reload', () => reloadWindowUntimed(ctx), { what: 'Developer: Reload Window' }) : reloadWindowUntimed(ctx);
}
async function reloadWindowUntimed(ctx) {
    await ctx.win.evaluate(() => { window.__shinobiBeforeReload = true; });
    const back = async () => await ctx.win.evaluate(() => window.__shinobiBeforeReload !== true)
        && await ctx.win.locator('.monaco-workbench .part.activitybar').first().isVisible();
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    // the palette can lose the command to a question or the focus of a webview: once more when the page is still the old one
    if (!await ctx.waitFor(back, 20, 500)) {
        await ctx.win.keyboard.press('Escape');
        await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    }
    const ok = await ctx.waitFor(back, 90, 500);
    if (!ok) throw new Error('Developer: Reload Window: the window did not come back');
}

/** Shows the Solution Explorer of `win` and returns its frame once it shows the empty state matching `pattern` (no rows to wait for) */
export async function emptySolutionExplorer(ctx, win = ctx.win, pattern = /No solution in this folder/) {
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    await tab.waitFor({ timeout: 30000 });
    if ((await tab.getAttribute('aria-expanded', { timeout: 5000 })) !== 'true') await tab.click();
    return ctx.L.findFrame(win, pattern, 60);
}

/** Creates a solution with the wizard of .NET: Create New Project... (Console App) in `win`; `sameDirectory` ticks the layout box. Returns the location shown */
export async function createNewProject(ctx, win, name, { sameDirectory = false } = {}) {
    let wiz;
    const wizard = seconds => ctx.waitFor(async () => {
        for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByPlaceholder('Search templates').count() > 0) { wiz = frame; return true; }
        }
        return false;
    }, seconds, 250);
    // From the palette; again when the command was not there yet (the extension still starting)
    for (let attempt = 1; attempt <= 3 && !wiz; attempt++) {
        await ctx.L.runCommand(win, '.NET: Create New Project...');
        await wizard(attempt === 3 ? 180 : 60);
    }
    if (!wiz) throw new Error('the Create a New Project wizard did not open');
    await wiz.getByPlaceholder('Search templates').fill('Console App');
    const option = wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Console App/ }).first();
    await option.waitFor({ timeout: 15000 });
    await option.click();
    await wiz.getByRole('button', { name: 'Next' }).click();
    await wiz.locator('#name').waitFor({ timeout: 20000 });
    await wiz.locator('#name').fill(name);
    if (sameDirectory) await wiz.locator('#same-directory').check();
    const location = await wiz.locator('#location').inputValue();
    await wiz.getByRole('button', { name: 'Create', exact: true }).click();
    return location;
}

/** The screenshot (every window) and the newest logs of a VS Code of the step's own, as `fail-<step>-own-<name>` in the run's output */
export async function keepOwnWindow(ctx, current, work, name) {
    const base = join(ctx.out, `fail-${ctx.step.id.replace(/[^\w.-]+/g, '-')}-own-${name}`);
    const shots = [];
    for (const [i, page] of current.app.windows().entries()) {
        const path = `${base}-${i + 1}.png`;
        if (await page.screenshot({ path, timeout: 10000 }).then(() => true, () => false)) shots.push(path);
    }
    const toasts = await Promise.all(current.app.windows().map(page => ctx.L.toasts(page).catch(() => [])));
    let logs;
    try {
        const dir = join(work, 'profile', 'logs');
        const newest = readdirSync(dir).map(entry => join(dir, entry)).filter(p => statSync(p).isDirectory()).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
        if (newest) { cpSync(newest, `${base}-logs`, { recursive: true }); logs = `${base}-logs`; }
    } catch { /* no logs */ }
    console.log(`      own VS Code ${name}: screenshot ${shots.join(', ') || '(none)'}${logs ? `, logs ${logs}` : ''}; toasts ${JSON.stringify(toasts)}`);
}

// A window of an earlier start (the profile template's) must not come back: each own start begins in its own window
export const noRestore = { 'window.restoreWindows': 'none' };

/**
 * A short VS Code of the step's own, for a part that needs another process start (a file on the command line, an empty window, a
 * multi-root workspace): a new work folder with an empty folder `name` (`prepare(ws)` fills it), a HOME of its own (`ownHomeEnv`: the
 * user's NuGet.Config is never read, the packages folder is the chain's), started with `open(ws)` (default the folder; null: an empty
 * window) and `options(ws)` (launch()'s). `fn({ app, win, ws, home, relaunch })` drives it; `relaunch(open, options)` closes it and starts
 * the same work folder again (the old checks' second launch()). Closed (and its work folder deleted) at the end, also on a failure.
 */
export async function ownWindow(ctx, name, fn, { prepare, open = ws => ws.folder, options = () => ({}) } = {}) {
    const work = mkdtempSync(join(ctx.L.tempRoot, 'shinobi-pw-'));
    const ws = { work, folder: join(work, name) };
    mkdirSync(ws.folder, { recursive: true });
    prepare?.(ws);
    const env = ownHomeEnv(ws);
    const start = async (target, more) => {
        const extra = more(ws);
        return ctx.L.launch({ work, folder: target(ws) }, { ...extra, env: { ...env, ...(extra.env ?? {}) }, userSettings: { ...noRestore, ...(extra.userSettings ?? {}) } });
    };
    let current = await start(open, options);
    let threw = false;
    try {
        return await fn({
            app: current.app, win: current.win, ws, home: env.HOME,
            relaunch: async (target = w => w.folder, more = () => ({})) => {
                await current.app.close().catch(() => {});
                current = await start(target, more);
                return current;
            },
        });
    } catch (error) {
        threw = true;
        throw error;
    } finally {
        // a failure: this VS Code's screenshot and logs too (the runner's are of the chain's window, which shows nothing of this one)
        if ((threw || ctx.failing?.()) && ctx.out) await keepOwnWindow(ctx, current, work, name);
        await current.app.close().catch(() => {});
        try { rmSync(work, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a file still held (Windows): the temp folder keeps it */ }
    }
}
