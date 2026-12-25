// Helpers of package P3 (chapters 3 and 10, side tour S-configurations): the Error List, its status bar item, the build key, the
// Configuration Manager's frame and the websites VS Code opens. Through ctx only (no lib.mjs or Playwright at the top: list-ids.mjs imports
// the chapters under Vitest).

/** The Error List's frame (its table) */
export async function errorList(ctx, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByLabel('Search Error List').count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}
/** The codes the Error List shows, in its order */
export const codes = async list => list ? (await list.locator('tbody tr.row td:nth-child(2)').allInnerTexts().catch(() => [])).map(t => t.trim()) : [];
/** The toolbar's toggles as shown ("2 Warnings") */
export const toggles = async list => (await list.locator('.toolbar .toggle').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());

/** The Error List's status bar item */
export const statusItem = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.errorList.status"]');
/** The Error List's status bar item as shown: its codicons and counts in order ("error 1 warning 2"), '' while hidden */
export async function statusText(ctx) {
    const item = statusItem(ctx);
    if (!await item.isVisible().catch(() => false)) return '';
    return item.evaluate(e => {
        const parts = [];
        const walk = node => {
            for (const child of node.childNodes) {
                if (child.nodeType === 3) parts.push(...child.textContent.trim().split(/\s+/));
                else if (child.classList?.contains('codicon')) parts.push([...child.classList].find(c => c.startsWith('codicon-'))?.slice(8));
                else walk(child);
            }
        };
        walk(e);
        return parts.filter(Boolean).join(' ');
    }, undefined, { timeout: 2000 }).catch(() => '');
}

/** Ctrl+Shift+B with the editor area focused (the build task), then until `done` holds */
export async function build(ctx, done, seconds = 300) {
    await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
    await ctx.win.keyboard.press('Control+Shift+b');
    return ctx.waitFor(done, seconds, 1000);
}

/** The Configuration Manager's frame */
export async function configurationManager(ctx, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByRole('heading', { name: 'Configuration Manager' }).count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}

/** Websites VS Code opens are recorded in its main process instead of starting a browser (lib-refactor.mjs's recordOpenedUrls): Electron's
 *  shell.openExternal, which VS Code's main process calls for http(s) links, is replaced. Again after a restart of VS Code */
export async function recordOpenedUrls(ctx) {
    await ctx.app.evaluate(({ shell }) => {
        if (globalThis.__shinobiOpened) return;
        globalThis.__shinobiOpened = [];
        shell.openExternal = async url => { globalThis.__shinobiOpened.push(url); };
    });
}
/** The websites VS Code asked to open since recordOpenedUrls */
export const openedUrls = ctx => ctx.app.evaluate(() => globalThis.__shinobiOpened ?? []);

/** The status bar's text, short (a failure's detail) */
export const statusBarText = async ctx => (await ctx.win.locator('.statusbar').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
/** Until the active editor's tab is `name` and the cursor is on `line` */
export const openedAt = (ctx, name, line, seconds = 15) => ctx.waitFor(async () => await ctx.win.locator(`.tab[aria-label*="${name}"]`).count() > 0
    && await ctx.win.locator('.statusbar').getByText(new RegExp(`Ln ${line},`)).count() > 0, seconds, 250);
