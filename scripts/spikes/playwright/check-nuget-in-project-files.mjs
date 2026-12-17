// docs/nuget.md, "In project files": an old package version in a .csproj is underlined (a yellow wavy decoration, no Problems entry), its
// hover says "x.y.z available", the quick fix opens the project's NuGet manager at the package (Updates tab), and completion lists the
// versions inside Version="" and package ids inside Include="".
// Not covered: private feeds with credentials (the same sources and authentication as the NuGet manager: its checks), Directory.Packages.props
// (the same code; the solution's manager opens there), and without the network (nuget.org is asked).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, findFrame, isolateHome, check, part, editorTabs, repo } from './lib.mjs';

const csproj = 'src/Shop.Core/Shop.Core.csproj';
const original = readFileSync(join(repo, 'scripts/screenshots/sample', csproj), 'utf8');
// An old Serilog: nuget.org has newer ones
const withSerilog = original.replace('<ItemGroup>\r\n', '<ItemGroup>\n').replace('<ItemGroup>\n', '<ItemGroup>\n    <PackageReference Include="Serilog" Version="4.1.0" />\n');
const ws = prepareWorkspace({ 'shinobi.solutionExplorer.previewSelectedItems': false }, { [csproj]: withSerilog });
isolateHome(ws);
const { app, win } = await launch(ws);

/** The text spans of the editor drawn with a wavy underline */
const wavy = () => win.locator('.editor-instance .view-lines span').evaluateAll(spans => spans
    .filter(span => !span.querySelector('span') && getComputedStyle(span).textDecorationStyle === 'wavy' && getComputedStyle(span).textDecorationLine.includes('underline'))
    .map(span => span.textContent));
/** Puts the cursor at the start of the first match of the text (Find, then Escape and Left) */
async function cursorAt(text) {
    await win.keyboard.press('Control+f');
    await win.keyboard.type(text);
    await win.keyboard.press('Enter');
    await win.keyboard.press('Escape');
    await win.keyboard.press('ArrowLeft');
    await win.waitForTimeout(300);
}
const suggestions = async () => {
    const rows = win.locator('.suggest-widget .monaco-list-row');
    for (let i = 0; i < 60; i++) {
        const labels = await rows.evaluateAll(list => list.map(row => row.querySelector('.label-name')?.textContent?.trim() ?? ''));
        if (labels.length && !labels.every(label => /loading/i.test(label))) return labels;
        await win.waitForTimeout(500);
    }
    return [];
};

