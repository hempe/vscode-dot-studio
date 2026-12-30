// Generate TypeScript Interface (#180) in the real VS Code with the Open VSX C# extension, on src/__fixtures__/refactorings with a
// Contracts folder of its own (Customer, Order and two records in Zoo.Core; snake_case names set in Zoo.App, which references it):
// - in the C# editor, Shift+F10 on the class name > Generate TypeScript Interface: a quick pick offers Copy to Clipboard and Open in New
//   Editor and says how names are written; Open in New Editor gives an untitled TypeScript editor with Customer and the Order it uses;
// - a selection over two records: Copy to Clipboard puts both on the clipboard, with a message;
// - in the Solution Explorer a .cs file has the entry (all its types), a .json file does not;
// - a file without types is refused with the server's reason, nothing is offered.
// Needs the C# extension (csharp: 'open-vsx'). Its own HOME.
import {
    launch, openSolutionExplorer, settle, check, part, isolateHome, expandPath, rowByName, menuLabels, contextMenu, pickMenu, quickInput,
    quickItems, pickQuick, waitForToast, clearToasts, editorTabs, prepareFixture, toasts,
} from './lib.mjs';
import { waitForCSharp, cursorAt, cursorOnName } from './lib-refactor.mjs';
import { execFileSync } from 'node:child_process';

const CONTRACTS = 'Zoo.Core/Contracts/Customer.cs';
const ws = prepareFixture('refactorings', {}, {
    [CONTRACTS]: [
        'using System.Text.Json.Serialization;',
        '',
        'namespace Zoo.Core.Contracts;',
        '',
        '/// <summary>A customer of the zoo shop.</summary>',
        'public class Customer',
        '{',
        '    public Guid Id { get; init; }',
        '    public required string Name { get; set; }',
        '    public string? Email { get; set; }',
        '    public List<Order> Orders { get; set; } = [];',
        '    [JsonIgnore] public string Password { get; set; } = "";',
        '}',
        '',
        'public record Order(int Number, decimal Total, DateTime? ShippedAt);',
        '',
        'public record Address(string Street, string City);',
        '',
        'public record Line(string Product, int Quantity);',
        '',
    ].join('\n'),
    'Zoo.Core/Contracts/Helpers.cs': 'namespace Zoo.Core.Contracts;\n\npublic static class Helpers\n{\n    public static int Two => 2;\n}\n',
    'Zoo.Core/Contracts/notes.json': '{ "note": "not C#" }\n',
    'Zoo.App/Json.cs': 'using System.Text.Json;\n\nnamespace Zoo.App;\n\npublic static class Json\n{\n    public static JsonSerializerOptions Options { get; } = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };\n}\n',
});
isolateHome(ws);
execFileSync('dotnet', ['restore', 'Refactor.slnx', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });

/** The text of the active editor as it shows (monaco draws spaces as no-break spaces) */
const editorText = win => win.locator('.editor-group-container.active .view-lines').first().innerText({ timeout: 2000 })
    .then(text => text.replace(/ /g, ' ')).catch(() => '');
/** Polls until `probe()` gives a value `ok` accepts or the time is up; the last value */
async function until(win, probe, ok, seconds = 20) {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await probe();
        if (ok(value)) break;
        await win.waitForTimeout(250);
    }
    return value;
}

