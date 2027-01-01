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
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { EOL } from 'node:os';
import { join, relative } from 'node:path';
import { collapseAll, csharpSettled, editorText, fresh, homeEnv, json, openToSrc, quickOpen, recorded, tfm } from '../steps-lib.mjs';
import { git } from '../runner/checkpoints.mjs';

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

// ---- check-code-cleanup.mjs, check-refactorings-load.mjs and check-rename-symbol-file.mjs (P12, 9.27-9.41), moved in nearly as they were ----

/** The SDKs `dotnet --list-sdks` names (once per run) */
const listSdks = ctx => (ctx.state.sdks ??= execFileSync('dotnet', ['--list-sdks'], { encoding: 'utf8', env: homeEnv(ctx) }));
const sdk8Of = ctx => listSdks(ctx).match(/^(8\.0\.\d+)/m)?.[1];
/** Written with the system's line ends, as the sample's files are after a checkout (dotnet format keeps them) */
const lines = (...text) => text.join(EOL) + EOL;
const messy = (namespace, type) => lines('using System.Text;', '', `namespace ${namespace};`, '', `public class ${type}`, '{', `      public int Value()`, '   {', '  return 1;', '         }', '}');
/** check-code-cleanup.mjs's files: messy C# files, a .editorconfig for the severity setting, a project on the 8.0 SDK, one that cannot restore */
const cleanupFiles = ctx => ({
    'src/Shop.Core/Catalog/Messy.cs': messy('Shop.Core.Catalog', 'Messy'),
    'src/Shop.Core/Catalog/Messy2.cs': messy('Shop.Core.Catalog', 'Messy2'),
    'src/Shop.Core/Orders/MessyOrder.cs': messy('Shop.Core.Orders', 'MessyOrder'),
    'src/Shop.Worker/MessyWorker.cs': messy('Shop.Worker', 'MessyWorker'),
    'tests/Shop.Core.Tests/MessyTest.cs': messy('Shop.Core.Tests', 'MessyTest'),
    'src/Shop.Core/Severity/.editorconfig': lines('[*.cs]', 'csharp_style_var_for_built_in_types = true', 'dotnet_diagnostic.IDE0007.severity = suggestion'),
    'src/Shop.Core/Severity/Var.cs': lines('namespace Shop.Core.Severity;', '', 'public class Var', '{', '    public int Count()', '    {', '        int count = 1;', '        return count;', '    }', '}'),
    // added to the solution by their steps: a solution run would build them too
    'src/Legacy8/Legacy8.csproj': lines('<Project Sdk="Microsoft.NET.Sdk">', '', '  <PropertyGroup>', '    <OutputType>Exe</OutputType>', '    <TargetFramework>net8.0</TargetFramework>', '    <ImplicitUsings>enable</ImplicitUsings>', '  </PropertyGroup>', '', '</Project>'),
    'src/Legacy8/Program.cs': lines('using System.Text;', '', 'Console.WriteLine("legacy");'),
    'src/Legacy8/global.json': JSON.stringify({ sdk: { version: sdk8Of(ctx) ?? '8.0.100', rollForward: 'latestPatch' } }, null, 2),
    'src/Broken/Broken.csproj': lines('<Project Sdk="Microsoft.NET.Sdk">', '', '  <PropertyGroup>', `    <TargetFramework>${tfm()}</TargetFramework>`, '  </PropertyGroup>', '', '  <ItemGroup>', '    <PackageReference Include="Shinobi.Does.Not.Exist" Version="1.0.0" />', '  </ItemGroup>', '', '</Project>'),
    'src/Broken/Broken.cs': lines('namespace Broken;', '', 'public class Broken', '{', '}'),
});
/** The tag 9.27 puts on the workspace before it writes the files; 9.39 goes back to it */
const BEFORE_CLEANUP = 'p12-before-code-cleanup';
/** The workspace settings of the Code Cleanup steps: typed text goes into the editor as it is (the check's user settings) */
const CLEANUP_SETTINGS = { 'editor.autoClosingBrackets': 'never', 'editor.autoIndent': 'none' };
function writeCleanupSettings(ctx, extra = {}) {
    const file = ctx.at('.vscode/settings.json');
    const base = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    delete base['shinobi.codeCleanup.severity'];
    mkdirSync(ctx.at('.vscode'), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...base, ...CLEANUP_SETTINGS, ...extra }, null, 2));
}
const raw = (ctx, file) => readFileSync(ctx.at(file), 'utf8');
const addToSolution = (ctx, project) => writeFileSync(ctx.at('Contoso.slnx'), raw(ctx, 'Contoso.slnx').replace('<Project Path="src/Shop.Core/Shop.Core.csproj" />', `<Project Path="${project}" />\n    <Project Path="src/Shop.Core/Shop.Core.csproj" />`));
/** Cleaned: no unused using, every line indented by a multiple of four */
const cleaned = text => !/System\.Text/.test(text) && text.split(/\r?\n/).every(line => /^( {4})*(\S|$)/.test(line)) && /^ {8}return 1;/m.test(text);
/** The check's until: the condition's value once truthy (a read that timed out is "not yet"), polled every 250 ms */
async function until(ctx, condition, seconds = 20) {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined);
        if (value) return value;
        await ctx.win.waitForTimeout(250);
    }
    return value;
}
const toastText = async ctx => JSON.stringify(await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []));
/** The steps the progress notification named during a run ("Formatting (1 of 3)"), watched in the window */
const watchProgress = ctx => ctx.win.evaluate(() => {
    window.__steps = [];
    window.__stepsObserver?.disconnect();
    window.__stepsObserver = new MutationObserver(() => {
        for (const toast of document.querySelectorAll('.notification-toast')) {
            const match = /(Formatting|Removing unused usings|Applying code style fixes) \((\d) of 3\)/.exec(toast.textContent ?? '');
            if (match && !window.__steps.includes(match[0])) window.__steps.push(match[0]);
        }
    });
    window.__stepsObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
});
const progressSteps = ctx => ctx.win.evaluate(() => window.__steps ?? []);
const finished = ctx => ctx.L.waitForToast(ctx.win, /Code Cleanup finished/, 300);
/** Runs a palette command once the palette's input has the focus with its '>' (typing earlier lands in the editor) */
async function palette(ctx, title, run = true) {
    const { win } = ctx;
    for (let attempt = 1; ; attempt++) {
        await win.keyboard.press('Control+Shift+p');
        if (await until(ctx, () => win.evaluate(() => !!document.activeElement?.matches('.quick-input-widget .quick-input-box input') && document.activeElement.value === '>'), 3)) break;
        if (attempt >= 3) throw new Error(`the command palette did not open for ${title}`);
        await win.keyboard.press('Escape');
        if (await win.evaluate(() => document.activeElement === document.body)) await win.locator('.tabs-container .tab.active').first().click().catch(() => {});
    }
    await win.keyboard.type(title);
    await win.waitForTimeout(900); // deliberate: the palette filters as it is typed; a pause before Enter, as the check had
    if (run) await win.keyboard.press('Enter');
}
const cleanupEditorText = ctx => ctx.win.locator('.editor-instance .view-lines').first().innerText().then(t => t.replace(/\u00a0/g, ' '), () => '');
/** Quick Open of a file by its name; until its tab shows (the check's quickOpen) */
async function cleanupOpen(ctx, name) {
    const { win, L } = ctx;
    // Quick Open's file search may not list a file written a moment ago ("No matching results", 9.35 on 2026-12-25): try again
    for (let attempt = 1; ; attempt++) {
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(name);
        try {
            // 4 s per look, then Quick Open again: its search does not list a file it lacked until it is opened again (9.35 waited 15 s
            // twice, 34 s, 2026-12-30; the languages' Quick Open showed "No matching results" for 15 s and the file on the next opening)
            await L.pickQuick(win, new RegExp(`^${name.split('/').pop().replace(/\./g, '\\.')}\\b`), 4);
            break;
        } catch (error) {
            console.log(`      Quick Open of ${name} (attempt ${attempt}): ${error.message.slice(0, 200)}`);
            await win.keyboard.press('Escape');
            if (attempt >= 10) throw error;
        }
    }
    await until(ctx, async () => (await L.editorTabs(win)).includes(name.split('/').pop()), 10);
}
/** The Solution Explorer with Contoso > src > Shop.Core > Catalog open (the check's start) */
async function cleanupTree(ctx) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core', 'Catalog']);
    return tree;
}
/** The logs of this VS Code start whose file name contains `namePart` */
function sessionLog(ctx, namePart) {
    const logs = join(ctx.ws.work, 'profile', 'logs');
    const out = [];
    const walk = dir => readdirSync(dir).forEach(entry => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.includes(namePart) && entry.endsWith('.log')) out.push(readFileSync(full, 'utf8'));
    });
    const latest = existsSync(logs) ? readdirSync(logs).filter(name => /^\d{8}T\d{6}$/.test(name)).sort().at(-1) : undefined;
    if (latest) walk(join(logs, latest));
    return out.join('\n');
}
/** The Roslyn version of the linked C# extension's server (from its deps file), e.g. [5, 14] */
function roslynVersion(ctx) {
    const extensions = join(ctx.ws.work, 'extensions');
    // the C# extensions ship the server in .roslyn; vscode-roslyn-host (PW_CSHARP_HOST) downloads it into its global storage
    const hostStorage = join(ctx.ws.work, 'profile', 'User', 'globalStorage', 'placeholder.csharp-language-server', 'roslyn');
    const hostServers = existsSync(hostStorage) ? readdirSync(hostStorage).flatMap(version => {
        const dir = join(hostStorage, version);
        try { return readdirSync(dir).map(rid => join(dir, rid)); } catch { return []; } // a lease file, not a version folder
    }) : [];
    const servers = [...(existsSync(extensions) ? readdirSync(extensions).filter(n => /\.csharp-/.test(n)).map(name => join(extensions, name, '.roslyn')) : []), ...hostServers];
    for (const server of servers) {
        const deps = join(server, 'Microsoft.CodeAnalysis.LanguageServer.deps.json');
        if (!existsSync(deps)) continue;
        const common = Object.keys(JSON.parse(readFileSync(deps, 'utf8')).libraries ?? {}).find(n => n.startsWith('Microsoft.CodeAnalysis.Common/'));
        if (common) return common.split('/')[1].split('.').slice(0, 2).map(Number);
    }
    return undefined;
}
const GADGET = 'src/Shop.Core/Gadget.cs';

