// The C# extension side tours, S-microsoft-csharp and S-open-vsx-csharp: Contoso with one C# extension only, Microsoft's
// (ms-dotnettools.csharp: `launch: { csharp: true, microsoftOnly: true }`, linked from ~/.vscode/extensions or PW_MS_EXTENSIONS; CI installs it
// with ci-install-csharp.mjs) or the Open VSX one (muhammad-sammy.csharp: `csharp: 'open-vsx'`, from ~/.vscode-oss; CI:
// ci-install-csharp.mjs open-vsx). The main chapters run with whichever is installed (locally the Open VSX one, the one Code - OSS gets;
// on CI Microsoft's): these tours make each one explicit on every system.
// - the solution loads in the extension's language server, without the notification that a C# extension is needed;
// - the Error List is live for open files with its diagnostics (lib-error-list-live.mjs, which check-error-list-live.mjs and
//   check-error-list-live-open-vsx.mjs run): after a build CS0168 and CS8602, CS0168 fixed in the open Order.cs leaves without a build and
//   does not come back when the file is saved and closed, an error typed back in shows without a build and stays once closed, the next
//   build lists the build's result;
// - the enhanced refactorings load into its server: Ctrl+. on IDiscount offers Convert interface to abstract class... and its form.
// Not here: debugging with vsdbg, which runs only in Microsoft's VS Code (chapter 7 does it on CI, where VS Code is Microsoft's); the
// Exception Settings and Debug Console checks with each debugger stay old checks.
// Not a chapter itself (side/microsoft-csharp.mjs and side/open-vsx-csharp.mjs are): no lib.mjs at the top level all the same (list-ids.mjs).
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { csharpSettled, debugOutput, fresh, json, quickOpen } from './steps-lib.mjs';

const R = () => import('../lib-refactor.mjs');

const ORDER = 'src/Shop.Core/Orders/Order.cs';
const IDISCOUNT = 'src/Shop.Core/Pricing/Discounts/IDiscount.cs';
/** Shop.Core's Debug output (the framework of the copy: frameworks.mjs) */
const dll = () => debugOutput('src/Shop.Core', 'Shop.Core');
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The Error List's frame (opened by Show Error List) */
async function errorList(ctx) {
    await ctx.L.runCommand(ctx.win, 'Show Error List');
    let found;
    await ctx.waitFor(async () => {
        for (const f of ctx.win.frames()) if (await f.locator('table tbody tr.row').count().catch(() => 0) > 0) { found = f; return true; }
        return false;
    }, 60);
    if (!found) throw new Error('the Error List shows no rows');
    return found;
}
const codes = async list => (await list.locator('tbody tr.row td:nth-child(2)').allInnerTexts()).map(t => t.trim()).sort();
/** Until the Error List lists exactly `expected` (codes, sorted); the codes it lists then */
async function listed(ctx, list, expected, seconds = 60) {
    let now = [];
    await ctx.waitFor(async () => json(now = await codes(list)) === json(expected), seconds);
    return now;
}
/**
 * Whether the Error List lists exactly `expected` once `seconds` have passed (what must not change has nothing to wait for: watched over
 * the time, as the old check's pause, and judged by the end); a change on the way is noted
 */
async function settlesAt(ctx, list, expected, seconds) {
    const end = Date.now() + seconds * 1000;
    const seen = [];
    let now = [];
    await ctx.waitFor(async () => {
        now = await codes(list);
        if (json(now) !== seen.at(-1)) seen.push(json(now));
        return Date.now() >= end;
    }, seconds + 5, 250);
    if (seen.length > 1) ctx.note(`the Error List went ${seen.join(' -> ')}`);
    return json(now) === json(expected);
}
async function goToLine(ctx, line) {
    await ctx.win.keyboard.press('Control+g');
    await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await ctx.win.keyboard.type(String(line));
    await ctx.win.keyboard.press('Enter');
    await ctx.win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}
const orderMarked = async ctx => {
    const tree = await ctx.tree();
    return await ctx.L.rowByName(tree, 'Order.cs').locator('.diagnostic-warning').count();
};
const linked = ctx => { const dir = join(ctx.ws.work, 'extensions'); return existsSync(dir) ? readdirSync(dir).filter(n => /csharp-/.test(n)) : []; };

