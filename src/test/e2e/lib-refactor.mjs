// Helpers for the checks of the refactorings in the editor (check-refactor-*.mjs): the fixture src/__fixtures__/refactorings, the C#
// language server's load, the cursor on a name, Ctrl+. and the forms in the editor area. They need the C# extension: a check launches
// with { csharp: true } (CI installs it for checks that contain that text).
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { repo, prepareFixture, findFrame, modal, toasts, check, runCommand, screenshotFailure, waitForToast } from './lib.mjs';

/** A copy of src/__fixtures__/refactorings in the temp folder, restored (the language server loads the projects faster) */
export function prepareRefactorings(settings = {}, files = {}) {
    const ws = prepareFixture('refactorings', settings, files);
    execFileSync('dotnet', ['restore', 'Refactor.slnx', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });
    return ws;
}

/** The text of the log files under the profile whose name contains `namePart` ("C#", "Shinobi .NET Studio"); `latest`: only those of
 *  the newest start of VS Code (each start logs into a folder of its own, logs/<yyyymmddThhmmss>) */
export function logText(ws, namePart, { latest = false } = {}) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry.includes(namePart) && entry.endsWith('.log')) out.push(readFileSync(full, 'utf8'));
        }
    };
    const logs = join(ws.work, 'profile', 'logs');
    const newest = latest && existsSync(logs) ? readdirSync(logs).filter(name => /^\d{8}T\d{6}$/.test(name)).sort().pop() : undefined;
    walk(latest ? (newest ? join(logs, newest) : join(logs, '-none-')) : logs);
    return out.join('\n');
}

