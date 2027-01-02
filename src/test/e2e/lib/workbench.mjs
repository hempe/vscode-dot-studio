// The workbench around the tree: the command palette and Quick Open, quick picks and input boxes, the simple file dialog,
// notifications, modal dialogs, editor tabs, webview frames.

/** The frame (webview) whose text matches, waiting for it. */
export async function findFrame(win, pattern, seconds = 60) {
    for (let i = 0; i < seconds * 2; i++) {
        for (const f of win.frames()) {
            if (!f.url().includes('fake.html')) continue; // the webviews' content frames, not the workbench
            const text = await f.locator('body').innerText({ timeout: 1000 }).catch(() => '');
            if (pattern.test(text)) return f;
        }
        await win.waitForTimeout(500);
    }
    return undefined;
}

/** Closes the active editor with its tab's close button. Not Ctrl+W: pressed while the focus is in a webview (a form, the NuGet manager),
 *  the webview went away between key down and key up and Playwright's keyboard.press never returned (CI run 50547029995, 2026-12-19) */
export async function closeActiveEditor(win) {
    // Microsoft's VS Code 1.151 opens some editors (Running Extensions) as a modal overlay without a tab in the editor area: its own
    // close button is the last action of its header (CI run 50665457006, check-activation)
    const modal = win.locator('.modal-editor-part').first();
    if (await modal.isVisible().catch(() => false)) {
        await modal.locator('.modal-editor-header .action-label.codicon-close, .modal-editor-header .codicon-close').last().click();
        await modal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        await win.waitForTimeout(300);
        return;
    }
    const tab = win.locator('.editor-group-container.active .tabs-container .tab.active').first();
    if (!await tab.count()) return;
    await tab.hover();
    await tab.locator('.tab-actions .action-label').first().click();
    await win.waitForTimeout(300);
}

/** Whether a webview (a Properties tab, the NuGet manager, the Solution Explorer: an iframe) holds the focus */
export const focusInWebview = win => win.evaluate(() => {
    const active = document.activeElement;
    return active?.tagName === 'IFRAME' || !!active?.closest('.webview');
}).catch(() => false);

/**
 * The keyboard focus out of a webview, back to the workbench, with a real click on an empty spot of the status bar (else of the side
 * bar's title, else of the title bar's menu row). Not element.focus(): on Windows the webview's frame (a frame of its own process) keeps
 * the keyboard after a focus() in the workbench, so Ctrl+Shift+P and Ctrl+P went to the Properties page and never opened the palette
 * (CI 51767174280, chain 5.6-5.10 and 5.22). True when it clicked.
 */
export async function freeFocus(win) {
    const spot = await win.evaluate(() => {
        const free = (part, avoid) => {
            const box = part?.getBoundingClientRect();
            if (!box || box.width < 20 || box.height < 4) return undefined;
            const taken = [...part.querySelectorAll(avoid)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0);
            const y = box.top + box.height / 2;
            const middle = box.left + box.width / 2;
            for (let d = 0; d < box.width / 2 - 4; d += 8) {
                for (const x of [middle - d, middle + d]) if (!taken.some(r => x >= r.left - 2 && x <= r.right + 2)) return { x, y };
            }
            return undefined;
        };
        return free(document.querySelector('.part.statusbar'), '.statusbar-item')
            ?? free(document.querySelector('.part.sidebar .composite.title'), '.title-actions, .action-item')
            ?? free(document.querySelector('.part.titlebar'), '.menubar, .command-center, .action-item, .window-controls-container, .titlebar-left > *');
    }).catch(() => undefined);
    if (!spot) return false;
    await win.mouse.click(spot.x, spot.y);
    return true;
}

/**
 * Opens the command palette (`Control+Shift+p`) or Quick Open (`Control+p`) and returns its widget, with the focus in its input. A
 * webview's focus freed first (freeFocus); when the key still opens nothing, once more after freeFocus, then the title bar's command
 * center (a click opens Quick Open; '>' makes it the palette). No extra work when the workbench has the focus and the key opens it.
 */
