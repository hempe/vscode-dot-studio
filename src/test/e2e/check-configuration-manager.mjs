// manual-testing.md, "Configuration Manager": opens from the palette; with only Any CPU there is no solution platform; the grid's Build checkbox decides
// what `dotnet build` of the solution builds; configurations and platforms can be added, renamed and removed (the last one cannot), the .slnx keeps its
// formatting; the tab follows an edit of the solution file on disk. The sample is a .slnx.
// It also opens from the solution's context menu and from the toolbar's configuration menu (Debug ▾ > Configuration Manager...).
// Not covered: the same on a `.sln`, Select Solution Platform and F5/Pack mapping.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, contextMenu, editorTabs, part, check, runCommand } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
const slnxPath = join(ws.folder, 'Contoso.slnx');
const slnx = () => readFileSync(slnxPath, 'utf8');
const original = slnx();
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    // runCommand waits until the palette has the command focused (a fixed pause before Enter missed it now and then)
    await runCommand(win, '.NET: Configuration Manager...');
    let cm;
    for (let i = 0; i < 40 && !cm; i++) {
        for (const f of win.frames()) if (await f.getByRole('heading', { name: 'Configuration Manager' }).count().catch(() => 0)) cm = f;
        if (!cm) await win.waitForTimeout(500); // deliberate: the pause of the polling loop above (until the tab's frame is there)
    }
    check('the tab opens from the command palette', !!cm);
    const settle = () => win.waitForTimeout(1500); // deliberate: only between two edits of the grid (input); each check waits for its state
    check('with only Any CPU there is no solution platform dropdown', await cm.getByLabel('Active solution platform').count() === 0);

    // The grid's Build checkbox against `dotnet build` of the solution
    await cm.getByLabel('Shop.Web build').evaluate(e => e.click());
    await checkEventually('the file says Shop.Web is not built', slnx, text => /Shop\.Web[\s\S]{0,200}Build[\s\S]{0,40}false/i.test(text) || /Project="src\/Shop\.Web\/Shop\.Web\.csproj"[^>]*>[\s\S]*?<Build[^>]*Project="false"/i.test(text),
        { detail: text => text.slice(-500) });
    let output = '';
    try { output = execSync('dotnet build Contoso.slnx --configuration Debug -nologo', { cwd: ws.folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { output = `${e.stdout ?? ''}${e.stderr ?? ''}`; }
    check('dotnet build of the solution skips it', /Shop\.Core/.test(output) && !/Shop\.Web\s+(net\d+\.0\s+)?succeeded|Shop\.Web -> |Shop\.Web\.dll/.test(output), output.split('\n').filter(l => /Shop\.Web/.test(l)).join(' | '));
    await cm.getByLabel('Shop.Web build').evaluate(e => e.click());
    await settle();

    // Configurations: add, rename, remove
    await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
    await cm.getByLabel('New configuration name').fill('Staging');
    await cm.getByRole('button', { name: 'Add', exact: true }).click();
    await checkEventually('Staging is added to the list', () => cm.getByLabel('Rename Staging').count(), n => n === 1);
    await checkEventually('and to the file, which keeps every folder, project and file of the solution', slnx,
        text => /Staging/.test(text) && (original.match(/(Path|Name)="[^"]+"/g) ?? []).every(a => text.includes(a)));
    await cm.getByLabel('Rename Staging').click();
    await cm.getByLabel('New name for Staging').fill('Qa');
    await cm.getByLabel('New name for Staging').press('Enter');
    // the projects keep their own configuration name (Project="Debug", copied from the active one), only the solution side changes, as in Visual Studio
    const { ok: renamed } = await checkEventually('rename works (the solution side is Qa, the projects keep building in the configuration it was copied from)',
        async () => ({ rows: await cm.getByLabel('Rename Qa').count(), names: await cm.locator('.names').innerText({ timeout: 1000 }).catch(() => ''), text: slnx() }),
        ({ rows, text }) => rows === 1 && /Solution="Qa\|/.test(text) && !/Solution="Staging\|/.test(text), { detail: ({ names, text }) => `${names} | ${text.slice(-300)}` });
    await cm.getByLabel(renamed ? 'Remove Qa' : 'Remove Staging').click();
    await win.waitForTimeout(800);
    // a confirmation may follow
    for (const name of ['Remove', 'Delete', 'Yes']) { const b = win.getByRole('button', { name, exact: true }); if (await b.count()) { await b.first().click(); break; } }
    await checkEventually('removing it takes it out of the list and the file', async () => ({ rows: await cm.getByLabel(/Remove (Qa|Staging)/).count(), text: slnx() }),
        ({ rows, text }) => rows === 0 && !/Solution="(Qa|Staging)\|/.test(text), { detail: ({ rows, text }) => `${rows} rows | ${text.slice(-300)}` });

    // Platforms: add (a dropdown appears), rename, remove
    await cm.getByRole('button', { name: 'Edit Platforms...' }).click();
    await cm.getByLabel('New platform name').fill('x64');
    await cm.getByRole('button', { name: 'Add', exact: true }).last().click();
    await checkEventually('x64 is added to the list', () => cm.getByLabel('Rename x64').count(), n => n === 1);
    await checkEventually('and to the file', slnx, text => /Platform Name="x64"/.test(text), { detail: text => text.slice(0, 600) });
    await checkEventually('and the platform dropdown appears', () => cm.getByLabel('Active solution platform').count(), n => n > 0);
    await cm.getByLabel('Rename x64').click();
    await cm.getByLabel('New name for x64').fill('arm64');
    await cm.getByLabel('New name for x64').press('Enter');
    await checkEventually('platform rename works', async () => ({ rows: await cm.getByLabel('Rename arm64').count(), text: slnx() }),
        ({ rows, text }) => rows === 1 && /Platform Name="arm64"/.test(text) && !/Platform Name="x64"/.test(text), { detail: ({ rows, text }) => `${rows} rows | ${text.slice(-300)}` });
    await cm.getByLabel('Remove arm64').click();
    await win.waitForTimeout(800);
    for (const name of ['Remove', 'Delete', 'Yes']) { const b = win.getByRole('button', { name, exact: true }); if (await b.count()) { await b.first().click(); break; } }
    await checkEventually('removing the platform takes it out of the list and the file', async () => ({ rows: await cm.getByLabel('Rename arm64').count(), text: slnx() }),
        ({ rows, text }) => rows === 0 && !/arm64/.test(text), { detail: ({ rows, text }) => `${rows} rows | ${text.slice(-300)}` });

    // The tab follows an edit of the file on disk
    writeFileSync(slnxPath, original.replace('<Solution>', '<Solution>\n  <Configurations>\n    <BuildType Name="Debug" />\n    <BuildType Name="Disk" />\n  </Configurations>'));
    await checkEventually('the tab follows an edit of the solution file on disk', async () => ({ rows: await cm.getByLabel('Rename Disk').count(), names: await cm.locator('.names').first().innerText({ timeout: 1000 }).catch(() => '') }),
        ({ rows }) => rows === 1, { timeout: 15000, detail: ({ names }) => `${names.replace(/\s+/g, ' ')} | file has Disk: ${/Disk/.test(slnx())}` });

    // The other two ways to open it: the solution's context menu and the toolbar's configuration menu (each with the tab closed before)
    const cmTabs = async () => (await editorTabs(win)).filter(t => /Configuration Manager/.test(t)).length;
    const closeTab = async () => {
        for (let i = 0; i < 5 && await cmTabs() > 0; i++) {
            await win.locator('.tabs-container .tab').filter({ hasText: 'Configuration Manager' }).first().locator('.codicon-close, .tab-actions .action-label').first().click().catch(() => {});
            await win.waitForTimeout(800);
        }
        return await cmTabs() === 0;
    };
    const opened = async () => { for (let i = 0; i < 30; i++) { if (await cmTabs() === 1) return true; await win.waitForTimeout(500); } return false; };
    await part('context menu', async () => {
        check('the tab can be closed', await closeTab(), JSON.stringify(await editorTabs(win)));
        await contextMenu(win, tree, 'Contoso', ['Configuration Manager...']);
        check('the solution\'s context menu > Configuration Manager... opens the tab', await opened(), JSON.stringify(await editorTabs(win)));
    });
    await part('toolbar menu', async () => {
        check('the tab can be closed', await closeTab(), JSON.stringify(await editorTabs(win)));
        await tree.getByRole('button', { name: 'Solution Configuration' }).click();
        await tree.getByRole('menuitem', { name: 'Configuration Manager...', exact: true }).click();
        check('the toolbar\'s configuration menu (Debug) > Configuration Manager... opens the tab', await opened(), JSON.stringify(await editorTabs(win)));
    });
} finally { await app.close(); }
