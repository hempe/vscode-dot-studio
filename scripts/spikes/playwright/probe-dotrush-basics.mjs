// DotRush drop-in probe (issue #27, branch dotrush; not a CI check): dot-studio with DotRush (nromanov.dotrush) as the only C# backend.
// Run: PW_CSHARP_EXTENSIONS_DIR=<folder with only the DotRush extension> CODE_EXECUTABLE=<VS Code> node probe-dotrush-basics.mjs (own Xvfb display)
// Measures: dot-studio's "C# extension needed" warning, DotRush loading the solution (a deliberate CS0029 in Shop.Core), its errors in
// the tree, the Error List and its code link, Sync with Active Document, the Testing view's controllers, the status bar, and Open Solution...
// with a second solution (does DotRush follow: dotrush.roslyn.projectOrSolutionFiles).
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part, runCommand, toasts, expandPath, rowByName, findFrame } from './lib.mjs';

const ERROR_FILE = 'namespace Shop.Core;\n\npublic class ProbeError\n{\n    public void M()\n    {\n        int x = "not an int";\n    }\n}\n';
const ws = prepareWorkspace({ 'shinobi.solutionExplorer.trackActiveItem': false }, { 'src/Shop.Core/ProbeError.cs': ERROR_FILE, 'src/Shop.Worker/ProbeWorkerError.cs': ERROR_FILE.replace(/Shop\.Core/, 'Shop.Worker').replace('ProbeError', 'ProbeWorkerError') });
console.log(`work folder: ${ws.work}`);
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
const logs = pattern => {
    const out = [];
    const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (pattern.test(p)) out.push(`== ${p}\n${readFileSync(p, 'utf8')}`); } };
    // Only this start's session: a warm profile is a copy of the template, with the logs of the template's run
    try { walk(join(ws.work, 'profile/logs', readdirSync(join(ws.work, 'profile/logs')).sort().pop())); } catch { /* none yet */ }
    return out.join('\n');
};
const statusBar = async () => (await win.locator('.statusbar-item').evaluateAll(l => l.map(e => `${e.id}: ${e.innerText.replace(/\s+/g, ' ').trim()}`))).filter(t => !/: $/.test(t));
const openFile = async name => {
    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
    await win.keyboard.press('Control+p');
    await win.keyboard.type(name);
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(1500);
};
/** Every notification, also those no longer shown as a toast: the notification center's rows (then closed again) */
const notifications = async () => {
    await runCommand(win, 'Notifications: Show Notifications');
    await win.waitForTimeout(800);
    const list = [(await win.locator('.notifications-center').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()];
    await runCommand(win, 'Notifications: Hide Notifications');
    return list;
};
/** The Solution Explorer's frame (other webviews, such as the Error List, are fake.html frames too) */
const treeFrame = async () => {
    for (let i = 0; i < 60; i++) {
        for (const f of win.frames()) if (f.url().includes('fake.html') && await f.locator('.tree-node').count().catch(() => 0) > 0) return f;
        await win.waitForTimeout(500);
    }
    return openSolutionExplorer(win);
};
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('activation', async () => {
        await win.waitForTimeout(20000);
        const shown = [...await toasts(win), ...await notifications()];
        console.log(`      notifications: ${JSON.stringify(shown)}`);
        const studioLog = logs(/shinobi\.dotnet-studio/);
        check('no "A C# extension is needed" warning with DotRush installed', !shown.some(t => /A C# extension is needed/.test(t)) && !/No C# extension installed/.test(studioLog), JSON.stringify(shown));
        console.log(`      status bar: ${JSON.stringify(await statusBar())}`);
    });

    await part('language server', async () => {
        await openFile('ProbeError.cs');
        const squiggle = () => win.locator('.monaco-editor .squiggly-error').count();
        const loaded = await waitFor(async () => await squiggle() > 0, 240);
        check('DotRush loads Contoso.slnx: CS0029 in ProbeError.cs gets a squiggle', loaded);
        // The Problems panel: its rows with source and code
        await runCommand(win, 'View: Focus Problems');
        await win.waitForTimeout(1500);
        const problems = await win.locator('.markers-panel .monaco-list-row').allInnerTexts().catch(() => []);
        console.log(`      Problems: ${JSON.stringify(problems.map(p => p.replace(/\s+/g, ' ')).slice(0, 10))}`);
        check('the Problems panel lists CS0029', problems.some(p => /CS0029/.test(p)), JSON.stringify(problems));
        await openFile('ProbeWorkerError.cs');
        check('ProbeWorkerError.cs (Shop.Worker) has its error too', await waitFor(async () => await squiggle() > 0, 60));
        console.log(`      status bar: ${JSON.stringify(await statusBar())}`);
    });

    await part('tree markers', async () => {
        const frame = await openSolutionExplorer(win);
        await expandPath(win, frame, ['Contoso', 'src', 'Shop.Core']);
        const cls = await rowByName(frame, 'ProbeError.cs').locator('.node-name').getAttribute('class').catch(() => '');
        check('the tree marks ProbeError.cs with the error', /diagnostic-error/.test(cls ?? ''), String(cls));
        const project = await rowByName(frame, 'Shop.Core').locator('.node-name').getAttribute('class').catch(() => '');
        check('and its project Shop.Core', /diagnostic-error/.test(project ?? ''), String(project));
    });

    await part('Error List', async () => {
        await runCommand(win, 'Show Error List');
        const el = await findFrame(win, /CS0029/, 30);
        check('the Error List lists CS0029', !!el);
        if (!el) return;
        const row = el.locator('tbody tr.row', { hasText: 'CS0029' }).first();
        console.log(`      row: ${(await row.innerText()).replace(/\s+/g, ' ')}`);
        const link = await row.locator('a').first().getAttribute('title').catch(() => null);
        check('its code links to the documentation', /learn\.microsoft\.com.*cs0029/i.test(link ?? ''), String(link));
        const rowsText = await el.locator('tbody tr.row').allInnerTexts();
        console.log(`      Error List rows: ${JSON.stringify(rowsText.map(r => r.replace(/\s+/g, ' ')).slice(0, 8))}`);
        await row.dblclick();
        await win.waitForTimeout(2000);
        check('double-click opens ProbeError.cs at line 7', await win.locator('.tab.active[aria-label*="ProbeError.cs"]').count() > 0 && await win.locator('.statusbar').getByText(/Ln 7,/).count() > 0);
    });

    await part('Sync with Active Document', async () => {
        await openFile('Worker.cs');
        await runCommand(win, 'Sync with Active Document');
        await win.waitForTimeout(1500);
        const frame = await openSolutionExplorer(win);
        const selected = await frame.locator('.tree-node.selected, .tree-node.focused').allInnerTexts();
        check('Worker.cs is selected in the tree', selected.some(s => /Worker\.cs/.test(s)), JSON.stringify(selected));
    });

    await part('Testing view', async () => {
        const testingTab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Testing"])');
        if (await testingTab.getAttribute('aria-expanded') !== 'true') await testingTab.click();
        await win.waitForTimeout(15000);
        const rows = await win.locator('.part.sidebar .pane-body .monaco-list-row').allInnerTexts().catch(() => []);
        console.log(`      Testing view rows: ${JSON.stringify(rows.map(r => r.replace(/\s+/g, ' ')))}`);
        const dotrush = rows.some(r => /DotRush Test Explorer/.test(r));
        console.log(`      DotRush's own controller shows: ${dotrush}`);
        check('dot-studio\'s test projects show (Shop.Core.Tests)', rows.some(r => /Shop\.Core\.Tests/.test(r)), JSON.stringify(rows));
    });

    await part('Open Solution follows into DotRush', async () => {
        writeFileSync(join(ws.folder, 'Core.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
        await win.waitForTimeout(3000);
        await win.keyboard.press('Control+Shift+p');
        await win.keyboard.type('.NET: Open Solution...');
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(1500);
        await win.keyboard.type('Core.slnx');
        await win.waitForTimeout(800);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(6000);
        await win.screenshot({ path: '/tmp/dr-probe/shots/open-solution-core.png' });
        // An offer to load it in the language server: answered with Load (in a toast, or in the notification center)
        const load = win.locator('.notification-toast .monaco-button, .notifications-center .monaco-button', { hasText: /^Load$/ }).first();
        await load.waitFor({ timeout: 15000 }).catch(() => {});
        if (!await load.isVisible().catch(() => false)) await runCommand(win, 'Notifications: Show Notifications');
        await win.waitForTimeout(1000);
        console.log(`      toasts: ${JSON.stringify(await toasts(win))}; center: ${(await win.locator('.notifications-center').innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
        if (await load.isVisible().catch(() => false)) { await load.click(); await win.waitForTimeout(3000); }
        const settings = readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8');
        console.log(`      .vscode/settings.json: ${settings.replace(/\s+/g, ' ')}`);
        check('DotRush is told to load Core.slnx (dotrush.roslyn.projectOrSolutionFiles)', /dotrush\.roslyn\.projectOrSolutionFiles[^\]]*Core\.slnx/.test(settings), settings);
        // Its server reloads: a new error typed into a file of Shop.Worker (not in Core.slnx) is not reported any more, one in Shop.Core is
        await win.waitForTimeout(45000);
        const squiggles = () => win.locator('.monaco-editor .squiggly-error').count();
        const addError = async file => {
            await openFile(file);
            const before = await squiggles();
            await win.keyboard.press('Control+g');
            await win.keyboard.type('7');
            await win.keyboard.press('Enter');
            await win.keyboard.press('End');
            await win.keyboard.press('Enter');
            await win.keyboard.type('bool y = 42;');
            await win.keyboard.press('Escape');
            const more = await waitFor(async () => await squiggles() > before, 40);
            console.log(`      ${file}: ${before} squiggles before, ${await squiggles()} after`);
            return more;
        };
        check('after the reload a new error in ProbeError.cs (Shop.Core, in Core.slnx) is reported', await addError('ProbeError.cs'));
        check('after the reload a new error in ProbeWorkerError.cs (Shop.Worker, not in Core.slnx) is not reported: DotRush loaded Core.slnx', !await addError('ProbeWorkerError.cs'));
    });
} finally {
    const ext = readdirSync(join(ws.work, 'extensions')).find(n => n.startsWith('nromanov.dotrush'));
    const dbg = ext ? join(ws.work, 'extensions', ext, 'extension/bin/Debugger') : '';
    console.log(`clrdbg downloaded: ${dbg && existsSync(dbg) ? readdirSync(dbg).slice(0, 8).join(', ') : 'no'}`);
    console.log(logs(/dotrush/i).split('\n').slice(-80).join('\n'));
    await app.close();
}
