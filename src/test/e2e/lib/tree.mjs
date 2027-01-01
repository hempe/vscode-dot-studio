// The Solution Explorer's tree: its webview frame, rows by name, expanding, waiting until it is quiet.
import { join } from 'node:path';
import { firstLine, shotsDir } from './env.mjs';

/**
 * A promise with a deadline: its value, or `fallback` once `ms` passed. For Playwright calls that have no timeout of their own (a
 * frame's count, evaluate, addStyleTag: they wait for the frame's script context or a page event without end). One of them, called
 * while S-templates.4 settled the tree after an F# project was added, never came back on Windows CI (run 52785300314): the step
 * stood still for the rest of its 420 s budget without a line
 */
export function withDeadline(promise, ms, fallback) {
    let timer;
    return Promise.race([
        Promise.resolve(promise).finally(() => clearTimeout(timer)),
        new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
    ]);
}

/**
 * Adds CSS to a webview's page. Not Playwright's addStyleTag: it waits for the style element's load event, without a timeout; this
 * one only appends the element (once per id), and gives up after 5 s
 */
export async function addStyle(frame, css, id = 'pw-style') {
    await withDeadline(frame.evaluate(([text, key]) => {
        if (document.getElementById(key)) return;
        const style = document.createElement('style');
        style.id = key;
        style.textContent = text;
        document.head.appendChild(style);
    }, [css, id]).catch(() => {}), 5000);
}

