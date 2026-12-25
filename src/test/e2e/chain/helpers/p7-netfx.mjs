// P7's helpers of the .NET Framework side tours (S-netfx, S-netfx-no-mono): launch.json's Startup configuration, Program.cs focused for a
// key (a key pressed in a webview is lost), the Testing view's rows by name. Everything through `ctx` (no lib.mjs at the top level).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { escapeRegExp } from '../steps-lib.mjs';

export const windows = process.platform === 'win32';
/** `mono` on the PATH (the .NET Framework apps and tests outside Windows) */
export const hasMono = () => { try { execFileSync('mono', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

/** launch.json's Startup configuration (the extension writes it), or undefined */
export function startupOf(ctx) {
    try {
        const text = readFileSync(ctx.at('.vscode', 'launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
        return JSON.parse(text).configurations.find(c => c.name === 'Startup');
    } catch { return undefined; }
}

/** A JSON file a program wrote, or undefined while it is missing or half written */
export function jsonFile(path) {
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
}

const activeEditor = ctx => ctx.win.locator('.editor-group-container.active .monaco-editor').first();
const editorFocused = ctx => ctx.win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor'));

/** `path` open by Quick Open, the focus in its editor, the cursor on `line` when given */
export async function focusFile(ctx, path, line) {
    const { win } = ctx;
    await win.keyboard.press('Escape');
    await win.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }).catch(() => {});
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(path);
    const name = path.split('/').pop();
    await ctx.L.pickQuick(win, new RegExp(`^${escapeRegExp(name)}\\b`), 15);
    await ctx.waitFor(async () => await activeEditor(ctx).isVisible(), 15, 200);
    await ctx.waitFor(async () => {
        if (await editorFocused(ctx)) return true;
        await activeEditor(ctx).locator('.view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
        return false;
    }, 10, 300);
    if (line) {
        await win.keyboard.press('Control+g');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await ctx.waitFor(async () => Number((await win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0) === line, 10, 200);
    }
}

/** The breakpoint glyphs in the active editor */
export const breakpointGlyphs = ctx => activeEditor(ctx).locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
/** A breakpoint at the cursor's line unless the line has one (F9) */
export async function breakpointHere(ctx) {
    if (await breakpointGlyphs(ctx) === 0) await ctx.win.keyboard.press('F9');
    return ctx.waitFor(async () => await breakpointGlyphs(ctx) > 0, 5, 200);
}
/** The debugger paused at a line: the toolbar's Continue and the paused-line decoration */
export const pausedAt = async ctx => await ctx.win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false)
    && await ctx.win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await ctx.win.locator('.monaco-editor .codicon-debug-stackframe').count() > 0;
/** The line of the editor's cursor (the status bar's "Ln n") */
export const cursorLine = async ctx => Number((await ctx.win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
/** Continue until the debug toolbar is gone (at most `seconds`) */
export async function continueUntilGone(ctx, seconds = 60) {
    const toolbar = ctx.win.locator('.debug-toolbar');
    const button = toolbar.locator('.codicon-debug-continue');
    return ctx.waitFor(async () => {
        if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
        return !await toolbar.isVisible().catch(() => false);
    }, seconds, 1500);
}
/** No debug session left (Shift+F5), every breakpoint removed */
export async function endDebugging(ctx) {
    const toolbar = ctx.win.locator('.debug-toolbar');
    if (await toolbar.isVisible().catch(() => false)) await ctx.win.keyboard.press('Shift+F5');
    await ctx.waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
    await ctx.L.runCommand(ctx.win, 'Debug: Remove All Breakpoints').catch(() => {});
}
/** The texts of the notifications and of a modal dialog */
export const messages = async ctx => [
    ...await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []),
    ...await ctx.win.locator('.monaco-dialog-box').allInnerTexts().catch(() => []),
].join('\n').replace(/\s+/g, ' ');

/** Set as Startup Project on Legacy.App in the Solution Explorer; until launch.json has a Startup configuration */
export async function startupLegacyApp(ctx) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['NetFramework']);
    await ctx.L.contextMenu(ctx.win, tree, 'Legacy.App', ['Set as Startup Project']);
    return ctx.waitFor(() => !!startupOf(ctx), 15);
}
