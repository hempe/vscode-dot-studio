// Chapter 9, Refactorings, on Contoso with the C# extension: Code Cleanup from the Solution Explorer and the refactorings of the editor's
// Ctrl+. menu (docs/enhanced-refactorings.md) through their forms: Change Signature, Extract Class, Extract Superclass, Extract Interface,
// Pull Members Up, Move Type to Namespace, Extract Members to Partial Class, Push Members Down, Use Base Type, Convert Abstract Class to
// Interface. Each GIF of capture.sh's chapter 9 scenes is the `capture` of the step that applies the refactoring (1.9 plan, section 4;
// CM4): code-cleanup.gif (9.3), change-signature.gif (9.5), extract-class.gif (9.7), extract-superclass.gif (9.9),
// extract-interface.gif (9.11), pull-members-up.gif (9.13), move-type-to-namespace.gif (9.15), extract-partial.gif (9.17),
// push-members-down.gif (9.19), use-base-type.gif (9.21), convert-abstract-class.gif (9.23) and the site's refactor.gif (9.25).
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). The checks of chapter 9 run on
// src/__fixtures__/refactorings (Zoo.*); the images show Contoso, so these steps are written on Contoso (the plan's "near" cost). Each
// GIF has a setup step before it (the sample's C# files as in the repository, the scene's own version of a file written, the file open
// with the cursor on the name: the GIF's first frame); the GIF step is a detour, so what the refactoring changed is gone after it, and
// the last step puts the sample's C# files back. A HOME of its own (`ownHome`): the C# server's restore never reads the user's
// NuGet.Config.
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { collapseAll, csharpSettled, editorText, fresh, json, openToSrc, quickOpen } from '../steps-lib.mjs';

/** lib-refactor.mjs (Ctrl+. and the forms), loaded when a step runs: a chapter imports no lib at the top level (list-ids.mjs) */
const R = () => import('../../lib-refactor.mjs');

const ORDER = 'src/Shop.Core/Orders/Order.cs';
const CALCULATOR = 'src/Shop.Core/Pricing/PriceCalculator.cs';
const BULK = 'src/Shop.Core/Pricing/Discounts/BulkDiscount.cs';
const IDISCOUNT = 'src/Shop.Core/Pricing/Discounts/IDiscount.cs';
const WORKER = 'src/Shop.Worker/Worker.cs';
const ROUNDING = 'src/Shop.Core/Pricing/Rounding.cs';

/** capture.sh's scenes' own versions of BulkDiscount.cs */
const BULK_PULL_UP = `namespace Shop.Core.Pricing;

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : IDiscount
{
    public string Name => "Bulk discount";

    public bool AppliesTo(int quantity) => quantity >= 10;

    public decimal Amount(decimal total, int quantity) => AppliesTo(quantity) ? total * 0.1m : 0;
}
`;
const BULK_PUSH_DOWN = `namespace Shop.Core.Pricing;

/// <summary>A discount with a name</summary>
public class Discount
{
    public string Name { get; init; } = "Discount";

    public int MinimumQuantity { get; init; } = 10;

    public decimal Rate { get; init; } = 0.1m;
}

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : Discount, IDiscount
{
    public decimal Amount(decimal total, int quantity) => quantity >= MinimumQuantity ? total * Rate : 0;
}
`;
const BULK_USE_BASE = `namespace Shop.Core.Pricing;

/// <summary>A discount from a number of items on</summary>
public abstract class QuantityDiscount
{
    public abstract int MinimumQuantity { get; }
}

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : QuantityDiscount, IDiscount
{
    public override int MinimumQuantity => 10;

    public decimal Amount(decimal total, int quantity) => quantity >= MinimumQuantity ? total * 0.1m : 0;
}

public static class DiscountReport
{
    public static string Describe(BulkDiscount discount, decimal total, int quantity) =>
        $"{discount.Amount(total, quantity):0.00} off";

    public static string Threshold(BulkDiscount discount) => $"from {discount.MinimumQuantity} items";
}
`;
const BULK_CONVERT = `namespace Shop.Core.Pricing;

/// <summary>A discount on the total of an order</summary>
public abstract class Discount
{
    public abstract decimal Amount(decimal total, int quantity);

    public virtual string Describe(decimal total, int quantity) => $"{Amount(total, quantity):0.00} off";
}

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : Discount, IDiscount
{
    public override decimal Amount(decimal total, int quantity) => quantity >= 10 ? total * 0.1m : 0;
}
`;
/** capture.sh's gif-code-cleanup: a messy file */
const MESSY = `using System;
using System.Text;
using System.Linq;
namespace Shop.Core.Pricing;
public static class Rounding
{
        public static decimal ToCents(decimal price)
        {
              if (price < 0) { return 0; }
          return Math.Round( price , 2 );
        }
   public static string Label(decimal price)
   {
         return $"{ToCents(price)} EUR";
   }
}
`;