export async function openQuickInput(win, key = 'Control+Shift+p') {
    const widget = win.locator('.quick-input-widget');
    const input = widget.locator('.quick-input-box input').first();
    const shown = seconds => widget.waitFor({ state: 'visible', timeout: seconds * 1000 }).then(() => true, () => false);
    const trapped = await focusInWebview(win);
    if (trapped) await freeFocus(win);
    let how = 'key';
    await win.keyboard.press(key);
    if (!await shown(trapped ? 3 : 5)) {
        how = 'key after freeing the focus';
        await win.keyboard.press('Escape');
        await freeFocus(win);
        await win.keyboard.press(key);
        if (!await shown(3)) {
            how = 'the command center';
            const center = win.locator('.part.titlebar .command-center .action-item, .part.titlebar .command-center').first();
            await center.click({ timeout: 5000 });
            if (!await shown(4)) throw new Error(`${key} opened no quick input (the focus in ${await win.evaluate(() => document.activeElement?.className || document.activeElement?.tagName).catch(() => '?')})`);
            // the command center opens Quick Open: '>' makes it the palette
            if (/shift/i.test(key)) await input.fill('>');
        }
    }
    // the input really has the keyboard (on Windows the workbench focusing it did not take the keys from a webview's frame): a click into it
    if (trapped || how !== 'key') {
        await input.click({ timeout: 5000 }).catch(() => {});
        // the pointer off the input: it lies over the command center, whose hover ("Search <folder>") shows once the quick input closes
        // and covers the editor tabs below it (CI 51841314562, 5.22: the click on a tab timed out under it)
        await win.mouse.move(1, 1);
        console.log(`      ${key}: the focus was in a webview; opened by ${how}`);
    }
    return widget;
}

/**
 * Runs a command from the palette by its title (typed, then the first match). When the palette closes before the command ran (a
 * webview that finished loading took the focus: Linux CI 51841314562, 3.51, right after 3.50 opened the Configuration Manager; the row
 * was there, then its click waited 30 s for it), the palette is opened again, up to `attempts` times.
 */
/**
 * Puts text into the open quick input's own box, in one input event, after its prefix ('>' of the palette): never into what has the
 * keyboard. Typed at the keyboard, a quick input that closed meanwhile (a webview took the focus) left the text in the editor (Windows
 * CI 53151807555, check-file-based-app: "View: Focus Active Editor Group" in hello.cs, which then did not build). Whether it went in.
 */
export async function typeIntoQuickInput(win, text) {
    const input = win.locator('.quick-input-widget .quick-input-box input').first();
    return input.inputValue({ timeout: 1000 })
        .then(value => input.fill(`${value.startsWith('>') ? '>' : ''}${text}`, { timeout: 3000 }))
        .then(() => true, () => false);
}

