// docs/remove-unused-references.md, on a copy of src/__fixtures__/unused-references with the Open VSX C# extension ({ csharp: 'open-vsx' }):
// App uses Newtonsoft.Json and the project Used, not Humanizer.Core and not the project Lib, and has the analyzer package StyleCop.Analyzers;
// Tests (xunit, the test SDK, a collector and a runner) uses xunit only, not its project reference App; Used has no references.
// - the menu: Remove Unused References... on a project and on its Dependencies node
// - Tests from its Dependencies: the dialog lists App (Remove) and the test SDK, collector and runner (Keep, "MSBuild props or targets"), not
//   xunit; Cancel closes it and leaves the project file alone
// - App: Humanizer.Core and Lib (Remove), StyleCop.Analyzers (Keep, analyzers); not Newtonsoft.Json or Used. Lib set to Keep, Apply: only
//   Humanizer.Core leaves the project file, the rest of the file as it was; "Removed 1 reference from App."; the tab closes; App still builds
// - Used: "Used has no unused references.", no dialog
// Restores from nuget.org into a home folder of the run's own.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, waitForToast, clearToasts, editorTabs,
    isolateHome, sh, part, check, waitForFileContent, toasts,
} from './lib.mjs';
import { waitForCSharp } from './lib-refactor.mjs';

const ws = prepareFixture('unused-references');
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore UnusedReferences.sln 2>&1');
check('the fixture restores', !/: error /i.test(restore), restore.slice(-800));

const appProject = join(ws.folder, 'App', 'App.csproj');
const testsProject = join(ws.folder, 'Tests', 'Tests.csproj');
const appBefore = readFileSync(appProject, 'utf8');
const testsBefore = readFileSync(testsProject, 'utf8');
const TITLE = /Remove Unused References/;

