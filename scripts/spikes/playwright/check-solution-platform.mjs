// manual-testing.md, "Select Solution Platform...", on a copy of src/__fixtures__/configurations (Sample.slnx: Debug and Release, Any CPU and x64;
// Lib maps Release|* to its Debug and *|x64 to its Any CPU), with the two library projects written by the check:
// - with several platforms the view title says "Debug | Any CPU" and the toolbar's configuration menu lists the platforms
// - .NET: Select Solution Platform... lists them (the active one marked current); x64 makes the title "Debug | x64"; Release from the toolbar "Release | x64"
// - Pack on App under Release|x64 packs App's Release for x64 (bin/x64/Release); Pack on Lib packs the configuration and platform the solution maps
//   it to (bin/Debug, Any CPU); the message naming App's package is an expected failure (a known bug, see the part)
// - with one platform left in the solution file the title and the menu name no platform
// Not covered: F5 with the mapped configuration and platform (the debugger).
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, quickItems, pickQuick, waitForToast, clearToasts, part, check } from './lib.mjs';

const library = name => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`.replace('</PropertyGroup>', `  <RootNamespace>${name}</RootNamespace>\n  </PropertyGroup>`);
const ws = prepareFixture('configurations', {}, {
    'src/App/App.csproj': library('App'),
    'src/App/AppClass.cs': 'namespace App;\n\npublic class AppClass\n{\n}\n',
    'src/Lib/Lib.csproj': library('Lib'),
    'src/Lib/LibClass.cs': 'namespace Lib;\n\npublic class LibClass\n{\n}\n',
});
// One solution in the folder (with two the extension asks which one to open)
rmSync(join(ws.folder, 'Sample.sln'));
const slnx = join(ws.folder, 'Sample.slnx');
/** An assertion that fails because of a known bug: XFAIL does not fail the run; XPASS does, so the check is turned back into a plain one once the bug is fixed */
const expectedFailure = (name, ok, detail = '') => {
    if (ok) { console.log(`XPASS ${name} (the known bug is fixed: make this a plain check)`); process.exitCode = 1; } else console.log(`XFAIL ${name} (known bug) ${detail}`);
};
/** The .nupkg files below the project's bin folder, as paths with / */
const packages = project => {
    const bin = join(ws.folder, 'src', project, 'bin');
    return existsSync(bin) ? readdirSync(bin, { recursive: true }).map(file => String(file).replace(/\\/g, '/')).filter(file => file.endsWith('.nupkg')) : [];
};

const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await condition();
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};
const header = () => win.locator('.pane-header', { hasText: 'Solution Explorer' }).first().innerText().then(text => text.replace(/\s+/g, ' '), () => '');
const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => []));
/** Runs a palette command once the palette's input has the focus with its '>' (typing earlier lands elsewhere) */
const palette = async title => {
    for (let attempt = 1; ; attempt++) {
        await win.keyboard.press('Control+Shift+p');
        if (await until(() => win.evaluate(() => !!document.activeElement?.matches('.quick-input-widget .quick-input-box input') && document.activeElement.value === '>'), 3)) break;
        if (attempt >= 3) throw new Error(`the command palette did not open for ${title}`);
        await win.keyboard.press('Escape');
    }
    await win.keyboard.type(title);
    await win.waitForTimeout(900);
    await win.keyboard.press('Enter');
};

try {
    const tree = await openSolutionExplorer(win);
    const menuButton = tree.getByRole('button', { name: 'Solution Configuration' });
    /** The toolbar's configuration menu: { label, checked } of its radio items, closed again */
    const menu = async () => {
        await menuButton.click();
        const items = tree.getByRole('menuitemradio');
        await items.first().waitFor({ timeout: 5000 });
        const list = await items.evaluateAll(all => all.map(item => ({ label: item.textContent.trim(), checked: item.getAttribute('aria-checked') === 'true' })));
        await win.keyboard.press('Escape');
        return list;
    };

    await part('several platforms', async () => {
        check('the view title says Debug | Any CPU', await until(async () => /Debug \| Any CPU/.test(await header())), await header());
        const items = await menu();
        check('the toolbar\'s configuration menu lists Any CPU (checked) and x64', items.some(item => item.label === 'Any CPU' && item.checked) && items.some(item => item.label === 'x64' && !item.checked), JSON.stringify(items));
    });

    await part('Select Solution Platform', async () => {
        await palette('.NET: Select Solution Platform...');
        const items = await until(async () => { const list = await quickItems(win); return list.length > 0 && list; }, 10) || [];
        check('.NET: Select Solution Platform... lists Any CPU (current) and x64', items.length === 2 && /^Any CPU.*current/.test(items[0]) && /^x64/.test(items[1]), JSON.stringify(items));
        await pickQuick(win, /^x64/);
        check('x64 makes the view title Debug | x64', await until(async () => /Debug \| x64/.test(await header())), await header());
        const radios = await menu();
        check('and the menu checks x64', radios.some(item => item.label === 'x64' && item.checked), JSON.stringify(radios));
        await menuButton.click();
        await tree.getByRole('menuitemradio', { name: 'Release', exact: true }).click();
        check('Release from the toolbar: Release | x64', await until(async () => /Release \| x64/.test(await header())), await header());
    });

    await part('Pack', async () => {
        await expandPath(win, tree, ['Sample']);
        await contextMenu(win, tree, 'App', ['Pack']);
        check('packed under Release|x64: bin/x64/Release', await until(() => packages('App').length > 0, 180) && JSON.stringify(packages('App')) === JSON.stringify(['x64/Release/App.1.0.0.nupkg']), JSON.stringify(packages('App')));
        // KNOWN BUG (expected failure): the message after Pack does not name the package. reportPacked (src/services/build/pack.ts) asks
        // `dotnet msbuild -getProperty:PackageOutputPath`, which prints a single property as plain text, not JSON: JSON.parse throws ("Could not read
        // PackageOutputPath" in the log) and it falls back to bin/<configuration>, without the platform (bin/Release here), where it finds no package.
        // Lib passes below only because its fallback bin/Debug happens to be right.
        const packed = await waitForToast(win, /App\.1\.0\.0\.nupkg|App wrote no package/, 60);
        expectedFailure('Pack on App names App.1.0.0.nupkg', !!packed && /Packed App\.1\.0\.0\.nupkg/.test(await packed.innerText()), await toastText());
        await clearToasts(win);
        await contextMenu(win, tree, 'Lib', ['Pack']);
        const lib = await waitForToast(win, /Lib\.1\.0\.0\.nupkg/, 180);
        check('Pack on Lib names Lib.1.0.0.nupkg', !!lib, await toastText());
        check('packed in the configuration and platform the solution maps Release|x64 to (Debug, Any CPU): bin/Debug', JSON.stringify(packages('Lib')) === JSON.stringify(['Debug/Lib.1.0.0.nupkg']), JSON.stringify(packages('Lib')));
        await clearToasts(win);
    });

    await part('one platform', async () => {
        writeFileSync(slnx, readFileSync(slnx, 'utf8').replace(/\s*<Platform Name="x64" \/>/, '').replace(/\s*<Platform Solution="\*\|x64" Project="Any CPU" \/>/, '').replace(/\s*<Build Solution="Debug\|x64" Project="false" \/>/, ''));
        check('with Any CPU only the view title names no platform', await until(async () => /Release/.test(await header()) && !/\|/.test(await header()), 30), await header());
        const items = await menu();
        check('and the menu lists no platform', !items.some(item => /Any CPU|x64/.test(item.label)) && items.some(item => item.label === 'Release' && item.checked), JSON.stringify(items));
    });
} finally {
    await app.close();
}
