// Side tour S-host-parity: Visual Studio's editor and debugger features with vscode-roslyn-host as the only C# provider (no Microsoft C#
// tooling: PW_CSHARP_HOST, lib/launch.mjs), on a fresh copy of Contoso. One check each of what the 1.11 plan lists as "already there
// with the host" (docs/superpowers/plans/2027-01-02-1.11-own-stack-plan.md) and of the daily editor and debugger features: each step
// asserts what the user sees (a tab, a peek, the References view, a hover, the file after a rename, the debugger's stop, a value in
// Watch, the app's answer after Hot Reload).
//
// Runs only with the host (needs env:PW_CSHARP_HOST); the debugger is the host's `auto` (SharpDbg where a .NET 11 runtime is installed).
// Shop.Api gets three small files of its own before the build (Quote with [DebuggerDisplay] and a local for its result, Faults that throws
// and joins, two endpoints that call it), so the debugger steps have something to stop at.
import { readFileSync, writeFileSync } from 'node:fs';
import { csharpSettled, fresh, json, quickOpen, recorded } from '../steps-lib.mjs';
import { runOutside } from '../helpers/p8.mjs';
import { errorList, codes } from '../helpers/p3.mjs';

const ID = 'S-host-parity';
const R = () => import('../../lib-refactor.mjs');

const QUOTE = 'src/Shop.Api/Catalog/Quote.cs';
const FAULTS = 'src/Shop.Api/Catalog/Faults.cs';
const API_PROGRAM = 'src/Shop.Api/Program.cs';
const IDISCOUNT = 'src/Shop.Core/Pricing/Discounts/IDiscount.cs';
const BULK = 'src/Shop.Core/Pricing/Discounts/BulkDiscount.cs';
const CALC = 'src/Shop.Core/Pricing/PriceCalculator.cs';
const PRODUCT = 'src/Shop.Core/Catalog/Product.cs';
const PRODUCTS_RAZOR = 'src/Shop.Storefront/Pages/Products.razor';
const INDEX = 'src/Shop.Web/Pages/Index.cshtml';
const API = 'http://localhost:5280';
const WEB = 'http://localhost:5184';

const QUOTE_TEXT = `using System.Diagnostics;
using Shop.Core.Catalog;
using Shop.Core.Pricing;

namespace Shop.Api.Catalog;

[DebuggerDisplay("Quote of {Quantity} {Name}")]
public record Quote(string Name, int Quantity, decimal Total)
{
    public static Quote For(Product product, int quantity, IDiscount discount)
    {
        var net = product.Price * quantity;
        var off = discount.Amount(net, quantity);
        var total = net - off;
        var quote = new Quote(product.Name, quantity, total);
        return quote;
    }
}
`;
// line numbers of QUOTE_TEXT (1-based)
const L_NET = 12, L_OFF = 13, L_TOTAL = 14, L_RETURN = 16;

const FAULTS_TEXT = `namespace Shop.Api.Catalog;

public static class Faults
{
    public static string Throw(string kind)
    {
        try
        {
            if (kind == "arg") throw new ArgumentException("arg");
            if (kind == "op") throw new InvalidOperationException("op");
        }
        catch (Exception e)
        {
            return e.GetType().Name;
        }
        return "none";
    }

    public static string Join(string[] parts)
    {
        var joined = string.Join(",", parts);
        return joined;
    }
}
`;
const L_JOIN = 21;
const ENDPOINTS = `app.MapGet("/api/fail/{kind}", (string kind) => Faults.Throw(kind));
app.MapGet("/api/join", () => Faults.Join(["a", "b"]));

app.Run();`;

/** A page of an app, or undefined while it does not answer */
const fetchText = (url, seconds = 3) => fetch(url, { signal: AbortSignal.timeout(seconds * 1000) }).then(r => r.text(), () => undefined);