/** Shows the Solution Explorer and returns the frame of its webview. */
export async function openSolutionExplorer(win) {
    // The activity bar item toggles the side bar: click it only when it is not open yet
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    if (!await tab.waitFor({ timeout: 15000 }).then(() => true, () => false)) throw new Error(`the Solution Explorer's activity bar item did not show: ${await windowState(win)}`);
    // A fresh profile of Microsoft's VS Code starts with the side bar hidden while the tab still says expanded: look at the side bar too
    const sideBar = win.locator('.part.sidebar');
    const open = async () => (await tab.getAttribute('aria-expanded')) === 'true' && await sideBar.isVisible();
    if (!await open()) await tab.click();
    // At most 90 s (it had 60 rounds of up to 5 s per frame: S-templates.4 on Windows CI stood still in here for the rest of its 420 s
    // budget, run 52826022473); every round looks at all frames at once, each for 5 s at most, and says which ones did not answer
    const started = Date.now();
    let seen = [];
    let told = false;
    let nudged = 0;
    // the parts that took over 2 s, said when the whole call took over 3 s
    const parts = [];
    for (let i = 0; Date.now() - started < 90000; i++) {
        if (i % 10 === 9 && !await open()) await tab.click({ timeout: 10000 }).catch(() => {});
        // Every webview's content frame is a fake.html: the Solution Explorer's is the one with rows. Not the first one: a window that
        // reopens with the NuGet manager's editor can list that one first (check-nuget-advisories.mjs on Windows, run 50408482202)
        // Views first (their host page says purpose=webviewView): an editor's webview can't be the tree, and the wizard that was just
        // closed (Add New Item, Add New Project) did not answer for 5 s on Windows while VS Code took it down (every such call 5 s, CI
        // run 52829406314); the other frames only when no view has rows
        const frames = win.frames().filter(f => !f.isDetached() && f.url().includes('fake.html'));
        const isView = f => /[?&]purpose=webviewView\b/.test(f.parentFrame()?.url() ?? '');
        const probe = list => Promise.all(list.map(async f => ({ f, rows: await withDeadline(f.locator('[data-vscode-context]').count().catch(e => `error ${firstLine(e)}`), 5000, 'no answer in 5 s') })));
        const t0 = Date.now();
        seen = await probe(frames.filter(isView));
        if (!seen.some(s => typeof s.rows === 'number' && s.rows > 0)) seen = seen.concat(await probe(frames.filter(f => !isView(f))));
        if (Date.now() - t0 > 2000) parts.push(`frames ${Date.now() - t0} ms`);
        const frame = seen.find(s => typeof s.rows === 'number' && s.rows > 0)?.f;
        if (!told && seen.some(s => typeof s.rows !== 'number')) {
            told = true;
            console.log(`      openSolutionExplorer: ${await describeFrames(seen)}`);
        }
        // Diagnosis while the Solution Explorer does not answer (the cause of run 52826022473 is not known yet): what brings it back.
        // The runner's reset (Escape, Close All Editors) did there
        if (!seen.some(s => typeof s.rows === 'number' && s.rows > 0)) {
            const waited = Date.now() - started;
            if (nudged === 0 && waited > 30000) { nudged = 1; console.log('      openSolutionExplorer: no rows after 30 s, Escape pressed'); await win.keyboard.press('Escape').catch(() => {}); }
            if (nudged === 1 && waited > 60000) { nudged = 2; console.log('      openSolutionExplorer: no rows after 60 s, side bar closed and opened again'); await tab.click({ timeout: 10000 }).catch(() => {}); await sideBar.waitFor({ state: 'hidden', timeout: 5000 }).then(() => {}, () => {}); await tab.click({ timeout: 10000 }).catch(() => {}); }
        }
        if (frame) {
            // The problems hint (DiagnosticsHint) of a row with warnings covers the row below while the mouse rests there: clicks go through it
            // (no check uses the hint itself)
            const timed = async (name, work) => { const t = Date.now(); await work(); if (Date.now() - t > 2000) parts.push(`${name} ${Date.now() - t} ms`); };
            await timed('style', () => addStyle(frame, '.diagnostics-hint { pointer-events: none !important; }', 'pw-hint-pass-through'));
            // The mouse stays where it clicked the activity bar item, and the Testing item appears there once the tests load (the item
            // moves down): its hover then stays beside the activity bar and covers the chevrons of the rows at its height (Outer > Inner
            // in the old nested-projects check, now S-tree-basics: on 1.9 the toolbar takes two lines and the rows start 24 px lower). The mouse goes onto the
            // side bar's title, in the workbench: a move into the webview leaves the workbench's mouse on the activity bar (tried: the
            // hover still showed), until the hover is gone
            let title = null;
            await timed('title', async () => { title = await win.locator('.part.sidebar .composite.title').first().boundingBox({ timeout: 5000 }).catch(() => null); });
            if (title) await win.mouse.move(title.x + title.width / 2, title.y + title.height / 2, { steps: 3 });
            // ...but only for a hover over the tree: on Windows a hover elsewhere stayed (every call after a wizard closed waited its
            // 5 s, CI run 52831503828), and it covers nothing the checks click; its text and place are said
            await timed('hover', async () => {
                const tree = await withDeadline(frame.frameElement().then(e => e.boundingBox()).catch(() => null), 2000, null);
                const hovers = await win.locator('.workbench-hover:visible').evaluateAll(list => list.map(h => {
                    const r = h.getBoundingClientRect();
                    return { x: r.x, y: r.y, width: r.width, height: r.height, text: (h.textContent ?? '').trim().slice(0, 60) };
                })).catch(() => []);
                const over = b => !tree || (b.x < tree.x + tree.width && b.x + b.width > tree.x && b.y < tree.y + tree.height && b.y + b.height > tree.y);
                const covering = hovers.filter(over);
                for (const h of hovers.filter(h => !over(h))) console.log(`      openSolutionExplorer: a hover beside the tree is left alone: "${h.text}" at ${Math.round(h.x)},${Math.round(h.y)}`);
                if (covering.length) await win.locator('.workbench-hover:visible').first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
            });
            if (Date.now() - started > 3000) console.log(`      openSolutionExplorer took ${Date.now() - started} ms: ${parts.join(', ') || 'no single part over 2 s'}; ${await describeFrames(seen)}`);
            // PW_NARROW_SIDEBAR=1: the side bar at its narrowest, so the toolbar's buttons are in its `...` menu (solutionToolbar's menu path)
            if (process.env.PW_NARROW_SIDEBAR && await sideBar.isVisible()) await narrowSideBar(win, frame);
            return frame;
        }
        await win.waitForTimeout(500);
    }
    await win.screenshot({ path: join(shotsDir, 'pw-fail.png') });
    throw new Error(`the Solution Explorer did not show any rows within 90 s: ${await describeFrames(seen)}`);
}

/** The webview frames looked at and what each answered (rows, an error, no answer); for one that did not answer, whether it runs a
 *  script at all and its document's state: which frame stopped answering, and how */
