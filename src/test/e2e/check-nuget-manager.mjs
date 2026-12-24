// manual-testing.md, NuGet manager: installed packages show their authors (also Serilog) and no "by Unknown"; the vulnerable and deprecated labels
// (Newtonsoft.Json 12.0.1, WindowsAzure.Storage 9.3.3) show a few seconds after the lists open, the details pane lists the advisory links and the
// alternative, the Vulnerable / Deprecated checkboxes narrow the list; the same in the Updates tab; Refresh keeps them; the Solution Explorer and the
// manager allow no `unsafe-eval` in their content security policy and both views work.
// Also: the transitive System.Net.Http and System.Text.RegularExpressions 4.3.0 labelled vulnerable (Shop.Legacy, a net472 project with
// NETStandard.Library 1.6.1: net472 does not have them in the box); no content security policy error while the tree and the manager
// are used (the console of the window and `securitypolicyviolation` events in the webviews, with a violation made on purpose at the
// end to show both are heard); a long unbreakable description (Microsoft.AspNetCore.TestHost 8.0.0: "...built from the source code at
// https://github.com/dotnet/aspnetcore/tree/<hash>") keeps its row within the list and is cut at two lines, also in a narrow window;
// the package list scrolls on its own with the mouse wheel on Browse, Installed, Updates and Consolidate in a short window, the page
// does not; on Browse a package the ticked project does not have leaves Uninstall disabled (#150), with it installed Update is
// disabled and Uninstall enabled, with a second project without it both Install and Uninstall are enabled. The labels with the network
// off: check-nuget-advisories.mjs (a local feed that goes off).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, openNuGetManager, expandPath, isolateHome, sh, check, part } from './lib.mjs';
import { button, openTab, packageRow, search, tickProject, until } from './cpm-lib.mjs';

const ws = prepareWorkspace({}, {
    'src/Shop.Legacy/Shop.Legacy.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="NETStandard.Library" Version="1.6.1" />\n  </ItemGroup>\n</Project>\n',
});
const slnx = join(ws.folder, 'Contoso.slnx');
writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('    <Project Path="src/Shop.Generators/', '    <Project Path="src/Shop.Legacy/Shop.Legacy.csproj" />\n    <Project Path="src/Shop.Generators/'));
// Other versions in Shop.Worker: packages to consolidate
const worker = join(ws.folder, 'src/Shop.Worker/Shop.Worker.csproj');
writeFileSync(worker, readFileSync(worker, 'utf8').replace('    <PackageReference Include="Microsoft.Extensions.Hosting" Version="10.0.11" />',
    ['Microsoft.Extensions.Hosting" Version="10.0.11', 'Newtonsoft.Json" Version="13.0.1', 'Serilog" Version="4.1.0', 'Microsoft.AspNetCore.TestHost" Version="8.0.1'].map(p => `    <PackageReference Include="${p}" />`).join('\n')));
isolateHome(ws);
for (const [id, version] of [['Newtonsoft.Json', '12.0.1'], ['WindowsAzure.Storage', '9.3.3'], ['Serilog', '4.2.0'], ['Microsoft.AspNetCore.TestHost', '8.0.0']]) {
    await sh(ws, `dotnet add src/Shop.Core/Shop.Core.csproj package ${id} --version ${version}`);
}
await sh(ws, 'dotnet restore Contoso.slnx');
const { app, win } = await launch(ws);

// Content security policy errors: the window's console (webviews report there too) and the webviews' own violation events
const cspMessages = [];
win.on('console', message => { if (/Content Security Policy|Refused to/i.test(message.text())) cspMessages.push(message.text()); });
const armed = new WeakSet();
const armCsp = async () => {
    for (const frame of win.frames()) {
        if (!frame.url().includes('fake.html') || armed.has(frame)) continue;
        if (await frame.evaluate(() => { window.__csp ??= []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); return true; }).catch(() => false)) armed.add(frame);
    }
};
win.on('framenavigated', () => { void armCsp(); });
const cspViolations = async () => (await Promise.all(win.frames().filter(f => f.url().includes('fake.html')).map(f => f.evaluate(() => window.__csp ?? []).catch(() => [])))).flat();

/** The package list's scroll container (the nearest ancestor of a row that scrolls) and the page's scroll position */
const listScroll = row => row.evaluate(e => {
    let box = e.parentElement;
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    return { top: box?.scrollTop ?? -1, height: box?.clientHeight ?? 0, scrollHeight: box?.scrollHeight ?? 0, width: box?.clientWidth ?? 0, page: document.scrollingElement.scrollTop };
});
const resetScroll = row => row.evaluate(e => { let box = e.parentElement; while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement; if (box) box.scrollTop = 0; });
const setWindowSize = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setSize(w, h); }, [width, height]);

