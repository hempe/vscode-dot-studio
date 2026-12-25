// Helpers of package P6 (chapter 5: Project Properties, the Options tab, File Properties, the resource editor). Through ctx only (no
// lib.mjs or Playwright at the top: list-ids.mjs imports the chapters under jest).
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** A JSON file's object ({} while it is missing, empty or being written) */
export const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };
/** The run's user settings.json */
export const userSettingsPath = ctx => join(ctx.ws.work, 'profile/User/settings.json');
export const userSettings = ctx => readJson(userSettingsPath(ctx));
/** The workspace's .vscode/settings.json */
export const workspaceSettingsPath = ctx => ctx.at('.vscode', 'settings.json');
/** A workspace file's text ('' while missing), with LF line ends when `lf` */
export const text = (ctx, path, lf = false) => {
    let t = '';
    try { t = readFileSync(ctx.at(...path.split('/')), 'utf8'); } catch { /* not there (yet) */ }
    return lf ? t.replace(/\r\n/g, '\n') : t;
};
/** The editor tabs' names */
export const editorTabs = async ctx => (await ctx.win.locator('.tabs-container .tab .label-name').allTextContents()).map(t => t.trim());
/** An editor tab by its name (exact) */
export const tab = (ctx, name) => ctx.win.locator('.tabs-container .tab').filter({ has: ctx.win.locator('.label-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
/** The text editor of tab `name` active and focused (its text clicked), so that keys (Ctrl+Z, Ctrl+S) reach it */
export async function focusEditor(ctx, name) {
    await tab(ctx, name).first().click();
    await ctx.waitFor(async () => /\bactive\b/.test(await tab(ctx, name).first().getAttribute('class', { timeout: 1000 }).catch(() => '') ?? ''), 10, 200);
    const lines = ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first();
    await lines.waitFor({ timeout: 10000 });
    await lines.click({ position: { x: 5, y: 5 } });
    await ctx.waitFor(() => ctx.win.evaluate(() => !!document.activeElement?.closest('.monaco-editor')), 5, 200);
}
/** Whether the editor tab has unsaved changes */
export const dirty = async (ctx, name) => /\bdirty\b/.test(await tab(ctx, name).first().getAttribute('class', { timeout: 1000 }).catch(() => '') ?? '');

/**
 * Keys reach the workbench again: with the focus in a webview (a Properties tab opened from the tree's menu) or on the page's body,
 * Ctrl+Shift+P reaches nothing (the old checks' palette helper clicked the active tab then); the active tab takes it
 */
export async function unstick(ctx) {
    const lost = () => ctx.win.evaluate(() => document.activeElement === document.body || document.activeElement?.tagName === 'IFRAME' || !!document.activeElement?.closest('.webview')).catch(() => true);
    if (!await lost()) return;
    // a click on the active tab gives the focus back to the webview of a webview tab: the side bar's pane header takes it instead
    const header = ctx.win.locator('.part.sidebar .pane-header').first();
    if (await header.isVisible().catch(() => false)) await header.focus().catch(() => {});
    if (await lost()) await ctx.win.locator('.part.activitybar .action-item.checked a, .part.activitybar .action-item.checked .action-label').first().focus().catch(() => {});
    if (await lost()) await ctx.win.locator('.tabs-container .tab.active').first().click().catch(() => {});
}
/** A palette command, the focus brought back to the workbench first (unstick), tried again when the palette did not open */
export async function command(ctx, title) {
    for (let attempt = 1; ; attempt++) {
        await unstick(ctx);
        try { return await ctx.L.runCommand(ctx.win, title); } catch (error) {
            if (attempt >= 3) throw error;
            await ctx.win.keyboard.press('Escape');
            await ctx.win.locator('.part.sidebar .pane-header').first().focus().catch(() => {});
        }
    }
}
/**
 * A palette command that answers with a quick pick, and the row matching `pattern` picked. The command again (Escape first) when no such
 * row shows within `seconds`: on Windows the palette sometimes took the title but the command never ran (5.37, run 51752703118)
 */
export async function commandPick(ctx, title, pattern, attempts = 3, seconds = 15) {
    const widget = ctx.win.locator('.quick-input-widget');
    for (let attempt = 1; ; attempt++) {
        await command(ctx, title);
        let items = [];
        const deadline = Date.now() + seconds * 1000;
        while (Date.now() < deadline) {
            if (await widget.isVisible().catch(() => false)) {
                items = await ctx.L.quickItems(ctx.win);
                const index = items.findIndex(item => pattern.test(item));
                if (index >= 0) {
                    await widget.locator('.quick-input-list .monaco-list-row').nth(index).click();
                    return;
                }
            }
            await ctx.win.waitForTimeout(250);
        }
        if (attempt >= attempts) throw new Error(`no quick pick row ${pattern} after ${title} (${attempts} times; last rows ${JSON.stringify(items)})`);
        await ctx.win.keyboard.press('Escape');
        await widget.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
}
/** steps-lib's fresh (Escape, every editor closed, the toasts cleared) with the focus back in the workbench first */
export async function freshP6(ctx, fresh) {
    await unstick(ctx);
    try { await fresh(ctx); } catch {
        await ctx.win.locator('.part.sidebar .pane-header').first().focus().catch(() => {});
        await fresh(ctx);
    }
}

/** The first webview frame (fake.html) for which `has(frame)` holds, or undefined after `seconds` */
export async function frameWhere(ctx, has, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await Promise.resolve().then(() => has(frame)).catch(() => false)) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}

/**
 * Files a part adds or changes for its scenes: `write(ctx, files)` writes them and keeps what was there (in ctx.state), `restore(ctx)`
 * puts every file back as it was (deleted when it was not there), so the chapter's next part sees the sample again
 */
export function scene(key) {
    return {
        write(ctx, files) {
            const kept = ctx.state[`scene:${key}`] ??= {};
            for (const [path, content] of Object.entries(files)) {
                const full = ctx.at(...path.split('/'));
                if (!(path in kept)) kept[path] = existsSync(full) ? readFileSync(full, 'utf8') : null;
                mkdirSync(dirname(full), { recursive: true });
                writeFileSync(full, typeof content === 'function' ? content(kept[path] ?? '') : content);
            }
        },
        restore(ctx, extra = []) {
            for (const [path, old] of Object.entries(ctx.state[`scene:${key}`] ?? {})) {
                const full = ctx.at(...path.split('/'));
                if (old === null) rmSync(full, { force: true });
                else writeFileSync(full, old);
            }
            for (const path of extra) rmSync(ctx.at(...path.split('/')), { recursive: true, force: true });
            ctx.state[`scene:${key}`] = {};
        },
    };
}
