// docs/nuget.md, "Add Package..." (#91): right-click a project's Dependencies > Packages > Add Package..., on a copy of
// src/__fixtures__/central-packages/cpm whose packages come from a local feed (cpm-lib.mjs), Humanizer.Core with a prerelease on the feed:
// - a text that matches nothing: the list says no package was found
// - Legacy (CPM off): "Humani" finds Humanizer.Core; its versions start with 2.14.1 (Latest stable), the prerelease marked; picked, Legacy.csproj
//   gets Version="2.14.1", a notification says so and the tree shows Humanizer.Core (2.14.1)
// - GlobalOnly (Central Package Management): the same package gets a PackageReference without a version and a PackageVersion in
//   Directory.Packages.props
import { openSolutionExplorer, settle, part, check, clearToasts, contextMenuOn, waitForToast, quickInput, quickItems, pickQuick } from './lib.mjs';
import { FEED, prepareCpm, launch, until, expandAfter, projectPackages, rowIndex } from './cpm-lib.mjs';

const cpm = await prepareCpm({ packages: { ...FEED, 'Humanizer.Core': ['2.14.1', '3.0.0-beta.1'] } });
const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandAfter(win, tree, ['Central', 'GlobalOnly', 'Dependencies']);
    await expandAfter(win, tree, ['Legacy', 'Dependencies', 'Packages']);
    const packageIn = async (project, id) => (await projectPackages(tree, project)).find(name => name.startsWith(`${id} (`)) ?? '';
    /** Right-clicks the project's Packages node > Add Package... and waits for the search */
    const addPackageTo = async project => {
        const p = await rowIndex(tree, project);
        const packages = await rowIndex(tree, 'Packages', await rowIndex(tree, 'Dependencies', p));
        await contextMenuOn(win, tree.locator('.tree-node').nth(packages), ['Add Package...']);
        return quickInput(win, 15);
    };
    /** The rows of the open quick pick once one matches (the search answers after a pause in typing) */
    const rowsWith = async pattern => {
        let items = [];
        // quickItems waits 15 s for a quick pick that is not there: only asked while one is open
        await until(win, async () => await win.locator('.quick-input-widget').isVisible() && (items = await quickItems(win)).some(item => pattern.test(item)), 30);
        return items;
    };

    await part('nothing found', async () => {
        const search = await addPackageTo('Legacy');
        check('the search opens, titled for the project', !!search && /Add Package to Legacy/.test(await search.innerText({ timeout: 2000 }).catch(() => '')));
        await win.keyboard.type('zzzz');
        const items = await rowsWith(/No package found/);
        check('a text that matches nothing: the list says so', items.some(item => /No package found for "zzzz"/.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
    });

    await part('Legacy (CPM off)', async () => {
        await addPackageTo('Legacy');
        await win.keyboard.type('Humani');
        const found = await rowsWith(/^Humanizer\.Core/);
        check('"Humani" finds Humanizer.Core with its newest version', found.some(item => /^Humanizer\.Core 2\.14\.1/.test(item)), JSON.stringify(found));
        await pickQuick(win, /^Humanizer\.Core/);
        const versions = await rowsWith(/Latest stable/);
        check('the versions start with 2.14.1, Latest stable; the prerelease is marked', /^2\.14\.1 Latest stable/.test(versions[0] ?? '') && versions.some(item => /^3\.0\.0-beta\.1 Prerelease/.test(item)), JSON.stringify(versions));
        await pickQuick(win, /^2\.14\.1/);
        check('Legacy.csproj gets Humanizer.Core 2.14.1',
            await until(win, async () => /<PackageReference Include="Humanizer\.Core" Version="2\.14\.1" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('a notification says so', !!await waitForToast(win, /Installed Humanizer\.Core 2\.14\.1 in Legacy\./, 60));
        check('the tree shows Humanizer.Core (2.14.1)', await until(win, async () => (await packageIn('Legacy', 'Humanizer.Core')).startsWith('Humanizer.Core (2.14.1)'), 120), await packageIn('Legacy', 'Humanizer.Core'));
        await clearToasts(win);
    });

    await part('GlobalOnly (Central Package Management)', async () => {
        // GlobalOnly has no package of its own yet: Packages shows once it has one; its Dependencies node is open
        await until(win, async () => await rowIndex(tree, 'Packages', await rowIndex(tree, 'Dependencies', await rowIndex(tree, 'GlobalOnly'))) >= 0, 30);
        await addPackageTo('GlobalOnly');
        await win.keyboard.type('Humani');
        await rowsWith(/^Humanizer\.Core/);
        await pickQuick(win, /^Humanizer\.Core/);
        await rowsWith(/Latest stable/);
        await pickQuick(win, /^2\.14\.1/);
        check('GlobalOnly.csproj gets a PackageReference without a version',
            await until(win, async () => /<PackageReference Include="Humanizer\.Core" \/>/.test(cpm.read('GlobalOnly/GlobalOnly.csproj')), 120), cpm.read('GlobalOnly/GlobalOnly.csproj'));
        check('Directory.Packages.props gets PackageVersion Humanizer.Core 2.14.1',
            await until(win, async () => /<PackageVersion Include="Humanizer\.Core" Version="2\.14\.1" \/>/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
        check('a notification says so', !!await waitForToast(win, /Installed Humanizer\.Core 2\.14\.1 in GlobalOnly\./, 60));
    });
} finally {
    await app.close();
    cpm.feed.close();
}
