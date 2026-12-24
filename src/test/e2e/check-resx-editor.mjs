// The resource editor (.resx, like Visual Studio's Resource Explorer): Strings.resx opened from the Solution Explorer shows a table of
// name, neutral value, a column per culture file (Strings.de.resx, Strings.fr.resx) and comment, a missing translation marked; a value
// edited, an entry added, renamed (in all culture files), a translation added in a culture file, a duplicate name refused, the filter,
// Remove, saved with File: Save; the files keep everything else (header comment, schema, a file resource) as it was; a broken culture file written from outside says why (file, line, column) until it is fixed; Open XML.
// Also: culture detection (Messages.Web.resx is a file of its own, Messages.fr.resx a culture), a culture file opens the whole table,
// a comment edited and cleared, Shift+Enter and Escape, an emptied translation leaves the culture file, Undo of a rename in every file,
// a culture cell changed alone marks the tab dirty, Undo and Revert File undo it, closing asks (Don't Save leaves the file as it was, Save saves it) (#106), and no second tab opens for the culture file (#158),
// a change from outside and an entry only in a culture file, Add Language... (refusals, the new file, its column), Remove of a file
// resource (the file stays), a read-only file, the link of the Designer.cs note, and dotnet build: the satellite assemblies.
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, screenshotFailure, expandPath, rowByName, editorTabs,
    closeActiveEditor, quickInput, answerInput, modal, sh, readText, waitForFileContent, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const neutral = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <!--
    Microsoft ResX Schema (shortened)
    <data name="Name1"><value>this is my long string</value><comment>this is a comment</comment></data>
  -->
  <xsd:schema id="root" xmlns="" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:msdata="urn:schemas-microsoft-com:xml-msdata">
    <xsd:element name="root" msdata:IsDataSet="true" />
  </xsd:schema>
  <resheader name="resmimetype">
    <value>text/microsoft-resx</value>
  </resheader>
  <resheader name="version">
    <value>2.0</value>
  </resheader>
  <data name="Hello" xml:space="preserve">
    <value>Hello &amp; welcome</value>
    <comment>Shown on start</comment>
  </data>
  <data name="Bye" xml:space="preserve">
    <value>Good bye</value>
  </data>
  <assembly alias="System.Windows.Forms" name="System.Windows.Forms, Version=4.0.0.0, Culture=neutral" />
  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">
    <value>logo.png;System.Drawing.Bitmap, System.Drawing</value>
  </data>
</root>
`;
const culture = (entries) => `<?xml version="1.0" encoding="utf-8"?>
<root>
  <resheader name="resmimetype">
    <value>text/microsoft-resx</value>
  </resheader>
${entries}</root>
`;
const de = culture(`  <data name="Hello" xml:space="preserve">
    <value>Hallo</value>
  </data>
  <data name="Bye" xml:space="preserve">
    <value>Tschüss</value>
  </data>
`);
const fr = culture(`  <data name="Hello" xml:space="preserve">
    <value>Bonjour</value>
  </data>
`);

const dir = 'src/Shop.Web/Resources';
// Culture detection: Messages.fr.resx is a culture of Messages.resx, Messages.Web.resx a file of its own (Web is no culture .NET knows)
const messages = culture(`  <data name="Greeting" xml:space="preserve">
    <value>Hello</value>
  </data>