const sample = ctx => join(ctx.L.repo, 'scripts/screenshots/sample');
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8').replace(/\r\n/g, '\n') : '';
/** The .cs files below src and tests (without bin and obj), relative with / */
function csFiles(root) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) { if (!['bin', 'obj'].includes(entry)) walk(full); } else if (entry.endsWith('.cs')) out.push(relative(root, full).replace(/\\/g, '/'));
        }
    };
    for (const top of ['src', 'tests']) walk(join(root, top));
    return out;
}
/** capture.sh's restore_sources: the C# files as in the sample, the ones a scene added deleted; the paths it changed */
function restoreSources(ctx) {
    const changed = [];
    const original = new Set(csFiles(sample(ctx)));
    for (const path of original) {
        const text = readFileSync(join(sample(ctx), path), 'utf8');
        if (!existsSync(ctx.at(path)) || readFileSync(ctx.at(path), 'utf8') !== text) { writeFileSync(ctx.at(path), text); changed.push(path); }
    }
    for (const path of csFiles(ctx.ws.folder)) if (!original.has(path)) { rmSync(ctx.at(path)); changed.push(path); }
    return changed;
}
const sameAsSample = ctx => csFiles(sample(ctx)).every(path => read(ctx, path) === readFileSync(join(sample(ctx), path), 'utf8').replace(/\r\n/g, '\n'))
    && csFiles(ctx.ws.folder).length === csFiles(sample(ctx)).length;

/**
 * A GIF's first frame: no editor, the sample's C# files (with the scene's own `files`), `path` open with the cursor on `name` in `needle`,
 * the panel closed, the pointer away. The C# server has seen the files once Ctrl+. offers the step's entry (the GIF step asks until then).
 */
async function setup(ctx, { files = {}, path, needle, name }) {
    await fresh(ctx);
    restoreSources(ctx);
    // the tree as capture.sh's scenes left it: the solution open, its folders closed
    await collapseAll(ctx, await ctx.tree());
    for (const [file, text] of Object.entries(files)) writeFileSync(ctx.at(file), text);
    const r = await R();
    await r.cursorOnName(ctx.win, ctx.ws, path, needle, name);
    await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
}
const setupExpect = (id, path, pattern) => [{
    id, check: async ctx => {
        const active = (await ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent().catch(() => ''))?.trim();
        return { ok: active === path.split('/').pop() && pattern.test(read(ctx, path)), detail: `${active} ${read(ctx, path).slice(0, 200)}` };
    },
}];

/** Ctrl+. on the cursor, the entry picked, its form; a hold for the viewer before and after */
async function openForm(ctx, entry, heading) {
    const r = await R();
    await ctx.hold(1);
    await r.runCodeAction(ctx.win, entry, 15);
    const form = await r.refactorForm(ctx.win, heading);
    await ctx.hold(1);
    return form;
}
/** The form's button that applies it, then until `path` has the change */
async function apply(ctx, form, button, path, pattern, seconds = 60) {
    const r = await R();
    await ctx.hold(1.5);
    await r.clickClosing(form.getByRole('button', { name: button, exact: true }));
    return ctx.file(path, text => pattern.test(text.replace(/\r\n/g, '\n')), seconds);
}
/** The result: a file opened (Quick Open), with the cursor at a line, held for the viewer */
async function show(ctx, path, line) {
    await quickOpen(ctx, path);
    if (line) {
        await ctx.win.keyboard.press('Control+g');
        await ctx.win.keyboard.type(String(line));
        await ctx.win.keyboard.press('Enter');
    }
    await ctx.pose({ pointer: 'away' });
    await ctx.hold(3);
}
/**
 * The checkbox of a member of a form: the row whose text has the member's name as a whole word ("Lines" is not "_lines"); the first such
 * row (lib-refactor.mjs's memberBox takes any text and found two rows for Lines)
 */
const memberBox = (form, name) => form.locator('.member').filter({ has: form.locator('.sig', { hasText: new RegExp(`(^|[^\\w])${name.replace(/[()]/g, '\\$&')}(?![\\w])`) }) }).first().locator('label.pick input[type=checkbox]');
const activeTab = (ctx, name) => ctx.win.locator('.tabs-container .tab.active', { hasText: name });
// (a refactoring's message, such as the moved type's or the places Use Base Type changed, may still show at the end, as in capture.sh's GIFs)
const gif = (file, name, extra = {}) => ({ file, panel: 'closed', allow: ['toast'], shows: async ctx => [{ name: `${name} in the editor`, locator: activeTab(ctx, name) }], ...extra });