try {
    await win.locator('.monaco-workbench').waitFor({ timeout: 60000 });
    await win.waitForTimeout(3000);
    await win.keyboard.press('Control+p');
    await win.keyboard.type('Shop.Core.csproj');
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await win.locator('.editor-instance .view-lines').first().waitFor({ timeout: 20000 });

    await part('underline', async () => {
        let found = [];
        for (let i = 0; i < 90 && !found.includes('4.1.0'); i++) {
            await win.waitForTimeout(1000);
            found = await wavy();
        }
        check('Serilog\'s 4.1.0 has a wavy underline', found.includes('4.1.0'), JSON.stringify(found));
        check('nothing else is underlined (Riok.Mapperly 4.3.1 is the newest)', found.every(text => text === '4.1.0'), JSON.stringify(found));
        const color = await win.locator('.editor-instance .view-lines span').evaluateAll(spans => spans
            .filter(span => !span.querySelector('span') && span.textContent === '4.1.0').map(span => getComputedStyle(span).textDecorationColor)[0]);
        check('in the warning colour (not the text\'s)', !!color && color !== 'rgba(0, 0, 0, 0)', color);
        await win.keyboard.press('Control+Shift+m');
        await win.waitForTimeout(800);
        const problems = (await win.locator('.markers-panel .monaco-list-row').allTextContents()).join(' | ');
        check('no Problems entry for it', !/Serilog|4\.1\.0/.test(problems), problems);
        await win.keyboard.press('Control+Shift+m');
    });

    await part('hover', async () => {
        const span = win.locator('.editor-instance .view-lines span', { hasText: /^4\.1\.0$/ }).last();
        const box = await span.boundingBox();
        await win.mouse.move(box.x + 4, box.y + box.height / 2, { steps: 3 });
        let text = '';
        for (let i = 0; i < 30 && !/available/.test(text); i++) {
            await win.waitForTimeout(500);
            text = (await win.locator('.monaco-hover:visible').allTextContents()).join(' | ');
        }
        check('the hover says "Serilog 4.1.0 — x.y.z available"', /Serilog 4\.1\.0 — \d+\.\d+\.\d+ available/.test(text), text);
        check('with a link "Open in NuGet Package Manager"', /Open in NuGet Package Manager/.test(text), text);
        await win.mouse.move(5, 500);
        await win.keyboard.press('Escape');
    });

    await part('completion of versions', async () => {
        await win.locator('.editor-instance .view-lines').first().click();
        await cursorAt('4.1.0');
        await win.keyboard.press('Control+Space');
        const labels = await suggestions();
        check('inside Version="" the versions of Serilog are listed', labels.includes('4.1.0') && labels.includes('3.1.1'), JSON.stringify(labels.slice(0, 12)));
        check('newest first, no prereleases', /^\d+\.\d+\.\d+$/.test(labels[0] ?? '') && labels.every(label => !label.includes('-')), JSON.stringify(labels.slice(0, 5)));
        await win.keyboard.press('Escape');
    });

    await part('completion of ids', async () => {
        // Replace the id with a new start: Include="Newtonsoft.Js
        await cursorAt('Serilog"');
        for (let i = 0; i < 7; i++) await win.keyboard.press('Shift+ArrowRight');
        await win.keyboard.type('Newtonsoft.Js');
        await win.keyboard.press('Control+Space');
        const labels = await suggestions();
        check('inside Include="" package ids from nuget.org are listed', labels.includes('Newtonsoft.Json'), JSON.stringify(labels.slice(0, 8)));
        await win.keyboard.press('Escape');
        await win.keyboard.press('Control+z');
        await win.keyboard.press('Control+z');
        await win.waitForTimeout(500);
    });

    await part('quick fix', async () => {
        await cursorAt('4.1.0');
        await win.keyboard.press('Control+.');
        const widget = win.locator('.action-widget');
        await widget.waitFor({ state: 'visible', timeout: 15000 }).catch(() => undefined);
        await win.waitForTimeout(800);
        const actions = (await widget.locator('.monaco-list-row').allTextContents()).map(text => text.trim());
        check('the quick fixes: the NuGet manager and Update to', actions.some(a => /Update Serilog in NuGet Package Manager/.test(a)) && actions.some(a => /^Update to \d+\.\d+\.\d+/.test(a)), JSON.stringify(actions));
        await widget.locator('.monaco-list-row', { hasText: 'Update Serilog in NuGet Package Manager' }).first().click();
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        check('the NuGet manager opens', !!manager);
        let landed = '';
        for (let i = 0; manager && i < 90; i++) {
            const tab = (await manager.locator('[role="tab"][aria-selected="true"]').first().innerText().catch(() => '')).trim();
            const row = (await manager.locator('[role="option"][aria-selected="true"]').first().innerText().catch(() => '')).trim();
            landed = `${tab} / ${row}`;
            if (/^Updates/.test(tab) && /^Serilog/.test(row)) break;
            await win.waitForTimeout(1000);
        }
        check('on the Updates tab with Serilog selected', /^Updates.* \/ Serilog/s.test(landed), landed);
        const tabs = (await editorTabs(win)).filter(tab => /NuGet/.test(tab));
        check('as the manager of Shop.Core', tabs.some(tab => /Shop\.Core/.test(tab)), JSON.stringify(tabs));
    });
} finally {
    await app.close();
}
