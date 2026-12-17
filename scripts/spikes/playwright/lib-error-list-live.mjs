// docs/error-list.md, "Where the entries come from": live for open files, like Visual Studio's "Build + IntelliSense". After a build (CS0168 in
// Order.cs line 15, CS8602 in PriceCalculator.cs line 9), fixing CS0168 in the open Order.cs takes it off the Error List and the tree at once,
// without a build; it does not come back when the file is saved and closed. An error typed into the open file shows without a build and stays
// after the file is closed; the next build lists the build's result again. PriceCalculator.cs, never opened, keeps the build's entry throughout.
// Run by check-error-list-live.mjs (Microsoft's C# extension in CI) and check-error-list-live-open-vsx.mjs (muhammad-sammy.csharp from Open VSX).
import { execSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, expandPath, rowByName, runCommand } from './lib.mjs';
import { waitForCSharp } from './lib-refactor.mjs';

/** The check with the C# extension that `csharp` names for launch (true: the one installed, 'open-vsx': muhammad-sammy.csharp) */
export async function errorListLive(csharp) {
    const ws = prepareWorkspace({});
    execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
    const { app, win } = await launch(ws, { csharp });
    const dll = join(ws.folder, 'src/Shop.Web/bin/Debug/net10.0/Shop.Web.dll');
    const frameWith = async selector => {
        for (let i = 0; i < 60; i++) {
            for (const f of win.frames()) if (await f.locator(selector).count().catch(() => 0) > 0) return f;
            await win.waitForTimeout(500);
        }
        throw new Error(`no frame with ${selector}`);
    };
    const goToLine = async line => {
        await win.keyboard.press('Control+g');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(String(line));
        await win.waitForTimeout(500);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
    };
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('the C# language server loaded the solution', await waitForCSharp(ws, win));

        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
        await runCommand(win, 'Show Error List');
        const el = await frameWith('table tbody tr.row');
        const codes = async () => (await el.locator('tbody tr.row td:nth-child(2)').allInnerTexts()).sort();
        const waitFor = async (expected, seconds = 60) => {
            for (let i = 0; i < seconds * 2 && JSON.stringify(await codes()) !== JSON.stringify(expected); i++) await win.waitForTimeout(500);
            return codes();
        };
        let listed = await waitFor(['CS0168', 'CS8602'], 90);
        check('after the build: CS0168 and CS8602', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));

        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
        const orderMarked = () => rowByName(tree, 'Order.cs').locator('.diagnostic-warning').count();
        check('the tree marks Order.cs', await orderMarked() > 0);

        // Open Order.cs at the warning (double-click on the row) and give the language server time to report on it
        await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
        await win.waitForTimeout(5000);
        listed = await codes();
        check('opened: CS0168 is still listed (the language server reports it too)', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));

        // Fix it: delete the line `int unused;` (the cursor is on it), not saved, no build
        await goToLine(15);
        await win.keyboard.press('Control+Shift+k');
        listed = await waitFor(['CS8602']);
        check('fixed in the open file: CS0168 leaves at once, CS8602 (file not open) stays', JSON.stringify(listed) === '["CS8602"]', JSON.stringify(listed));
        for (let i = 0; i < 10 && await orderMarked() > 0; i++) await win.waitForTimeout(500);
        check('the tree no longer marks Order.cs', await orderMarked() === 0);

        // Saved and closed: the build's CS0168 does not come back
        await win.keyboard.press('Control+s');
        await win.waitForTimeout(1000);
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(6000);
        listed = await codes();
        check('saved and closed: CS0168 does not come back', JSON.stringify(listed) === '["CS8602"]', JSON.stringify(listed));
        check('closed: the tree still does not mark Order.cs', await orderMarked() === 0);

        // Open again in two editors, type the error back in: it shows without a build; closing one editor keeps it
        await win.keyboard.press('Control+p');
        await win.keyboard.type('Order.cs');
        await win.waitForTimeout(1000);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(3000);
        await goToLine(15);
        await win.keyboard.press('Home');
        await win.keyboard.type('int unused2;');
        await win.keyboard.press('Enter');
        listed = await waitFor(['CS0168', 'CS8602']);
        check('an error typed into the open file is listed without a build', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));
        await win.keyboard.press('Control+s');
        await win.waitForTimeout(1000);
        const orderTabs = () => win.locator('.tab[aria-label*="Order.cs"]').count();
        await runCommand(win, 'View: Split Editor Right');
        await win.waitForTimeout(1500);
        check('Order.cs is open in two editors', await orderTabs() === 2, String(await orderTabs()));
        await win.keyboard.press('Control+w');
        await win.waitForTimeout(4000);
        check('one of them closed', await orderTabs() === 1, String(await orderTabs()));
        listed = await codes();
        check('open in two editors, one closed: still listed once', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));

        // Closed with the error: the last live result stays
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(6000);
        listed = await codes();
        check('closed with the error: CS0168 stays', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));
        const text = await el.locator('tbody tr.row', { hasText: 'CS0168' }).innerText().then(t => t.replace(/\s+/g, ' '), () => '');
        check("it is the live one (unused2), not the old build's", /unused2/.test(text), text);

        // The next build: the build's result
        const before = statSync(dll).mtimeMs;
        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 90 && statSync(dll).mtimeMs === before; i++) await win.waitForTimeout(2000);
        await win.waitForTimeout(3000);
        listed = await waitFor(['CS0168', 'CS8602'], 120);
        check('after the next build: CS0168 and CS8602', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));
    } finally { await app.close(); }
}
