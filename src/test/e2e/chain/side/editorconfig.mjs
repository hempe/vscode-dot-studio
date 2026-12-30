// Side tour S-editorconfig: the EditorConfig designer (#167, docs/editorconfig-designer.md), Visual Studio's designer of `.editorconfig`
// files: the tabs Whitespace, Code Style, Naming Style and Analyzers, a row per option with its value (and severity) and the file it comes
// from; a change is an edit of the file's text where Visual Studio writes it, so comments and entries the designer does not know stay.
// On test-solution with an .editorconfig of its own (a comment, an entry nobody knows, Prefer braces as a warning) written by the fixture.
// Each step continues from the file the one before saved.
import { json, quickOpen, recorded, editorText } from '../steps-lib.mjs';

const ID = 'S-editorconfig';
const DOC = 'docs/editorconfig-designer.md';
const FILE = '.editorconfig';
const START = [
    '# Team settings: keep this comment',
    'root = true',
    '',
    '[*]',
    'indent_size = 2',
    'my_team_flag = keep-me',
    '',
    '[*.cs]',
    'csharp_prefer_braces   =   false:warning   # discussed',
    '',
].join('\n');

/** The saved file (LF line ends) once it satisfies `has`: Windows writes it empty first */
const saved = async (ctx, has) => {
    const result = await ctx.file(FILE, text => has(text.replace(/\r\n/g, '\n')), 30);
    return { ok: result.ok, text: (result.text ?? '').replace(/\r\n/g, '\n') };
};
const dirtyTabs = ctx => ctx.win.locator('.tabs-container .tab.dirty').count();
async function save(ctx) {
    await ctx.L.runCommand(ctx.win, 'File: Save');
    await ctx.waitFor(async () => await dirtyTabs(ctx) === 0, 15, 250);
}
/** A frame's count of `selector`, 0 when the frame does not answer within `ms`: locator.count() has no timeout and waits for the frame's
 *  document, which a webview frame still loading right after the start may not have yet (S-editorconfig.1 held its 120 s on Linux CI) */
const countIn = (frame, selector, ms = 2000) => {
    let timer;
    return Promise.race([
        frame.locator(selector).count().catch(() => 0),
        new Promise(resolve => { timer = setTimeout(() => resolve(0), ms); }),
    ]).finally(() => clearTimeout(timer));
};
/** The designer's frame (its tab strip), or undefined; only webview frames are asked (the designer's page is a webview's inner frame) */
async function designer(ctx, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await countIn(frame, '[data-testid=tab-codeStyle]') > 0) { found = frame; return true; }
        }
        return false;
    }, seconds, 300);
    return found;
}
/** The designer, opened with Quick Open when it is not open */
async function open(ctx) {
    const frame = await designer(ctx, 1);
    if (frame) return frame;
    await quickOpen(ctx, FILE);
    const opened = await designer(ctx);
    if (!opened) throw new Error('.editorconfig did not open in the EditorConfig designer');
    return opened;
}
const selected = select => select.evaluate(element => element.selectedOptions[0]?.textContent ?? '');
const rowText = (frame, id) => frame.getByTestId(`setting-${id}`).innerText({ timeout: 5000 }).catch(() => '');

