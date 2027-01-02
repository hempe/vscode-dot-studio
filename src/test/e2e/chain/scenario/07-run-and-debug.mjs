// Chapter 7, Run and debug, on Contoso with the C# extension (its debugger: netcoredbg from the Open VSX one, Microsoft's vsdbg on CI):
// the startup project in the status bar, Configure Startup Projects (a profile of several projects), Attach to Process, Start with
// dotnet watch (Hot Reload), the values of variables in the editor while debugging, and Visual Studio's Exception Settings. Each image of
// capture.sh's chapter 7 scenes is the `capture` of the step that reaches its state (1.9 plan, section 4; CM2): startup-project.png
// (7.2), the site's startup.png (7.5), startup-projects.gif (7.7), attach-to-process.gif (7.10), hot-reload.gif (7.13),
// inline-values.png (7.15), the site's hotreload.gif (7.19: the page in VS Code's own browser, not Firefox as capture.sh had it);
// CM5: exception-settings.png (7.21).
//
// The apps are the sample's, on appFramework() like every chapter's (net11.0 on CI; net10.0 where netcoredbg cannot debug the machine's
// source-built runtime 11, frameworks.mjs debuggableRuntime). CHAIN_DOTNET_ROOT: a .NET SDK that VS Code
// and its terminals use first (PATH and DOTNET_ROOT) in this chapter: dotnet watch of a source-built SDK 11 (Linux distributions) crashes
// a net10 app (#132), Microsoft's SDK does not; without it the machine's dotnet runs, and the dotnet watch steps (7.13, 7.18, 7.19) are
// XFAIL #132 where that is a source-built SDK 11 (helpers/p8.mjs WATCH_SOURCE_BUILT).
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). Shop.Web for Attach to Process runs outside VS
// Code on port 5181 (as capture.sh), started and stopped by the steps. The startup profile of 7.7, the Index.cshtml edit of 7.13 and the
// breakpoint of 7.15 are taken out again by a clean-up step, so the chapters after this one see the plain sample.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { collapseAll, csharpSettled, fresh, json, quickOpen, recorded, runIn, debugOutput, sampleText, unstick } from '../steps-lib.mjs';
import { browserEnv, browserStandIn, WATCH_SOURCE_BUILT } from '../helpers/p8.mjs';

const sdk = process.env.CHAIN_DOTNET_ROOT;
/** A file of the sample as the copy has it (retargeted to the run's framework: steps-lib.mjs sampleText) */
const sampleFile = sampleText;
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const parse = text => { try { return JSON.parse(text.replace(/^﻿/, '').replace(/^\s*\/\/.*$/mg, '')); } catch { return undefined; } };

/** The startup project's item in the status bar */
const startupItem = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.startupProject"]');
const startupText = async ctx => (await startupItem(ctx).innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').trim();

/** The Configure Startup Projects tab's frame */
const startupPage = (ctx, seconds = 30) => ctx.L.findFrame(ctx.win, /Configure Startup Projects/, seconds);
/** A dropdown of the tab (its label) set to an option */
async function pick(page, label, option) {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
}

/** The Attach to Process picker's rows ({ label, description }), once its list has a process */
async function pickerRows(ctx, seconds = 60) {
    let rows = [];
    await ctx.waitFor(async () => {
        rows = await ctx.win.locator('.quick-input-widget .quick-input-list .monaco-list-row').evaluateAll(all => all.map(row => ({
            label: row.querySelector('.label-name')?.textContent?.trim() ?? '',
            description: row.querySelector('.label-description')?.textContent?.trim() ?? '',
        }))).catch(() => []);
        return rows.some(row => / \(pid \d+\)/.test(row.label));
    }, seconds);
    return rows;
}
/** The first label of each row of the picker (the command line below it has a label of its own) */
const visibleLabels = ctx => ctx.win.locator('.quick-input-widget .quick-input-list .monaco-list-row')
    .evaluateAll(rows => rows.map(row => row.querySelector('.label-name')?.textContent?.trim() ?? '')).catch(() => []);

/** A page of an app, or undefined while it does not answer */
const fetchText = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.text(), () => undefined);