export async function runCommand(win, title, attempts = 3) {
    const widget = win.locator('.quick-input-widget');
    const open = () => widget.isVisible().catch(() => false);
    const focusedRow = win.locator('.quick-input-list .monaco-list-row.focused').first();
    // A row's titles: its label, and in a VS Code in another language the English original below it (the meta label's aria-label). The
    // English title alone never matched there: each call waited out both loops (S-chinese, S-german...: 50 ms x 522 in a run, 2026-12-30)
    // and then pressed Enter on the first row, which the English words had matched ("Alle Editoren in der Gruppe schließen" for
    // "View: Close All Editors")
    const titles = row => row.evaluate(e => [
        e.querySelector('.label-name')?.textContent ?? '',
        e.querySelector('.quick-input-list-label-meta .monaco-icon-label')?.getAttribute('aria-label') ?? '',
    ].map(t => t.trim()), undefined, { timeout: 500 }).catch(() => []);
    const isTitle = async row => (await titles(row)).includes(title);
    const matchingRow = async () => {
        const rows = win.locator('.quick-input-list .monaco-list-row');
        for (let i = 0, n = await rows.count().catch(() => 0); i < n; i++) if (await isTitle(rows.nth(i))) return rows.nth(i);
        return undefined;
    };
    for (let attempt = 1; ; attempt++) {
        await openQuickInput(win, 'Control+Shift+p');
        // The mouse off the palette: resting on a row, it shows that row's hover, which covers the row below and takes the click
        await win.mouse.move(1, 1);
        // one input event, not a key per character (the palette filtered again on each, which was slow to watch on long titles), into the
        // palette's own box (typeIntoQuickInput)
        if (!await typeIntoQuickInput(win, title) || !await open()) {
            if (attempt >= attempts) throw new Error(`the command palette closed before "${title}" was typed (${attempts} tries)`);
            console.log(`      runCommand "${title}": the palette closed before the title was typed; once more`);
            if (await open()) await win.keyboard.press('Escape');
            continue;
        }
        // the list filters to the title: until its row is the focused one, at most 900 ms (the fixed 900 ms took 20-30 s of a lane)
        for (let i = 0; i < 18 && !await isTitle(focusedRow); i++) await win.waitForTimeout(50);
        // Enter runs the focused row: wait until that is the command of this title (Microsoft's VS Code had "Debug: Select and Start Debugging"
        // focused for "Debug: Start Debugging" and opened its picker instead); a title that is no row's whole label keeps the first row
        let ran = false;
        for (let i = 0; i < 8 && await open() && !await isTitle(focusedRow); i++) {
            const row = await matchingRow();
            if (row) { ran = await row.click({ timeout: 3000 }).then(() => true, () => false); break; }
            await win.waitForTimeout(250);
        }
        if (ran) return;
        if (await open() && await isTitle(focusedRow)) { await win.keyboard.press('Enter'); return; }
        // the first row for a title that is no row's whole label (as before), unless the palette is gone or its row could not be clicked
        if (await open() && !await matchingRow()) {
            await win.keyboard.press('Enter');
            return;
        }
        if (attempt >= attempts) throw new Error(`the command palette closed before "${title}" ran (${attempts} tries)`);
        console.log(`      runCommand "${title}": the palette closed before the command ran; once more`);
        if (await open()) await win.keyboard.press('Escape');
    }
}

/** Opens a file of the workspace by its name with Quick Open (Ctrl+P) and waits until its tab is the active one; true when it did.
 *  Tried again up to three times: right after the start the file search can have no row yet and Enter opened nothing (Linux 2026-12-25),
 *  and Ctrl+P pressed while a webview had the focus could get lost (Windows CI run 51772376010, check-nuget-in-project-files: no editor). */
export async function openFileByName(win, name, attempts = 3) {
    const until = async (fn, seconds) => {
        for (let i = 0; i < seconds * 4; i++) {
            if (await Promise.resolve().then(fn).catch(() => false)) return true;
            await win.waitForTimeout(250);
        }
        return false;
    };
    const active = async () => (await win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }))?.trim() === name;
    const widget = win.locator('.quick-input-widget');
    for (let attempt = 0; attempt < attempts; attempt++) {
        // Again: the focus out of a webview first (the Solution Explorer's took it after a settings change, and Ctrl+P never opened
        // Quick Open, Linux 2026-12-25): a click on the editor area
        if (attempt > 0) await win.locator('.part.editor').first().click({ position: { x: 5, y: 5 }, timeout: 3000 }).catch(() => {});
        await win.keyboard.press('Escape');
        await win.keyboard.press('Control+p');
        if (!await widget.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) continue;
        await win.mouse.move(1, 1);
        if (!await typeIntoQuickInput(win, name)) continue;
        await until(async () => (await widget.locator('.quick-input-list .monaco-list-row .label-name').allTextContents()).some(label => label.trim() === name), 10);
        await win.keyboard.press('Enter');
        if (await until(active, 15)) return true;
    }
    return false;
}

/**
 * Go to Line (Ctrl+G) in the active editor; true when the cursor is at the line (the status bar's "Ln"). Waits for the input box before
 * typing the number: typed before it opened, the digits go into the file (and F5, which saves before it builds, builds the broken file)
 */
