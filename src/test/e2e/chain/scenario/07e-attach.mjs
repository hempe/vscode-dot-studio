// Chapter 7, part e: Attach to Process (check-attach.mjs; 7.9-7.11 make the GIF with one app). After `dotnet build` (its build servers
// keep running) and with none of the solution's programs running, .NET: Attach to Process... says to start the app first (when the machine
// runs no other .NET program; otherwise only that no build server is listed). Shop.Web started without the debugger as its apphost and as
// `dotnet Shop.Web.dll` (each on a port of its own), and a program that is not the solution's (a copy of Shop.Web's output renamed
// Aaa.Other, outside the solution): the picker lists ours as `Shop.Web (pid N) :port` with the project as description and the command line
// below, the solution's first; no build server, MSBuild, compiler or language server. Typing the pid filters (the port: 7.10). Picking
// it attaches (Disconnect, not Stop); a breakpoint in IndexModel.OnGet stops a request, Continue answers it, Disconnect leaves the app
// running. The Solution Explorer toolbar's Start arrow > Attach to Process... opens the same picker. On Windows the list comes from
// PowerShell and the ports from netstat. Leaves nothing running and no breakpoint.
import { copyFileSync, cpSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, quickOpen, recorded } from '../steps-lib.mjs';
import { freePort, runOutside, startProgram, stopPrograms } from '../helpers/p8.mjs';

