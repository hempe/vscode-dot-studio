// docs/error-list.md, "Where the entries come from": live for open files, like Visual Studio's "Build + IntelliSense". After a build (CS0168 in
// Order.cs line 15, CS8602 in PriceCalculator.cs line 9), fixing CS0168 in the open Order.cs takes it off the Error List and the tree at once,
// without a build; it does not come back when the file is saved and closed. An error typed into the open file shows without a build and stays
// after the file is closed; the next build lists the build's result again. PriceCalculator.cs, never opened, keeps the build's entry throughout.
// Run by check-error-list-live.mjs (Microsoft's C# extension in CI) and check-error-list-live-open-vsx.mjs (muhammad-sammy.csharp from Open VSX).
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, expandPath, rowByName, runCommand, pickQuick, part, terminalText, closeActiveEditor, appFramework } from './lib.mjs';
import { waitForCSharp } from './lib-refactor.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

/** The check with the C# extension that `csharp` names for launch (true: the one installed, 'open-vsx': muhammad-sammy.csharp) */
export async function errorListLive(csharp) {
    const ws = prepareWorkspace({});
    execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
    const { app, win } = await launch(ws, { csharp });
    const dll = join(ws.folder, `src/Shop.Web/bin/Debug/${tfm}/Shop.Web.dll`);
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
        // #204: sampled every 100 ms for 5 s, not only at the end: the build's entry must not leave for a moment while the language
        // server's first report parts for the file (an empty one before its compiler warnings) arrive
        await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
        const seen = [JSON.stringify(await codes())];
        for (const until = Date.now() + 5000; Date.now() < until;) {
            await win.waitForTimeout(100); // deliberate: the list must stay as it was while the language server reports on the opened file
            const now = JSON.stringify(await codes());
            if (now !== seen.at(-1)) seen.push(now);
        }
        check('opened: CS0168 stays listed throughout, also while the language server reports on the file (#204)',
            seen.length === 1 && seen[0] === '["CS0168","CS8602"]', seen.join(' -> '));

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
        await win.waitForTimeout(6000); // deliberate: CS0168 must not come back once the closed file's live result is dropped (nothing to wait for)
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
        await checkEventually('Order.cs is open in two editors', orderTabs, n => n === 2);
        await closeActiveEditor(win);
        await checkEventually('one of them closed', orderTabs, n => n === 1);
        await win.waitForTimeout(4000); // deliberate: closing one of the two editors must not take CS0168 off the list (nothing to wait for)
        listed = await codes();
        check('open in two editors, one closed: still listed once', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));

        // Closed with the error: the last live result stays
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(6000); // deliberate: closed with the error, the last live result must stay (nothing to wait for)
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

/**
 * docs/error-list.md, "Where the entries come from": build tasks of your own in .vscode/tasks.json count as builds. "my build" (a shell
 * `dotnet build`, the default build task: Ctrl+Shift+B) and "my msbuild" (`dotnet msbuild` as a process, in no group, its problem matcher
 * written as `{ "base": "$msCompile" }`, which the task API does not report by name: it counts by its command). Each time: CS0168 is fixed
 * live in the open Order.cs, saved and closed (it leaves the Error List), then written back into the closed file on disk (no build: it
 * stays away); the task's build brings the closed file's changed result back. CS8602 (PriceCalculator.cs, never opened) stays.
 * Both tasks write one line per message, as the extension's own builds do (dotnetTaskProvider.ts, buildEnvironment.ts): ForceNoAlign (as
 * in the tasks.json the C# extension generates) and -tl:off (`dotnet build` uses the terminal logger in a terminal, which ignores
 * ForceNoAlign). Otherwise, on Windows, a message in a long path is broken at the terminal's width and `$msCompile` reads
 * `\Order.cs(15,13): warning ...` with no folder (Miscellaneous Files, cannot be opened): docs/error-list.md.
 * On Windows the shell task's lines can still arrive broken at the terminal's width (#70), its path cut to `\Order.cs`: the Error List
 * then takes the one file of that name in the solution (Order.cs and PriceCalculator.cs are the sample's only ones), so the steps
 * that need the build's path are plain checks on every system.
 */
