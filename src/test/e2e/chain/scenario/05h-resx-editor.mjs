// Chapter 5, part e: the resource editor (check-resx-editor.mjs and check-resx-editor-large.mjs, moved in nearly as they were: their
// assertions recorded with ctx.record; 8.4 has the editor's image). 5.70 writes Strings.resx (a header comment, the schema, a file
// resource), Strings.de.resx, Strings.fr.resx and Messages(.fr, .Web).resx into Shop.Web/Resources; the steps then go through the check's
// parts in its order, each continuing from the files the one before saved: culture detection, a culture file opening the whole table, the
// table, a value, an entry, a translation, comments, two lines and Escape, an emptied translation, rename and its Undo in every file, a
// culture cell alone (dirty tab, Undo, Revert File, the close question, #106 and #158), refused names, the filter, a change from outside,
// Add Language..., Remove, a broken culture file, a read-only file, the link of the Designer.cs note (Linux: the stand-in browser), Open
// XML and `dotnet build` with its satellite assemblies. 5.93 takes the files out again; 5.94-5.97 do the same for a Strings.resx with
// 3000 entries (the large check: open, filter and typing within a person's patience).
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, fresh, json, recorded, tfm } from '../steps-lib.mjs';
import { editorTabs, scene, command, freshP6 } from '../helpers/p6.mjs';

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
const culture = entries => `<?xml version="1.0" encoding="utf-8"?>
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
// culture detection: Messages.fr.resx is a culture of Messages.resx, Messages.Web.resx a file of its own (Web is no culture .NET knows)
const messages = culture(`  <data name="Greeting" xml:space="preserve">
    <value>Hello</value>
  </data>
