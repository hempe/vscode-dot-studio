// The Solution Explorer's tree: its webview frame, rows by name, expanding, waiting until it is quiet.
import { join } from 'node:path';
import { firstLine, shotsDir } from './env.mjs';

/** Shows the Solution Explorer and returns the frame of its webview. */
export async function openSolutionExplorer(win) {
    // The activity bar item toggles the side bar: click it only when it is not open yet
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    if (!await tab.waitFor({ timeout: 15000 }).then(() => true, () => false)) throw new Error(`the Solution Explorer's activity bar item did not show: ${await windowState(win)}`);
    // A fresh profile of Microsoft's VS Code starts with the side bar hidden while the tab still says expanded: look at the side bar too
    const sideBar = win.locator('.part.sidebar');
    const open = async () => (await tab.getAttribute('aria-expanded')) === 'true' && await sideBar.isVisible();
    if (!await open()) await tab.click();
    for (let i = 0; i < 60; i++) {
        if (i % 10 === 9 && !await open()) await tab.click();
        // Every webview's content frame is a fake.html: the Solution Explorer's is the one with rows. Not the first one: a window that
        // reopens with the NuGet manager's editor can list that one first (check-nuget-advisories.mjs on Windows, run 50408482202)
        let frame;
        for (const f of win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await f.locator('[data-vscode-context]').count().catch(() => 0) > 0) { frame = f; break; }
        }
        if (frame) {
            // The problems hint (DiagnosticsHint) of a row with warnings covers the row below while the mouse rests there: clicks go through it
            // (no check uses the hint itself)
            await frame.addStyleTag({ content: '.diagnostics-hint { pointer-events: none !important; }' }).catch(() => {});
            // The mouse stays where it clicked the activity bar item, and the Testing item appears there once the tests load (the item
            // moves down): its hover then stays beside the activity bar and covers the chevrons of the rows at its height (Outer > Inner
            // in check-nested-projects.mjs: on 1.9 the toolbar takes two lines and the rows start 24 px lower). The mouse goes onto the
            // side bar's title, in the workbench: a move into the webview leaves the workbench's mouse on the activity bar (tried: the
            // hover still showed), until the hover is gone
            const title = await win.locator('.part.sidebar .composite.title').first().boundingBox({ timeout: 5000 }).catch(() => null);
            if (title) await win.mouse.move(title.x + title.width / 2, title.y + title.height / 2, { steps: 3 });
            await win.locator('.workbench-hover:visible').first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
            return frame;
        }
        await win.waitForTimeout(500);
    }
    await win.screenshot({ path: join(shotsDir, 'pw-fail.png') });
    throw new Error('the Solution Explorer did not show any rows');
}

/**
 * What a window shows when an expected part is missing: the windows, the activity bar's items, an open dialog, and a screenshot
 * (each step at most 10 s: a window that does not answer is said as such)
 */
async function windowState(win) {
    const within = (promise, what) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(`(${what}: no answer in 10 s)`), 10000))])
        .catch(error => `(${what}: ${firstLine(error)})`);
    const titles = await within(Promise.all(win.context().pages().map(async page => `${page === win ? 'this: ' : ''}${JSON.stringify(await page.title())}`)), 'titles');
    const workbench = await within(win.locator('.monaco-workbench').count(), 'workbench');
    const items = await within(win.locator('.activitybar [role=tab] a').evaluateAll(links => links.map(link => link.getAttribute('aria-label'))), 'activity bar');
    const dialog = await within(win.locator('.monaco-dialog-box, .dialog-shadow').allInnerTexts(), 'dialog');
    const shot = join(shotsDir, `pw-fail-window-${Date.now()}.png`);
    const saved = await within(win.screenshot({ path: shot, timeout: 10000 }).then(() => shot), 'screenshot');
    return `windows ${JSON.stringify(titles)}; .monaco-workbench ${workbench}; activity bar ${JSON.stringify(items)}; dialog ${JSON.stringify(dialog)}; screenshot ${saved}`;
}

/** The rows of the tree as { name, depth }, from the DOM. */
export async function rows(frame) {
    return frame.locator('[data-vscode-context]').evaluateAll(list => list.map(e => ({
        name: e.textContent.trim(),
        depth: Math.round(parseFloat(getComputedStyle(e).paddingLeft) || parseFloat(e.style.paddingLeft) || 0),
        html: e.outerHTML.slice(0, 200),
    })));
}

