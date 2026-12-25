// docs/run-and-debug.md, "Configure Startup Projects", driven through the tab (1.6 audit; check-startup-profiles.mjs writes its .slnLaunch
// by hand and starts it, the side tour S-tree-solutions only opens the tab). On the Contoso sample, without the C# extension (nothing starts):
// - the solution's context menu > Configure Startup Projects... opens the tab
// - Single startup project: picking Shop.Worker in the dropdown writes the Startup configuration for it into .vscode/launch.json and the
//   status bar says Shop.Worker
// - Multiple startup projects > New profile: the name "Startup", every project with None; "Unsaved changes" and Apply; Shop.Web Start with
//   its https launch profile, Shop.Worker Start without debugging moved above Shop.Web, Share profile ticked: Apply writes Contoso.slnLaunch
//   (Visual Studio's format: Name, Projects with Path, Action, DebugTarget, in the table's order) and makes it active: launch.json gets the
//   Startup compound with a configuration per project; "Unsaved changes" goes away
// - a second profile named "startup" (another case) is refused in the page ("A profile with this name exists.", Apply disabled); named
//   "Mine", unshared, it goes to Contoso.slnLaunch.user and the list says "user file"
// - renaming the shared profile ("Profile name") keeps its projects; Delete removes the selected profile from its file
// - the Single radio goes back to the single startup project: launch.json has the single Startup configuration again
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, contextMenu, findFrame, part, check, closeHint,
} from './lib.mjs';

const ws = prepareWorkspace();
const shared = join(ws.folder, 'Contoso.slnLaunch');
const user = join(ws.folder, 'Contoso.slnLaunch.user');
const launchJson = join(ws.folder, '.vscode', 'launch.json');
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const json = file => { try { return JSON.parse(read(file).replace(/^﻿/, '').replace(/^\s*\/\/.*$/mg, '')); } catch { return undefined; } };
const path = p => (p ?? '').replace(/\\/g, '/');

const { app, win } = await launch(ws);
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined); // a read that timed out: not yet
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};

