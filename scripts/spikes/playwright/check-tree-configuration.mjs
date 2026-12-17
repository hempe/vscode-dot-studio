// The tree follows the active solution configuration (docs/solution-explorer.md, Toolbar), on a copy of src/__fixtures__/tree-configuration:
// - Debug: DebugOnly.cs shows, appsettings.json has no appsettings.Release.json under it, Dependencies > Packages has Microsoft.Extensions.Logging.Debug
// - Release from the toolbar's configuration dropdown: DebugOnly.cs is gone, appsettings.Release.json shows (nested under appsettings.json), the package is gone;
//   the open folders stay open
// - Debug again: back as before, without a new MSBuild run (cached per configuration)
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, rowByName, rows, settle, check, part,
} from './lib.mjs';

const ws = prepareFixture('tree-configuration');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const names = async () => (await rows(tree)).map(row => row.name);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
    const choose = async configuration => {
        await tree.getByRole('button', { name: 'Solution Configuration' }).click();
        await tree.getByRole('menuitemradio', { name: configuration, exact: true }).click();
        await win.waitForTimeout(300);
    };
    const visible = async name => await rowByName(tree, name).count() > 0;
    const shown = name => () => visible(name);
    const hasPackage = async () => (await names()).some(name => name.startsWith('Microsoft.Extensions.Logging.Debug'));
    const open = async () => {
        await expandPath(win, tree, ['TreeConfiguration', 'ConfigApp', 'Dependencies', 'Packages']);
        // appsettings.json has appsettings.Release.json nested under it only in Release
        const settings = rowByName(tree, 'appsettings.json');
        const icon = settings.locator('.expand-icon').first();
        if (await icon.evaluate(e => e.style.visibility !== 'hidden' && e.style.transform.includes('rotate(0deg)')).catch(() => false)) {
            await icon.click();
            await win.waitForTimeout(600);
        }
        await settle(win, tree, 1000);
    };

    await part('Debug', async () => {
        await open();
        check('Debug: DebugOnly.cs shows', await until(shown('DebugOnly.cs')), JSON.stringify(await names()));
        check('Debug: appsettings.Release.json does not', !await visible('appsettings.Release.json'), JSON.stringify(await names()));
        check('Debug: Packages has the Debug-only Microsoft.Extensions.Logging.Debug', await until(hasPackage), JSON.stringify(await names()));
    });

    await part('Release', async () => {
        await choose('Release');
        check('Release: DebugOnly.cs is gone', await until(async () => !await visible('DebugOnly.cs'), 60), JSON.stringify(await names()));
        await open();
        check('Release: appsettings.Release.json shows', await until(shown('appsettings.Release.json')), JSON.stringify(await names()));
        check('Release: the Debug-only package is gone', await until(async () => !await hasPackage()), JSON.stringify(await names()));
        check('Release: Program.cs still shows and the project stays open', await visible('Program.cs') && await visible('Dependencies'), JSON.stringify(await names()));
        const description = await win.locator('.pane-header', { hasText: 'Solution Explorer' }).first().innerText().catch(() => '');
        check('the view says Release', /Release/.test(description), description);
    });

    await part('Debug again', async () => {
        await choose('Debug');
        check('Debug again: DebugOnly.cs is back', await until(shown('DebugOnly.cs'), 10), JSON.stringify(await names()));
        check('Debug again: appsettings.Release.json is gone', await until(async () => !await visible('appsettings.Release.json'), 10), JSON.stringify(await names()));
        check('Debug again: the package is back', await until(hasPackage, 10), JSON.stringify(await names()));
    });
} finally {
    await app.close();
}