/** Outside VS Code, never on the desktop (the brief's rule for an app started from the command line) */
const appEnv = () => {
    const env = { ...process.env, BROWSER: 'true', DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER: '1', DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    if (sdk) Object.assign(env, { DOTNET_ROOT: sdk, PATH: `${sdk}${delimiter}${env.PATH}` });
    return env;
};
let attachApp;
function stopAttachApp() {
    if (!attachApp) return;
    try { process.kill(-attachApp.pid); } catch { try { attachApp.kill(); } catch { /* gone */ } }
    attachApp = undefined;
}
process.once('exit', stopAttachApp);

/** The terminal tabs: { name, flame } */
const terminalTabs = ctx => ctx.win.locator('.terminal-tabs-entry').evaluateAll(tabs => tabs.map(tab => ({
    name: tab.textContent.replace(/\s+/g, ' ').trim(), flame: !!tab.querySelector('.codicon-flame'),
}))).catch(() => []);
const INDEX = 'src/Shop.Web/Pages/Index.cshtml';
const HOT_TEXT = 'Fresh fruit every day.';
const LIB = 'src/Shop.Web/wwwroot/lib';
/**
 * The text of Shop.Web's page as VS Code's browser shows it, '' without one. Simple Browser: Show opens VS Code's integrated browser
 * (Code - OSS 1.138): a page of its own (an Electron web contents), not a frame of the window, so it is read through the app.
 */
const pageInBrowser = async ctx => (await ctx.app.evaluate(async ({ webContents }) => {
    const page = webContents.getAllWebContents().find(wc => wc.getURL().startsWith('http://localhost:5184'));
    return page ? page.executeJavaScript('document.body.innerText').catch(() => '') : '';
}).catch(() => '')).replace(/\s+/g, ' ');
const browserOpen = ctx => ctx.app.evaluate(({ webContents }) => webContents.getAllWebContents().some(wc => wc.getURL().startsWith('http://localhost:5184'))).catch(() => false);
const QUOTE = 'src/Shop.Api/Catalog/Quote.cs';
const ARGUMENT_NULL = 'System.ArgumentNullException';
const inlineValues = async ctx => (await ctx.win.locator('.monaco-editor .debug-inline-value').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());

export default {
    id: 7, title: 'Run and debug', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: Shop.Web the startup project with its http profile, no startup profile, no breakpoint, nothing running',
    // the browser stand-in first in PATH (helpers/p8.mjs: F5 and dotnet watch open the profile's page; the URL is recorded, nothing opens),
    // no keyring (--password-store=basic, no session bus)
    launch: { csharp: true, args: ['--password-store=basic'], env: { ...browserEnv(sdk ? [sdk] : []), ...(sdk ? { DOTNET_ROOT: sdk } : {}) } },
    steps: [
        {
            id: '7.1', title: 'Build Solution builds every project; the status bar shows the startup project "Shop.Web: http"', budget: 600,
            tour: { do: 'Press **Ctrl+Shift+B**.', expect: 'Every project has its output; the status bar says Shop.Web: http, left-aligned.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                browserStandIn();
                await fresh(ctx);
                await ctx.tree();
                // not during the C# server's own restore of a copy without obj (a build then failed: no project.assets.json)
                if (!await csharpSettled(ctx)) ctx.note('the C# server did not finish loading and restoring the solution');
                await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                await ctx.win.keyboard.press('Control+Shift+b');
                await ctx.waitFor(() => existsSync(ctx.at(debugOutput('src/Shop.Web', 'Shop.Web'))) && existsSync(ctx.at(debugOutput('src/Shop.Api', 'Shop.Api'))), 540, 1000);
            },
            expect: [
                {
                    id: '7.1/outputs',
                    check: async ctx => {
                        const outputs = [debugOutput('src/Shop.Web', 'Shop.Web'), debugOutput('src/Shop.Api', 'Shop.Api'), debugOutput('src/Shop.Worker', 'Shop.Worker')];
                        const ok = await ctx.waitFor(() => outputs.every(p => existsSync(ctx.at(p))), 60, 1000);
                        return { ok, detail: `missing: ${outputs.filter(p => !existsSync(ctx.at(p))).join(', ')}` };
                    },
                },
                {
                    id: '7.1/startup-item',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 30);
                        const left = await ctx.win.locator('.statusbar .left-items .statusbar-item[id$="shinobi.startupProject"]').count() === 1;
                        const label = await startupItem(ctx).getAttribute('aria-label').catch(() => '') ?? '';
                        return { ok: ok && left && /Shop\.Web/.test(label), detail: `${await startupText(ctx)}, left ${left}, label ${label}` };
                    },
                },
            ],
        },
        {
            id: '7.2', title: 'A click on the startup project in the status bar opens the picker of the projects that can start', budget: 90,
            tour: {
                do: 'Open **Shop.Web/Program.cs**, expand **Contoso** > **src**; click **Shop.Web: http** in the status bar.',
                expect: 'The picker lists the projects that can start (Shop.Web marked current, Shop.Worker, Shop.Api ...), no library or test project.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await quickOpen(ctx, 'src/Shop.Web/Program.cs');
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                // the C# server has the file (no error squiggles while it still loads the projects) and no build is running
                if (!await ctx.waitFor(async () => await ctx.win.locator('.editor-group-container.active .squiggly-error').count() === 0
                    && await ctx.win.locator('.part.statusbar .statusbar-item', { hasText: /Building/ }).count() === 0, 240, 1000)) ctx.note('Program.cs still has error squiggles or a build runs');
                // Endpoints Explorer folded (it opens by itself now and then; the image shows the tree)
                const endpoints = ctx.win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
                if (await endpoints.getAttribute('aria-expanded').catch(() => '') === 'true') await endpoints.click();
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
                await startupItem(ctx).click();
                await ctx.waitFor(async () => (await ctx.L.quickItems(ctx.win)).length > 0, 15);
                ctx.state.items = await ctx.L.quickItems(ctx.win);
                await ctx.win.mouse.move(1000, 900);
            },
            expect: [{
                id: '7.2/startable-projects',
                check: async ctx => {
                    const items = ctx.state.items ?? [];
                    const ok = items.includes('Shop.Web (current)') && items.includes('Shop.Worker') && items.includes('Shop.Api') && !items.some(i => /Shop\.Core|Tests/.test(i));
                    return { ok, detail: json(items) };
                },
            }],
            capture: {
                file: 'docs/images/startup-project.png', box: { x: 0, y: 0, width: 1120, height: 1000 }, allow: ['quickinput'], panel: 'closed',
                shows: async ctx => [{ name: 'the picker', locator: ctx.win.locator('.quick-input-widget .quick-input-list .monaco-list-row').first() }],
            },
        },
        {
            id: '7.3', title: 'Set as Startup Project on Shop.Worker; picked again in the status bar, Shop.Web asks for its launch profile', budget: 120,
            tour: {
                do: 'Press **Escape**; right-click **Shop.Worker** > **Set as Startup Project**; click the status bar item, pick **Shop.Web**, then **http**.',
                expect: 'The item says Shop.Worker, then Shop.Web: http.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await ctx.win.keyboard.press('Escape');
                const tree = await ctx.tree();
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker', ['Set as Startup Project']);
                ctx.state.worker = await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Worker', 20) ? 'Shop.Worker' : await startupText(ctx);
                await startupItem(ctx).click();
                await ctx.waitFor(async () => (await ctx.L.quickItems(ctx.win)).length > 0, 15);
                ctx.state.items = await ctx.L.quickItems(ctx.win);
                await ctx.L.pickQuick(ctx.win, /^Shop\.Web$/);
                await ctx.L.pickQuick(ctx.win, /^http\b/);
            },
            expect: [
                { id: '7.3/follows-set-as-startup', check: async ctx => ({ ok: ctx.state.worker === 'Shop.Worker' && (ctx.state.items ?? []).includes('Shop.Worker (current)'), detail: `${ctx.state.worker} ${json(ctx.state.items)}` }) },
                {
                    id: '7.3/picked-with-its-profile',
                    check: async ctx => ({ ok: await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 20), detail: await startupText(ctx) }),
                },
            ],
        },
        {
            id: '7.4', title: "The solution's menu > Configure Startup Projects... opens the tab", budget: 90,
            tour: { do: 'Right-click **Contoso** > **Configure Startup Projects...**.', expect: 'The tab Configure Startup Projects: a single startup project (Shop.Web) or several.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Configure Startup Projects...']);
                ctx.state.page = await startupPage(ctx);
            },
            expect: [{ id: '7.4/tab-open', check: async ctx => ({ ok: !!ctx.state.page && !!await ctx.state.page.getByRole('radio', { name: 'Multiple startup projects' }).count(), detail: json(await ctx.L.editorTabs(ctx.win)) }) }],
        },
        {
            id: '7.5', title: 'Multiple startup projects: a new profile Startup with every project; Shop.Web and Shop.Worker set to Start, not applied yet', budget: 90,
            tour: {
                do: 'Click **Multiple startup projects**; set **Start** for **Shop.Web** and **Shop.Worker**.',
                expect: 'A profile Startup lists the nine projects; the two say Start; "Unsaved changes" shows and nothing is written yet.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const page = ctx.state.page ?? await startupPage(ctx);
                await page.getByRole('radio', { name: 'Multiple startup projects' }).click();
                await page.getByRole('combobox', { name: 'Shop.Web action', exact: true }).waitFor({ timeout: 15000 });
                await pick(page, 'Shop.Web action', 'Start');
                await pick(page, 'Shop.Worker action', 'Start');
                await ctx.pose({ pointer: 'away' });
            },
            expect: [
                {
                    id: '7.5/a-profile-of-every-project',
                    check: async ctx => {
                        const page = ctx.state.page;
                        const rows = await page.locator('table.grid tbody tr td:first-child').allInnerTexts();
                        const name = await page.getByLabel('Profile name', { exact: true }).inputValue().catch(() => '');
                        return { ok: rows.length === 9 && name === 'Startup', detail: `${name} ${json(rows)}` };
                    },
                },
                {
                    id: '7.5/unsaved',
                    check: async ctx => {
                        const unsaved = await ctx.state.page.getByText('Unsaved changes', { exact: true }).count();
                        return { ok: unsaved === 1 && !existsSync(ctx.at('Contoso.slnLaunch.user')) && !existsSync(ctx.at('Contoso.slnLaunch')), detail: `unsaved ${unsaved}` };
                    },
                },
            ],
            capture: {
                file: 'site/assets/images/startup.png', box: { x: 485, y: 82, width: 860, height: 565 },
                shows: async ctx => [{ name: 'Shop.Web set to Start', locator: ctx.state.page.getByRole('combobox', { name: 'Shop.Web action', exact: true }) }],
            },
        },
        {
            id: '7.6', title: 'The tab closed without Apply writes nothing; opened again from the palette', budget: 90,
            tour: { do: 'Close the tab; run **.NET: Configure Startup Projects...**.', expect: 'No .slnLaunch file; the tab opens again with the single startup project.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.runCommand(ctx.win, 'Configure Startup Projects...');
                ctx.state.page = await startupPage(ctx);
                await ctx.state.page?.getByRole('radio', { name: 'Multiple startup projects' }).waitFor({ timeout: 15000 });
                await ctx.pose({ pointer: 'away', panel: 'closed' });
            },
            expect: [{
                id: '7.6/nothing-written',
                check: async ctx => ({ ok: !!ctx.state.page && !existsSync(ctx.at('Contoso.slnLaunch.user')) && !existsSync(ctx.at('Contoso.slnLaunch')), detail: json(await ctx.L.editorTabs(ctx.win)) }),
            }],
        },
        {
            id: '7.7', title: 'Start for Shop.Web and Shop.Worker, Apply: the profile is written and active; Select Startup Profile... lists it', budget: 120,
            tour: {
                do: 'Click **Multiple startup projects**, **Start** for **Shop.Web** and **Shop.Worker**, **Apply**; run **Select Startup Profile...**, then **Escape**.',
                expect: 'Contoso.slnLaunch.user has the profile Startup with the two projects (Visual Studio\'s format); launch.json gets the Startup compound; the status bar says Startup; the picker lists the profile.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const page = ctx.state.page ?? await startupPage(ctx);
                await ctx.hold(1);
                await page.getByRole('radio', { name: 'Multiple startup projects' }).click();
                await page.getByRole('combobox', { name: 'Shop.Web action', exact: true }).waitFor({ timeout: 15000 });
                await pick(page, 'Shop.Web action', 'Start');
                await pick(page, 'Shop.Worker action', 'Start');
                await page.getByRole('button', { name: 'Apply', exact: true }).click();
                await ctx.file('Contoso.slnLaunch.user', text => parse(text)?.[0]?.Name === 'Startup', 30);
                await ctx.hold(1);
                await ctx.L.runCommand(ctx.win, 'Select Startup Profile...');
                await ctx.waitFor(async () => (await ctx.L.quickItems(ctx.win)).length > 0, 15);
                ctx.state.profiles = await ctx.L.quickItems(ctx.win);
                await ctx.hold(1.5);
                await ctx.win.keyboard.press('Escape');
                await ctx.win.mouse.move(1000, 900);
                await ctx.hold(1);
            },
            expect: [
                {
                    id: '7.7/profile-written',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('Contoso.slnLaunch.user', t => parse(t)?.[0]?.Name === 'Startup', 30);
                        const started = (parse(text)?.[0]?.Projects ?? []).filter(p => p.Action === 'Start').map(p => p.Path.replace(/\\/g, '/'));
                        return { ok: ok && json(started.sort()) === json(['src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj']), detail: text };
                    },
                },
                {
                    id: '7.7/active',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('.vscode/launch.json', t => /"compounds"/.test(t) && /Startup: Shop\.Web/.test(t) && /Startup: Shop\.Worker/.test(t), 30);
                        const status = await ctx.waitFor(async () => /^Startup\b/.test(await startupText(ctx)), 15);
                        return { ok: ok && status, detail: `${await startupText(ctx)} | ${text}` };
                    },
                },
                { id: '7.7/picker-lists-it', check: async ctx => ({ ok: (ctx.state.profiles ?? []).some(p => /^Startup\b/.test(p)), detail: json(ctx.state.profiles) }) },
            ],
            capture: {
                file: 'docs/images/startup-projects.gif',
                shows: async ctx => [{ name: 'the tab', locator: ctx.state.page.getByRole('button', { name: 'Apply', exact: true }) }],
            },
        },
        {
            id: '7.8', title: 'Clean-up: no startup profile; launch.json and tasks.json as in the sample, Shop.Web the startup project again', budget: 120, cleanup: '7.3',
            tour: { do: '(the sample as it was: the profile file deleted, launch.json and tasks.json put back)', expect: 'The status bar says Shop.Web: http.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at('Contoso.slnLaunch.user'), { force: true });
                rmSync(ctx.at('Contoso.slnLaunch'), { force: true });
                // without the profile the extension goes back to the single project (as Visual Studio does) and writes launch.json
                // without the compound; the status bar says Shop.Web again. Then the sample's files go back
                const back = await ctx.waitFor(() => !/"compounds"\s*:\s*\[\s*\{/.test(read(ctx, '.vscode/launch.json')), 30);
                ctx.record('profile-gone-single-again', back, read(ctx, '.vscode/launch.json'));
                const status = back && await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 15);
                ctx.record('status-bar-single-again', status, await startupText(ctx));
                writeFileSync(ctx.at('.vscode/launch.json'), sampleFile(ctx, '.vscode/launch.json'));
                writeFileSync(ctx.at('.vscode/tasks.json'), sampleFile(ctx, '.vscode/tasks.json'));
            },
            expect: [...recorded(['profile-gone-single-again', 'status-bar-single-again']), {
                id: '7.8/sample-again',
                check: async ctx => {
                    const same = () => read(ctx, '.vscode/launch.json') === sampleFile(ctx, '.vscode/launch.json') && read(ctx, '.vscode/tasks.json') === sampleFile(ctx, '.vscode/tasks.json');
                    // and it stays so (nothing writes it again a moment later)
                    const ok = await ctx.waitFor(same, 10) && await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 20);
                    await new Promise(resolve => setTimeout(resolve, 3000));
                    return { ok: ok && same(), detail: `${await startupText(ctx)} | ${read(ctx, '.vscode/launch.json')}` };
                },
            }],
        },
        {
            id: '7.9', title: 'Shop.Web runs without the debugger on port 5181 (outside VS Code)', budget: 120,
            tour: { do: 'In a terminal: `dotnet run --no-build --project src/Shop.Web --urls http://localhost:5181`.', expect: 'The app answers on http://localhost:5181.' },
            run: async ctx => {
                await fresh(ctx);
                stopAttachApp();
                attachApp = spawn('dotnet', ['run', '--no-build', '--project', ctx.at('src/Shop.Web'), '--urls', 'http://localhost:5181'], { cwd: ctx.ws.folder, env: appEnv(), stdio: 'ignore', detached: true });
                ctx.state.answers = await ctx.waitFor(async () => await fetchText('http://localhost:5181/') !== undefined, 90, 1000);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '7.9/app-answers', check: async ctx => ({ ok: !!ctx.state.answers, detail: `pid ${attachApp?.pid}, exit ${attachApp?.exitCode}` }) }],
        },
        {
            id: '7.10', title: '.NET: Attach to Process... lists the app with its port; typing the port, then the project filters', budget: 120,
            tour: {
                do: 'Run **.NET: Attach to Process...**; type **5181**; select all, type **Shop.Web**; **Escape**.',
                expect: 'The picker lists Shop.Web (pid N) :5181 with the project as description; each filter leaves it.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await ctx.hold(1);
                await ctx.L.runCommand(ctx.win, '.NET: Attach to Process...');
                ctx.state.rows = await pickerRows(ctx);
                await ctx.hold(1);
                await ctx.win.keyboard.type('5181');
                await ctx.waitFor(async () => (await visibleLabels(ctx)).length === 1, 10, 200);
                ctx.state.byPort = await visibleLabels(ctx);
                await ctx.hold(1.5);
                await ctx.win.keyboard.press('Control+a');
                await ctx.win.keyboard.type('Shop.Web');
                await ctx.waitFor(async () => (await visibleLabels(ctx)).every(l => l.startsWith('Shop.Web')), 10, 200);
                ctx.state.byName = await visibleLabels(ctx);
                await ctx.hold(1.5);
                await ctx.win.keyboard.press('Escape');
                await ctx.hold(1);
            },
            expect: [
                {
                    id: '7.10/listed-with-port',
                    check: async ctx => {
                        const row = (ctx.state.rows ?? []).find(r => /^Shop\.Web \(pid \d+\)/.test(r.label) && r.label.includes(':5181'));
                        return { ok: !!row && row.description === 'Shop.Web', detail: json(ctx.state.rows) };
                    },
                },
                {
                    id: '7.10/filters',
                    check: async ctx => ({
                        ok: (ctx.state.byPort ?? []).length === 1 && /^Shop\.Web \(pid \d+\).*:5181/.test(ctx.state.byPort[0]) && (ctx.state.byName ?? []).some(l => l.includes(':5181')),
                        detail: `${json(ctx.state.byPort)} ${json(ctx.state.byName)}`,
                    }),
                },
            ],
            capture: {
                file: 'docs/images/attach-to-process.gif',
                shows: async ctx => [{ name: 'the Solution Explorer', locator: ctx.win.locator('.part.sidebar') }],
            },
        },
        {
            id: '7.11', title: 'Clean-up: the app on port 5181 stopped', budget: 60, cleanup: '7.9',
            tour: { do: '(the app stopped)', expect: 'Nothing answers on port 5181.' },
            run: async ctx => { stopAttachApp(); },
            expect: [{ id: '7.11/stopped', check: async ctx => ({ ok: await ctx.waitFor(async () => await fetchText('http://localhost:5181/') === undefined, 30), detail: 'port 5181 still answers' }) }],
        },
        {
            id: '7.12', title: 'Index.cshtml open, src expanded (before Hot Reload)', budget: 90,
            tour: { do: 'Open **Index.cshtml**; expand **Contoso** > **src**.', expect: 'Index.cshtml in the editor.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await fresh(ctx);
                await quickOpen(ctx, INDEX);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '7.12/open', check: async ctx => ({ ok: await ctx.win.locator('.tabs-container .tab.active', { hasText: 'Index.cshtml' }).count() > 0, detail: json(await ctx.L.editorTabs(ctx.win)) }) }],
        },
        {
            id: '7.13', title: 'Debug > Start with dotnet watch (Hot Reload): a saved edit of the page reaches the running app', budget: 420, knownIssue: WATCH_SOURCE_BUILT,
            tour: {
                do: 'Right-click **Shop.Web** > **Debug** > **Start with dotnet watch (Hot Reload)**; once it runs, add a line to Index.cshtml and save.',
                expect: 'A terminal "Shop.Web (watch)" with the flame icon; the app answers on its http profile\'s port 5184; after the save the terminal says the change was applied and the page shows the new line, without a restart.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Debug', 'Start with dotnet watch (Hot Reload)']);
                await ctx.L.mouseOffTree(ctx.win, tree);
                await ctx.win.mouse.move(1000, 400);
                ctx.state.started = await ctx.waitFor(async () => (await fetchText('http://localhost:5184/'))?.includes('Learn about'), 300, 1000);
                // dotnet watch loses a change saved right after the app first answers (check-dotnet-watch.mjs): a person saves later
                await ctx.waitFor(() => false, 8);
                ctx.state.applied = (((await ctx.L.terminalText(ctx.win)).match(/Hot reload succeeded|changes applied in \d+ ?ms/g)) ?? []).length;
                await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
                await ctx.win.keyboard.press('Control+g');
                await ctx.win.keyboard.type('9');
                await ctx.win.keyboard.press('Enter');
                await ctx.win.keyboard.press('End');
                await ctx.win.keyboard.press('Enter');
                await ctx.win.keyboard.type(HOT_TEXT);
                await ctx.win.keyboard.press('Escape');
                await ctx.win.keyboard.press('Control+s');
                await ctx.file(INDEX, text => text.includes(HOT_TEXT), 30);
                await ctx.waitFor(async () => (await fetchText('http://localhost:5184/'))?.includes(HOT_TEXT), 60, 1000);
                await ctx.hold(2);
            },
            expect: [
                {
                    id: '7.13/watch-terminal',
                    check: async ctx => {
                        const tabs = (await terminalTabs(ctx)).filter(t => t.name.includes('Shop.Web (watch)'));
                        return { ok: tabs.length === 1 && tabs[0].flame && !!ctx.state.started, detail: `started ${ctx.state.started}; ${json(await terminalTabs(ctx))}` };
                    },
                },
                {
                    id: '7.13/edit-applied',
                    check: async ctx => {
                        const page = await ctx.waitFor(async () => (await fetchText('http://localhost:5184/'))?.includes(HOT_TEXT), 30);
                        const said = await ctx.waitFor(async () => (((await ctx.L.terminalText(ctx.win)).match(/Hot reload succeeded|changes applied in \d+ ?ms/g)) ?? []).length > (ctx.state.applied ?? 0), 20);
                        return { ok: page && said, detail: `page ${page}, terminal: ${(await ctx.L.terminalText(ctx.win)).slice(-800)}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/hot-reload.gif', panel: 'open',
                shows: async ctx => [{ name: 'Index.cshtml in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Index.cshtml' }) }],
            },
        },
        {
            id: '7.14', title: 'Clean-up: the watch terminal closed stops the app; Index.cshtml as in the sample', budget: 90, cleanup: '7.12',
            tour: { do: 'Run **Terminal: Kill All Terminals**.', expect: 'dotnet watch and the app end; port 5184 is free.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await ctx.L.clearToasts(ctx.win);
                // every terminal (the watch terminal's tab may not be on the screen), and nothing typed before they are gone: a terminal
                // that closes gives the focus back to the editor, and the next command's keys went into Index.cshtml (Windows CI run 51695117754)
                await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals');
                await ctx.waitFor(async () => await fetchText('http://localhost:5184/') === undefined && await ctx.win.locator('.terminal-wrapper').count() === 0, 30);
                await fresh(ctx);
                writeFileSync(ctx.at(INDEX), sampleFile(ctx, INDEX));
            },
            expect: [{
                id: '7.14/stopped',
                check: async ctx => {
                    const ok = await ctx.waitFor(async () => await fetchText('http://localhost:5184/') === undefined, 30);
                    return { ok: ok && read(ctx, INDEX) === sampleFile(ctx, INDEX), detail: `port free ${ok}; ${json(await terminalTabs(ctx))}` };
                },
            }],
        },
        {
            id: '7.18', title: "Shop.Web with dotnet watch again, its page in VS Code's browser beside Index.cshtml (the site's hotreload image)", budget: 480, knownIssue: WATCH_SOURCE_BUILT,
            tour: {
                do: 'Open **Index.cshtml**; right-click **Shop.Web** > **Debug** > **Start with dotnet watch (Hot Reload)**; run **Simple Browser: Show** with http://localhost:5184 (VS Code opens its integrated browser) and move it into the right editor group.',
                expect: 'The page "Welcome to the Contoso shop", styled (Bootstrap from the Razor Pages template\'s wwwroot/lib, which the sample leaves out), beside the editor.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await fresh(ctx);
                // the page's client libraries (Bootstrap, jQuery: 9.5 MB the Razor Pages template brings and the sample leaves out), from the
                // SDK's own template (a HOME of the run's own: dotnet new's template cache), for this copy only (7.20 deletes them)
                const template = join(ctx.ws.work, 'webapp-template');
                ctx.state.template = await runIn(ctx, 'dotnet', ['new', 'webapp', '-o', template, '--no-restore'], { seconds: 180 });
                cpSync(join(template, 'wwwroot', 'lib'), ctx.at(LIB), { recursive: true });
                await quickOpen(ctx, INDEX);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Debug', 'Start with dotnet watch (Hot Reload)']);
                await ctx.L.mouseOffTree(ctx.win, tree);
                ctx.state.started = await ctx.waitFor(async () => (await fetchText('http://localhost:5184/'))?.includes('Learn about'), 300, 1000);
                // Simple Browser: Show (VS Code's integrated browser in 1.138) is in the Command Palette of VS Code for the Web only; on the
                // desktop a key runs it (the profile's
                // keybindings.json, written here)
                const keys = join(ctx.ws.work, 'profile', 'User', 'keybindings.json');
                const bindings = existsSync(keys) ? (parse(readFileSync(keys, 'utf8')) ?? []) : [];
                if (!bindings.some(b => b.command === 'simpleBrowser.show')) writeFileSync(keys, json([...bindings, { key: 'ctrl+alt+shift+f11', command: 'simpleBrowser.show', args: 'http://localhost:5184/' }]));
                // the right group first, while the editor has the keyboard: once the browser's page has it, keys never reach the workbench (run
                // m), and moving the browser's tab with the palette afterwards failed now and then (the page took the keyboard back)
                const groups = () => ctx.win.locator('.editor-group-container').count();
                await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click({ position: { x: 40, y: 10 } });
                await ctx.L.runCommand(ctx.win, 'View: Split Editor Right');
                if (!await ctx.waitFor(async () => await groups() >= 2, 15, 250)) throw new Error('View: Split Editor Right made no second group');
                const right = ctx.win.locator('.editor-group-container').nth(1);
                await right.locator('.monaco-editor .view-lines').first().click({ position: { x: 40, y: 10 } });
                for (let i = 0; i < 3 && !await browserOpen(ctx); i++) {
                    await ctx.win.keyboard.press('Control+Alt+Shift+F11');
                    await ctx.waitFor(() => browserOpen(ctx), 15, 250);
                }
                // the right group's copy of Index.cshtml closed by its tab's close button (the mouse: the page has the keyboard)
                const copy = right.locator('.tab', { hasText: 'Index.cshtml' }).first();
                if (await copy.count()) {
                    await copy.hover();
                    await copy.locator('.codicon-close, .action-label[aria-label^="Close"]').first().click();
                    await ctx.waitFor(async () => await right.locator('.tab', { hasText: 'Index.cshtml' }).count() === 0, 10, 250);
                }
                await ctx.waitFor(async () => /Welcome to the Contoso shop/.test(await pageInBrowser(ctx)), 60);
                // back to Index.cshtml (the left group) for the edit
                await ctx.win.locator('.tabs-container .tab', { hasText: 'Index.cshtml' }).first().click();
                await ctx.win.mouse.move(1000, 600);
            },
            expect: [
                {
                    id: '7.18/page-in-simple-browser',
                    check: async ctx => {
                        const text = await pageInBrowser(ctx);
                        const groups = await ctx.win.locator('.editor-group-container').count();
                        const styled = existsSync(ctx.at(LIB, 'bootstrap', 'dist', 'css', 'bootstrap.min.css'));
                        return { ok: !!ctx.state.started && /Welcome to the Contoso shop/.test(text) && groups === 2 && styled, detail: `started ${ctx.state.started}, ${groups} groups, lib ${styled}: ${text.slice(0, 200)} ${ctx.state.template?.out?.slice(-300) ?? ''}` };
                    },
                },
            ],
        },
        {
            id: '7.19', title: 'An edit of the heading saved: dotnet watch applies it and VS Code\'s browser shows it, without a restart', budget: 180, knownIssue: WATCH_SOURCE_BUILT,
            tour: {
                do: 'In **Index.cshtml** type `Hot Reload: ` in front of the heading (line 8) and save.',
                expect: 'The terminal says the change was applied; the page in VS Code\'s browser refreshes by itself and its heading starts with "Hot Reload:".',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                ctx.state.applied = (((await ctx.L.terminalText(ctx.win)).match(/Hot reload succeeded|changes applied in \d+ ?ms/g)) ?? []).length;
                // a click near the text's start: a click on the lines' middle (they are as wide as the longest line) scrolled the half-width
                // editor to the right, and the GIF showed line 8 cut off
                await ctx.win.locator('.editor-group-container').first().locator('.monaco-editor .view-lines').first().click({ position: { x: 40, y: 10 } });
                await ctx.hold(1.5);
                // line 8 is `    <h1 class="display-4">@Texts.Get(...)</h1>`: the text goes in front of @Texts, column 27 (Go to Line takes
                // line:column; 22 presses of Right crept along for 12 s in the tour video, each with the recording's pacing)
                await ctx.win.keyboard.press('Control+g');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await ctx.win.keyboard.type('8:27');
                await ctx.win.keyboard.press('Enter');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 8000 });
                await ctx.win.keyboard.type('Hot Reload: ');
                await ctx.win.keyboard.press('Control+s');
                await ctx.file(INDEX, text => text.includes('>Hot Reload: @Texts'), 30);
                // the editor (half the width) scrolled right with the cursor: back to the line's start, so the whole line shows
                await ctx.win.keyboard.press('Home');
                await ctx.win.keyboard.press('Home');
                // dotnet watch's browser refresh reloads the page by itself
                ctx.state.refreshed = await ctx.waitFor(async () => /Hot Reload: Welcome to the Contoso shop/.test(await pageInBrowser(ctx)), 60);
                await ctx.win.mouse.move(700, 300);
                await ctx.hold(3);
            },
            expect: [
                {
                    id: '7.19/browser-shows-the-edit',
                    check: async ctx => ({ ok: !!ctx.state.refreshed, detail: (await pageInBrowser(ctx)).slice(0, 300) }),
                },
                {
                    // the GIF shows line 8 from its start (Monaco moves .lines-content left by what it scrolled)
                    id: '7.19/line-from-its-start',
                    check: async ctx => {
                        const left = await ctx.win.locator('.editor-group-container').first().locator('.monaco-editor .lines-content').first().evaluate(e => parseFloat(e.style.left || '0')).catch(() => NaN);
                        return { ok: left === 0, detail: `scrolled ${-left} px to the right` };
                    },
                },
                {
                    id: '7.19/applied-without-restart',
                    check: async ctx => {
                        const said = await ctx.waitFor(async () => (((await ctx.L.terminalText(ctx.win)).match(/Hot reload succeeded|changes applied in \d+ ?ms/g)) ?? []).length > (ctx.state.applied ?? 0), 20);
                        const restarted = /Restarting|Shutdown requested/i.test((await ctx.L.terminalText(ctx.win)).slice(-1500));
                        return { ok: said && !restarted, detail: (await ctx.L.terminalText(ctx.win)).slice(-800) };
                    },
                },
            ],
            capture: {
                file: 'site/assets/images/hotreload.gif', box: { x: 470, y: 40, width: 1130, height: 934 }, panel: 'open',
                shows: async ctx => [{ name: 'Index.cshtml in the editor', locator: ctx.win.locator('.tabs-container .tab', { hasText: 'Index.cshtml' }).first() }],
            },
        },
        {
            id: '7.20', title: 'Clean-up: the watch terminal closed stops the app; the browser closed; Index.cshtml as in the sample, no wwwroot/lib', budget: 90, cleanup: '7.18',
            tour: { do: 'Run **Terminal: Kill All Terminals**; close the editors.', expect: 'dotnet watch and the app end; port 5184 is free; the sample as it was.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                // the browser's page (its own web contents) keeps the window's keyboard focus after 7.19 (a click on a tab does not take it
                // back): the workbench's web contents focused first, then the palette
                await ctx.win.locator('.tabs-container .tab', { hasText: 'Index.cshtml' }).first().click({ timeout: 5000 }).catch(() => {});
                await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => /workbench/.test(w.webContents.getURL()))?.webContents.focus()).catch(() => {});
                await ctx.L.clearToasts(ctx.win);
                // every terminal (the panel may be closed: then the watch terminal's tab is not on the screen), and nothing else before they
                // are gone (as 7.14); a question about it answered, not cancelled by fresh() below; once more when the app still answers
                // (the 1.9 gate's runs: the terminals stayed and fresh() then closed only the editors)
                const stopped = () => ctx.waitFor(async () => await fetchText('http://localhost:5184/') === undefined && await ctx.win.locator('.terminal-wrapper').count() === 0, 30);
                for (let attempt = 1; attempt <= 2; attempt++) {
                    await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals');
                    const question = await ctx.L.modal(ctx.win, 2);
                    if (question) {
                        ctx.note(`Kill All Terminals asked: ${question.text} [${question.buttons.join(', ')}]`);
                        const go = question.buttons.find(label => /terminate|kill|yes|ok/i.test(label));
                        if (go) await question.press(go);
                    }
                    if (await stopped()) break;
                    ctx.note(`attempt ${attempt}: the app still answers on 5184; terminals ${json(await terminalTabs(ctx))}`);
                    await ctx.win.keyboard.press('Escape');
                    await unstick(ctx);
                }
                await fresh(ctx);
                writeFileSync(ctx.at(INDEX), sampleFile(ctx, INDEX));
                rmSync(ctx.at(LIB), { recursive: true, force: true });
                rmSync(join(ctx.ws.work, 'webapp-template'), { recursive: true, force: true });
            },
            expect: [{
                id: '7.20/stopped',
                check: async ctx => {
                    const ok = await ctx.waitFor(async () => await fetchText('http://localhost:5184/') === undefined, 30);
                    return { ok: ok && read(ctx, INDEX) === sampleFile(ctx, INDEX) && !existsSync(ctx.at(LIB)) && await ctx.win.locator('.tabs-container .tab').count() === 0, detail: `port free ${ok}; ${json(await terminalTabs(ctx))}` };
                },
            }],
        },
        {
            id: '7.15', title: 'Debug > Start New Instance on Shop.Api, a breakpoint in Quote.For: the editor shows net, off and total', budget: 300,
            tour: {
                do: 'Open **Quote.cs**, **F9** on line 14 (the return); right-click **Shop.Api** > **Debug** > **Start New Instance**; request `/api/prices/Apples?quantity=12`.',
                expect: 'The debugger stops on the return; the editor shows the values of net, off and total at the ends of their lines.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await quickOpen(ctx, QUOTE);
                await ctx.win.keyboard.press('Control+g');
                await ctx.win.keyboard.type('14');
                await ctx.win.keyboard.press('Enter');
                await ctx.win.keyboard.press('F9');
                await ctx.win.locator('.monaco-editor .codicon-debug-breakpoint, .monaco-editor .codicon-debug-breakpoint-unverified').first().waitFor({ timeout: 10000 });
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Api', ['Debug', 'Start New Instance']);
                if (!await ctx.waitFor(async () => await fetchText('http://localhost:5280/api/products/') !== undefined, 180, 1000)) throw new Error('Shop.Api did not answer on 5280');
                // the request waits at the breakpoint (answered once the session stops)
                ctx.state.request = fetch('http://localhost:5280/api/prices/Apples?quantity=12', { signal: AbortSignal.timeout(120000) }).then(r => r.status, e => String(e));
                await ctx.waitFor(async () => await ctx.win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0, 60);
                await ctx.waitFor(async () => (await inlineValues(ctx)).join(' ').includes('total ='), 20);
                // the editor without the side bar and the panel, so the values at the ends of the lines fit
                await ctx.pose({ panel: 'closed' });
                if (await ctx.win.locator('.part.sidebar').isVisible()) await ctx.win.keyboard.press('Control+b');
                await ctx.win.locator('.part.sidebar').waitFor({ state: 'hidden', timeout: 5000 });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                {
                    id: '7.15/stopped-at-the-return',
                    check: async ctx => {
                        const tab = await ctx.win.locator('.tabs-container .tab.active').first().innerText().catch(() => '');
                        return { ok: await ctx.win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0 && /Quote\.cs/.test(tab), detail: tab };
                    },
                },
                {
                    id: '7.15/inline-values',
                    check: async ctx => {
                        const values = (await inlineValues(ctx)).join(' | ');
                        return { ok: /\bnet = /.test(values) && /\boff = /.test(values) && /\btotal = /.test(values), detail: values };
                    },
                },
            ],
            capture: {
                file: 'docs/images/inline-values.png', box: { x: 0, y: 35, width: 1600, height: 430 }, allow: ['debug'], panel: 'closed',
                shows: async ctx => [{ name: 'the values', locator: ctx.win.locator('.monaco-editor .debug-inline-value').first() }],
            },
        },
        {
            id: '7.16', title: 'Clean-up: debugging stopped, no breakpoint, the side bar back on the Solution Explorer', budget: 90,
            tour: { do: 'Press **Shift+F5**; run **Debug: Remove All Breakpoints**; press **Ctrl+B**.', expect: 'No debug session, no breakpoint; Shop.Api no longer answers.' },
            run: async ctx => {
                if (!await ctx.win.locator('.part.sidebar').isVisible()) await ctx.win.keyboard.press('Control+b');
                await ctx.L.runCommand(ctx.win, 'Debug: Stop');
                await ctx.win.locator('.debug-toolbar').waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
                await ctx.L.runCommand(ctx.win, 'Debug: Remove All Breakpoints');
                await fresh(ctx);
                await ctx.tree();
            },
            expect: [{
                id: '7.16/nothing-runs',
                check: async ctx => {
                    const gone = await ctx.waitFor(async () => await fetchText('http://localhost:5280/api/products/') === undefined && !await ctx.win.locator('.debug-toolbar').isVisible().catch(() => false), 30);
                    return { ok: gone && await ctx.win.locator('.part.sidebar').isVisible(), detail: `stopped ${gone}` };
                },
            }],
        },
        {
            id: '7.17', title: "Ctrl+Alt+E opens Visual Studio's Exception Settings with its columns", budget: 90,
            tour: { do: 'Press **Ctrl+Alt+E**.', expect: 'The Exception Settings tab: Common Language Runtime Exceptions with Break When Thrown, Exception and Additional Actions; the note names the debugger.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } });
                await ctx.win.keyboard.press('Control+Alt+e');
                ctx.state.exceptions = await ctx.L.findFrame(ctx.win, /Common Language Runtime Exceptions/, 30);
            },
            expect: [{
                id: '7.17/columns-and-note',
                check: async ctx => {
                    const frame = ctx.state.exceptions;
                    if (!frame) return { ok: false, detail: json(await ctx.L.editorTabs(ctx.win)) };
                    const headers = (await frame.locator('th').allTextContents()).map(t => t.trim());
                    const note = (await frame.locator('p.note').allTextContents()).join(' ');
                    return { ok: json(headers) === json(['Break When Thrown', 'Exception', 'Additional Actions']) && /netcoredbg|Microsoft's debugger/.test(note), detail: `${json(headers)} ${note}` };
                },
            }],
        },
        {
            id: '7.21', title: 'Exception Settings: Search narrows the list to "Argument"; System.ArgumentNullException ticked (the root shows a dash)', budget: 90,
            tour: {
                do: 'Type **Argument** into **Search**; tick **System.ArgumentNullException**.',
                expect: 'Common Language Runtime Exceptions with a dash (some types checked), System.ArgumentException, System.ArgumentNullException (checked), System.ArgumentOutOfRangeException and System.ComponentModel.InvalidEnumArgumentException, each with Continue when unhandled in user code.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const frame = ctx.state.exceptions ?? await ctx.L.findFrame(ctx.win, /Common Language Runtime Exceptions/, 30);
                ctx.state.exceptions = frame;
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                const search = frame.getByLabel('Search', { exact: true });
                await search.click();
                await search.pressSequentially('Argument', { delay: 30 });
                await ctx.waitFor(async () => await frame.locator('tbody tr').filter({ hasText: 'System.NullReferenceException' }).count() === 0, 15, 250);
                const box = frame.getByLabel(`${ARGUMENT_NULL}: Break When Thrown`, { exact: true });
                if (!await box.isChecked()) await box.click();
                await ctx.waitFor(() => box.isChecked({ timeout: 1000 }), 10, 200);
                // (not mouse.move(1000, 990): outside CI's 1440x900 window, the pointer stayed where it was)
                await ctx.pose({ pointer: 'away' });
            },
            expect: [
                {
                    id: '7.21/narrowed',
                    check: async ctx => {
                        const rows = (await ctx.state.exceptions.locator('tbody tr td:nth-child(2)').allInnerTexts()).map(t => t.trim()).filter(Boolean);
                        const ok = rows.includes('System.ArgumentException') && rows.includes(ARGUMENT_NULL) && !rows.includes('System.NullReferenceException');
                        return { ok, detail: json(rows) };
                    },
                },
                {
                    id: '7.21/ticked-and-dash',
                    check: async ctx => {
                        const frame = ctx.state.exceptions;
                        const ticked = await frame.getByLabel(`${ARGUMENT_NULL}: Break When Thrown`, { exact: true }).isChecked();
                        const dash = await frame.getByLabel('Common Language Runtime Exceptions: Break When Thrown', { exact: true }).evaluate(e => e.indeterminate).catch(() => false);
                        return { ok: ticked && dash, detail: `ticked ${ticked}, dash ${dash}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/exception-settings.png', box: { x: 0, y: 0, width: 1600, height: 600 }, panel: 'closed',
                shows: async ctx => [{ name: 'System.ArgumentNullException', locator: ctx.state.exceptions.getByLabel(`${ARGUMENT_NULL}: Break When Thrown`, { exact: true }) }],
            },
        },
        {
            id: '7.22', title: 'Clean-up: System.ArgumentNullException unticked again (the choice is kept for the workspace), the search empty', budget: 60,
            tour: { do: '(untick **System.ArgumentNullException**, empty **Search**, close the tab)', expect: 'No exception type is checked.' },
            run: async ctx => {
                // the tab of 7.21 (gone after a reset: a failed step's reset closes the editors, and its frame with them; Windows CI run 51695117754)
                let frame = ctx.state.exceptions;
                if (!frame || await frame.locator('body').count().catch(() => -1) < 1) {
                    await ctx.L.runCommand(ctx.win, '.NET: Exception Settings');
                    frame = await ctx.L.findFrame(ctx.win, /Common Language Runtime Exceptions/, 30);
                }
                ctx.state.exceptions = frame;
                const box = frame.getByLabel(`${ARGUMENT_NULL}: Break When Thrown`, { exact: true });
                if (await box.count() === 0) await frame.getByLabel('Search', { exact: true }).fill('Argument');
                if (await box.isChecked()) await box.click();
                ctx.state.unticked = await ctx.waitFor(async () => !await box.isChecked({ timeout: 1000 }), 10, 200);
                await frame.getByLabel('Search', { exact: true }).fill('');
                ctx.state.dash = await frame.getByLabel('Common Language Runtime Exceptions: Break When Thrown', { exact: true }).evaluate(e => e.indeterminate || e.checked).catch(() => true);
                await fresh(ctx);
            },
            expect: [{ id: '7.22/unticked', check: async ctx => ({ ok: !!ctx.state.unticked && !ctx.state.dash, detail: `unticked ${ctx.state.unticked}, root still marked ${ctx.state.dash}` }) }],
        },
    ],
};