export default {
    id: 9, title: 'Refactorings', from: 'checkpoint-2',
    leaves: 'Contoso as the sample: its C# files as in the repository',
    // the extension's debug log names the build of the refactorings the C# server took (9.40, check-refactorings-load.mjs)
    launch: { csharp: true, ownHome: true, args: ['--log=shinobi.dotnet-studio:debug'] },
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
            id: '9.26', title: 'Clean-up: the sample\'s C# files as in the repository, no editor', budget: 60, cleanup: '9.2',
            tour: { do: '(the sample as it was)', expect: 'Every C# file of src and tests as in the repository.' },
            run: async ctx => {
                await fresh(ctx);
                restoreSources(ctx);
            },
            expect: [{ id: '9.26/sources-back', check: async ctx => ({ ok: sameAsSample(ctx), detail: 'a C# file differs from the sample' }) }],
        },
        // ---- Code Cleanup in every place (check-code-cleanup.mjs): 9.27 writes its files, 9.28-9.38 are its parts, 9.39 takes them away ----
        {
            id: '9.27', title: 'Code Cleanup\'s messy files, a project on the 8.0 SDK and one that cannot restore are written; Contoso > src > Shop.Core > Catalog open', budget: 120,
            tour: {
                do: 'Add messy C# files (bad indentation, an unused `using System.Text;`) to Shop.Core, Shop.Worker and Shop.Core.Tests, a Severity folder with an .editorconfig, src/Legacy8 (global.json pinning the 8.0 SDK) and src/Broken (a package that does not exist); expand **Contoso** > **src** > **Shop.Core** > **Catalog**.',
                expect: 'Messy.cs and Messy2.cs under Catalog.',
                doc: 'docs/code-cleanup.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const sdks = listSdks(ctx);
                ctx.record('sdks', !!sdk8Of(ctx) && /^10\./m.test(sdks), sdks);
                git(ctx.ws.folder, ['tag', '-f', BEFORE_CLEANUP, 'HEAD']);
                for (const [file, text] of Object.entries(cleanupFiles(ctx))) {
                    mkdirSync(ctx.at(file, '..'), { recursive: true });
                    writeFileSync(ctx.at(file), text);
                }
                writeCleanupSettings(ctx);
                const tree = await cleanupTree(ctx);
                await ctx.L.rowByName(tree, 'Messy2.cs').waitFor({ timeout: 30000 });
            },
            expect: recorded(['sdks']),
        },
        {
            id: '9.28', title: 'Code Cleanup on a C# file in the tree cleans only that file, in three steps', budget: 360,
            tour: { do: 'Right-click **Messy.cs** > **Code Cleanup**.', expect: 'The progress names Formatting, Removing unused usings and Applying code style fixes; "Code Cleanup finished: 1 file changed"; Messy.cs is clean on disk, Messy2.cs and MessyOrder.cs stay messy.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const files = cleanupFiles(ctx);
                const tree = await cleanupTree(ctx);
                await watchProgress(ctx);
                await L.contextMenu(win, tree, 'Messy.cs', ['Code Cleanup']);
                const done = await finished(ctx);
                ctx.record('file-one-file', !!done && /Code Cleanup finished: 1 file changed/.test(await done.innerText()), await toastText(ctx));
                const steps = await progressSteps(ctx);
                ctx.record('file-three-steps', JSON.stringify(steps) === JSON.stringify(['Formatting (1 of 3)', 'Removing unused usings (2 of 3)', 'Applying code style fixes (3 of 3)']), JSON.stringify(steps));
                ctx.record('file-cleaned', cleaned(raw(ctx, 'src/Shop.Core/Catalog/Messy.cs')), raw(ctx, 'src/Shop.Core/Catalog/Messy.cs'));
                ctx.record('file-others-stay', raw(ctx, 'src/Shop.Core/Orders/MessyOrder.cs') === files['src/Shop.Core/Orders/MessyOrder.cs'] && raw(ctx, 'src/Shop.Core/Catalog/Messy2.cs') === files['src/Shop.Core/Catalog/Messy2.cs']);
                await L.clearToasts(win);
            },
            expect: recorded(['file-one-file', 'file-three-steps', 'file-cleaned', 'file-others-stay']),
        },
        {
            id: '9.29', title: 'Code Cleanup on a file that is not C# says it works on C# files', budget: 90,
            tour: { do: 'Expand **Shop.Worker**; right-click **appsettings.json** > **Code Cleanup**.', expect: '"Code Cleanup works on C# files".', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await cleanupTree(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker']);
                await L.contextMenu(win, tree, 'appsettings.json', ['Code Cleanup']);
                ctx.record('not-csharp', !!await L.waitForToast(win, /Code Cleanup works on C# files/, 15), await toastText(ctx));
                await L.clearToasts(win);
            },
            expect: recorded(['not-csharp']),
        },
        {
            id: '9.30', title: 'Code Cleanup on a folder cleans the folder\'s files only', budget: 360,
            tour: { do: 'Right-click the folder **Orders** > **Code Cleanup**.', expect: '"Code Cleanup finished" counts the files; MessyOrder.cs is clean, Messy2.cs (outside the folder) stays messy.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await cleanupTree(ctx);
                await watchProgress(ctx);
                await L.contextMenu(win, tree, 'Orders', ['Code Cleanup']);
                const done = await finished(ctx);
                ctx.record('folder-counts', !!done && /Code Cleanup finished: \d+ files? changed/.test(await done.innerText()), await toastText(ctx));
                ctx.record('folder-cleaned', cleaned(raw(ctx, 'src/Shop.Core/Orders/MessyOrder.cs')), raw(ctx, 'src/Shop.Core/Orders/MessyOrder.cs'));
                ctx.record('folder-three-steps', (await progressSteps(ctx)).length === 3, JSON.stringify(await progressSteps(ctx)));
                ctx.record('folder-others-stay', raw(ctx, 'src/Shop.Core/Catalog/Messy2.cs') === cleanupFiles(ctx)['src/Shop.Core/Catalog/Messy2.cs']);
                await L.clearToasts(win);
            },
            expect: recorded(['folder-counts', 'folder-cleaned', 'folder-three-steps', 'folder-others-stay']),
        },
        {
            id: '9.31', title: 'Code Cleanup on a project cleans its files, not another project\'s', budget: 360,
            tour: { do: 'Right-click **Shop.Worker** > **Code Cleanup**.', expect: 'MessyWorker.cs is clean; MessyTest.cs in Shop.Core.Tests stays messy.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await cleanupTree(ctx);
                await watchProgress(ctx);
                await L.contextMenu(win, tree, 'Shop.Worker', ['Code Cleanup']);
                const done = await finished(ctx);
                ctx.record('project-counts', !!done && /Code Cleanup finished: \d+ files? changed/.test(await done.innerText()), await toastText(ctx));
                ctx.record('project-cleaned', cleaned(raw(ctx, 'src/Shop.Worker/MessyWorker.cs')), raw(ctx, 'src/Shop.Worker/MessyWorker.cs'));
                ctx.record('project-three-steps', (await progressSteps(ctx)).length === 3, JSON.stringify(await progressSteps(ctx)));
                ctx.record('project-others-stay', raw(ctx, 'tests/Shop.Core.Tests/MessyTest.cs') === cleanupFiles(ctx)['tests/Shop.Core.Tests/MessyTest.cs']);
                await L.clearToasts(win);
            },
            expect: recorded(['project-counts', 'project-cleaned', 'project-three-steps', 'project-others-stay']),
        },
        {
            id: '9.32', title: 'With IDE0130 at warning and a namespace that does not match its folder, Code Cleanup of the project finishes and leaves the namespace alone', budget: 360,
            tour: { do: 'Add src/Shop.Worker/.editorconfig (IDE0130 = warning) and Jobs/Wrong.cs in namespace Elsewhere.Somewhere; right-click **Shop.Worker** > **Code Cleanup**.', expect: '"Code Cleanup finished" (not "failed at Applying code style fixes"); Wrong.cs clean, its namespace as it was.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                // IDE0130 (namespace does not match the folder) at warning: its fix crashed `dotnet format style` ("Changing document properties is not
                // supported"), the run failed at "Applying code style fixes"; Code Cleanup leaves the namespace to Sync Namespaces
                const { win, L } = ctx;
                const editorconfig = 'src/Shop.Worker/.editorconfig';
                const wrong = 'src/Shop.Worker/Jobs/Wrong.cs';
                writeFileSync(ctx.at(editorconfig), lines('[*.cs]', 'dotnet_diagnostic.IDE0130.severity = warning'));
                mkdirSync(ctx.at('src/Shop.Worker/Jobs'), { recursive: true });
                writeFileSync(ctx.at(wrong), messy('Elsewhere.Somewhere', 'Wrong'));
                const tree = await cleanupTree(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker', 'Jobs']);
                await watchProgress(ctx);
                await L.contextMenu(win, tree, 'Shop.Worker', ['Code Cleanup']);
                const outcome = await L.waitForToast(win, /Code Cleanup finished|Code Cleanup failed/, 300);
                const text = outcome ? await outcome.innerText() : await toastText(ctx);
                ctx.record('ide0130-finishes', !!outcome && /Code Cleanup finished/.test(text), text);
                ctx.record('ide0130-not-failed', !/failed at "Applying code style fixes"/.test(text), text);
                ctx.record('ide0130-three-steps', (await progressSteps(ctx)).length === 3, JSON.stringify(await progressSteps(ctx)));
                ctx.record('ide0130-namespace-alone', cleaned(raw(ctx, wrong)) && /namespace Elsewhere\.Somewhere;/.test(raw(ctx, wrong)), raw(ctx, wrong));
                await L.clearToasts(win);
                rmSync(ctx.at(editorconfig));
                rmSync(ctx.at(wrong));
            },
            expect: recorded(['ide0130-finishes', 'ide0130-not-failed', 'ide0130-three-steps', 'ide0130-namespace-alone']),
        },
        {
            id: '9.33', title: 'Cancel during the second step of a solution run: the message says it was cancelled', budget: 420,
            tour: { do: 'Right-click **Contoso** > **Code Cleanup**; press **Cancel** on the progress once it says "Removing unused usings (2 of 3)".', expect: '"Code Cleanup of Contoso.slnx was cancelled", earlier steps stay changed; no third step.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await cleanupTree(ctx);
                await watchProgress(ctx);
                await L.contextMenu(win, tree, 'Contoso', ['Code Cleanup']);
                const progress = win.locator('.notification-toast').filter({ hasText: 'Removing unused usings (2 of 3)' }).first();
                ctx.record('cancel-reaches-second', await until(ctx, async () => await progress.count() > 0, 300), JSON.stringify(await progressSteps(ctx)));
                await progress.getByRole('button', { name: 'Cancel' }).click();
                const cancelled = await L.waitForToast(win, /Code Cleanup of Contoso\.slnx was cancelled/, 60);
                ctx.record('cancel-message', !!cancelled && /earlier steps stay changed/.test(await cancelled.innerText()), await toastText(ctx));
                ctx.record('cancel-no-third', !(await progressSteps(ctx)).some(step => step.includes('3 of 3')), JSON.stringify(await progressSteps(ctx)));
                await L.clearToasts(win);
            },
            expect: recorded(['cancel-reaches-second', 'cancel-message', 'cancel-no-third']),
        },
        {
            id: '9.34', title: 'Code Cleanup on the solution cleans the messy files of every project', budget: 600,
            tour: { do: 'Write the messy files again; right-click **Contoso** > **Code Cleanup**.', expect: '"Code Cleanup finished" counts the files; MessyTest.cs (a test project) and Messy2.cs are clean.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                // messy again: how much the cancelled run left to do depends on when Cancel landed (on CI it once took 9 s, step 2 had finished,
                // and this run found nothing to change)
                const { win, L } = ctx;
                for (const [file, text] of Object.entries(cleanupFiles(ctx))) if (/Messy\w*\.cs$/.test(file)) writeFileSync(ctx.at(file), text);
                const tree = await cleanupTree(ctx);
                await watchProgress(ctx);
                await L.contextMenu(win, tree, 'Contoso', ['Code Cleanup']);
                const done = await finished(ctx);
                ctx.record('solution-counts', !!done && /Code Cleanup finished: \d+ files? changed/.test(await done.innerText()), await toastText(ctx));
                ctx.record('solution-three-steps', (await progressSteps(ctx)).length === 3, JSON.stringify(await progressSteps(ctx)));
                ctx.record('solution-test-project', cleaned(raw(ctx, 'tests/Shop.Core.Tests/MessyTest.cs')), raw(ctx, 'tests/Shop.Core.Tests/MessyTest.cs'));
                ctx.record('solution-shop-core', cleaned(raw(ctx, 'src/Shop.Core/Catalog/Messy2.cs')), raw(ctx, 'src/Shop.Core/Catalog/Messy2.cs'));
                await L.clearToasts(win);
            },
            expect: recorded(['solution-counts', 'solution-three-steps', 'solution-test-project', 'solution-shop-core']),
        },
        {
            id: '9.35', title: 'In the editor: Ctrl+K, Ctrl+E saves a dirty C# file and cleans it; .NET: Code Cleanup from the palette too; not offered in a JSON file', budget: 600,
            tour: {
                do: 'Open the messy **Messy2.cs**, type at its end, press **Ctrl+K**, **Ctrl+E**; write it messy again and run **.NET: Code Cleanup** from the palette; open **Shop.Worker/appsettings.json** and type the same in the palette.',
                expect: 'The typed change is saved first and the editor shows the cleaned text, not dirty; the palette cleans it again; in the JSON file the palette has no .NET: Code Cleanup.',
                doc: 'docs/code-cleanup.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const messy2 = 'src/Shop.Core/Catalog/Messy2.cs';
                const original = cleanupFiles(ctx)[messy2];
                await fresh(ctx);
                writeFileSync(ctx.at(messy2), original);
                await cleanupOpen(ctx, 'Messy2.cs');
                const tab = win.locator('.tabs-container .tab').filter({ hasText: 'Messy2.cs' });
                ctx.record('editor-messy', await until(ctx, async () => /System\.Text/.test(await cleanupEditorText(ctx))), await cleanupEditorText(ctx));
                // a change at the end, not saved
                await win.locator('.editor-instance .view-lines').first().click();
                await win.keyboard.press('Control+End');
                await win.keyboard.type('// typed');
                ctx.record('editor-dirty', await until(ctx, async () => /\bdirty\b/.test(await tab.getAttribute('class', { timeout: 1000 }) ?? ''), 5));
                await win.keyboard.press('Control+k');
                await win.keyboard.press('Control+e');
                const done = await finished(ctx);
                ctx.record('editor-ctrl-k-e', !!done && /1 file changed/.test(await done.innerText()), await toastText(ctx));
                ctx.record('editor-saved-first', /\/\/ typed/.test(raw(ctx, messy2)) && cleaned(raw(ctx, messy2)), raw(ctx, messy2));
                ctx.record('editor-shows-cleaned', await until(ctx, async () => !/System\.Text/.test(await cleanupEditorText(ctx)) && !/\bdirty\b/.test(await tab.getAttribute('class', { timeout: 1000 }) ?? '')), await cleanupEditorText(ctx));
                await L.clearToasts(win);

                writeFileSync(ctx.at(messy2), original);
                ctx.record('editor-follows-file', await until(ctx, async () => /System\.Text/.test(await cleanupEditorText(ctx))), await cleanupEditorText(ctx));
                await palette(ctx, '.NET: Code Cleanup');
                const again = await finished(ctx);
                ctx.record('palette-cleans', !!again && cleaned(raw(ctx, messy2)), `${await toastText(ctx)} ${raw(ctx, messy2)}`);
                ctx.record('palette-editor-shows', await until(ctx, async () => !/System\.Text/.test(await cleanupEditorText(ctx))), await cleanupEditorText(ctx));
                await L.clearToasts(win);

                await cleanupOpen(ctx, 'Shop.Worker/appsettings.json');
                await palette(ctx, '.NET: Code Cleanup', false);
                const items = await L.quickItems(win);
                ctx.record('palette-not-in-json', !items.some(item => item.startsWith('.NET: Code Cleanup')), JSON.stringify(items));
                await win.keyboard.press('Escape');
                await fresh(ctx);
            },
            expect: recorded(['editor-messy', 'editor-dirty', 'editor-ctrl-k-e', 'editor-saved-first', 'editor-shows-cleaned', 'editor-follows-file', 'palette-cleans', 'palette-editor-shows', 'palette-not-in-json']),
        },
        {
            id: '9.36', title: 'shinobi.codeCleanup.severity: a rule set to suggestion is left alone with error and fixed with info', budget: 420,
            tour: { do: 'Set **shinobi.codeCleanup.severity** to error, Code Cleanup on **Severity/Var.cs**; then to info and again.', expect: 'With error: "nothing to change in Var.cs", `int count` stays; with info: `var count = 1;`.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const varCs = 'src/Shop.Core/Severity/Var.cs';
                const tree = await cleanupTree(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Severity']);
                writeCleanupSettings(ctx, { 'shinobi.codeCleanup.severity': 'error' });
                await win.waitForTimeout(2000); // deliberate: no state shows that the setting was read; a pause before the input (the step waits for the cleanup's toast)
                await L.contextMenu(win, tree, 'Var.cs', ['Code Cleanup']);
                const nothing = await finished(ctx);
                ctx.record('severity-error', !!nothing && /nothing to change in Var\.cs/.test(await nothing.innerText()) && /int count = 1;/.test(raw(ctx, varCs)), `${await toastText(ctx)} ${raw(ctx, varCs)}`);
                await L.clearToasts(win);
                writeCleanupSettings(ctx, { 'shinobi.codeCleanup.severity': 'info' });
                await win.waitForTimeout(2000); // deliberate: as above, no state shows that the setting was read
                await L.contextMenu(win, tree, 'Var.cs', ['Code Cleanup']);
                const done = await finished(ctx);
                ctx.record('severity-info', !!done && /var count = 1;/.test(raw(ctx, varCs)), `${await toastText(ctx)} ${raw(ctx, varCs)}`);
                await L.clearToasts(win);
                writeCleanupSettings(ctx);
            },
            expect: recorded(['severity-error', 'severity-info']),
        },
        {
            id: '9.37', title: 'A project on the 8.0 SDK (global.json): the unused using stays, and goes once the .editorconfig raises IDE0005 to warning', budget: 420,
            needs: ['sdk:8'],
            tour: { do: 'Add **src/Legacy8** to the solution; Code Cleanup on its **Program.cs**; add an .editorconfig with IDE0005 = warning and run it again.', expect: 'First `using System.Text;` stays; then it goes, Console.WriteLine stays.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const program = 'src/Legacy8/Program.cs';
                addToSolution(ctx, 'src/Legacy8/Legacy8.csproj');
                const tree = await cleanupTree(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Legacy8']);
                await L.settle(win, tree, 1000);
                await L.contextMenu(win, tree, 'Program.cs', ['Code Cleanup']);
                const first = await finished(ctx);
                ctx.record('sdk8-using-stays', !!first && /using System\.Text;/.test(raw(ctx, program)), `${await toastText(ctx)} ${raw(ctx, program)}`);
                await L.clearToasts(win);
                writeFileSync(ctx.at('src/Legacy8/.editorconfig'), lines('[*.cs]', 'dotnet_diagnostic.IDE0005.severity = warning'));
                await L.contextMenu(win, tree, 'Program.cs', ['Code Cleanup']);
                const second = await finished(ctx);
                ctx.record('sdk8-ide0005-goes', !!second && !/System\.Text/.test(raw(ctx, program)) && /Console\.WriteLine/.test(raw(ctx, program)), `${await toastText(ctx)} ${raw(ctx, program)}`);
                await L.clearToasts(win);
            },
            expect: recorded(['sdk8-using-stays', 'sdk8-ide0005-goes']),
        },
        {
            id: '9.38', title: 'A project that cannot restore: the error names the step; Show Output opens the Code Cleanup output with dotnet format\'s message', budget: 420,
            tour: { do: 'Add **src/Broken** (a package that does not exist) to the solution; Code Cleanup on **Broken**; press **Show Output**.', expect: '"Code Cleanup failed at "Removing unused usings"": Restore operation failed; the output starts with `> dotnet format whitespace`.', doc: 'docs/code-cleanup.md' },
            run: async ctx => {
                const { win, L } = ctx;
                addToSolution(ctx, 'src/Broken/Broken.csproj');
                const tree = await cleanupTree(ctx);
                await L.rowByName(tree, 'Broken').waitFor({ timeout: 30000 });
                await L.contextMenu(win, tree, 'Broken', ['Code Cleanup']);
                const failed = await L.waitForToast(win, /Code Cleanup failed at "Removing unused usings"/, 300);
                ctx.record('restore-error', !!failed && /Restore operation failed/.test(await failed.innerText()), await toastText(ctx));
                await failed?.getByRole('button', { name: 'Show Output' }).click();
                const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
                // The output shows the lines in view (the end, a stack trace): its start too, from Ctrl+Home inside it. The trace names the
                // dotnet-format sources only where the SDK has them (Linux); Microsoft.CodeAnalysis.Tools is in its frames everywhere
                const end = await until(ctx, async () => /dotnet-format|Microsoft\.CodeAnalysis\.Tools/.test(await output()) && await output(), 15);
                // the editor's box, not its .view-lines: the lines are as tall as the text and scrolled, so in a smaller window the middle of
                // .view-lines lies above the panel, on its title bar, and the click never lands
                await win.locator('.part.panel .monaco-editor').first().click();
                await win.keyboard.press('Control+Home');
                const start = await until(ctx, async () => /^> dotnet format/m.test(await output()) && await output(), 10);
                const seen = `${start || ''}\n${end || ''}`;
                ctx.record('show-output', /^> dotnet format whitespace/m.test(seen) && /Restore operation failed/.test(seen), seen.slice(0, 1500));
            },
            expect: recorded(['restore-error', 'show-output']),
        },
        {
            id: '9.39', title: 'Clean-up: Code Cleanup\'s files and projects gone, the solution and the sample\'s files as before 9.27', budget: 120, cleanup: '9.27',
            tour: { do: '(the sample as it was)', expect: 'No messy files, no Legacy8 or Broken in Contoso.slnx, every C# file as in the repository.' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.runCommand(ctx.win, 'View: Close Panel').catch(() => {});
                // the tracked files as at the tag (9.27 put it on before it wrote anything), what was added since removed; the new projects'
                // bin and obj too (ignored, so the clean leaves them)
                git(ctx.ws.folder, ['read-tree', '--reset', '-u', `refs/tags/${BEFORE_CLEANUP}`]);
                git(ctx.ws.folder, ['clean', '-q', '-fd']);
                for (const dir of ['src/Legacy8', 'src/Broken', 'src/Shop.Core/Severity', 'src/Shop.Worker/Jobs']) rmSync(ctx.at(dir), { recursive: true, force: true });
            },
            expect: [{
                id: '9.39/sample-back',
                check: async ctx => {
                    const slnx = raw(ctx, 'Contoso.slnx');
                    return { ok: sameAsSample(ctx) && !/Legacy8|Broken/.test(slnx) && !existsSync(ctx.at('src/Legacy8')), detail: sameAsSample(ctx) ? slnx : 'a C# file differs from the sample' };
                },
            }],
        },
        // ---- check-refactorings-load.mjs (#18): our refactorings load into the C# server ----
        {
            id: '9.40', title: 'Ctrl+. on a class lists our refactorings, no "cannot run in the language server" warning; the server took the build for its Roslyn', budget: 240,
            tour: {
                do: 'Open **src/Shop.Core/Catalog/Product.cs**, put the cursor on **Product**, press **Ctrl+.**.',
                expect: 'Extract superclass, Extract class and Extract members to partial class are listed; no warning that they cannot run in the language server.',
                doc: 'docs/enhanced-refactorings.md',
            },
            run: async ctx => {
                const { win } = ctx;
                await fresh(ctx);
                // Product.cs, the cursor on the class name: opened until its tab is the active one (Ctrl+P typed blind had opened nothing on
                // Windows in run 50481418173)
                await (await R()).cursorOnName(win, ctx.ws, 'src/Shop.Core/Catalog/Product.cs', 'public partial class Product', 'Product');
                // the server needs a moment after the load for code actions; Ctrl+. again until ours are there
                let items = [];
                const listed = async () => (await win.locator('.action-widget .monaco-list-row').allInnerTexts().catch(() => [])).map(item => item.trim());
                for (let attempt = 0; attempt < 12 && !items.some(item => /Extract superclass/.test(item)); attempt++) {
                    await win.keyboard.press('Control+.');
                    // up to 4 s for ours in the list, then Escape and Ctrl+. again
                    items = await listed();
                    for (let i = 0; i < 16 && !items.some(item => /Extract superclass/.test(item)); i++) { await win.waitForTimeout(250); items = await listed(); }
                    await win.keyboard.press('Escape');
                }
                ctx.record('ours-listed', ['Extract superclass', 'Extract class', 'Extract members to partial class'].every(title => items.some(item => item.startsWith(title))), JSON.stringify(items));
                const warnings = (await ctx.L.toasts(win)).filter(text => /cannot run in the language server/.test(text));
                ctx.record('no-warning', warnings.length === 0, JSON.stringify(warnings));
                // which build the server took: the one for its Roslyn, named once (the extension's debug log: the chapter's launch.args)
                const version = roslynVersion(ctx);
                const newApi = !!version && (version[0] > 5 || (version[0] === 5 && version[1] >= 13));
                const took = [...sessionLog(ctx, 'Shinobi .NET Studio').matchAll(/The server took the handlers of (.+)$/gm)].map(m => m[1].trim());
                const expected = newApi ? /[\\/]roslyn-5\.13[\\/]Shinobi\.Refactorings\.dll$/ : /[\\/]server-extension[\\/]Shinobi\.Refactorings\.dll$/;
                ctx.record('build-for-roslyn', took.length > 0 && took.every(path => expected.test(path)), `Roslyn ${version?.join('.') ?? '?'}: ${JSON.stringify(took)}`);
                const csharp = sessionLog(ctx, 'C#');
                const conflict = csharp.split('\n').filter(line => /conflicts with extension loaded from/.test(line));
                ctx.record('no-conflict', conflict.length === 0, conflict.join('\n').slice(0, 300));
                // only for a 5.13+ server (the old check asked it there only): on an older one the build for older servers is the one activated
                const failed = newApi ? csharp.split('\n').filter(line => /ReflectionTypeLoadException/.test(line)) : [];
                ctx.record('no-type-load-error', failed.length === 0, newApi ? failed.join('\n').slice(0, 300) : `Roslyn ${version?.join('.') ?? '?'}: not asked`);
                await fresh(ctx);
            },
            expect: recorded(['ours-listed', 'no-warning', 'build-for-roslyn', 'no-conflict', 'no-type-load-error']),
        },
        // ---- check-rename-symbol-file.mjs (#19): Rename Symbol from the palette renames the file too ----
        {
            id: '9.41', title: 'Rename Symbol from the palette on a class named like its file offers to rename the file; Yes renames it; typing asks nothing', budget: 300, detour: true,
            tour: {
                do: 'Add **src/Shop.Core/Gadget.cs** (class Gadget) and open it; type a letter into the name and undo; then **Rename Symbol** from the palette to Widget and answer **Yes**.',
                expect: 'Typing asks nothing; the rename asks to rename Gadget.cs to Widget.cs; the file and its tab become Widget.cs.',
                doc: 'docs/enhanced-refactorings.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                writeFileSync(ctx.at(GADGET), 'namespace Shop.Core;\n\npublic class Gadget\n{\n    public int Size { get; set; }\n}\n');
                await quickOpen(ctx, GADGET);
                await win.keyboard.press('Control+f');
                await win.keyboard.type('class Gadget');
                await win.keyboard.press('Escape');
                await win.keyboard.press('ArrowRight');
                await win.keyboard.press('ArrowLeft');
                // typing into the name is no rename: no question
                await win.keyboard.type('X');
                await win.waitForTimeout(3000); // deliberate: no question may come within 3 s (nothing to wait for)
                ctx.record('typing-asks-nothing', !(await L.toasts(win)).some(text => /rename the file/.test(text)), JSON.stringify(await L.toasts(win)));
                await win.keyboard.press('Control+z');
                await win.waitForTimeout(1000); // deliberate: the undo lands in the editor before the palette opens (nothing shows it)
                // Rename Symbol from the palette; the server needs a moment for the new file, so it is tried again
                let question;
                for (let attempt = 0; attempt < 6 && !question; attempt++) {
                    await L.runCommand(win, 'Rename Symbol');
                    await win.waitForTimeout(2000); // deliberate: the rename box opens without a sign Playwright could wait on here (as the check had)
                    await win.keyboard.press('Control+a');
                    await win.keyboard.type('Widget');
                    await win.keyboard.press('Enter');
                    question = await L.waitForToast(win, /rename the file/, 12);
                    if (!question) { await win.keyboard.press('Escape'); await win.waitForTimeout(3000); } // deliberate: the pause of the retry loop above
                }
                ctx.record('question-shows', !!question && /Gadget\.cs.*Widget\.cs/.test((await question.innerText()).replace(/\s+/g, ' ')), JSON.stringify(await L.toasts(win)));
                if (question) await question.getByRole('button', { name: 'Yes' }).click();
                const widget = ctx.at('src/Shop.Core/Widget.cs');
                ctx.record('file-renamed', await ctx.waitFor(() => existsSync(widget) && !existsSync(ctx.at(GADGET)), 10, 500));
                const tabs = async () => (await win.locator('.tab .label-name').allInnerTexts().catch(() => [])).join(' ');
                ctx.record('tab-follows', await ctx.waitFor(async () => /Widget\.cs/.test(await tabs()), 10), await tabs());
            },
            expect: recorded(['typing-asks-nothing', 'question-shows', 'file-renamed', 'tab-follows']),
        },
        // ---- check-refactor-real-solution.mjs, its Contoso part: Use Base Type counts on a real solution, the extension host answers meanwhile ----
        {
            id: '9.42', title: 'Use Base Type on BulkDiscount counts its declarations; Show Error List answers within 10 s while it counts; Cancel changes nothing', budget: 420, detour: true,
            tour: {
                do: 'Add **Shop.Core/Pricing/Checkout.cs** (BulkDiscount as two public parameters, a field and a local); Ctrl+. on **BulkDiscount** > **Use base type where possible...**; at once run **Show Error List** from the palette; then **Cancel**.',
                expect: 'The Error List opens within 10 s; IDiscount counts every declaration of BulkDiscount, the two parameters of public methods among them; Cancel leaves Checkout.cs as it was.',
                doc: 'docs/enhanced-refactorings.md',
            },
            run: async ctx => {
                const { win, ws, L } = ctx;
                const r = await R();
                await fresh(ctx);
                const checkout = 'src/Shop.Core/Pricing/Checkout.cs';
                writeFileSync(ctx.at(checkout), [
                    'namespace Shop.Core.Pricing;', '',
                    'public class Checkout', '{',
                    '    private readonly BulkDiscount _bulk = new BulkDiscount();', '',
                    '    public decimal First(BulkDiscount discount, decimal total) => discount.Amount(total, 10);', '',
                    '    public decimal Second(BulkDiscount discount) => discount.Amount(100m, 10) + _bulk.Amount(100m, 10);', '',
                    '    internal decimal Third()', '    {',
                    '        BulkDiscount local = new BulkDiscount();',
                    '        return local.Amount(50m, 20);',
                    '    }', '}', '',
                ].join('\n'));
                // the declarations of BulkDiscount in the C# files (a parameter, a local or a field: the type followed by a name)
                const declarations = [];
                const walk = dir => {
                    for (const entry of readdirSync(dir)) {
                        const full = join(dir, entry);
                        if (statSync(full).isDirectory()) { if (!['bin', 'obj', '.git'].includes(entry)) walk(full); }
                        else if (entry.endsWith('.cs')) for (const match of readFileSync(full, 'utf8').matchAll(/\bBulkDiscount\s+(_?\w+)\s*[,)=;]/g)) declarations.push(`${entry}: ${match[0]}`);
                    }
                };
                walk(ws.folder);
                const publicParameters = declarations.filter(text => /discount\s*[,)]/.test(text)).length;
                ctx.note(`declarations of BulkDiscount: ${json(declarations)}`);
                ctx.record('server-loaded', await csharpSettled(ctx));
                await win.waitForTimeout(5000); // deliberate: nothing shows that the server has read the new Checkout.cs; a pause before Ctrl+.
                await r.cursorOnName(win, ws, 'src/Shop.Core/Pricing/Discounts/BulkDiscount.cs', 'public class BulkDiscount', 'BulkDiscount');
                await r.runCodeAction(win, /^Use base type where possible\.\.\./, 15);
                // right away, while the form counts: a command of ours runs (the extension host is not blocked)
                const started = Date.now();
                await win.keyboard.press('Control+Shift+p');
                await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await win.keyboard.type('Show Error List');
                await win.locator('.quick-input-list .monaco-list-row', { hasText: 'Show Error List' }).first().waitFor({ timeout: 5000 }).catch(() => {});
                await win.keyboard.press('Enter');
                const list = await L.findFrame(win, /\d+ Errors?/, 30);
                const answered = (Date.now() - started) / 1000;
                ctx.record('error-list-answers', !!list && answered < 10, `${answered.toFixed(1)} s`);
                const frame = await r.refactorForm(win, /Use Base Type/);
                const target = frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: /^IDiscount \(/ }) });
                const text = (await target.innerText().catch(() => '')).replace(/\s+/g, ' ');
                const places = Number(/(\d+) places?/.exec(text)?.[1] ?? -1);
                const inPublic = Number(/(\d+) in the parameters of public methods/.exec(text)?.[1] ?? 0);
                ctx.record('counts-declarations', places === declarations.length, `${text} (${declarations.length} declarations)`);
                ctx.record('counts-public-parameters', inPublic === publicParameters, `${text} (${publicParameters} public parameters)`);
                await r.clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
                ctx.record('cancel-changes-nothing', readFileSync(ctx.at(checkout), 'utf8').includes('First(BulkDiscount discount'));
                await fresh(ctx);
            },
            expect: recorded(['server-loaded', 'error-list-answers', 'counts-declarations', 'counts-public-parameters', 'cancel-changes-nothing']),
        },
    ],
};