async function describeFrames(seen) {
    if (!seen.length) return 'no webview frame';
    const parts = await Promise.all(seen.map(async ({ f, rows }) => {
        const owner = f.parentFrame()?.url().match(/[?&]extensionId=([^&]+)/)?.[1] ?? '?';
        const state = typeof rows === 'number' ? '' : `, script: ${await withDeadline(f.evaluate(() => `${document.readyState} ${document.visibilityState} focus=${document.hasFocus()} nodes=${document.querySelectorAll('[data-vscode-context]').length}`).catch(e => `error ${firstLine(e)}`), 3000, 'no answer in 3 s')}`;
        return `${f.isDetached() ? 'detached ' : ''}${f.url().replace(/^.*\/fake\.html\??/, 'fake.html?').slice(0, 60)} (${owner}): ${typeof rows === 'number' ? `${rows} rows` : rows}${state}`;
    }));
    return parts.join('; ');
}

/**
 * The Solution Explorer's toolbar (#141): it stays one line, and on a narrow side bar its buttons move into its `...` (More) menu (Windows'
 * Segoe UI is wider: on CI's side bar Show All Files was in the menu, run 51428063327). Every check that uses one of its buttons goes
 * through this, so it works in the row and in the menu. `name` is the button's accessible name (its aria-label), which is also its
 * entry's label in the menu: 'Start Debugging', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items',
 * 'Collapse All'. `PW_NARROW_SIDEBAR=1` makes openSolutionExplorer narrow the side bar, so a check runs the menu path.
 */
export function solutionToolbar(win, frame) {
    const row = frame.locator('[role=toolbar]');
    // By place, not by name: the names are translated (the language tours, chain/language-tour.mjs), and "More" also matched "More ways to start" (Windows CI run
    // 51431289004). The `...` button always stays in the row; Start's arrow is the button with a menu in Start's place
    const more = row.locator('[data-overflow=more] button');
    const startArrow = row.locator('[data-overflow=start] button[aria-haspopup]');
    const menu = frame.locator('[role=menu]');
    const button = name => row.getByRole('button', { name, exact: true });
    const entry = name => menu.getByRole('menuitem', { name, exact: true })
        .or(menu.getByRole('menuitemcheckbox', { name, exact: true })).or(menu.getByRole('menuitemradio', { name, exact: true }));
    const closeMenu = async () => {
        if (!await menu.isVisible().catch(() => false)) return;
        await win.keyboard.press('Escape');
        await menu.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    };
    const openMore = async () => {
        await closeMenu();
        await more.click({ timeout: 15000 });
        await menu.waitFor({ timeout: 5000 });
    };
    /** 'row' when the button is in the row, else 'menu' (the `...` button, always there, waited for first: the toolbar is drawn) */
    const where = async name => {
        await more.waitFor({ timeout: 15000 });
        return await button(name).isVisible() ? 'row' : 'menu';
    };
    const toolbar = {
        where,
        /** Clicks the button, in the row or in the `...` menu */
        async click(name) {
            if (await where(name) === 'row') return button(name).click({ timeout: 5000 });
            await openMore();
            await entry(name).click({ timeout: 5000 });
        },
        /** A switch's state (Show All Files, Preview Selected Items): 'true' or 'false'; '' when it shows nowhere */
        async pressed(name) {
            if (await where(name).catch(() => '') === 'row') return button(name).getAttribute('aria-pressed', { timeout: 1000 }).then(value => value ?? '', () => '');
            try {
                await openMore();
                return (await entry(name).getAttribute('aria-checked', { timeout: 1000 })) ?? '';
            } catch {
                return '';
            } finally {
                await closeMenu();
            }
        },
        /** The `...` menu's entries (opened and closed again; a check mark as `✓ `) */
        async moreEntries() {
            await openMore();
            try {
                return await menu.locator('[role^=menuitem]').evaluateAll(items => items.map(item => `${item.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${item.textContent}`));
            } finally {
                await closeMenu();
            }
        },
        /** The names of the buttons in the row (with the dropdowns, Start's arrow and `...`) and of the `...` menu's entries */
        async names() {
            await more.waitFor({ timeout: 15000 });
            const inRow = await row.locator('button[aria-label]').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')));
            return [...inRow, ...(await toolbar.moreEntries()).map(entry => entry.replace(/^✓ /, ''))];
        },
        /** One of the other ways to start (Start Without Debugging, Attach to Process...): Start's arrow, or the `...` menu when Start moved there */
        async start(item) {
            await more.waitFor({ timeout: 15000 });
            if (await startArrow.isVisible()) {
                await closeMenu();
                await startArrow.click({ timeout: 5000 });
                await menu.waitFor({ timeout: 5000 });
            } else {
                await openMore();
            }
            await entry(item).click({ timeout: 5000 });
        },
    };
    return toolbar;
}

