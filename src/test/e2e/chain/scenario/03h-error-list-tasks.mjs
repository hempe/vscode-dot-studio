// Chapter 3, part h: build tasks of your own in .vscode/tasks.json count as builds for the Error List (lib-error-list-live.mjs's
// errorListLiveTasks, run by check-error-list-live-tasks.mjs; moved in nearly as it was, its assertions recorded with ctx.record). "my build"
// (a shell `dotnet build`, the default build task: Ctrl+Shift+B) and "my msbuild" (`dotnet msbuild` as a process, in no group, its problem
// matcher written as `{ "base": "$msCompile" }`). Each time: CS0168 is fixed live in the open Order.cs, saved and closed (it leaves the
// Error List), then written back into the closed file on disk (no build: it stays away); the task's build brings the closed file's changed
// result back. CS8602 (PriceCalculator.cs, never opened) stays. A detour: tasks.json and Order.cs go back afterwards.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { debugOutput, fresh, json, recorded, tfm } from '../steps-lib.mjs';

const ORDER = 'src/Shop.Core/Orders/Order.cs';
const TASKS = [
    { label: 'my build', type: 'shell', command: 'echo ran > my-build-ran.txt; dotnet build Contoso.slnx -tl:off /property:GenerateFullPaths=true "/consoleloggerparameters:NoSummary;ForceNoAlign"',
        group: { kind: 'build', isDefault: true }, problemMatcher: '$msCompile' },
    { label: 'my msbuild', type: 'process', command: 'dotnet', args: ['msbuild', 'Contoso.slnx', '-tl:off', '/property:GenerateFullPaths=true', '/consoleloggerparameters:NoSummary;ForceNoAlign'],
        problemMatcher: { base: '$msCompile' } },
];
/** The C# extension's logs of this run */
function csharpLog(ctx) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            if (entry.isDirectory()) walk(join(dir, entry.name));
            else if (entry.name.includes('C#') && entry.name.endsWith('.log')) out.push(readFileSync(join(dir, entry.name), 'utf8'));
        }
    };
    walk(join(ctx.ws.work, 'profile', 'logs'));
    return out.join('\n');
}

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    steps: [
        {
            id: '3.60', title: 'Build tasks of tasks.json count as builds: "my build" (Ctrl+Shift+B) and "my msbuild" bring a closed file\'s changed result back', budget: 900, detour: true,
            tour: {
                do: 'Add the tasks "my build" (the default build task) and "my msbuild" to .vscode/tasks.json; press **Ctrl+Shift+B**; double-click CS0168, delete its line and save; write the line back into the closed file; run **my msbuild**; the same again with Ctrl+Shift+B.',
                expect: 'Each task builds; CS0168 leaves when fixed in the open file, does not come back when written into the closed file, and is back (in Shop.Core) after the task\'s build; CS8602 stays.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const win = ctx.win;
                const tasksJson = ctx.at('.vscode/tasks.json');
                const tasks = existsSync(tasksJson) ? JSON.parse(readFileSync(tasksJson, 'utf8')) : { version: '2.0.0', tasks: [] };
                tasks.tasks = [...(tasks.tasks ?? []).map(task => task.group?.isDefault ? { ...task, group: { kind: 'build' } } : task), ...TASKS];
                writeFileSync(tasksJson, JSON.stringify(tasks, null, 4));
                const original = readFileSync(ctx.at(ORDER), 'utf8');
                const dll = ctx.at(debugOutput('src/Shop.Core', 'Shop.Core'));
                const written = () => existsSync(dll) ? statSync(dll).mtimeMs : 0;
                ctx.record('server-loaded', await ctx.waitFor(() => /Completed \(re\)load of \d+ project/.test(csharpLog(ctx)), 120, 1000), csharpLog(ctx).split('\n').slice(-4).join('\n'));
                /** Runs a build and waits until Shop.Core.dll is written again and the task has ended */
                const build = async start => {
                    const before = written();
                    await start();
                    const ok = await ctx.waitFor(() => written() !== before, 120, 1000);
                    const ended = text => /Terminal will be reused|press any key to close/i.test(text.trim().split('\n').pop() ?? '');
                    await ctx.waitFor(async () => ended(await ctx.L.terminalText(win)), 60, 1000);
                    return ok;
                };
                const ctrlShiftB = async () => {
                    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
                    await win.keyboard.press('Control+Shift+b');
                };
                const runTask = async () => {
                    await ctx.L.runCommand(win, 'Tasks: Run Task');
                    await ctx.L.pickQuick(win, /^my msbuild\b/, 30);
                };
                // Shop.Core compiles again (the chapter built it already: an up-to-date project gives no warnings, the check's copy was not
                // built yet)
                // (its intermediate assembly deleted: a touched source alone did not make it compile again, r4/r5)
                const recompile = () => {
                    const now = new Date();
                    for (const file of [ORDER, 'src/Shop.Core/Pricing/PriceCalculator.cs']) utimesSync(ctx.at(file), now, now);
                    rmSync(ctx.at('src/Shop.Core/obj/Debug', tfm(), 'Shop.Core.dll'), { force: true });
                };
                const taskEnded = async () => /Terminal will be reused|press any key to close/i.test((await ctx.L.terminalText(win)).trim().split('\n').pop() ?? '');
                // VS Code reads the changed tasks.json a moment later: until then Ctrl+Shift+B runs the default build task VS Code knew, the
                // solution's "build Contoso" (#208: that build compiled Shop.Core and listed the warnings; "my build", started next, found
                // Shop.Core up to date and its $msCompile took the warnings away, so the Error List had no rows). So: wait until the Run
                // Task pick lists "my build" (VS Code has read tasks.json), then press; when the key still ran another task, let it end
                // and make Shop.Core compile again before the next press
                await ctx.L.runCommand(win, 'Tasks: Run Task');
                const known = await ctx.waitFor(async () => (await ctx.L.quickItems(win)).some(item => /^my build\b/.test(item)), 60, 500);
                ctx.note(`the Run Task pick lists "my build": ${known}`);
                await win.keyboard.press('Escape');
                const firstBuild = async () => {
                    let press = 0;
                    await ctx.waitFor(async () => {
                        press++;
                        await ctrlShiftB();
                        if (await ctx.waitFor(() => existsSync(ctx.at('my-build-ran.txt')), 10, 250)) return true;
                        await win.keyboard.press('Escape');
                        const ran = (await ctx.L.terminalText(win)).split('\n').find(line => /Executing task/.test(line)) ?? '(no task)';
                        ctx.note(`Ctrl+Shift+B #${press} did not run "my build": ${ran.trim().slice(0, 200)}`);
                        await ctx.waitFor(taskEnded, 120, 1000);
                        recompile();
                        return false;
                    }, 150, 2000);
                };
                recompile();
                ctx.record('ctrl-shift-b-builds', await build(firstBuild), 'Shop.Core.dll not written');
                // (what the task's terminal showed: the warnings $msCompile should have read)
                ctx.note(`after "my build": ${(await ctx.L.terminalText(win)).split('\n').filter(line => /warning|error|Build succeeded|Shop\.Core ->/.test(line)).slice(-6).join(' | ').slice(0, 600)}`);
                ctx.record('default-task-my-build', existsSync(ctx.at('my-build-ran.txt')), 'my-build-ran.txt missing');
                let el;
                const findRows = async () => {
                    await ctx.L.runCommand(win, 'Show Error List');
                    await ctx.waitFor(async () => { for (const f of win.frames()) if (await f.locator('table tbody tr.row').count().catch(() => 0) > 0) { el = f; return true; } return false; }, 30, 500);
                };
                /** What VS Code itself knew when the Error List stayed empty (Windows, 51737138163): its Problems count, the task terminals and
                 *  the warning lines of the whole terminal (Select All, Copy: the rows on the screen are empty on Windows by then) */
                const whyEmpty = async () => {
                    const problems = await win.locator('[id="status.problems"]').first().getAttribute('aria-label').catch(() => '?');
                    const terminals = await win.locator('.terminal-tabs-entry, .single-terminal-tab').allInnerTexts().catch(() => []);
                    await ctx.L.runCommand(win, 'Terminal: Focus Terminal').catch(() => {});
                    await ctx.app.evaluate(({ clipboard }) => clipboard.writeText('')).catch(() => {});
                    await ctx.L.runCommand(win, 'Terminal: Select All').catch(() => {});
                    await ctx.L.runCommand(win, 'Terminal: Copy Selection').catch(() => {});
                    const lines = (await ctx.app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '')).replace(/\r\n/g, '\n').split('\n');
                    const warnings = lines.flatMap((line, i) => /CS0168|CS8602|Executing task|my-build-ran/.test(line) ? [...(i > 0 ? [`(before) ${lines[i - 1]}`] : []), line] : []);
                    return `Problems: ${problems}; terminals ${json(terminals)}; ${lines.length} terminal lines; ${json(warnings.slice(-12))}`;
                };
                await findRows();
                let narrow = false;
                if (!el && process.platform === 'win32') {
                    // #214: ConPTY breaks a long line at the terminal's width (120 columns here) with a real line break; inside
                    // "warning CS8602" $msCompile matches neither half and VS Code has no problem at all (Problems: "No Problems",
                    // 51750970685). The first build's result is XFAIL; the rest runs with a wider terminal (the side bar closed)
                    const why = await whyEmpty();
                    ctx.knownIssue('after-my-build', 214, 'the terminal breaks the warning line inside "warning CSxxxx" on Windows: $msCompile reads nothing');
                    ctx.record('after-my-build', false, `no rows after Ctrl+Shift+B: ${why}`);
                    narrow = true;
                    await ctx.L.runCommand(win, 'View: Close Primary Side Bar');
                    recompile();
                    const again = await build(ctrlShiftB);
                    await findRows();
                    ctx.note(`side bar closed, Ctrl+Shift+B again: built ${again}, rows ${!!el}${el ? '' : `: ${await whyEmpty()}`}`);
                }
                if (!el) throw new Error('the Error List shows no rows');
                const codes = async () => (await el.locator('tbody tr.row td:nth-child(2)').allInnerTexts().catch(() => [])).sort();
                const until = async (expected, seconds = 60) => { await ctx.waitFor(async () => json(await codes()) === json(expected), seconds, 500); return codes(); };
                const rows = async () => el.locator('tbody tr.row').evaluateAll(trs => trs.map(tr =>
                    [...tr.querySelectorAll('td')].slice(1, 5).map((td, i) => i === 3 ? td.getAttribute('title') : td.textContent?.trim()).filter((_, i) => i !== 1).join(' | '))).catch(() => []);
                const expectInProject = async () => {
                    let project = '';
                    const ok = await ctx.waitFor(async () => (project = (await el.locator('tbody tr.row', { hasText: 'CS0168' }).locator('td:nth-child(4)').innerText({ timeout: 1000 }).catch(() => '')).trim()) === 'Shop.Core', 10, 500);
                    ctx.record('cs0168-in-shop-core', ok, `${project}; rows ${json(await rows())}`);
                };
                // The error back in the closed file, on disk (no build yet: it stays away)
                const writeBack = async () => {
                    await ctx.L.runCommand(win, 'View: Close All Editors');
                    await ctx.waitFor(async () => await win.locator('.tabs-container .tab').count() === 0, 10, 250);
                    writeFileSync(ctx.at(ORDER), original);
                };
                let listed = await until(['CS0168', 'CS8602'], 90);
                ctx.record('after-my-build', json(listed) === '["CS0168","CS8602"]', json(listed));
                // each task: fixed live, written back into the closed file, built by the task (in a function: the side bar comes back after)
                const taskRounds = async () => {
                    for (const [name, start] of [['the task "my msbuild"', runTask], ['Ctrl+Shift+B ("my build")', ctrlShiftB]]) {
                        await ctx.L.runCommand(win, 'Show Error List');
                        await expectInProject();
                        await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
                        const opened = await win.locator('.tab.active', { hasText: 'Order.cs' }).waitFor({ timeout: 15000 }).then(() => true, () => false);
                        ctx.record('double-click-opens', opened, `${name}: ${json(await win.locator('.tab').allInnerTexts())}`);
                        if (opened) {
                            await ctx.waitFor(async () => await win.locator('.statusbar').getByText(/Ln 15,/).count() > 0, 10, 250);
                            await win.keyboard.press('Control+g');
                            await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                            await win.keyboard.type('15');
                            await win.keyboard.press('Enter');
                            await win.keyboard.press('Control+Shift+k');
                            await win.keyboard.press('Control+s');
                            listed = await until(['CS8602']);
                            ctx.record('fixed-leaves', json(listed) === '["CS8602"]', `${name}: ${json(listed)}`);
                        } else ctx.record('fixed-leaves', false, `${name}: not opened`);
                        await writeBack();
                        if (opened) {
                            // no build: CS0168 must not come back (6 s, as the check waited)
                            const back = await ctx.waitFor(async () => (await codes()).includes('CS0168'), 6, 500);
                            ctx.record('written-back-stays-away', !back && json(await codes()) === '["CS8602"]', `${name}: ${json(await codes())}`);
                        } else ctx.record('written-back-stays-away', false, `${name}: not opened`);
                        ctx.record('task-builds', await build(start), `${name}: Shop.Core.dll not written`);
                        listed = await until(['CS0168', 'CS8602'], 90);
                        ctx.record('counts-as-build', json(listed) === '["CS0168","CS8602"]', `${name}: ${json(listed)}; rows ${json(await rows())}`);
                        await expectInProject();
                    }
                };
                try {
                    await taskRounds();
                } finally {
                    // the side bar back (closed for #214 on Windows)
                    if (narrow) await ctx.L.runCommand(win, 'View: Toggle Primary Side Bar Visibility').catch(() => {});
                }
            },
            expect: recorded(['server-loaded', 'ctrl-shift-b-builds', 'default-task-my-build', 'after-my-build', 'cs0168-in-shop-core', 'double-click-opens', 'fixed-leaves', 'written-back-stays-away', 'task-builds', 'counts-as-build']),
        },
    ],
};
