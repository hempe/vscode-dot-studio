// manual-testing.md, "Show All Files": the toolbar button toggles and shows its pressed state; with `<Compile Remove="Old/**" />` Old's files are
// hidden while it is off and greyed out while it is on (also bin and obj); a linked file shows under `Links` with its link badge beside the name, not
// over it; the setting is remembered per solution after a reload (VS Code closed and started again on the same profile and folder) and not
// carried over to another solution opened with Open Solution...
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, part, check, runCommand, pickQuick, solutionToolbar } from './lib.mjs';
import { expect, verify, checkEventually } from './expect.mjs';

const csprojPath = join(import.meta.dirname, '../../../scripts/screenshots/sample/src/Shop.Core/Shop.Core.csproj');
const csproj = readFileSync(csprojPath, 'utf8').replace('</Project>', '  <ItemGroup>\n    <Compile Remove="Old/**" />\n    <Compile Include="..\\Shared\\x.cs" Link="Links/x.cs" />\n  </ItemGroup>\n</Project>');
const ws = prepareWorkspace({}, {
    'src/Shop.Core/Shop.Core.csproj': csproj,
    'src/Shop.Core/Old/Hidden.cs': 'namespace Shop.Core.Old;\n\npublic class Hidden { }\n',
    'src/Shared/x.cs': 'namespace Shop.Shared;\n\npublic class X { }\n',
    // What a build leaves (the copy of the sample has none)
    'src/Shop.Core/bin/Debug/Shop.Core.dll': '',
    'src/Shop.Core/obj/project.assets.json': '{}',
});
let { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    // The button in the toolbar's row, or in its `...` menu on a narrow side bar (#141)
    const toolbar = solutionToolbar(win, tree);
    const pressed = () => toolbar.pressed('Show All Files');
    const click = () => toolbar.click('Show All Files');
    const row = n => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).first();
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
    await verify('the linked file shows under Links', () => expect(row('Links')).not.toHaveCount(0));
    await checkEventually('the button starts unpressed', pressed, state => state === 'false');
    check('Old is hidden', await row('Old').count() === 0);
    check('bin and obj are hidden', await row('bin').count() === 0 && await row('obj').count() === 0);

    await click();
    await checkEventually('pressed after a click', pressed, state => state === 'true');
    const classes = n => row(n).evaluate(e => e.className, undefined, { timeout: 2000 }).catch(() => '');
    await checkEventually('Old shows, greyed out', () => classes('Old'), className => /\bexcluded\b/.test(className));
    await checkEventually('bin and obj show', async () => await row('bin').count() > 0 && await row('obj').count() > 0);

    await click();
    await checkEventually('off again: Old is hidden', async () => await row('Old').count() === 0 && await pressed() === 'false');

    await part('link badge', async () => {
        await expandPath(win, tree, ['Links']);
        const linked = row('x.cs');
        const badge = await linked.locator('.link-overlay').boundingBox();
        const name = await linked.locator('.node-name').boundingBox();
        const overlap = !!badge && !!name && badge.x < name.x + name.width && name.x < badge.x + badge.width && badge.y < name.y + name.height && name.y < badge.y + badge.height;
        check('the linked file x.cs has a link badge', !!badge, String(await linked.innerHTML().catch(() => '')).slice(0, 300));
        check('and the badge does not overlap its name', !!badge && !!name && !overlap, `badge ${JSON.stringify(badge)} name ${JSON.stringify(name)}`);
    });

    // On, then VS Code closed and started again on the same profile and folder
    await click();
    await checkEventually('on again before the reload', pressed, state => state === 'true');
} finally { await app.close(); }

await part('after a reload', async () => {
    ({ app, win } = await launch(ws));
    try {
        const tree = await openSolutionExplorer(win);
        const pressed = () => solutionToolbar(win, tree).pressed('Show All Files');
        const row = n => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).first();
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await checkEventually('after a reload the button is still pressed', pressed, state => state === 'true');
        // The project's rows come after the reload's other work: a busy machine shows Old a while after the button (Windows, run
        // 50408482202: not there 1 s after the button read pressed, there when the check ended)
        const greyedOld = async () => await row('Old').count() > 0 && /\bexcluded\b/.test(await row('Old').evaluate(e => e.className).catch(() => ''));
        const since = Date.now();
        let shown = false;
        for (let i = 0; i < 40 && !(shown = await greyedOld()); i++) await win.waitForTimeout(500);
        if (shown && Date.now() - since > 2000) console.log(`NOTE  Old showed ${Math.round((Date.now() - since) / 1000)} s after the button read pressed`);
        check('and Old still shows greyed out', shown, JSON.stringify(await tree.locator('.tree-node').allInnerTexts()));

        // Another solution in the folder, opened with .NET: Open Solution...
        writeFileSync(join(ws.folder, 'Other.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
        const openSolution = async name => {
            // the palette's row and then the solution's row picked when they are there (typed blind after fixed pauses, a slow
            // window took the name before the solution list had come: "switches to Other" failed once in three runs, 2026-12-22)
            await runCommand(win, '.NET: Open Solution...');
            await pickQuick(win, new RegExp(`^${name}\\.slnx`));
            const root = () => tree.locator('.tree-node').first().textContent().then(t => t.trim(), () => '');
            for (let i = 0; i < 40 && await root() !== name; i++) await win.waitForTimeout(500);
            return root();
        };
        check('Open Solution... switches to Other', await openSolution('Other') === 'Other');
        await checkEventually('the button is unpressed for Other (not carried over)', pressed, state => state === 'false');
        check('back on Contoso', await openSolution('Contoso') === 'Contoso');
        await checkEventually('the button is pressed again for Contoso', pressed, state => state === 'true');
    } finally { await app.close(); }
});