/** Change Signature on PriceCalculator.Total: quantity first. Shared by the docs' GIF (9.5) and the site's crop (9.25) */
async function changeSignature(ctx) {
    const form = await openForm(ctx, /^Change signature\.\.\./, /Change Signature/);
    ctx.state.rows = await form.locator('.sig-row[role=group] input[aria-label="Name"]').evaluateAll(list => list.map(input => input.value));
    await form.getByRole('group', { name: 'net' }).getByRole('button', { name: 'Move down' }).click();
    ctx.state.preview = (await form.locator('pre[aria-label="Preview"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    ctx.state.calculator = await apply(ctx, form, 'Change Signature', CALCULATOR, /Total\(int quantity, decimal net\)/);
    ctx.state.worker = await ctx.file(WORKER, text => /_calculator\.Total\(12, 1\.5m\)/.test(text), 30);
    await show(ctx, WORKER, 14);
}
const changeSignatureExpect = id => [
    { id: `${id}/form-lists-parameters`, check: async ctx => ({ ok: json(ctx.state.rows) === '["net","quantity"]' && /Total\(int quantity, decimal net\)/.test(ctx.state.preview), detail: `${json(ctx.state.rows)} ${ctx.state.preview}` }) },
    { id: `${id}/declaration-follows`, check: async ctx => ({ ok: ctx.state.calculator.ok, detail: ctx.state.calculator.text }) },
    { id: `${id}/call-follows`, check: async ctx => ({ ok: ctx.state.worker.ok, detail: ctx.state.worker.text.slice(0, 600) }) },
];

export default {
    id: 9, title: 'Refactorings', from: 'checkpoint-2',
    leaves: 'Contoso as the sample: its C# files as in the repository',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: '9.1', title: 'The C# language server loads the solution', budget: 480,
            tour: { do: 'Open **src/Shop.Core/Orders/Order.cs**.', expect: 'The C# server has loaded the solution (CodeLens over the members).', doc: 'docs/enhanced-refactorings.md' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.tree();
                await quickOpen(ctx, ORDER);
                ctx.state.loaded = await (await R()).waitForCSharp(ctx.ws, ctx.win, 420);
                if (!await csharpSettled(ctx, 240)) ctx.note('the C# server did not finish loading and restoring the solution');
            },
            expect: [{ id: '9.1/server-loaded', check: async ctx => ({ ok: ctx.state.loaded, detail: 'no "Completed (re)load" in the C# log' }) }],
        },
        {
            id: '9.2', title: 'A messy Rounding.cs open; Contoso > src in the tree (before Code Cleanup)', budget: 120,
            tour: { do: 'Add the messy **Pricing/Rounding.cs** to Shop.Core and open it; expand **Contoso** > **src**.', expect: 'Rounding.cs shows its mixed indentation and three usings.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                await fresh(ctx);
                restoreSources(ctx);
                writeFileSync(ctx.at(ROUNDING), MESSY);
                await quickOpen(ctx, ROUNDING);
                await openToSrc(ctx, await ctx.tree());
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: setupExpect('9.2/messy-open', ROUNDING, /using System\.Text;/),
        },
        {
            id: '9.3', title: 'Code Cleanup on Shop.Core: Rounding.cs formatted, its unused usings gone', budget: 300, detour: true,
            tour: {
                do: 'Right-click **Shop.Core** > **Code Cleanup**.',
                expect: 'The progress names its steps; "Code Cleanup finished" counts the files changed; Rounding.cs is indented by four spaces and keeps only `using System;`.',
                doc: 'docs/code-cleanup.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Code Cleanup']);
                ctx.state.cleaned = await ctx.file(ROUNDING, text => !/System\.Text/.test(text) && text.replace(/\r\n/g, '\n').split('\n').every(line => /^( {4})*(\S|$)/.test(line)), 240);
                ctx.state.toast = '';
                await ctx.waitFor(async () => (ctx.state.toast = (await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => [])).find(t => /Code Cleanup finished/.test(t)) ?? ''), 120);
                await ctx.pose({ pointer: 'away' });
                await ctx.hold(3);
            },
            expect: [
                { id: '9.3/cleaned', check: async ctx => ({ ok: ctx.state.cleaned.ok, detail: ctx.state.cleaned.text }) },
                { id: '9.3/finished-counts', check: async ctx => ({ ok: /Code Cleanup finished: \d+ files? changed/.test(ctx.state.toast), detail: ctx.state.toast }) },
                { id: '9.3/editor-shows-it', check: async ctx => ({ ok: await ctx.waitFor(async () => !/System\.Text/.test(await editorText(ctx)), 20), detail: (await editorText(ctx)).slice(0, 300) }) },
            ],
            capture: { file: 'docs/images/code-cleanup.gif', panel: 'closed', allow: ['toast'], shows: async ctx => [{ name: 'Rounding.cs in the editor', locator: activeTab(ctx, 'Rounding.cs') }] },
        },
        {
            id: '9.4', title: 'PriceCalculator.cs open, the cursor on Total (before Change Signature)', budget: 120,
            tour: { do: 'Open **PriceCalculator.cs**; put the cursor on **Total**.', expect: 'Total(decimal net, int quantity).', doc: 'docs/enhanced-refactorings.md#change-signature' },
            run: ctx => setup(ctx, { path: CALCULATOR, needle: 'public decimal Total(', name: 'Total' }),
            expect: setupExpect('9.4/calculator-open', CALCULATOR, /Total\(decimal net, int quantity\)/),
        },
        {
            id: '9.5', title: 'Change Signature: quantity first; the declaration and the call in Shop.Worker follow', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Change signature...**; move **net** down; click **Change Signature**; open **Worker.cs**.',
                expect: 'The form lists net and quantity and previews `Total(int quantity, decimal net)`; PriceCalculator.cs has it; Worker.cs calls `_calculator.Total(12, 1.5m)`.',
                doc: 'docs/enhanced-refactorings.md#change-signature',
            },
            run: changeSignature,
            expect: changeSignatureExpect('9.5'),
            capture: gif('docs/images/change-signature.gif', 'Worker.cs'),
        },
        {
            id: '9.6', title: 'Order.cs open, the cursor on the class name (before Extract Class)', budget: 120,
            tour: { do: 'Open **Order.cs**; put the cursor on **Order**.', expect: 'class Order with _lines, Lines, Total and Add.', doc: 'docs/enhanced-refactorings.md#extract-class' },
            run: ctx => setup(ctx, { path: ORDER, needle: 'public class Order', name: 'Order' }),
            expect: setupExpect('9.6/order-open', ORDER, /public class Order/),
        },
        {
            id: '9.7', title: 'Extract Class: _lines, Lines and Total into OrderLines; Order forwards them', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Extract class (choose members)...**; name it **OrderLines**; check **_lines**, **Lines** and **Total**; click **Extract**; open **OrderLines.cs**.',
                expect: 'OrderLines.cs holds the three members; Order keeps a field of OrderLines and forwards Lines and Total.',
                doc: 'docs/enhanced-refactorings.md#extract-class',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Extract class \(choose members\)\.\.\./, /Extract Class/);
                await form.locator('#rf-name').fill('OrderLines');
                for (const member of ['_lines', 'Lines', 'Total']) await r.setBox(memberBox(form, member), true);
                ctx.state.extracted = await apply(ctx, form, 'Extract', 'src/Shop.Core/Orders/OrderLines.cs', /class OrderLines/);
                ctx.state.order = await ctx.file(ORDER, text => /OrderLines/.test(text), 30);
                await show(ctx, 'src/Shop.Core/Orders/OrderLines.cs');
            },
            expect: [
                { id: '9.7/new-class', check: async ctx => ({ ok: ctx.state.extracted.ok && /_lines/.test(ctx.state.extracted.text) && /Lines/.test(ctx.state.extracted.text) && /Total/.test(ctx.state.extracted.text), detail: ctx.state.extracted.text }) },
                { id: '9.7/order-forwards', check: async ctx => ({ ok: ctx.state.order.ok && /=> _orderLines\.(Lines|Total)/.test(ctx.state.order.text), detail: ctx.state.order.text }) },
            ],
            capture: gif('docs/images/extract-class.gif', 'OrderLines.cs'),
        },
        {
            id: '9.8', title: 'Order.cs open, the cursor on the class name (before Extract Superclass)', budget: 120,
            tour: { do: 'Open **Order.cs**; put the cursor on **Order**.', expect: 'class Order.', doc: 'docs/enhanced-refactorings.md#extract-superclass' },
            run: ctx => setup(ctx, { path: ORDER, needle: 'public class Order', name: 'Order' }),
            expect: setupExpect('9.8/order-open', ORDER, /public class Order/),
        },
        {
            id: '9.9', title: 'Extract Superclass: OrderBase with _lines, Lines and Total; Order derives from it', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Extract superclass (choose members)...**; keep **OrderBase**; check **_lines**, **Lines** and **Total**; click **Extract**; open **OrderBase.cs**.',
                expect: 'OrderBase.cs holds the three members (_lines protected: Add still uses it); Order derives from OrderBase.',
                doc: 'docs/enhanced-refactorings.md#extract-superclass',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Extract superclass \(choose members\)\.\.\./, /Extract Superclass/);
                ctx.state.name = await form.locator('#rf-name').inputValue();
                for (const member of ['_lines', 'Lines', 'Total']) await r.setBox(memberBox(form, member), true);
                ctx.state.base = await apply(ctx, form, 'Extract', 'src/Shop.Core/Orders/OrderBase.cs', /class OrderBase/);
                ctx.state.order = await ctx.file(ORDER, text => /class Order : OrderBase/.test(text), 30);
                await show(ctx, 'src/Shop.Core/Orders/OrderBase.cs');
            },
            expect: [
                { id: '9.9/name-proposed', check: async ctx => ({ ok: ctx.state.name === 'OrderBase', detail: ctx.state.name }) },
                { id: '9.9/base-class', check: async ctx => ({ ok: ctx.state.base.ok && /protected .*_lines/.test(ctx.state.base.text) && /Total/.test(ctx.state.base.text), detail: ctx.state.base.text }) },
                { id: '9.9/order-derives', check: async ctx => ({ ok: ctx.state.order.ok && !/decimal Total/.test(ctx.state.order.text), detail: ctx.state.order.text }) },
            ],
            capture: gif('docs/images/extract-superclass.gif', 'OrderBase.cs'),
        },
        {
            id: '9.10', title: 'Order.cs open, the cursor on the class name (before Extract Interface)', budget: 120,
            tour: { do: 'Open **Order.cs**; put the cursor on **Order**.', expect: 'class Order.', doc: 'docs/enhanced-refactorings.md#extract-interface' },
            run: ctx => setup(ctx, { path: ORDER, needle: 'public class Order', name: 'Order' }),
            expect: setupExpect('9.10/order-open', ORDER, /public class Order/),
        },
        {
            id: '9.11', title: 'Extract Interface: IReadOnlyOrder with Lines and Total (Add left out); Order implements it', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Extract interface (choose members)...**; name it **IReadOnlyOrder**; uncheck **Add**; click **Extract**; open **IReadOnlyOrder.cs**.',
                expect: 'IReadOnlyOrder.cs declares Lines and Total, not Add; Order implements IReadOnlyOrder.',
                doc: 'docs/enhanced-refactorings.md#extract-interface',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Extract interface \(choose members\)\.\.\./, /Extract Interface/);
                await form.locator('#rf-name').fill('IReadOnlyOrder');
                await r.setBox(memberBox(form, 'Add'), false);
                ctx.state.extracted = await apply(ctx, form, 'Extract', 'src/Shop.Core/Orders/IReadOnlyOrder.cs', /interface IReadOnlyOrder/);
                ctx.state.order = await ctx.file(ORDER, text => /IReadOnlyOrder/.test(text), 30);
                await show(ctx, 'src/Shop.Core/Orders/IReadOnlyOrder.cs');
            },
            expect: [
                { id: '9.11/interface', check: async ctx => ({ ok: ctx.state.extracted.ok && /Lines/.test(ctx.state.extracted.text) && /Total/.test(ctx.state.extracted.text) && !/Add\(/.test(ctx.state.extracted.text), detail: ctx.state.extracted.text }) },
                { id: '9.11/order-implements', check: async ctx => ({ ok: ctx.state.order.ok && /class Order : IReadOnlyOrder/.test(ctx.state.order.text), detail: ctx.state.order.text }) },
            ],
            capture: gif('docs/images/extract-interface.gif', 'IReadOnlyOrder.cs'),
        },
        {
            id: '9.12', title: 'BulkDiscount with Name and AppliesTo, the cursor on AppliesTo (before Pull Members Up)', budget: 120,
            tour: { do: 'Give **BulkDiscount** a Name and an AppliesTo; put the cursor on **AppliesTo**.', expect: 'BulkDiscount : IDiscount with Name, AppliesTo and Amount.', doc: 'docs/enhanced-refactorings.md#pull-members-up' },
            run: ctx => setup(ctx, { files: { [BULK]: BULK_PULL_UP }, path: BULK, needle: 'public bool AppliesTo', name: 'AppliesTo' }),
            expect: setupExpect('9.12/bulk-open', BULK, /public bool AppliesTo/),
        },
        {
            id: '9.13', title: 'Pull Members Up: Name and AppliesTo up to IDiscount', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Pull members up...**; IDiscount is the target, AppliesTo checked; check **Name**; click **Pull up**; open **IDiscount.cs**.',
                expect: 'IDiscount declares Name and AppliesTo beside Amount.',
                doc: 'docs/enhanced-refactorings.md#pull-members-up',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Pull members up\.\.\./, /Pull Members Up/);
                ctx.state.target = (await form.locator('#rf-target option:checked').innerText().catch(() => '')).trim();
                ctx.state.cursorChecked = await memberBox(form, 'AppliesTo').isChecked();
                await r.setBox(memberBox(form, 'Name'), true);
                ctx.state.pulled = await apply(ctx, form, 'Pull up', IDISCOUNT, /AppliesTo/);
                await show(ctx, IDISCOUNT);
            },
            expect: [
                { id: '9.13/target-and-cursor-member', check: async ctx => ({ ok: /^IDiscount/.test(ctx.state.target) && ctx.state.cursorChecked, detail: `${ctx.state.target} ${ctx.state.cursorChecked}` }) },
                { id: '9.13/interface-gets-them', check: async ctx => ({ ok: ctx.state.pulled.ok && /string Name/.test(ctx.state.pulled.text) && /bool AppliesTo\(int quantity\);/.test(ctx.state.pulled.text), detail: ctx.state.pulled.text }) },
            ],
            capture: gif('docs/images/pull-members-up.gif', 'IDiscount.cs'),
        },
        {
            id: '9.14', title: 'BulkDiscount.cs open, the cursor on the class name (before Move Type to Namespace)', budget: 120,
            tour: { do: 'Open **BulkDiscount.cs** (in the Discounts folder, namespace Shop.Core.Pricing); put the cursor on **BulkDiscount**.', expect: 'namespace Shop.Core.Pricing;', doc: 'docs/enhanced-refactorings.md#move-type-to-namespace' },
            run: ctx => setup(ctx, { path: BULK, needle: 'public class BulkDiscount', name: 'BulkDiscount' }),
            expect: setupExpect('9.14/bulk-open', BULK, /namespace Shop\.Core\.Pricing;/),
        },
        {
            id: '9.15', title: 'Move Type to Namespace: BulkDiscount to Shop.Core.Pricing.Discounts; Worker.cs gets the using', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Move type to namespace...**; type **.Discounts** after the namespace; click **Move**; open **Worker.cs**.',
                expect: 'BulkDiscount.cs: `namespace Shop.Core.Pricing.Discounts;`; Worker.cs (Shop.Worker, another project) gets `using Shop.Core.Pricing.Discounts;`.',
                doc: 'docs/enhanced-refactorings.md#move-type-to-namespace',
            },
            run: async ctx => {
                const form = await openForm(ctx, /^Move type to namespace\.\.\./, /Move Type to Namespace/);
                const input = form.locator('#rf-namespace');
                ctx.state.moveOff = await form.getByRole('button', { name: 'Move', exact: true }).isDisabled();
                await input.click();
                await input.press('End');
                await input.pressSequentially('.Discounts', { delay: 30 });
                ctx.state.moved = await apply(ctx, form, 'Move', BULK, /namespace Shop\.Core\.Pricing\.Discounts;/);
                ctx.state.worker = await ctx.file(WORKER, text => /using Shop\.Core\.Pricing\.Discounts;/.test(text), 30);
                await show(ctx, WORKER);
            },
            expect: [
                { id: '9.15/move-off-while-unchanged', check: async ctx => ({ ok: ctx.state.moveOff, detail: 'Move was on with the current namespace' }) },
                { id: '9.15/namespace-moved', check: async ctx => ({ ok: ctx.state.moved.ok, detail: ctx.state.moved.text }) },
                { id: '9.15/using-follows', check: async ctx => ({ ok: ctx.state.worker.ok, detail: ctx.state.worker.text.slice(0, 400) }) },
            ],
            capture: gif('docs/images/move-type-to-namespace.gif', 'Worker.cs'),
        },
        {
            id: '9.16', title: 'Order.cs open, the cursor on the class name (before Extract Members to Partial Class)', budget: 120,
            tour: { do: 'Open **Order.cs**; put the cursor on **Order**.', expect: 'class Order.', doc: 'docs/enhanced-refactorings.md#extract-members-to-partial-class' },
            run: ctx => setup(ctx, { path: ORDER, needle: 'public class Order', name: 'Order' }),
            expect: setupExpect('9.16/order-open', ORDER, /public class Order/),
        },
        {
            id: '9.17', title: 'Extract Members to Partial Class: Add into Order.Editing.cs; Order becomes partial', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Extract members to partial class...**; name the part **Editing**; **Deselect all**, check **Add**; click **Move**; open **Order.Editing.cs**.',
                expect: 'Order.Editing.cs: partial class Order with Add; Order.cs is partial and no longer has Add.',
                doc: 'docs/enhanced-refactorings.md#extract-members-to-partial-class',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Extract members to partial class\.\.\./, /Extract Members to Partial Class/);
                await form.locator('#rf-name').fill('Editing');
                await form.getByRole('button', { name: 'Deselect all' }).click();
                await r.setBox(memberBox(form, 'Add'), true);
                ctx.state.part = await apply(ctx, form, 'Move', 'src/Shop.Core/Orders/Order.Editing.cs', /void Add\(/);
                ctx.state.order = await ctx.file(ORDER, text => /partial class Order/.test(text) && !/void Add\(/.test(text), 30);
                await show(ctx, 'src/Shop.Core/Orders/Order.Editing.cs');
            },
            expect: [
                { id: '9.17/part-holds-add', check: async ctx => ({ ok: ctx.state.part.ok && /partial class Order/.test(ctx.state.part.text) && /namespace Shop\.Core\.Orders;/.test(ctx.state.part.text), detail: ctx.state.part.text }) },
                { id: '9.17/order-partial-without-add', check: async ctx => ({ ok: ctx.state.order.ok, detail: ctx.state.order.text }) },
            ],
            capture: gif('docs/images/extract-partial.gif', 'Order.Editing.cs'),
        },
        {
            id: '9.18', title: 'BulkDiscount derives from Discount; the cursor on MinimumQuantity (before Push Members Down)', budget: 120,
            tour: { do: 'Make **BulkDiscount** derive from a Discount class with Name, MinimumQuantity and Rate; put the cursor on **MinimumQuantity**.', expect: 'class Discount and class BulkDiscount : Discount, IDiscount.', doc: 'docs/enhanced-refactorings.md#push-members-down' },
            run: ctx => setup(ctx, { files: { [BULK]: BULK_PUSH_DOWN }, path: BULK, needle: 'public int MinimumQuantity', name: 'MinimumQuantity' }),
            expect: setupExpect('9.18/bulk-open', BULK, /public class Discount/),
        },
        {
            id: '9.19', title: 'Push Members Down: MinimumQuantity and Rate down to BulkDiscount', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Push members down...**; MinimumQuantity is checked; check **Rate**; click **Push down**.',
                expect: 'Discount keeps Name; BulkDiscount gets MinimumQuantity and Rate.',
                doc: 'docs/enhanced-refactorings.md#push-members-down',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Push members down\.\.\./, /Push Members Down/);
                ctx.state.cursorChecked = await memberBox(form, 'MinimumQuantity').isChecked();
                await r.setBox(memberBox(form, 'Rate'), true);
                // (the sample's Amount already names both: until Discount no longer declares them)
                ctx.state.pushed = await apply(ctx, form, 'Push down', BULK, { test: text => /public int MinimumQuantity/.test(/class BulkDiscount[\s\S]*/.exec(text)?.[0] ?? '') && !/int MinimumQuantity/.test(/public class Discount\s*\{[\s\S]*?\n\}/.exec(text)?.[0] ?? '') });
                await ctx.pose({ pointer: 'away' });
                await ctx.hold(3);
            },
            expect: [
                { id: '9.19/cursor-member-checked', check: async ctx => ({ ok: ctx.state.cursorChecked, detail: 'MinimumQuantity was not checked' }) },
                {
                    id: '9.19/pushed-down',
                    check: async ctx => {
                        const text = ctx.state.pushed.text;
                        const discount = /public class Discount\s*\{[\s\S]*?\n\}/.exec(text)?.[0] ?? '';
                        return { ok: ctx.state.pushed.ok && /Name/.test(discount) && !/MinimumQuantity|Rate/.test(discount), detail: text };
                    },
                },
            ],
            capture: gif('docs/images/push-members-down.gif', 'BulkDiscount.cs'),
        },
        {
            id: '9.20', title: 'BulkDiscount derives from QuantityDiscount, DiscountReport uses it; the cursor on BulkDiscount (before Use Base Type)', budget: 120,
            tour: { do: 'Write the QuantityDiscount and DiscountReport of the docs into BulkDiscount.cs; put the cursor on **BulkDiscount**.', expect: 'DiscountReport.Describe and Threshold take a BulkDiscount.', doc: 'docs/enhanced-refactorings.md#use-base-type-where-possible' },
            run: ctx => setup(ctx, { files: { [BULK]: BULK_USE_BASE }, path: BULK, needle: 'public class BulkDiscount', name: 'BulkDiscount' }),
            expect: setupExpect('9.20/bulk-open', BULK, /class DiscountReport/),
        },
        {
            id: '9.21', title: 'Use Base Type: IDiscount where only its members are used (Describe), BulkDiscount stays in Threshold', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Use base type where possible...**; choose **IDiscount**; click **Use**.',
                expect: 'Describe takes an IDiscount; Threshold (it needs MinimumQuantity) keeps BulkDiscount; a message counts the places.',
                doc: 'docs/enhanced-refactorings.md#use-base-type-where-possible',
            },
            run: async ctx => {
                const form = await openForm(ctx, /^Use base type where possible\.\.\./, /Use Base Type/);
                const target = name => form.locator('label.target').filter({ has: form.locator('.what', { hasText: new RegExp(`^${name} \\(`) }) });
                ctx.state.targets = (await form.locator('label.target .what').allInnerTexts().catch(() => [])).map(t => t.trim());
                await target('IDiscount').locator('input').click();
                ctx.state.used = await apply(ctx, form, 'Use', BULK, /Describe\(IDiscount discount/);
                ctx.state.toast = '';
                await ctx.waitFor(async () => (ctx.state.toast = (await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => [])).find(t => /is used instead of/.test(t)) ?? ''), 30);
                await ctx.pose({ pointer: 'away' });
                await ctx.hold(3);
            },
            expect: [
                { id: '9.21/targets', check: async ctx => ({ ok: ['QuantityDiscount', 'IDiscount'].every(n => ctx.state.targets.some(t => t.startsWith(`${n} (`))), detail: json(ctx.state.targets) }) },
                { id: '9.21/describe-uses-base', check: async ctx => ({ ok: ctx.state.used.ok && /Threshold\(BulkDiscount discount\)/.test(ctx.state.used.text), detail: ctx.state.used.text }) },
                { id: '9.21/summary', check: async ctx => ({ ok: /IDiscount is used instead of BulkDiscount in 1 place/.test(ctx.state.toast), detail: ctx.state.toast }) },
            ],
            capture: gif('docs/images/use-base-type.gif', 'BulkDiscount.cs'),
        },
        {
            id: '9.22', title: 'BulkDiscount derives from an abstract Discount with a body in Describe; the cursor on Discount (before Convert)', budget: 120,
            tour: { do: 'Write the abstract class Discount of the docs into BulkDiscount.cs; put the cursor on **Discount**.', expect: 'public abstract class Discount with Amount (abstract) and Describe (virtual, a body).', doc: 'docs/enhanced-refactorings.md#convert-abstract-class--interface' },
            run: ctx => setup(ctx, { files: { [BULK]: BULK_CONVERT }, path: BULK, needle: 'public abstract class Discount', name: 'Discount' }),
            expect: setupExpect('9.22/bulk-open', BULK, /public abstract class Discount/),
        },
        {
            id: '9.23', title: 'Convert Abstract Class to Interface: Discount an interface, Describe a default member, BulkDiscount without override', budget: 300, detour: true,
            tour: {
                do: 'Press **Ctrl+.** > **Convert abstract class to interface...**; check **Keep them as default interface members**; click **Convert**.',
                expect: 'Convert is off until the box is checked; then Discount is `public interface Discount` with Describe\'s body, and BulkDiscount\'s Amount loses override.',
                doc: 'docs/enhanced-refactorings.md#convert-abstract-class--interface',
            },
            run: async ctx => {
                const r = await R();
                const form = await openForm(ctx, /^Convert abstract class to interface\.\.\./, /Convert to Interface/);
                const option = form.locator('label.target').filter({ hasText: 'Keep them as default interface members' });
                ctx.state.off = await form.getByRole('button', { name: 'Convert', exact: true }).isDisabled();
                ctx.state.option = (await option.innerText().catch(() => '')).replace(/\s+/g, ' ');
                await r.setBox(option.locator('input'), true);
                ctx.state.converted = await apply(ctx, form, 'Convert', BULK, /public interface Discount/);
                await ctx.pose({ pointer: 'away' });
                await ctx.hold(3);
            },
            expect: [
                { id: '9.23/off-until-checked', check: async ctx => ({ ok: ctx.state.off && /Describe/.test(ctx.state.option), detail: ctx.state.option }) },
                {
                    id: '9.23/interface-with-default-member',
                    check: async ctx => {
                        const text = ctx.state.converted.text;
                        return { ok: ctx.state.converted.ok && /string Describe\(decimal total, int quantity\) =>/.test(text) && /public decimal Amount\(decimal total, int quantity\) =>/.test(text) && !/override/.test(text), detail: text };
                    },
                },
            ],
            capture: gif('docs/images/convert-abstract-class.gif', 'BulkDiscount.cs'),
        },
        {
            id: '9.24', title: 'PriceCalculator.cs open, the cursor on Total (before the site\'s Change Signature)', budget: 120,
            tour: { do: 'Open **PriceCalculator.cs**; put the cursor on **Total**.', expect: 'Total(decimal net, int quantity).', doc: 'docs/enhanced-refactorings.md#change-signature' },
            run: ctx => setup(ctx, { path: CALCULATOR, needle: 'public decimal Total(', name: 'Total' }),
            expect: setupExpect('9.24/calculator-open', CALCULATOR, /Total\(decimal net, int quantity\)/),
        },
        {
            id: '9.25', title: 'Change Signature again, for the site: the editor only', budget: 300, detour: true,
            tour: {
                do: 'As 9.5: **Ctrl+.** > **Change signature...**, net moved down, **Change Signature**, Worker.cs.',
                expect: 'As 9.5.',
                doc: 'docs/enhanced-refactorings.md#change-signature',
            },
            run: changeSignature,
            expect: changeSignatureExpect('9.25'),
            capture: gif('site/assets/images/refactor.gif', 'Worker.cs', { box: { x: 470, y: 35, width: 1020, height: 525 } }),
        },
        {
            id: '9.26', title: 'Clean-up: the sample\'s C# files as in the repository, no editor', budget: 60,
            tour: { do: '(the sample as it was)', expect: 'Every C# file of src and tests as in the repository.' },
            run: async ctx => {
                await fresh(ctx);
                restoreSources(ctx);
            },
            expect: [{ id: '9.26/sources-back', check: async ctx => ({ ok: sameAsSample(ctx), detail: 'a C# file differs from the sample' }) }],
        },
    ],
};