export async function goToLine(win, line, seconds = 10) {
    const widget = win.locator('.quick-input-widget');
    // the status bar's "Ln 11, Col 1" (the cursor's line) once the editor went there
    const there = win.locator('.statusbar-item', { hasText: new RegExp(`^\\s*Ln ${line},`) });
    for (let attempt = 0; attempt < 2; attempt++) {
        await win.keyboard.press('Control+g');
        if (!await widget.waitFor({ state: 'visible', timeout: seconds * 1000 }).then(() => true, () => false)) continue;
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        if (await there.first().waitFor({ state: 'visible', timeout: seconds * 1000 }).then(() => true, () => false)) return true;
    }
    return false;
}

/** The open quick pick (also input boxes and the simple file dialog), or undefined after the wait (`seconds` 0: looked at once) */
export async function quickInput(win, seconds = 15) {
    const widget = win.locator('.quick-input-widget');
    for (let i = 0; ; i++) {
        if (await widget.isVisible().catch(() => false)) return widget;
        if (i >= seconds * 4) return undefined;
        await win.waitForTimeout(250);
    }
}

/** The rows the open quick pick shows (label with description), [] when none opens within `seconds`. Whether a pick is open NOW (a
 *  "nothing asks" check, a failure's detail): `seconds` 0; the default 15 s wait made each such check 15 s long (S-find: 160 s a run) */
export async function quickItems(win, seconds = 15) {
    const widget = await quickInput(win, seconds);
    if (!widget) return [];
    await win.waitForTimeout(300);
    // label, description and detail with spaces between them
    return widget.locator('.quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => ['.label-name', '.label-description', '.quick-input-list-label-meta, .quick-input-list-detail']
        .map(selector => row.querySelector(selector)?.textContent?.trim() ?? '').filter(Boolean).join(' ') || row.textContent.trim()));
}

/** Picks the quick pick row whose text ("label description detail", as quickItems gives it) matches, waiting for it, at most `seconds` in
 *  all; clicked. A click that does not land within 5 s (the list re-rendered, a hover over the row) is tried again with the rows as they
 *  are then. A quick pick that closed meanwhile (a webview took the focus: Linux CI 51841314562, S-microsoft-csharp.4 waited 30 s on a
 *  hidden row) and does not open again within 2 s (the next pick of a command replacing this one) throws, so the caller can open it again:
 *  the rows were read with quickItems' own wait of 15 s for a pick to open, each turn, and S-editorconfig.1 sat 118 s on a Quick Open
 *  closed by the Solution Explorer's start (Linux CI 53180295297) until its budget ran out, instead of quickOpen's next try */
export async function pickQuick(win, pattern, seconds = 15) {
    const widget = await quickInput(win, seconds);
    if (!widget) throw new Error(`no quick pick to pick ${pattern}`);
    const deadline = Date.now() + seconds * 1000;
    let items = [];
    for (;;) {
        if (!await quickInput(win, 2)) throw new Error(`the quick pick closed before ${pattern} was picked`);
        items = await quickItems(win, 0);
        const index = items.findIndex(item => pattern.test(item));
        if (index >= 0) {
            const clicked = await widget.locator('.quick-input-list .monaco-list-row').nth(index).click({ timeout: 5000 }).then(() => true, () => false);
            if (clicked) return;
            await win.mouse.move(1, 1);
        }
        if (Date.now() >= deadline) break;
        if (index < 0) await win.waitForTimeout(250);
    }
    throw new Error(`no quick pick row matches ${pattern}: ${JSON.stringify(items)}`);
}

/** Types into the open quick input (input box, file dialog) and presses Enter */
export async function answerInput(win, text, seconds = 15) {
    const widget = await quickInput(win, seconds);
    if (!widget) throw new Error(`no input box for ${text}`);
    const box = widget.locator('.quick-input-box input');
    await box.fill(text);
    await win.waitForTimeout(400);
    await box.press('Enter');
}

/** Answers an input box that follows a quick pick: waits until the pick has gone (no rows), or the text goes into the pick */
export async function answerInputBox(win, text, seconds = 15) {
    const rows = win.locator('.quick-input-widget .quick-input-list .monaco-list-row:visible');
    for (let i = 0; i < seconds * 4 && await rows.count() > 0; i++) await win.waitForTimeout(250);
    await answerInput(win, text);
}

/** Waits until the open input box shows a prompt that matches: the next input box reuses the widget, so text typed before it came went
 *  into the one just answered and the next one kept its default value */
