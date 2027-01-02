// Side tour S-namespaces: namespaces that follow a move, on a fresh copy of Contoso with the C# extension (the language server renames
// the references) and a HOME of its own. Lift and shift of three old checks, each check(...) a ctx.record of the step that does its part:
//
// - check-drag-drop-namespaces.mjs (S-namespaces.2-5): a C# file dragged onto a folder of another project moves and asks about the new
//   namespace (the pointer `move`, only the target highlighted); dropped on a file it goes into that file's folder; with Ctrl it is copied
//   and nothing is asked; a folder with three C# files asks once.
// - check-namespace-after-move.mjs (S-namespaces.6-10): Cut/Paste of a folder asks once (Update All / Review Each / Skip), Review Each asks
//   per file, a single file asks about that file, Copy/Paste asks nothing, a folder rename asks only when the namespaces do not fit; with the
//   server loaded and IDE0130 on, Update All also changes the `using` of the file that uses the moved types and Shop.Core builds.
// - check-sync-namespaces.mjs (S-namespaces.11-16): Sync Namespaces with IDE0130 on (a folder, a second run, a project, Cancel of 25
//   files), and without IDE0130 in .editorconfig (the server's refactoring all the same; a partial type in two files gets no fix).
//
// Not here: the two parts of the old checks that ran WITHOUT a C# extension (namespace-after-move "without a C# extension: the warning",
// sync-namespaces "no C# extension"): this side tour starts with the C# extension. Their steps are `withoutCSharpSteps(...)` below, for a
// side tour that starts without one (S-drag-drop); their coverage entries go into that side tour's file.
//
// Fixtures -> how they enter the chain: the old checks wrote their C# files before VS Code started (prepareWorkspace(settings, files)); here
// S-namespaces.1 writes the files every part shares (Single/S.cs, Inventory/A-C.cs) and each step writes its own, as a detour (the workspace
// is the mark before it afterwards). The project file is written again after new files (the same text): on Windows the C# server noticed
// new files only by a change of the project file (chapter 2's 2.12). The old checks' 20 s wait for the server is csharpSettled.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeFileWhenFree } from '../../files.mjs';
import { writeFiles as writeAll } from '../helpers/p7.mjs';
import { git } from '../runner/checkpoints.mjs';
import { collapseAll, csharpSettled, fresh, json, recorded, runIn } from '../steps-lib.mjs';

const ID = 'S-namespaces';
const DOC = 'docs/solution-explorer.md';
const SYNC_DOC = 'docs/sync-namespaces.md';
const CORE_PROJECT = 'src/Shop.Core/Shop.Core.csproj';
const WORKER_PROJECT = 'src/Shop.Worker/Shop.Worker.csproj';

const cs = (ns, cls, extra = '') => `namespace ${ns};\n\npublic class ${cls} { ${extra} }\n`;
// check-drag-drop-namespaces' files (Inventory is also check-namespace-after-move's: the same text)
const SHARED = {
    'src/Shop.Core/Single/S.cs': cs('Shop.Core.Single', 'SItem'),
    'src/Shop.Core/Inventory/A.cs': cs('Shop.Core.Inventory', 'AItem'),
    'src/Shop.Core/Inventory/B.cs': cs('Shop.Core.Inventory', 'BItem'),
    'src/Shop.Core/Inventory/C.cs': cs('Shop.Core.Inventory', 'CItem'),
};
// check-namespace-after-move's
const SUGGESTION = { '.editorconfig': 'root = true\n\n[*.cs]\ndotnet_diagnostic.IDE0130.severity = suggestion\n' };
const USES = { 'src/Shop.Core/Catalog/UsesInventory.cs': 'using Shop.Core.Inventory;\n\nnamespace Shop.Core.Catalog;\n\npublic class UsesInventory { public AItem Item = new(); }\n' };
// IDE0130 is an analyzer diagnostic: without a full-solution scope the server reports it for open files only (the old check's settings)
const FULL_SOLUTION = { 'dotnet.backgroundAnalysis.analyzerDiagnosticsScope': 'fullSolution', 'dotnet.backgroundAnalysis.compilerDiagnosticsScope': 'fullSolution' };
const IDE0130 = { '.editorconfig': 'root = true\n\n[*.cs]\ndotnet_diagnostic.IDE0130.severity = warning\ndotnet_style_namespace_match_folder = true\n' };
const USES_BOTH = {
    'src/Shop.Core/Catalog/UsesInventory.cs': 'using Shop.Core.Inventory;\n\nnamespace Shop.Core.Catalog;\n\npublic class UsesInventory\n{\n    public AItem Item { get; } = new();\n    public BItem Other { get; } = new();\n}\n',
    'src/Shop.Core/Probe/Probe.cs': 'namespace Shop.Core.NotProbe;\n\npublic class Probe\n{\n}\n',
};
// check-sync-namespaces'
const BILLING = {
    'src/Shop.Core/Billing/Invoice.cs': 'namespace Shop.Core.Wrong;\n\npublic class Invoice\n{\n    public decimal Total { get; set; }\n}\n',
    'src/Shop.Core/Billing/Tax/TaxRule.cs': 'namespace Shop.Core.Old\n{\n    public class TaxRule\n    {\n        public decimal Rate { get; set; }\n    }\n}\n',
    'src/Shop.Core/Billing/Fine.cs': 'namespace Shop.Core.Billing;\n\npublic class Fine\n{\n}\n',
    'src/Shop.Core/Catalog/UsesInvoice.cs': 'using Shop.Core.Wrong;\n\nnamespace Shop.Core.Catalog;\n\npublic class UsesInvoice\n{\n    public Invoice Invoice { get; } = new();\n}\n',
    'src/Shop.Core/Catalog/UsesTax.cs': 'namespace Shop.Core.Catalog;\n\npublic class UsesTax\n{\n    public Shop.Core.Old.TaxRule Rule { get; } = new();\n}\n',
};
const WORKER = { 'src/Shop.Worker/Jobs/Job.cs': 'namespace Shop.Worker.Elsewhere;\n\npublic class Job\n{\n}\n' };
const BULK = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`src/Shop.Core/Bulk/Item${i + 1}.cs`, `namespace Shop.Core.NotBulk;\n\npublic class Item${i + 1}\n{\n}\n`]));
const NO_IDE0130 = {
    '.editorconfig': 'root = true\n\n[*.cs]\nindent_style = space\n',
    'src/Shop.Core/Probe/Probe.cs': 'namespace Shop.Core.NotProbe;\n\npublic class Probe\n{\n}\n',
    // a partial type with parts in two files: the refactoring leaves both out
    'src/Shop.Core/Parts/Half.cs': 'namespace Shop.Core.NotParts;\n\npublic partial class Half\n{\n}\n',
    'src/Shop.Core/Parts/Half.More.cs': 'namespace Shop.Core.NotParts;\n\npublic partial class Half\n{\n    public int More { get; set; }\n}\n',
};

