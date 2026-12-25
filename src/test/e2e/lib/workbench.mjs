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

/** Runs a command from the palette by its title (typed, then the first match) */
export async function runCommand(win, title) {
    // A key pressed while a webview takes the focus (a view just shown, check-walkthrough.mjs's Solution Explorer step) can get lost: press
    // again when the palette did not open (a second press on an open palette keeps it open)
    const palette = win.locator('.quick-input-widget');
    for (let attempt = 0; attempt < 3; attempt++) {
        await win.keyboard.press('Control+Shift+p');
        if (await palette.waitFor({ state: 'visible', timeout: attempt < 2 ? 3000 : 8000 }).then(() => true, () => false)) break;
    }
    // A palette still on its way after the third press (Windows CI during a build: it showed after the 14 s, check-vscodium in run
    // 51750909277): wait for it before typing
    await palette.waitFor({ state: 'visible', timeout: 15000 });
    // The mouse off the palette: resting on a row, it shows that row's hover, which covers the row below and takes the click
    await win.mouse.move(1, 1);
    await win.keyboard.type(title);
    await win.waitForTimeout(900);
    // Enter runs the focused row: wait until that is the command of this title (Microsoft's VS Code had "Debug: Select and Start Debugging"
    // focused for "Debug: Start Debugging" and opened its picker instead); a title that is no row's whole label keeps the first row
    const focused = win.locator('.quick-input-list .monaco-list-row.focused .label-name').first();
    const label = new RegExp(`^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
    for (let i = 0; i < 8 && (await focused.textContent({ timeout: 500 }).catch(() => ''))?.trim() !== title; i++) {
        const row = win.locator('.quick-input-list .monaco-list-row').filter({ has: win.locator('.label-name', { hasText: label }) }).first();
        if (await row.count()) { await row.click(); return; }
        await win.waitForTimeout(250);
    }
    await win.keyboard.press('Enter');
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
        await win.keyboard.type(name);
        await until(async () => (await widget.locator('.quick-input-list .monaco-list-row .label-name').allTextContents()).some(label => label.trim() === name), 10);
        await win.keyboard.press('Enter');
        if (await until(active, 15)) return true;
    }
    return false;
}

/** The open quick pick (also input boxes and the simple file dialog), or undefined after the wait */
export async function quickInput(win, seconds = 15) {
    const widget = win.locator('.quick-input-widget');
    for (let i = 0; i < seconds * 4; i++) {
        if (await widget.isVisible().catch(() => false)) return widget;
        await win.waitForTimeout(250);
    }
    return undefined;
}

/** The rows the open quick pick shows (label with description) */
export async function quickItems(win) {
    const widget = await quickInput(win);
    if (!widget) return [];
    await win.waitForTimeout(300);
    // label, description and detail with spaces between them
    return widget.locator('.quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => ['.label-name', '.label-description', '.quick-input-list-label-meta, .quick-input-list-detail']
        .map(selector => row.querySelector(selector)?.textContent?.trim() ?? '').filter(Boolean).join(' ') || row.textContent.trim()));
}

/** Picks the quick pick row whose text ("label description detail", as quickItems gives it) matches, waiting for it; clicked */
export async function pickQuick(win, pattern, seconds = 15) {
    const widget = await quickInput(win, seconds);
    if (!widget) throw new Error(`no quick pick to pick ${pattern}`);
    for (let i = 0; i < seconds * 4; i++) {
        const items = await quickItems(win);
        const index = items.findIndex(item => pattern.test(item));
        if (index >= 0) {
            await widget.locator('.quick-input-list .monaco-list-row').nth(index).click();
            return;
        }
        await win.waitForTimeout(250);
    }
    throw new Error(`no quick pick row matches ${pattern}: ${JSON.stringify(await quickItems(win))}`);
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
    for (let i = 0; i < seconds * 4 && !(await quickItems(win)).includes('..'); i++) await win.waitForTimeout(250);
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

/** Closes every notification toast */
export async function clearToasts(win) {
    await win.keyboard.press('Escape');
    for (const close of await win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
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
