// #164, docs/paste-as-classes.md: Visual Studio's Edit > Paste Special > Paste JSON As Classes / Paste XML As Classes in a C# file
// - the editor's context menu has Paste Special with both commands in a C# file
// - Paste JSON As Classes (command palette) puts Visual Studio's classes for the clipboard's JSON at the cursor, indented like the line
//   (inside a block namespace); a null in a project with <Nullable>enable</Nullable> gives object?
// - text that is not JSON: a message, nothing pasted
// - Paste XML As Classes from the context menu: xsd.exe's classes (the documentation's sample)
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, launch, check, part, runCommand, openContextMenu, pickMenu, waitForToast, waitForFileContent, readText,
    screenshotFailure, editorTabs, appFramework, toasts,
} from './lib.mjs';

const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await new Promise(r => setTimeout(r, 250)); } return false; };

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'Dto');
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, 'Dto.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${appFramework()}</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`);
const models = join(folder, 'Models.cs');
// Line 3: four spaces, where the classes go
writeFileSync(models, 'namespace Dto\n{\n    \n}\n');
const feed = join(folder, 'Feed.cs');
writeFileSync(feed, '');

// The sample of Visual Studio's documentation (learn.microsoft.com/visualstudio/ide/paste-json-xml), and a null
const json = '{\n  "Colors": [\n { "numberKey": 1, "isPrimary": true, "listColors": ["Red", "Blue", "Yellow"] },\n { "numberKey": 2, "isPrimary": false, "listColors": ["Purple", "Green", "Orange"] } ],\n  "note": null\n}';
const xml = '<root>\n <color>\n  <id>01</id>\n  <name>red</name>\n  <type>primary</type>\n </color>\n <color>\n  <id>02</id>\n  <name>green</name>\n  <type>secondary</type>\n </color>\n</root>';

