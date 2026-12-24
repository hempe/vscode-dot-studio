// manual-testing.md, "Select Solution Platform...", on a copy of src/__fixtures__/configurations (Sample.slnx: Debug and Release, Any CPU and x64;
// Lib maps Release|* to its Debug and *|x64 to its Any CPU), with the two library projects written by the check:
// - with several platforms the view title says "Debug | Any CPU" and the toolbar's configuration menu lists the platforms
// - .NET: Select Solution Platform... lists them (the active one marked current); x64 makes the title "Debug | x64"; Release from the toolbar "Release | x64"
// - Pack on App under Release|x64 packs App's Release for x64 (bin/x64/Release); Pack on Lib packs the configuration and platform the solution maps
//   it to (bin/Debug, Any CPU); the messages name each package and its folder
// - F5 (with the C# extension) starts the configuration and platform the solution maps to: App and Lib made console apps that write their
//   assembly's path; Release|x64: App runs from bin/x64/Release, Lib (mapped to Debug|Any CPU) from bin/Debug; Debug|x64: App from bin/x64/Debug
// - with one platform left in the solution file the title and the menu name no platform
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, quickItems, pickQuick, waitForToast, clearToasts, part, check, runCommand, menuLabels, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

// Libraries (Pack is offered on libraries only); for F5 they become console apps that write the path of their assembly into location.txt
// in the working folder (the project's)
const library = name => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`.replace('</PropertyGroup>', `  <RootNamespace>${name}</RootNamespace>\n  </PropertyGroup>`);
const program = name => `namespace ${name};\n\npublic class ${name}Class\n{\n    public static void Main() => System.IO.File.WriteAllText("location.txt", typeof(${name}Class).Assembly.Location);\n}\n`;
const ws = prepareFixture('configurations', {}, {
    'src/App/App.csproj': library('App'),
    'src/App/AppClass.cs': program('App'),
    'src/Lib/Lib.csproj': library('Lib'),
    'src/Lib/LibClass.cs': program('Lib'),
});
// One solution in the folder (with two the extension asks which one to open)
rmSync(join(ws.folder, 'Sample.sln'));
const slnx = join(ws.folder, 'Sample.slnx');
// App builds as x64 under the solution's x64 (the rule Visual Studio writes for it): a project without a <Platform> rule in a .slnx builds
// in Any CPU on every solution platform, as dotnet and Visual Studio build it (1.7, found with #143), and would land in bin/Release
writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('<Project Path="src/App/App.csproj" />',
    '<Project Path="src/App/App.csproj">\n    <Platform Solution="*|x64" Project="x64" />\n  </Project>'));
/** The .nupkg files below the project's bin folder, as paths with / */
const packages = project => {
    const bin = join(ws.folder, 'src', project, 'bin');
    return existsSync(bin) ? readdirSync(bin, { recursive: true }).map(file => String(file).replace(/\\/g, '/')).filter(file => file.endsWith('.nupkg')) : [];
};

const location = project => { try { return readFileSync(join(ws.folder, 'src', project, 'location.txt'), 'utf8').replace(/\\/g, '/'); } catch { return ''; } };

const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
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
        // The message names the package in the folder MSBuild evaluates for Release|x64 (bin/x64/Release), not the bin/<configuration> fallback
        const packed = await waitForToast(win, /App\.1\.0\.0\.nupkg|App wrote no package/, 60);
        check('Pack on App names App.1.0.0.nupkg in bin/x64/Release', !!packed && /Packed App\.1\.0\.0\.nupkg into .*bin[\\/]x64[\\/]Release/.test(await packed.innerText()), await toastText());
        await clearToasts(win);
        await contextMenu(win, tree, 'Lib', ['Pack']);
        const lib = await waitForToast(win, /Lib\.1\.0\.0\.nupkg/, 180);
        check('Pack on Lib names Lib.1.0.0.nupkg', !!lib, await toastText());
        check('packed in the configuration and platform the solution maps Release|x64 to (Debug, Any CPU): bin/Debug', JSON.stringify(packages('Lib')) === JSON.stringify(['Debug/Lib.1.0.0.nupkg']), JSON.stringify(packages('Lib')));
        await clearToasts(win);
    });

    await part('F5 with the platform', async () => {
        /** F5 on the project (made the startup project first): the path its assembly ran from */
        const f5 = async project => {
            rmSync(join(ws.folder, 'src', project, 'location.txt'), { force: true });
            await contextMenu(win, tree, project, ['Set as Startup Project']);
            await win.waitForTimeout(2000);
            await runCommand(win, 'Debug: Start Debugging');
            await until(() => location(project), 240);
            // The app ends by itself; the session too
            await until(async () => !await win.locator('.debug-toolbar').isVisible().catch(() => false), 30);
            return location(project);
        };
        for (const project of ['App', 'Lib']) {
            const file = join(ws.folder, 'src', project, `${project}.csproj`);
            writeFileSync(file, readFileSync(file, 'utf8').replace('<TargetFramework>', '<OutputType>Exe</OutputType>\n    <TargetFramework>'));
        }
        // The menus offer Set as Startup Project once MSBuild says they are executables
        for (const project of ['App', 'Lib']) {
            check(`${project} as a console app can be the startup project`, await until(async () => (await menuLabels(win, tree, project)).includes('Set as Startup Project'), 60));
        }
        let ran = await f5('App');
        check('Release|x64: F5 runs App from bin/x64/Release', new RegExp(String.raw`\/App\/bin\/x64\/Release\/${tfm.replace('.', '\\.')}\/App\.dll$`).test(ran), ran || '(did not run)');
        ran = await f5('Lib');
        check('Release|x64: F5 runs Lib in what the solution maps it to (Debug, Any CPU): bin/Debug', new RegExp(String.raw`\/Lib\/bin\/Debug\/${tfm.replace('.', '\\.')}\/Lib\.dll$`).test(ran), ran || '(did not run)');
        await menuButton.click();
        await tree.getByRole('menuitemradio', { name: 'Debug', exact: true }).click();
        check('Debug from the toolbar: Debug | x64', await until(async () => /Debug \| x64/.test(await header())), await header());
        ran = await f5('App');
        check('Debug|x64: F5 runs App from bin/x64/Debug', new RegExp(String.raw`\/App\/bin\/x64\/Debug\/${tfm.replace('.', '\\.')}\/App\.dll$`).test(ran), ran || '(did not run)');
        // Back to Release for the part below
        await menuButton.click();
        await tree.getByRole('menuitemradio', { name: 'Release', exact: true }).click();
        await until(async () => /Release \| x64/.test(await header()));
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
