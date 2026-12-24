// docs/tests.md, "When the Testing view updates": the Test Explorer follows changes to test project files without a build, on
// src/__fixtures__/test-frameworks (MSTestMtp: MSTest.Sdk on Microsoft.Testing.Platform, net10.0). Every project file is edited from
// outside VS Code, as a branch switch or another editor would.
// - a framework added to TargetFrameworks: its item comes as "not built yet", the built framework keeps its tests; taken out again,
//   its item goes; no build runs for either (the new framework's output folder stays missing)
// - a project file MSBuild can't read (a saved typo, #77): the item stays with its tests and says "The project file cannot be read:"
//   with MSBuild's first error line; fixed and saved, the message goes and the tests are still there
// - a project added to the solution (.slnx edited) is no test project until it gets a test package: then it is listed "not built yet"
//   (its restore does not have the package yet), and after a build (Ctrl+Shift+B) its tests are there; taken out of the solution, it goes
// - a framework whose runtime is not installed: the item says "net9.0: the .NET 9.0 runtime is not installed" instead of dotnet's
//   output. With the .NET 9 runtime missing (no runner has it but where it is preinstalled) a real net9.0 target; else the built
//   runtimeconfig.json asks for a .NET 99.0 runtime, which no machine has
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, check, part, appFramework, appFrameworkMajor } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareFixture('test-frameworks');
const at = (...parts) => join(ws.folder, ...parts);
const mtpProject = at('MSTestMtp', 'MSTestMtp.csproj');
const mtpOriginal = readFileSync(mtpProject, 'utf8');
const withFrameworks = frameworks => mtpOriginal.replace(`<TargetFramework>${tfm}</TargetFramework>`, `<TargetFrameworks>${frameworks}</TargetFrameworks>`);
const slnx = at('TestFrameworks.slnx');
const slnxOriginal = readFileSync(slnx, 'utf8');