const { app, win } = await launch({ work, folder });
const setClipboard = text => app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);
/** Opens a file of the folder by name (Quick Open) and waits for its tab */
async function openFile(name) {
    const active = async () => (await win.locator('.tabs-container .tab.active .label-name').textContent({ timeout: 1000 }))?.trim() === name;
    // Quick Open again when it opened nothing (right after the start the file search found no row yet: no tab, Linux 2026-12-25)
    let opened = false;
    for (let attempt = 0; attempt < 3 && !opened; attempt++) {
        await win.keyboard.press('Escape');
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(name);
        await until(async () => (await win.locator('.quick-input-list .monaco-list-row .label-name').allTextContents()).some(label => label.trim() === name), 10);
        await win.keyboard.press('Enter');
        opened = await until(active, 15);
    }
    check(`${name} opens`, opened, JSON.stringify(await editorTabs(win)));
    // Its language is C# (the status bar's language mode), what the commands and the menu ask for
    await until(async () => /C#/.test(await win.locator('.statusbar-item[id="status.editor.mode"]').innerText({ timeout: 1000 })), 15);
}
const editorText = () => win.locator('.editor-instance .view-lines').first();

try {
    await part('the context menu of a C# editor has Paste Special', async () => {
        await openFile('Models.cs');
        const special = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: /^Paste Special$/ }) }).last();
        // The menu is built when it opens: right after the file opened its C# context may not be there yet (Windows CI, run 51750909277,
        // the first menu had no Paste Special), and a menu that had it closed again before the hover (run 51767686614, something took the
        // focus while the C# extension started): opened again until its submenu shows, up to 60 s
        let found = false;
        let labels = [];
        const submenu = win.locator('.context-view .monaco-menu:visible').nth(1);
        for (const end = Date.now() + 60000; labels.length < 2 && Date.now() < end;) {
            await win.keyboard.press('Escape');
            await openContextMenu(win, editorText());
            if (!await special.waitFor({ timeout: 5000 }).then(() => true, () => false)) continue;
            found = true;
            await win.waitForTimeout(600); // deliberate: a menu ignores the hover right after it opened (the mouse-up of the right-click)
            if (!await special.hover({ timeout: 5000 }).then(() => true, () => false)) continue;
            await win.keyboard.press('ArrowRight');
            labels = await until(async () => (await submenu.locator('.action-label').allTextContents()).length >= 2, 10)
                ? (await submenu.locator('.action-label').allTextContents()).map(label => label.trim()).filter(Boolean) : [];
        }
        check('the editor context menu has Paste Special', found);
        check('with Paste JSON As Classes and Paste XML As Classes', labels.includes('Paste JSON As Classes') && labels.includes('Paste XML As Classes'), JSON.stringify(labels));
        for (let i = 0; i < 3; i++) await win.keyboard.press('Escape');
    });

    await part('Paste JSON As Classes at the cursor', async () => {
        await openFile('Models.cs');
        await editorText().click();
        // Line 3, after its indentation
        await win.keyboard.press('Control+g');
        await win.keyboard.type('3');
        await win.keyboard.press('Enter');
        await win.keyboard.press('End');
        await setClipboard(json);
        await runCommand(win, '.NET: Paste JSON As Classes');
        if (!await until(async () => /Rootobject/.test(await editorText().innerText({ timeout: 1000 })), 15)) {
            // Why not (Windows CI 53151807555: the file stayed as it was): the messages, the tabs and the editor's text
            console.log(`      no classes in the editor: toasts ${JSON.stringify(await toasts(win))}, tabs ${JSON.stringify(await editorTabs(win))}`);
            console.log(`      the editor: ${JSON.stringify((await editorText().innerText({ timeout: 1000 }).catch(() => '')).slice(0, 300))}`);
        }
        await win.keyboard.press('Control+s');
        const { ok, text } = await waitForFileContent(models, /public class Color[\s\S]*listColors[\s\S]*}\n}/);
        check("Visual Studio's classes for the JSON go in at the cursor", ok
            && text.includes('    public class Rootobject\n    {\n        public Color[] Colors { get; set; }\n        public object? note { get; set; }\n    }\n')
            && text.includes('    public class Color\n    {\n        public int numberKey { get; set; }\n        public bool isPrimary { get; set; }\n        public string[] listColors { get; set; }\n    }'), text);
        check('inside the namespace', ok && /^namespace Dto\n\{\n {4}public class Rootobject/.test(text) && text.trimEnd().endsWith('    }\n}'), text);
    });

    await part('text that is not JSON: a message, nothing pasted', async () => {
        // The save of the part before has finished: the tab is clean
        const dirty = () => win.locator('.tabs-container .tab.active.dirty').count();
        await until(async () => await dirty() === 0, 10);
        const before = readText(models);
        await setClipboard('this is no JSON');
        await runCommand(win, '.NET: Paste JSON As Classes');
        check('a message says the clipboard holds no valid JSON', !!await waitForToast(win, /does not hold valid JSON/, 15));
        // A paste would have made the editor dirty (the message comes after the editor would have changed)
        check('nothing is pasted', await dirty() === 0 && readText(models) === before, `dirty tabs ${await dirty()}`);
    });

    await part('Paste XML As Classes from the context menu', async () => {
        await openFile('Feed.cs');
        await setClipboard(xml);
        await openContextMenu(win, editorText());
        await pickMenu(win, ['Paste Special', 'Paste XML As Classes']);
        await until(async () => /partial class/.test(await editorText().innerText({ timeout: 1000 })), 15);
        await win.keyboard.press('Control+s');
        const read = await waitForFileContent(feed, /public partial class rootColor[\s\S]*typeField = value;[\s\S]*}\s*$/);
        // Feed.cs was empty: VS Code gives a new document the system's line ends (CRLF on Windows), the pasted lines take them
        const { ok } = read;
        const text = read.text.replace(/\r\n/g, '\n');
        check('xsd\'s classes for the XML (the documentation\'s sample)', ok
            && text.startsWith('// NOTE: Generated code may require at least .NET Framework 4.5 or .NET Core/Standard 2.0.\n/// <remarks/>\n[System.SerializableAttribute()]')
            && text.includes('[System.Xml.Serialization.XmlElementAttribute("color")]\n    public rootColor[] color')
            && text.includes('    private byte idField;'), text.slice(0, 600));
    });
} catch (e) {
    await screenshotFailure(win);
    throw e;
} finally {
    await app.close();
}