const windows = process.platform === 'win32';
const TOOLING = /MSBuild\.dll|MSBuild\.exe|VBCSCompiler|Microsoft\.CodeAnalysis\.LanguageServer|rzls|[\\/]sdk[\\/]\d+\.\d+.*\.dll/i;
const answersOn = port => fetch(`http://127.0.0.1:${port}/favicon.ico`, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

/** The picker's rows as { label, description, detail }, once its list has a process (the picker opens busy; PowerShell takes seconds) */
async function pickerRows(ctx, seconds = 90) {
    let rows = [];
    await ctx.waitFor(async () => {
        if (!await ctx.win.locator('.quick-input-widget').isVisible().catch(() => false)) return false;
        rows = await ctx.win.locator('.quick-input-widget .quick-input-list .monaco-list-row').evaluateAll(all => all.map(row => ({
            label: row.querySelector('.label-name')?.textContent?.trim() ?? '',
            description: row.querySelector('.label-description')?.textContent?.trim() ?? '',
            detail: row.querySelector('.quick-input-list-detail, .quick-input-list-label-meta')?.textContent?.trim() ?? '',
        })));
        return rows.some(row => / \(pid \d+\)/.test(row.label));
    }, seconds);
    return rows;
}
/** The first label of each row (the detail line has a label of its own) */
const visibleLabels = ctx => ctx.win.locator('.quick-input-widget .quick-input-list .monaco-list-row')
    .evaluateAll(rows => rows.map(row => row.querySelector('.label-name')?.textContent?.trim() ?? '')).catch(() => []);
const toolbar = ctx => ctx.win.locator('.debug-toolbar');

export default {
    id: 7, title: 'Run and debug', from: 'checkpoint-2',
    steps: [
        {
            id: '7.70', title: 'Attach to Process with nothing of the solution running: "Start the app first, then attach"', budget: 240,
            tour: {
                do: 'Build Shop.Web (`dotnet build`); run **.NET: Attach to Process...**.',
                expect: 'A message says to start the app first (no build server, compiler or language server is offered).',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                const build = await runOutside('dotnet', ['build', ctx.at('src', 'Shop.Web', 'Shop.Web.csproj')], { cwd: ctx.ws.folder, seconds: 200 });
                ctx.record('shop-web-builds', build.code === 0, build.out.slice(-1500));
                await L.runCommand(win, '.NET: Attach to Process...');
                let message;
                let rows = [];
                await ctx.waitFor(async () => {
                    message = (await L.toasts(win)).find(text => /No running \.NET processes found/.test(text));
                    if (!message) rows = await pickerRows(ctx, 1);
                    return !!message || rows.length > 0;
                }, 90);
                if (rows.length > 0) {
                    // another .NET program on this machine (a developer's, another run's): the message cannot come; at least none is tooling
                    ctx.note(`other .NET programs run on this machine, the "start the app first" message cannot show: ${json(rows.map(r => r.label))}`);
                    ctx.record('no-build-server-compiler-or-language', !rows.some(row => TOOLING.test(row.detail)), json(rows));
                    ctx.notApplicable('the-message-says-to-start-the', `not shown: other .NET programs run (${json(rows.map(r => r.label))})`);
                    await win.keyboard.press('Escape');
                } else {
                    ctx.record('the-message-says-to-start-the', /Start the app first, then attach/.test(message ?? ''), json(await L.toasts(win)));
                    ctx.notApplicable('no-build-server-compiler-or-language', 'no process listed at all');
                }
                await L.clearToasts(win);
            },
            expect: recorded(['shop-web-builds', 'the-message-says-to-start-the', 'no-build-server-compiler-or-language']),
        },
        {
            id: '7.71', title: 'Shop.Web runs as its apphost and as dotnet Shop.Web.dll, Aaa.Other (no project of the solution) beside them; a breakpoint in IndexModel.OnGet', budget: 180,
            tour: {
                do: 'Start Shop.Web\'s output twice outside VS Code (`Shop.Web` and `dotnet Shop.Web.dll`, each on its own port) and a renamed copy Aaa.Other; open **Index.cshtml.cs**, **F9** on line 11.',
                expect: 'The three programs answer; a breakpoint on OnGet\'s closing brace.',
            },
            run: async ctx => {
                const { win } = ctx;
                stopPrograms();
                const out = ctx.at('src', 'Shop.Web', 'bin', 'Debug', ctx.L.appFramework());
                const apphost = join(out, windows ? 'Shop.Web.exe' : 'Shop.Web');
                // a .NET program that is not the solution's: Shop.Web's output under another name, outside the solution's folder
                const other = join(ctx.ws.work, 'attach-other');
                rmSync(other, { recursive: true, force: true, maxRetries: 5 });
                cpSync(out, other, { recursive: true });
                for (const name of readdirSync(other).filter(n => /^Shop\.Web\.(dll|runtimeconfig\.json|deps\.json|pdb)$/.test(n))) renameSync(join(other, name), join(other, name.replace('Shop.Web', 'Aaa.Other')));
                copyFileSync(join(other, 'Aaa.Other.dll'), join(other, 'Shop.Web.dll')); // the assembly loads itself by its own name
                const [apphostPort, dllPort, otherPort] = [await freePort(), await freePort(), await freePort()];
                const env = port => ({ DOTNET_ENVIRONMENT: 'Development', ASPNETCORE_ENVIRONMENT: 'Development', ASPNETCORE_URLS: `http://127.0.0.1:${port}` });
                const viaApphost = startProgram(apphost, [], { cwd: ctx.ws.work, env: env(apphostPort) });
                const viaDotnet = startProgram('dotnet', [join(out, 'Shop.Web.dll')], { cwd: ctx.ws.work, env: env(dllPort) });
                const viaOther = startProgram('dotnet', [join(other, 'Aaa.Other.dll')], { cwd: other, env: env(otherPort) });
                ctx.state.attach = { apphost: { pid: viaApphost.pid, port: apphostPort, child: viaApphost }, dll: { pid: viaDotnet.pid, port: dllPort }, other: { pid: viaOther.pid, port: otherPort } };
                ctx.record('the-three-programs-answer-on-their', await ctx.waitFor(async () => (await Promise.all([apphostPort, dllPort, otherPort].map(answersOn))).every(Boolean), 90, 1000),
                    json([viaApphost, viaDotnet, viaOther].map(child => ({ pid: child.pid, exit: child.exitCode }))));

                // the breakpoint: IndexModel.OnGet's closing brace (line 11)
                await quickOpen(ctx, 'src/Shop.Web/Pages/Index.cshtml.cs');
                await win.keyboard.press('Control+g');
                await win.keyboard.type('11');
                await win.keyboard.press('Enter');
                await win.keyboard.press('F9');
                ctx.record('a-breakpoint-is-set-in-indexmodel', await ctx.waitFor(async () => await win.locator('.codicon-debug-breakpoint, .codicon-debug-breakpoint-unverified').count() > 0, 10, 250));
            },
            expect: recorded(['the-three-programs-answer-on-their', 'a-breakpoint-is-set-in-indexmodel']),
        },
        {
            id: '7.72', title: '.NET: Attach to Process... lists both Shop.Web processes with port, project and command line, the solution\'s first, no tooling', budget: 150,
            tour: {
                do: 'Run **.NET: Attach to Process...**.',
                expect: 'Shop.Web (pid N) :port twice, with Shop.Web as description and the command line below; Aaa.Other after them without a project; no build server, MSBuild, compiler or language server.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { apphost, dll, other } = ctx.state.attach;
                await L.runCommand(win, '.NET: Attach to Process...');
                const rows = await pickerRows(ctx);
                const ours = [['the apphost', apphost], ['dotnet Shop.Web.dll', dll]];
                for (const [how, { pid, port }] of ours) {
                    const row = rows.find(r => r.label.includes(`(pid ${pid})`));
                    ctx.record('listed-as-shop-web-pid', !!row && new RegExp(`^Shop\\.Web \\(pid ${pid}\\)( :\\d+)*$`).test(row.label) && row.label.includes(` :${port}`), `${how}: ${json(row)}`);
                    ctx.record('the-project-shop-web-as-description', row?.description === 'Shop.Web', `${how}: ${json(row)}`);
                    ctx.record('its-command-line-below', !!row && row.detail.includes(how === 'the apphost' ? 'Shop.Web' : 'Shop.Web.dll') && (how === 'the apphost' || /dotnet/.test(row.detail)), `${how}: ${json(row)}`);
                }
                const otherRow = rows.findIndex(r => r.label.includes(`(pid ${other.pid})`));
                ctx.record('the-program-outside-the-solution-is', otherRow >= 0 && rows[otherRow].description === '' && /^Aaa\.Other \(pid/.test(rows[otherRow].label), json(rows[otherRow]));
                const lastOurs = Math.max(...ours.map(([, { pid }]) => rows.findIndex(r => r.label.includes(`(pid ${pid})`))));
                ctx.record('the-solution-s-programs-come-first', otherRow > lastOurs, `Shop.Web up to row ${lastOurs}, Aaa.Other row ${otherRow}`);
                const firstWithout = rows.findIndex(r => !r.description);
                ctx.record('every-program-of-the-solution-comes', firstWithout < 0 || rows.slice(firstWithout).every(r => !r.description), json(rows.map(r => `${r.label} [${r.description}]`)));
                ctx.record('no-build-server-msbuild-compiler-or', !rows.some(row => TOOLING.test(row.detail)), json(rows.filter(row => TOOLING.test(row.detail))));
            },
            expect: recorded(['listed-as-shop-web-pid', 'the-project-shop-web-as-description', 'its-command-line-below', 'the-program-outside-the-solution-is', 'the-solution-s-programs-come-first',
                'every-program-of-the-solution-comes', 'no-build-server-msbuild-compiler-or']),
        },
        {
            id: '7.73', title: 'Typing the pid of a process leaves it (and only rows whose command line holds the number)', budget: 60,
            tour: { do: 'Type the apphost\'s pid into the picker.', expect: 'Its row stays; every row left has the number.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { win } = ctx;
                if (!await win.locator('.quick-input-widget').isVisible().catch(() => false)) {
                    await ctx.L.runCommand(win, '.NET: Attach to Process...');
                    await pickerRows(ctx);
                }
                const box = win.locator('.quick-input-widget .quick-input-box input');
                const pid = String(ctx.state.attach.apphost.pid);
                await box.fill(pid);
                // like Visual Studio's filter, the typed text is looked for in the command line (the detail line) too: another program whose
                // command line holds the number stays (Windows CI run 50428156798). Every row left holds the number
                const rowTexts = () => win.locator('.quick-input-widget .quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => row.textContent ?? ''));
                const ok = await ctx.waitFor(async () => (await visibleLabels(ctx)).some(l => l.includes(`(pid ${pid})`)) && (await rowTexts()).every(text => text.includes(pid)), 5, 250);
                ctx.record('typing-the-pid-leaves-its-process', ok, json((await rowTexts()).map(text => text.slice(0, 200))));
            },
            expect: recorded(['typing-the-pid-leaves-its-process']),
        },
        {
            id: '7.74', title: 'Picking the apphost attaches; the breakpoint stops a request, Continue answers it, Disconnect leaves the app running', budget: 240,
            tour: {
                do: 'Type the apphost\'s port, **Enter**; request its page; **F5**; click **Disconnect**.',
                expect: 'A debug session with Disconnect (not Stop); the request waits at the breakpoint in IndexModel.OnGet, then answers 200; after Disconnect the app still answers.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { apphost } = ctx.state.attach;
                if (!await win.locator('.quick-input-widget').isVisible().catch(() => false)) {
                    await L.runCommand(win, '.NET: Attach to Process...');
                    await pickerRows(ctx);
                }
                const box = win.locator('.quick-input-widget .quick-input-box input');
                await box.fill(String(apphost.port));
                await ctx.waitFor(async () => (await visibleLabels(ctx)).length === 1, 5, 200);
                await box.press('Enter');
                const attached = await ctx.waitFor(async () => await toolbar(ctx).isVisible().catch(() => false), 90);
                ctx.record('a-debug-session-starts', attached, json(await L.toasts(win)));
                if (!attached) return;
                // the toolbar shows before the session is the focused one: its actions (Disconnect for an attach) follow a moment later
                const toolbarIcons = () => win.locator('.debug-toolbar .codicon').evaluateAll(icons => icons.map(i => [...i.classList].find(c => c.startsWith('codicon-debug-')) ?? ''));
                const isAttach = async () => { const icons = await toolbarIcons(); return icons.includes('codicon-debug-disconnect') && !icons.includes('codicon-debug-stop'); };
                ctx.record('it-is-an-attach-the-toolbar', await ctx.waitFor(isAttach, 15, 250), json(await toolbarIcons()));
                // the breakpoint bound (verified) before the request
                await ctx.waitFor(async () => await win.locator('.monaco-editor .codicon-debug-breakpoint').count() > 0, 15, 250);
                let answered = false;
                const request = fetch(`http://127.0.0.1:${apphost.port}/`, { signal: AbortSignal.timeout(120000) }).then(r => r.status, e => String(e)).finally(() => { answered = true; });
                const stopped = await ctx.waitFor(async () => await win.locator('.debug-top-stack-frame-line, .debug-top-stack-frame').count() > 0, 60);
                const tab = await win.locator('.editor-group-container.active .tab.active').first().innerText().catch(() => '');
                ctx.record('the-breakpoint-in-indexmodel-onget-stops', stopped && /Index\.cshtml\.cs/.test(tab), `stopped ${stopped}, tab ${tab}`);
                ctx.record('the-request-waits-at-the-breakpoint', !answered);
                await win.keyboard.press('F5');
                const status = await request;
                ctx.record('after-continue-the-page-answers-200', status === 200, String(status));
                await win.locator('.debug-toolbar .codicon-debug-disconnect').first().click();
                ctx.record('disconnect-ends-the-session', await ctx.waitFor(async () => !await toolbar(ctx).isVisible().catch(() => false), 30));
                ctx.record('and-the-app-keeps-running', await answersOn(apphost.port) && apphost.child.exitCode === null);
            },
            expect: recorded(['a-debug-session-starts', 'it-is-an-attach-the-toolbar', 'the-breakpoint-in-indexmodel-onget-stops', 'the-request-waits-at-the-breakpoint',
                'after-continue-the-page-answers-200', 'disconnect-ends-the-session', 'and-the-app-keeps-running']),
        },
        {
            id: '7.75', title: "The Solution Explorer toolbar's Start arrow > Attach to Process... opens the same picker", budget: 120,
            tour: { do: "Click the arrow next to the Solution Explorer toolbar's **Start** > **Attach to Process...**; **Escape**.", expect: 'The picker lists both Shop.Web processes.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { apphost, dll } = ctx.state.attach;
                await fresh(ctx);
                // the Solution Explorer's frame again: the debug session's views can have replaced it
                const view = await L.openSolutionExplorer(win);
                await L.solutionToolbar(win, view).start('Attach to Process...');
                const rows = await pickerRows(ctx);
                ctx.record('the-picker-lists-shop-web', [apphost, dll].every(({ pid }) => rows.some(r => r.label.includes(`(pid ${pid})`))), json(rows.map(r => r.label)));
                await win.keyboard.press('Escape');
            },
            expect: recorded(['the-picker-lists-shop-web']),
        },
        {
            id: '7.76', title: 'Clean-up: the three programs stopped, no breakpoint', budget: 90, cleanup: '7.70',
            tour: { do: '(the programs stopped; **Debug: Remove All Breakpoints**)', expect: 'Nothing answers on their ports; no breakpoint.' },
            run: async ctx => {
                const ports = Object.values(ctx.state.attach ?? {}).map(p => p.port);
                ctx.state.attachPorts = ports;
                stopPrograms();
                await ctx.L.runCommand(ctx.win, 'Debug: Remove All Breakpoints');
                await fresh(ctx);
                try { rmSync(join(ctx.ws.work, 'attach-other'), { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows: a program still ending holds it; the run's folder goes at the end */ }
            },
            expect: [{
                id: '7.76/stopped',
                check: async ctx => {
                    const ports = ctx.state.attachPorts ?? [];
                    const ok = await ctx.waitFor(async () => (await Promise.all(ports.map(answersOn))).every(up => !up), 30);
                    return { ok, detail: `ports ${json(ports)}` };
                },
            }],
        },
    ],
};