/** The side bar's width in px */
export const sideBarWidth = win => win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().width);

/** Drags the sash between the side bar and the editor so the side bar's right edge goes to x (within VS Code's limits) */
export async function dragSideBarTo(win, x) {
    const sash = await win.evaluate(() => {
        const right = document.querySelector('.part.sidebar').getBoundingClientRect().right;
        const found = [...document.querySelectorAll('.monaco-sash.vertical')].map(element => element.getBoundingClientRect())
            .find(r => r.height > 100 && Math.abs(r.left + r.width / 2 - right) < 6);
        return found && { x: found.left + found.width / 2, y: found.top + found.height / 2 };
    });
    if (!sash) throw new Error('no sash at the side bar\'s right edge');
    await win.mouse.move(sash.x, sash.y);
    await win.mouse.down();
    await win.mouse.move((sash.x + x) / 2, sash.y, { steps: 5 });
    await win.mouse.move(x, sash.y, { steps: 5 });
    await win.mouse.up();
}

/**
 * The side bar at its narrowest (VS Code stops it at 170 px; dragged much further it snaps closed), and the Solution Explorer's
 * toolbar with its buttons in the `...` menu (Show All Files among them)
 */
export async function narrowSideBar(win, frame) {
    const left = await win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().left);
    await dragSideBarTo(win, left + 140);
    const toolbar = solutionToolbar(win, frame);
    for (let i = 0; i < 40; i++) {
        if (await sideBarWidth(win) < 200 && await toolbar.where('Show All Files').catch(() => '') === 'menu') return;
        await win.waitForTimeout(250);
    }
    throw new Error(`the side bar did not narrow so far that Show All Files moved into the toolbar's ... menu (${await sideBarWidth(win)}px)`);
}

/**
 * Closes a workbench hover the mouse left open: after openSolutionExplorer's click the mouse rests on the activity bar, whose items move
 * while the extensions start, and the hover of the one now under it ("Testing") covers the tree's chevrons next to it (a click on one
 * waited for it, the old nested-projects check, now S-tree-basics). The mouse goes to the status bar's middle, in the window's own page (in the tree's frame the
 * hover stays). Not done in openSolutionExplorer for every check: a mouse moved there changed what Ctrl+. listed in check-refactor-forms
 */
export async function closeWorkbenchHover(win) {
    const status = await win.locator('.part.statusbar').boundingBox().catch(() => null);
    if (status) await win.mouse.move(status.x + status.width / 2, status.y + status.height / 2).catch(() => {});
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
        // the row's text without what is there for a screen reader only (", 2 warnings" after a build, #94)
        name: (() => { const copy = e.cloneNode(true); copy.querySelectorAll('.visually-hidden').forEach(hidden => hidden.remove()); return copy.textContent.trim(); })(),
        depth: Math.round(parseFloat(getComputedStyle(e).paddingLeft) || parseFloat(e.style.paddingLeft) || 0),
        html: e.outerHTML.slice(0, 200),
    })));
}

/**
 * The tree's rows only ({ name, depth, expanded }), without the tree itself: `rows` lists the tree's element first (it carries a
 * `data-vscode-context` too), whose text is every row's. A solution shown for the first time opens expanded, so its row is not the tree's text.
 */
