// docs/nuget.md, Update... on a package (Visual Studio's, NuGet 5.9): right-click an outdated package under Dependencies > Packages > Update...
// opens the project's NuGet manager on the Updates tab with that package selected; a second Update... reuses the open manager.
// Not covered: a package without an update (lands on Installed: unit tests of openAt), and without the network (nuget.org is asked).
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, contextMenu, findFrame, isolateHome, sh, check, part, editorTabs, rowByName } from './lib.mjs';

const ws = prepareWorkspace({ 'shinobi.solutionExplorer.previewSelectedItems': false });
isolateHome(ws);
// An old Serilog: nuget.org has newer ones
await sh(ws, 'dotnet add src/Shop.Core/Shop.Core.csproj package Serilog --version 4.2.0');
await sh(ws, 'dotnet restore Contoso.slnx');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Packages']);
    await settle(win, tree);

    const selectedTab = async frame => (await frame.locator('[role="tab"][aria-selected="true"]').first().innerText().catch(() => '')).trim();
    const selectedRow = async frame => (await frame.locator('[role="option"][aria-selected="true"]').first().innerText().catch(() => '')).trim();
    const landed = async frame => {
        for (let i = 0; i < 90; i++) {
            if (/^Updates/.test(await selectedTab(frame)) && /^Serilog/.test(await selectedRow(frame))) return true;
            await win.waitForTimeout(1000);
        }
        return false;
    };

    await part('newer version note', async () => {
        // Asked in the background when Packages opens (nuget.org), then the tree shows it
        let note = '';
        for (let i = 0; i < 90 && !note; i++) {
            await win.waitForTimeout(1000);
            note = (await rowByName(tree, 'Serilog (4.2.0)').locator('.node-note').innerText({ timeout: 1000 }).catch(() => '')).trim();
        }
        check('Serilog (4.2.0) notes a newer version, muted ("x.y.z available")', /^\d+\.\d+\.\d+ available$/.test(note), note);
    });

    await part('Update... on Serilog', async () => {
        await contextMenu(win, tree, 'Serilog (4.2.0)', ['Update...']);
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        check('the NuGet manager opens', !!manager);
        const ok = manager && await landed(manager);
        check('on the Updates tab with Serilog selected', !!ok, manager ? `${await selectedTab(manager)} / ${await selectedRow(manager)}` : '');
        const tabs = (await editorTabs(win)).filter(tab => /NuGet/.test(tab));
        check('as the manager of Shop.Core', tabs.some(tab => /Shop\.Core/.test(tab)), JSON.stringify(tabs));
    });

    await part('again, with the manager open', async () => {
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 10);
        await manager?.getByRole('tab', { name: 'Browse' }).click().catch(() => undefined);
        await contextMenu(win, tree, 'Serilog (4.2.0)', ['Update...']);
        check('the open manager goes back to Serilog on Updates', !!manager && await landed(manager));
        check('no second manager tab', (await editorTabs(win)).filter(tab => /NuGet/.test(tab)).length === 1, JSON.stringify(await editorTabs(win)));
    });
} finally {
    await app.close();
}
