// Helpers of P1's side tours on paths and SDKs (S-odd-paths, S-two-solutions, S-global-json, S-sdk8). Through `ctx` only: no lib.mjs or
// Playwright at the top level (list-ids.mjs imports the side tours under jest).
import { spawn } from 'node:child_process';
import { homeEnv } from '../steps-lib.mjs';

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
 * its top; `pick`: a solution to choose when the Solution Explorer asks which one (two solutions in the folder)
 */
export async function reloadWindow(ctx, root, { pick, seconds = 180 } = {}) {
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    // the old window's workbench goes away first: wait until the reloaded one shows its activity bar again
    await ctx.win.waitForTimeout(2000); // deliberate: the reload starts after the command returns; nothing to wait for until it did
    await ctx.win.locator('.activitybar').first().waitFor({ timeout: 60000 });
    if (pick) {
        const asked = await ctx.waitFor(async () => (await ctx.L.quickItems(ctx.win)).some(i => pick.test(i)), 30, 500);
        if (asked) await ctx.L.pickQuick(ctx.win, pick);
    }
    return treeWithRoot(ctx, root, seconds);
}

/** Runs a command with the chapter's environment (steps-lib.mjs homeEnv) in any folder `cwd` (absolute); { code, out } */
export function runAt(ctx, cwd, command, args, { env = {}, seconds = 300 } = {}) {
    return new Promise(resolve => {
        const child = spawn(command, args, { cwd, env: { ...homeEnv(ctx), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    });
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