export async function treeRows(frame) {
    return frame.locator('.tree-node[data-vscode-context]').evaluateAll(list => list.map(e => ({
        name: (e.querySelector('.node-name')?.textContent ?? '').replace(/[\ue000-\uf8ff]/g, '').replace(/\s+/g, ' ').trim(),
        depth: Math.round(parseFloat(getComputedStyle(e).paddingLeft) || 0),
        expanded: e.getAttribute('aria-expanded') === 'true',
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
export async function closeHint(win, frame, { always = false } = {}) {
    const hint = frame.locator('.diagnostics-hint').first();
    if (!always && !await hint.isVisible().catch(() => false)) return;
    await mouseOffTree(win, frame);
    if (await hint.waitFor({ state: 'hidden', timeout: 5000 }).then(() => true, () => false)) return;
    // Still open (CI, run 51688738663: Playwright's mouse leaving the webview sent no mouseleave, the hint stayed over 2.10's and 2.13's
    // images): the tree's scroll closes it, as a person scrolling would (SolutionTree's onScroll)
    await frame.locator('.solution-tree').first().evaluate(tree => tree.dispatchEvent(new Event('scroll'))).catch(() => {});
    await hint.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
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
        // every row open already: nothing changed, nothing to settle (the 1 s quiet wait of an expandPath on open rows was most of
        // the "nothing happens" seconds between steps, S-any-project-types.2)
        if (!await expandPathOnce(win, frame, names)) return;
        await settle(win, frame, 600, 10000);
        const closed = [];
        for (const name of names) {
            const icon = rowByName(frame, name).locator('.expand-icon').first();
            if (await icon.evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false)) closed.push(name);
        }
        if (closed.length === 0 || attempt >= 3) return;
    }
}

/** Opens the collapsed rows of the path; whether it opened any */
async function expandPathOnce(win, frame, names) {
    let changed = false;
    for (const name of names) {
        const row = rowByName(frame, name);
        await row.waitFor({ timeout: 30000 });
        // A row that is open already is left alone (a click on a selected row can toggle it)
        const collapsed = () => row.locator('.expand-icon').first().evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false);
        if (!await collapsed()) continue;
        changed = true;
        // The tree is rebuilt now and then (a setting, a file change): a click on a row that went away is tried again
        for (let attempt = 1; ; attempt++) {
            await closeHint(win, frame);
            try { await row.click({ timeout: 4000 }); break; } catch (e) { if (attempt >= 5) throw e; await win.waitForTimeout(1000); }
        }
        // The mouse left on a row with problems opens its hint (DiagnosticsHint) after 0.3 s, over the row below
        await mouseOffTree(win, frame);
        // (until the chevron turns, at most 600 ms: the fixed 600 ms pause each took cost 30 s in the start-and-paths lane)
        const opened = async () => { for (let i = 0; i < 12 && await collapsed(); i++) await win.waitForTimeout(50); };
        if (await collapsed()) { await win.keyboard.press('ArrowRight'); await opened(); }
        // A file with nested files opens in an editor on a click, which takes the keys: its chevron opens it
        if (await collapsed()) { await row.locator('.expand-icon').first().click(); await opened(); }
    }
    return changed;
}

/** { depth, expandable } of the visible row with this name, or null. */
export async function rowInfo(frame, name) {
    const row = rowByName(frame, name);
    if (await row.count() === 0) return null;
    // The row can go between the count and the evaluate (the tree is rebuilt after a file change): that is no row, not a 30 s wait
    // for one (the old exclude-include check, now S-tree-items, on windows-latest in run 50151694687, while it waited for A.cs to leave the tree)
    return row.evaluate(e => ({
        depth: parseFloat(getComputedStyle(e).paddingLeft) || 0,
        expandable: (e.querySelector('.expand-icon')?.style.visibility ?? '') !== 'hidden' && !!e.querySelector('.expand-icon'),
    }), undefined, { timeout: 2000 }).catch(() => null);
}

/** Waits until the rows have not changed for a while (the tree is rebuilt after a setting or a file change). The default quiet time was
 *  2 s (every bare settle at least 2.3 s, also when nothing changed: 86 s of the start-and-paths lane); a caller that knows of a late
 *  rebuild passes a longer one */
export async function settle(win, frame, quietMs = 800, timeout = 30000) {
    // a read that does not come back within 10 s counts as a change (the loop goes on to its own end)
    const snap = () => withDeadline(frame.locator('.tree-node').allTextContents().then(t => t.join('|'), () => ''), 10000, `stuck ${Date.now()}`);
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
