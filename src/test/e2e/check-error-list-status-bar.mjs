// Error List in the status bar (roadmap 1.7, 3b): after a build with an error (Broken.cs, CS0029) and the sample's two warnings (CS0168 in
// Order.cs, CS8602 in PriceCalculator.cs, all in Shop.Core) the item reads "1 2" with the error and warning codicons; after the fix and a
// rebuild "0 2". A click opens the Error List (the panel was closed first). shinobi.errorList.statusBar false takes the item away, true
// brings it back. Without a C# extension: the counts are the build's only.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, runCommand } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const broken = 'src/Shop.Core/Broken.cs';
const ws = prepareWorkspace({}, { [broken]: 'namespace Shop.Core;\n\npublic class Broken\n{\n    public int Value() { int x = "text"; return x; }\n}\n' });
const { app, win } = await launch(ws);
const item = win.locator('.statusbar-item[id$="shinobi.errorList.status"]');
/** The item as shown: its codicons and its counts in order ("error 1 warning 2"), '' while hidden */
const shown = async () => {
    if (!await item.isVisible().catch(() => false)) return '';
    return item.evaluate(e => {
        const parts = [];
        const walk = node => {
            for (const child of node.childNodes) {
                if (child.nodeType === 3) parts.push(...child.textContent.trim().split(/\s+/));
                else if (child.classList?.contains('codicon')) parts.push([...child.classList].find(c => c.startsWith('codicon-'))?.slice(8));
                else walk(child);
            }
        };
        walk(e);
        return parts.filter(Boolean).join(' ');
    }).catch(() => '');
};
const waitFor = async (pattern, seconds) => {
    let now = await shown();
    for (let i = 0; i < seconds * 2 && !pattern.test(now); i++) { await win.waitForTimeout(500); now = await shown(); }
    return now;
};
/** Ctrl+Shift+B (the extension's build task); the counts are waited for afterwards */
const build = () => win.keyboard.press('Control+Shift+b');
try {
    await openSolutionExplorer(win);
    // Shown with .NET in the folder, before any build
    const before = await waitFor(/error \d+ warning \d+/, 30);
    check('the item shows in a folder with .NET', /^error \d+ warning \d+$/.test(before), before);

    await build();
    const failed = await waitFor(/error 1 warning 2$/, 180);
    check('after a build with an error and two warnings: error 1 warning 2 (codicons and counts)', failed === 'error 1 warning 2', failed);
    // The tooltip (VS Code puts it into the item's aria-label): the counts and what is counted
    const label = await item.getAttribute('aria-label').catch(() => '') ?? '';
    check('the tooltip names the counts and what is counted', /1 error\b/.test(label) && /2 warnings/.test(label) && /last build/.test(label) && /language server/.test(label), label);

    // The fix, then a rebuild: the error leaves
    writeFileSync(join(ws.folder, broken), 'namespace Shop.Core;\n\npublic class Broken\n{\n    public int Value() { int x = 1; return x; }\n}\n');
    for (let i = 0; i < 60 && !/int x = 1;/.test(readFileSync(join(ws.folder, broken), 'utf8')); i++) await win.waitForTimeout(500);
    await build();
    const fixed = await waitFor(/error 0 warning 2$/, 180);
    check('after the fix and a rebuild: error 0 warning 2', fixed === 'error 0 warning 2', fixed);

    // A click opens the Error List: the panel closed first
    await runCommand(win, 'View: Close Panel');
    const errorListTab = win.locator('.part.panel .composite-bar .action-item.checked', { hasText: /Error List/ });
    const panelOpen = () => win.locator('.part.panel').isVisible().catch(() => false);
    await checkEventually('the panel is closed before the click', async () => !await panelOpen());
    await item.click();
    let open = false;
    for (let i = 0; i < 20 && !open; i++) { await win.waitForTimeout(500); open = await panelOpen() && await errorListTab.count() > 0; }
    const tabs = await win.locator('.part.panel .composite-bar .action-item').evaluateAll(l => l.map(e => `${e.textContent?.trim() || e.getAttribute('aria-label')}${e.classList.contains('checked') ? '*' : ''}`)).catch(() => []);
    check('a click opens the panel with the Error List active', open, JSON.stringify(tabs));
    const rowCount = async () => {
        let count = 0;
        for (const f of win.frames()) count = Math.max(count, await f.locator('table tbody tr.row').count().catch(() => 0));
        return count;
    };
    await checkEventually('the Error List lists the two warnings the item counts', rowCount, count => count === 2, { timeout: 10000 });

    // The setting turns the item off and on, without a reload
    const settingsFile = join(ws.folder, '.vscode/settings.json');
    writeFileSync(settingsFile, JSON.stringify({ 'shinobi.errorList.statusBar': false }, null, 2));
    const off = await waitFor(/^$/, 20);
    check('shinobi.errorList.statusBar false hides the item', off === '', off);
    writeFileSync(settingsFile, JSON.stringify({ 'shinobi.errorList.statusBar': true }, null, 2));
    const on = await waitFor(/error 0 warning 2$/, 20);
    check('shinobi.errorList.statusBar true shows it again', on === 'error 0 warning 2', on);
} finally { await app.close(); }
