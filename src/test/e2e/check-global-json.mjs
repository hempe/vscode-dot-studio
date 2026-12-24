// manual-testing.md, "New Project / Add New Item with a global.json pinning an older SDK": the New Project wizard shows that SDK's templates and options
// (net8.0 and not net10.0 under the pinned 8.0 SDK, both without a global.json), and Create works (no "Invalid option(s)", a net8.0 project is written).
// Add New Item from a folder's context menu shows the pinned SDK's item templates (8.0's "NUnit 3 Test Item", not 10.0's "MSTest Test Class")
// and Add writes the item (API Controller with read/write actions) without "Invalid option(s)"; without a global.json the 10.0 templates show.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, runCommand, sh, part, check, waitForFileContent, sdkFramework } from './lib.mjs';

// The newest SDK's own framework (net11.0 with SDK 11): what the wizard offers without a global.json
const newest = sdkFramework();

const sdks = await sh({ folder: '.' }, 'dotnet --list-sdks');
check('an 8.0 SDK and a newer one are installed (the check needs both)', /^8\.0\./m.test(sdks) && /^(9|1\d)\./m.test(sdks), sdks);

async function wizard(ws, name, body) {
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        // runCommand waits until the focused row is this command: Enter after a fixed pause ran "Configure Startup Projects..." once on Windows (run 51485340842)
        await runCommand(win, '.NET: Create New Project...');
        const wiz = await findFrame(win, /Create a New Project/, 60);
        if (!wiz) { check(`${name}: the wizard opens`, false); return; }
        await win.waitForTimeout(3000);
        await wiz.getByPlaceholder('Search templates').fill('Console');
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').first().click();
        await wiz.getByRole('button', { name: 'Next' }).click();
        await wiz.getByLabel('Project name').waitFor({ timeout: 20000 }).catch(() => {});
        await win.waitForTimeout(2000);
        await body({ win, wiz });
    } finally { await app.close(); }
}

const frameworks = async wiz => {
    const trigger = wiz.getByLabel('framework', { exact: true });
    await trigger.click();
    const list = (await wiz.locator('[role=option]').allTextContents()).map(t => t.trim());
    await wiz.page().keyboard.press('Escape');
    return list;
};

// Pinned to the installed 8.0 SDK (rollForward disable: an exact version that is missing would stop dotnet)
const sdk8 = sdks.match(/^(8\.0\.\d+)/m)?.[1] ?? '8.0.100';
const pinned = prepareWorkspace({}, { 'global.json': JSON.stringify({ sdk: { version: sdk8, rollForward: 'disable' } }) });
await wizard(pinned, 'pinned', async ({ win, wiz }) => {
    const list = await frameworks(wiz);
    check('pinned: the framework option lists net8.0', list.some(t => t.startsWith('net8.0')), JSON.stringify(list));
    check(`and not ${newest}`, !list.some(t => t.startsWith(newest)), JSON.stringify(list));
    await wiz.getByRole('button', { name: 'Create', exact: true }).click();
    const created = join(pinned.folder, 'ConsoleApp1', 'ConsoleApp1', 'ConsoleApp1.csproj');
    for (let i = 0; i < 60 && !existsSync(created); i++) await win.waitForTimeout(1000);
    check('pinned: Create writes the project', existsSync(created));
    // dotnet new may still be writing it: on Windows the file is locked (EBUSY) until it is done; on Linux it can be there and
    // still empty (CI 2026-12-15: read as '' at once)
    const { text: xml } = await waitForFileContent(created, '</Project>');
    check('and it targets net8.0', /<TargetFramework>net8\.0</.test(xml), xml ? xml.slice(0, 300) : '(the file stayed empty for 30 s)');
    // docs/templates.md: "a .sln with SDKs before 9.0.200" (the 8.0 SDK cannot read or write .slnx)
    const solution = join(pinned.folder, 'ConsoleApp1', 'ConsoleApp1.sln');
    const { ok: slnWritten } = await waitForFileContent(solution, /EndGlobal/);
    check('pinned: the solution is a .sln, not a .slnx', slnWritten && !existsSync(join(pinned.folder, 'ConsoleApp1', 'ConsoleApp1.slnx')), readdirSync(join(pinned.folder, 'ConsoleApp1')).join(', '));
    const text = (await wiz.locator('body').innerText().catch(() => '')) + (await win.locator('.notification-toast').allInnerTexts().catch(() => [])).join(' ');
    check('and says nothing about invalid options', !/Invalid option/i.test(text), text.slice(0, 300));
});

// Without global.json the newest SDK's frameworks are there
const free = prepareWorkspace({});
await wizard(free, 'free', async ({ wiz }) => {
    const list = await frameworks(wiz);
    check(`without global.json the framework option lists ${newest}`, list.some(t => t.startsWith(newest)), JSON.stringify(list));
});

// Add New Item: a folder's context menu > Add > New Item... lists the item templates of the SDK that global.json selects
async function itemWizard(ws, body) {
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await contextMenu(win, tree, 'Pricing', ['Add', 'New Item...']);
        const wiz = await findFrame(win, /Add New Item to/, 60);
        if (!wiz) { check('Add New Item opens', false); return; }
        await wiz.locator('[role=listbox] [role=option]').first().waitFor({ timeout: 60000 });
        await win.waitForTimeout(2000);
        const names = (await wiz.locator('[role=listbox] [role=option]').allTextContents()).map(t => t.trim());
        await body({ win, wiz, names });
    } finally { await app.close(); }
}
const listed = (names, name) => names.some(n => n.startsWith(name));

await part('add new item pinned', async () => {
    const ws = prepareWorkspace({}, { 'global.json': JSON.stringify({ sdk: { version: sdk8, rollForward: 'disable' } }) });
    await itemWizard(ws, async ({ win, wiz, names }) => {
        check('pinned: Add New Item lists the 8.0 SDK\'s "NUnit 3 Test Item"', listed(names, 'NUnit 3 Test Item'), JSON.stringify(names));
        check('and not 10.0\'s "MSTest Test Class"', !listed(names, 'MSTest Test Class'), JSON.stringify(names));
        await wiz.getByPlaceholder('Search templates').fill('API Controller');
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^API Controller/ }).first().click();
        await win.waitForTimeout(500); // deliberate: lets the template's options show before they are filled in (input)
        await wiz.locator('#name').fill('OrdersController');
        await wiz.locator('#option-actions').check();
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const file = join(ws.folder, 'src/Shop.Core/Pricing/OrdersController.cs');
        const controller = await waitForFileContent(file, /\[HttpPost\]/, { seconds: 60 });
        check('pinned: Add writes the API Controller with its actions', controller.ok, existsSync(file) ? controller.text.slice(0, 300) : 'no file');
        const text = (await wiz.locator('body').innerText().catch(() => '')) + (await win.locator('.notification-toast').allInnerTexts().catch(() => [])).join(' ');
        check('and says nothing about invalid options', !/Invalid option/i.test(text), text.slice(0, 300));
    });
});

await part('add new item free', async () => {
    await itemWizard(prepareWorkspace({}), async ({ names }) => {
        check('without global.json Add New Item lists 10.0\'s "MSTest Test Class"', listed(names, 'MSTest Test Class'), JSON.stringify(names));
        check('and not "NUnit 3 Test Item"', !listed(names, 'NUnit 3 Test Item'), JSON.stringify(names));
    });
});