`);
const ws = prepareWorkspace({}, {
    [`${dir}/Strings.resx`]: neutral, [`${dir}/Strings.de.resx`]: de, [`${dir}/Strings.fr.resx`]: fr, [`${dir}/logo.png`]: 'not really a png',
    [`${dir}/Messages.resx`]: messages, [`${dir}/Messages.fr.resx`]: messages.replace('Hello', 'Bonjour'), [`${dir}/Messages.Web.resx`]: messages,
});
const file = name => join(ws.folder, dir, name);
// '' while the file is missing or locked (Windows, while it is written)
const read = name => readText(file(name)).replace(/\r\n/g, '\n');
/** Waits (30 s) until the saved file's text (LF line ends) satisfies `has`: Windows writes it empty first, locked while writing */
const saved = async (name, has) => (await waitForFileContent(file(name), text => has(text.replace(/\r\n/g, '\n')))).ok;
const { app, win } = await launch(ws);

async function until(fn, seconds = 10) {
    for (let i = 0; i < seconds * 4; i++) {
        if (await Promise.resolve().then(fn).catch(() => false)) return true; // a read that timed out: not yet
        await win.waitForTimeout(250);
    }
    return false;
}

const dirty = () => win.locator('.tabs-container .tab.dirty').count();
async function save() {
    await runCommand(win, 'File: Save');
    await until(async () => await dirty() === 0);
}

const headersOf = async frame => (await frame.locator('thead th').allInnerTexts()).map(text => text.split('\n')[0].trim()).filter(Boolean);
/** The resource editor's frame whose heading is `neutralName` (each open editor is a frame of its own) */
async function editorFor(neutralName, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        for (const frame of win.frames()) {
            if (await frame.locator('.rx-header h1').innerText({ timeout: 200 }).catch(() => '') === neutralName) return frame;
        }
        await win.waitForTimeout(500);
    }
    return undefined;
}

try {
    let editor;
    let tree;
    await part('culture detection: Messages.Web.resx is a file of its own', async () => {
        tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
        await rowByName(tree, 'Messages.resx').dblclick();
        const messagesEditor = await editorFor('Messages.resx');
        check('Messages.resx: columns Name, Neutral value, fr, Comment (Web is no culture)', !!messagesEditor
            && JSON.stringify(await headersOf(messagesEditor)) === JSON.stringify(['Name', 'Neutral value', 'fr', 'Comment']), messagesEditor ? JSON.stringify(await headersOf(messagesEditor)) : 'no editor');
        await closeActiveEditor(win);
        await rowByName(tree, 'Messages.Web.resx').dblclick();
        const webEditor = await editorFor('Messages.Web.resx');
        check('Messages.Web.resx opens as a neutral file without culture columns', !!webEditor
            && JSON.stringify(await headersOf(webEditor)) === JSON.stringify(['Name', 'Neutral value', 'Comment']), webEditor ? JSON.stringify(await headersOf(webEditor)) : 'no editor headed Messages.Web.resx');
        check('and says it has no culture files', !!webEditor && (await webEditor.locator('.rx-sub').innerText()).includes('No culture files (such as Messages.Web.de.resx)'));
        await closeActiveEditor(win);
    });

    await part('a culture file opens the whole table', async () => {
        await rowByName(tree, 'Strings.de.resx').dblclick();
        const deEditor = await editorFor('Strings.resx');
        check('Strings.de.resx opens the table of Strings.resx (tab Strings.de.resx)', !!deEditor && (await editorTabs(win)).includes('Strings.de.resx'), JSON.stringify(await editorTabs(win)));
        check('with the columns de and fr', !!deEditor && JSON.stringify((await headersOf(deEditor)).slice(0, 4)) === JSON.stringify(['Name', 'Neutral value', 'de', 'fr']));
        await closeActiveEditor(win);
    });

    await part('opens from the tree', async () => {
        await rowByName(tree, 'Strings.resx').dblclick();
        editor = await editorFor('Strings.resx');
        check('Strings.resx opens in the resource editor', !!editor);
        check('its tab is Strings.resx', (await editorTabs(win)).includes('Strings.resx'), JSON.stringify(await editorTabs(win)));
        const headers = (await editor.locator('thead th').allInnerTexts()).map(text => text.split('\n')[0].trim());
        check('columns: Name, Neutral value, de, fr, Comment', JSON.stringify(headers.slice(0, 5)) === JSON.stringify(['Name', 'Neutral value', 'de', 'fr', 'Comment']), JSON.stringify(headers));
        check('the rows are Hello, Bye, Logo', (await editor.locator('tbody tr').count()) === 3);
        check('Hello in de is Hallo', await editor.getByTestId('value-Hello-de').inputValue() === 'Hallo');
        check('the comment shows', await editor.getByTestId('comment-Hello').inputValue() === 'Shown on start');
        check('Bye in fr is marked missing', (await editor.getByTestId('value-Bye-fr').getAttribute('class')).includes('rx-missing'));
        check('the file resource Logo is read-only (no text box)', await editor.getByTestId('value-Logo-neutral').count() === 0
            && (await editor.getByTestId('row-Logo').innerText()).includes('logo.png'));
        check('the editor says Designer.cs is not written by it', (await editor.locator('body').innerText()).includes('Strings.Designer.cs is not written by this editor'));
    });

    await part('a value edited and saved, the rest of the file unchanged', async () => {
        const cell = editor.getByTestId('value-Hello-neutral');
        await cell.fill('Hi <there>');
        await cell.press('Enter');
        check('the editor is dirty', await until(async () => await dirty() > 0));
        await save();
        const expected = neutral.replace('<value>Hello &amp; welcome</value>', '<value>Hi &lt;there&gt;</value>');
        check('Strings.resx has the new value and nothing else changed', await saved('Strings.resx', text => text === expected), read('Strings.resx'));
    });

    await part('an entry added', async () => {
        await editor.getByLabel('New name').fill('Welcome');
        await editor.getByLabel('New value').fill('Welcome back');
        await editor.getByLabel('New comment').fill('After login');
        await editor.getByRole('button', { name: 'Add', exact: true }).click();
        check('the row shows', await until(async () => await editor.getByTestId('row-Welcome').count() === 1));
        check('missing in de and fr', (await editor.getByTestId('value-Welcome-de').getAttribute('class')).includes('rx-missing'));
        await save();
        check('Strings.resx has it after Logo, formatted like the others', await saved('Strings.resx', text => text.includes(`  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">
    <value>logo.png;System.Drawing.Bitmap, System.Drawing</value>
  </data>
  <data name="Welcome" xml:space="preserve">
    <value>Welcome back</value>
    <comment>After login</comment>
  </data>