export async function waitForInputPrompt(win, pattern, seconds = 15) {
    const widget = win.locator('.quick-input-widget');
    for (let i = 0; i < seconds * 4; i++) {
        if (await widget.isVisible().catch(() => false) && pattern.test(await widget.innerText({ timeout: 1000 }).catch(() => ''))) return true;
        await win.waitForTimeout(250);
    }
    return false;
}

/** Answers the simple open dialog (files.simpleDialog.enable) with a path; waits for the dialog first (its ".." row), or the path goes into
 *  the quick pick before it and the dialog then opens on its folder */
export async function answerFileDialog(win, file, seconds = 15) {
    // looked at once each turn (quickItems' default waits 15 s for a pick to open: the loop ran up to 15 s x 4 x seconds)
    for (let i = 0; i < seconds * 4 && !(await quickItems(win, 0)).includes('..'); i++) await win.waitForTimeout(250);
    await answerInput(win, file);
}

/** The text of the visible notification toasts */
export async function toasts(win) {
    return (await win.locator('.notification-toast').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
}

/** Waits for a notification whose text matches; returns its locator (or undefined) */
export async function waitForToast(win, pattern, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        const toast = win.locator('.notification-toast').filter({ hasText: pattern }).first();
        if (await toast.count()) return toast;
        await win.waitForTimeout(500);
    }
    return undefined;
}

/** Waits for a notification whose text matches: its toast, or its row in the notification center, where a toast goes when it hides
 *  (an information toast after some seconds) or when more than three come at once (a cold start: the C# extension's own messages).
 *  The center is looked at every 10 s and at the end, and closed again when the notification is not there. Returns the toast or row (its
 *  buttons are `.monaco-button` in both), or undefined. */
export async function waitForNotification(win, pattern, seconds = 60) {
    const deadline = Date.now() + seconds * 1000;
    let nextCenter = Date.now() + 10000;
    for (;;) {
        const toast = win.locator('.notification-toast').filter({ hasText: pattern }).first();
        if (await toast.count()) return toast;
        const last = Date.now() >= deadline;
        if (last || Date.now() >= nextCenter) {
            nextCenter = Date.now() + 10000;
            await runCommand(win, 'Notifications: Show Notifications');
            const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
            if (await item.waitFor({ timeout: 2000 }).then(() => true, () => false)) return item;
            await runCommand(win, 'Notifications: Hide Notifications').catch(() => win.keyboard.press('Escape'));
        }
        if (last) return undefined;
        await win.waitForTimeout(500);
    }
}

/**
 * Closes every notification toast: while one is there, its close button with a short click, up to `seconds`. A toast that goes away
 * on its own between the look and the click costs that click's 1 s, not the 30 s action timeout (step 4.60 waited 30 s, 2026-12-30)
 */
export async function clearToasts(win, seconds = 5) {
    await win.keyboard.press('Escape');
    const close = win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').first();
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline && await close.isVisible().catch(() => false)) {
        await close.click({ timeout: 1000 }).catch(() => {});
    }
}

/** The open modal dialog (window.dialogStyle custom): its message and a function to press one of its buttons */
export async function modal(win, seconds = 15) {
    const box = win.locator('.monaco-dialog-box');
    for (let i = 0; i < seconds * 4; i++) {
        const shown = await box.isVisible().catch(() => false) ? await box.innerText({ timeout: 1000 }).catch(() => undefined) : undefined;
        if (shown !== undefined) { // undefined: no dialog, or it closed between the two calls (the next round looks again)
            const text = shown.replace(/\s+/g, ' ').trim();
            const buttons = (await box.locator('.dialog-buttons-row .monaco-button').allInnerTexts().catch(() => [])).map(label => label.trim()).filter(Boolean);
            return { text, buttons, press: async label => { await box.getByRole('button', { name: label, exact: true }).click(); await win.waitForTimeout(500); } };
        }
        await win.waitForTimeout(250);
    }
    return undefined;
}

/** The titles of the open editor tabs */
export async function editorTabs(win) {
    return (await win.locator('.tabs-container .tab .label-name').allTextContents()).map(t => t.trim());
}