const { app, win } = await launch(ws, { csharp: 'open-vsx', args: ['--password-store=basic'] });
const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '');
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('editor: the type at the cursor into a new editor', async () => {
        await cursorOnName(win, ws, CONTRACTS, 'public class Customer', 'Customer');
        await win.keyboard.press('Shift+F10');
        await pickMenu(win, ['Generate TypeScript Interface']);
        // the first request can wait for the server to take our assembly
        const widget = await quickInput(win, 60);
        check('a quick pick asks where the TypeScript goes', !!widget);
        const items = await quickItems(win);
        check('it offers Copy to Clipboard and Open in New Editor', /^Copy to Clipboard/.test(items[0] ?? '') && /^Open in New Editor/.test(items[1] ?? ''), JSON.stringify(items));
        const placeholder = await win.locator('.quick-input-widget input').first().getAttribute('placeholder', { timeout: 2000 }).catch(() => '');
        check('it says the names are snake_case, set in Json.cs of the app that uses the types', placeholder === 'Property names: snake_case, as Json.cs sets them.', placeholder);
        const title = await win.locator('.quick-input-widget .quick-input-title').first().innerText({ timeout: 2000 }).catch(() => '');
        check('its title names the type', /TypeScript for Customer$/.test(title.trim()), title);
        await pickQuick(win, /^Open in New Editor/);
        // An untitled editor is named after its first line (the doc comment here) and is unsaved
        const tabs = await until(win, () => editorTabs(win), list => list.length >= 2);
        const active = await win.locator('.editor-group-container.active .tab.active').first().getAttribute('class', { timeout: 2000 }).catch(() => '');
        check('a new unsaved editor opens beside the C# file', tabs.length >= 2 && !/\.cs$/.test(tabs.at(-1)) && /\bdirty\b/.test(active ?? ''), `${JSON.stringify(tabs)} ${active}`);
        const text = await until(win, () => editorText(win), value => value.includes('export interface Order'));
        check('with Customer as System.Text.Json writes it: snake_case, readonly init, string | null, no [JsonIgnore] member',
            /export interface Customer \{/.test(text) && /readonly id: string;/.test(text) && /name: string;/.test(text)
            && /email: string \| null;/.test(text) && /orders: Order\[\];/.test(text) && !/password/i.test(text), text);
        check('and the Order it uses, once, with its positional properties readonly', /export interface Order \{/.test(text)
            && /readonly shipped_at: string \| null;/.test(text) && /readonly total: number;/.test(text) && text.split('export interface Order').length === 2, text);
        check('the records the class does not use are not in it', !/Address|Line/.test(text), text);
        check('the doc comment comes along', /\/\*\* A customer of the zoo shop\. \*\//.test(text), text);
        const mode = await win.locator('#status\\.editor\\.mode').first().innerText({ timeout: 2000 }).catch(() => '');
        check('the editor is a TypeScript one', /TypeScript/.test(mode), mode);
    });

    await part('editor: a selection onto the clipboard', async () => {
        await cursorAt(win, ws, CONTRACTS, 'public record Address');
        await win.keyboard.press('Shift+ArrowDown');
        await win.keyboard.press('Shift+ArrowDown');
        await win.keyboard.press('Shift+End');
        await win.keyboard.press('Shift+F10');
        await pickMenu(win, ['Generate TypeScript Interface']);
        await quickInput(win, 30);
        const title = await win.locator('.quick-input-widget .quick-input-title').first().innerText({ timeout: 2000 }).catch(() => '');
        check('the title names both selected records', /TypeScript for Address, Line$/.test(title.trim()), title);
        await pickQuick(win, /^Copy to Clipboard/);
        const copied = await until(win, clipboard, text => text.includes('export interface Line'));
        check('both are on the clipboard', /export interface Address \{\n {4}readonly street: string;\n {4}readonly city: string;\n\}/.test(copied)
            && /export interface Line \{/.test(copied) && !/Customer/.test(copied), copied);
        check('a message says so', !!await waitForToast(win, /The TypeScript for Address, Line is on the clipboard\./, 10));
        await clearToasts(win);
    });

    await part('Solution Explorer: on C# files only', async () => {
        await expandPath(win, tree, ['Refactor', 'Zoo.Core', 'Contracts']);
        const json = await menuLabels(win, tree, 'notes.json');
        check('a .json file has no Generate TypeScript Interface', json.length > 0 && !json.includes('Generate TypeScript Interface'), JSON.stringify(json));
        const cs = await menuLabels(win, tree, 'Customer.cs');
        check('a .cs file has it, after Code Cleanup', cs.indexOf('Generate TypeScript Interface') === cs.indexOf('Code Cleanup') + 1, JSON.stringify(cs));
        await app.evaluate(({ clipboard }) => clipboard.writeText(''));
        await contextMenu(win, tree, 'Customer.cs', ['Generate TypeScript Interface']);
        await quickInput(win, 30);
        const title = await win.locator('.quick-input-widget .quick-input-title').first().innerText({ timeout: 2000 }).catch(() => '');
        check('the whole file: all four types', /TypeScript for Customer, Order, Address, Line$/.test(title.trim()), title);
        await pickQuick(win, /^Copy to Clipboard/);
        const copied = await until(win, clipboard, text => text.includes('export interface Line'));
        check('they are on the clipboard, each once', ['Customer', 'Order', 'Address', 'Line'].every(name => copied.split(`export interface ${name} {`).length === 2), copied);
        await clearToasts(win);
        check('the row is still there', await rowByName(tree, 'Customer.cs').count() > 0);
    });

    await part('refused without types', async () => {
        await cursorAt(win, ws, 'Zoo.Core/Contracts/Helpers.cs', 'public static int Two');
        await win.keyboard.press('Shift+F10');
        await pickMenu(win, ['Generate TypeScript Interface']);
        const toast = await waitForToast(win, /Put the cursor in a class, record, struct, interface or enum/, 30);
        check('a file with only a static class is refused with the reason', !!toast, JSON.stringify(await toasts(win)));
        check('and no quick pick opens', !await quickInput(win, 2)); // deliberate: nothing may open within 2 s
    });
} finally {
    await app.close();
}
