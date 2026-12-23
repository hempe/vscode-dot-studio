// Helpers the chapters and side tours share: the Solution Explorer's rows, capture.sh's start of a scene (the tree collapsed, no editor,
// no question left open), Quick Open, the wizards' template search. Everything through `ctx` (no lib.mjs or Playwright import: list-ids.mjs
// imports the chapters under jest).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The names of the rows with a context (the tree's own element first, then the rows) */
export const names = async tree => (await tree.locator('[data-vscode-context]').allTextContents()).map(t => t.trim());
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
 * capture.sh's scene_start and reset: a menu or question left open closed (Escape), every editor closed without saving, the
 * notifications cleared
 */
export async function fresh(ctx) {
    const { win, L } = ctx;
    await win.keyboard.press('Escape');
    await win.keyboard.press('Escape');
    if (await win.locator('.tabs-container .tab').count() > 0) {
        await L.runCommand(win, 'View: Close All Editors');
        const save = await L.modal(win, 2);
        if (save) await save.press(save.buttons.find(b => /Don't Save/i.test(b)) ?? save.buttons.at(-1));
        await ctx.waitFor(async () => await win.locator('.tabs-container .tab').count() === 0, 10, 200);
    }
    await L.clearToasts(win);
}

/** Quick Open (Ctrl+P) of a file by its path in the workspace; waits until its tab is the active one */
export async function quickOpen(ctx, path) {
    const { win, L } = ctx;
    const name = path.split('/').pop();
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(path);
    await L.pickQuick(win, new RegExp(`^${escapeRegExp(name)}\\b`), 15);
    const active = () => win.locator('.tabs-container .tab.active .label-name').first().textContent().then(t => t.trim(), () => '');
    if (!await ctx.waitFor(async () => await active() === name, 20, 200)) throw new Error(`${path} did not open: the active tab is ${await active()}`);
}

/** The text of the active editor (Monaco's lines as shown) */
export const editorText = async ctx => (await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().innerText().catch(() => '')).replace(/\u00a0/g, ' ');

/** A wizard's template: typed into its search box, then its row clicked (its description shows on the right) */
export async function pickTemplate(ctx, wizard, template) {
    const search = wizard.getByPlaceholder('Search templates');
    await search.click();
    await search.pressSequentially(template, { delay: 30 });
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
        const lines = text.split('\n');
        const last = pattern => lines.findLastIndex(line => pattern.test(line));
        const loaded = last(/\[LanguageServerProjectSystem\] Completed \(re\)load of \d+ project/);
        const restoring = last(/\[LanguageServerProjectSystem\] Restoring .*Running dotnet restore/);
        const restored = last(/\[LanguageServerProjectSystem\] Restore complete/);
        return loaded >= 0 && (restoring < 0 || restored > restoring);
    };
    const started = Date.now();
    let quiet = 0;
    return ctx.waitFor(() => {
        const text = csharpLog(ctx);
        if (!text && Date.now() - started > 30000) return true;
        // twice in a row a second apart: the restore starts a moment after the first load
        quiet = settled(text) ? quiet + 1 : 0;
        return quiet >= 2;
    }, seconds, 1000);
}
