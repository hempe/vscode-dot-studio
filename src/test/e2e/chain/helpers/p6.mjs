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
