// Helpers for the checks of the refactorings in the editor (check-refactor-*.mjs): the fixture src/__fixtures__/refactorings, the C#
// language server's load, the cursor on a name, Ctrl+. and the forms in the editor area. They need the C# extension: a check launches
// with { csharp: true } (CI installs it for checks that contain that text).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { prepareFixture, findFrame, modal, toasts, check, runCommand } from './lib.mjs';

/** A copy of src/__fixtures__/refactorings in the temp folder, restored (the language server loads the projects faster) */
export function prepareRefactorings(settings = {}, files = {}) {
    const ws = prepareFixture('refactorings', settings, files);
    execFileSync('dotnet', ['restore', 'Refactor.slnx', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });
    return ws;
}

/** The text of the log files under the profile whose name contains `namePart` ("C#", "Shinobi .NET Studio") */
export function logText(ws, namePart) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry.includes(namePart) && entry.endsWith('.log')) out.push(readFileSync(full, 'utf8'));
        }
    };
    walk(join(ws.work, 'profile', 'logs'));
    return out.join('\n');
}

/** Waits until the C# language server has loaded the solution (its log says so); true when it did */
export async function waitForCSharp(ws, win, seconds = 240) {
    for (let i = 0; i < seconds; i++) {
        if (/Completed \(re\)load/.test(logText(ws, 'C#'))) return true;
        await win.waitForTimeout(1000);
    }
    return false;
}

/** The text of a file of the copy (path below the folder, with /) */
export const read = (ws, path) => readFileSync(join(ws.folder, path), 'utf8').replace(/\r\n/g, '\n');

/** The .cs files of the copy with their text (to tell that nothing changed) */
export function snapshot(ws) {
    const files = {};
    const walk = dir => {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) { if (!['bin', 'obj', '.vscode', '.vs'].includes(entry)) walk(full); }
            else if (entry.endsWith('.cs')) files[relative(ws.folder, full).replace(/\\/g, '/')] = readFileSync(full, 'utf8');
        }
    };
    walk(ws.folder);
    return files;
}

/** The files whose text differs from the snapshot (new, changed or gone) */
export function changedSince(ws, before) {
    const now = snapshot(ws);
    return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter(path => before[path] !== now[path]);
}

/** Waits until the file's text matches; returns the text */
export async function waitForText(win, ws, path, pattern, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        if (existsSync(join(ws.folder, path)) && pattern.test(read(ws, path))) break;
        await win.waitForTimeout(500);
    }
    return existsSync(join(ws.folder, path)) ? read(ws, path) : '';
}

/** Opens the file with Ctrl+P and puts the cursor into the first `needle` of it, `offset` characters after its start (Ctrl+G line:column) */
export async function cursorAt(win, ws, path, needle, offset = 0) {
    const lines = read(ws, path).split('\n');
    const line = lines.findIndex(text => text.includes(needle));
    if (line < 0) throw new Error(`${needle} is not in ${path}`);
    const column = lines[line].indexOf(needle) + offset + 1;
    await win.keyboard.press('Escape');
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(path.split('/').slice(-2).join('/'));
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(1500);
    await win.keyboard.press('Control+g');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(`${line + 1}:${column}`);
    await win.waitForTimeout(400);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(800);
}

/** The cursor on a name: `needle` is the declaration's text, `name` the name in it (the cursor goes one character into it) */
export const cursorOnName = (win, ws, path, needle, name) => cursorAt(win, ws, path, needle, needle.indexOf(name) + 1);

const actionRows = win => win.locator('.action-widget .monaco-list-row');

/** The entries of the open Ctrl+. menu */
export async function actionItems(win) {
    return (await actionRows(win).allInnerTexts().catch(() => [])).map(item => item.replace(/\s+/g, ' ').trim());
}

/** Ctrl+. until an entry matches (the server needs a moment after a load or an edit); the menu stays open when one does. Returns the entries */
export async function codeActions(win, pattern, attempts = 10) {
    let items = [];
    for (let attempt = 0; attempt < attempts; attempt++) {
        await win.keyboard.press('Control+.');
        for (let i = 0; i < 10; i++) {
            await win.waitForTimeout(500);
            items = await actionItems(win);
            if (items.some(item => pattern.test(item))) return items;
        }
        await win.keyboard.press('Escape');
        await win.waitForTimeout(1500);
    }
    return items;
}

/** The entries Ctrl+. lists once (for an entry that must be missing: ask after one that is there, so the server is ready); the menu is closed */
export async function codeActionsOnce(win, seconds = 5) {
    await win.keyboard.press('Control+.');
    await win.waitForTimeout(seconds * 1000);
    const items = await actionItems(win);
    await win.keyboard.press('Escape');
    await win.waitForTimeout(500);
    return items;
}

/** Ctrl+. and picks the entry that matches; throws when it does not show */
export async function runCodeAction(win, pattern, attempts = 10) {
    const items = await codeActions(win, pattern, attempts);
    const index = items.findIndex(item => pattern.test(item));
    if (index < 0) throw new Error(`Ctrl+. lists no ${pattern}: ${JSON.stringify(items)}`);
    // By its text, not its index: the menu fills in as more answers come, so the rows can move between reading and clicking (the
    // click by index once applied the server's "Extract interface..." instead, check-refactor-use-base-type in run 49856012613)
    const row = actionRows(win).filter({ hasText: pattern }).first();
    await row.hover();
    await win.waitForTimeout(300);
    const text = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    if (!pattern.test(text)) throw new Error(`the Ctrl+. entry ${pattern} moved away: ${JSON.stringify(await actionItems(win))}`);
    await row.dispatchEvent('click');
    await win.waitForTimeout(1000);
}

