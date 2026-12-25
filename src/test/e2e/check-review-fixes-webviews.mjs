// docs/manual-testing.md, "Review fixes, webviews" (the parts (2) to (5); (1), the icons with the network off, is the chain's side tour S-offline):
// - (2) Alt alone in the Solution Explorer does not open VS Code's menu bar (custom title bar, classic menu bar); Alt in the workbench
//   does (the control). AltGr typing on a Swiss/German layout stays a manual test (a real keyboard layout).
// - (5) New Project wizard: Enter twice in the name box, and Enter then Create, run one `dotnet new` each (Linux: a `dotnet` script first
//   on PATH logs every start; Windows: SKIP).
// - (3) NuGet Browse on nuget.org (own HOME: the package cache and NuGet.Config of the run): Down/Up move the selected row and the details
//   show its package; installing a package from Browse keeps the result list; the README tab shows the README of the package clicked last
//   when five are clicked fast (the README compared with nuget.org's); an unreachable feed: "Search failed: ..." above the tabs, the
//   loading bar stops, Dismiss closes the message.
// - (4) A solution that fails to load (bad XML in the .slnx): the notification "Could not load Contoso.slnx: ..." names the reason, and the
//   Solution Explorer's frame does not load again when the editors are switched. (The tree's own "Could not load the solution: ..." is for a
//   tree that cannot be built, which no file on disk brings about; unit tests: App.loadError.test.tsx.)
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, openNuGetManager, findFrame, contextMenu, isolateHome, sh, check, part, runCommand, quickInput,
    pickQuick, screenshotFailure, waitForToast, toasts,
} from './lib.mjs';
import { packageRow, search, tickProject, until, text } from './cpm-lib.mjs';
import { checkEventually } from './expect.mjs';