/** Waits until the C# language server of this start of VS Code has loaded the solution (its log says so); true when it did */
export async function waitForCSharp(ws, win, seconds = 240) {
    for (let i = 0; i < seconds; i++) {
        // the server logs in the display language: "Completed (re)load of all projects", in Chinese "已在 ... 内完成 ... 个项目的(重新)加载",
        // German "(Neu-)Laden von ... abgeschlossen", Spanish "Carga completada (re)de", Brazilian Portuguese "(Re)carregamento concluído"
        // (Microsoft.CodeAnalysis.LanguageServer.resources.dll of each language).
        // Only this start's log: a start before in the same profile (chinese() starts VS Code once to register the language pack, the
        // second start of check-refactorings-chinese.mjs) has the line already, and the check went on before the server had loaded
        if (/Completed \(re\)load|项目的\(重新\)加载|\(Neu-\)Laden von .* abgeschlossen|Carga completada \(re\)de|\(Re\)carregamento concluído/.test(logText(ws, 'C#', { latest: true }))) return true;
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
    const name = path.split('/').pop();
    const activeTab = win.locator('.editor-group-container.active .tab.active .label-name');
    // Until the file's tab is the active one: a Quick Open that something closed again (the Solution Explorer's location applied at
    // startup did, #67) opened no editor, and the check then pressed Ctrl+. on nothing (check-refactorings-chinese.mjs in run 50408482202)
    let opened = false;
    // A file written a moment ago is not in Quick Open's file search yet ("No matching results"): that is seen at once (its only row is
    // no file) and Quick Open opened again, which searches again. It used to wait 15 s for the row and then 20 s for a tab after an Enter
    // on that message (S-spanish.13, S-portuguese.13: about 35 s each, 2026-12-30); the second opening found the file.
    const fileRows = win.locator('.quick-input-widget .monaco-list-row .monaco-icon-label.file-icon');
    for (let attempt = 0; attempt < 8 && !opened; attempt++) {
        await win.keyboard.press('Escape');
        if (attempt > 0) await win.waitForTimeout(1000); // the pause between two searches: a retry, not an assertion
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(path.split('/').slice(-2).join('/'));
        // Enter once the file's row is the selected one (the search can take longer after a start, check-refactorings-chinese.mjs once
        // pressed Enter on no rows). Not just once a row has its name: the recently opened files are listed before the typed text is
        // searched, and Enter then opened the one at the top (Animal.cs for Dog.cs, check-refactor-use-base-type in run 50481418173)
        // Both polls read what is there now (allInnerTexts does not wait): innerText with a timeout waited its 1 s on every look while
        // no tab was active yet (11.25 and the language tours: 20-40 times a run, 2026-12-30). Rows but none of them a file: Quick Open's
        // "No matching results" for a file written a moment ago, which it never refreshes: after 2 s of that, open it again
        const selected = win.locator('.quick-input-widget .monaco-list-row.focused .label-name');
        const isNow = async locator => (await locator.allInnerTexts().catch(() => [])).some(text => text.trim() === name);
        // one polling loop for both waits below: true once `done` says so, false at the deadline
        const poll = async (done, ms = 15000) => {
            for (const deadline = Date.now() + ms; Date.now() < deadline;) {
                if (await done()) return true;
                await win.waitForTimeout(100);
            }
            return false;
        };
        let found = false, noFile = 0;
        await poll(async () => {
            found = await isNow(selected);
            if (found) return true;
            const rows = await win.locator('.quick-input-widget .monaco-list-row').count().catch(() => 0);
            noFile = rows > 0 && await fileRows.count().catch(() => 0) === 0 ? noFile + 1 : 0;
            return noFile >= 20;
        });
        if (!found) { console.log(`      Ctrl+P did not list ${path} (attempt ${attempt + 1})`); continue; }
        await win.keyboard.press('Enter');
        opened = await poll(() => isNow(activeTab));
        if (!opened) console.log(`      Ctrl+P did not open ${path} (attempt ${attempt + 1})`);
    }
    if (!opened) throw new Error(`Ctrl+P did not open ${path}`);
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
    await win.waitForTimeout(1000); // deliberate: Esc and Cancel write nothing, so there is no state to wait for; no file may change within it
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

/** A copy of this extension whose two assemblies of the server extension (out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll,
 *  out/server-extension/Shinobi.Refactorings.dll) are renamed, for launch(ws, { extensionPath }): the refactorings cannot load. Directories
 *  are linked (a junction on Windows needs no rights), files copied, out/server-extension copied with the assemblies renamed */
export function extensionWithoutRefactorings(ws) {
    const extension = join(ws.work, 'extension');
    const link = (from, to) => statSync(from).isDirectory() ? symlinkSync(from, to, process.platform === 'win32' ? 'junction' : 'dir') : copyFileSync(from, to);
    mkdirSync(join(extension, 'out'), { recursive: true });
    for (const entry of readdirSync(repo)) {
        if (['out', '.git', '.claude'].includes(entry)) continue;
        link(join(repo, entry), join(extension, entry));
    }
    for (const entry of readdirSync(join(repo, 'out'))) {
        if (entry !== 'server-extension') link(join(repo, 'out', entry), join(extension, 'out', entry));
    }
    cpSync(join(repo, 'out/server-extension'), join(extension, 'out/server-extension'), { recursive: true });
    for (const dll of ['out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll', 'out/server-extension/Shinobi.Refactorings.dll']) {
        renameSync(join(extension, dll), join(extension, `${dll}.off`));
    }
    return extension;
}

/** Websites VS Code opens (Report Issue, links) are recorded in its main process instead of starting a browser, on every system:
 *  Electron's shell.openExternal, which VS Code's main process calls for http(s) links, is replaced. `openedUrls(app)` lists them */
export async function recordOpenedUrls(app) {
    await app.evaluate(({ shell }) => {
        globalThis.__shinobiOpened = [];
        shell.openExternal = async url => { globalThis.__shinobiOpened.push(url); };
    });
}

/** The websites VS Code asked to open since recordOpenedUrls */
export const openedUrls = app => app.evaluate(() => globalThis.__shinobiOpened ?? []);

const OURS = /^(Extract superclass|Extract class|Extract members to partial class|Pull members up|Use base type where possible)/;
const SERVER_OWN = /^Extract (interface|base class)\.\.\./;

/** Report Issue... after its start (English or Chinese): replaces the home folder with ~ when it asks, then answers the review message
 *  with Open Issue on GitHub (the report itself is checked by check-report-issue.mjs) */
export async function sendReviewedReport(win) {
    const ask = await modal(win, 30);
    if (ask) await ask.press(ask.buttons.find(label => label.includes('~')) ?? 'Replace with ~');
    const review = await waitForToast(win, /Review the report in the editor|请在编辑器中检查报告/, 30);
    check('Report Issue shows the report to review before it is sent', !!review);
    if (!review) return;
    await review.hover();
    await review.getByRole('button', { name: /^(Open Issue on GitHub|在 GitHub 上打开问题)$/ }).click();
}

/** With an extension of extensionWithoutRefactorings: the first Ctrl+. on a class lists the server's own refactorings and none of ours,
 *  the warning `warning` (a RegExp of its text in the display language) shows once, naming the C# extension and its version, and its
 *  button `report` ("Report Issue" or its translation) opens a new GitHub issue with that version. The URL is taken from VS Code's
 *  question before it opens a website (if it asks: in the page with window.dialogStyle custom) and from shell.openExternal in the main
 *  process (recordOpenedUrls), so no browser starts on any system. `full(version)` gives the whole text expected for the C# extension
 *  and version the warning names; `serverOwn` and `ours` match the server's own entries on a class and ours (default: English). Call
 *  recordOpenedUrls(app) first */
export async function checkUnavailableWarning(app, win, ws, { warning, report, full, serverOwn = SERVER_OWN, ours = OURS }) {
    await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
    // The server's own entries on a class: its Extract interface... and Extract base class... (in the display language: the server's
    // texts are translated too)
    const items = await codeActions(win, serverOwn, 15);
    await win.keyboard.press('Escape');
    const listed = items.some(item => serverOwn.test(item));
    check('Ctrl+. still lists the server\'s own refactorings', listed, JSON.stringify(items));
    if (!listed) await screenshotFailure(win);
    check('and none of ours', !items.some(item => ours.test(item)), JSON.stringify(items));
    // The server refuses to activate a missing assembly (an error of its own, not "No handler found"): the warning shows for that too
    // As a toast or in the notification centre: Ctrl+. is not the only request for code actions, the light bulb of an editor restored at
    // the start asks too, and the warning can come before the check looks. A toast is gone after 12 s (VS Code's timeout for a warning)
    // or when Escape is pressed (notifications.hideToasts); the centre keeps it (check-refactorings-chinese.mjs, run 50423272510)
    const text = await notificationText(win, warning, 20);
    check(`the warning ${warning} shows`, !!text, JSON.stringify(await toasts(win)));
    if (!text) return;
    check('it names the C# extension and its version', /(ms-dotnettools|muhammad-sammy)\.csharp \d+\.\d+/.test(text), text);
    // `full(version)`: the whole text expected for the C# extension and version the toast names
    const installed = /(?:ms-dotnettools|muhammad-sammy)\.csharp \d[\w.-]*/.exec(text)?.[0];
    if (full && installed) check(`its text is "${full(installed)}"`, text.includes(full(installed)), text);
    // more Ctrl+. on another class: no second warning. The toast goes into the notification centre after a while, so the warnings are
    // counted there (it lists the toasts too)
    await cursorOnName(win, ws, 'Zoo.Core/Animals/Cat.cs', 'public class Cat', 'Cat');
    await codeActionsOnce(win);
    await codeActionsOnce(win);
    await win.keyboard.press('Escape');
    await runCommand(win, 'Notifications: Show Notifications');
    const centre = win.locator('.notifications-center .notification-list-item').filter({ hasText: warning });
    await centre.first().waitFor({ timeout: 10000 }).catch(() => {});
    const warnings = (await centre.allInnerTexts().catch(() => [])).map(line => line.replace(/\s+/g, ' ').trim());
    check('the warning shows once', warnings.length === 1, JSON.stringify(warnings));
    if (warnings.length > 0) {
        await centre.first().hover();
        await centre.first().getByRole('button', { name: report }).click();
        // Report Issue... (shinobi.reportIssue): the home folder question (when the report names it), then the review in an editor
        await sendReviewedReport(win);
        // VS Code asks before it opens a website that is not a trusted domain: the question names the address
        const ask = await modal(win, 10);
        const asked = ask ? decodeURIComponent(ask.text) : '';
        if (ask) await ask.press(ask.buttons.find(label => /^(Open|打开)$/.test(label)) ?? 'Open');
        let opened = [];
        for (let i = 0; i < 20 && opened.length === 0; i++) {
            opened = (await openedUrls(app)).map(url => decodeURIComponent(url));
            if (opened.length === 0) await win.waitForTimeout(500); // deliberate: the pause of the polling loop above (up to 10 s for the URL)
        }
        const url = opened.at(-1) ?? '';
        console.log(`      ${ask ? 'VS Code asked before opening it; ' : ''}opened: ${url.slice(0, 160)}`);
        check(`${report} opens a new GitHub issue with the C# extension's version`, /github\.com\/hempe\/vscode-dot-studio\/issues\/new/.test(url) && /csharp \d+\.\d+/.test(url), url || asked);
        if (ask) check('VS Code\'s question before it opens the website names the new issue', /issues\/new/.test(asked), asked);
    }
    await runCommand(win, 'Notifications: Hide Notifications');
}