export default {
    id: ID, title: 'EditorConfig designer', from: 'fixture:test-solution',
    fixture: { folder: 'EditorConfigDemo', files: { [FILE]: START } },
    leaves: 'EditorConfigDemo with its .editorconfig changed by the designer (tabs, braces, naming rules, CA1000)',
    steps: [
        {
            id: `${ID}.1`, title: 'An .editorconfig opens in the designer: four tabs, the values of the file and where they come from', budget: 120,
            tour: {
                do: 'Open **.editorconfig** (Quick Open or the Solution Explorer).',
                expect: 'The designer with the tabs Whitespace, Code Style, Naming Style, Analyzers; Whitespace shows Indentation Size 2 from .editorconfig, Use Tabs unticked with the location Default.',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                const tabs = (await frame.getByRole('tab').allInnerTexts()).map(text => text.trim());
                ctx.record('four-tabs', json(tabs) === json(['Whitespace', 'Code Style', 'Naming Style', 'Analyzers']), json(tabs));
                const size = await selected(frame.getByTestId('value-indent_size'));
                const sizeRow = await rowText(frame, 'indent_size');
                ctx.record('value-from-the-file', size.trim() === '2' && sizeRow.includes('.editorconfig'), `${size} / ${sizeRow}`);
                const tabsRow = await rowText(frame, 'indent_style');
                const unticked = !await frame.getByTestId('value-indent_style').isChecked();
                ctx.record('default-location', unticked && /Default/.test(tabsRow), `${unticked} / ${tabsRow}`);
            },
            expect: recorded(['four-tabs', 'value-from-the-file', 'default-location']),
        },
        {
            id: `${ID}.2`, title: 'Whitespace: Use Tabs writes indent_style = tab; the tab is dirty until saved; the comment and the unknown entry stay; a list item unticked', budget: 120,
            tour: {
                do: 'Tick **Use Tabs**; save. Untick **Place open brace on new line for types**; save.',
                expect: 'The tab shows unsaved changes, then .editorconfig has `indent_style = tab` and still its comment and `my_team_flag = keep-me`; then `csharp_new_line_before_open_brace` lists every item but `types`.',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                // The box shows what the file says: it is ticked once the change is in the text
                await frame.getByTestId('value-indent_style').click();
                ctx.record('dirty-until-saved', await ctx.waitFor(async () => await dirtyTabs(ctx) > 0, 10, 200));
                await save(ctx);
                const { ok, text } = await saved(ctx, text => /^indent_style = tab$/m.test(text));
                ctx.record('writes-indent-style', ok, text);
                ctx.record('keeps-the-rest', text.includes('# Team settings: keep this comment') && text.includes('my_team_flag = keep-me') && text.includes('# discussed'), text);
                ctx.record('box-ticked', await ctx.waitFor(() => frame.getByTestId('value-indent_style').isChecked({ timeout: 1000 }), 10, 200));
                // One item of a list option: the brace placement for types off writes the list without it
                const types = frame.getByTestId('value-csharp_new_line_before_open_brace#types');
                await types.click();
                ctx.record('list-item-unticked', await ctx.waitFor(async () => !await types.isChecked({ timeout: 1000 }), 10, 200));
                await save(ctx);
                const list = await saved(ctx, text => /^csharp_new_line_before_open_brace = methods,/m.test(text));
                const items = (/^csharp_new_line_before_open_brace = (.*)$/m.exec(list.text)?.[1] ?? '').split(',').map(item => item.trim());
                ctx.record('list-option-written', list.ok && !items.includes('types') && items.includes('lambdas'), list.text);
            },
            expect: recorded(['dirty-until-saved', 'writes-indent-style', 'keeps-the-rest', 'box-ticked', 'list-item-unticked', 'list-option-written']),
        },
        {
            id: `${ID}.3`, title: 'Code Style: a value keeps its severity, written in place; a severity adds the option with its value (value:severity)', budget: 150,
            tour: {
                do: 'Open **Code Style**; set **Prefer braces** to *When on multiple lines*; set the severity of **Elsewhere** (\'var\' preferences) to *Error*; save.',
                expect: 'The line `csharp_prefer_braces   =   when_multiline:warning   # discussed` (spacing and comment kept) and a new `csharp_style_var_elsewhere = false:error` in [*.cs].',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                await frame.getByTestId('tab-codeStyle').click();
                const braces = frame.getByTestId('value-csharp_prefer_braces');
                await braces.waitFor({ timeout: 10000 });
                ctx.record('severity-from-the-file', (await selected(frame.getByTestId('severity-csharp_prefer_braces'))).trim() === 'Warning');
                await braces.selectOption('when_multiline');
                await ctx.waitFor(async () => (await selected(braces)).includes('multiple'), 10, 200);
                await frame.getByTestId('severity-csharp_style_var_elsewhere').selectOption('error');
                await ctx.waitFor(async () => (await selected(frame.getByTestId('severity-csharp_style_var_elsewhere'))).trim() === 'Error', 10, 200);
                await save(ctx);
                const { ok, text } = await saved(ctx, text => /csharp_style_var_elsewhere = false:error/.test(text));
                ctx.record('in-place-with-severity', text.includes('csharp_prefer_braces   =   when_multiline:warning   # discussed'), text);
                ctx.record('added-with-value', ok && /\[\*\.cs\][^[]*csharp_style_var_elsewhere = false:error/.test(text), text);
            },
            expect: recorded(['severity-from-the-file', 'in-place-with-severity', 'added-with-value']),
        },
        {
            id: `${ID}.4`, title: 'Undo in the designer takes the last change back', budget: 120,
            tour: {
                do: 'Set **Prefer braces** to *No*; **Edit > Undo**; save.',
                expect: 'Prefer braces shows *When on multiple lines* again and the file has `when_multiline:warning`.',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                await frame.getByTestId('tab-codeStyle').click();
                const braces = frame.getByTestId('value-csharp_prefer_braces');
                await braces.selectOption('false');
                const changed = await ctx.waitFor(async () => await dirtyTabs(ctx) > 0, 10, 200);
                await ctx.L.runCommand(ctx.win, 'Undo');
                const back = await ctx.waitFor(async () => (await selected(braces)).includes('multiple'), 15, 250);
                ctx.record('undo-shows-the-value-before', changed && back, await selected(braces));
                await save(ctx).catch(() => undefined);
                const { ok, text } = await saved(ctx, text => text.includes('csharp_prefer_braces   =   when_multiline:warning'));
                ctx.record('file-as-before', ok, text);
            },
            expect: recorded(['undo-shows-the-value-before', 'file-as-before']),
        },
        {
            id: `${ID}.5`, title: 'Naming Style: Visual Studio\'s rules without any in the file; a change writes them, then the change', budget: 120,
            tour: {
                do: 'Open **Naming Style**; set the severity of **types** to *Warning*; save.',
                expect: 'Three rules (interface, types, non_field_members) with the location Default; then the file gets the naming rules block with `dotnet_naming_rule.types_should_be_pascal_case.severity = warning`.',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                await frame.getByTestId('tab-naming').click();
                const rows = frame.locator('[data-testid^=naming-]');
                await rows.first().waitFor({ timeout: 10000 });
                const names = await rows.evaluateAll(list => list.map(row => row.getAttribute('data-testid')));
                ctx.record('visual-studio-rules', names.length === 3 && names.includes('naming-types_should_be_pascal_case'), json(names));
                await frame.getByTestId('severity-types_should_be_pascal_case').selectOption('warning');
                await ctx.waitFor(async () => await dirtyTabs(ctx) > 0, 10, 200);
                await save(ctx);
                const { ok, text } = await saved(ctx, text => /dotnet_naming_rule\.types_should_be_pascal_case\.severity = warning/.test(text));
                ctx.record('rules-written', ok && text.includes('dotnet_naming_style.begins_with_i.required_prefix = I'), text);
                const location = await frame.getByTestId('naming-types_should_be_pascal_case').innerText({ timeout: 5000 }).catch(() => '');
                ctx.record('location-is-the-file', await ctx.waitFor(async () => (await frame.getByTestId('naming-types_should_be_pascal_case').innerText({ timeout: 2000 }).catch(() => '')).includes('.editorconfig'), 10, 250), location);
            },
            expect: recorded(['visual-studio-rules', 'rules-written', 'location-is-the-file']),
        },
        {
            id: `${ID}.6`, title: 'Analyzers: the SDK\'s rules by category; a severity writes dotnet_diagnostic.<id>.severity', budget: 120,
            tour: {
                do: 'Open **Analyzers**; search for *CA1000*; set its severity to *Error*; save.',
                expect: 'CA1000 "Do not declare static members on generic types" under Design; the file gets `dotnet_diagnostic.CA1000.severity = error`.',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                await frame.getByTestId('tab-analyzers').click();
                await frame.getByLabel('Search Settings').fill('CA1000');
                const row = frame.getByTestId('analyzer-CA1000');
                const shown = await row.waitFor({ timeout: 30000 }).then(() => true, () => false);
                const text = shown ? await row.innerText() : '';
                ctx.record('rule-listed', shown && /generic types/.test(text) && await frame.getByText('Design').count() > 0, text);
                if (!shown) return;
                await frame.getByTestId('severity-CA1000').selectOption('error');
                await ctx.waitFor(async () => await dirtyTabs(ctx) > 0, 10, 200);
                await save(ctx);
                const result = await saved(ctx, text => /^dotnet_diagnostic\.CA1000\.severity = error$/m.test(text));
                ctx.record('severity-written', result.ok, result.text);
            },
            expect: recorded(['rule-listed', 'severity-written']),
        },
        {
            id: `${ID}.7`, title: 'Open in Text Editor shows the file as text', budget: 90,
            tour: {
                do: 'Click **Open in Text Editor**.',
                expect: 'VS Code\'s text editor shows .editorconfig: its comment, `root = true` and the naming rules written in S-editorconfig.5.',
                doc: DOC,
            },
            run: async ctx => {
                const frame = await open(ctx);
                await frame.getByText('Open in Text Editor').click();
                // Monaco shows only the lines in view: the top of the file
                const shown = await ctx.waitFor(async () => {
                    const text = await editorText(ctx);
                    return text.includes('# Team settings: keep this comment') && text.includes('root = true') && text.includes('#### Naming styles ####');
                }, 20, 250);
                ctx.record('text-editor', shown, (await editorText(ctx)).slice(0, 300));
            },
            expect: recorded(['text-editor']),
        },
    ],
};