try {
    const tree = await openSolutionExplorer(win);
    await armCsp();
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
    check('the Solution Explorer has rows', await tree.locator('[data-vscode-context]').count() > 0);
    const csp = async frame => frame.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content', { timeout: 3000 }).catch(() => undefined);
    const treeCsp = await csp(tree);
    check('the Solution Explorer allows no unsafe-eval', !!treeCsp && !/unsafe-eval/.test(treeCsp), String(treeCsp));

    const manager = await openNuGetManager(win);
    check('the manager opens', !!manager);
    const managerCsp = await csp(manager);
    check('the manager allows no unsafe-eval', !!managerCsp && !/unsafe-eval/.test(managerCsp), String(managerCsp));
    await manager.getByRole('tab', { name: 'Installed' }).click();
    await manager.getByText(/Top-level packages \(\d+\)/).waitFor({ timeout: 60000 });

    const waitFor = async (re, seconds = 60) => { for (let i = 0; i < seconds; i++) { if (re.test(await manager.locator('body').innerText({ timeout: 1000 }).catch(() => ''))) return true; await win.waitForTimeout(1000); } return false; };
    // Authors
    await waitFor(/Serilogby /);
    const item = id => manager.locator('div').filter({ hasText: new RegExp(`^${id.replace('.', '\\.')}by `) }).last();
    const text = await manager.locator('body').innerText();
    check('Serilog shows its authors', /Serilogby \S/.test(text), text.slice(0, 600));
    check('no "by Unknown"', !/by Unknown/.test(text));

    // Labels, a few seconds after the lists open
    check('Newtonsoft.Json is labelled "vulnerable: high"', await waitFor(/Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i), (await manager.locator('body').innerText()).slice(0, 800));
    check('WindowsAzure.Storage is labelled "deprecated"', await waitFor(/WindowsAzure\.Storage[\s\S]{0,1500}?deprecated/i));

    // Details: the advisory links and the alternative
    await manager.getByText('Newtonsoft.Json', { exact: true }).first().click();
    const links = () => manager.locator('a[href*="advisories"], a[href*="GHSA"]').count();
    check('the details of Newtonsoft.Json list the advisory links', await until(win, async () => await links() > 0, 15), (await manager.locator('body').innerText()).slice(-800));
    await manager.getByText('WindowsAzure.Storage', { exact: true }).first().click();
    const replacementNamed = details => /(use|instead)[\s\S]{0,80}Azure\.Storage|Azure\.Storage\.Common/i.test(details) && /deprecated/i.test(details);
    check('the details of WindowsAzure.Storage name the replacement', await until(win, async () => replacementNamed(await manager.locator('body').innerText({ timeout: 1000 })), 15), (await manager.locator('body').innerText()).slice(-800));

    // The filter checkboxes
    const countItems = async () => (await manager.getByText(/Top-level packages \((\d+)\)/).first().innerText()).match(/\d+/)[0];
    const all = await countItems();
    await manager.getByText('Vulnerable', { exact: true }).click();
    await until(win, async () => Number(await countItems()) < Number(all), 10);
    const vulnerable = await countItems();
    check('Vulnerable narrows the list', Number(vulnerable) < Number(all) && Number(vulnerable) >= 1, `${all} -> ${vulnerable}`);
    const firstItem = async () => (await manager.locator('body').innerText()).split(/Top-level packages \(\d+\)\s*/)[1]?.split('\n')[0] ?? '';
    check('only Newtonsoft.Json is left', Number(vulnerable) === 1 && /^Newtonsoft\.Json/.test(await firstItem()), await firstItem());
    await manager.getByText('Vulnerable', { exact: true }).click();
    await manager.getByText('Deprecated', { exact: true }).click();
    const deprecatedRows = () => manager.locator('[role=option]').allInnerTexts();
    check('Deprecated narrows the list to the deprecated ones, WindowsAzure.Storage among them',
        await until(win, async () => Number(await countItems()) < Number(all) && (await deprecatedRows()).some(row => row.startsWith('WindowsAzure.Storage')), 10),
        `${await countItems()} ${JSON.stringify((await deprecatedRows()).map(row => row.split('\n')[0]))}`);
    await manager.getByText('Deprecated', { exact: true }).click();
    await win.waitForTimeout(500);

    // Updates and Refresh
    await manager.getByRole('tab', { name: 'Updates' }).click();
    check('Updates shows the labels too', await waitFor(/Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i, 60));
    await manager.getByRole('tab', { name: 'Installed' }).click();
    await manager.locator('span[title="Refresh"] button').click();
    await win.waitForTimeout(3000);
    check('after Refresh the labels come back', await waitFor(/Newtonsoft\.Json[\s\S]{0,400}?vulnerable: high/i, 60));

    await part('the transitive System.Net.Http and System.Text.RegularExpressions of a net472 project are labelled vulnerable', async () => {
        const transitive = manager.getByText(/Transitive packages \(\d+\)/).first();
        await transitive.waitFor({ timeout: 30000 });
        if (await transitive.getAttribute('aria-expanded') === 'false') await transitive.click();
        await win.waitForTimeout(800);
        for (const id of ['System.Net.Http', 'System.Text.RegularExpressions']) {
            const row = packageRow(manager, id);
            const labelled = await until(win, async () => /vulnerable: high/.test(await row.innerText({ timeout: 1000 })), 60);
            check(`${id} (4.3.0) is listed as transitive and labelled "vulnerable: high"`, labelled, await row.innerText().catch(e => e.message));
        }
        await transitive.click();
    });

    await part('a long unbreakable description stays within the list, cut at two lines', async () => {
        const measure = async () => {
            const row = packageRow(manager, 'Microsoft.AspNetCore.TestHost');
            await row.waitFor({ timeout: 60000 });
            await until(win, async () => /github\.com\/dotnet\/\w+\/tree\//.test(await row.innerText({ timeout: 1000 })), 30);
            const list = await listScroll(row);
            return row.evaluate((e, listWidth) => {
                const description = [...e.querySelectorAll('div')].find(d => getComputedStyle(d).webkitLineClamp === '2');
                const style = description && getComputedStyle(description);
                const box = description?.getBoundingClientRect();
                let list = e.parentElement;
                while (list && !/(auto|scroll)/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
                // The package id (one word, not wrapped) and the column it is in: how far the id alone goes past its column
                const id = [...e.querySelectorAll('span')].find(s => s.textContent === 'Microsoft.AspNetCore.TestHost');
                const idOverflow = id ? Math.max(0, id.getBoundingClientRect().right - id.parentElement.getBoundingClientRect().right) : 0;
                return {
                    row: e.scrollWidth, rowBox: e.getBoundingClientRect().width, list: listWidth, listRight: list.getBoundingClientRect().right, idOverflow,
                    description: description?.textContent.slice(0, 160), right: box?.right, overflow: description && description.scrollWidth - description.clientWidth,
                    height: box?.height, line: style && parseFloat(style.lineHeight), column: description?.clientWidth,
                };
            }, list.width);
        };
        // The text the description wraps in: "...built from the source code at https://github.com/dotnet/<repo>/tree/<hash>"
        const longText = m => !!m.description && /github\.com\/dotnet\/\w+\/tree\//.test(m.description);
        const descriptionFits = m => longText(m) && m.overflow <= 0 && m.right <= m.listRight + 1 && m.height <= m.line * 2 + 1;
        // The row's content may go past the list only by what the package id goes past its column: a one-word id is not wrapped (as in
        // Visual Studio), and with the Updates tab's checkbox and Windows' wider font it does not fit a list of 252 px (run 50408482202:
        // content 276 px, the description within the list); anything else wider than the list fails
        const fits = m => descriptionFits(m) && m.rowBox <= m.list + 1 && m.row <= m.list + 1 + m.idOverflow;
        for (const tab of ['Installed', 'Updates']) {
            await openTab(win, manager, tab);
            const m = await measure();
            check(`${tab}: Microsoft.AspNetCore.TestHost's row is not wider than the list (but for the id), its description at most two lines`, fits(m), JSON.stringify(m));
            if (m.idOverflow > 0) console.log(`NOTE  ${tab} at ${m.list} px: the package id goes ${Math.round(m.idOverflow)} px past its column`);
        }
        // A narrow editor: the window made narrow. The version moves below the text, so the id and the description wrap within the row
        // (the version kept its width and left the text a column of 13 px, out of which the description and the id ran: run 50849233668)
        await setWindowSize(760, 900);
        const narrowFits = m => descriptionFits(m) && m.idOverflow <= 1 && m.rowBox <= m.list + 1 && m.row <= m.list + 1;
        for (const tab of ['Installed', 'Updates']) {
            await openTab(win, manager, tab);
            // the layout follows the new window size a moment later
            let m;
            await until(win, async () => narrowFits(m = await measure()), 10);
            check(`${tab} in a narrow window (list ${m.list} px): the id and the description wrap within the row, the description two lines at most`,
                narrowFits(m), JSON.stringify(m));
        }
    });

    await part('the package list scrolls with the mouse wheel on its own, also in a short window', async () => {
        await setWindowSize(1200, 520);
        await win.waitForTimeout(1500);
        await search(win, manager, 'json');
        for (const tab of ['Browse', 'Installed', 'Updates', 'Consolidate']) {
            if (tab !== 'Browse') await openTab(win, manager, tab);
            const row = manager.locator('[role=option]').first();
            await row.waitFor({ timeout: 60000 });
            await resetScroll(row);
            const before = await listScroll(row);
            check(`${tab}: the list is longer than its box (${await manager.locator('[role=option]').count()} packages)`, before.scrollHeight > before.height, JSON.stringify(before));
            const box = await row.boundingBox();
            await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await win.mouse.wheel(0, 300);
            let after;
            await until(win, async () => (after = await listScroll(row)).top > 0, 5);
            check(`${tab}: the mouse wheel scrolls the list, the page stays`, after.top > 0 && after.page === 0 && before.page === 0, JSON.stringify({ before, after }));
        }
        await setWindowSize(1600, 1000);
    });

    await part('no content security policy error while the tree and the manager are used', async () => {
        // Use both: the tree (expanded above, a project's Dependencies), the manager (search, install a package)
        await expandPath(win, tree, ['Dependencies']);
        await armCsp();
        await search(win, manager, 'Humanizer.Core');
        await packageRow(manager, 'Humanizer.Core').click();
        await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });
        await tickProject(manager, 'Shop.Core');
        // #150, as in Visual Studio: Uninstall is disabled while no selected project has the package
        const enabled = name => button(manager, name).isEnabled().catch(() => undefined);
        check('Browse, a package Shop.Core does not have: Install enabled, Uninstall disabled',
            await until(win, async () => await enabled('Install') === true && await enabled('Uninstall') === false, 15),
            `Install ${await enabled('Install')}, Uninstall ${await enabled('Uninstall')}`);
        await button(manager, 'Install').click();
        const project = join(ws.folder, 'src/Shop.Core/Shop.Core.csproj');
        check('the install went through', await until(win, async () => readFileSync(project, 'utf8').includes('Humanizer.Core'), 120), readFileSync(project, 'utf8'));
        check('installed in Shop.Core, its version selected: Update disabled, Uninstall enabled',
            await until(win, async () => await enabled('Update') === false && await enabled('Uninstall') === true, 60),
            `Update ${await enabled('Update')}, Uninstall ${await enabled('Uninstall')}`);
        // With Shop.Worker (without it) ticked too: Install for Shop.Worker, Uninstall for Shop.Core
        await tickProject(manager, 'Shop.Worker');
        check('Shop.Core with it and Shop.Worker without: Install and Uninstall enabled',
            await until(win, async () => await enabled('Install') === true && await enabled('Uninstall') === true, 15),
            `Install ${await enabled('Install')}, Uninstall ${await enabled('Uninstall')}`);
        await tickProject(manager, 'Shop.Worker', false);
        await win.waitForTimeout(3000); // deliberate: no violation may come within 3 s of the install (there is no state to wait for)
        const seen = [...cspMessages];
        const violations = await cspViolations();
        check('no content security policy message in the console', seen.length === 0, JSON.stringify(seen));
        check('no securitypolicyviolation in the webviews', violations.length === 0, JSON.stringify(violations));
        // The listeners hear a violation: an inline script without the page's nonce is refused (Playwright's own evaluate is not subject to
        // the policy, a script element it adds is)
        await manager.evaluate(() => { const script = document.createElement('script'); script.textContent = 'window.__ran = 1'; document.body.appendChild(script); });
        await until(win, async () => (await cspViolations()).length > 0, 10);
        const heard = (await cspViolations()).length > 0;
        const logged = cspMessages.length > seen.length;
        check('a violation made on purpose is heard (so none were missed)', heard, `event ${heard}, console ${logged}`);
        if (!logged) console.log('NOTE  the window\'s console did not get the webview\'s violation; the webviews\' own events are what counts');
    });
} finally { await app.close(); }
