// manual-testing.md, "Sync Namespaces" (the four entries), on the sample with C# files written by the check (needs the C# extension: launch with
// { csharp: true }):
// - IDE0130 on in .editorconfig: Sync Namespaces on a folder (Shop.Core/Billing: a file-scoped and a block-scoped namespace that do not match, one
//   that does) asks, names the files in the progress, changes and saves the two, leaves the matching one alone, and the summary counts them; a file
//   in another folder that uses the old namespace (a using, a fully qualified name) is updated by the language server and Shop.Core still builds;
//   Show Details lists the changed files and no failure (no "namespace still does not match": the server saw the saved edit); on a project
//   (Shop.Worker) the same; a second run says all namespaces already match; Cancel stops a run of many files
// - IDE0130 not in .editorconfig: the server offers "Change namespace" all the same (a refactoring, not IDE0130's fix) and the files are synced; a
//   partial type with parts in two files gets no fix, and the summary names the cases the server leaves out (not IDE0130)
// - without a C# extension: the message asks to install one
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, modal, waitForToast, clearToasts, part, check,
} from './lib.mjs';

const editorconfig = { '.editorconfig': 'root = true\n\n[*.cs]\ndotnet_diagnostic.IDE0130.severity = warning\ndotnet_style_namespace_match_folder = true\n' };
const billing = {
    'src/Shop.Core/Billing/Invoice.cs': 'namespace Shop.Core.Wrong;\n\npublic class Invoice\n{\n    public decimal Total { get; set; }\n}\n',
    'src/Shop.Core/Billing/Tax/TaxRule.cs': 'namespace Shop.Core.Old\n{\n    public class TaxRule\n    {\n        public decimal Rate { get; set; }\n    }\n}\n',
    'src/Shop.Core/Billing/Fine.cs': 'namespace Shop.Core.Billing;\n\npublic class Fine\n{\n}\n',
    'src/Shop.Core/Catalog/UsesInvoice.cs': 'using Shop.Core.Wrong;\n\nnamespace Shop.Core.Catalog;\n\npublic class UsesInvoice\n{\n    public Invoice Invoice { get; } = new();\n}\n',
    'src/Shop.Core/Catalog/UsesTax.cs': 'namespace Shop.Core.Catalog;\n\npublic class UsesTax\n{\n    public Shop.Core.Old.TaxRule Rule { get; } = new();\n}\n',
};
const worker = { 'src/Shop.Worker/Jobs/Job.cs': 'namespace Shop.Worker.Elsewhere;\n\npublic class Job\n{\n}\n' };
const bulk = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`src/Shop.Core/Bulk/Item${i + 1}.cs`, `namespace Shop.Core.NotBulk;\n\npublic class Item${i + 1}\n{\n}\n`]));

/** Polls until the condition holds (or the time is up); its last value */
const untilIn = win => async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await condition();
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};
const toastText = async win => JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => []));
/** Sync Namespaces on the row, Sync in the question; the summary toast's text (or '') */
async function sync(win, tree, row) {
    await contextMenu(win, tree, row, ['Sync Namespaces']);
    const question = await modal(win, 20);
    if (!question) return { question: '', summary: '' };
    await question.press('Sync');
    const summary = await waitForToast(win, /Synced namespaces|All namespaces already match|offered no fix|Sync Namespaces cancelled|cancelled after/, 180);
    return { question: question.text, summary: summary ? (await summary.innerText()).replace(/\s+/g, ' ') : '', toast: summary };
}
/** The language server needs a while to load the projects (no sign of it in the window): Sync again until it offers its fix */
async function syncWhenLoaded(win, tree, row, done) {
    let last;
    for (let attempt = 1; attempt <= 8; attempt++) {
        last = await sync(win, tree, row);
        if (done(last.summary)) return last;
        await clearToasts(win);
        await win.waitForTimeout(10000);
    }
    return last;
}

