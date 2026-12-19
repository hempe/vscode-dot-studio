// The resource editor (.resx, like Visual Studio's Resource Explorer): Strings.resx opened from the Solution Explorer shows a table of
// name, neutral value, a column per culture file (Strings.de.resx, Strings.fr.resx) and comment, a missing translation marked; a value
// edited, an entry added, renamed (in all culture files), a translation added in a culture file, a duplicate name refused, the filter,
// Remove, saved with File: Save; the files keep everything else (header comment, schema, a file resource) as it was; a broken culture file written from outside says why (file, line, column) until it is fixed; Open XML.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, screenshotFailure, expandPath, rowByName, findFrame, editorTabs } from './lib.mjs';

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
const ws = prepareWorkspace({}, { [`${dir}/Strings.resx`]: neutral, [`${dir}/Strings.de.resx`]: de, [`${dir}/Strings.fr.resx`]: fr });
const file = name => join(ws.folder, dir, name);
const read = name => readFileSync(file(name), 'utf8').replace(/\r\n/g, '\n');
const { app, win } = await launch(ws);

async function until(fn, seconds = 10) {
    for (let i = 0; i < seconds * 4; i++) {
        if (await fn()) return true;
        await win.waitForTimeout(250);
    }
    return false;
}

const dirty = () => win.locator('.tabs-container .tab.dirty').count();
async function save() {
    await runCommand(win, 'File: Save');
    await until(async () => await dirty() === 0);
}

try {
    let editor;
    await part('opens from the tree', async () => {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
        await rowByName(tree, 'Strings.resx').dblclick();
        editor = await findFrame(win, /Neutral value/, 30);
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
        check('Strings.resx has the new value and nothing else changed', read('Strings.resx') === expected, read('Strings.resx'));
    });

    await part('an entry added', async () => {
        await editor.getByLabel('New name').fill('Welcome');
        await editor.getByLabel('New value').fill('Welcome back');
        await editor.getByLabel('New comment').fill('After login');
        await editor.getByRole('button', { name: 'Add', exact: true }).click();
        check('the row shows', await until(async () => await editor.getByTestId('row-Welcome').count() === 1));
        check('missing in de and fr', (await editor.getByTestId('value-Welcome-de').getAttribute('class')).includes('rx-missing'));
        await save();
        check('Strings.resx has it after Logo, formatted like the others', read('Strings.resx').includes(`  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">
    <value>logo.png;System.Drawing.Bitmap, System.Drawing</value>
  </data>
  <data name="Welcome" xml:space="preserve">
    <value>Welcome back</value>
    <comment>After login</comment>
  </data>
</root>`), read('Strings.resx'));
    });

    await part('a translation added in a culture file', async () => {
        const cell = editor.getByTestId('value-Bye-fr');
        await cell.fill('Au revoir');
        await cell.press('Enter');
        check('the editor says Strings.fr.resx is saved with Strings.resx', await until(async () => (await editor.locator('.rx-unsaved').innerText().catch(() => '')).includes('Strings.fr.resx')));
        await save();
        // Strings.resx itself is not dirty: File: Save on it saves the culture files changed here
        check('Strings.fr.resx has Bye, saved with Strings.resx', await until(() => read('Strings.fr.resx').includes('  <data name="Bye" xml:space="preserve">\n    <value>Au revoir</value>\n  </data>\n</root>')), read('Strings.fr.resx'));
        check('the editor no longer says it is unsaved', await until(async () => await editor.locator('.rx-unsaved').count() === 0));
        check('no longer missing', await until(async () => !(await editor.getByTestId('value-Bye-fr').getAttribute('class') ?? '').includes('rx-missing')));
    });

    await part('rename in all culture files', async () => {
        const name = editor.getByTestId('name-Hello');
        await name.fill('Greeting');
        await name.press('Enter');
        check('the row is renamed', await until(async () => await editor.getByTestId('row-Greeting').count() === 1));
        await save();
        check('in Strings.resx', read('Strings.resx').includes('<data name="Greeting" xml:space="preserve">') && !read('Strings.resx').includes('name="Hello"'));
        check('in Strings.de.resx', read('Strings.de.resx').includes('<data name="Greeting" xml:space="preserve">\n    <value>Hallo</value>'), read('Strings.de.resx'));
        check('in Strings.fr.resx', read('Strings.fr.resx').includes('<data name="Greeting" xml:space="preserve">\n    <value>Bonjour</value>'), read('Strings.fr.resx'));
        check('nothing left unsaved', await dirty() === 0);
    });

    await part('a duplicate or empty name is refused', async () => {
        const before = read('Strings.resx');
        const name = editor.getByTestId('name-Bye');
        await name.fill('greeting');
        await name.press('Enter');
        const alert = editor.getByRole('alert');
        check('refused with a message', await until(async () => (await alert.innerText().catch(() => '')).includes('There is already a resource named greeting.')), await alert.innerText().catch(() => ''));
        check('the name cell is back to Bye', await until(async () => await editor.getByTestId('name-Bye').inputValue() === 'Bye'));
        await editor.getByLabel('New name').fill('  ');
        await editor.getByRole('button', { name: 'Add', exact: true }).click();
        check('an empty name is refused', await until(async () => (await alert.innerText().catch(() => '')).includes('A resource needs a name.')));
        await editor.getByLabel('New name').fill('bye');
        await editor.getByLabel('New value').fill('typed value');
        await editor.getByRole('button', { name: 'Add', exact: true }).click();
        check('adding a name the table has is refused', await until(async () => (await alert.innerText().catch(() => '')).includes('bye')), await alert.innerText().catch(() => ''));
        check('a refused add keeps the typed name and value', await editor.getByLabel('New name').inputValue() === 'bye' && await editor.getByLabel('New value').inputValue() === 'typed value');
        await editor.getByLabel('New name').fill('');
        await editor.getByLabel('New value').fill('');
        check('the file is unchanged and not dirty', read('Strings.resx') === before && await dirty() === 0);
    });

    await part('the filter', async () => {
        await editor.getByLabel('Filter', { exact: true }).fill('revoir');
        check('only Bye matches (by its fr value)', await until(async () => await editor.locator('tbody tr').count() === 1 && await editor.getByTestId('row-Bye').count() === 1));
        await editor.getByLabel('Filter', { exact: true }).fill('');
        await editor.getByLabel('Missing translations only').check();
        const shown = await editor.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
        check('Missing translations only shows Welcome', JSON.stringify(shown) === JSON.stringify(['row-Welcome']), JSON.stringify(shown));
        await editor.getByLabel('Missing translations only').uncheck();
    });

    await part('remove from all files', async () => {
        await editor.getByRole('button', { name: 'Remove Bye' }).click();
        check('the row is gone', await until(async () => await editor.getByTestId('row-Bye').count() === 0));
        await save();
        check('from Strings.resx, de and fr', !read('Strings.resx').includes('"Bye"') && !read('Strings.de.resx').includes('"Bye"') && !read('Strings.fr.resx').includes('"Bye"'));
        check('the header comment and the schema are still there', read('Strings.resx').includes('Microsoft ResX Schema (shortened)') && read('Strings.resx').includes('<xsd:element name="root" msdata:IsDataSet="true" />'));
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

    await part('Open XML', async () => {
        await editor.getByRole('button', { name: 'Open XML' }).click();
        const text = win.locator('.monaco-editor .view-lines').filter({ hasText: 'resheader' });
        check('the XML opens in the text editor', await until(async () => await text.count() > 0, 15));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