const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
try {
    await openSolutionExplorer(win);
    await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();

    const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');
    const rowTexts = async () => (await rows.allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
    /** The text of the project's root row ("MSTestMtp (net8.0) not built yet: ..."), or undefined when it isn't listed */
    const projectRow = async name => (await rowTexts()).find(t => t.replace(/\s*not built yet.*$/, '') === name);
    const notBuilt = async () => (await rowTexts()).filter(t => t.includes('not built yet')).length;
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    /** Every row of the Testing view, the list walked with the keys (it is a virtual list): opens the rows on the way */
    const walk = async () => {
        const seen = new Set();
        await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
        await win.keyboard.press('Home');
        for (let i = 0; i < 40; i++) {
            await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(120);
            await win.keyboard.press('ArrowDown');
            await win.waitForTimeout(40);
            for (const text of await rowTexts()) seen.add(text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, ''));
        }
        return [...seen];
    };
    const build = async dll => {
        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 120 && !existsSync(dll); i++) await win.waitForTimeout(1000);
        return existsSync(dll);
    };

    await part('discovery', async () => {
        await waitFor(async () => await notBuilt() === 3, 30);
        check('the three test projects are listed, not built yet', await notBuilt() === 3, JSON.stringify(await rowTexts()));
        // The refreshes at the start (the view opening, the solution loading) end before the button's build
        await win.waitForTimeout(process.env.CI ? 20000 : 5000);
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        check('the refresh builds and discovers them', await waitFor(async () => await notBuilt() === 0 && (await rowTexts()).length >= 3, 240), JSON.stringify(await rowTexts()));
    });

    await part('a framework added to TargetFrameworks and taken out, without a build', async () => {
        writeFileSync(mtpProject, withFrameworks(`net8.0;${tfm}`));
        const added = await waitFor(async () => (await projectRow('MSTestMtp (net8.0)'))?.includes('not built yet') && !!await projectRow(`MSTestMtp (${tfm})`), 60);
        check(`net8.0 comes as "not built yet", ${tfm} next to it`, added, JSON.stringify(await rowTexts()));
        check(`${tfm} is built: it is not "not built yet"`, !(await projectRow(`MSTestMtp (${tfm})`))?.includes('not built yet'), JSON.stringify(await rowTexts()));
        check('MSTestMtp without a framework is gone', !await projectRow('MSTestMtp'), JSON.stringify(await rowTexts()));
        // Its item is new (one per framework now): its tests come from the build that is there, discovered a moment later
        let seen = [];
        for (let i = 0; i < 12 && !seen.includes('MtpAdds'); i++) {
            if (i > 0) await win.waitForTimeout(5000);
            seen = await walk();
        }
        check(`${tfm} has its tests, from the build that is there`, seen.includes('MtpAdds'), JSON.stringify(seen));

        writeFileSync(mtpProject, mtpOriginal);
        const removed = await waitFor(async () => !await projectRow('MSTestMtp (net8.0)') && !await projectRow(`MSTestMtp (${tfm})`) && !!await projectRow('MSTestMtp'), 60);
        check('taken out again: MSTestMtp is one item again, net8.0 gone', removed, JSON.stringify(await rowTexts()));
        check('nothing was built for net8.0', !existsSync(at('MSTestMtp', 'bin', 'Debug', 'net8.0')));
    });

    await part('a project file MSBuild cannot read, then fixed', async () => {
        const unreadable = 'The project file cannot be read:';
        const row = async () => (await rowTexts()).find(text => text.startsWith('MSTestMtp') && text.includes(unreadable));
        // A saved typo in an end tag: MSB4025, the file is no XML MSBuild can load
        writeFileSync(mtpProject, mtpOriginal.replace('</PropertyGroup>', '</PropertyGrup>'));
        const marked = await waitFor(async () => !!await row(), 60);
        check('MSTestMtp stays, saying the project file cannot be read', marked, JSON.stringify(await rowTexts()));
        check('with MSBuild\'s error (MSB4025)', !!(await row())?.includes('MSB4025'), JSON.stringify(await rowTexts()));
        const seen = await walk();
        check('its tests stay listed', seen.includes('MtpAdds'), JSON.stringify(seen));

        writeFileSync(mtpProject, mtpOriginal);
        const recovered = await waitFor(async () => !!await projectRow('MSTestMtp') && !(await rowTexts()).some(text => text.includes(unreadable)), 60);
        check('fixed and saved: the message goes', recovered, JSON.stringify(await rowTexts()));
        const after = await walk();
        check('and the tests are still there', after.includes('MtpAdds'), JSON.stringify(after));
    });

    await part('a project added to the solution gets a test package', async () => {
        const dir = at('Extra');
        mkdirSync(dir, { recursive: true });
        const plain = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';
        writeFileSync(join(dir, 'Extra.csproj'), plain);
        writeFileSync(join(dir, 'Greeter.cs'), 'namespace Extra;\n\npublic static class Greeter\n{\n    public static string Hello() => "Hello";\n}\n');
        writeFileSync(slnx, slnxOriginal.replace('</Solution>', '  <Project Path="Extra/Extra.csproj" />\n</Solution>'));
        // Built (and restored) as a library first: the test package comes after its restore
        const dll = join(dir, 'bin', 'Debug', 'net8.0', 'Extra.dll');
        await win.waitForTimeout(3000); // deliberate: lets the extension read the changed solution before the build starts (input)
        check('the solution builds with Extra', await build(dll));
        await win.waitForTimeout(8000); // deliberate: a library must NOT be listed; it would be within this
        check('Extra, a library, is not listed', !await projectRow('Extra'), JSON.stringify(await rowTexts()));

        writeFileSync(join(dir, 'Extra.csproj'), plain.replace('</Project>', '  <ItemGroup>\n    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="18.13.0" />\n    <PackageReference Include="MSTest.TestAdapter" Version="4.5.3" />\n    <PackageReference Include="MSTest.TestFramework" Version="4.5.3" />\n  </ItemGroup>\n</Project>'));
        writeFileSync(join(dir, 'GreeterTests.cs'), 'using Microsoft.VisualStudio.TestTools.UnitTesting;\n\nnamespace Extra;\n\n[TestClass]\npublic class GreeterTests\n{\n    [TestMethod]\n    public void ExtraSaysHello() => Assert.AreEqual("Hello", Greeter.Hello());\n}\n');
        const listed = await waitFor(async () => (await projectRow('Extra'))?.includes('not built yet'), 60);
        check('with a test package Extra is listed, "not built yet" (not restored for it yet)', listed, JSON.stringify(await rowTexts()));

        const before = existsSync(dll) ? readFileSync(dll).length : 0;
        await win.keyboard.press('Control+Shift+b');
        const discovered = await waitFor(async () => !!await projectRow('Extra') && !(await projectRow('Extra')).includes('not built yet'), 240);
        check('after a build its tests are discovered', discovered, `${JSON.stringify(await rowTexts())} (dll ${before} bytes before)`);
        // Discovered once the build's end has been seen (a look during the build may find the library it was before)
        let seen = [];
        for (let i = 0; i < 12 && !seen.includes('ExtraSaysHello'); i++) {
            if (i > 0) await win.waitForTimeout(5000);
            seen = await walk();
        }
        check('ExtraSaysHello is in the Testing view', seen.includes('ExtraSaysHello'), JSON.stringify(seen));

        writeFileSync(slnx, slnxOriginal);
        check('taken out of the solution, Extra goes', await waitFor(async () => !await projectRow('Extra'), 60), JSON.stringify(await rowTexts()));
    });

    await part('a framework whose runtime is not installed', async () => {
        const runtimes = execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8' });
        const net9Missing = !/^Microsoft\.NETCore\.App 9\./m.test(runtimes);
        let item, expected;
        if (net9Missing) {
            console.log('      the .NET 9 runtime is not installed here: a net9.0 target');
            item = 'MSTestMtp (net9.0)';
            expected = 'net9.0: the .NET 9.0 runtime is not installed';
            writeFileSync(mtpProject, withFrameworks(`${tfm};net9.0`));
            check('net9.0 comes as "not built yet"', await waitFor(async () => (await projectRow(item))?.includes('not built yet'), 60), JSON.stringify(await rowTexts()));
            await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        } else {
            console.log('      the .NET 9 runtime is installed here: the built MSTestMtp asks for .NET 99.0');
            item = 'MSTestMtp';
            expected = 'net99.0: the .NET 99.0 runtime is not installed';
            const output = at('MSTestMtp', 'bin', 'Debug', tfm);
            const config = join(output, 'MSTestMtp.runtimeconfig.json');
            writeFileSync(config, readFileSync(config, 'utf8').replace(new RegExp(`"version":\\s*"${appFrameworkMajor()}\\.[^"]*"`), '"version": "99.0.0"'));
            // A newer build than the one discovered, and a project file change that makes the Test Explorer look again
            const later = new Date(Date.now() + 5000);
            utimesSync(join(output, 'MSTestMtp.dll'), later, later);
            writeFileSync(mtpProject, `${mtpOriginal}\n`);
        }
        const errorRow = async () => (await walk()).find(text => text.includes(expected));
        let shown;
        for (let i = 0; i < 24 && !shown; i++) {
            shown = await errorRow();
            if (!shown) await win.waitForTimeout(5000);
        }
        if (!shown && process.env.PW_VERBOSE) {
            await win.screenshot({ path: '/tmp/te-edit/runtime.png' });
            console.log(await rows.evaluateAll(l => l.map(e => e.outerHTML.slice(0, 600)).join('\n')));
        }
        check(`${item} says "${expected}"`, !!shown, JSON.stringify(await walk()));
        // docs/images/tests-missing-runtime.png: the Testing view with the item (PW_DOCS_SHOT=<file>)
        if (shown && process.env.PW_DOCS_SHOT) {
            // The sidebar widened (its sash dragged) so that the message fits, the top rows only
            const box = await win.locator('.part.sidebar').boundingBox();
            await win.mouse.move(box.x + box.width + 1, box.y + 300);
            await win.mouse.down();
            await win.mouse.move(box.x + box.width + 260, box.y + 300, { steps: 10 });
            await win.mouse.up();
            await win.mouse.move(box.x + box.width + 600, box.y + 600);
            await win.waitForTimeout(1500); // deliberate: lets the side bar finish its resize before the docs screenshot (no check of it)
            const wide = await win.locator('.part.sidebar').boundingBox();
            await win.screenshot({ path: process.env.PW_DOCS_SHOT, clip: { x: wide.x, y: wide.y, width: wide.width, height: 200 } });
        }
        check('not dotnet\'s own error text', !(await walk()).some(text => text.includes('You must install or update .NET')), JSON.stringify(await walk()));
    });
} finally {
    await app.close();
}
