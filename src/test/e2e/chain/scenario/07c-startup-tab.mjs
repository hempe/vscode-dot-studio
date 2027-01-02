// Chapter 7, part c: Configure Startup Projects driven through the tab, the rest of check-startup-projects-tab.mjs (7.4-7.7 have its
// first assertions): Single startup project picked in the tab's dropdown; Multiple > New profile with Shop.Web on its https profile and
// Shop.Worker started without debugging moved above it, shared (Contoso.slnLaunch, Visual Studio's format); a second profile refused by
// its name, then unshared (Contoso.slnLaunch.user); rename and Delete; Single again. A clean-up step puts the sample back.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { collapseAll, fresh, json, recorded, sampleText } from '../steps-lib.mjs';

const SHARED = 'Contoso.slnLaunch';
const USER = 'Contoso.slnLaunch.user';
const LAUNCH = '.vscode/launch.json';
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const parsed = (ctx, path) => { try { return JSON.parse(read(ctx, path).replace(/^﻿/, '').replace(/^\s*\/\/.*$/mg, '')); } catch { return undefined; } };
const slash = p => (p ?? '').replace(/\\/g, '/');
const startupText = async ctx => (await ctx.win.locator('.statusbar-item[id$="shinobi.startupProject"]').innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').trim();

/**
 * The tab's frame (kept in ctx.state.tab; found again after a reset). The reset after a failed step closes every editor (the window
 * calmed): the tab is opened again from the palette, so the next steps fail on what they check, not on an undefined frame (PR #220,
 * run 52785300314: 7.42-7.44 threw "Cannot read properties of undefined (reading 'getByRole')" after 7.41 failed)
 */
async function tab(ctx) {
    if (ctx.state.tab && await ctx.state.tab.locator('body').count().catch(() => 0)) return ctx.state.tab;
    ctx.state.tab = await ctx.L.findFrame(ctx.win, /Configure Startup Projects/, 5);
    if (!ctx.state.tab) {
        await ctx.L.runCommand(ctx.win, 'Configure Startup Projects...');
        ctx.state.tab = await ctx.L.findFrame(ctx.win, /Configure Startup Projects/, 30);
    }
    if (!ctx.state.tab) throw new Error('the Configure Startup Projects tab is not open, and Configure Startup Projects... did not open it');
    return ctx.state.tab;
}
async function pick(page, label, option) {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
}
const apply = page => page.getByRole('button', { name: 'Apply', exact: true });
const until = (ctx, condition, seconds = 20) => ctx.waitFor(condition, seconds, 250);

export default {
    id: 7, title: 'Run and debug', from: 'checkpoint-2',
    steps: [
        {
            id: '7.40', title: "Configure Startup Projects: Single startup project set to Shop.Worker in the tab's dropdown", budget: 120,
            tour: {
                do: 'Right-click **Contoso** > **Configure Startup Projects...**; pick **Shop.Worker** under **Single startup project**.',
                expect: 'launch.json gets the Startup configuration for Shop.Worker; the status bar says Shop.Worker.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Configure Startup Projects...']);
                ctx.state.tab = undefined;
                const page = await tab(ctx);
                await pick(page, 'Single startup project', 'Shop.Worker');
                ctx.record('picking-shop-worker-writes-the-startup',
                    await until(ctx, () => /"name":\s*"Startup"/.test(read(ctx, LAUNCH)) && /Shop\.Worker\.dll/.test(read(ctx, LAUNCH)), 30), read(ctx, LAUNCH));
                const status = () => ctx.win.locator('.statusbar-item').filter({ hasText: /Shop\./ }).allInnerTexts().catch(() => []);
                ctx.record('and-the-status-bar-says-shop', await until(ctx, async () => (await status()).some(text => /Shop\.Worker/.test(text))), json(await status()));
            },
            expect: recorded(['picking-shop-worker-writes-the-startup', 'and-the-status-bar-says-shop']),
        },
        {
            id: '7.41', title: 'A shared profile: Shop.Web Start (https), Shop.Worker Start without debugging moved up, Share profile, Apply', budget: 150,
            tour: {
                do: 'Click **Multiple startup projects**, **New profile**; Shop.Web **Start** with **https**, Shop.Worker **Start without debugging**, **Move up** until it is above Shop.Web; tick **Share profile**; **Apply**.',
                expect: 'Contoso.slnLaunch has the profile Startup in Visual Studio\'s format (Shop.Worker first, paths with backslashes); launch.json gets the Startup compound; "Unsaved changes" goes away.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const page = await tab(ctx);
                const unsaved = () => page.getByText('Unsaved changes', { exact: true }).count();
                await page.getByRole('radio', { name: 'Multiple startup projects' }).click();
                await page.getByRole('button', { name: 'New profile', exact: true }).click();
                const name = page.getByLabel('Profile name', { exact: true });
                await until(ctx, async () => await name.inputValue({ timeout: 1000 }).catch(() => '') === 'Startup');
                const rows = () => page.locator('table.grid tbody tr td:first-child').allInnerTexts();
                await until(ctx, async () => (await rows()).length === 9);

                await pick(page, 'Shop.Web action', 'Start');
                await pick(page, 'Shop.Web launch profile', 'https');
                await pick(page, 'Shop.Worker action', 'Start without debugging');
                // Shop.Worker (after Shop.Web) up until it is above Shop.Web
                for (let i = 0; i < 10; i++) {
                    const order = await rows();
                    if (order.indexOf('Shop.Worker') < order.indexOf('Shop.Web')) break;
                    await page.getByRole('button', { name: 'Move Shop.Worker up' }).click();
                }
                const order = await rows();
                ctx.record('move-up-puts-shop-worker-above', order.indexOf('Shop.Worker') < order.indexOf('Shop.Web'), json(order));
                await page.getByRole('checkbox', { name: /Share profile/ }).check();
                await apply(page).click();

                let written;
                await until(ctx, () => { const profiles = parsed(ctx, SHARED); written = Array.isArray(profiles) && profiles.length === 1 ? profiles : undefined; return !!written; }, 30);
                ctx.record('apply-writes-contoso-slnlaunch', !!written, read(ctx, SHARED));
                const projects = (written?.[0]?.Projects ?? []).filter(p => p.Action !== 'None');
                ctx.record('with-the-profile-startup', written?.[0]?.Name === 'Startup', read(ctx, SHARED));
                ctx.record('shop-worker-first-start-without-debugging',
                    projects.length === 2 && slash(projects[0].Path) === 'src/Shop.Worker/Shop.Worker.csproj' && projects[0].Action === 'StartWithoutDebugging'
                    && slash(projects[1].Path) === 'src/Shop.Web/Shop.Web.csproj' && projects[1].Action === 'Start' && projects[1].DebugTarget === 'https', read(ctx, SHARED));
                ctx.record('paths-relative-to-the-solution-with', projects.length > 0 && projects.every(p => /^src\\/.test(p.Path)), read(ctx, SHARED));
                ctx.record('unsaved-changes-goes-away', await until(ctx, async () => await unsaved() === 0));
                ctx.record('and-no-slnlaunch-user-was-written', !existsSync(ctx.at(USER)));
            },
            expect: recorded(['move-up-puts-shop-worker-above', 'apply-writes-contoso-slnlaunch', 'with-the-profile-startup', 'shop-worker-first-start-without-debugging', 'paths-relative-to-the-solution-with', 'unsaved-changes-goes-away', 'and-no-slnlaunch-user-was-written']),
        },
        {
            id: '7.42', title: 'A second profile: a name taken (in another case) or empty is refused; "Mine", unshared, goes to Contoso.slnLaunch.user', budget: 120,
            tour: {
                do: '**New profile**, name it **startup**, then nothing, then **Mine**; Shop.Api **Start**; **Apply**.',
                expect: '"A profile with this name exists." and "Give the profile a name." with Apply disabled; Mine goes to Contoso.slnLaunch.user, the list says "user file".',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const page = await tab(ctx);
                const body = () => page.locator('body').innerText({ timeout: 1000 });
                await page.getByRole('button', { name: 'New profile', exact: true }).click();
                const name = page.getByLabel('Profile name', { exact: true });
                await name.fill('startup');
                ctx.record('a-name-another-profile-has-in', await until(ctx, async () => /A profile with this name exists\./.test(await body()), 5));
                ctx.record('and-apply-is-disabled', await apply(page).isDisabled());
                await name.fill('');
                ctx.record('an-empty-name-too-give-the', await until(ctx, async () => /Give the profile a name\./.test(await body()), 5) && await apply(page).isDisabled());
                await name.fill('Mine');
                await pick(page, 'Shop.Api action', 'Start');
                ctx.record('the-share-box-is-unticked-for', !await page.getByRole('checkbox', { name: /Share profile/ }).isChecked());
                await apply(page).click();
                ctx.record('apply-writes-it-to-contoso-slnlaunch', await until(ctx, () => parsed(ctx, USER)?.[0]?.Name === 'Mine'
                    && (parsed(ctx, USER)[0].Projects ?? []).some(p => slash(p.Path) === 'src/Shop.Api/Shop.Api.csproj' && p.Action === 'Start'), 30), read(ctx, USER));
                ctx.record('contoso-slnlaunch-keeps-only-startup', (parsed(ctx, SHARED) ?? []).map(p => p.Name).join(',') === 'Startup', read(ctx, SHARED));
                const list = () => page.getByRole('list', { name: 'Profiles' }).innerText().catch(() => '');
                ctx.record('the-list-marks-mine-user-file', await until(ctx, async () => /Mine\s*user file/.test(await list())), await list());
            },
            expect: recorded(['a-name-another-profile-has-in', 'and-apply-is-disabled', 'an-empty-name-too-give-the', 'the-share-box-is-unticked-for', 'apply-writes-it-to-contoso-slnlaunch', 'contoso-slnlaunch-keeps-only-startup', 'the-list-marks-mine-user-file']),
        },
        {
            id: '7.43', title: 'The shared profile renamed keeps its projects; Delete removes Mine from its file', budget: 120,
            tour: {
                do: 'Select **Startup**, rename it **Web and Worker**, **Apply**; select **Mine**, **Delete**.',
                expect: 'Contoso.slnLaunch has Web and Worker with its two projects; Mine is gone from Contoso.slnLaunch.user.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const page = await tab(ctx);
                await page.getByRole('list', { name: 'Profiles' }).getByRole('button', { name: /^Startup/ }).click();
                const name = page.getByLabel('Profile name', { exact: true });
                await until(ctx, async () => await name.inputValue({ timeout: 1000 }) === 'Startup');
                await name.fill('Web and Worker');
                await apply(page).click();
                ctx.record('a-renamed-profile-keeps-its-projects', await until(ctx, () => { const p = parsed(ctx, SHARED)?.[0]; return p?.Name === 'Web and Worker' && (p.Projects ?? []).filter(x => x.Action !== 'None').length === 2; }, 30), read(ctx, SHARED));
                ctx.record('and-there-is-no-startup-profile', !(parsed(ctx, SHARED) ?? []).some(p => p.Name === 'Startup'), read(ctx, SHARED));

                await page.getByRole('list', { name: 'Profiles' }).getByRole('button', { name: /^Mine/ }).click();
                await until(ctx, async () => await name.inputValue({ timeout: 1000 }) === 'Mine');
                await page.getByRole('button', { name: 'Delete', exact: true }).click();
                ctx.record('delete-removes-mine-from-contoso-slnlaunch', await until(ctx, () => !(parsed(ctx, USER) ?? []).some(p => p.Name === 'Mine'), 30), read(ctx, USER));
                ctx.record('the-shared-profile-stays', (parsed(ctx, SHARED) ?? []).some(p => p.Name === 'Web and Worker'), read(ctx, SHARED));
            },
            expect: recorded(['a-renamed-profile-keeps-its-projects', 'and-there-is-no-startup-profile', 'delete-removes-mine-from-contoso-slnlaunch', 'the-shared-profile-stays']),
        },
        {
            id: '7.44', title: 'The Single radio goes back to the single startup project', budget: 90,
            tour: { do: 'Click **Single startup project**.', expect: 'launch.json has the single Startup configuration (Shop.Worker) again, no compound.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const page = await tab(ctx);
                await page.getByRole('radio', { name: 'Single startup project' }).click();
                ctx.record('the-single-radio-goes-back-to',
                    await until(ctx, () => !/"compounds"\s*:\s*\[\s*\{[\s\S]*"Startup"/.test(read(ctx, LAUNCH)) && /Shop\.Worker\.dll/.test(read(ctx, LAUNCH)), 30), read(ctx, LAUNCH));
            },
            expect: recorded(['the-single-radio-goes-back-to']),
        },
        {
            id: '7.45', title: 'Clean-up: no startup profile; Shop.Web: http the startup project; launch.json and tasks.json as in the sample', budget: 120, cleanup: '7.40',
            tour: { do: '(the profile files deleted; Shop.Web with http picked in the status bar; the sample\'s launch.json and tasks.json)', expect: 'The status bar says Shop.Web: http.' },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                rmSync(ctx.at(SHARED), { force: true });
                rmSync(ctx.at(USER), { force: true });
                await win.locator('.statusbar-item[id$="shinobi.startupProject"]').click();
                await ctx.waitFor(async () => (await L.quickItems(win)).length > 0, 15);
                await L.pickQuick(win, /^Shop\.Web/);
                await L.pickQuick(win, /^http\b/);
                await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 20);
                // the status bar can show it before the extension has written launch.json for it: the sample goes in after that write
                await ctx.waitFor(() => /Shop\.Web\.dll/.test(read(ctx, LAUNCH)) && /"launchSettingsProfile":\s*"http"/.test(read(ctx, LAUNCH))
                    && !/"compounds"\s*:\s*\[\s*\{/.test(read(ctx, LAUNCH)), 30);
                // the pick may write twice: its own write, then the startup state's rewrite for the profile files deleted above (on
                // Windows each takes over a second; the second rewrote the sample's tasks.json in CI 51733374569): the sample goes in
                // once launch.json and tasks.json stayed as they are for 3 s
                let last = '';
                let since = Date.now();
                await ctx.waitFor(() => {
                    const now = read(ctx, LAUNCH) + read(ctx, '.vscode/tasks.json');
                    if (now !== last) {
                        last = now;
                        since = Date.now();
                    }
                    return Date.now() - since >= 3000;
                }, 30, 250);
                writeFileSync(ctx.at(LAUNCH), sampleText(ctx, LAUNCH));
                writeFileSync(ctx.at('.vscode/tasks.json'), sampleText(ctx, '.vscode/tasks.json'));
            },
            expect: [{
                id: '7.45/sample-again',
                check: async ctx => {
                    const same = () => read(ctx, LAUNCH) === sampleText(ctx, LAUNCH) && read(ctx, '.vscode/tasks.json') === sampleText(ctx, '.vscode/tasks.json');
                    const ok = await ctx.waitFor(same, 10) && await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 20);
                    const rewritten = await ctx.waitFor(() => !same(), 3, 250);
                    return { ok: ok && !rewritten && !existsSync(ctx.at(SHARED)) && !existsSync(ctx.at(USER)), detail: `${await startupText(ctx)} | ${read(ctx, LAUNCH).slice(0, 300)}` };
                },
            }],
        },
    ],
};