const { app, win } = await launch(ws, { csharp: 'open-vsx' });
try {
    const tree = await openSolutionExplorer(win);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { const value = await fn(); if (value) return value; await win.waitForTimeout(500); } return undefined; };

    /** Remove Unused References... on the row (of the project); the dialog's frame, or the toast's text when none opens. Asked again while the server is still loading */
    async function open(row, project = row) {
        for (let attempt = 1; attempt <= 6; attempt++) {
            await contextMenu(win, tree, row, ['Remove Unused References...']);
            // not the progress ("Looking for unused references in App...")
            const outcome = await until(async () => await findFrame(win, new RegExp(`These references of ${project} are not used`), 0.5)
                ?? (await toasts(win)).find(text => /has no unused references|has not loaded|compile error|Restore .* first|failed|cannot run|needs the C#/i.test(text)), 120);
            if (typeof outcome !== 'string' || !/has not loaded/.test(outcome) || attempt === 6) return outcome;
            await clearToasts(win);
            await win.waitForTimeout(10000);
        }
    }
    /** The dialog's rows: [reference, type, action, note] */
    const rowsOf = frame => frame.locator('table tbody tr').evaluateAll(rows => rows.map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent.trim())));
    const dialogOpen = async () => (await editorTabs(win)).some(tab => TITLE.test(tab));

    await part('the menu', async () => {
        await expandPath(win, tree, ['UnusedReferences', 'Tests']);
        const project = await menuLabels(win, tree, 'Tests');
        await win.keyboard.press('Escape');
        check('a project has Remove Unused References...', project.includes('Remove Unused References...'), JSON.stringify(project));
        const dependencies = await menuLabels(win, tree, 'Dependencies');
        await win.keyboard.press('Escape');
        check('its Dependencies node too', dependencies.includes('Remove Unused References...'), JSON.stringify(dependencies));
    });

    await part('Tests from its Dependencies node, Cancel', async () => {
        const dialog = await open('Dependencies', 'Tests');
        check('the dialog opens', !!dialog && typeof dialog !== 'string', String(dialog));
        if (!dialog || typeof dialog === 'string') return;
        const rows = await rowsOf(dialog);
        const row = name => rows.find(cells => cells[0] === name);
        check('App, a project reference the tests do not use: Remove', JSON.stringify(row('App')?.slice(0, 3)) === JSON.stringify(['App', 'Project', 'Remove']), JSON.stringify(rows));
        for (const name of ['coverlet.collector', 'xunit.runner.visualstudio']) {
            check(`${name}: Keep, the build needs it`, row(name)?.[2] === 'Keep' && /MSBuild props or targets/.test(row(name)?.[3] ?? ''), JSON.stringify(row(name)));
        }
        // The test SDK's build generates the entry point, whose attribute is in its test platform's assembly: used by the (generated) code
        check('Microsoft.NET.Test.Sdk is used (its generated entry point) or kept for the build', !row('Microsoft.NET.Test.Sdk') || row('Microsoft.NET.Test.Sdk')[2] === 'Keep', JSON.stringify(rows));
        check('xunit (used through xunit.core and xunit.assert) is not listed', !row('xunit'), JSON.stringify(rows));
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        check('Cancel closes the tab', !!await until(async () => !await dialogOpen(), 10), JSON.stringify(await editorTabs(win)));
        check('and leaves the project file alone', readFileSync(testsProject, 'utf8') === testsBefore);
    });

    await part('App: Keep one, Apply', async () => {
        const dialog = await open('App');
        check('the dialog opens', !!dialog && typeof dialog !== 'string', String(dialog));
        if (!dialog || typeof dialog === 'string') return;
        const rows = await rowsOf(dialog);
        check('the unused ones: Humanizer.Core and StyleCop.Analyzers (packages), Lib (project)', JSON.stringify(rows.map(cells => cells.slice(0, 3))) === JSON.stringify([
            ['Humanizer.Core', 'Package', 'Remove'],
            ['StyleCop.Analyzers', 'Package', 'Keep'],
            ['Lib', 'Project', 'Remove'],
        ]), JSON.stringify(rows));
        check('StyleCop.Analyzers says why it is kept', /analyzers/.test(rows.find(cells => cells[0] === 'StyleCop.Analyzers')?.[3] ?? ''), JSON.stringify(rows));
        await dialog.getByRole('combobox', { name: 'Lib action' }).click();
        await dialog.getByRole('option', { name: 'Keep' }).click();
        check('Lib set to Keep', (await dialog.getByRole('combobox', { name: 'Lib action' }).innerText()).trim() === 'Keep');
        // Apply closes the tab, and with it the frame the click runs in: a click that lands can still end in "Target page, context or
        // browser has been closed" (one run in three timed out that way). Such an end counts as clicked; what Apply did is checked below
        await dialog.getByRole('listbox').first().waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
        await dialog.getByRole('button', { name: 'Apply' }).click({ timeout: 15000, noWaitAfter: true }).catch(error => {
            if (!/closed|detached/i.test(String(error?.message))) throw error;
        });

        const expected = appBefore.replace(/[ \t]*<PackageReference Include="Humanizer\.Core" Version="[^"]*" \/>\r?\n/, '');
        const { ok, text } = await waitForFileContent(appProject, written => written === expected);
        check('only Humanizer.Core left the project file, the rest of it as it was', ok && expected !== appBefore, text);
        check('"Removed 1 reference from App."', !!await waitForToast(win, /Removed 1 reference from App\./), JSON.stringify(await toasts(win)));
        check('the tab closed', !!await until(async () => !await dialogOpen(), 10), JSON.stringify(await editorTabs(win)));
        await clearToasts(win);
        const build = await sh(ws, 'dotnet build App/App.csproj -nologo 2>&1');
        check('App still builds', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1200));
    });

    await part('a project without unused references', async () => {
        const outcome = await open('Used');
        check('"Used has no unused references.", no dialog', outcome === 'Used has no unused references.' || /Used has no unused references\./.test(String(outcome)), String(outcome));
        check('no dialog opened', !await dialogOpen());
    });
} finally {
    await app.close();
}