/** Focus the first row and expand the whole tree with the keyboard: Right, Down for every row. */
export async function expandAll(win, frame, steps = 120) {
    await frame.locator('[data-vscode-context]').first().click();
    for (let i = 0; i < steps; i++) { await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowDown'); }
    await win.waitForTimeout(1000);
}

// A name ending in * matches the start of the row's text (a package row carries its version)
export const rowByName = (frame, name) => frame.locator('.tree-node').filter({ has: frame.locator(name.endsWith('*') ? `xpath=.//*[starts-with(normalize-space(.), "${name.slice(0, -1)}")]` : `xpath=.//*[normalize-space(.)="${name}"]`) }).first();

/** The problems hint (DiagnosticsHint) covers the row below its row and stays while the mouse is on it: the mouse goes away until it closes */
export async function closeHint(win, frame) {
    const hint = frame.locator('.diagnostics-hint');
    if (!await hint.isVisible().catch(() => false)) return;
    await mouseOffTree(win, frame);
    await hint.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}

/** Moves the mouse onto the view's top edge (its toolbar), inside the webview: Playwright's mouse jumping out of the webview never reaches the
 *  webview's process, so the row gets no mouseleave (a real pointer does: tried with xdotool in Xvfb, 2026-11-26) */
export async function mouseOffTree(win, frame) {
    const box = await (await frame.frameElement()).boundingBox();
    if (box) await win.mouse.move(box.x + box.width - 4, box.y + 2, { steps: 5 }); else await win.mouse.move(1, 1);
}

/** Expands the rows on a path of names from the top (each name is searched among the visible rows; a collapsed one is opened with Right). */
export async function expandPath(win, frame, names) {
    // The tree can be rebuilt right after a row opened (a project finished loading, a slow machine): then it is opened again
    for (let attempt = 1; ; attempt++) {
        await expandPathOnce(win, frame, names);
        await settle(win, frame, 1000, 10000);
        const closed = [];
        for (const name of names) {
            const icon = rowByName(frame, name).locator('.expand-icon').first();
            if (await icon.evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false)) closed.push(name);
        }
        if (closed.length === 0 || attempt >= 3) return;
    }
}

async function expandPathOnce(win, frame, names) {
    for (const name of names) {
        const row = rowByName(frame, name);
        await row.waitFor({ timeout: 30000 });
        // A row that is open already is left alone (a click on a selected row can toggle it)
        const collapsed = () => row.locator('.expand-icon').first().evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false);
        if (!await collapsed()) continue;
        // The tree is rebuilt now and then (a setting, a file change): a click on a row that went away is tried again
        for (let attempt = 1; ; attempt++) {
            await closeHint(win, frame);
            try { await row.click({ timeout: 4000 }); break; } catch (e) { if (attempt >= 5) throw e; await win.waitForTimeout(1000); }
        }
        // The mouse left on a row with problems opens its hint (DiagnosticsHint) after 0.3 s, over the row below
        await mouseOffTree(win, frame);
        if (await collapsed()) { await win.keyboard.press('ArrowRight'); await win.waitForTimeout(600); }
        // A file with nested files opens in an editor on a click, which takes the keys: its chevron opens it
        if (await collapsed()) { await row.locator('.expand-icon').first().click(); await win.waitForTimeout(600); }
    }
}

/** { depth, expandable } of the visible row with this name, or null. */
export async function rowInfo(frame, name) {
    const row = rowByName(frame, name);
    if (await row.count() === 0) return null;
    // The row can go between the count and the evaluate (the tree is rebuilt after a file change): that is no row, not a 30 s wait
    // for one (check-exclude-include.mjs on windows-latest in run 50151694687, while it waited for A.cs to leave the tree)
    return row.evaluate(e => ({
        depth: parseFloat(getComputedStyle(e).paddingLeft) || 0,
        expandable: (e.querySelector('.expand-icon')?.style.visibility ?? '') !== 'hidden' && !!e.querySelector('.expand-icon'),
    }), undefined, { timeout: 2000 }).catch(() => null);
}

/** Waits until the rows have not changed for a while (the tree is rebuilt after a setting or a file change). */
export async function settle(win, frame, quietMs = 2000, timeout = 30000) {
    const snap = () => frame.locator('.tree-node').allTextContents().then(t => t.join('|'), () => '');
    let last = await snap(), since = Date.now();
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        await win.waitForTimeout(300);
        const now = await snap();
        if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= quietMs) return;
    }
}

/** Closes and opens a row again (its children are read anew). */
export async function reopen(win, frame, name) {
    const row = rowByName(frame, name);
    await row.click();
    await win.keyboard.press('ArrowLeft'); await win.waitForTimeout(400);
    await win.keyboard.press('ArrowRight'); await win.waitForTimeout(800);
}

/** The rows with this name, in tree order, each with its indentation (to tell apart rows of the same name) */
export async function rowsNamed(frame, name) {
    const all = frame.locator('.tree-node').filter({ has: frame.locator(`xpath=.//*[normalize-space(.)="${name}"]`) });
    // read in one go: a row that goes away between counting and reading (the tree is rebuilt) made the read wait 30 s and fail
    const depths = await all.evaluateAll(rows => rows.map(e => parseFloat(getComputedStyle(e).paddingLeft) || 0));
    return depths.map((depth, i) => ({ locator: all.nth(i), depth }));
}