`);

const DIR = 'src/Shop.Web/Resources';
const files = scene('resx');
const path = name => `${DIR}/${name}`;
/** '' while the file is missing or locked (Windows, while it is written); LF line ends */
const read = (ctx, name) => { try { return readFileSync(ctx.at(...path(name).split('/')), 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; } };
/** Waits (30 s) until the saved file's text (LF line ends) satisfies `has`: Windows writes it empty first, locked while writing */
const saved = async (ctx, name, has) => (await ctx.file(path(name), t => has(t.replace(/\r\n/g, '\n')), 30)).ok;
const dirty = ctx => ctx.win.locator('.tabs-container .tab.dirty').count();
async function save(ctx) {
    await command(ctx, 'File: Save');
    await ctx.waitFor(async () => await dirty(ctx) === 0, 10, 250);
}
const headersOf = async frame => (await frame.locator('thead th').allInnerTexts()).map(t => t.split('\n')[0].trim()).filter(Boolean);
/** The resource editor's frame whose heading is `neutralName` (each open editor is a frame of its own) */
async function editorFor(ctx, neutralName, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames()) {
            if (await frame.locator('.rx-header h1').innerText({ timeout: 200 }).catch(() => '') === neutralName) { found = frame; return true; }
        }
        return false;
    }, seconds, 500);
    return found;
}
/** The Solution Explorer opened down to Shop.Web/Resources */
async function resources(ctx) {
    const tree = await ctx.tree();
    if (await ctx.L.rowByName(tree, 'Strings.resx').isVisible().catch(() => false)) return tree;
    await collapseAll(ctx, tree);
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
    return tree;
}
/** Strings.resx's editor: the open one, or opened from the tree (after a reset closed it) */
async function strings(ctx) {
    const open = await editorFor(ctx, 'Strings.resx', 1);
    if (open) return open;
    const tree = await resources(ctx);
    await ctx.L.rowByName(tree, 'Strings.resx').dblclick();
    const editor = await editorFor(ctx, 'Strings.resx');
    if (!editor) throw new Error('Strings.resx did not open in the resource editor');
    return editor;
}

// the large file: 3000 entries, de complete, fr with every third entry
const COUNT = 3000;
const entry = (name, value) => `  <data name="${name}" xml:space="preserve">\n    <value>${value}</value>\n  </data>\n`;
const names = Array.from({ length: COUNT }, (_, i) => `Key${String(i).padStart(4, '0')}`);
const large = 'resxLarge';

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    steps: [
        {
            id: '5.70', title: 'Setup for the resource editor: Strings.resx with de and fr, Messages.resx with fr and Messages.Web.resx', budget: 60,
            tour: {
                do: '(Shop.Web/Resources gets Strings.resx, Strings.de.resx, Strings.fr.resx, logo.png, Messages.resx, Messages.fr.resx and Messages.Web.resx)',
                expect: 'They show under Resources.',
                doc: 'docs/resx-editor.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                files.write(ctx, {
                    [path('Strings.resx')]: neutral, [path('Strings.de.resx')]: de, [path('Strings.fr.resx')]: fr, [path('logo.png')]: 'not really a png',
                    [path('Messages.resx')]: messages, [path('Messages.fr.resx')]: messages.replace('Hello', 'Bonjour'), [path('Messages.Web.resx')]: messages,
                });
                const tree = await resources(ctx);
                if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Messages.Web.resx').count() > 0, 30, 250)) throw new Error('the files do not show under Resources');
            },
        },
        {
            id: '5.71', title: 'Resource editor: Messages.Web.resx is a file of its own (Web is no culture), Messages.fr.resx a culture', budget: 120,
            tour: {
                do: 'Double-click **Messages.resx**, close it; double-click **Messages.Web.resx**.',
                expect: 'Messages.resx has the columns Name, Neutral value, fr, Comment; Messages.Web.resx only Name, Neutral value, Comment, and says it has no culture files.',
                doc: 'docs/resx-editor.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const tree = await resources(ctx);
                await ctx.L.rowByName(tree, 'Messages.resx').dblclick();
                const messagesEditor = await editorFor(ctx, 'Messages.resx');
                ctx.record('messages-columns', !!messagesEditor && json(await headersOf(messagesEditor)) === json(['Name', 'Neutral value', 'fr', 'Comment']), messagesEditor ? json(await headersOf(messagesEditor)) : 'no editor');
                await ctx.L.closeActiveEditor(ctx.win);
                await ctx.L.rowByName(tree, 'Messages.Web.resx').dblclick();
                const webEditor = await editorFor(ctx, 'Messages.Web.resx');
                ctx.record('web-neutral', !!webEditor && json(await headersOf(webEditor)) === json(['Name', 'Neutral value', 'Comment']), webEditor ? json(await headersOf(webEditor)) : 'no editor headed Messages.Web.resx');
                ctx.record('web-no-cultures', !!webEditor && (await webEditor.locator('.rx-sub').innerText()).includes('No culture files (such as Messages.Web.de.resx)'));
                await ctx.L.closeActiveEditor(ctx.win);
            },
            expect: recorded(['messages-columns', 'web-neutral', 'web-no-cultures']),
        },
        {
            id: '5.72', title: 'Resource editor: a culture file opens the whole table (tab Strings.de.resx)', budget: 90,
            tour: { do: 'Double-click **Strings.de.resx**.', expect: 'The table of Strings.resx opens in a tab Strings.de.resx, with the columns de and fr.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const tree = await resources(ctx);
                await ctx.L.rowByName(tree, 'Strings.de.resx').dblclick();
                const deEditor = await editorFor(ctx, 'Strings.resx');
                ctx.record('culture-opens-table', !!deEditor && (await editorTabs(ctx)).includes('Strings.de.resx'), json(await editorTabs(ctx)));
                ctx.record('culture-columns', !!deEditor && json((await headersOf(deEditor)).slice(0, 4)) === json(['Name', 'Neutral value', 'de', 'fr']));
                await ctx.L.closeActiveEditor(ctx.win);
            },
            expect: recorded(['culture-opens-table', 'culture-columns']),
        },
        {
            id: '5.73', title: 'Resource editor: Strings.resx\'s table (cultures, comment, the file resource read only, the Designer.cs note)', budget: 90,
            tour: {
                do: 'Double-click **Strings.resx**.',
                expect: 'Tab Strings.resx; columns Name, Neutral value, de, fr, Comment; rows Hello, Bye, Logo; Hello in de is Hallo, its comment shows; Logo (logo.png) has no text box; the editor says Strings.Designer.cs is not written by it.',
                doc: 'docs/resx-editor.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const editor = await strings(ctx);
                ctx.record('tab', (await editorTabs(ctx)).includes('Strings.resx'), json(await editorTabs(ctx)));
                const headers = (await editor.locator('thead th').allInnerTexts()).map(t => t.split('\n')[0].trim());
                ctx.record('columns', json(headers.slice(0, 5)) === json(['Name', 'Neutral value', 'de', 'fr', 'Comment']), json(headers));
                ctx.record('rows', await editor.locator('tbody tr').count() === 3);
                ctx.record('hello-de', await editor.getByTestId('value-Hello-de').inputValue() === 'Hallo');
                ctx.record('comment-shows', await editor.getByTestId('comment-Hello').inputValue() === 'Shown on start');
                ctx.record('logo-read-only', await editor.getByTestId('value-Logo-neutral').count() === 0 && (await editor.getByTestId('row-Logo').innerText()).includes('logo.png'));
                ctx.record('designer-note', (await editor.locator('body').innerText()).includes('Strings.Designer.cs is not written by this editor'));
            },
            expect: recorded(['tab', 'columns', 'rows', 'hello-de', 'comment-shows', 'logo-read-only', 'designer-note']),
        },
        {
            id: '5.74', title: 'Resource editor: a value edited and saved; the rest of Strings.resx unchanged', budget: 90,
            tour: { do: 'Type `Hi <there>` into Hello\'s neutral value, Enter, **File: Save**.', expect: 'The tab gets dirty; Strings.resx differs only in that value (escaped).', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const cell = editor.getByTestId('value-Hello-neutral');
                await cell.fill('Hi <there>');
                await cell.press('Enter');
                ctx.record('dirty', await ctx.waitFor(async () => await dirty(ctx) > 0, 10, 250));
                await save(ctx);
                const expected = neutral.replace('<value>Hello &amp; welcome</value>', '<value>Hi &lt;there&gt;</value>');
                ctx.record('value-saved', await saved(ctx, 'Strings.resx', t => t === expected), read(ctx, 'Strings.resx'));
            },
            expect: recorded(['dirty', 'value-saved']),
        },
        {
            id: '5.75', title: 'Resource editor: an entry added after the last one, formatted like the others', budget: 90,
            tour: { do: 'Fill New name `Welcome`, New value `Welcome back`, New comment `After login`; **Add**; save.', expect: 'The row shows, missing in de and fr; Strings.resx has it after Logo.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                await editor.getByLabel('New name').fill('Welcome');
                await editor.getByLabel('New value').fill('Welcome back');
                await editor.getByLabel('New comment').fill('After login');
                await editor.getByRole('button', { name: 'Add', exact: true }).click();
                ctx.record('row-shows', await ctx.waitFor(async () => await editor.getByTestId('row-Welcome').count() === 1, 10, 250));
                ctx.record('missing-de-fr', (await editor.getByTestId('value-Welcome-de').getAttribute('class')).includes('rx-missing'));
                await save(ctx);
                ctx.record('after-logo', await saved(ctx, 'Strings.resx', t => t.includes(`  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">
    <value>logo.png;System.Drawing.Bitmap, System.Drawing</value>
  </data>
  <data name="Welcome" xml:space="preserve">
    <value>Welcome back</value>
    <comment>After login</comment>
  </data>