export async function errorListLiveTasks(csharp) {
    const ws = prepareWorkspace({});
    const tasksJson = join(ws.folder, '.vscode/tasks.json');
    const tasks = JSON.parse(readFileSync(tasksJson, 'utf8'));
    tasks.tasks.push(
        { label: 'my build', type: 'shell', command: 'echo ran > my-build-ran.txt; dotnet build Contoso.slnx -tl:off /property:GenerateFullPaths=true "/consoleloggerparameters:NoSummary;ForceNoAlign"',
            group: { kind: 'build', isDefault: true }, problemMatcher: '$msCompile' },
        { label: 'my msbuild', type: 'process', command: 'dotnet', args: ['msbuild', 'Contoso.slnx', '-tl:off', '/property:GenerateFullPaths=true', '/consoleloggerparameters:NoSummary;ForceNoAlign'],
            problemMatcher: { base: '$msCompile' } },
    );
    writeFileSync(tasksJson, JSON.stringify(tasks, null, 4));
    const order = join(ws.folder, 'src/Shop.Core/Orders/Order.cs');
    const original = readFileSync(order, 'utf8');
    execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
    const { app, win } = await launch(ws, { csharp });
    const dll = join(ws.folder, `src/Shop.Core/bin/Debug/${tfm}/Shop.Core.dll`);
    const frameWith = async selector => {
        for (let i = 0; i < 60; i++) {
            for (const f of win.frames()) if (await f.locator(selector).count().catch(() => 0) > 0) return f;
            await win.waitForTimeout(500);
        }
        throw new Error(`no frame with ${selector}`);
    };
    const written = () => existsSync(dll) ? statSync(dll).mtimeMs : 0;
    /** The task's terminal when its last build ended: what `$msCompile` read (printed when an entry lost its folder) */
    let output = '';
    /** Runs a build and waits until Shop.Core.dll is written again and the task has ended (its problem matcher has delivered all and
     *  cleared the entries of the build before: the dll is written before that) */
    const build = async start => {
        const before = written();
        await start();
        for (let i = 0; i < 120 && written() === before; i++) await win.waitForTimeout(1000);
        // The task has ended when its terminal's last line says so (the previous run's line is further up by now)
        const ended = text => /Terminal will be reused|press any key to close/i.test(text.trim().split('\n').pop() ?? '');
        for (let i = 0; i < 60 && !ended(output = await terminalText(win)); i++) await win.waitForTimeout(1000);
        await win.waitForTimeout(1000);
        // #70: the whole terminal, not only its rows on the screen (the warnings have scrolled out of them by now, which made the
        // capture empty on Windows): Select All and Copy, as a person would. A line the terminal wraps itself comes back as one line,
        // a line break in the output stays one
        const copied = await terminalBuffer();
        if (copied) output = copied;
        return written() !== before;
    };
    const terminalBuffer = async () => {
        await app.evaluate(({ clipboard }) => clipboard.writeText('')).catch(() => {});
        await win.locator('.terminal-wrapper.active .xterm-screen').first().click({ timeout: 5000 }).catch(() => {});
        await runCommand(win, 'Terminal: Select All').catch(() => {});
        await runCommand(win, 'Terminal: Copy Selection').catch(() => {});
        return (await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '')).replace(/\r\n/g, '\n');
    };
    const ctrlShiftB = async () => {
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+Shift+b');
    };
    const runTask = async () => {
        await runCommand(win, 'Tasks: Run Task');
        await pickQuick(win, /^my msbuild\b/, 30);
    };
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('the C# language server loaded the solution', await waitForCSharp(ws, win));

        check('Ctrl+Shift+B builds', await build(ctrlShiftB));
        check('with the default build task of tasks.json, "my build"', existsSync(join(ws.folder, 'my-build-ran.txt')));
        await runCommand(win, 'Show Error List');
        const el = await frameWith('table tbody tr.row');
        const codes = async () => (await el.locator('tbody tr.row td:nth-child(2)').allInnerTexts()).sort();
        const waitFor = async (expected, seconds = 60) => {
            for (let i = 0; i < seconds * 2 && JSON.stringify(await codes()) !== JSON.stringify(expected); i++) await win.waitForTimeout(500);
            return codes();
        };
        // The error back in the closed file, on disk (no build yet: it stays away); also after a failed step, so the next task starts from it
        const writeBack = async () => {
            await runCommand(win, 'View: Close All Editors');
            await win.waitForTimeout(3000);
            writeFileSync(order, original);
            await win.waitForTimeout(6000);
        };
        /** The build's CS0168 knows its file: listed under its project, not Miscellaneous Files (what a path cut at the terminal's width
         *  gives); on a failure the path the problem matcher gave (the File cell's tooltip) */
        /** Every row: code, project and the path the problem matcher gave (the File cell's tooltip) */
        const rows = async () => el.locator('tbody tr.row').evaluateAll(trs => trs.map(tr =>
            [...tr.querySelectorAll('td')].slice(1, 5).map((td, i) => i === 3 ? td.getAttribute('title') : td.textContent?.trim()).filter((_, i) => i !== 1).join(' | ')));
        /** The task's terminal lines with the warnings, as they are (a line broken in a path shows here) */
        const warningLines = () => {
            // with the line before each (where a path broken by a line break would have its folders)
            const lines = output.split('\n');
            return JSON.stringify(lines.flatMap((l, i) => /CS0168|CS8602|Order\.cs|PriceCalculator\.cs/.test(l) ? [...(i > 0 ? [`(before) ${lines[i - 1]}`] : []), l] : []));
        };
        const expectInProject = async when => {
            const project = (await el.locator('tbody tr.row', { hasText: 'CS0168' }).locator('td:nth-child(4)').innerText().catch(() => '')).trim();
            check(`${when}: the build's CS0168 is in Shop.Core`, project === 'Shop.Core', `${project}; rows ${JSON.stringify(await rows())}; terminal ${warningLines()}`);
        };
        let listed = await waitFor(['CS0168', 'CS8602'], 90);
        check('after "my build": CS0168 and CS8602', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));

        for (const [name, start] of [['the task "my msbuild" (dotnet msbuild, no group, { "base": "$msCompile" })', runTask], ['Ctrl+Shift+B ("my build")', ctrlShiftB]]) {
            // A step that throws (a locator's timeout) is a FAIL with a screenshot (pw-fail-<name>.png), and the next task still runs
            await part(name, async () => {
                // Fixed live in the open file, saved and closed: CS0168 leaves without a build. The task's terminal took the panel: the
                // Error List shown again first
                await runCommand(win, 'Show Error List');
                await win.waitForTimeout(1000);
                await expectInProject(`before ${name}`);
                await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
                const opened = await win.locator('.tab.active', { hasText: 'Order.cs' }).waitFor({ timeout: 15000 }).then(() => true, () => false);
                check(`before ${name}: double-clicking CS0168 opens Order.cs`, opened, JSON.stringify(await win.locator('.tab').allInnerTexts()));
                if (opened) {
                    await win.waitForTimeout(3000);
                    await win.keyboard.press('Control+g');
                    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                    await win.keyboard.type('15');
                    await win.keyboard.press('Enter');
                    await win.waitForTimeout(500);
                    await win.keyboard.press('Control+Shift+k');
                    await win.keyboard.press('Control+s');
                    listed = await waitFor(['CS8602']);
                    check(`before ${name}: fixed in the open file, CS0168 leaves`, JSON.stringify(listed) === '["CS8602"]', JSON.stringify(listed));
                }
                await writeBack();
                if (opened) {
                    listed = await codes();
                    check(`before ${name}: written back into the closed file, CS0168 does not show without a build`, JSON.stringify(listed) === '["CS8602"]', JSON.stringify(listed));
                }
                check(`${name} builds`, await build(start));
                listed = await waitFor(['CS0168', 'CS8602'], 90);
                check(`${name} counts as a build: the closed file's changed result (CS0168) shows`, JSON.stringify(listed) === '["CS0168","CS8602"]',
                    `${JSON.stringify(listed)}; rows ${JSON.stringify(await rows())}; terminal ${warningLines()}`);
                await expectInProject(`after ${name}`);
            });
        }
    } finally { await app.close(); }
}