const linux = process.platform === 'linux';
const ws = prepareWorkspace({});
isolateHome(ws);
// The `dotnet` script that logs its starts (Linux)
const log = join(ws.work, 'dotnet.log');
if (linux) {
    const real = (await sh(ws, 'readlink -f "$(command -v dotnet)"')).trim();
    const bin = join(ws.work, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'dotnet'), `#!/bin/sh\necho "start $(date +%s%3N) $$ $*" >> "${log}"\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, 'dotnet'), 0o755);
    process.env.PATH = `${bin}:${process.env.PATH}`;
}
const dotnetNew = name => (existsSync(log) ? readFileSync(log, 'utf8').split('\n') : []).filter(line => / new /.test(` ${line.split(' ').slice(3).join(' ')} `) && line.includes(name));

const { app, win } = await launch(ws, { userSettings: { 'window.titleBarStyle': 'custom', 'window.menuBarVisibility': 'classic' } });
// READMEs and package lists: VS Code's main process records the requests of the window (onCompleted is free; VS Code uses onBeforeRequest)
// A locator action that cannot happen fails after 30 s with its reason, instead of waiting until the watchdog
win.setDefaultTimeout(30000);
const inMenuBar = () => win.evaluate(() => !!document.activeElement?.closest('.menubar') || !!document.querySelector('.menubar .menubar-menu-button.open'));
try {
    let tree = await openSolutionExplorer(win);

    await part('(2) Alt alone', async () => {
        // macOS has no menu bar in the window (the system's menu bar at the top of the screen), nothing Alt could open
        if (process.platform === 'darwin') { console.log('SKIP  Alt alone: macOS has no menu bar in the window'); return; }
        // The control: Alt in the workbench (the empty editor area) focuses the menu bar
        await win.locator('.part.editor').click();
        await win.keyboard.press('Alt');
        await checkEventually('Alt in the workbench focuses the menu bar (the control)', inMenuBar);
        await win.keyboard.press('Escape');
        await win.waitForTimeout(300);
        await tree.locator('[data-vscode-context]').first().click();
        await win.waitForTimeout(300);
        await win.keyboard.press('Alt');
        await win.waitForTimeout(800); // deliberate: the menu bar must NOT open, nothing to wait for (the control above opens within this)
        check('Alt alone in the Solution Explorer does not open the menu bar', !await inMenuBar());
        check('the focus stays in the Solution Explorer', await win.evaluate(() => document.activeElement?.tagName === 'IFRAME'), await win.evaluate(() => document.activeElement?.className));
    });

    await part('(5) New Project wizard: one dotnet new', async () => {
        if (!linux) { console.log('SKIP  one dotnet new: the dotnet script on PATH works on Linux only'); return; }
        const wizard = async name => {
            await contextMenu(win, tree, 'Contoso', ['Add', 'New Project...']);
            const wiz = await findFrame(win, /Add New Project/, 60);
            await win.waitForTimeout(1000);
            await wiz.getByPlaceholder('Search templates').fill('Class Library');
            await win.waitForTimeout(800);
            await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Class Library/ }).first().click();
            await wiz.getByRole('button', { name: 'Next' }).click();
            await wiz.locator('#name').waitFor({ timeout: 20000 });
            await wiz.locator('#name').fill(name);
            await wiz.locator('#name').focus();
            return wiz;
        };
        await wizard('LibEnter');
        await win.keyboard.press('Enter');
        await win.keyboard.press('Enter');
        check('Enter twice creates the project', await until(win, async () => existsSync(join(ws.folder, 'LibEnter/LibEnter.csproj')) || existsSync(join(ws.folder, 'src/LibEnter/LibEnter.csproj')), 120));
        await win.waitForTimeout(3000); // deliberate: a second dotnet new must NOT start, nothing to wait for
        check('Enter twice runs one dotnet new', dotnetNew('LibEnter').length === 1, JSON.stringify(dotnetNew('LibEnter')));
        tree = await openSolutionExplorer(win);
        const wiz = await wizard('LibCreate');
        // Enter in the name box and a click on Create in the same moment (in the page: Playwright's click came after the wizard closed)
        await wiz.evaluate(() => {
            document.querySelector('#name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Create').click();
        });
        check('Enter plus Create creates the project', await until(win, async () => existsSync(join(ws.folder, 'LibCreate/LibCreate.csproj')) || existsSync(join(ws.folder, 'src/LibCreate/LibCreate.csproj')), 120));
        await win.waitForTimeout(3000); // deliberate: a second dotnet new must NOT start, nothing to wait for
        check('Enter plus Create runs one dotnet new', dotnetNew('LibCreate').length === 1, JSON.stringify(dotnetNew('LibCreate')));
        await runCommand(win, 'View: Close All Editors');
    });

    let manager;
    await part('(3) NuGet Browse: keys, install, README', async () => {
        manager = await openNuGetManager(win);
        if (!manager) throw new Error('the NuGet manager did not open');
        await search(win, manager, 'Serilog.Sinks');
        const rows = manager.locator('[role="option"]');
        await until(win, async () => await rows.count() >= 6, 60);
        // the package ids of the list (a row says "<id>by <authors><description>v<version>", an installed one its installed version too)
        const ids = async () => (await rows.allInnerTexts()).map(row => /^(.*?)\s*by /s.exec(row.trim())?.[1] ?? row.trim());
        const header = () => manager.locator('h2').first().innerText({ timeout: 2000 }).catch(() => '');
        const firstIds = (await ids()).slice(0, 6);
        console.log(`Browse lists: ${JSON.stringify(firstIds)}`);

        // Down/Up: the selected row moves and the details follow it
        await rows.nth(0).click();
        await until(win, async () => (await header()).length > 0, 20);
        const first = (await header()).trim();
        await win.keyboard.press('ArrowDown');
        await checkEventually('Down selects the next row', () => rows.nth(1).getAttribute('aria-selected', { timeout: 1000 }), selectedNow => selectedNow === 'true',
            { detail: () => 'the selected row is another one' });
        await checkEventually('and the details show its package', async () => ({ second: (await header()).trim(), row: await rows.nth(1).innerText({ timeout: 1000 }) }),
            ({ second, row }) => second !== first && row.includes(second), { detail: ({ second }) => `${first} -> ${second}` });
        await win.keyboard.press('ArrowUp');
        await checkEventually('Up selects the row before again, the details follow',
            async () => ({ selectedNow: await rows.nth(0).getAttribute('aria-selected', { timeout: 1000 }), shown: (await header()).trim() }),
            ({ selectedNow, shown }) => selectedNow === 'true' && shown === first);

        // README: five packages clicked fast, the README tab shows the last one's
        await manager.getByRole('button', { name: 'README', exact: true }).click();
        const clicked = [];
        for (let i = 1; i <= 5; i++) { await rows.nth(i).click(); clicked.push((await header()).trim()); }
        const last = (await header()).trim();
        const version = [...(await rows.nth(5).innerText()).matchAll(/\bv(\d+\.\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?)/g)].at(-1)?.[1];
        const readme = async (id, v) => {
            const res = await fetch(`https://api.nuget.org/v3-flatcontainer/${id.toLowerCase()}/${v}/readme`).catch(() => undefined);
            return res?.ok ? res.text() : undefined;
        };
        // A line of the README that is plain text (no picture, link, badge or HTML)
        const lineOf = markdown => markdown?.split('\n').map(line => line.replace(/^[#>*\-\s`]+/, '').replace(/[*_`]/g, '').trim())
            .find(line => line.length > 15 && !/[<[\]()!|]/.test(line));
        const expected = lineOf(await readme(last, version));
        const showsExpected = shown => !!expected && shown.includes(expected.replace(/\s+/g, ' '));
        const readmeText = async () => (await text(manager)).replace(/\s+/g, ' ');
        console.log(`README of ${last} ${version}: "${expected}"`);
        check('after five fast clicks the details show the last package', clicked.at(-1) === last && (await rows.nth(5).innerText()).includes(last), JSON.stringify(clicked));
        await checkEventually('the README tab shows the README of the package clicked last', readmeText, showsExpected,
            { timeout: 20000, detail: shown => `${last}: ${expected} | ${shown.slice(0, 400)}` });
        await win.waitForTimeout(2000); // deliberate: a late answer for an earlier click must NOT replace it, nothing to wait for
        const shown = await readmeText();
        check('and it stays (no late README of an earlier click)', showsExpected(shown), `${last}: ${expected} | ${shown.slice(0, 400)}`);

        // Install from Browse: the result list stays
        await rows.nth(0).click();
        await manager.getByRole('button', { name: 'Details', exact: true }).click().catch(() => {});
        const before = await ids();
        const id = (await header()).trim();
        await tickProject(manager, 'Shop.Core');
        await manager.getByRole('button', { name: 'Install', exact: true }).click();
        const csproj = join(ws.folder, 'src/Shop.Core/Shop.Core.csproj');
        check(`Install adds ${id} to Shop.Core`, await until(win, async () => readFileSync(csproj, 'utf8').includes(`Include="${id}"`), 180), readFileSync(csproj, 'utf8'));
        await checkEventually('after the install Browse still lists the same results',
            async () => ({ after: await ids(), browse: await manager.getByRole('tab', { name: 'Browse', exact: true }).getAttribute('aria-selected', { timeout: 1000 }) }),
            ({ after, browse }) => JSON.stringify(after) === JSON.stringify(before) && browse === 'true',
            { timeout: 10000, detail: ({ after }) => JSON.stringify({ before: before.slice(0, 6), after: after.slice(0, 6) }) });
    });

    await part('(3) NuGet Browse: an unreachable feed', async () => {
        // A source nobody answers on (the solution's nuget.config); the manager opened again reads it
        writeFileSync(join(ws.folder, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Unreachable" value="http://127.0.0.1:9/v3/index.json" />\n  </packageSources>\n</configuration>\n');
        // Closed with its tab's close button: keys pressed with the focus in a webview hung Playwright (keyboard.press never returned)
        await win.locator('.tab.active .tab-actions .action-label').first().click();
        await until(win, async () => !await findFrame(win, /Browse\s+Installed\s+Updates/, 1), 20);
        manager = await openNuGetManager(win);
        if (!manager) throw new Error('the NuGet manager did not open again');
        await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
        const source = manager.getByRole('combobox', { name: 'Package source', exact: true });
        await until(win, async () => await source.isEnabled({ timeout: 1000 }), 60);
        await source.click();
        await manager.getByRole('option', { name: 'Unreachable', exact: true }).click();
        // A source picked with an empty search box lists nothing yet: a search on it
        const box = manager.getByPlaceholder('Search for packages...');
        await box.fill('Serilog');
        await box.press('Enter');
        // Since 1.9 the note naming a feed that could not be read is an alert too: this one is the search's
        const alert = manager.getByRole('alert').filter({ hasText: /Search failed: / });
        check('"Search failed: ..." shows', await until(win, async () => /Search failed: /.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 90), await text(manager).then(t => t.slice(0, 300)));
        const shown = await alert.boundingBox({ timeout: 5000 }).catch(() => null);
        const tabs = await manager.getByRole('tab', { name: 'Browse', exact: true }).boundingBox();
        check('above the tabs', !!shown && !!tabs && shown.y < tabs.y, JSON.stringify({ shown, tabs }));
        const loading = () => manager.locator('[style*="loading-progress"]').count();
        check('the loading bar stops', await until(win, async () => await loading() === 0, 30), String(await loading()));
        await alert.getByRole('button', { name: 'Dismiss', exact: true }).click();
        check('Dismiss closes the message', await until(win, async () => await alert.count() === 0, 10));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }

await part('(4) a solution that fails to load', async () => {
    const broken = prepareWorkspace({});
    writeFileSync(join(broken.folder, 'Contoso.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj"\n</Solution>\n');
    const second = await launch(broken);
    second.win.setDefaultTimeout(30000);
    try {
        // The reason, in a notification: the file and what is wrong with it
        const toast = await waitForToast(second.win, /Could not load Contoso\.slnx: /, 60);
        check('"Could not load Contoso.slnx: ..." names the reason', !!toast, JSON.stringify(await toasts(second.win)));
        if (toast) console.log(`it says: ${(await toast.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
        // The Solution Explorer's frame (its empty state)
        const frame = await findFrame(second.win, /No solution|Could not load/, 60);
        check('the Solution Explorer shows its state for no loaded solution', !!frame);
        if (!frame) return;
        let loads = 0;
        second.win.on('framenavigated', f => { if (f.url().includes('fake.html')) loads++; });
        // Switching editors: two files opened, then Ctrl+PageDown back and forth
        for (const file of ['Program.cs', 'appsettings.json']) {
            await second.win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
            await second.win.keyboard.press('Control+p');
            if (!await quickInput(second.win)) throw new Error('Quick Open did not open');
            await second.win.keyboard.type(file);
            await pickQuick(second.win, new RegExp(`^${file.replace('.', '\\.')}`));
            await second.win.waitForTimeout(1500);
        }
        for (let i = 0; i < 6; i++) { await second.win.keyboard.press('Control+PageDown'); await second.win.waitForTimeout(700); }
        await second.win.waitForTimeout(2000); // deliberate: the frame must NOT load again, nothing to wait for
        check('switching editors does not load the Solution Explorer again', loads === 0, `${loads} loads`);
        check('its frame stays', !frame.isDetached());
    } catch (error) {
        await screenshotFailure(second.win);
        throw error;
    } finally { await second.app.close(); }
});
