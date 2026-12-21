// manual-testing.md, "Dependencies on every project": a fresh `dotnet new console` project added to the solution shows Dependencies with Analyzers, Packages,
// Projects, Assemblies (and Frameworks); the Dependencies node's menu has Add Service Reference... and it offers WCF and gRPC like the project's Add > Service Reference....
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, sh, contextMenu, menuLabels, quickItems, part, check } from './lib.mjs';

const ws = prepareWorkspace({});
await sh(ws, 'dotnet new console -n Fresh -o src/Fresh --no-restore');
await sh(ws, 'dotnet sln Contoso.slnx add src/Fresh/Fresh.csproj --solution-folder src');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Fresh', 'Dependencies']);
    await win.waitForTimeout(1500);
    const rows = await tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
    const at = rows.findIndex((r, i) => r.name === 'Dependencies' && rows.slice(0, i).some(x => x.name === 'Fresh'));
    const below = [];
    for (let i = at + 1; at >= 0 && i < rows.length && rows[i].depth > rows[at].depth; i++) below.push(rows[i].name);
    check('Fresh has a Dependencies node', at >= 0, JSON.stringify(rows.map(r => r.name)));
    for (const name of ['Analyzers', 'Packages', 'Projects', 'Assemblies', 'Frameworks']) {
        check(`Dependencies has ${name}`, below.some(n => n === name), JSON.stringify(below));
    }

    await part('add service reference', async () => {
        const menu = await menuLabels(win, tree, 'Dependencies');
        check('the Dependencies node\'s menu has Add Service Reference...', menu.includes('Add Service Reference...'), JSON.stringify(menu));
        const offered = async (node, path) => {
            await contextMenu(win, tree, node, path);
            const items = await quickItems(win);
            await win.keyboard.press('Escape');
            await win.waitForTimeout(500);
            return items;
        };
        const fromDependencies = await offered('Dependencies', ['Add Service Reference...']);
        check('it offers WCF Web Service and gRPC', fromDependencies.some(i => /^WCF Web Service/.test(i)) && fromDependencies.some(i => /^gRPC/.test(i)), JSON.stringify(fromDependencies));
        const fromProject = await offered('Fresh', ['Add', 'Service Reference...']); // on a project it sits in the Add submenu, as in Visual Studio
        check('like the project menu (the same choices)', JSON.stringify(fromProject) === JSON.stringify(fromDependencies), `${JSON.stringify(fromProject)} vs ${JSON.stringify(fromDependencies)}`);
    });
} finally { await app.close(); }