const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const has = (ctx, path) => existsSync(ctx.at('src', path));
const flat = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/**
 * Writes the files (path in the workspace -> text), then the project files of the projects they are in again with the same text: the C#
 * server takes new files in at a change of the project file (on Windows it did not notice them otherwise, chapter 2's 2.12)
 */
async function writeFiles(ctx, files) {
    await writeAll(ctx, files);
    for (const project of [CORE_PROJECT, WORKER_PROJECT]) {
        const dir = dirname(project);
        if (Object.keys(files).some(path => path.startsWith(`${dir}/`))) await writeFileWhenFree(ctx.at(project), readFileSync(ctx.at(project), 'utf8'), { seconds: 60 });
    }
}

/** The workspace settings (.vscode/settings.json) with these on top */
function addSettings(ctx, settings) {
    const file = ctx.at('.vscode', 'settings.json');
    let now = {};
    try { now = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...now, ...settings }, null, 2));
}

/** The C# extension's log of this VS Code start (the newest session folder of the profile), '' without one */
function csharpLog(ctx) {
    const logs = join(ctx.ws.work, 'profile', 'logs');
    const newest = existsSync(logs) ? readdirSync(logs).filter(name => /^\d{8}T\d{6}$/.test(name)).sort().pop() : undefined;
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry === 'C#.log') out.push(readFileSync(full, 'utf8'));
        }
    };
    if (newest) walk(join(logs, newest));
    return out.join('\n');
}

/** Every editor closed, the tree collapsed, then the rows opened (each name the first row with it, as the old checks' expandPath) */
async function start(ctx, path) {
    await fresh(ctx);
    const tree = await ctx.tree();
    await collapseAll(ctx, tree);
    await ctx.L.expandPath(ctx.win, tree, path);
    return tree;
}

// the question's text as a failure's detail: { timeout: 1000 } where none is expected (the default 30 s wait for a dialog that is not
// there made each "nothing is asked" step 30 s longer)
const dialog = ctx => ctx.win.locator('.monaco-dialog-box');
const dialogText = async ctx => { await dialog(ctx).waitFor({ timeout: 20000 }); return flat(await dialog(ctx).innerText()); };
const dialogButtons = ctx => dialog(ctx).locator('.dialog-buttons a, .dialog-buttons .monaco-button, .dialog-buttons button').allInnerTexts();
/** Whether a question comes within `seconds` (for "nothing is asked": the wait is the assertion) */
const asked = (ctx, seconds) => ctx.waitFor(async () => await dialog(ctx).count() > 0, seconds, 250);
const toastOf = async toast => toast ? flat(await toast.innerText()) : '';
const toastTexts = async ctx => json(await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []));

/** Selects the row (a click, then its selection) */
async function select(ctx, tree, name) {
    const row = ctx.L.rowByName(tree, name);
    await row.click();
    await ctx.waitFor(async () => /\bselected\b/.test(await row.getAttribute('class', { timeout: 1000 }).catch(() => '')), 5, 200);
}

/** Cut (or copy) the row `from` and paste it onto the row `to`, with the keys */
async function clipboard(ctx, tree, from, to, key = 'x') {
    await select(ctx, tree, from);
    await ctx.win.keyboard.press(`Control+${key}`);
    // deliberate: a pause before the next input (the cut reaches the extension); what comes after waits for its result
    await ctx.win.waitForTimeout(800);
    await select(ctx, tree, to);
    await ctx.win.keyboard.press('Control+v');
}

/**
 * Drags the row `from` onto the row `to` with the real mouse (check-drag-drop-namespaces' drag): returns what the drag showed while
 * resting on the target: { effects over it, rows highlighted }
 */
async function drag(ctx, tree, from, to, { ctrl = false } = {}) {
    const { win, L } = ctx;
    await L.recordDragEvents(tree);
    await L.takeDragEvents(tree);
    // startRowDrag: the drag starts before anything scrolls, and the target rests in the tree's middle (#185)
    const b = await L.startRowDrag(win, L.rowByName(tree, from), L.rowByName(tree, to));
    await win.mouse.move(b.x, b.y - 3, { steps: 12 });
    if (ctrl) await win.keyboard.down('Control');
    await win.mouse.move(b.x, b.y, { steps: 4 });
    const highlighted = () => tree.locator('.tree-node.drop-target').evaluateAll(rows => rows.map(e => e.querySelector('.node-name')?.textContent.trim()));
    await ctx.waitFor(async () => (await highlighted()).includes(to), 3, 100);
    const seen = { rows: await highlighted() };
    seen.effects = L.effectsOver(await L.takeDragEvents(tree), to);
    await win.mouse.up();
    if (ctrl) await win.keyboard.up('Control');
    await L.printDragLog(tree, `${from} onto ${to}`);
    return seen;
}

/** Sync Namespaces on the row, Sync in the question: { question, summary, toast } */
async function sync(ctx, tree, row) {
    const { win, L } = ctx;
    await L.contextMenu(win, tree, row, ['Sync Namespaces']);
    const question = await L.modal(win, 20);
    if (!question) return { question: '', summary: '' };
    await question.press('Sync');
    const toast = await L.waitForToast(win, /Synced namespaces|All namespaces already match|offered no fix|Sync Namespaces cancelled|cancelled after/, 180);
    return { question: question.text, summary: await toastOf(toast), toast };
}