const KINDS = {
    microsoft: {
        id: 'S-microsoft-csharp', title: 'Microsoft\'s C# extension', launch: { csharp: true, microsoftOnly: true, ownHome: true },
        own: 'ms-dotnettools.csharp-', other: 'muhammad-sammy.', name: 'Microsoft\'s C# extension', install: 'Install **C#** (ms-dotnettools.csharp) from the Marketplace instead of the Open VSX one',
    },
    'open-vsx': {
        id: 'S-open-vsx-csharp', title: 'The Open VSX C# extension', launch: { csharp: 'open-vsx', ownHome: true },
        own: 'muhammad-sammy.csharp-', other: 'ms-dotnettools.csharp-', name: 'The Open VSX C# extension', install: 'Install **C#** (muhammad-sammy.csharp) from Open VSX instead of Microsoft\'s',
    },
};

/** The tour with one C# extension: `kind` is 'microsoft' or 'open-vsx' */
export function csharpTour(kind) {
    const k = KINDS[kind];
    const S = k.id;
    return {
        id: S, title: k.title, from: 'contoso',
        launch: k.launch,
        leaves: `Contoso built with ${k.name.replace(/^The /, 'the ')}, Order.cs as in the sample`,
        steps: [
            {
                id: `${S}.1`, title: `${k.name} loads the solution; no notification that a C# extension is needed`, budget: 300,
                tour: {
                    do: `${k.install}; open Contoso.`,
                    expect: 'The C# language server loads the solution; the Solution Explorer does not ask for a C# extension.',
                    doc: 'docs/troubleshooting.md',
                },
                run: async ctx => {
                    const r = await R();
                    await ctx.tree();
                    ctx.state.loaded = await r.waitForCSharp(ctx.ws, ctx.win);
                    ctx.state.toasts = await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []);
                },
                expect: [
                    { id: `${S}.1/only-this-one`, check: async ctx => ({ ok: linked(ctx).some(n => n.startsWith(k.own)) && !linked(ctx).some(n => n.startsWith(k.other)), detail: json(linked(ctx)) }) },
                    { id: `${S}.1/solution-loaded`, check: async ctx => ({ ok: ctx.state.loaded, detail: 'no "Completed (re)load" in the C# log' }) },
                    { id: `${S}.1/no-csharp-notification`, check: async ctx => ({ ok: !ctx.state.toasts.some(t => /C# extension/i.test(t) && /need|install/i.test(t) && !/netcoredbg\) is not executable/.test(t)), detail: json(ctx.state.toasts) }) },
                ],
            },
            {
                id: `${S}.2`, title: 'After a build the Error List lists CS0168 and CS8602; the tree marks Order.cs', budget: 600,
                tour: { do: 'Press **Ctrl+Shift+B**; run **Show Error List**.', expect: 'CS0168 (Order.cs) and CS8602 (PriceCalculator.cs); Order.cs marked in the tree.', doc: 'docs/error-list.md' },
                run: async ctx => {
                    // the server's own restore first: on a cold package folder (Contoso's packages not extracted yet: the side lane on Windows)
                    // a build during it failed in NuGet.targets, "Cannot create a file when that file already exists" (two restores extracting
                    // the same package), and wrote no Shop.Core.dll (runs 51715702485, 51752703118)
                    if (!await csharpSettled(ctx, 300)) ctx.note('the C# server did not finish loading and restoring the solution');
                    await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                    await ctx.win.keyboard.press('Control+Shift+b');
                    if (!await ctx.waitFor(() => existsSync(ctx.at(dll())), 420, 1000)) throw new Error('the build wrote no Shop.Core.dll');
                    const list = await errorList(ctx);
                    ctx.state.codes = await listed(ctx, list, ['CS0168', 'CS8602'], 90);
                    await ctx.L.expandPath(ctx.win, await ctx.tree(), ['Contoso', 'src', 'Shop.Core', 'Orders']);
                    await ctx.waitFor(async () => await orderMarked(ctx) > 0, 20);
                },
                expect: [
                    { id: `${S}.2/two-warnings`, check: async ctx => ({ ok: json(ctx.state.codes) === '["CS0168","CS8602"]', detail: json(ctx.state.codes) }) },
                    { id: `${S}.2/tree-marks-order`, check: async ctx => ({ ok: await orderMarked(ctx) > 0, detail: 'Order.cs has no warning mark' }) },
                ],
            },
            {
                id: `${S}.3`, title: 'CS0168 fixed in the open Order.cs leaves the Error List and the tree without a build; saved and closed it stays away', budget: 180,
                tour: {
                    do: 'Double-click CS0168; delete the line `int unused;` (**Ctrl+Shift+K**), no build; save and close the file.',
                    expect: 'Opened, CS0168 stays listed throughout (#204); deleted, it leaves at once (CS8602 of the file not opened stays) and the tree no longer marks Order.cs; saved and closed, it does not come back.',
                    doc: 'docs/error-list.md#where-the-entries-come-from',
                },
                run: async ctx => {
                    const list = await errorList(ctx);
                    await list.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
                    // the language server reports on the opened file: the list must not change meanwhile, not even for a moment (#204:
                    // sampled every 100 ms for 5 s; the build's entry must not leave while the server's first report parts for the file,
                    // an empty one before its compiler warnings, arrive)
                    const seen = [json(await codes(list))];
                    await ctx.waitFor(async () => {
                        const now = json(await codes(list));
                        if (now !== seen.at(-1)) seen.push(now);
                        return false;
                    }, 5, 100);
                    ctx.state.openedKeeps = seen.length === 1 && seen[0] === json(['CS0168', 'CS8602']);
                    ctx.state.openedSeen = seen.join(' -> ');
                    await goToLine(ctx, 15);
                    await ctx.win.keyboard.press('Control+Shift+k');
                    ctx.state.fixed = await listed(ctx, list, ['CS8602']);
                    await ctx.waitFor(async () => await orderMarked(ctx) === 0, 10);
                    ctx.state.unmarked = await orderMarked(ctx) === 0;
                    await ctx.win.keyboard.press('Control+s');
                    await ctx.file(ORDER, text => !/int unused;/.test(text), 15);
                    await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
                    ctx.state.closedKeeps = await settlesAt(ctx, list, ['CS8602'], 6);
                    ctx.state.closedUnmarked = await orderMarked(ctx) === 0;
                },
                expect: [
                    { id: `${S}.3/opened-still-listed`, check: async ctx => ({ ok: ctx.state.openedKeeps, detail: ctx.state.openedSeen }) },
                    { id: `${S}.3/fixed-leaves`, check: async ctx => ({ ok: json(ctx.state.fixed) === '["CS8602"]', detail: json(ctx.state.fixed) }) },
                    { id: `${S}.3/tree-unmarked`, check: async ctx => ({ ok: ctx.state.unmarked && ctx.state.closedUnmarked, detail: `fixed ${ctx.state.unmarked}, closed ${ctx.state.closedUnmarked}` }) },
                    { id: `${S}.3/closed-stays-away`, check: async ctx => ({ ok: ctx.state.closedKeeps, detail: 'CS0168 came back after the file was saved and closed' }) },
                ],
            },
            {
                id: `${S}.4`, title: 'An error typed into the open file is listed without a build, once with two editors, and stays when closed', budget: 180,
                tour: {
                    do: 'Open Order.cs, type `int unused2;` at line 15 and save; split the editor and close one; close all editors.',
                    expect: 'CS0168 is listed again without a build, once; closed, it stays, and it is the typed one (unused2).',
                    doc: 'docs/error-list.md#where-the-entries-come-from',
                },
                run: async ctx => {
                    const list = await errorList(ctx);
                    await quickOpen(ctx, ORDER);
                    await goToLine(ctx, 15);
                    await ctx.win.keyboard.press('Home');
                    await ctx.win.keyboard.type('int unused2;');
                    await ctx.win.keyboard.press('Enter');
                    ctx.state.typed = await listed(ctx, list, ['CS0168', 'CS8602']);
                    await ctx.win.keyboard.press('Control+s');
                    await ctx.file(ORDER, text => /int unused2;/.test(text), 15);
                    const orderTabs = () => ctx.win.locator('.tab[aria-label*="Order.cs"]').count();
                    await ctx.L.runCommand(ctx.win, 'View: Split Editor Right');
                    ctx.state.two = await ctx.waitFor(async () => await orderTabs() === 2, 10);
                    await ctx.L.closeActiveEditor(ctx.win);
                    await ctx.waitFor(async () => await orderTabs() === 1, 10);
                    ctx.state.oneClosedKeeps = await settlesAt(ctx, list, ['CS0168', 'CS8602'], 4);
                    await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
                    ctx.state.closedKeeps = await settlesAt(ctx, list, ['CS0168', 'CS8602'], 6);
                    ctx.state.row = await list.locator('tbody tr.row', { hasText: 'CS0168' }).innerText().then(t => t.replace(/\s+/g, ' '), () => '');
                },
                expect: [
                    { id: `${S}.4/typed-listed`, check: async ctx => ({ ok: json(ctx.state.typed) === '["CS0168","CS8602"]', detail: json(ctx.state.typed) }) },
                    { id: `${S}.4/two-editors-once`, check: async ctx => ({ ok: ctx.state.two && ctx.state.oneClosedKeeps, detail: `two editors ${ctx.state.two}, kept ${ctx.state.oneClosedKeeps}` }) },
                    { id: `${S}.4/closed-stays`, check: async ctx => ({ ok: ctx.state.closedKeeps && /unused2/.test(ctx.state.row), detail: ctx.state.row }) },
                ],
            },
            {
                id: `${S}.5`, title: 'The next build lists the build\'s result; Order.cs back as in the sample', budget: 600,
                tour: { do: 'Press **Ctrl+Shift+B**; then put Order.cs back (delete the typed line).', expect: 'After the build: CS0168 and CS8602 from the build.', doc: 'docs/error-list.md' },
                run: async ctx => {
                    const list = await errorList(ctx);
                    const before = statSync(ctx.at(dll())).mtimeMs;
                    await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                    await ctx.win.keyboard.press('Control+Shift+b');
                    ctx.state.rebuilt = await ctx.waitFor(() => statSync(ctx.at(dll())).mtimeMs !== before, 420, 1000);
                    ctx.state.codes = await listed(ctx, list, ['CS0168', 'CS8602'], 120);
                    await fresh(ctx);
                    writeFileSync(ctx.at(ORDER), readFileSync(join(ctx.L.repo, 'scripts/screenshots/sample', ORDER), 'utf8'));
                },
                expect: [
                    { id: `${S}.5/build-result`, check: async ctx => ({ ok: ctx.state.rebuilt && json(ctx.state.codes) === '["CS0168","CS8602"]', detail: `rebuilt ${ctx.state.rebuilt}, ${json(ctx.state.codes)}` }) },
                    { id: `${S}.5/order-back`, check: async ctx => ({ ok: (await ctx.file(ORDER, text => !/unused2/.test(text), 10)).ok, detail: 'Order.cs still has unused2' }) },
                ],
            },
            {
                id: `${S}.6`, title: 'The enhanced refactorings load into its language server: Ctrl+. on IDiscount offers Convert interface to abstract class...', budget: 300,
                tour: {
                    do: 'Open **IDiscount.cs**, put the cursor on **IDiscount**, press **Ctrl+.** and pick **Convert interface to abstract class...**; Cancel.',
                    expect: 'The entry is listed and opens its form; Cancel changes nothing.',
                    doc: 'docs/enhanced-refactorings.md#convert-abstract-class--interface',
                },
                run: async ctx => {
                    const r = await R();
                    const entry = /^Convert interface to abstract class\.\.\./;
                    await r.cursorOnName(ctx.win, ctx.ws, IDISCOUNT, 'public interface IDiscount', 'IDiscount');
                    ctx.state.items = await r.codeActions(ctx.win, entry, 15);
                    await ctx.win.keyboard.press('Escape');
                    ctx.state.before = readFileSync(ctx.at(IDISCOUNT), 'utf8');
                    await r.runCodeAction(ctx.win, entry, 10);
                    const heading = new RegExp(escapeRegExp('Convert to Abstract Class'));
                    const form = await r.refactorForm(ctx.win, heading);
                    ctx.state.heading = (await form.locator('h1').innerText().catch(() => '')).trim();
                    await r.clickClosing(form.getByRole('button', { name: 'Cancel', exact: true }));
                    ctx.state.closed = await r.formClosed(ctx.win, heading);
                    await fresh(ctx);
                },
                expect: [
                    { id: `${S}.6/entry-offered`, check: async ctx => ({ ok: ctx.state.items.some(i => /^Convert interface to abstract class\.\.\./.test(i)), detail: json(ctx.state.items) }) },
                    { id: `${S}.6/form-opens`, check: async ctx => ({ ok: ctx.state.heading === 'Convert to Abstract Class', detail: ctx.state.heading }) },
                    { id: `${S}.6/cancel-changes-nothing`, check: async ctx => ({ ok: ctx.state.closed && readFileSync(ctx.at(IDISCOUNT), 'utf8') === ctx.state.before, detail: `closed ${ctx.state.closed}` }) },
                ],
            },
        ],
    };
}
