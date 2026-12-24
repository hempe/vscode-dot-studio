// manual-testing.md, "Dependencies > Frameworks" and "Project onto Dependencies": the framework references of the sample projects, and a project dragged onto
// another's Dependencies adds a ProjectReference (twice: "already referenced"; a cycle: refused), with the link pointer (the effect the tree gives
// the dragover); a library dropped onto Dependencies > Projects is referenced too; a net10.0 project onto a net8.0 one shows the SDK's message
// and leaves the project file as it was.
// A `<FrameworkReference Include="Microsoft.WindowsDesktop.App" />` written into Shop.Core.csproj from outside while the tree is open
// shows under Frameworks without a reload.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, part, check, recordDragEvents, takeDragEvents, appFramework } from './lib.mjs';
import { expect } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

/** Waits until fn() is truthy (expect.poll, up to `timeout` ms); resolves to whether it got so */
const until = (fn, timeout = 10000) => expect.poll(fn, { timeout }).toBeTruthy().then(() => true, () => false);

const library = framework => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${framework}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`;
// Two more libraries in the solution: Old (net8.0) and Shop.Extra (net10.0)
const ws = prepareWorkspace({}, { 'src/Old/Old.csproj': library('net8.0'), 'src/Shop.Extra/Shop.Extra.csproj': library(tfm) });
const slnxPath = join(ws.folder, 'Contoso.slnx');
writeFileSync(slnxPath, readFileSync(slnxPath, 'utf8').replace('<Folder Name="/src/">', '<Folder Name="/src/">\n    <Project Path="src/Old/Old.csproj" />\n    <Project Path="src/Shop.Extra/Shop.Extra.csproj" />'));
const csproj = p => readFileSync(join(ws.folder, 'src', p), 'utf8');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const row = (n, i = 0) => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).nth(i);
    const names = () => tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
    const below = async (name, nth = 0) => {
        const rows = await names();
        const idx = rows.map((r, i) => r.name === name ? i : -1).filter(i => i >= 0)[nth];
        const out = [];
        for (let i = idx + 1; i < rows.length && rows[i].depth > rows[idx].depth; i++) out.push(rows[i].name);
        return out;
    };
    const toast = async () => { const t = win.locator('.notification-toast').first(); await t.waitFor({ timeout: 8000 }).catch(() => {}); return (await t.innerText().catch(() => '')).replace(/\s+/g, ' '); };

    // Frameworks
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Frameworks']);
    await until(async () => (await below('Frameworks')).length > 0);
    const coreFrameworks = await below('Frameworks');
    check('Shop.Core shows Microsoft.NETCore.App only', coreFrameworks.length === 1 && coreFrameworks[0].startsWith('Microsoft.NETCore.App'), JSON.stringify(coreFrameworks));
    check('and it is not in the .csproj', !/Microsoft\.NETCore\.App/.test(csproj('Shop.Core/Shop.Core.csproj')));
    await expandPath(win, tree, ['Shop.Web']);
    // Shop.Web's Dependencies is the one below Shop.Web
    await until(async () => (await below('Shop.Web')).includes('Dependencies'));
    const webRows = await below('Shop.Web');
    check('Shop.Web has its Dependencies', webRows.includes('Dependencies'), JSON.stringify(webRows));

    // Shop.Web's Dependencies > Frameworks (the second ones in the tree)
    const open = async (locator, name, nth) => { await locator.click(); await win.keyboard.press('ArrowRight'); await until(async () => (await below(name, nth)).length > 0); };
    await open(row('Dependencies', 1), 'Dependencies', 1);
    await open(row('Frameworks', 1), 'Frameworks', 1);
    const webFrameworks = await below('Frameworks', 1);
    check('Shop.Web shows Microsoft.NETCore.App and Microsoft.AspNetCore.App', webFrameworks.some(n => n.startsWith('Microsoft.NETCore.App')) && webFrameworks.some(n => n.startsWith('Microsoft.AspNetCore.App')), JSON.stringify(webFrameworks));

    // Project onto Dependencies: Shop.Generators onto Shop.Web's Dependencies (the second Dependencies row in the tree)
    const centre = async (locator) => { await locator.scrollIntoViewIfNeeded(); const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    // Both rows scrolled into view and measured before the button goes down: scrolled while it was down (a target below the fold,
    // as Shop.Web's Projects is in the shorter window on the Windows runner, under the Endpoints Explorer's header) no drag started
    const drag = async (from, to) => {
        await to.scrollIntoViewIfNeeded();
        const a = await centre(from);
        const b = await centre(to);
        await win.mouse.move(a.x, a.y, { steps: 3 });
        await win.mouse.down();
        await win.mouse.move(b.x, b.y - 3, { steps: 12 });
        await win.mouse.move(b.x, b.y, { steps: 4 });
        await win.waitForTimeout(300);
        await win.mouse.up();
        await win.waitForTimeout(2500);
    };
    const webDependencies = () => row('Dependencies', 1);
    await recordDragEvents(tree);
    // The last dragover of a drag is the one on its target
    const lastOver = async () => (await takeDragEvents(tree)).over.at(-1);
    await takeDragEvents(tree);
    await drag(row('Shop.Generators'), webDependencies());
    const overDependencies = await lastOver();
    check('over Dependencies the pointer is link', overDependencies?.name === 'Dependencies' && overDependencies.effect === 'link', JSON.stringify(overDependencies));
    check('the drop adds a ProjectReference to Shop.Web.csproj', await until(() => /ProjectReference Include="\.\.\\Shop\.Generators\\Shop\.Generators\.csproj"|ProjectReference Include="\.\.\/Shop\.Generators\/Shop\.Generators\.csproj"/.test(csproj('Shop.Web/Shop.Web.csproj'))), csproj('Shop.Web/Shop.Web.csproj'));
    await win.locator('.notification-toast .codicon-close').first().click().catch(() => {});
    await drag(row('Shop.Generators'), webDependencies());
    const again = await toast();
    check('dropping it again says it is already referenced', /already/i.test(again), again);
    await win.locator('.notification-toast .codicon-close').first().click().catch(() => {});
    // The cycle: Shop.Web onto Shop.Core's Dependencies
    const before = csproj('Shop.Core/Shop.Core.csproj');
    await drag(row('Shop.Web'), row('Dependencies', 0));
    const cycle = await toast();
    check('Shop.Web onto Shop.Core\'s Dependencies would be circular', /circular/i.test(cycle) && csproj('Shop.Core/Shop.Core.csproj') === before, cycle);
    await win.locator('.notification-toast .codicon-close').first().click().catch(() => {});

    // A library onto Dependencies > Projects of Shop.Web (the Projects row under Shop.Web's Dependencies: the one after it in the tree)
    await win.waitForTimeout(500); // deliberate: lets the closed toast go before the next drag (a pause before input; the checks after it wait for theirs)
    const webProjects = async () => {
        const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => e.querySelector('.node-name')?.textContent.trim()));
        const web = all.indexOf('Shop.Web');
        const nth = all.slice(0, all.indexOf('Projects', all.indexOf('Dependencies', web))).filter(n => n === 'Projects').length;
        return row('Projects', nth);
    };
    const projectsRow = await webProjects();
    await takeDragEvents(tree);
    await drag(row('Shop.Extra'), projectsRow);
    const projectsEvents = await takeDragEvents(tree);
    const overProjects = projectsEvents.over.at(-1);
    check('over Dependencies > Projects the pointer is link', overProjects?.name === 'Projects' && overProjects.effect === 'link', `${projectsEvents.starts} dragstart(s), last dragover ${JSON.stringify(overProjects)}`);
    check('a library dropped onto Projects is referenced', await until(() => /ProjectReference Include="\.\.[\\/]Shop\.Extra[\\/]Shop\.Extra\.csproj"/.test(csproj('Shop.Web/Shop.Web.csproj'))), csproj('Shop.Web/Shop.Web.csproj'));
    await win.locator('.notification-toast .codicon-close').first().click().catch(() => {});

    // A net10.0 project onto a net8.0 one: the SDK refuses with its message, the project file stays
    const oldBefore = csproj('Old/Old.csproj');
    await expandPath(win, tree, ['Old']);
    await until(async () => (await below('Old')).includes('Dependencies'));
    const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => e.querySelector('.node-name')?.textContent.trim()));
    const oldDependencies = row('Dependencies', all.slice(0, all.indexOf('Dependencies', all.indexOf('Old'))).filter(n => n === 'Dependencies').length);
    await drag(row('Shop.Core'), oldDependencies);
    const incompatible = await toast();
    check(`Shop.Core (${tfm}) onto Old (net8.0): the SDK's message`, /incompatible targeted frameworks/i.test(incompatible) && /net8\.0/.test(incompatible), incompatible);
    check('and Old.csproj is unchanged', csproj('Old/Old.csproj') === oldBefore, csproj('Old/Old.csproj'));

    // A FrameworkReference written from outside (EnableWindowsTargeting: Linux evaluates Microsoft.WindowsDesktop.App only with it)
    await part('framework reference written', async () => {
        await win.locator('.notification-toast .codicon-close').first().click().catch(() => {});
        const file = join(ws.folder, 'src/Shop.Core/Shop.Core.csproj');
        writeFileSync(file, readFileSync(file, 'utf8').replace('</Project>', '  <PropertyGroup>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n  </PropertyGroup>\n  <ItemGroup>\n    <FrameworkReference Include="Microsoft.WindowsDesktop.App" />\n  </ItemGroup>\n</Project>'));
        let frameworks = [];
        await until(async () => (frameworks = await below('Frameworks')).some(n => n.startsWith('Microsoft.WindowsDesktop.App')), 30000);
        check('Shop.Core\'s Frameworks lists Microsoft.WindowsDesktop.App within 30 s, without a reload', frameworks.some(n => n.startsWith('Microsoft.WindowsDesktop.App')), JSON.stringify(frameworks));
        check('next to Microsoft.NETCore.App', frameworks.some(n => n.startsWith('Microsoft.NETCore.App')), JSON.stringify(frameworks));
    });
} finally { await app.close(); }
