// Helpers of P1's side tours on paths and SDKs (S-odd-paths, S-two-solutions, S-global-json, S-sdk8). Through `ctx` only: no lib.mjs or
// Playwright at the top level (list-ids.mjs imports the side tours under Vitest).
import { spawn } from 'node:child_process';
import { homeEnv } from '../steps-lib.mjs';

/** Deletes a file or folder, again while Windows holds it: steps-lib.mjs removeWhenFree (re-exported for the steps that import it from here) */
export { removeWhenFree } from '../steps-lib.mjs';

/** The tree's first row (the solution) */
export const firstRow = tree => tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).then(t => t.trim(), () => '');

/** Waits until the Solution Explorer's first row is `root`; returns the tree (throws after `seconds`) */
export async function treeWithRoot(ctx, root, seconds = 120) {
    let tree;
    const ok = await ctx.waitFor(async () => {
        tree = await ctx.L.openSolutionExplorer(ctx.win).catch(() => undefined);
        return !!tree && await firstRow(tree) === root;
    }, seconds, 1000);
    if (!ok) throw new Error(`the tree's first row is not ${root} (it is ${tree ? await firstRow(tree) : 'no tree'})`);
    return ctx.tree();
}

/**
 * Developer: Reload Window (what an old check's new launch() did after it changed the folder), then the Solution Explorer with `root` at
 * its top
 */
export async function reloadWindow(ctx, root, options) {
    return (ctx.phase ?? ((kind, fn) => fn()))('reload', () => reloadWindowUntimed(ctx, root, options), { what: 'Developer: Reload Window' });
}
async function reloadWindowUntimed(ctx, root, { seconds = 180 } = {}) {
    await ctx.win.evaluate(() => { window.__shinobiBeforeReload = true; });
    const back = async () => await ctx.win.evaluate(() => window.__shinobiBeforeReload !== true)
        && await ctx.win.locator('.activitybar').first().isVisible();
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    // the old window's workbench goes away first: wait until the page is a new one with its activity bar; once more when it is not
    if (!await ctx.waitFor(back, 20, 500)) {
        await ctx.win.keyboard.press('Escape');
        await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    }
    if (!await ctx.waitFor(back, 90, 500)) throw new Error('Developer: Reload Window: the window did not come back');
    return treeWithRoot(ctx, root, seconds);
}

/** Runs a command with the chapter's environment (steps-lib.mjs homeEnv) in any folder `cwd` (absolute); { code, out } */
export function runAt(ctx, cwd, command, args, { env = {}, seconds = 300 } = {}) {
    // measured as a dotnet command (runner/timing.mjs)
    return (ctx.phase ?? ((kind, fn) => fn()))('dotnet', () => new Promise(resolve => {
        const child = spawn(command, args, { cwd, env: { ...homeEnv(ctx), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    }), { what: `${command} ${args.slice(0, 3).join(' ')}` });
}

/** The window's title (`window.title` is `${rootName}` in the chain's profile: the opened folder's name) */
export const windowTitle = ctx => ctx.win.title().catch(() => '');

/**
 * Opens `folder` in this window (File: Open Folder... answered in the simple dialog), waits until the title names `name`; the window's
 * workbench restarts on the other folder. Used to open the workspace through a link and to go back to the real folder afterwards.
 */
export async function openFolderInWindow(ctx, folder, name, seconds = 90) {
    const { win, L } = ctx;
    if ((await windowTitle(ctx)).includes(name)) return;
    await L.runCommand(win, 'File: Open Folder...');
    await L.answerFileDialog(win, folder);
    const titled = async () => (await windowTitle(ctx)).includes(name);
    // a folder typed without a separator at its end is accepted at once; should the dialog only have gone into it, Enter accepts it
    if (!await ctx.waitFor(titled, 10, 500) && await win.locator('.quick-input-widget').isVisible().catch(() => false)) await win.keyboard.press('Enter');
    if (!await ctx.waitFor(titled, seconds, 500)) throw new Error(`the window did not open ${folder}: its title is "${await windowTitle(ctx)}"`);
    await win.locator('.activitybar').first().waitFor({ timeout: 60000 });
}