</root>`)), read('Strings.resx'));
    });

    await part('a translation added in a culture file', async () => {
        const cell = editor.getByTestId('value-Bye-fr');
        await cell.fill('Au revoir');
        await cell.press('Enter');
        check('a culture cell alone marks the tab dirty (#106)', await until(async () => await dirty() > 0));
        check('the editor says Strings.fr.resx is saved with Strings.resx', await until(async () => (await editor.locator('.rx-unsaved').innerText({ timeout: 1000 }).catch(() => '')).includes('Strings.fr.resx')));
        await save();
        // File: Save on Strings.resx (its text unchanged) saves the culture files changed here
        check('Strings.fr.resx has Bye, saved with Strings.resx', await saved('Strings.fr.resx', text => text.includes('  <data name="Bye" xml:space="preserve">\n    <value>Au revoir</value>\n  </data>\n</root>')), read('Strings.fr.resx'));
        check('the editor no longer says it is unsaved', await until(async () => await editor.locator('.rx-unsaved').count() === 0));
        check('no longer missing', await until(async () => !(await editor.getByTestId('value-Bye-fr').getAttribute('class', { timeout: 1000 }) ?? '').includes('rx-missing')));
    });

    await part('a comment edited and cleared', async () => {
        const bye = editor.getByTestId('comment-Bye');
        await bye.fill('At the end');
        await bye.press('Enter');
        const hello = editor.getByTestId('comment-Hello');
        await hello.fill('');
        await hello.press('Enter');
        check('the editor is dirty', await until(async () => await dirty() > 0));
        await save();
        check('Bye gets a <comment> after its value', await saved('Strings.resx', text => text.includes('<data name="Bye" xml:space="preserve">\n    <value>Good bye</value>\n    <comment>At the end</comment>\n  </data>')), read('Strings.resx'));
        check('Hello loses its <comment>', await saved('Strings.resx', text => text.includes('<data name="Hello" xml:space="preserve">\n    <value>Hi &lt;there&gt;</value>\n  </data>')), read('Strings.resx'));
    });

    await part('a value on two lines (Shift+Enter); Escape goes back', async () => {
        const cell = editor.getByTestId('value-Welcome-neutral');
        await cell.click();
        await cell.press('End');
        await cell.press('Shift+Enter');
        await cell.pressSequentially('Second line');
        await cell.press('Enter');
        await save();
        check('the value has a line break', await saved('Strings.resx', text => text.includes('<value>Welcome back\nSecond line</value>')), read('Strings.resx'));
        const before = read('Strings.resx');
        await cell.fill('Typed, then Escape');
        await cell.press('Escape');
        check('Escape: the cell shows the value again', await until(async () => await cell.inputValue({ timeout: 1000 }) === 'Welcome back\nSecond line'), await cell.inputValue());
        await win.waitForTimeout(500); // deliberate: Escape must write nothing; a write would come within this
        check('Escape: nothing written, not dirty', read('Strings.resx') === before && await dirty() === 0);
    });

    await part('emptying a translation removes it from the culture file', async () => {
        const cell = editor.getByTestId('value-Bye-de');
        await cell.fill('');
        await cell.press('Enter');
        check('the cell is marked missing', await until(async () => (await cell.getAttribute('class', { timeout: 1000 }) ?? '').includes('rx-missing')));
        await save();
        check('Strings.de.resx has no Bye', await saved('Strings.de.resx', text => text.includes('</root>') && !text.includes('"Bye"')), read('Strings.de.resx'));
        check('Strings.de.resx keeps Hello', read('Strings.de.resx').includes('<data name="Hello" xml:space="preserve">\n    <value>Hallo</value>'), read('Strings.de.resx'));
        // An emptied neutral value stays an empty string
        const neutralCell = editor.getByTestId('value-Bye-neutral');
        await neutralCell.fill('');
        await neutralCell.press('Enter');
        await save();
        check('an emptied neutral value stays as an empty <value>', await saved('Strings.resx', text => /<data name="Bye" xml:space="preserve">\n {4}<value( \/>|><\/value>)/.test(text)), read('Strings.resx'));
        await neutralCell.fill('Good bye');
        await neutralCell.press('Enter');
        await save();
    });

    await part('rename in all culture files', async () => {
        const name = editor.getByTestId('name-Hello');
        await name.fill('Greeting');
        await name.press('Enter');
        check('the row is renamed', await until(async () => await editor.getByTestId('row-Greeting').count() === 1));
        await save();
        check('in Strings.resx', await saved('Strings.resx', text => text.includes('<data name="Greeting" xml:space="preserve">') && !text.includes('name="Hello"')));
        check('in Strings.de.resx', await saved('Strings.de.resx', text => text.includes('<data name="Greeting" xml:space="preserve">\n    <value>Hallo</value>')), read('Strings.de.resx'));
        check('in Strings.fr.resx', await saved('Strings.fr.resx', text => text.includes('<data name="Greeting" xml:space="preserve">\n    <value>Bonjour</value>')), read('Strings.fr.resx'));
        check('nothing left unsaved', await dirty() === 0);
    });

    await part('undo of a rename undoes it in every file', async () => {
        const name = editor.getByTestId('name-Greeting');
        await name.fill('Salute');
        await name.press('Enter');
        check('renamed', await until(async () => await editor.getByTestId('row-Salute').count() === 1));
        await runCommand(win, 'Undo');
        check('Undo: the row is Greeting again', await until(async () => await editor.getByTestId('row-Greeting').count() === 1 && await editor.getByTestId('row-Salute').count() === 0),
            JSON.stringify(await editor.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')))));
        await save();
        const files = ['Strings.resx', 'Strings.de.resx', 'Strings.fr.resx'];
        // the culture files are saved after the opened one (with it, as one save): wait for them
        check('after Undo and Save: Greeting in all three files, no Salute', (await Promise.all(files.map(f => saved(f, text => text.includes('name="Greeting"') && !text.includes('Salute'))))).every(Boolean),
            files.map(f => `${f}: ${[...read(f).matchAll(/<data name="([^"]+)"/g)].map(m => m[1]).join(' ')}`).join(', '));
        check('nothing dirty', await until(async () => await dirty() === 0));
    });

    await part('a culture cell alone: dirty tab, Undo, Revert File, the close question (#106)', async () => {
        await until(async () => await dirty() === 0);
        const deBefore = read('Strings.de.resx');
        const cell = () => editor.getByTestId('value-Greeting-de');
        const shown = await cell().inputValue();
        const change = async () => {
            await cell().fill('Servus');
            await cell().press('Enter');
            return until(async () => await dirty() > 0);
        };
        check('changing only the de cell marks the tab dirty', await change());
        // #158: VS Code opens a file left dirty without an editor in a background tab of its own (its default editor: this one), 0.8 s
        // after the change; the resource editor closes it again, so only the Strings.resx tab stays, as in Visual Studio
        await win.waitForTimeout(2500); // deliberate: the tab would come within this; checks that none stays
        check('no second tab for Strings.de.resx (#158)', !(await editorTabs(win)).includes('Strings.de.resx'), JSON.stringify(await editorTabs(win)));
        await runCommand(win, 'Undo');
        check('Undo in the tab undoes the de change', await until(async () => await cell().inputValue({ timeout: 1000 }) === shown), await cell().inputValue());
        check('and the tab is clean again', await until(async () => await dirty() === 0));

        check('changed again: dirty', await change());
        await runCommand(win, 'File: Revert File');
        check('Revert File: the de cell shows the saved value again', await until(async () => await cell().inputValue({ timeout: 1000 }) === shown), await cell().inputValue());
        check('the tab is clean, Strings.de.resx on disk as it was', await until(async () => await dirty() === 0 && read('Strings.de.resx') === deBefore), read('Strings.de.resx'));

        check('changed again: dirty', await change());
        await closeActiveEditor(win);
        let ask = await modal(win, 5);
        check('closing the tab asks to save', !!ask && ask.buttons.some(label => /Don.t Save/.test(label)), ask ? `${ask.text} ${JSON.stringify(ask.buttons)}` : 'no question');
        await ask?.press(ask.buttons.find(label => /Don.t Save/.test(label)));
        await win.waitForTimeout(1500); // deliberate: Don't Save must write nothing; a write would come within this
        check("Don't Save: Strings.de.resx on disk as it was", read('Strings.de.resx') === deBefore, read('Strings.de.resx'));
        await rowByName(tree, 'Strings.resx').dblclick();
        editor = await editorFor('Strings.resx');
        check("reopened after Don't Save: the de cell shows the saved value (no unsaved change left behind)", await until(async () => await cell().inputValue({ timeout: 1000 }) === shown), await cell().inputValue());

        check('changed again: dirty', await change());
        await closeActiveEditor(win);
        ask = await modal(win, 5);
        await ask?.press('Save');
        check('Save in the close question saves Strings.de.resx', await saved('Strings.de.resx', text => text.includes('<value>Servus</value>')), read('Strings.de.resx'));
        await rowByName(tree, 'Strings.resx').dblclick();
        editor = await editorFor('Strings.resx');
        await cell().fill(shown);
        await cell().press('Enter');
        await save();
        check('put back: Strings.de.resx as before', await saved('Strings.de.resx', text => text === deBefore), read('Strings.de.resx'));
    });

    await part('a duplicate or empty name is refused', async () => {
        // The saves of the part before settled (CI run 50684251520: this part's "unchanged" failed once on Linux)
        await until(async () => await dirty() === 0);
        await win.waitForTimeout(1000);
        const before = read('Strings.resx');
        const name = editor.getByTestId('name-Bye');
        await name.fill('greeting');
        await name.press('Enter');
        const alert = editor.getByRole('alert');
        check('refused with a message', await until(async () => (await alert.innerText({ timeout: 1000 }).catch(() => '')).includes('There is already a resource named greeting.')), await alert.innerText().catch(() => ''));
        check('the name cell is back to Bye', await until(async () => await editor.getByTestId('name-Bye').inputValue({ timeout: 1000 }) === 'Bye'));
        await editor.getByLabel('New name').fill('  ');
        await editor.getByRole('button', { name: 'Add', exact: true }).click();
        check('an empty name is refused', await until(async () => (await alert.innerText({ timeout: 1000 }).catch(() => '')).includes('A resource needs a name.')));
        await editor.getByLabel('New name').fill('bye');
        await editor.getByLabel('New value').fill('typed value');
        await editor.getByRole('button', { name: 'Add', exact: true }).click();
        check('adding a name the table has is refused', await until(async () => (await alert.innerText({ timeout: 1000 }).catch(() => '')).includes('bye')), await alert.innerText().catch(() => ''));
        check('a refused add keeps the typed name and value', await editor.getByLabel('New name').inputValue() === 'bye' && await editor.getByLabel('New value').inputValue() === 'typed value');
        await editor.getByLabel('New name').fill('');
        await editor.getByLabel('New value').fill('');
        const unchanged = read('Strings.resx') === before;
        check('the file is unchanged and not dirty', unchanged && await until(async () => await dirty() === 0, 5),
            `${unchanged ? 'unchanged' : `changed: ${read('Strings.resx')}`}, dirty: ${await dirty()}, tabs: ${JSON.stringify(await editorTabs(win))}`);
    });

    await part('the filter', async () => {
        await editor.getByLabel('Filter', { exact: true }).fill('revoir');
        check('only Bye matches (by its fr value)', await until(async () => await editor.locator('tbody tr').count() === 1 && await editor.getByTestId('row-Bye').count() === 1));
        await editor.getByLabel('Filter', { exact: true }).fill('');
        await editor.getByLabel('Missing translations only').check();
        const shown = await editor.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
        check('Missing translations only shows Bye (emptied in de) and Welcome', JSON.stringify(shown) === JSON.stringify(['row-Bye', 'row-Welcome']), JSON.stringify(shown));
        await editor.getByLabel('Missing translations only').uncheck();
    });

    await part('a change from outside and an entry only in a culture file', async () => {
        writeFileSync(file('Strings.de.resx'), read('Strings.de.resx').replace('<value>Hallo</value>', '<value>Grüezi</value>').replace('</root>', `  <data name="Orphan" xml:space="preserve">
    <value>Waise</value>
  </data>
</root>`));
        check('the table shows the new de value', await until(async () => await editor.getByTestId('value-Greeting-de').inputValue({ timeout: 1000 }) === 'Grüezi', 15));
        check('the row Orphan shows, marked "Not in the neutral file"', await until(async () => await editor.getByTestId('row-Orphan').count() === 1, 15)
            && await editor.getByTestId('value-Orphan-neutral').getAttribute('placeholder') === 'Not in the neutral file');
        const cell = editor.getByTestId('value-Orphan-neutral');
        await cell.fill('Orphan value');
        await cell.press('Enter');
        await save();
        check('a neutral value typed adds Orphan to Strings.resx', await saved('Strings.resx', text => text.includes('<data name="Orphan" xml:space="preserve">\n    <value>Orphan value</value>\n  </data>')), read('Strings.resx'));
    });

    await part('Add Language...', async () => {
        await editor.getByRole('button', { name: 'Add Language...' }).click();
        const box = await quickInput(win);
        check('an input box asks for the culture name', !!box && /Culture name of the new file Strings\.<culture>\.resx/.test(await box.innerText()), box ? await box.innerText() : '');
        const input = win.locator('.quick-input-widget .quick-input-box input');
        const message = async () => (await win.locator('.quick-input-widget .quick-input-message').innerText().catch(() => '')).trim();
        await input.fill('french');
        check('"french" is refused: not a culture name', await until(async () => (await message()).includes('french is not a culture name.')), await message());
        await input.fill('DE');
        check('"DE" is refused: Strings.DE.resx already exists', await until(async () => (await message()).includes('Strings.DE.resx already exists.')), await message());
        await answerInput(win, 'it');
        // Its text, not only the file: on Windows (CI run 50831064791) it was read empty right after it appeared
        check('Strings.it.resx is created', await saved('Strings.it.resx', text => text.includes('</root>')), read('Strings.it.resx'));
        const it = read('Strings.it.resx');
        check('with the header of Strings.resx and no entries', it.includes('<resheader name="resmimetype">') && it.includes('<xsd:schema') && !it.replace(/<!--[\s\S]*?-->/g, '').includes('<data '), it);
        check('the column it shows', await until(async () => (await headersOf(editor)).includes('it')), JSON.stringify(await headersOf(editor)));
        check('every string is missing in it', ((await editor.getByTestId('value-Greeting-it').getAttribute('class').catch(() => '')) ?? '').includes('rx-missing'));
        const cell = editor.getByTestId('value-Greeting-it');
        await cell.fill('Ciao');
        await cell.press('Enter');
        await save();
        check('a translation typed into it goes into Strings.it.resx', await saved('Strings.it.resx', text => text.includes('<data name="Greeting" xml:space="preserve">\n    <value>Ciao</value>\n  </data>')), read('Strings.it.resx'));
    });

    await part('remove from all files', async () => {
        await editor.getByRole('button', { name: 'Remove Bye' }).click();
        check('the row is gone', await until(async () => await editor.getByTestId('row-Bye').count() === 0));
        await save();
        check('from Strings.resx, de and fr', (await Promise.all(['Strings.resx', 'Strings.de.resx', 'Strings.fr.resx'].map(f => saved(f, text => text.includes('</root>') && !text.includes('"Bye"'))))).every(Boolean));
        check('the header comment and the schema are still there', read('Strings.resx').includes('Microsoft ResX Schema (shortened)') && read('Strings.resx').includes('<xsd:element name="root" msdata:IsDataSet="true" />'));
        await editor.getByRole('button', { name: 'Remove Logo' }).click();
        check('the file resource Logo is removed', await until(async () => await editor.getByTestId('row-Logo').count() === 0));
        await save();
        check('its entry is gone from Strings.resx, logo.png stays', await saved('Strings.resx', text => text.includes('</root>') && !text.includes('"Logo"')) && existsSync(file('logo.png')), read('Strings.resx'));
    });

    await part('a culture file that is not well-formed: why, with line and column', async () => {
        const broken = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="Hello" xml:space="preserve">\n';
        writeFileSync(file('Strings.fr.resx'), broken);
        const alert = editor.locator('.error[role=alert]');
        const expected = 'Strings.fr.resx could not be read: Line 3, column 3: <data> is not closed.';
        check('the editor says which file, where and what', await until(async () => (await alert.allTextContents()).some(text => text.trim() === expected), 15),
            JSON.stringify(await alert.allTextContents()));
        writeFileSync(file('Strings.fr.resx'), fr);
        check('fixed from outside: the table is back', await until(async () => await alert.count() === 0, 15));
    });

    await part('a read-only file', async () => {
        // A culture file without write permission (Linux/macOS; on Windows the read-only attribute). The edit goes into the open
        // document; saving it is VS Code's: its message offers Overwrite, Save As... and Revert, as Visual Studio asks too.
        chmodSync(file('Strings.fr.resx'), 0o444);
        const before = read('Strings.fr.resx');
        const cell = editor.getByTestId('value-Greeting-fr');
        await cell.fill('Salut');
        await cell.press('Enter');
        await win.waitForTimeout(1000);
        await runCommand(win, 'File: Save');
        const toast = win.locator('.notification-toast').filter({ hasText: "Failed to save 'Strings.fr.resx'" });
        check('VS Code says Strings.fr.resx is read-only', await until(async () => await toast.count() > 0, 15), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        check('the file on disk is unchanged', read('Strings.fr.resx') === before, read('Strings.fr.resx'));
        check('the editor still says Strings.fr.resx is unsaved', await until(async () => (await editor.locator('.rx-unsaved').innerText({ timeout: 1000 }).catch(() => '')).includes('Strings.fr.resx')), await editor.locator('.rx-unsaved').innerText().catch(() => 'no unsaved note'));
        if (await toast.count()) await toast.getByRole('button', { name: 'Revert' }).click();
        check('Revert: the cell shows the file\'s value again (none)', await until(async () => await cell.inputValue({ timeout: 1000 }) === ''), await cell.inputValue());
        check('Revert: no toast left', await until(async () => await toast.count() === 0));
        chmodSync(file('Strings.fr.resx'), 0o644);
    });

    await part('the link of the Designer.cs note', async () => {
        // The stand-in browser of lib.mjs is Linux-only: elsewhere the link would open a real browser
        if (process.platform !== 'linux') { console.log('note: skipped, the stand-in browser is Linux-only'); return; }
        await editor.getByRole('link', { name: 'How to let dotnet build generate it' }).click();
        // VS Code asks first for a domain it doesn't trust yet; the URL then goes to the stand-in browser of lib.mjs (opened-urls.log)
        const opened = () => existsSync(join(ws.work, 'opened-urls.log')) ? readFileSync(join(ws.work, 'opened-urls.log'), 'utf8') : '';
        const ask = await modal(win, 3);
        if (ask) await ask.press('Open');
        check('the docs page of the editor opens in the browser', await until(() => opened().includes('docs/resx-editor.md')), `${ask?.text ?? 'no question'} | opened: ${opened()}`);
    });

    await part('Open XML', async () => {
        await editor.getByRole('button', { name: 'Open XML' }).click();
        const text = win.locator('.monaco-editor .view-lines').filter({ hasText: 'resheader' });
        check('the XML opens in the text editor', await until(async () => await text.count() > 0, 15));
    });

    await part('dotnet build: the cultures become satellite assemblies', async () => {
        const out = await sh(ws, 'dotnet build src/Shop.Web/Shop.Web.csproj 2>&1');
        check('dotnet build of Shop.Web passes with the files the editor wrote', /Build succeeded/.test(out) && !/\berror\b/i.test(out.replace(/0 Error\(s\)/, '')), out.slice(-1500));
        const bin = join(ws.folder, `src/Shop.Web/bin/Debug/${tfm}`);
        const satellites = existsSync(bin) ? readdirSync(bin).filter(d => existsSync(join(bin, d, 'Shop.Web.resources.dll'))) : [];
        check('satellite assemblies for de, fr and the added it; none for Web', ['de', 'fr', 'it'].every(c => satellites.includes(c)) && !satellites.some(c => /^web$/i.test(c)), JSON.stringify(satellites));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