</root>`)), read(ctx, 'Strings.resx'));
            },
            expect: recorded(['row-shows', 'missing-de-fr', 'after-logo']),
        },
        {
            id: '5.76', title: 'Resource editor: a translation added in a culture file is saved with Strings.resx (#106)', budget: 90,
            tour: { do: 'Type `Au revoir` into Bye\'s fr cell, Enter; save.', expect: 'The tab gets dirty and the editor says Strings.fr.resx is saved with Strings.resx; after the save Strings.fr.resx has Bye, the note goes and the cell is no longer missing.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const cell = editor.getByTestId('value-Bye-fr');
                await cell.fill('Au revoir');
                await cell.press('Enter');
                ctx.record('culture-dirty', await ctx.waitFor(async () => await dirty(ctx) > 0, 10, 250));
                ctx.record('saved-with-note', await ctx.waitFor(async () => (await editor.locator('.rx-unsaved').innerText({ timeout: 1000 }).catch(() => '')).includes('Strings.fr.resx'), 10, 250));
                await save(ctx);
                // File: Save on Strings.resx (its text unchanged) saves the culture files changed here
                ctx.record('fr-saved', await saved(ctx, 'Strings.fr.resx', t => t.includes('  <data name="Bye" xml:space="preserve">\n    <value>Au revoir</value>\n  </data>\n</root>')), read(ctx, 'Strings.fr.resx'));
                ctx.record('note-goes', await ctx.waitFor(async () => await editor.locator('.rx-unsaved').count() === 0, 10, 250));
                ctx.record('no-longer-missing', await ctx.waitFor(async () => !(await editor.getByTestId('value-Bye-fr').getAttribute('class', { timeout: 1000 }) ?? '').includes('rx-missing'), 10, 250));
            },
            expect: recorded(['culture-dirty', 'saved-with-note', 'fr-saved', 'note-goes', 'no-longer-missing']),
        },
        {
            id: '5.77', title: 'Resource editor: a comment added to Bye, Hello\'s cleared', budget: 90,
            tour: { do: 'Type `At the end` into Bye\'s comment, Enter; empty Hello\'s comment, Enter; save.', expect: 'Bye gets a `<comment>` after its value; Hello loses its `<comment>`.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const bye = editor.getByTestId('comment-Bye');
                await bye.fill('At the end');
                await bye.press('Enter');
                const hello = editor.getByTestId('comment-Hello');
                await hello.fill('');
                await hello.press('Enter');
                ctx.record('dirty', await ctx.waitFor(async () => await dirty(ctx) > 0, 10, 250));
                await save(ctx);
                ctx.record('bye-comment', await saved(ctx, 'Strings.resx', t => t.includes('<data name="Bye" xml:space="preserve">\n    <value>Good bye</value>\n    <comment>At the end</comment>\n  </data>')), read(ctx, 'Strings.resx'));
                ctx.record('hello-no-comment', await saved(ctx, 'Strings.resx', t => t.includes('<data name="Hello" xml:space="preserve">\n    <value>Hi &lt;there&gt;</value>\n  </data>')), read(ctx, 'Strings.resx'));
            },
            expect: recorded(['dirty', 'bye-comment', 'hello-no-comment']),
        },
        {
            id: '5.78', title: 'Resource editor: a value on two lines (Shift+Enter); Escape puts the value back and writes nothing', budget: 90,
            tour: { do: 'In Welcome\'s value press End, Shift+Enter, type `Second line`, Enter; save; then type something and press Escape.', expect: 'The saved value has a line break; Escape shows the value again, nothing written, the tab clean.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const cell = editor.getByTestId('value-Welcome-neutral');
                await cell.click();
                await cell.press('End');
                await cell.press('Shift+Enter');
                await cell.pressSequentially('Second line');
                await cell.press('Enter');
                await save(ctx);
                ctx.record('line-break', await saved(ctx, 'Strings.resx', t => t.includes('<value>Welcome back\nSecond line</value>')), read(ctx, 'Strings.resx'));
                const before = read(ctx, 'Strings.resx');
                await cell.fill('Typed, then Escape');
                await cell.press('Escape');
                ctx.record('escape-shows-value', await ctx.waitFor(async () => await cell.inputValue({ timeout: 1000 }) === 'Welcome back\nSecond line', 10, 250), await cell.inputValue());
                // Escape must write nothing: a write would come within 0.5 s
                const changed = await ctx.waitFor(async () => read(ctx, 'Strings.resx') !== before || await dirty(ctx) > 0, 0.5, 100);
                ctx.record('escape-nothing-written', !changed && read(ctx, 'Strings.resx') === before && await dirty(ctx) === 0);
            },
            expect: recorded(['line-break', 'escape-shows-value', 'escape-nothing-written']),
        },
        {
            id: '5.79', title: 'Resource editor: an emptied translation leaves the culture file; an emptied neutral value stays an empty <value>', budget: 120,
            tour: { do: 'Empty Bye\'s de cell, Enter, save; empty Bye\'s neutral value, Enter, save (then type `Good bye` back).', expect: 'The de cell is marked missing and Strings.de.resx has no Bye (Hello stays); Strings.resx keeps Bye with an empty `<value>`.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const cell = editor.getByTestId('value-Bye-de');
                await cell.fill('');
                await cell.press('Enter');
                ctx.record('marked-missing', await ctx.waitFor(async () => (await cell.getAttribute('class', { timeout: 1000 }) ?? '').includes('rx-missing'), 10, 250));
                await save(ctx);
                ctx.record('de-no-bye', await saved(ctx, 'Strings.de.resx', t => t.includes('</root>') && !t.includes('"Bye"')), read(ctx, 'Strings.de.resx'));
                ctx.record('de-keeps-hello', read(ctx, 'Strings.de.resx').includes('<data name="Hello" xml:space="preserve">\n    <value>Hallo</value>'), read(ctx, 'Strings.de.resx'));
                const neutralCell = editor.getByTestId('value-Bye-neutral');
                await neutralCell.fill('');
                await neutralCell.press('Enter');
                await save(ctx);
                ctx.record('empty-neutral-value', await saved(ctx, 'Strings.resx', t => /<data name="Bye" xml:space="preserve">\n {4}<value( \/>|><\/value>)/.test(t)), read(ctx, 'Strings.resx'));
                await neutralCell.fill('Good bye');
                await neutralCell.press('Enter');
                await save(ctx);
                await saved(ctx, 'Strings.resx', t => t.includes('<value>Good bye</value>'));
            },
            expect: recorded(['marked-missing', 'de-no-bye', 'de-keeps-hello', 'empty-neutral-value']),
        },
        {
            id: '5.80', title: 'Resource editor: Hello renamed to Greeting in all culture files', budget: 90,
            tour: { do: 'Type `Greeting` over the name Hello, Enter; save.', expect: 'The row is renamed; Strings.resx, Strings.de.resx and Strings.fr.resx say Greeting; nothing left unsaved.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const name = editor.getByTestId('name-Hello');
                await name.fill('Greeting');
                await name.press('Enter');
                ctx.record('row-renamed', await ctx.waitFor(async () => await editor.getByTestId('row-Greeting').count() === 1, 10, 250));
                await save(ctx);
                ctx.record('in-neutral', await saved(ctx, 'Strings.resx', t => t.includes('<data name="Greeting" xml:space="preserve">') && !t.includes('name="Hello"')));
                ctx.record('in-de', await saved(ctx, 'Strings.de.resx', t => t.includes('<data name="Greeting" xml:space="preserve">\n    <value>Hallo</value>')), read(ctx, 'Strings.de.resx'));
                ctx.record('in-fr', await saved(ctx, 'Strings.fr.resx', t => t.includes('<data name="Greeting" xml:space="preserve">\n    <value>Bonjour</value>')), read(ctx, 'Strings.fr.resx'));
                ctx.record('nothing-unsaved', await dirty(ctx) === 0);
            },
            expect: recorded(['row-renamed', 'in-neutral', 'in-de', 'in-fr', 'nothing-unsaved']),
        },
        {
            id: '5.81', title: 'Resource editor: Undo of a rename undoes it in every file', budget: 90,
            tour: { do: 'Rename Greeting to `Salute`; **Undo**; save.', expect: 'The row is Greeting again; all three files say Greeting, none Salute; nothing dirty.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const name = editor.getByTestId('name-Greeting');
                await name.fill('Salute');
                await name.press('Enter');
                ctx.record('renamed', await ctx.waitFor(async () => await editor.getByTestId('row-Salute').count() === 1, 10, 250));
                await command(ctx, 'Undo');
                ctx.record('undo-row', await ctx.waitFor(async () => await editor.getByTestId('row-Greeting').count() === 1 && await editor.getByTestId('row-Salute').count() === 0, 10, 250),
                    json(await editor.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')))));
                await save(ctx);
                const all = ['Strings.resx', 'Strings.de.resx', 'Strings.fr.resx'];
                // the culture files are saved after the opened one (with it, as one save): wait for them
                ctx.record('undo-all-files', (await Promise.all(all.map(f => saved(ctx, f, t => t.includes('name="Greeting"') && !t.includes('Salute'))))).every(Boolean),
                    all.map(f => `${f}: ${[...read(ctx, f).matchAll(/<data name="([^"]+)"/g)].map(m => m[1]).join(' ')}`).join(', '));
                ctx.record('nothing-dirty', await ctx.waitFor(async () => await dirty(ctx) === 0, 10, 250));
            },
            expect: recorded(['renamed', 'undo-row', 'undo-all-files', 'nothing-dirty']),
        },
        {
            id: '5.82', title: 'Resource editor: a culture cell alone: dirty tab, no second tab, Undo, Revert File, the close question (#106, #158)', budget: 180,
            tour: {
                do: 'Type `Servus` into Greeting\'s de cell; **Undo**; again and **File: Revert File**; again and close the tab with **Don\'t Save**; reopen; again and close with **Save**.',
                expect: 'Each change marks the tab dirty and opens no second tab; Undo and Revert File show the saved value, clean; closing asks: Don\'t Save leaves Strings.de.resx as it was, Save writes Servus.',
                doc: 'docs/resx-editor.md',
            },
            run: async ctx => {
                let editor = await strings(ctx);
                await ctx.waitFor(async () => await dirty(ctx) === 0, 10, 250);
                const deBefore = read(ctx, 'Strings.de.resx');
                const cell = () => editor.getByTestId('value-Greeting-de');
                const shown = await cell().inputValue();
                const change = async () => {
                    await cell().fill('Servus');
                    await cell().press('Enter');
                    return ctx.waitFor(async () => await dirty(ctx) > 0, 10, 250);
                };
                ctx.record('changed-dirty', await change());
                // #158: VS Code opens a file left dirty without an editor in a background tab of its own, 0.8 s after the change; the
                // resource editor closes it again, so only the Strings.resx tab stays, as in Visual Studio. The tab would come within 2.5 s
                const second = async () => (await editorTabs(ctx)).includes('Strings.de.resx');
                await ctx.waitFor(second, 2.5, 250);
                ctx.record('no-second-tab', await ctx.waitFor(async () => !await second(), 5, 250), json(await editorTabs(ctx)));
                await command(ctx, 'Undo');
                ctx.record('undo-cell', await ctx.waitFor(async () => await cell().inputValue({ timeout: 1000 }) === shown, 10, 250), await cell().inputValue());
                ctx.record('undo-clean', await ctx.waitFor(async () => await dirty(ctx) === 0, 10, 250));

                ctx.record('changed-again', await change());
                await command(ctx, 'File: Revert File');
                ctx.record('revert-cell', await ctx.waitFor(async () => await cell().inputValue({ timeout: 1000 }) === shown, 10, 250), await cell().inputValue());
                ctx.record('revert-clean', await ctx.waitFor(async () => await dirty(ctx) === 0 && read(ctx, 'Strings.de.resx') === deBefore, 10, 250), read(ctx, 'Strings.de.resx'));

                ctx.record('changed-again-2', await change());
                await ctx.L.closeActiveEditor(ctx.win);
                let ask = await ctx.L.modal(ctx.win, 5);
                ctx.record('close-asks', !!ask && ask.buttons.some(label => /Don.t Save/.test(label)), ask ? `${ask.text} ${json(ask.buttons)}` : 'no question');
                await ask?.press(ask.buttons.find(label => /Don.t Save/.test(label)));
                // Don't Save must write nothing: a write would come within 1.5 s
                const written = await ctx.waitFor(() => read(ctx, 'Strings.de.resx') !== deBefore, 1.5, 250);
                ctx.record('dont-save-unchanged', !written && read(ctx, 'Strings.de.resx') === deBefore, read(ctx, 'Strings.de.resx'));
                editor = await strings(ctx);
                ctx.record('reopened-saved-value', await ctx.waitFor(async () => await cell().inputValue({ timeout: 1000 }) === shown, 10, 250), await cell().inputValue());

                ctx.record('changed-again-3', await change());
                await ctx.L.closeActiveEditor(ctx.win);
                ask = await ctx.L.modal(ctx.win, 5);
                await ask?.press('Save');
                ctx.record('save-in-question', await saved(ctx, 'Strings.de.resx', t => t.includes('<value>Servus</value>')), read(ctx, 'Strings.de.resx'));
                editor = await strings(ctx);
                await cell().fill(shown);
                await cell().press('Enter');
                await save(ctx);
                ctx.record('put-back', await saved(ctx, 'Strings.de.resx', t => t === deBefore), read(ctx, 'Strings.de.resx'));
            },
            expect: recorded(['changed-dirty', 'no-second-tab', 'undo-cell', 'undo-clean', 'changed-again', 'revert-cell', 'revert-clean', 'changed-again-2', 'close-asks',
                'dont-save-unchanged', 'reopened-saved-value', 'changed-again-3', 'save-in-question', 'put-back']),
        },
        {
            id: '5.83', title: 'Resource editor: a duplicate or empty name is refused, the typed entry kept, nothing written', budget: 90,
            tour: { do: 'Rename Bye to `greeting`; Add with the name `  `; Add `bye` with a value.', expect: 'Each is refused with a message (There is already a resource named greeting., A resource needs a name.); the name cell is Bye again; the typed name and value stay; the file is unchanged, not dirty.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                await ctx.waitFor(async () => await dirty(ctx) === 0, 10, 250);
                const before = read(ctx, 'Strings.resx');
                const name = editor.getByTestId('name-Bye');
                await name.fill('greeting');
                await name.press('Enter');
                const alert = editor.getByRole('alert');
                const alertText = () => alert.innerText({ timeout: 1000 }).catch(() => '');
                ctx.record('refused-message', await ctx.waitFor(async () => (await alertText()).includes('There is already a resource named greeting.'), 10, 250), await alertText());
                ctx.record('name-back', await ctx.waitFor(async () => await editor.getByTestId('name-Bye').inputValue({ timeout: 1000 }) === 'Bye', 10, 250));
                await editor.getByLabel('New name').fill('  ');
                await editor.getByRole('button', { name: 'Add', exact: true }).click();
                ctx.record('empty-refused', await ctx.waitFor(async () => (await alertText()).includes('A resource needs a name.'), 10, 250));
                await editor.getByLabel('New name').fill('bye');
                await editor.getByLabel('New value').fill('typed value');
                await editor.getByRole('button', { name: 'Add', exact: true }).click();
                ctx.record('add-existing-refused', await ctx.waitFor(async () => (await alertText()).includes('bye'), 10, 250), await alertText());
                ctx.record('refused-keeps-typed', await editor.getByLabel('New name').inputValue() === 'bye' && await editor.getByLabel('New value').inputValue() === 'typed value');
                await editor.getByLabel('New name').fill('');
                await editor.getByLabel('New value').fill('');
                const unchanged = read(ctx, 'Strings.resx') === before;
                ctx.record('unchanged-not-dirty', unchanged && await ctx.waitFor(async () => await dirty(ctx) === 0, 5, 250),
                    `${unchanged ? 'unchanged' : `changed: ${read(ctx, 'Strings.resx')}`}, dirty: ${await dirty(ctx)}, tabs: ${json(await editorTabs(ctx))}`);
            },
            expect: recorded(['refused-message', 'name-back', 'empty-refused', 'add-existing-refused', 'refused-keeps-typed', 'unchanged-not-dirty']),
        },
        {
            id: '5.84', title: 'Resource editor: the filter (by any culture\'s value) and Missing translations only', budget: 60,
            tour: { do: 'Type `revoir` into Filter; empty it and tick **Missing translations only**.', expect: 'Only Bye (its fr value); then Bye (emptied in de) and Welcome.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                await editor.getByLabel('Filter', { exact: true }).fill('revoir');
                ctx.record('filter-bye', await ctx.waitFor(async () => await editor.locator('tbody tr').count() === 1 && await editor.getByTestId('row-Bye').count() === 1, 10, 250));
                await editor.getByLabel('Filter', { exact: true }).fill('');
                await editor.getByLabel('Missing translations only').check();
                const rowsShown = () => editor.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
                await ctx.waitFor(async () => json(await rowsShown()) === json(['row-Bye', 'row-Welcome']), 5, 250);
                ctx.record('missing-only', json(await rowsShown()) === json(['row-Bye', 'row-Welcome']), json(await rowsShown()));
                await editor.getByLabel('Missing translations only').uncheck();
            },
            expect: recorded(['filter-bye', 'missing-only']),
        },
        {
            id: '5.85', title: 'Resource editor: a change from outside shows; an entry only in a culture file gets its neutral value', budget: 90,
            tour: { do: 'Outside VS Code change Greeting\'s de value to `Grüezi` and add an entry Orphan to Strings.de.resx; type `Orphan value` into Orphan\'s neutral cell; save.', expect: 'The table shows Grüezi and the row Orphan, marked "Not in the neutral file"; Strings.resx gets Orphan.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                writeFileSync(ctx.at(...path('Strings.de.resx').split('/')), read(ctx, 'Strings.de.resx').replace('<value>Hallo</value>', '<value>Grüezi</value>').replace('</root>', `  <data name="Orphan" xml:space="preserve">
    <value>Waise</value>
  </data>
</root>`));
                ctx.record('outside-value', await ctx.waitFor(async () => await editor.getByTestId('value-Greeting-de').inputValue({ timeout: 1000 }) === 'Grüezi', 15, 250));
                ctx.record('orphan-row', await ctx.waitFor(async () => await editor.getByTestId('row-Orphan').count() === 1, 15, 250)
                    && await editor.getByTestId('value-Orphan-neutral').getAttribute('placeholder') === 'Not in the neutral file');
                const cell = editor.getByTestId('value-Orphan-neutral');
                await cell.fill('Orphan value');
                await cell.press('Enter');
                await save(ctx);
                ctx.record('orphan-added', await saved(ctx, 'Strings.resx', t => t.includes('<data name="Orphan" xml:space="preserve">\n    <value>Orphan value</value>\n  </data>')), read(ctx, 'Strings.resx'));
            },
            expect: recorded(['outside-value', 'orphan-row', 'orphan-added']),
        },
        {
            id: '5.86', title: 'Resource editor: Add Language... refuses what is no culture or exists, makes Strings.it.resx and its column', budget: 120,
            tour: { do: 'Click **Add Language...**; type `french`, then `DE`, then `it` and Enter; type `Ciao` into Greeting\'s it cell; save.', expect: 'The box asks for the culture name; french is no culture name, Strings.DE.resx already exists; Strings.it.resx is made with Strings.resx\'s header and no entries; its column shows, every string missing; Ciao goes into it.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                await editor.getByRole('button', { name: 'Add Language...' }).click();
                const box = await ctx.L.quickInput(ctx.win);
                ctx.record('asks-culture', !!box && /Culture name of the new file Strings\.<culture>\.resx/.test(await box.innerText()), box ? await box.innerText() : '');
                const input = ctx.win.locator('.quick-input-widget .quick-input-box input');
                const message = async () => (await ctx.win.locator('.quick-input-widget .quick-input-message').innerText().catch(() => '')).trim();
                await input.fill('french');
                ctx.record('french-refused', await ctx.waitFor(async () => (await message()).includes('french is not a culture name.'), 10, 250), await message());
                await input.fill('DE');
                ctx.record('de-exists', await ctx.waitFor(async () => (await message()).includes('Strings.DE.resx already exists.'), 10, 250), await message());
                await ctx.L.answerInput(ctx.win, 'it');
                // its text, not only the file: on Windows (CI run 50831064791) it was read empty right after it appeared
                ctx.record('it-created', await saved(ctx, 'Strings.it.resx', t => t.includes('</root>')), read(ctx, 'Strings.it.resx'));
                const it = read(ctx, 'Strings.it.resx');
                ctx.record('it-header', it.includes('<resheader name="resmimetype">') && it.includes('<xsd:schema') && !it.replace(/<!--[\s\S]*?-->/g, '').includes('<data '), it);
                ctx.record('it-column', await ctx.waitFor(async () => (await headersOf(editor)).includes('it'), 10, 250), json(await headersOf(editor)));
                ctx.record('it-missing', ((await editor.getByTestId('value-Greeting-it').getAttribute('class').catch(() => '')) ?? '').includes('rx-missing'));
                const cell = editor.getByTestId('value-Greeting-it');
                await cell.fill('Ciao');
                await cell.press('Enter');
                await save(ctx);
                ctx.record('it-translation', await saved(ctx, 'Strings.it.resx', t => t.includes('<data name="Greeting" xml:space="preserve">\n    <value>Ciao</value>\n  </data>')), read(ctx, 'Strings.it.resx'));
            },
            expect: recorded(['asks-culture', 'french-refused', 'de-exists', 'it-created', 'it-header', 'it-column', 'it-missing', 'it-translation']),
        },
        {
            id: '5.87', title: 'Resource editor: Remove takes an entry out of every file; the file resource\'s file stays', budget: 90,
            tour: { do: 'Click **Remove Bye**, save; **Remove Logo**, save.', expect: 'Bye is gone from Strings.resx, de and fr (the header comment and schema stay); Logo is gone from Strings.resx, logo.png stays.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                await editor.getByRole('button', { name: 'Remove Bye' }).click();
                ctx.record('row-gone', await ctx.waitFor(async () => await editor.getByTestId('row-Bye').count() === 0, 10, 250));
                await save(ctx);
                ctx.record('gone-everywhere', (await Promise.all(['Strings.resx', 'Strings.de.resx', 'Strings.fr.resx'].map(f => saved(ctx, f, t => t.includes('</root>') && !t.includes('"Bye"'))))).every(Boolean));
                ctx.record('header-stays', read(ctx, 'Strings.resx').includes('Microsoft ResX Schema (shortened)') && read(ctx, 'Strings.resx').includes('<xsd:element name="root" msdata:IsDataSet="true" />'));
                await editor.getByRole('button', { name: 'Remove Logo' }).click();
                ctx.record('logo-removed', await ctx.waitFor(async () => await editor.getByTestId('row-Logo').count() === 0, 10, 250));
                await save(ctx);
                ctx.record('logo-file-stays', await saved(ctx, 'Strings.resx', t => t.includes('</root>') && !t.includes('"Logo"')) && existsSync(ctx.at(...path('logo.png').split('/'))), read(ctx, 'Strings.resx'));
            },
            expect: recorded(['row-gone', 'gone-everywhere', 'header-stays', 'logo-removed', 'logo-file-stays']),
        },
        {
            id: '5.88', title: 'Resource editor: a culture file that is not well-formed says why, with line and column, until it is fixed', budget: 60,
            tour: { do: 'Outside VS Code write a Strings.fr.resx whose `<data>` is not closed; then the right one again.', expect: 'The editor says "Strings.fr.resx could not be read: Line 3, column 3: <data> is not closed."; fixed (the first Strings.fr.resx again), the table is back.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                writeFileSync(ctx.at(...path('Strings.fr.resx').split('/')), '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="Hello" xml:space="preserve">\n');
                const alert = editor.locator('.error[role=alert]');
                const expected = 'Strings.fr.resx could not be read: Line 3, column 3: <data> is not closed.';
                ctx.record('says-why', await ctx.waitFor(async () => (await alert.allTextContents()).some(t => t.trim() === expected), 15, 250), json(await alert.allTextContents()));
                // fixed: the file as 5.70 wrote it (Hello in fr, so Greeting has no fr value: 5.89 relies on that, as the check did)
                writeFileSync(ctx.at(...path('Strings.fr.resx').split('/')), fr);
                ctx.record('fixed-table-back', await ctx.waitFor(async () => await alert.count() === 0, 15, 250));
            },
            expect: recorded(['says-why', 'fixed-table-back']),
        },
        {
            id: '5.89', title: 'Resource editor: a read-only culture file: VS Code says so on save, Revert shows the file\'s value', budget: 90,
            tour: { do: 'Make Strings.fr.resx read-only; type `Salut` into Greeting\'s fr cell, Enter, **File: Save**; click **Revert** in the message.', expect: 'VS Code says it failed to save Strings.fr.resx; the file is unchanged, the editor still says it is unsaved; Revert empties the cell again and the message goes.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                const fr = ctx.at(...path('Strings.fr.resx').split('/'));
                // without write permission (Linux/macOS; on Windows the read-only attribute). The edit goes into the open document;
                // saving it is VS Code's: its message offers Overwrite, Save As... and Revert, as Visual Studio asks too
                chmodSync(fr, 0o444);
                try {
                    const before = read(ctx, 'Strings.fr.resx');
                    const cell = editor.getByTestId('value-Greeting-fr');
                    await cell.fill('Salut');
                    await cell.press('Enter');
                    await ctx.waitFor(async () => await dirty(ctx) > 0, 10, 250);
                    await command(ctx, 'File: Save');
                    const toast = ctx.win.locator('.notification-toast').filter({ hasText: "Failed to save 'Strings.fr.resx'" });
                    ctx.record('read-only-message', await ctx.waitFor(async () => await toast.count() > 0, 15, 250), json(await ctx.win.locator('.notification-toast').allInnerTexts()));
                    ctx.record('disk-unchanged', read(ctx, 'Strings.fr.resx') === before, read(ctx, 'Strings.fr.resx'));
                    ctx.record('still-unsaved', await ctx.waitFor(async () => (await editor.locator('.rx-unsaved').innerText({ timeout: 1000 }).catch(() => '')).includes('Strings.fr.resx'), 10, 250), await editor.locator('.rx-unsaved').innerText().catch(() => 'no unsaved note'));
                    if (await toast.count()) await toast.getByRole('button', { name: 'Revert' }).click();
                    ctx.record('revert-cell', await ctx.waitFor(async () => await cell.inputValue({ timeout: 1000 }) === '', 10, 250), await cell.inputValue());
                    ctx.record('revert-no-toast', await ctx.waitFor(async () => await toast.count() === 0, 10, 250));
                } finally {
                    chmodSync(fr, 0o644);
                }
            },
            expect: recorded(['read-only-message', 'disk-unchanged', 'still-unsaved', 'revert-cell', 'revert-no-toast']),
        },
        {
            id: '5.90', title: 'Resource editor: the link of the Designer.cs note opens the docs page', budget: 60, only: ['linux'],
            tour: { do: 'Click **How to let dotnet build generate it** in the note (Open, if VS Code asks).', expect: 'The browser gets the docs page of the editor (docs/resx-editor.md).', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                // the stand-in browser of lib.mjs (opened-urls.log) is Linux-only: elsewhere the link would open a real browser
                const editor = await strings(ctx);
                await editor.getByRole('link', { name: 'How to let dotnet build generate it' }).click();
                const log = join(ctx.ws.work, 'opened-urls.log');
                const opened = () => existsSync(log) ? readFileSync(log, 'utf8') : '';
                const ask = await ctx.L.modal(ctx.win, 3);
                if (ask) await ask.press('Open');
                ctx.record('docs-page-opens', await ctx.waitFor(() => opened().includes('docs/resx-editor.md'), 10, 250), `${ask?.text ?? 'no question'} | opened: ${opened()}`);
            },
            expect: recorded(['docs-page-opens']),
        },
        {
            id: '5.91', title: 'Resource editor: Open XML opens the file in the text editor', budget: 60,
            tour: { do: 'Click **Open XML**.', expect: 'Strings.resx opens in the text editor.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = await strings(ctx);
                await editor.getByRole('button', { name: 'Open XML' }).click();
                const xml = ctx.win.locator('.monaco-editor .view-lines').filter({ hasText: 'resheader' });
                ctx.record('xml-opens', await ctx.waitFor(async () => await xml.count() > 0, 15, 250));
            },
            expect: recorded(['xml-opens']),
        },
        {
            id: '5.92', title: 'Resource editor: dotnet build of Shop.Web makes satellite assemblies of de, fr and it, none of Web', budget: 420,
            tour: { do: 'Run `dotnet build src/Shop.Web/Shop.Web.csproj`.', expect: 'It passes with the files the editor wrote; bin has de, fr and it with Shop.Web.resources.dll, no web.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                let out = await ctx.L.sh(ctx.ws, 'dotnet build src/Shop.Web/Shop.Web.csproj 2>&1');
                // the C# server's design-time build of Shop.Web can hold obj/.../rpswa.dswa.cache.json for a moment (a reload of its
                // own, local Linux run 2026-12-25): the build once more, as a person would press it again
                if (/being used by another process/.test(out)) out = await ctx.L.sh(ctx.ws, 'dotnet build src/Shop.Web/Shop.Web.csproj 2>&1');
                ctx.record('build-passes', /Build succeeded/.test(out) && !/\berror\b/i.test(out.replace(/0 Error\(s\)/, '')), out.slice(-1500));
                const bin = ctx.at('src', 'Shop.Web', 'bin', 'Debug', tfm());
                const satellites = existsSync(bin) ? readdirSync(bin).filter(d => existsSync(join(bin, d, 'Shop.Web.resources.dll'))) : [];
                ctx.record('satellites', ['de', 'fr', 'it'].every(c => satellites.includes(c)) && !satellites.some(c => /^web$/i.test(c)), json(satellites));
            },
            expect: recorded(['build-passes', 'satellites']),
        },
        {
            id: '5.93', title: 'Clean-up: Shop.Web/Resources as the sample has it', budget: 60, cleanup: '5.70',
            tour: { do: '(the files of 5.70 and Strings.it.resx taken out)', expect: 'Resources shows Labels.resx and Texts.cs again, no Strings.resx.' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                files.restore(ctx, [path('Strings.it.resx')]);
            },
            expect: [{
                id: '5.93/sample-again',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Strings.resx').count() === 0 && await ctx.L.rowByName(tree, 'Messages.resx').count() === 0, 30, 250);
                    return { ok, detail: json(await ctx.L.rows(tree).catch(() => [])) };
                },
            }],
        },
        {
            id: '5.94', title: 'Resource editor, a large file: Strings.resx with 3000 entries shows all rows within 15 s of the double-click', budget: 180,
            tour: { do: '(Strings.resx with 3000 entries, Strings.de.resx complete, Strings.fr.resx every third) Double-click **Strings.resx**.', expect: 'The table has all 3000 rows within 15 s.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const file = entries => `<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype">\n    <value>text/microsoft-resx</value>\n  </resheader>\n${entries}</root>\n`;
                scene(large).write(ctx, {
                    [path('Strings.resx')]: file(names.map((n, i) => entry(n, `Text number ${i} of the application`)).join('')),
                    [path('Strings.de.resx')]: file(names.map((n, i) => entry(n, `Text Nummer ${i} der Anwendung`)).join('')),
                    [path('Strings.fr.resx')]: file(names.filter((_, i) => i % 3 === 0).map(n => entry(n, `Texte ${n}`)).join('')),
                });
                const tree = await resources(ctx);
                await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Strings.resx').count() > 0, 30, 250);
                const start = Date.now();
                await ctx.L.rowByName(tree, 'Strings.resx').dblclick();
                const editor = ctx.state.largeEditor = await editorFor(ctx, 'Strings.resx', 30);
                ctx.record('opens', !!editor);
                const shown = await editor?.waitForFunction(count => document.querySelectorAll('tbody tr').length === count, COUNT, { timeout: 30000 }).then(() => true, () => false);
                const seconds = (Date.now() - start) / 1000;
                console.log(`MEASURE open: ${seconds.toFixed(1)} s to ${COUNT} rows`);
                ctx.record('all-rows-in-time', !!shown && seconds < 15, `${seconds.toFixed(1)} s`);
            },
            expect: recorded(['opens', 'all-rows-in-time']),
        },
        {
            id: '5.95', title: 'Resource editor, a large file: the filter shows the one row within 1 s of the last key; cleared, all rows within 3 s', budget: 90,
            tour: { do: 'Type `Key2749` into Filter; empty it.', expect: 'One row within 1 s of the last key; all 3000 again within 3 s.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = ctx.state.largeEditor ?? await strings(ctx);
                const filter = editor.getByLabel('Filter', { exact: true });
                await filter.fill('Key274');
                await editor.waitForFunction(() => document.querySelectorAll('tbody tr').length === 10, null, { timeout: 30000 });
                // the last key, then the time until the table has the one row left
                const start = await editor.evaluate(() => performance.now());
                await filter.press('9');
                await editor.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1, null, { timeout: 30000 });
                const ms = await editor.evaluate(begin => performance.now() - begin, start);
                console.log(`MEASURE filter: ${Math.round(ms)} ms from the last key to the one row`);
                ctx.record('filter-in-time', ms < 1000 && await editor.getByTestId('row-Key2749').count() === 1, `${Math.round(ms)} ms`);
                const back = await editor.evaluate(() => performance.now());
                await filter.fill('');
                await editor.waitForFunction(count => document.querySelectorAll('tbody tr').length === count, COUNT, { timeout: 30000 });
                const clearMs = await editor.evaluate(begin => performance.now() - begin, back);
                console.log(`MEASURE filter cleared: ${Math.round(clearMs)} ms to ${COUNT} rows again`);
                ctx.record('cleared-in-time', clearMs < 3000, `${Math.round(clearMs)} ms`);
            },
            expect: recorded(['filter-in-time', 'cleared-in-time']),
        },
        {
            id: '5.96', title: 'Resource editor, a large file: typing into a value keeps up (100 ms a key, no task of 250 ms) and is saved', budget: 90,
            tour: { do: 'Click Key1500\'s de value, Ctrl+End, type ` schnell getippt.xyz`, Enter, **File: Save**.', expect: 'Each key shows within 100 ms on average, no main-thread task of 250 ms or longer; Strings.de.resx has the value.', doc: 'docs/resx-editor.md' },
            run: async ctx => {
                const editor = ctx.state.largeEditor ?? await strings(ctx);
                const cell = editor.getByTestId('value-Key1500-de');
                await cell.scrollIntoViewIfNeeded();
                await cell.click();
                await cell.press(ctx.L.key('Control+End'));
                // main-thread tasks of 50 ms and more (the Long Tasks API) while typing
                await editor.evaluate(() => {
                    window.__longTasks = [];
                    new PerformanceObserver(list => { for (const e of list.getEntries()) window.__longTasks.push(e.duration); }).observe({ type: 'longtask' });
                });
                const typed = ' schnell getippt.xyz';
                const expected = `Text Nummer 1500 der Anwendung${typed}`;
                const start = Date.now();
                await ctx.win.keyboard.type(typed);
                await editor.waitForFunction(([id, value]) => document.querySelector(`[data-testid="${id}"]`)?.value === value, ['value-Key1500-de', expected], { timeout: 30000 });
                const perKey = (Date.now() - start) / typed.length;
                const longest = Math.max(0, ...await editor.evaluate(() => window.__longTasks));
                console.log(`MEASURE typing: ${perKey.toFixed(0)} ms per key on average, longest task ${Math.round(longest)} ms`);
                ctx.record('keys-in-time', perKey < 100, `${perKey.toFixed(0)} ms`);
                ctx.record('no-long-task', longest < 250, `${Math.round(longest)} ms`);
                await cell.press('Enter');
                await command(ctx, 'File: Save');
                ctx.record('typed-saved', await saved(ctx, 'Strings.de.resx', t => t.includes(`<value>${expected}</value>`)));
            },
            expect: recorded(['keys-in-time', 'no-long-task', 'typed-saved']),
        },
        {
            id: '5.97', title: 'Clean-up: no large Strings.resx', budget: 60, cleanup: '5.94',
            tour: { do: '(the large files taken out)', expect: 'Resources shows no Strings.resx.' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                scene(large).restore(ctx);
            },
            expect: [{
                id: '5.97/sample-again',
                check: async ctx => {
                    const tree = await ctx.tree();
                    return { ok: await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Strings.resx').count() === 0, 30, 250) };
                },
            }],
        },
    ],
};