/** The form of a refactoring (its webview frame, by its heading); throws when it does not open */
export async function refactorForm(win, heading, seconds = 60) {
    // VS Code may load a new webview's page twice: a frame found at once can be detached a moment later ("Frame was detached" at the
    // first click, check-refactor-push-down in run 49853928971), so the frame is returned once it stayed attached for a second
    for (let attempt = 0; attempt < 3; attempt++) {
        const frame = await findFrame(win, heading, seconds);
        if (!frame) throw new Error(`the form ${heading} did not open`);
        await frame.locator('form.rf').waitFor({ timeout: 10000 }).catch(() => {});
        await win.waitForTimeout(1000);
        if (!frame.isDetached()) {
            await frame.locator('form.rf').waitFor({ timeout: 10000 });
            return frame;
        }
    }
    throw new Error(`the form ${heading} kept reloading`);
}

/** The form's frame if it is open now (no wait worth mentioning) */
export const findFormNow = (win, heading) => findFrame(win, heading, 0.5);

/** Whether the form's tab is gone */
export async function formClosed(win, heading, seconds = 10) {
    for (let i = 0; i < seconds * 2; i++) {
        if (!await findFrame(win, heading, 0.5)) return true;
        await win.waitForTimeout(500);
    }
    return false;
}

/** The checkbox of a member row of a form (by text in its signature) */
export const memberBox = (frame, text) => frame.locator('.member').filter({ hasText: text }).locator('label.pick input[type=checkbox]');

/** Checks or unchecks a checkbox of the form by a click */
export async function setBox(box, on) {
    if (await box.isChecked() !== on) await box.dispatchEvent('click');
}

/** Clicks a button that closes the form (Cancel, Pull up, Push down, ...). The extension disposes the form's panel as soon as the click's
 *  message arrives, which can be before Playwright has the answer of its dispatchEvent: "Frame was detached" then means the click was
 *  delivered (check-refactor-pull-up.mjs in run 50151694687: the refusal dialog was up in the screenshot). What follows checks the outcome */
export async function clickClosing(button) {
    try {
        await button.dispatchEvent('click');
    } catch (error) {
        if (!/Frame was detached|Target page, context or browser has been closed/.test(String(error?.message ?? error))) throw error;
    }
}

/** Esc in the open form: the form's own keydown handler (what the key reaches) cancels it. Not keyboard.press: the form closes on the
 *  key going down, and Playwright's press then waited for the key-up's answer from the closed webview, which never came (the hang of
 *  check-refactor-pull-up.mjs in runs 49634886387 and 49680827549, with the form closed in the screenshot) */
export async function escapeInForm(frame) {
    await frame.locator('h1').click();
    await frame.locator('h1').evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
        .catch(error => { if (!/Frame was detached|Target page, context or browser has been closed/.test(String(error?.message ?? error))) throw error; });
}

/** Esc in the form and then its Cancel button: neither changes a file. `open` opens the form again */
export async function escAndCancel(win, ws, heading, open, label) {
    const before = snapshot(ws);
    let frame = await open();
    await escapeInForm(frame);
    check(`${label}: Esc closes the form`, await formClosed(win, heading));
    frame = await open();
    await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
    check(`${label}: Cancel closes the form`, await formClosed(win, heading));
    await win.waitForTimeout(1000);
    const changed = changedSince(ws, before);
    check(`${label}: Esc and Cancel change nothing`, changed.length === 0, JSON.stringify(changed));
}

/** Waits for the modal dialog of a result that would not compile; returns its text and closes it */
export async function refusalDialog(win, seconds = 60) {
    const dialog = await modal(win, seconds);
    if (!dialog) return '';
    await win.keyboard.press('Escape');
    await win.waitForTimeout(500);
    return dialog.text;
}

/** Waits for a toast whose text matches; returns its text ('' when none) */
export async function toastText(win, pattern, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        const found = (await toasts(win)).find(text => pattern.test(text));
        if (found) return found;
        await win.waitForTimeout(500);
    }
    return '';
}

/** A check of a known bug: expected to fail (XFAIL, the run stays green); XPASS when it passes, the sign that the bug is fixed and the
 *  check can become a plain check() */
export function expectedFailure(name, ok, detail = '') {
    console.log(`${ok ? 'XPASS' : 'XFAIL'}  ${name}${ok ? ' (the known bug is fixed: make it a plain check)' : ` ${detail}`}`);
}

/** dotnet build of the copy: { ok, output } */
export function build(ws) {
    try {
        const output = execFileSync('dotnet', ['build', 'Refactor.slnx', '-nologo', '-v', 'q', '-clp:NoSummary;ErrorsOnly'], { cwd: ws.folder, encoding: 'utf8' });
        return { ok: true, output };
    } catch (e) {
        return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').slice(0, 8).join(' | ') };
    }
}

/** Waits for a notification whose text matches, as a toast or in the notification center (an error raised while the form's tab closes
 *  went straight to the center, 2026-12-13); returns its text ('' when none). The center is closed again */
export async function notificationText(win, pattern, seconds = 30) {
    const found = await toastText(win, pattern, seconds);
    if (found) return found;
    await runCommand(win, 'Notifications: Show Notifications');
    await win.waitForTimeout(1500);
    const rows = (await win.locator('.notifications-center .notification-list-item').allInnerTexts().catch(() => [])).map(text => text.replace(/\s+/g, ' ').trim());
    await runCommand(win, 'Notifications: Hide Notifications');
    return rows.find(text => pattern.test(text)) ?? '';
}
