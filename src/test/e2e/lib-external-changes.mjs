// Helpers of the checks of changes made outside VS Code (#140): check-external-wwwroot.mjs (check-external-changes.mjs moved into the chain, 10b). The tree's rows
// below a folder against the folder on disk, and the Error List's rows.
import { readdirSync } from 'node:fs';
import { runCommand } from './lib.mjs';
import { checkEventually } from './expect.mjs';

/** The tree's rows in order: name and indentation */
const treeRows = frame => frame.locator('.tree-node').evaluateAll(list => list.map(e => ({
    name: (e.querySelector('.node-name')?.textContent ?? e.textContent).trim(),
    depth: parseFloat(getComputedStyle(e).paddingLeft) || 0,
})), undefined, { timeout: 5000 }).catch(() => []);

/** The names of the rows right below the row reached by `names` (each searched below the one before), sorted; null when not shown */
export async function childrenOf(frame, names) {
    const all = await treeRows(frame);
    let index = -1, depth = -1;
    for (const name of names) {
        let found = -1;
        for (let i = index + 1; i < all.length; i++) {
            if (index >= 0 && all[i].depth <= depth) break;
            if (all[i].name === name) { found = i; break; }
        }
        if (found < 0) return null;
        index = found;
        depth = all[found].depth;
    }
    const below = [];
    for (let i = index + 1; i < all.length && all[i].depth > depth; i++) below.push(all[i]);
    const childDepth = Math.min(...below.map(row => row.depth));
    return below.filter(row => row.depth === childDepth).map(row => row.name).sort();
}

/** What the tree should show of a project folder: its files and folders on disk (no bin, obj); [] while it is not there */
export const onDisk = folder => { try { return readdirSync(folder).filter(name => !/^(bin|obj)$/.test(name)).sort(); } catch { return []; } };

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const diff = (shown, disk) => {
    if (!shown) return 'not shown';
    const missing = disk.filter(name => !shown.includes(name));
    const extra = shown.filter(name => !disk.includes(name));
    const list = names => JSON.stringify(names.length > 12 ? [...names.slice(0, 12), `... ${names.length - 12} more`] : names);
    return `${shown.length} shown, ${disk.length} on disk; missing ${list(missing)}, extra ${list(extra)}`;
};

/** One check: the rows right below the row at `names` are the entries of `folder` on disk, within `timeout` ms */
export async function treeMatchesDisk(frame, name, names, folder, timeout = 60000) {
    await checkEventually(name, () => childrenOf(frame, names), shown => same(shown, onDisk(folder)), { timeout, detail: shown => diff(shown, onDisk(folder)) });
}

/**
 * Opens the Error List (after a build has started: it shows rows once there are some) and returns a function that reads its rows as
 * "CODE File" (sorted), e.g. "CS0029 Orders/Broken.cs"
 */
export async function openErrorList(win, seconds = 120) {
    await runCommand(win, 'Show Error List');
    let el;
    for (let i = 0; i < seconds && !el; i++) {
        for (const f of win.frames()) if (await f.locator('table tbody tr.row').count().catch(() => 0) > 0) { el = f; break; }
        if (!el) await win.waitForTimeout(1000);
    }
    if (!el) throw new Error('the Error List shows no rows after the build');
    return async () => (await el.locator('tbody tr.row').evaluateAll(list => list.map(row => {
        const cells = [...row.querySelectorAll('td')].map(td => td.textContent.trim());
        return `${cells[1]} ${cells.find(text => /\.(cs|razor|cshtml)$/.test(text)) ?? ''}`.trim();
    })).catch(() => [])).sort();
}

/**
 * Ctrl+Shift+B, and again while the build before still runs: the Error List shows a build's errors while `dotnet build` still runs
 * (on Windows several seconds longer: MSBuild's nodes), and Ctrl+Shift+B then finds the build task active (instance limit 1) and VS Code
 * asks "Select an instance to terminate" instead of building (Windows CI, run 51406055635). That question is closed and the key pressed
 * again until no question comes, at most `seconds`; true when the build started. (The task's terminal can't tell: the Error List
 * covers the panel.)
 */
export async function startBuild(win, seconds = 240) {
    const asked = win.locator('.quick-input-widget input[placeholder="Select an instance to terminate"]');
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        await win.keyboard.press('Control+Shift+b');
        if (!await asked.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) return true;
        await win.keyboard.press('Escape');
        await asked.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        await win.waitForTimeout(2000); // the pause of the polling loop: the build before is still running
    }
    return false;
}
