// #166, docs/solution-explorer.md "Recent Projects and Solutions": Visual Studio's File > Recent Projects and Solutions
// - opening a solution puts it on the list (global state: every window's), newest first, with its folder
// - picking one in another folder reopens the window on that folder (same window) with that solution in the Solution Explorer
// - the toolbar's ... menu has the command; the x button takes an entry off the list
// - Pin to Top: a pinned entry is listed first (also after a newer one), kept for the next time; the window button opens an entry in a new
//   window and this one stays on its folder
// - a folder without a solution lists the entries in the Solution Explorer's empty state, the pinned one first with its pin pressed;
//   Ctrl+click opens one in a new window, one click opens one in this window
// - an entry whose file is gone asks; Remove from List takes it off; an empty list says so
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, launch, openSolutionExplorer, check, part, runCommand, quickItems, quickInput, modal, findFrame, waitForToast,
    screenshotFailure,
} from './lib.mjs';

const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await new Promise(r => setTimeout(r, 250)); } return false; };

// One profile for every start: the list lives in the profile's global state
const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
// A window of an earlier start must not come back: each start opens the folder it is given
const userSettings = { 'window.restoreWindows': 'none' };

/** A folder `name` with a solution `name.slnx` (one solution folder, no projects: nothing to evaluate) */
function solutionFolder(name) {
    const folder = join(work, name);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${name}.slnx`);
    writeFileSync(file, '<Solution>\n  <Folder Name="/src/" />\n</Solution>\n');
    return { folder, file };
}

const alpha = solutionFolder('Alpha');
const beta = solutionFolder('Beta');
const empty = join(work, 'Empty');
mkdirSync(empty, { recursive: true });

const rootName = async tree => (await tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
const windowTitle = win => win.title().catch(() => '');
/** The window whose title names the folder (the same window after its reload), or undefined after the wait */
async function windowOn(app, folderName, seconds = 60) {
    let found;
    await until(async () => {
        for (const page of app.windows()) if (new RegExp(`\\b${folderName}\\b`).test(await windowTitle(page))) { found = page; return true; }
        return false;
    }, seconds);
    return found;
}
/** Starts VS Code on a folder and waits until the Solution Explorer shows `solution` */
async function start(folder, solution) {
    const started = await launch({ work, folder }, { userSettings });
    if (solution) {
        const tree = await openSolutionExplorer(started.win);
        check(`${solution} opens in the Solution Explorer`, await until(async () => await rootName(tree) === solution, 60), await rootName(tree));
    }
    return started;
}
const recentTitle = '.NET: Recent Projects and Solutions...';
/**
 * Runs Recent Projects and Solutions... and returns the list's rows once they are its own: right after Enter the palette can still show
 * its command rows (Windows CI read ".NET: Recent Projects and Solutions..." as the list, run 51767686614)
 */
async function openRecentList(win) {
    await runCommand(win, recentTitle);
    let items = [];
    await until(async () => { items = await quickItems(win); return items.length > 0 && !items.some(item => item.startsWith('.NET: ')); }, 15);
    return items;
}

await part('opening solutions fills the list; picking one in another folder opens it there', async () => {
    const first = await start(alpha.folder, 'Alpha');
    await first.app.close();
    const { app, win } = await start(beta.folder, 'Beta');
    try {
        const items = await openRecentList(win);
        check('the list: Beta (opened last) first, then Alpha, each with its folder',
            items.length === 2 && items[0].startsWith('Beta.slnx') && items[0].includes(beta.folder) && items[1].startsWith('Alpha.slnx') && items[1].includes(alpha.folder),
            JSON.stringify(items));
        const widget = await quickInput(win);
        await widget.locator('.quick-input-list .monaco-list-row').nth(1).click();
        const reopened = await windowOn(app, 'Alpha');
        check('picking Alpha reopens the window on its folder', !!reopened, JSON.stringify(await Promise.all(app.windows().map(windowTitle))));
        if (!reopened) return;
        check('in the same window', app.windows().length === 1);
        const tree = await openSolutionExplorer(reopened);
        check('with Alpha in the Solution Explorer', await until(async () => await rootName(tree) === 'Alpha', 60), await rootName(tree));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part("the toolbar's ... menu; the x button takes an entry off", async () => {
    const { app, win } = await start(alpha.folder, 'Alpha');
    try {
        const tree = await openSolutionExplorer(win);
        await tree.getByRole('button', { name: 'More', exact: true }).click();
        const entry = tree.getByRole('menuitem', { name: 'Recent Projects and Solutions...' });
        check("the toolbar's ... menu has Recent Projects and Solutions...", await entry.waitFor({ timeout: 8000 }).then(() => true, () => false));
        await entry.click();
        const items = await quickItems(win);
        check('it opens the list: Alpha (open now, opened last) first', items[0]?.startsWith('Alpha.slnx') && items[1]?.startsWith('Beta.slnx'), JSON.stringify(items));
        const widget = await quickInput(win);
        const betaRow = widget.locator('.quick-input-list .monaco-list-row').nth(1);
        await betaRow.hover();
        await betaRow.locator('.action-label.codicon-close').click();
        check('the x button takes Beta off the open list', await until(async () => (await quickItems(win)).length === 1, 10), JSON.stringify(await quickItems(win)));
        await win.keyboard.press('Escape');
        const again = await openRecentList(win);
        check('and it stays off', again.length === 1 && again[0].startsWith('Alpha.slnx'), JSON.stringify(again));
        await win.keyboard.press('Escape');
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

/** The row of the open list whose text starts with `name` */
const listRow = async (win, name) => {
    const widget = await quickInput(win);
    const index = (await quickItems(win)).findIndex(item => item.startsWith(name));
    return index < 0 ? undefined : widget.locator('.quick-input-list .monaco-list-row').nth(index);
};

await part('Pin to Top keeps an entry first; the window button opens one in a new window', async () => {
    const { app, win } = await start(beta.folder, 'Beta');
    try {
        const before = await openRecentList(win);
        check('Beta (opened last) is first before pinning', before[0]?.startsWith('Beta.slnx') && before[1]?.startsWith('Alpha.slnx'), JSON.stringify(before));
        const alphaRow = await listRow(win, 'Alpha.slnx');
        await alphaRow?.hover();
        await alphaRow?.locator('.action-label.codicon-pin').click();
        check('pinned, Alpha comes first', await until(async () => (await quickItems(win))[0]?.startsWith('Alpha.slnx'), 10), JSON.stringify(await quickItems(win)));
        const pinnedRow = await listRow(win, 'Alpha.slnx');
        await pinnedRow?.hover();
        check('and its button says Unpin', await pinnedRow?.locator('.action-label.codicon-pinned').count() > 0);
        await win.keyboard.press('Escape');
        const again = await openRecentList(win);
        check('the next time Alpha is still first', again[0]?.startsWith('Alpha.slnx') && again.some(item => item.startsWith('Beta.slnx')), JSON.stringify(again));
        const row = await listRow(win, 'Alpha.slnx');
        await row?.hover();
        await row?.locator('.action-label.codicon-empty-window').click();
        const opened = await until(() => app.windows().length === 2, 60);
        const alphaWindow = opened ? await windowOn(app, 'Alpha') : undefined;
        check('Open in New Window: a second window on Alpha', !!alphaWindow && alphaWindow !== win, JSON.stringify(await Promise.all(app.windows().map(windowTitle))));
        check('this window stays on Beta', /\bBeta\b/.test(await windowTitle(win)), await windowTitle(win));
        if (alphaWindow) {
            const tree = await openSolutionExplorer(alphaWindow);
            check('the new window has Alpha in the Solution Explorer', await until(async () => await rootName(tree) === 'Alpha', 60), await rootName(tree));
        }
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('a folder without a solution lists them in the Solution Explorer; one click opens one', async () => {
    const { app, win } = await start(empty);
    try {
        const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
        await tab.waitFor({ timeout: 15000 });
        if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
        const view = await findFrame(win, /Open recent/i, 60);
        const text = view ? (await view.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ') : '';
        check('the empty state lists the recent solutions under "Open recent"', !!view && /No solution in this folder/.test(text) && /Alpha\.slnx/.test(text), text.slice(0, 300));
        if (!view) return;
        const names = await view.locator('.recent-solutions .recent-open .recent-name').allInnerTexts();
        check('the pinned Alpha first, with its pin pressed', names[0] === 'Alpha.slnx' && names.includes('Beta.slnx')
            && await view.locator('.recent-solutions li.pinned .recent-pin[aria-pressed="true"]').count() === 1, JSON.stringify(names));
        await view.locator('.recent-solutions .recent-open', { hasText: 'Beta.slnx' }).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
        const second = await until(() => app.windows().length === 2, 60);
        check('Ctrl+click on Beta.slnx opens a new window on Beta', second && !!await windowOn(app, 'Beta'), JSON.stringify(await Promise.all(app.windows().map(windowTitle))));
        check('and this window stays on its folder', /\bEmpty\b/.test(await windowTitle(win)), await windowTitle(win));
        await view.locator('.recent-solutions .recent-open', { hasText: 'Alpha.slnx' }).click();
        const reopened = await windowOn(app, 'Alpha');
        check('a click on Alpha.slnx reopens the window on its folder', !!reopened, JSON.stringify(await Promise.all(app.windows().map(windowTitle))));
        if (!reopened) return;
        const tree = await openSolutionExplorer(reopened);
        check('with Alpha in the Solution Explorer', await until(async () => await rootName(tree) === 'Alpha', 60), await rootName(tree));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('an entry whose file is gone asks; Remove from List takes it off', async () => {
    renameSync(alpha.file, join(alpha.folder, 'Alpha.slnx.moved'));
    const { app, win } = await start(empty);
    try {
        const items = await openRecentList(win);
        check('the list still has Alpha', items[0]?.startsWith('Alpha.slnx'), JSON.stringify(items));
        const widget = await quickInput(win);
        await widget.locator('.quick-input-list .monaco-list-row').first().click();
        const asked = await modal(win, 20);
        check('opening it says the file no longer exists and offers to remove it', !!asked && /no longer exists/.test(asked.text) && asked.buttons.includes('Remove from List'), asked?.text);
        if (asked) await asked.press('Remove from List');
        const left = await openRecentList(win);
        check('Alpha is off the list, Beta is left', left.length === 1 && left[0].startsWith('Beta.slnx'), JSON.stringify(left));
        const betaRow = await listRow(win, 'Beta.slnx');
        await betaRow?.hover();
        await betaRow?.locator('.action-label.codicon-close').click();
        await until(async () => !await quickInput(win, 1), 10);
        await runCommand(win, recentTitle);
        check('the list is empty now and says how it fills', !!await waitForToast(win, /No recent projects or solutions yet/, 15));
        check('the window stays on its folder', /\bEmpty\b/.test(await windowTitle(win)), await windowTitle(win));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});