try {
    const tree = await openSolutionExplorer(win);
    await closeHint(win, tree);
    let page;
    const pick = async (label, option) => {
        await page.getByRole('combobox', { name: label, exact: true }).click();
        await page.getByRole('option', { name: option, exact: true }).click();
    };
    const apply = page => page.getByRole('button', { name: 'Apply', exact: true });
    const unsaved = () => page.getByText('Unsaved changes', { exact: true }).count();

    await part('opens from the solution menu', async () => {
        await contextMenu(win, tree, 'Contoso', ['Configure Startup Projects...']);
        page = await findFrame(win, /Configure Startup Projects/, 30);
        check("the solution's menu > Configure Startup Projects... opens the tab", !!page);
    });

    await part('single startup project', async () => {
        await pick('Single startup project', 'Shop.Worker');
        check('picking Shop.Worker writes the Startup configuration for it into launch.json',
            await until(() => /"name":\s*"Startup"/.test(read(launchJson)) && /Shop\.Worker\.dll/.test(read(launchJson)), 30), read(launchJson));
        const status = () => win.locator('.statusbar-item').filter({ hasText: /Shop\./ }).allInnerTexts().catch(() => []);
        check('and the status bar says Shop.Worker', await until(async () => (await status()).some(text => /Shop\.Worker/.test(text))), JSON.stringify(await status()));
    });

    await part('a shared profile', async () => {
        await page.getByRole('radio', { name: 'Multiple startup projects' }).click();
        await page.getByRole('button', { name: 'New profile', exact: true }).click();
        const name = page.getByLabel('Profile name', { exact: true });
        check('New profile is named Startup', await until(async () => await name.inputValue({ timeout: 1000 }).catch(() => '') === 'Startup'), await name.inputValue().catch(() => ''));
        const rows = () => page.locator('table.grid tbody tr td:first-child').allInnerTexts();
        check('the table lists every project of the solution', await until(async () => (await rows()).length === 9), JSON.stringify(await rows()));
        check('"Unsaved changes" shows for the new profile', await unsaved() === 1);

        await pick('Shop.Web action', 'Start');
        await pick('Shop.Web launch profile', 'https');
        await pick('Shop.Worker action', 'Start without debugging');
        // Shop.Worker (after Shop.Web) up until it is above Shop.Web
        for (let i = 0; i < 10; i++) {
            const order = await rows();
            if (order.indexOf('Shop.Worker') < order.indexOf('Shop.Web')) break;
            await page.getByRole('button', { name: 'Move Shop.Worker up' }).click();
        }
        const order = await rows();
        check('Move up puts Shop.Worker above Shop.Web', order.indexOf('Shop.Worker') < order.indexOf('Shop.Web'), JSON.stringify(order));
        await page.getByRole('checkbox', { name: /Share profile/ }).check();
        await apply(page).click();

        const written = await until(() => { const profiles = json(shared); return Array.isArray(profiles) && profiles.length === 1 && profiles; }, 30);
        check('Apply writes Contoso.slnLaunch', !!written, read(shared));
        const projects = (written?.[0]?.Projects ?? []).filter(p => p.Action !== 'None');
        check('with the profile Startup', written?.[0]?.Name === 'Startup', read(shared));
        check('Shop.Worker first, Start without debugging; then Shop.Web, Start, DebugTarget https (Visual Studio\'s keys)',
            projects.length === 2 && path(projects[0].Path) === 'src/Shop.Worker/Shop.Worker.csproj' && projects[0].Action === 'StartWithoutDebugging'
            && path(projects[1].Path) === 'src/Shop.Web/Shop.Web.csproj' && projects[1].Action === 'Start' && projects[1].DebugTarget === 'https', read(shared));
        check('paths relative to the solution with backslashes, as Visual Studio writes them', projects.every(p => /^src\\/.test(p.Path)), read(shared));
        check('the profile is active: launch.json has the Startup compound with both projects',
            await until(() => /"compounds"/.test(read(launchJson)) && /Startup: Shop\.Worker/.test(read(launchJson)) && /Startup: Shop\.Web/.test(read(launchJson)), 30), read(launchJson));
        check('"Unsaved changes" goes away', await until(async () => await unsaved() === 0));
        check('and no .slnLaunch.user was written', !existsSync(user));
    });

    await part('a second, unshared profile', async () => {
        await page.getByRole('button', { name: 'New profile', exact: true }).click();
        const name = page.getByLabel('Profile name', { exact: true });
        await name.fill('startup');
        check('a name another profile has (in another case) is refused in the page', await until(async () => /A profile with this name exists\./.test(await page.locator('body').innerText({ timeout: 1000 })), 5));
        check('and Apply is disabled', await apply(page).isDisabled());
        await name.fill('');
        check('an empty name too: "Give the profile a name."', await until(async () => /Give the profile a name\./.test(await page.locator('body').innerText({ timeout: 1000 })), 5) && await apply(page).isDisabled());
        await name.fill('Mine');
        await pick('Shop.Api action', 'Start');
        check('the Share box is unticked for a new profile', !await page.getByRole('checkbox', { name: /Share profile/ }).isChecked());
        await apply(page).click();
        check('Apply writes it to Contoso.slnLaunch.user', await until(() => json(user)?.[0]?.Name === 'Mine' && (json(user)[0].Projects ?? []).some(p => path(p.Path) === 'src/Shop.Api/Shop.Api.csproj' && p.Action === 'Start'), 30), read(user));
        check('Contoso.slnLaunch keeps only Startup', (json(shared) ?? []).map(p => p.Name).join(',') === 'Startup', read(shared));
        const list = () => page.getByRole('list', { name: 'Profiles' }).innerText().catch(() => '');
        check('the list marks Mine "user file"', await until(async () => /Mine\s*user file/.test(await list())), await list());
    });

    await part('rename and delete', async () => {
        await page.getByRole('list', { name: 'Profiles' }).getByRole('button', { name: /^Startup/ }).click();
        const name = page.getByLabel('Profile name', { exact: true });
        await until(async () => await name.inputValue({ timeout: 1000 }) === 'Startup');
        await name.fill('Web and Worker');
        await apply(page).click();
        check('a renamed profile keeps its projects', await until(() => { const p = json(shared)?.[0]; return p?.Name === 'Web and Worker' && (p.Projects ?? []).filter(x => x.Action !== 'None').length === 2; }, 30), read(shared));
        check('and there is no Startup profile left', !(json(shared) ?? []).some(p => p.Name === 'Startup'), read(shared));

        await page.getByRole('list', { name: 'Profiles' }).getByRole('button', { name: /^Mine/ }).click();
        await until(async () => await name.inputValue({ timeout: 1000 }) === 'Mine');
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        check('Delete removes Mine from Contoso.slnLaunch.user', await until(() => !(json(user) ?? []).some(p => p.Name === 'Mine'), 30), read(user));
        check('the shared profile stays', (json(shared) ?? []).some(p => p.Name === 'Web and Worker'), read(shared));
    });

    await part('back to a single startup project', async () => {
        await page.getByRole('radio', { name: 'Single startup project' }).click();
        check('the Single radio goes back to the single Startup configuration (no compound)',
            await until(() => !/"compounds"\s*:\s*\[\s*\{[\s\S]*"Startup"/.test(read(launchJson)) && /Shop\.Worker\.dll/.test(read(launchJson)), 30), read(launchJson));
    });
} finally {
    await app.close();
}