/** The language server needs a while to load the projects: Sync again until `done(summary)` (check-sync-namespaces' syncWhenLoaded) */
async function syncWhenLoaded(ctx, tree, row, done) {
    let last;
    for (let attempt = 1; attempt <= 8; attempt++) {
        last = await sync(ctx, tree, row);
        if (done(last.summary)) return last;
        ctx.note(`no fix yet on ${row}: ${last.summary}`);
        await ctx.L.clearToasts(ctx.win);
        await ctx.waitFor(() => false, 10); // the pause of the retry loop (the server still loading)
    }
    return last;
}

/** dotnet build of Shop.Core with the run's HOME: { ok, out } */
async function buildCore(ctx) {
    const { code, out } = await runIn(ctx, 'dotnet', ['build', CORE_PROJECT, '-nologo'], { seconds: 400 });
    return { ok: code === 0 && /Build succeeded/.test(out), out };
}

// --- check-drag-drop-namespaces.mjs ------------------------------------------------------------------------------------------------

const DRAG_PATH = ['Contoso', 'src', 'Shop.Core', 'Single', 'Inventory', 'Shop.Web', 'Pages'];

const dragSteps = [
    {
        id: `${ID}.2`, title: 'A C# file dragged onto a folder of another project moves, and one question offers the new namespace', budget: 180, detour: true,
        tour: {
            do: 'Drag **Single/S.cs** of Shop.Core onto **Pages** of Shop.Web; answer **Update Namespace**.',
            expect: 'While dragging the pointer over Pages is move and only Pages is highlighted; S.cs moves; the question names Shop.Web.Pages, and the file gets it.',
            doc: DOC,
        },
        run: async ctx => {
            const tree = await start(ctx, DRAG_PATH);
            const seen = await drag(ctx, tree, 'S.cs', 'Pages');
            ctx.record('pointer-over-pages-is-move', json(seen.effects) === '["move"]', json(seen));
            ctx.record('only-pages-is-highlighted', json(seen.rows) === '["Pages"]', json(seen));
            const moved = await ctx.waitFor(() => has(ctx, 'Shop.Web/Pages/S.cs') && !has(ctx, 'Shop.Core/Single/S.cs'), 15);
            ctx.record('file-moved-into-pages', moved, `Shop.Web/Pages/S.cs ${has(ctx, 'Shop.Web/Pages/S.cs')}, Shop.Core/Single/S.cs ${has(ctx, 'Shop.Core/Single/S.cs')}`);
            const text = await dialogText(ctx);
            ctx.record('one-question-new-namespace', /Update namespace in 'S\.cs'\?/.test(text) && /Shop\.Web\.Pages/.test(text), text);
            await dialog(ctx).getByRole('button', { name: 'Update Namespace' }).click();
            const { ok, text: written } = await ctx.file('src/Shop.Web/Pages/S.cs', /namespace Shop\.Web\.Pages;/, 40);
            ctx.record('update-namespace-writes-it', ok, written);
        },
        expect: recorded(['pointer-over-pages-is-move', 'only-pages-is-highlighted', 'file-moved-into-pages', 'one-question-new-namespace', 'update-namespace-writes-it']),
    },
    {
        id: `${ID}.3`, title: 'A C# file dropped on a file goes into that file\'s folder', budget: 150, detour: true,
        tour: { do: 'Drag **S.cs** onto **Program.cs** of Shop.Web; answer **Skip**.', expect: 'S.cs is in Shop.Web, next to Program.cs, and nowhere else.', doc: DOC },
        run: async ctx => {
            // Pages and Inventory closed (the old check: a small screen puts the target at the tree's bottom edge, where a drag scrolls)
            const tree = await start(ctx, ['Contoso', 'src', 'Shop.Core', 'Single', 'Shop.Web']);
            await drag(ctx, tree, 'S.cs', 'Program.cs');
            const places = () => ['Shop.Web/S.cs', 'Shop.Core/Single/S.cs', 'Shop.Web/Pages/S.cs', 'Shop.Worker/S.cs'].filter(p => has(ctx, p));
            const ok = await ctx.waitFor(() => json(places()) === '["Shop.Web/S.cs"]', 15);
            ctx.record('goes-into-that-file-s-folder', ok, json(places()));
            await dialog(ctx).getByRole('button', { name: 'Skip' }).click({ timeout: 10000 }).catch(() => {});
        },
        expect: recorded(['goes-into-that-file-s-folder']),
    },
    {
        id: `${ID}.4`, title: 'Ctrl while dropping copies the file, and nothing is asked', budget: 150, detour: true,
        tour: { do: 'Drag **S.cs** onto **Pages** with **Ctrl** held.', expect: 'The pointer over Pages is copy and Pages is highlighted; S.cs is in both places; no question.', doc: DOC },
        run: async ctx => {
            const tree = await start(ctx, DRAG_PATH);
            const seen = await drag(ctx, tree, 'S.cs', 'Pages', { ctrl: true });
            ctx.record('pointer-over-pages-is-copy', seen.effects.at(-1) === 'copy', json(seen));
            ctx.record('and-pages-is-highlighted', json(seen.rows) === '["Pages"]', json(seen));
            const both = await ctx.waitFor(() => has(ctx, 'Shop.Web/Pages/S.cs') && has(ctx, 'Shop.Core/Single/S.cs'), 10);
            ctx.record('file-is-in-both-places', both, `Shop.Web/Pages/S.cs ${has(ctx, 'Shop.Web/Pages/S.cs')}, Shop.Core/Single/S.cs ${has(ctx, 'Shop.Core/Single/S.cs')}`);
            // the old check looked once, 2 s after the drop: a question within 5 s fails
            ctx.record('and-nothing-is-asked', !await asked(ctx, 5), await dialog(ctx).innerText({ timeout: 1000 }).catch(() => ''));
        },
        expect: recorded(['pointer-over-pages-is-copy', 'and-pages-is-highlighted', 'file-is-in-both-places', 'and-nothing-is-asked']),
    },
    {
        id: `${ID}.5`, title: 'A folder with three C# files dragged onto a folder of another project asks once', budget: 150, detour: true,
        tour: { do: 'Drag **Inventory** of Shop.Core onto **Pages** of Shop.Web.', expect: 'The folder moves; one question for the three files.', doc: DOC },
        run: async ctx => {
            const tree = await start(ctx, DRAG_PATH);
            await drag(ctx, tree, 'Inventory', 'Pages');
            const moved = await ctx.waitFor(() => has(ctx, 'Shop.Web/Pages/Inventory/A.cs') && !has(ctx, 'Shop.Core/Inventory/A.cs'), 15);
            ctx.record('the-folder-moved', moved, `Shop.Web/Pages/Inventory/A.cs ${has(ctx, 'Shop.Web/Pages/Inventory/A.cs')}`);
            const text = await dialogText(ctx);
            ctx.record('one-question-three-files', /3 C# files have a namespace that does not match their new folder/.test(text), text);
        },
        expect: recorded(['the-folder-moved', 'one-question-three-files']),
    },
];

// --- check-namespace-after-move.mjs ------------------------------------------------------------------------------------------------

const MOVE_PATH = ['Contoso', 'src', 'Shop.Core'];

const moveSteps = [
    {
        id: `${ID}.6`, title: 'Cut a folder with three C# files and paste it: one question (Update All / Review Each / Skip); Update All rewrites them', budget: 240, detour: true,
        tour: {
            do: 'Select **Inventory** of Shop.Core, **Ctrl+X**; select **Orders**, **Ctrl+V**; answer **Update All**.',
            expect: 'One question for the three files with Update All, Review Each and Skip; the three files get namespace Shop.Core.Orders.Inventory.',
            doc: DOC,
        },
        run: async ctx => {
            await writeFiles(ctx, { ...USES, ...SUGGESTION });
            addSettings(ctx, FULL_SOLUTION);
            const tree = await start(ctx, MOVE_PATH);
            await clipboard(ctx, tree, 'Inventory', 'Orders');
            const text = await dialogText(ctx);
            ctx.record('one-question-for-the-three-files', /3 C# files have a namespace that does not match their new folder/.test(text), text);
            const names = await dialogButtons(ctx);
            ctx.record('with-update-all-review-each-and', ['Update All', 'Review Each', 'Skip'].every(b => names.includes(b)), json(names));
            await ctx.win.getByRole('button', { name: 'Update All' }).click().catch(async () => dialog(ctx).getByText('Update All').click());
            // the rename goes through the language server: wait for the files
            const ok = await ctx.waitFor(() => ['A', 'B', 'C'].every(n => /namespace Shop\.Core\.Orders\.Inventory;/.test(read(ctx, `src/Shop.Core/Orders/Inventory/${n}.cs`))), 60, 1000);
            ctx.record('all-three-files-have-the-new', ok, read(ctx, 'src/Shop.Core/Orders/Inventory/A.cs'));
        },
        expect: recorded(['one-question-for-the-three-files', 'with-update-all-review-each-and', 'all-three-files-have-the-new']),
    },
    {
        id: `${ID}.7`, title: 'Review Each asks once per file: Update, Skip, Update', budget: 240, detour: true,
        tour: {
            do: 'Cut **Inventory**, paste on **Orders**, answer **Review Each**; then **Update** for A.cs, **Skip** for B.cs, **Update** for C.cs.',
            expect: 'One notification per file; A.cs and C.cs get the new namespace, B.cs keeps Shop.Core.Inventory.',
            doc: DOC,
        },
        run: async ctx => {
            await writeFiles(ctx, SUGGESTION);
            addSettings(ctx, FULL_SOLUTION);
            const tree = await start(ctx, MOVE_PATH);
            await clipboard(ctx, tree, 'Inventory', 'Orders');
            await dialogText(ctx);
            await dialog(ctx).getByText('Review Each').click();
            const seen = [];
            // the per-file questions are notifications with Update / Skip / Skip All Remaining
            for (let i = 0; i < 3; i++) {
                const toast = ctx.win.locator('.notification-toast', { hasText: /Update namespace in/ }).first();
                await toast.waitFor({ timeout: 30000 });
                seen.push(flat(await toast.innerText()));
                await toast.getByRole('button', { name: i === 1 ? 'Skip' : 'Update', exact: true }).click();
                // the answered question leaves before the next one is looked for
                await ctx.win.locator('.notification-toast', { hasText: `Update namespace in '${'ABC'[i]}.cs'?` }).waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
            }
            ctx.record('review-each-asks-once-per-file', seen.length === 3 && seen.every((t, i) => t.includes(`Update namespace in '${'ABC'[i]}.cs'?`)), json(seen.map(t => t.slice(-90))));
            const texts = () => ['A', 'B', 'C'].map(n => read(ctx, `src/Shop.Core/Orders/Inventory/${n}.cs`));
            const ok = await ctx.waitFor(() => {
                const [a, b, c] = texts();
                return /Shop\.Core\.Orders\.Inventory/.test(a) && /Shop\.Core\.Orders\.Inventory/.test(c) && /namespace Shop\.Core\.Inventory;/.test(b);
            }, 60);
            ctx.record('a-cs-and-c-cs-were-updated', ok, texts().map(t => /namespace [\w.]+/.exec(t)?.[0]).join(', '));
        },
        expect: recorded(['review-each-asks-once-per-file', 'a-cs-and-c-cs-were-updated']),
    },
    {
        id: `${ID}.8`, title: 'A single cut file asks about that file (Skip leaves it); Copy and Paste asks nothing', budget: 240, detour: true,
        tour: {
            do: 'Cut **Single/S.cs**, paste on **Catalog**, answer **Skip**; then copy **Product.cs** and paste it on **Pricing**.',
            expect: 'The question names S.cs with Update Namespace and Skip; Skip leaves `namespace Shop.Core.Single;`; the copy asks nothing.',
            doc: DOC,
        },
        run: async ctx => {
            await writeFiles(ctx, SUGGESTION);
            addSettings(ctx, FULL_SOLUTION);
            const tree = await start(ctx, [...MOVE_PATH, 'Single']);
            await clipboard(ctx, tree, 'S.cs', 'Catalog');
            const text = await dialogText(ctx);
            ctx.record('a-single-cut-file-asks-about', /Update namespace in 'S\.cs'\?/.test(text), text);
            const buttons = json(await dialogButtons(ctx));
            ctx.record('with-update-namespace-and-skip', buttons.includes('Update Namespace') && buttons.includes('Skip'), buttons);
            await dialog(ctx).getByText('Skip').click();
            // Skip writes nothing: the file is there (moved) and keeps its namespace
            const { ok, text: kept } = await ctx.file('src/Shop.Core/Catalog/S.cs', /namespace Shop\.Core\.Single;/, 15);
            ctx.record('skip-leaves-the-namespace', ok && await dialog(ctx).count() === 0, kept);
            await ctx.L.expandPath(ctx.win, tree, ['Catalog']);
            await clipboard(ctx, tree, 'Product.cs', 'Pricing', 'c');
            ctx.record('copy-and-paste-asks-nothing', !await asked(ctx, 5), await dialog(ctx).innerText({ timeout: 1000 }).catch(() => ''));
        },
        expect: recorded(['a-single-cut-file-asks-about', 'with-update-namespace-and-skip', 'skip-leaves-the-namespace', 'copy-and-paste-asks-nothing']),
    },
    {
        id: `${ID}.9`, title: 'Renaming a folder asks only when the namespaces do not fit the new name', budget: 180, detour: true,
        tour: {
            do: 'Rename **Match** (its file says Shop.Core.Matched) to **Matched** (F2); rename **Catalog** to **Products**, answer **Skip**.',
            expect: 'The first rename asks nothing; the second asks about the 2 files; Skip leaves `namespace Shop.Core.Catalog;`.',
            doc: DOC,
        },
        run: async ctx => {
            await writeFiles(ctx, { 'src/Shop.Core/Match/M.cs': cs('Shop.Core.Matched', 'MItem'), ...SUGGESTION });
            addSettings(ctx, FULL_SOLUTION);
            const tree = await start(ctx, MOVE_PATH);
            await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Match').count() > 0, 30);
            const rename = async (from, to) => {
                await select(ctx, tree, from);
                // F2 goes through VS Code's key binding and back to the webview: typed before the box is there, the first letters went to the tree.
                // The binding needs the focused node's context key, which the extension sets after the click: on macOS the second rename's
                // F2 came before it and did nothing (run 51839554126): pressed again while no box shows
                const input = tree.locator('input.rename-input').first();
                for (let attempt = 1; ; attempt++) {
                    await ctx.win.keyboard.press('F2');
                    if (await input.waitFor({ timeout: 4000 }).then(() => true, () => false)) break;
                    if (attempt === 3) throw new Error(`F2 on ${from}: no rename box`);
                }
                await input.fill(to);
                await input.press('Enter');
            };
            await rename('Match', 'Matched');
            const renamed = await ctx.waitFor(() => existsSync(ctx.at('src/Shop.Core/Matched/M.cs')), 15);
            ctx.record('a-rename-that-fits-the-namespaces', renamed && !await asked(ctx, 6), `renamed ${renamed}; ${await dialog(ctx).innerText({ timeout: 1000 }).catch(() => '')}`);
            await rename('Catalog', 'Products');
            const text = await dialogText(ctx);
            ctx.record('a-rename-that-does-not-fit', /2 C# files have a namespace that does not match their new folder/.test(text), text);
            await dialog(ctx).getByText('Skip', { exact: true }).click();
            const { ok, text: kept } = await ctx.file('src/Shop.Core/Products/Product.cs', /namespace Shop\.Core\.Catalog;/, 15);
            ctx.record('skip-leaves-the-namespaces', ok, kept);
        },
        expect: recorded(['a-rename-that-fits-the-namespaces', 'a-rename-that-does-not-fit', 'skip-leaves-the-namespaces']),
    },
    {
        id: `${ID}.10`, title: 'With the server loaded and IDE0130 on, Update All also changes the using of the file that uses the moved types; Shop.Core builds', budget: 900, detour: true,
        tour: {
            do: 'With IDE0130 as a warning and Catalog/UsesInventory.cs using Shop.Core.Inventory: cut **Inventory**, paste on **Orders**, **Update All**.',
            expect: 'The summary says 3 files updated; the declarations and the using of UsesInventory.cs follow; no warning, no editor left open; Shop.Core builds.',
            doc: DOC,
        },
        run: async ctx => {
            const { win, L } = ctx;
            await writeFiles(ctx, { ...USES_BOTH, ...IDE0130 });
            const tree = await start(ctx, MOVE_PATH);
            const settled = await csharpSettled(ctx, 300);
            const log = csharpLog(ctx);
            ctx.record('the-c-language-server-loaded-the', settled && /\[LanguageServerProjectSystem\] Completed \(re\)load of \d+ project/.test(log), log.split('\n').slice(-5).join('\n'));
            await ctx.waitFor(async () => await L.rowByName(tree, 'Probe').count() > 0, 30);
            // the server offers its "Change namespace" fix only once it has the projects: Sync Namespaces on the probe until it does
            const probe = await syncWhenLoaded(ctx, tree, 'Probe', summary => /Synced namespaces/.test(summary));
            ctx.record('the-server-offers-its-fix-the', /Synced namespaces in 1 of 1 files/.test(probe?.summary ?? ''), probe?.summary);
            await L.clearToasts(win);
            await fresh(ctx);

            await clipboard(ctx, tree, 'Inventory', 'Orders');
            const question = await L.modal(win, 20);
            ctx.record('one-question-for-the-three-files-2', /3 C# files have a namespace that does not match their new folder/.test(question?.text ?? ''), question?.text);
            await question?.press('Update All');
            const summary = await toastOf(await L.waitForToast(win, /Namespace updates: updated/, 180));
            ctx.record('update-all-updated-the-three-files', /updated 3 file/.test(summary) && !/skipped/.test(summary), summary || json(await L.toasts(win)));
            const declarations = await ctx.waitFor(() => ['A', 'B', 'C'].every(n => /namespace Shop\.Core\.Orders\.Inventory;/.test(read(ctx, `src/Shop.Core/Orders/Inventory/${n}.cs`))), 30);
            ctx.record('the-declarations-have-the-new-namespace', declarations, read(ctx, 'src/Shop.Core/Orders/Inventory/A.cs'));
            const { ok: follows, text: uses } = await ctx.file('src/Shop.Core/Catalog/UsesInventory.cs', t => /^using Shop\.Core\.Orders\.Inventory;\r?$/m.test(t) && !/^using Shop\.Core\.Inventory;\r?$/m.test(t), 30);
            ctx.record('the-using-of-the-file-that', follows, uses);
            const warned = (await L.toasts(win)).filter(text => /were not updated/.test(text));
            ctx.record('no-warning-that-the-references-were', warned.length === 0, json(warned));
            const tabs = await L.editorTabs(win);
            ctx.record('no-editor-tabs-stay-open', tabs.length === 0, json(tabs));
            const build = await buildCore(ctx);
            ctx.record('shop-core-builds', build.ok, build.out.slice(-1500));
        },
        expect: recorded([
            'the-c-language-server-loaded-the', 'the-server-offers-its-fix-the', 'one-question-for-the-three-files-2', 'update-all-updated-the-three-files',
            'the-declarations-have-the-new-namespace', 'the-using-of-the-file-that', 'no-warning-that-the-references-were', 'no-editor-tabs-stay-open', 'shop-core-builds',
        ]),
    },
];

// --- check-sync-namespaces.mjs, IDE0130 on: 11 writes the files, 12-14 go on from it, 15 puts the workspace back -----------------

const syncOnSteps = [
    {
        id: `${ID}.11`, title: 'Sync Namespaces on a folder (IDE0130 on): asks, changes and saves the two files that do not match, the references follow', budget: 900,
        tour: {
            do: 'With IDE0130 as a warning: right-click **Billing** of Shop.Core > **Sync Namespaces**, **Sync**; then **Show Details**.',
            expect: 'The question names the 3 files, the progress names them; Invoice.cs and Tax/TaxRule.cs get their folder\'s namespace, Fine.cs is untouched; the using and the qualified name in Catalog follow; 2 changed, 0 failed; Shop.Core builds.',
            doc: SYNC_DOC,
        },
        run: async ctx => {
            const { win, L } = ctx;
            ctx.state.syncBase = git(ctx.ws.folder, ['rev-parse', 'HEAD']).trim();
            await writeFiles(ctx, { ...IDE0130, ...BILLING, ...WORKER, ...BULK });
            const tree = await start(ctx, MOVE_PATH);
            await csharpSettled(ctx, 300);
            const fineBefore = statSync(ctx.at('src/Shop.Core/Billing/Fine.cs')).mtimeMs;
            // the files the progress names: from the extension's log (it logs each progress message), not sampled in the window: the
            // last one shows only a moment before the summary replaces it
            const { extensionLog } = await import('../../cpm-lib.mjs');
            const logBefore = extensionLog(ctx.ws).length;
            const progressLines = () => extensionLog(ctx.ws).slice(logBefore).map(line => /Sync Namespaces progress: (\d+ of \d+: .*)$/.exec(line)?.[1]).filter(Boolean);
            await ctx.waitFor(async () => await L.rowByName(tree, 'Billing').count() > 0, 30);
            const first = await syncWhenLoaded(ctx, tree, 'Billing', summary => /Synced namespaces/.test(summary));
            ctx.record('sync-namespaces-on-a-folder-asks', /Sync namespaces of 3 files in Billing/.test(first?.question ?? ''), first?.question);
            ctx.record('the-summary-counts-2-of-3', /Synced namespaces in 2 of 3 files/.test(first?.summary ?? '') && !/failed/.test(first?.summary ?? ''), first?.summary);
            const namesBoth = lines => lines.some(text => /of 3: .*Invoice\.cs/.test(text)) && lines.some(text => /of 3: .*TaxRule\.cs/.test(text));
            await ctx.waitFor(() => namesBoth(progressLines()), 10, 250); // the log reaches its file a moment after the summary
            ctx.record('the-progress-named-the-files', namesBoth(progressLines()), json(progressLines()));
            const invoice = await ctx.file('src/Shop.Core/Billing/Invoice.cs', /^namespace Shop\.Core\.Billing;\r?$/m, 30);
            ctx.record('the-file-scoped-namespace-is-changed', invoice.ok, invoice.text);
            const tax = await ctx.file('src/Shop.Core/Billing/Tax/TaxRule.cs', t => /^namespace Shop\.Core\.Billing\.Tax\s*\{/m.test(t) && /public class TaxRule/.test(t), 30);
            ctx.record('the-block-scoped-one-too-its', tax.ok, tax.text);
            ctx.record('the-matching-file-is-untouched', read(ctx, 'src/Shop.Core/Billing/Fine.cs') === BILLING['src/Shop.Core/Billing/Fine.cs'] && statSync(ctx.at('src/Shop.Core/Billing/Fine.cs')).mtimeMs === fineBefore, read(ctx, 'src/Shop.Core/Billing/Fine.cs'));
            const usingFollows = await ctx.file('src/Shop.Core/Catalog/UsesInvoice.cs', /^using Shop\.Core\.Billing;\r?$/m, 10);
            ctx.record('a-using-of-the-old-namespace', usingFollows.ok, usingFollows.text);
            const qualified = await ctx.file('src/Shop.Core/Catalog/UsesTax.cs', t => /Shop\.Core\.Billing\.Tax\.TaxRule|\bTaxRule Rule\b/.test(t) && !/Shop\.Core\.Old/.test(t), 10);
            ctx.record('a-fully-qualified-name-too', qualified.ok, qualified.text);
            await first?.toast?.getByRole('button', { name: 'Show Details' }).click().catch(() => {});
            const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
            await ctx.waitFor(async () => /Failed \(\d+\)/.test(await output()), 10);
            const details = await output();
            ctx.record('show-details-2-changed-no-failure', /Changed \(2\)/.test(details) && /Failed \(0\)/.test(details) && !/still does not match/.test(details), details);
            await L.clearToasts(win);
            const build = await buildCore(ctx);
            ctx.record('shop-core-still-builds', build.ok, build.out.slice(-1200));
        },
        expect: recorded([
            'sync-namespaces-on-a-folder-asks', 'the-summary-counts-2-of-3', 'the-progress-named-the-files', 'the-file-scoped-namespace-is-changed',
            'the-block-scoped-one-too-its', 'the-matching-file-is-untouched', 'a-using-of-the-old-namespace', 'a-fully-qualified-name-too',
            'show-details-2-changed-no-failure', 'shop-core-still-builds',
        ]),
    },
    {
        id: `${ID}.12`, title: 'A second Sync Namespaces on the folder says all namespaces already match', budget: 240,
        tour: { do: 'Right-click **Billing** > **Sync Namespaces** once more, **Sync**.', expect: '"All namespaces already match"; the files stay as they are.', doc: SYNC_DOC },
        run: async ctx => {
            const tree = await start(ctx, MOVE_PATH);
            const again = await sync(ctx, tree, 'Billing');
            ctx.record('a-second-run-says-all-namespaces', /All namespaces already match/.test(again.summary), again.summary);
            ctx.record('and-leaves-the-files-alone', read(ctx, 'src/Shop.Core/Billing/Fine.cs') === BILLING['src/Shop.Core/Billing/Fine.cs'] && /^namespace Shop\.Core\.Billing;\r?$/m.test(read(ctx, 'src/Shop.Core/Billing/Invoice.cs')), read(ctx, 'src/Shop.Core/Billing/Invoice.cs'));
            await ctx.L.clearToasts(ctx.win);
        },
        expect: recorded(['a-second-run-says-all-namespaces', 'and-leaves-the-files-alone']),
    },
    {
        id: `${ID}.13`, title: 'Sync Namespaces on a project (Shop.Worker) changes its one file that does not match', budget: 420,
        tour: { do: 'Right-click **Shop.Worker** > **Sync Namespaces**, **Sync**.', expect: '1 file changed: Jobs/Job.cs gets namespace Shop.Worker.Jobs.', doc: SYNC_DOC },
        run: async ctx => {
            const tree = await start(ctx, ['Contoso', 'src', 'Shop.Worker']);
            const project = await syncWhenLoaded(ctx, tree, 'Shop.Worker', summary => /Synced namespaces/.test(summary));
            ctx.record('on-a-project-shop-worker-1', /Synced namespaces in 1 of \d+ files/.test(project?.summary ?? ''), project?.summary);
            const { ok, text } = await ctx.file('src/Shop.Worker/Jobs/Job.cs', /^namespace Shop\.Worker\.Jobs;\r?$/m, 30);
            ctx.record('jobs-job-cs-has-shop-worker', ok, text);
            await ctx.L.clearToasts(ctx.win);
        },
        expect: recorded(['on-a-project-shop-worker-1', 'jobs-job-cs-has-shop-worker']),
    },
    {
        id: `${ID}.14`, title: 'Cancel stops a Sync Namespaces of 25 files: the summary says after how many', budget: 420,
        tour: { do: 'Right-click **Bulk** (25 files) > **Sync Namespaces**, **Sync**; **Cancel** once the progress is past the second file.', expect: 'The summary says "cancelled after N of 25 files"; the files after that keep their namespace.', doc: SYNC_DOC },
        run: async ctx => {
            const { win, L } = ctx;
            const tree = await start(ctx, MOVE_PATH);
            await L.contextMenu(win, tree, 'Bulk', ['Sync Namespaces']);
            const question = await L.modal(win, 20);
            await question?.press('Sync');
            const progress = win.locator('.notification-toast').filter({ hasText: /\b([2-9]|1\d) of 25:/ }).first();
            ctx.record('the-run-of-25-files-gets', await ctx.waitFor(async () => await progress.count() > 0, 120, 250), await toastTexts(ctx));
            await progress.getByRole('button', { name: 'Cancel' }).click();
            const cancelled = await L.waitForToast(win, /cancelled after \d+ of 25 files/, 120);
            ctx.record('cancel-stops-it-the-summary-says', !!cancelled, await toastTexts(ctx));
            const changed = Object.keys(BULK).filter(file => !/NotBulk/.test(read(ctx, file))).length;
            ctx.record('the-files-after-that-keep-their', changed > 0 && changed < 25, `${changed} of 25 changed`);
        },
        expect: recorded(['the-run-of-25-files-gets', 'cancel-stops-it-the-summary-says', 'the-files-after-that-keep-their']),
    },
    {
        id: `${ID}.15`, title: 'Clean-up: the files of the Sync Namespaces steps are gone again', budget: 90, cleanup: `${ID}.11`,
        tour: { do: '(the sample as before S-namespaces.11: its files deleted, the changed ones put back)', expect: 'No Billing, Bulk, Jobs or .editorconfig left.' },
        run: async ctx => {
            await fresh(ctx);
            const base = ctx.state.syncBase;
            if (!base) throw new Error('S-namespaces.11 did not note the workspace before it (ctx.state.syncBase)');
            git(ctx.ws.folder, ['reset', '-q', '--hard', base]);
            git(ctx.ws.folder, ['clean', '-fdq']);
        },
        expect: [{
            id: `${ID}.15/files-gone`,
            check: async ctx => {
                const left = ['.editorconfig', 'src/Shop.Core/Billing', 'src/Shop.Core/Bulk', 'src/Shop.Worker/Jobs'].filter(p => existsSync(ctx.at(p)));
                return { ok: left.length === 0, detail: json(left) };
            },
        }],
    },
];

// --- check-sync-namespaces.mjs, IDE0130 off ------------------------------------------------------------------------------------------

const syncOffStep = {
    id: `${ID}.16`, title: 'Without IDE0130 in .editorconfig the server syncs all the same; a partial type in two files gets no fix', budget: 900, detour: true,
    tour: {
        do: 'With an .editorconfig without IDE0130: **Sync Namespaces** on **Probe** (until the server has the projects), then on **Billing**, then on **Parts** (a partial type in two files).',
        expect: 'Billing: 2 of 3 files synced, no word of IDE0130; Parts: "offered no fix for 2 files", naming the partial type; Half.cs unchanged.',
        doc: SYNC_DOC,
    },
    run: async ctx => {
        const { win, L } = ctx;
        await writeFiles(ctx, { ...NO_IDE0130, ...BILLING });
        const tree = await start(ctx, MOVE_PATH);
        await csharpSettled(ctx, 300);
        await ctx.waitFor(async () => await L.rowByName(tree, 'Probe').count() > 0, 30);
        const probe = await syncWhenLoaded(ctx, tree, 'Probe', summary => /Synced namespaces/.test(summary));
        ctx.record('the-server-has-loaded-the-projects', /Synced namespaces in 1 of 1 files/.test(probe?.summary ?? ''), probe?.summary);
        await L.clearToasts(win);
        // Billing's files were written with this step: the server may have the probe and not them yet ("offered no fix" for both, as
        // while it loads): again until it answers otherwise (an answer without a fix changes no file)
        const result = await syncWhenLoaded(ctx, tree, 'Billing', summary => !/offered no fix/.test(summary));
        ctx.record('without-ide0130-in-editorconfig-the-2', /Synced namespaces in 2 of 3 files/.test(result.summary), result.summary);
        ctx.record('and-the-summary-does-not-ask', !/IDE0130/.test(result.summary), result.summary);
        const invoice = await ctx.file('src/Shop.Core/Billing/Invoice.cs', /^namespace Shop\.Core\.Billing;/m, 30);
        ctx.record('invoice-cs-got-its-folder-s', invoice.ok, invoice.text);
        await L.clearToasts(win);
        const parts = await sync(ctx, tree, 'Parts');
        ctx.record('a-partial-type-with-parts-in',
            /offered no fix for 2 files/.test(parts.summary) && /partial type that has parts in other files/.test(parts.summary) && !/IDE0130/.test(parts.summary), parts.summary);
        ctx.record('and-half-cs-is-unchanged', /^namespace Shop\.Core\.NotParts;/m.test(read(ctx, 'src/Shop.Core/Parts/Half.cs')), read(ctx, 'src/Shop.Core/Parts/Half.cs'));
    },
    expect: recorded([
        'the-server-has-loaded-the-projects', 'without-ide0130-in-editorconfig-the-2', 'and-the-summary-does-not-ask', 'invoice-cs-got-its-folder-s',
        'a-partial-type-with-parts-in', 'and-half-cs-is-unchanged',
    ]),
};

/**
 * The parts of check-namespace-after-move.mjs and check-sync-namespaces.mjs that ran WITHOUT a C# extension, as steps for a side tour on
 * a fresh Contoso that starts without one (`ids`: the two step IDs it gives them, e.g. ['S-drag-drop.40', 'S-drag-drop.41']). Both are
 * detours. Coverage: namespace-after-move's last three IDs -> `<ids[0]>/...`, sync-namespaces' last one -> `<ids[1]>/asks-to-install`.
 */
export function withoutCSharpSteps([moveId, syncId]) {
    return [
        {
            id: moveId, title: 'Without a C# extension: Update All after Cut/Paste changes the declarations only, and a warning says so', budget: 180, detour: true,
            tour: {
                do: 'Without a C# extension: cut **Inventory** of Shop.Core, paste on **Orders**, **Update All**.',
                expect: 'A warning: the namespace changed in 3 files, but the files that use them were not updated; the declarations changed, the using of UsesInventory.cs did not.',
                doc: DOC,
            },
            run: async ctx => {
                const { win, L } = ctx;
                await writeFiles(ctx, { ...SHARED, ...USES_BOTH, ...IDE0130 });
                const tree = await start(ctx, MOVE_PATH);
                await ctx.waitFor(async () => await L.rowByName(tree, 'Inventory').count() > 0, 30);
                await clipboard(ctx, tree, 'Inventory', 'Orders');
                await (await L.modal(win, 20))?.press('Update All');
                const text = await toastOf(await L.waitForToast(win, /files that use them were not updated/, 60));
                ctx.record('warning-references-not-updated', /changed in 3 file\(s\), but the files that use them were not updated/.test(text), text || json(await L.toasts(win)));
                const declarations = await ctx.file('src/Shop.Core/Orders/Inventory/A.cs', /namespace Shop\.Core\.Orders\.Inventory;/, 30);
                ctx.record('declarations-changed-text-fallback', declarations.ok, declarations.text);
                ctx.record('using-did-not-follow', /^using Shop\.Core\.Inventory;\r?$/m.test(read(ctx, 'src/Shop.Core/Catalog/UsesInventory.cs')), read(ctx, 'src/Shop.Core/Catalog/UsesInventory.cs'));
            },
            expect: recorded(['warning-references-not-updated', 'declarations-changed-text-fallback', 'using-did-not-follow']),
        },
        {
            id: syncId, title: 'Without a C# extension Sync Namespaces asks to install one', budget: 120, detour: true,
            tour: { do: 'Without a C# extension: right-click **Billing** of Shop.Core > **Sync Namespaces**.', expect: '"Sync Namespaces needs a C# extension. Install..."', doc: SYNC_DOC },
            run: async ctx => {
                await writeFiles(ctx, { ...IDE0130, ...BILLING });
                const tree = await start(ctx, MOVE_PATH);
                await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Billing').count() > 0, 30);
                await ctx.L.contextMenu(ctx.win, tree, 'Billing', ['Sync Namespaces']);
                const warning = await ctx.L.waitForToast(ctx.win, /Sync Namespaces needs a C# extension\. Install/, 20);
                ctx.record('asks-to-install', !!warning, await toastTexts(ctx));
            },
            expect: recorded(['asks-to-install']),
        },
    ];
}

export default {
    id: ID, title: 'Namespaces that follow a move', from: 'contoso',
    launch: { csharp: true, ownHome: true },
    leaves: 'Contoso with Shop.Core/Single/S.cs and Shop.Core/Inventory/A-C.cs added',
    steps: [
        {
            id: `${ID}.1`, title: 'Set-up: C# files whose namespace the moves change (Single/S.cs, Inventory/A-C.cs); the C# server has loaded the solution', budget: 360,
            tour: {
                do: '(Shop.Core gets Single/S.cs and Inventory/A.cs, B.cs, C.cs, each in its folder\'s namespace)',
                expect: 'The tree shows Single and Inventory under Shop.Core.',
                doc: DOC,
            },
            run: async ctx => {
                await writeFiles(ctx, SHARED);
                await start(ctx, ['Contoso', 'src', 'Shop.Core']);
                await csharpSettled(ctx, 300);
            },
            expect: [{
                id: `${ID}.1/files-in-the-tree`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Single').count() > 0 && await ctx.L.rowByName(tree, 'Inventory').count() > 0, 30);
                    return { ok, detail: json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => [])) };
                },
            }],
        },
        // .10 first after the set-up: after .6-.9's moves (each undone by the reset) the C# server did not change the using of
        // UsesInventory.cs (twice on Linux); the old check made this move in a fresh window
        moveSteps.at(-1),
        ...dragSteps,
        ...moveSteps.slice(0, -1),
        ...syncOnSteps,
        syncOffStep,
    ],
};