await part('IDE0130 on', async () => {
    const ws = prepareWorkspace({}, { ...editorconfig, ...billing, ...worker, ...bulk });
    const read = file => readFileSync(join(ws.folder, ...file.split('/')), 'utf8');
    const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
    const until = untilIn(win);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        const fineBefore = statSync(join(ws.folder, 'src/Shop.Core/Billing/Fine.cs')).mtimeMs;
        // The files the progress names, watched in the window
        await win.evaluate(() => {
            window.__files = [];
            new MutationObserver(() => {
                for (const toast of document.querySelectorAll('.notification-toast')) {
                    const match = /\d+ of \d+: [^\s]+\.cs/.exec(toast.textContent ?? '');
                    if (match && !window.__files.includes(match[0])) window.__files.push(match[0]);
                }
            }).observe(document.body, { childList: true, subtree: true, characterData: true });
        });

        const first = await syncWhenLoaded(win, tree, 'Billing', summary => /Synced namespaces/.test(summary));
        check('Sync Namespaces on a folder asks first, naming the 3 files', /Sync namespaces of 3 files in Billing/.test(first.question), first.question);
        check('the summary counts 2 of 3 files, nothing failed', /Synced namespaces in 2 of 3 files/.test(first.summary) && !/failed/.test(first.summary), first.summary);
        const named = await win.evaluate(() => window.__files);
        check('the progress named the files', named.some(text => /of 3: .*Invoice\.cs/.test(text)) && named.some(text => /of 3: .*TaxRule\.cs/.test(text)), JSON.stringify(named));
        check('the file-scoped namespace is changed and saved', /^namespace Shop\.Core\.Billing;$/m.test(read('src/Shop.Core/Billing/Invoice.cs')), read('src/Shop.Core/Billing/Invoice.cs'));
        check('the block-scoped one too, its braces kept', /^namespace Shop\.Core\.Billing\.Tax\s*\{/m.test(read('src/Shop.Core/Billing/Tax/TaxRule.cs')) && /public class TaxRule/.test(read('src/Shop.Core/Billing/Tax/TaxRule.cs')), read('src/Shop.Core/Billing/Tax/TaxRule.cs'));
        check('the matching file is untouched', read('src/Shop.Core/Billing/Fine.cs') === billing['src/Shop.Core/Billing/Fine.cs'] && statSync(join(ws.folder, 'src/Shop.Core/Billing/Fine.cs')).mtimeMs === fineBefore);
        check('a using of the old namespace in another folder follows', await until(() => /^using Shop\.Core\.Billing;$/m.test(read('src/Shop.Core/Catalog/UsesInvoice.cs')), 10), read('src/Shop.Core/Catalog/UsesInvoice.cs'));
        check('a fully qualified name too', await until(() => /Shop\.Core\.Billing\.Tax\.TaxRule|\bTaxRule Rule\b/.test(read('src/Shop.Core/Catalog/UsesTax.cs')) && !/Shop\.Core\.Old/.test(read('src/Shop.Core/Catalog/UsesTax.cs')), 10), read('src/Shop.Core/Catalog/UsesTax.cs'));
        await first.toast?.getByRole('button', { name: 'Show Details' }).click().catch(() => {});
        const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
        const details = await until(async () => /Failed \(\d+\)/.test(await output()) && await output(), 10) || await output();
        check('Show Details: 2 changed, no failure (no "namespace still does not match")', /Changed \(2\)/.test(details) && /Failed \(0\)/.test(details) && !/still does not match/.test(details), details);
        await clearToasts(win);
        const build = execFileSync('dotnet', ['build', 'src/Shop.Core/Shop.Core.csproj', '-nologo'], { cwd: ws.folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
        check('Shop.Core still builds', /Build succeeded/.test(build), build.slice(-1200));

        const again = await sync(win, tree, 'Billing');
        check('a second run says all namespaces already match', /All namespaces already match/.test(again.summary), again.summary);
        check('and leaves the files alone', read('src/Shop.Core/Billing/Fine.cs') === billing['src/Shop.Core/Billing/Fine.cs'] && /^namespace Shop\.Core\.Billing;$/m.test(read('src/Shop.Core/Billing/Invoice.cs')));
        await clearToasts(win);

        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker']);
        const project = await syncWhenLoaded(win, tree, 'Shop.Worker', summary => /Synced namespaces/.test(summary));
        check('on a project (Shop.Worker): 1 file changed', /Synced namespaces in 1 of \d+ files/.test(project.summary), project.summary);
        check('Jobs/Job.cs has Shop.Worker.Jobs', /^namespace Shop\.Worker\.Jobs;$/m.test(read('src/Shop.Worker/Jobs/Job.cs')), read('src/Shop.Worker/Jobs/Job.cs'));
        await clearToasts(win);

        // Cancel: 25 files, Cancel once the progress is past the second
        await contextMenu(win, tree, 'Bulk', ['Sync Namespaces']);
        const question = await modal(win, 20);
        await question?.press('Sync');
        const progress = win.locator('.notification-toast').filter({ hasText: /\b([2-9]|1\d) of 25:/ }).first();
        check('the run of 25 files gets going', await until(async () => await progress.count() > 0, 120), await toastText(win));
        await progress.getByRole('button', { name: 'Cancel' }).click();
        const cancelled = await waitForToast(win, /cancelled after \d+ of 25 files/, 120);
        check('Cancel stops it: the summary says after how many files', !!cancelled, await toastText(win));
        const changed = Object.keys(bulk).filter(file => !/NotBulk/.test(read(file))).length;
        check('the files after that keep their namespace', changed > 0 && changed < 25, `${changed} of 25 changed`);
    } finally {
        await app.close();
    }
});

await part('IDE0130 off', async () => {
    // No IDE0130 line in .editorconfig. Probe (one file) is synced first: once it is, the server has loaded the projects
    const ws = prepareWorkspace({}, {
        '.editorconfig': 'root = true\n\n[*.cs]\nindent_style = space\n',
        'src/Shop.Core/Probe/Probe.cs': 'namespace Shop.Core.NotProbe;\n\npublic class Probe\n{\n}\n',
        // A partial type with parts in two files: the refactoring leaves both out (they would end up in different namespaces; a partial type in one
        // file only is changed)
        'src/Shop.Core/Parts/Half.cs': 'namespace Shop.Core.NotParts;\n\npublic partial class Half\n{\n}\n',
        'src/Shop.Core/Parts/Half.More.cs': 'namespace Shop.Core.NotParts;\n\npublic partial class Half\n{\n    public int More { get; set; }\n}\n',
        ...billing,
    });
    const read = file => readFileSync(join(ws.folder, ...file.split('/')), 'utf8');
    const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        const probe = await syncWhenLoaded(win, tree, 'Probe', summary => /Synced namespaces/.test(summary));
        check('the server has loaded the projects (Probe is synced)', /Synced namespaces in 1 of 1 files/.test(probe.summary), probe.summary);
        await clearToasts(win);
        const result = await sync(win, tree, 'Billing');
        // Roslyn's "Change namespace" is a refactoring (Sync Namespace), offered whatever IDE0130's severity: without any IDE0130 line the files sync
        // as with it (docs/sync-namespaces.md, Requirements), and no summary points at .editorconfig
        check('without IDE0130 in .editorconfig the 2 files are synced too', /Synced namespaces in 2 of 3 files/.test(result.summary), result.summary);
        check('and the summary does not ask for IDE0130', !/IDE0130/.test(result.summary), result.summary);
        check('Invoice.cs got its folder\'s namespace', /^namespace Shop\.Core\.Billing;/m.test(read('src/Shop.Core/Billing/Invoice.cs')), read('src/Shop.Core/Billing/Invoice.cs'));
        await clearToasts(win);
        const parts = await sync(win, tree, 'Parts');
        check('a partial type with parts in two files: the summary says the server offered no fix for both and names the cases, not IDE0130',
            /offered no fix for 2 files/.test(parts.summary) && /partial type that has parts in other files/.test(parts.summary) && !/IDE0130/.test(parts.summary), parts.summary);
        check('and Half.cs is unchanged', /^namespace Shop\.Core\.NotParts;/m.test(read('src/Shop.Core/Parts/Half.cs')), read('src/Shop.Core/Parts/Half.cs'));
    } finally {
        await app.close();
    }
});

await part('no C# extension', async () => {
    const ws = prepareWorkspace({}, { ...editorconfig, ...billing });
    const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await contextMenu(win, tree, 'Billing', ['Sync Namespaces']);
        const warning = await waitForToast(win, /Sync Namespaces needs a C# extension\. Install/, 20);
        check('without a C# extension it asks to install one', !!warning, await toastText(win));
    } finally {
        await app.close();
    }
});