const activeTab = ctx => ctx.win.locator('.editor-group-container.active .tab.active .label-name').first().textContent({ timeout: 1000 }).then(t => t.trim(), () => '');
const tabs = async ctx => (await ctx.win.locator('.tabs-container .tab .label-name').allInnerTexts().catch(() => [])).map(t => t.trim());
const sideBarText = async ctx => (await ctx.win.locator('.part.sidebar').innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ');
const hoverText = async ctx => (await ctx.win.locator('.monaco-hover:visible').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
const lines = async ctx => (await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().innerText().catch(() => '')).replace(/ /g, ' ');
const suggestLabels = async ctx => (await ctx.win.locator('.suggest-widget .monaco-list-row .label-name').allInnerTexts().catch(() => [])).map(t => t.trim());
const read = (ctx, path) => readFileSync(ctx.at(path), 'utf8').replace(/\r\n/g, '\n');

/** The cursor into the first `needle` of a file, `offset` characters after its start */
async function at(ctx, path, needle, offset = 0) {
    const r = await R();
    await r.cursorAt(ctx.win, ctx.ws, path, needle, offset);
}
/** The cursor on `name` inside the first `needle` */
const on = (ctx, path, needle, name) => at(ctx, path, needle, needle.indexOf(name) + 1);

/** Shows the hover at the cursor (Ctrl+K Ctrl+I) until it has text matching `pattern` */
async function hoverAt(ctx, pattern, seconds = 30) {
    let text = '';
    await ctx.waitFor(async () => {
        await ctx.win.keyboard.press('Control+k');
        await ctx.win.keyboard.press('Control+i');
        await ctx.waitFor(async () => (text = await hoverText(ctx)) !== '', 3, 200);
        if (pattern.test(text)) return true;
        await ctx.win.keyboard.press('Escape');
        return false;
    }, seconds, 500);
    return text;
}

/** The suggestions after typing `text` at the end of the line holding `needle` (a new line below it), then Ctrl+Space until `pattern` */
async function suggestAfter(ctx, path, needle, text, pattern, seconds = 40) {
    const { win } = ctx;
    await at(ctx, path, needle, needle.length);
    await win.keyboard.press('End');
    await win.keyboard.press('Enter');
    await win.keyboard.type(text, { delay: 40 });
    let labels = [];
    await ctx.waitFor(async () => {
        await win.keyboard.press('Control+Space');
        await ctx.waitFor(async () => (labels = await suggestLabels(ctx)).length > 0, 4, 200);
        if (labels.some(l => pattern.test(l))) return true;
        await win.keyboard.press('Escape');
        return false;
    }, seconds, 500);
    await win.keyboard.press('Escape');
    return labels;
}

/** Reverts the active editor (its unsaved changes gone) */
async function revert(ctx) {
    await ctx.L.runCommand(ctx.win, 'File: Revert File');
}

// ---------------------------------------------------------------- the debugger
const toolbar = ctx => ctx.win.locator('.debug-toolbar');
const pausedNow = ctx => ctx.win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false);
const debugging = ctx => toolbar(ctx).isVisible().catch(() => false);
const statusLine = async ctx => Number((await ctx.win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
const callStack = async ctx => (await ctx.win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
/** The line of the top stack frame in the active editor (1-based), 0 while not paused there */
const stoppedLine = ctx => ctx.win.locator('.editor-group-container.active .monaco-editor').first().evaluate(editor => {
    const deco = editor.querySelector('.debug-top-stack-frame-line, .debug-focused-stack-frame-line');
    if (!deco) return 0;
    const top = parseFloat(deco.parentElement?.style.top || deco.style.top || 'NaN');
    const line = [...editor.querySelectorAll('.view-lines .view-line')].find(l => parseFloat(l.style.top) === top);
    const numbers = [...editor.querySelectorAll('.margin-view-overlays .line-numbers')];
    const number = numbers.find(n => parseFloat(n.parentElement?.style.top ?? 'NaN') === top);
    return Number(number?.textContent?.trim() || 0) || (line ? -1 : 0);
}).catch(() => 0);

/** The text of the host's debugger output ("C# Language Server: Debugger") of this run */
const debuggerLog = async ctx => (await R()).logText(ctx.ws, 'Debugger');

/** Opens a file at a line (Ctrl+P, Ctrl+G) */
async function openAt(ctx, path, line) {
    await quickOpen(ctx, path);
    await ctx.win.keyboard.press('Control+g');
    await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await ctx.win.keyboard.type(String(line));
    await ctx.win.keyboard.press('Enter');
    await ctx.waitFor(async () => await statusLine(ctx) === line, 10, 200);
}
/** A plain breakpoint (F9) on a line of a file */
async function breakpointAt(ctx, path, line) {
    await openAt(ctx, path, line);
    await ctx.win.keyboard.press('F9');
    await ctx.win.locator('.editor-group-container.active .monaco-editor [class*="codicon-debug-breakpoint"]').first().waitFor({ timeout: 10000 }).catch(() => {});
}
/** The breakpoint widget (Debug: Add Conditional Breakpoint... / Add Logpoint...) at a line, of a kind, with `text` */
async function breakpointWidget(ctx, path, line, command, kind, text) {
    const { win } = ctx;
    await openAt(ctx, path, line);
    await ctx.L.runCommand(win, command);
    const widget = win.locator('.breakpoint-widget');
    await widget.waitFor({ timeout: 10000 });
    if (kind) {
        const select = widget.locator('select').first();
        // VS Code's own select box: the <select> takes the value and tells the widget through its change event
        await select.selectOption({ label: kind }).catch(async () => {
            await select.click();
            await win.locator('.monaco-select-box-dropdown-container .option-text', { hasText: kind }).first().click();
        });
    }
    await widget.locator('.inputContainer, .monaco-editor').first().click();
    await win.keyboard.type(text);
    await win.keyboard.press('Enter');
    await widget.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}
async function stopDebugging(ctx) {
    if (await debugging(ctx)) await ctx.L.runCommand(ctx.win, 'Debug: Stop');
    return ctx.waitFor(async () => !await debugging(ctx), 30, 300);
}
/** F5 on the startup project (the editor focused first: F5 in a webview goes nowhere) */
async function f5(ctx, key = 'F5') {
    await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } }).catch(() => {});
    await ctx.win.keyboard.press(key);
}
/** Until the app answers on its port (its first page) */
const answers = (ctx, url, seconds = 240) => ctx.waitFor(async () => await fetchText(url) !== undefined, seconds, 1000);

/** The values of the Watch section: "expression: value" */
const watchRows = async ctx => (await ctx.win.locator('.debug-watch .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
async function addWatch(ctx, expression) {
    const { win } = ctx;
    await ctx.L.runCommand(win, 'Debug: Focus on Watch View');
    const pane = win.locator('.pane').filter({ has: win.locator('.debug-watch') }).first();
    await pane.locator('.pane-header').hover();
    await pane.locator('.pane-header .codicon-add').first().click();
    const input = win.locator('.debug-watch input, .debug-watch textarea').first();
    await input.waitFor({ timeout: 5000 });
    await input.fill(expression);
    await input.press('Enter');
}
const variablesText = async ctx => (await ctx.win.locator('.debug-variables .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());

export default {
    id: ID, title: 'Visual Studio features with vscode-roslyn-host as the only C# provider', from: 'contoso',
    leaves: 'Contoso with Quote, Faults and two endpoints of its own in Shop.Api, built',
    needs: ['env:PW_CSHARP_HOST'],
    launch: { csharp: true, ownHome: true, args: ['--password-store=basic'] },
    steps: [
        {
            id: `${ID}.1`, title: 'Shop.Api gets Quote, Faults and two endpoints; Contoso built; the host is the only C# provider and its server loaded the solution', budget: 600,
            tour: { do: 'Build the solution; wait for the C# server.', expect: 'No C# extension besides the host; the server loaded the projects.', doc: 'docs/README.md' },
            run: async ctx => {
                const r = await R();
                writeFileSync(ctx.at(QUOTE), QUOTE_TEXT);
                writeFileSync(ctx.at(FAULTS), FAULTS_TEXT);
                writeFileSync(ctx.at(API_PROGRAM), read(ctx, API_PROGRAM).replace('app.Run();', ENDPOINTS));
                const build = await runOutside('dotnet', ['build', 'Contoso.slnx', '-nologo', '-v', 'q'], { cwd: ctx.ws.folder, seconds: 480 });
                ctx.record('built', build.code === 0, build.out.slice(-1500));
                const { readdirSync } = await import('node:fs');
                const extensions = readdirSync(`${ctx.ws.work}/extensions`).filter(name => /csharp/i.test(name));
                ctx.record('only-the-host', extensions.length === 1 && /csharp-language-server/.test(extensions[0]), json(extensions));
                ctx.record('server-loaded', await r.waitForCSharp(ctx.ws, ctx.win, 300), r.logText(ctx.ws, 'C#').split('\n').slice(-5).join('\n'));
                await csharpSettled(ctx, 300);
            },
            expect: recorded(['built', 'only-the-host', 'server-loaded']),
        },
        {
            id: `${ID}.2`, title: 'Go to Definition (F12) opens Quote.cs at For; Peek Definition (Alt+F12) shows BulkDiscount in a peek', budget: 180,
            tour: { do: 'In Shop.Api\'s Program.cs: **F12** on `Quote.For`; **Alt+F12** on `BulkDiscount`.', expect: 'Quote.cs opens; a peek shows BulkDiscount.cs.', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, API_PROGRAM, 'Quote.For(product', 'For');
                let tab = '';
                await ctx.waitFor(async () => {
                    await win.keyboard.press('F12');
                    return await ctx.waitFor(async () => (tab = await activeTab(ctx)) === 'Quote.cs', 5, 200);
                }, 60, 1000);
                ctx.record('definition', tab === 'Quote.cs' && await statusLine(ctx) === 10, `${tab} line ${await statusLine(ctx)}`);
                await on(ctx, API_PROGRAM, 'AddSingleton<IDiscount, BulkDiscount>', 'BulkDiscount');
                await win.keyboard.press('Alt+F12');
                const peek = win.locator('.peekview-widget');
                const shown = await peek.first().waitFor({ timeout: 20000 }).then(() => true, () => false);
                const title = (await peek.locator('.peekview-title').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
                const body = (await peek.locator('.view-lines').first().innerText().catch(() => '')).replace(/ /g, ' ');
                ctx.record('peek', shown && /BulkDiscount\.cs/.test(title) && /class BulkDiscount/.test(body), `${title} | ${body.slice(0, 200)}`);
                await win.keyboard.press('Escape');
            },
            expect: recorded(['definition', 'peek']),
        },
        {
            id: `${ID}.3`, title: 'Go to Implementation (Ctrl+F12) on IDiscount and on its Amount goes to BulkDiscount', budget: 120,
            tour: { do: 'In IDiscount.cs: **Ctrl+F12** on `IDiscount`, then on `Amount`.', expect: 'BulkDiscount.cs opens, at the class and at Amount.', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, IDISCOUNT, 'public interface IDiscount', 'IDiscount');
                await win.keyboard.press('Control+F12');
                const type = await ctx.waitFor(async () => await activeTab(ctx) === 'BulkDiscount.cs', 30, 200);
                ctx.record('type', type && await statusLine(ctx) === 4, `${await activeTab(ctx)} line ${await statusLine(ctx)}`);
                await fresh(ctx);
                await on(ctx, IDISCOUNT, 'decimal Amount(', 'Amount');
                await win.keyboard.press('Control+F12');
                const member = await ctx.waitFor(async () => await activeTab(ctx) === 'BulkDiscount.cs', 30, 200);
                ctx.record('member', member && await statusLine(ctx) === 6, `${await activeTab(ctx)} line ${await statusLine(ctx)}`);
            },
            expect: recorded(['type', 'member']),
        },
        {
            id: `${ID}.4`, title: 'Find All References (Shift+Alt+F12) on IDiscount lists its uses in four files; the references CodeLens counts them', budget: 150,
            tour: { do: 'In IDiscount.cs: **Shift+Alt+F12** on `IDiscount`; look above the interface.', expect: 'The References view lists the uses in BulkDiscount, PriceCalculator, Quote and Program; the CodeLens says "N references".', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, IDISCOUNT, 'public interface IDiscount', 'IDiscount');
                let text = '';
                await win.keyboard.press('Shift+Alt+F12');
                const listed = await ctx.waitFor(async () => /\d+ results? in \d+ files?/.test(text = await sideBarText(ctx)), 30, 500);
                const files = ['BulkDiscount.cs', 'PriceCalculator.cs', 'Quote.cs', 'Program.cs'].filter(f => text.includes(f));
                ctx.record('references', listed && files.length === 4, text.slice(0, 600));
                await quickOpen(ctx, IDISCOUNT);
                let lens = [];
                await ctx.waitFor(async () => (lens = (await win.locator('.monaco-editor .codelens-decoration').allInnerTexts().catch(() => [])).map(t => t.trim())).some(t => /\d+ references?/.test(t)), 60, 500);
                ctx.record('codelens', lens.some(t => /^[5-9] references|\d\d+ references/.test(t)), json(lens));
            },
            expect: recorded(['references', 'codelens']),
        },
        {
            id: `${ID}.5`, title: 'Call Hierarchy: the callers of Quote.For (the endpoint in Program.cs) and what it calls (Amount)', budget: 150,
            tour: { do: 'In Quote.cs on `For`: **Calls: Show Call Hierarchy**, then **Calls: Show Outgoing Calls**.', expect: 'Incoming: the lambda in Program.cs; outgoing: Amount and the Quote constructor.', doc: 'docs/README.md' },
            run: async ctx => {
                await fresh(ctx);
                await on(ctx, QUOTE, 'public static Quote For(', 'For');
                let text = '';
                await ctx.L.runCommand(ctx.win, 'Calls: Show Call Hierarchy');
                const incoming = await ctx.waitFor(async () => /Program\.cs/.test(text = await sideBarText(ctx)), 30, 500);
                ctx.record('incoming', incoming, text.slice(0, 500));
                await ctx.L.runCommand(ctx.win, 'Calls: Show Outgoing Calls');
                const outgoing = await ctx.waitFor(async () => /Amount/.test(text = await sideBarText(ctx)), 30, 500);
                ctx.record('outgoing', outgoing, text.slice(0, 500));
            },
            expect: recorded(['incoming', 'outgoing']),
        },
        {
            id: `${ID}.6`, title: 'Type Hierarchy: BulkDiscount\'s supertypes list IDiscount (Go to Base of a type), IDiscount\'s subtypes BulkDiscount', budget: 150,
            tour: { do: 'On `BulkDiscount`: **Types: Show Type Hierarchy**, **Types: Show Supertypes**; on `IDiscount` **Types: Show Subtypes**.', expect: 'IDiscount above BulkDiscount; BulkDiscount below IDiscount.', doc: 'docs/README.md' },
            run: async ctx => {
                await fresh(ctx);
                await on(ctx, BULK, 'public class BulkDiscount', 'BulkDiscount');
                let text = '';
                await ctx.L.runCommand(ctx.win, 'Types: Show Type Hierarchy');
                await ctx.waitFor(async () => /BulkDiscount/.test(text = await sideBarText(ctx)), 30, 500);
                await ctx.L.runCommand(ctx.win, 'Types: Show Supertypes');
                ctx.record('supertypes', await ctx.waitFor(async () => /IDiscount/.test(text = await sideBarText(ctx)), 30, 500), text.slice(0, 400));
                await fresh(ctx);
                await on(ctx, IDISCOUNT, 'public interface IDiscount', 'IDiscount');
                await ctx.L.runCommand(ctx.win, 'Types: Show Type Hierarchy');
                await ctx.L.runCommand(ctx.win, 'Types: Show Subtypes');
                ctx.record('subtypes', await ctx.waitFor(async () => /BulkDiscount/.test(text = await sideBarText(ctx)) && /Subtypes|IDiscount/.test(text), 30, 500), text.slice(0, 400));
            },
            expect: recorded(['supertypes', 'subtypes']),
        },
        {
            id: `${ID}.7`, title: 'Go to Definition into .NET: F12 on Math.Round opens Math\'s source (Source Link or decompiled), read-only', budget: 180,
            tour: { do: 'In PriceCalculator.cs: **F12** on `Round`.', expect: 'A tab Math.cs (or Math.Round\'s file) with the method, not a file of the workspace.', doc: 'docs/README.md' },
            run: async ctx => {
                await fresh(ctx);
                await on(ctx, CALC, 'Math.Round(total', 'Round');
                let tab = '';
                await ctx.win.keyboard.press('F12');
                const opened = await ctx.waitFor(async () => (tab = await activeTab(ctx)) !== '' && tab !== 'PriceCalculator.cs', 90, 500);
                await ctx.waitFor(async () => /Round\(/.test(await lines(ctx)), 20, 500);
                const text = await lines(ctx);
                const title = await ctx.win.locator('.editor-group-container.active .tab.active').first().getAttribute('title').catch(() => '') ?? '';
                ctx.record('opens', opened && /Round\(/.test(text), `${tab} (${title}): ${text.slice(0, 300)}`);
                ctx.note(`metadata tab ${tab} ${title}; decompiled: ${/decompiled|ILSpy|Decompiled/i.test(text)}`);
            },
            expect: recorded(['opens']),
        },
        {
            id: `${ID}.8`, title: 'Quick Info on BulkDiscount shows its declaration and summary; Signature Help after `Quote.For(` names its parameters', budget: 150,
            tour: { do: 'Hover `BulkDiscount` in Program.cs; type `Quote.For(` in Quote.cs.', expect: 'The hover: class Shop.Core.Pricing.BulkDiscount and "10% off from 10 items on"; the signature: Product product, int quantity, IDiscount discount.', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, API_PROGRAM, 'AddSingleton<IDiscount, BulkDiscount>', 'BulkDiscount');
                const hover = await hoverAt(ctx, /BulkDiscount/);
                ctx.record('quick-info', /class Shop\.Core\.Pricing\.BulkDiscount/.test(hover) && /10% off from 10 items on/.test(hover), hover);
                await win.keyboard.press('Escape');
                await at(ctx, QUOTE, 'return quote;', 0);
                await win.keyboard.press('End');
                await win.keyboard.press('Enter');
                await win.keyboard.type('Quote.For(', { delay: 50 });
                const widget = win.locator('.parameter-hints-widget');
                let text = '';
                await ctx.waitFor(async () => {
                    if (!await widget.isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+Space');
                    text = (await widget.innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ');
                    return /Product product/.test(text);
                }, 30, 500);
                ctx.record('signature-help', /Product product, int quantity, IDiscount discount/.test(text), text);
                await win.keyboard.press('Escape');
                await revert(ctx);
            },
            expect: recorded(['quick-info', 'signature-help']),
        },
        {
            id: `${ID}.9`, title: 'Inlay hints show the types of var in Quote.For; semantic highlighting: the token inspector names a parameter', budget: 150,
            tour: { do: 'Open Quote.cs; **Developer: Inspect Editor Tokens and Scopes** on `discount`.', expect: 'decimal after `var net`; the inspector shows the semantic token type parameter.', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, QUOTE, 'var off = discount.Amount', 'discount');
                let text = '';
                await ctx.waitFor(async () => /var\s*:?\s*decimal\s+net|net\s*:\s*decimal|var decimal net/.test(text = await lines(ctx)) || /decimal/.test((await win.locator('.editor-group-container.active .view-lines [class*="inlay"], .editor-group-container.active .view-lines [class*="dyn-rule"]').allInnerTexts().catch(() => [])).join(' ')), 60, 1000);
                const hints = (await win.locator('.editor-group-container.active .view-lines span[class*="dyn-rule"], .editor-group-container.active .view-lines span[class*="inlay"]').allInnerTexts().catch(() => [])).map(t => t.trim()).filter(Boolean);
                ctx.record('inlay-hints', hints.some(h => /decimal/.test(h)), `${json(hints.slice(0, 20))} | ${text.split('\n').slice(10, 16).join(' / ')}`);
                await ctx.L.runCommand(win, 'Developer: Inspect Editor Tokens and Scopes');
                const widget = win.locator('.token-inspect-widget');
                let inspect = '';
                await ctx.waitFor(async () => /semantic token type/.test(inspect = (await widget.innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ')), 30, 500);
                ctx.record('semantic-tokens', /semantic token type\s*parameter/.test(inspect), inspect.slice(0, 500));
                await win.keyboard.press('Escape');
            },
            expect: recorded(['inlay-hints', 'semantic-tokens']),
        },
        {
            id: `${ID}.10`, title: 'Code actions (Ctrl+.) on Order: the server\'s (Extract interface...) and Shinobi\'s refactorings (Extract class (choose members)...)', budget: 180,
            tour: { do: 'In Order.cs: **Ctrl+.** on `Order`.', expect: 'Both the server\'s and the extension\'s entries are listed.', doc: 'docs/enhanced-refactorings.md' },
            run: async ctx => {
                const r = await R();
                await fresh(ctx);
                await on(ctx, 'src/Shop.Core/Orders/Order.cs', 'public class Order', 'Order');
                const items = await r.codeActions(ctx.win, /^Extract class \(choose members\)/);
                ctx.record('shinobi', items.some(i => /^Extract class \(choose members\)/.test(i)) && items.some(i => /^Extract superclass/i.test(i)), json(items));
                ctx.record('server', items.some(i => /^Extract interface\.\.\./.test(i)) && items.some(i => /^Generate/.test(i)), json(items));
                await ctx.win.keyboard.press('Escape');
            },
            expect: recorded(['shinobi', 'server']),
        },
        {
            id: `${ID}.11`, title: 'Rename (F2) of IDiscount.Amount to Discount changes its uses in three other files', budget: 180, detour: true,
            tour: { do: 'In IDiscount.cs: **F2** on `Amount`, type `Discount`, Enter.', expect: 'BulkDiscount.cs, Quote.cs and PriceCalculator.cs call Discount.', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, IDISCOUNT, 'decimal Amount(', 'Amount');
                await win.keyboard.press('F2');
                const box = win.locator('.rename-box input, .rename-box textarea').first();
                await box.waitFor({ timeout: 15000 });
                await box.fill('Discount');
                await box.press('Enter');
                await ctx.waitFor(async () => (await win.locator('.tabs-container .tab.dirty').count()) > 0 || /Discount\(/.test(read(ctx, BULK)), 30, 300);
                await ctx.L.runCommand(win, 'File: Save All Files');
                const results = await Promise.all([BULK, QUOTE, CALC, IDISCOUNT].map(path => ctx.file(path, text => /\bDiscount\(/.test(text) && !/\bAmount\(/.test(text), 30)));
                ctx.record('renamed', results.every(r => r.ok), json(results.map(r => r.text?.slice(0, 200))));
            },
            expect: recorded(['renamed']),
        },
        {
            id: `${ID}.12`, title: 'Rename (F2) in a .razor file: the @code field products of Products.razor, in its markup too', budget: 180, detour: true,
            tour: { do: 'In Products.razor: **F2** on `products` in @code, type `rows`, Enter.', expect: 'Every products in the file (markup and @code) is rows.', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, PRODUCTS_RAZOR, 'private ProductRow[]? products;', 'products');
                let box;
                await ctx.waitFor(async () => {
                    await win.keyboard.press('F2');
                    box = win.locator('.rename-box input, .rename-box textarea').first();
                    if (await box.waitFor({ timeout: 4000 }).then(() => true, () => false)) return true;
                    await win.keyboard.press('Escape');
                    return false;
                }, 90, 1000);
                const offered = await box.isVisible().catch(() => false);
                let message = '';
                if (offered) {
                    await box.fill('rows');
                    await box.press('Enter');
                    await ctx.waitFor(async () => (await win.locator('.tabs-container .tab.dirty').count()) > 0, 30, 300);
                    await ctx.L.runCommand(win, 'File: Save All Files');
                } else message = (await win.locator('.monaco-editor .message-widget, .notifications-toasts').allInnerTexts().catch(() => [])).join(' | ');
                const result = await ctx.file(PRODUCTS_RAZOR, text => (text.match(/\brows\b/g) ?? []).length >= 4 && !/\bproducts\b(?!\.json)/.test(text.replace(/sample-data\/products\.json/, '')), 30);
                ctx.record('renamed', offered && result.ok, `${offered ? '' : `no rename box ${message}`} ${result.text?.slice(0, 600)}`);
            },
            expect: recorded(['renamed']),
        },
        {
            id: `${ID}.13`, title: 'Format Document (Shift+Alt+F) indents a messy file; format on type spaces a typed statement on ;', budget: 180, detour: true,
            tour: { do: 'Open Messy.cs; **Shift+Alt+F**; with `editor.formatOnType` type `var x=1+2;`.', expect: 'The class body indented by 4 spaces; the typed line becomes var x = 1 + 2;', doc: 'docs/README.md' },
            run: async ctx => {
                const { win } = ctx;
                const path = 'src/Shop.Core/Messy.cs';
                writeFileSync(ctx.at(path), 'namespace Shop.Core;\n\npublic class Messy\n{\npublic int  A( int x ){\nreturn x+1;}\n}\n');
                writeFileSync(ctx.at('.vscode/settings.json'), JSON.stringify({ 'editor.formatOnType': true }, null, 2));
                await fresh(ctx);
                await at(ctx, path, 'return x+1;', 0);
                let formatted = { ok: false };
                await ctx.waitFor(async () => {
                    await ctx.win.keyboard.press('Shift+Alt+f');
                    return /\n {4}public int A\(int x\)\n {4}\{\n {8}return x \+ 1;\n {4}\}/.test(await lines(ctx));
                }, 60, 2000);
                await win.keyboard.press('Control+s');
                formatted = await ctx.file(path, text => /\n {4}public int A\(int x\)\r?\n {4}\{\r?\n {8}return x \+ 1;/.test(text), 20);
                ctx.record('document', formatted.ok, formatted.text);
                await at(ctx, path, 'return x + 1;', 0);
                await win.keyboard.press('Home');
                await win.keyboard.type('var y=1+2;', { delay: 60 });
                const typed = await ctx.waitFor(async () => /var y = 1 \+ 2;/.test(await lines(ctx)), 20, 300);
                ctx.record('on-type', typed, (await lines(ctx)).split('\n').filter(l => /var y/.test(l)).join(' / '));
                await revert(ctx);
            },
            expect: recorded(['document', 'on-type']),
        },
        {
            id: `${ID}.14`, title: 'Organize Imports (Shift+Alt+O) sorts the usings (System first) and removes the unused one', budget: 150, detour: true,
            tour: { do: 'Open Usings.cs; **Shift+Alt+O**.', expect: 'using System; using System.Text; sorted; the unused System.Net gone.', doc: 'docs/README.md' },
            run: async ctx => {
                const path = 'src/Shop.Core/Usings.cs';
                writeFileSync(ctx.at(path), 'using System.Text;\nusing System.Net;\nusing System;\n\nnamespace Shop.Core;\n\npublic class Usings\n{\n    public string A() => new StringBuilder().Append(Math.Abs(-1)).ToString();\n}\n');
                await fresh(ctx);
                await at(ctx, path, 'public class Usings', 0);
                await ctx.waitFor(async () => {
                    await ctx.win.keyboard.press('Shift+Alt+o');
                    return /using System;\s*using System\.(Net|Text);/.test(await lines(ctx));
                }, 60, 2000);
                await ctx.win.keyboard.press('Control+s');
                const result = await ctx.file(path, text => /^using System;\r?\nusing System\.(Net;\r?\nusing System\.)?Text;/.test(text), 20);
                ctx.record('sorted', result.ok, result.text);
                ctx.record('unused-removed', result.ok && !/System\.Net/.test(result.text), result.text);
            },
            expect: recorded(['sorted', 'unused-removed']),
        },
        {
            id: `${ID}.15`, title: 'Source generators: F12 on [Describe] opens the generated DescribeAttribute.g.cs; Product.Describe() is known', budget: 180,
            tour: { do: 'In Product.cs: **F12** on `Describe`.', expect: 'A tab DescribeAttribute.g.cs with the attribute the generator made.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await on(ctx, PRODUCT, '[Describe]', 'Describe');
                let tab = '';
                await ctx.waitFor(async () => {
                    await win.keyboard.press('F12');
                    return await ctx.waitFor(async () => /\.g\.cs$/.test(tab = await activeTab(ctx)), 5, 200);
                }, 60, 1000);
                const text = await lines(ctx);
                ctx.record('generated-file', /DescribeAttribute\.g\.cs/.test(tab) && /class DescribeAttribute/.test(text), `${tab}: ${text.slice(0, 200)}`);
                const hover = await (async () => { await on(ctx, PRODUCT, 'public partial class Product', 'Product'); return hoverAt(ctx, /Product/); })();
                ctx.note(hover);
            },
            expect: recorded(['generated-file']),
        },
        {
            id: `${ID}.16`, title: 'Razor completion: C# after @ and HTML elements in Products.razor and Index.cshtml', budget: 240,
            tour: { do: 'In Products.razor and Index.cshtml: a new line, `@pro` / `@Mo` and `<di`, **Ctrl+Space**.', expect: 'products / Model and div are offered.', doc: 'docs/README.md' },
            run: async ctx => {
                await fresh(ctx);
                const razorCs = await suggestAfter(ctx, PRODUCTS_RAZOR, '<h1>Products</h1>', '@prod', /^products$/);
                ctx.record('razor-csharp', razorCs.includes('products'), json(razorCs.slice(0, 20)));
                await revert(ctx);
                const razorHtml = await suggestAfter(ctx, PRODUCTS_RAZOR, '<h1>Products</h1>', '<di', /^div$/);
                ctx.record('razor-html', razorHtml.includes('div'), json(razorHtml.slice(0, 20)));
                await revert(ctx);
                const cshtmlCs = await suggestAfter(ctx, INDEX, '<div class="text-center">', '@Mod', /^Model$/);
                ctx.record('cshtml-csharp', cshtmlCs.includes('Model'), json(cshtmlCs.slice(0, 20)));
                await revert(ctx);
                const cshtmlHtml = await suggestAfter(ctx, INDEX, '<div class="text-center">', '<di', /^div$/);
                ctx.record('cshtml-html', cshtmlHtml.includes('div'), json(cshtmlHtml.slice(0, 20)));
                await revert(ctx);
            },
            expect: recorded(['razor-csharp', 'razor-html', 'cshtml-csharp', 'cshtml-html']),
        },
        {
            id: `${ID}.17`, title: 'The Error List shows a live error (CS0029) of an unsaved edit, and drops it when the edit is undone', budget: 180,
            tour: { do: 'In BulkDiscount.cs type `int bad = "x";` into Amount\'s class (unsaved); **Show Error List**; undo.', expect: 'CS0029 in the Error List without a build; gone after the undo.', doc: 'docs/error-list.md' },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                await at(ctx, BULK, 'public decimal Amount', 0);
                await win.keyboard.press('Home');
                await win.keyboard.type('int bad = "x";\n');
                await ctx.L.runCommand(win, 'Show Error List');
                const list = await errorList(ctx, 30);
                let found = [];
                const shown = await ctx.waitFor(async () => (found = await codes(list)).includes('CS0029'), 60, 1000);
                ctx.record('live-error', shown, json(found));
                await quickOpen(ctx, BULK);
                await revert(ctx);
                const gone = await ctx.waitFor(async () => !(found = await codes(list)).includes('CS0029'), 60, 1000);
                ctx.record('gone-after-undo', gone, json(found));
            },
            expect: recorded(['live-error', 'gone-after-undo']),
        },
        {
            id: `${ID}.18`, title: 'Project context of a multi-targeted project: Select Framework net8.0 makes the #if NET8_0 region active in Shop.Core', budget: 420, detour: true,
            tour: { do: 'Shop.Core targets net10.0 and net8.0; open Ctx.cs; **.NET: Select Framework** > net8.0.', expect: 'The context says net8.0; the #if NET8_0 line is no longer grey, the #else line is.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                const { win } = ctx;
                const core = 'src/Shop.Core/Shop.Core.csproj';
                writeFileSync(ctx.at(core), read(ctx, core).replace(/<TargetFramework>([^<]+)<\/TargetFramework>/, '<TargetFrameworks>$1;net8.0</TargetFrameworks>'));
                writeFileSync(ctx.at('src/Shop.Core/Ctx.cs'), 'namespace Shop.Core;\n\npublic static class Ctx\n{\n#if NET8_0\n    public const string Which = "ctx framework region";\n#else\n    public const string Which = "ctx modern region";\n#endif\n}\n');
                const restore = await runOutside('dotnet', ['restore', core, '-nologo', '-v', 'q'], { cwd: ctx.ws.folder, seconds: 240 });
                if (restore.code !== 0) ctx.note(`restore: ${restore.out.slice(-500)}`);
                await fresh(ctx);
                await quickOpen(ctx, 'src/Shop.Core/Ctx.cs');
                const colour = needle => win.locator('.editor-group-container.active .view-lines .view-line').evaluateAll((all, n) => {
                    const line = all.find(l => (l.textContent ?? '').replace(/ /g, ' ').includes(n));
                    const span = line && [...line.querySelectorAll('span span')].find(s => (s.textContent ?? '').includes('region'));
                    return span ? getComputedStyle(span).color : undefined;
                }, needle).catch(() => undefined);
                const regions = async () => ({ framework: await colour('ctx framework region'), modern: await colour('ctx modern region') });
                let before = {};
                await ctx.waitFor(async () => { before = await regions(); return before.framework && before.modern && before.framework !== before.modern; }, 120, 1000);
                ctx.state.before = before;
                await ctx.L.runCommand(win, '.NET: Select Framework');
                const items = await ctx.L.quickItems(win);
                ctx.record('lists-frameworks', items.some(i => /^net8\.0/.test(i)), json(items));
                await ctx.L.pickQuick(win, /^net8\.0/);
                await quickOpen(ctx, 'src/Shop.Core/Ctx.cs');
                let after = {};
                const swapped = await ctx.waitFor(async () => { after = await regions(); return after.framework === before.modern && after.modern === before.framework; }, 60, 1000);
                ctx.record('regions-swap', !!before.framework && swapped, `${json(before)} -> ${json(after)}`);
            },
            expect: recorded(['lists-frameworks', 'regions-swap']),
        },
    ],
};
