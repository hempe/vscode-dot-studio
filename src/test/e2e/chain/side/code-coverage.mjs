// Side tour S-code-coverage: code coverage (docs/tests.md, "Code coverage") on src/__fixtures__/code-coverage in a folder Coverage: Calc
// and Calc.Tests (xUnit v3 with coverlet.collector) on net8.0 and net10.0, a .runsettings that leaves out Calc.Excluded. Run Tests with
// Coverage in the Testing view's title bar: the Test Coverage view lists Calculator.cs (not Excluded.cs), the gutter marks Add, Subtract
// and Multiply covered (Multiply is tested on net10.0 only: the reports of both frameworks are merged) and Divide missed; a build clears
// it. A folder of its own (capture.sh opened it in the window), so a side tour: code-coverage.gif (S-code-coverage.3) and the site's
// coverage.png (S-code-coverage.5). A HOME of its own (`ownHome`): the restore never reads the user's NuGet.Config.
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { fresh, json, quickOpen, runIn, tfm } from '../steps-lib.mjs';

const CALCULATOR = 'Calc/Calculator.cs';
const coverageRows = ctx => ctx.win.locator('.test-coverage-list-item').allInnerTexts().catch(() => []);
const gutter = async ctx => ({
    hit: await ctx.win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-hit').count(),
    miss: await ctx.win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-miss').count(),
});
const shown = async ctx => { const g = await gutter(ctx); return g.hit + g.miss > 0; };
/** A button of the Testing view's title bar by its label (VS Code adds the key binding in brackets) */
const viewButton = (ctx, label) => ctx.win.locator('.part.sidebar').getByRole('button', { name: new RegExp(`^${label}( \\(|$)`) }).first();
const rowTexts = async ctx => (await ctx.win.locator('.part.sidebar .pane-body .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
const testing = async ctx => (await import('../../lib-testing.mjs')).testingView(ctx.win);

/** The Testing view with Calc.Tests of both frameworks listed (once MSBuild read them), Calculator.cs in the editor, no panel */
async function ready(ctx) {
    await fresh(ctx);
    const t = await testing(ctx);
    await t.show();
    await ctx.waitFor(async () => { const texts = await rowTexts(ctx); return ['Calc.Tests (net8.0)', `Calc.Tests (${tfm()})`].every(n => texts.some(x => x.startsWith(n))); }, 120);
    // built outside VS Code: until the Testing view has read the builds (Refresh Tests, as a person would; it said "not built yet")
    if ((await rowTexts(ctx)).some(text => text.includes('not built yet'))) {
        await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        await ctx.waitFor(async () => !(await rowTexts(ctx)).some(text => text.includes('not built yet')), 300, 1000);
    }
    await quickOpen(ctx, CALCULATOR);
    await ctx.pose({ panel: 'closed', toasts: 'clear' });
    await ctx.win.mouse.move(900, 990);
}

/** Run Tests with Coverage in the Testing view's title bar; until the editor marks the lines */
async function runWithCoverage(ctx) {
    await viewButton(ctx, 'Run Tests with Coverage').click();
    await ctx.win.mouse.move(900, 990);
    return ctx.waitFor(() => shown(ctx), 300, 1000);
}

export default {
    id: 'S-code-coverage', title: 'Code coverage', from: 'code-coverage',
    leaves: 'Coverage built, no coverage shown',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-code-coverage.1', title: 'Coverage restores and builds (Calc and Calc.Tests on net8.0 and net10.0)', budget: 420,
            tour: { do: 'Run `dotnet build Coverage.slnx`.', expect: 'Both projects build for both frameworks.', doc: 'docs/tests.md#code-coverage' },
            run: async ctx => {
                await ctx.tree();
                ctx.state.build = await runIn(ctx, 'dotnet', ['build', 'Coverage.slnx', '-v', 'q', '-nologo'], { seconds: 400 });
            },
            expect: [{ id: 'S-code-coverage.1/builds', check: async ctx => ({ ok: ctx.state.build?.code === 0, detail: ctx.state.build?.out?.slice(-800) }) }],
        },
        {
            // (a GIF is recorded from its step's start: this step sets its first frame)
            id: 'S-code-coverage.2', title: 'The Testing view lists Calc.Tests of both frameworks; Calculator.cs in the editor, no coverage', budget: 240,
            tour: { do: 'Open the **Testing** view; open **Calc/Calculator.cs**.', expect: 'Calc.Tests (net8.0) and Calc.Tests (net10.0); no lines marked.', doc: 'docs/tests.md#code-coverage' },
            run: async ctx => { await ready(ctx); },
            expect: [{ id: 'S-code-coverage.2/no-coverage', check: async ctx => ({ ok: !await shown(ctx), detail: json(await gutter(ctx)) }) }],
        },
        {
            id: 'S-code-coverage.3', title: 'Run Tests with Coverage: Calculator.cs covered but Divide; a build clears it', budget: 600,
            tour: {
                do: 'Click **Run Tests with Coverage** in the Testing view\'s title bar; then press **Ctrl+Shift+B**.',
                expect: 'The Test Coverage view lists Calculator.cs and not Excluded.cs; the gutter marks 9 lines of Add, Subtract and Multiply covered and Divide\'s lines missed; the build clears the marks.',
                doc: 'docs/tests.md#code-coverage',
            },
            run: async ctx => {
                await ctx.hold(1.5);
                ctx.state.shown = await runWithCoverage(ctx);
                ctx.state.gutter = await gutter(ctx);
                await ctx.waitFor(async () => (await coverageRows(ctx)).length > 0, 30);
                ctx.state.rows = (await coverageRows(ctx)).map(r => r.replace(/\s+/g, ' '));
                await ctx.hold(4);
                // (Ctrl+Shift+B is the build task's key everywhere: no click into the editor, which would move its cursor)
                await ctx.win.keyboard.press('Control+Shift+b');
                ctx.state.cleared = await ctx.waitFor(async () => !await shown(ctx), 120);
                // the build's task to its end in the terminal
                await ctx.waitFor(async () => /Build succeeded|Terminal will be reused/i.test(await ctx.win.locator('.part.panel .xterm-rows').innerText({ timeout: 1000 }).catch(() => '')), 120);
                await ctx.hold(2);
            },
            expect: [
                { id: 'S-code-coverage.3/covered', check: async ctx => ({ ok: ctx.state.shown && ctx.state.gutter.hit === 9 && ctx.state.gutter.miss > 0, detail: json(ctx.state.gutter) }) },
                {
                    id: 'S-code-coverage.3/coverage-view',
                    check: async ctx => ({ ok: ctx.state.rows.some(r => r.includes('Calculator.cs')) && !ctx.state.rows.some(r => /Excluded\.cs|CalculatorTests\.cs/.test(r)), detail: json(ctx.state.rows) }),
                },
                { id: 'S-code-coverage.3/build-clears', check: async ctx => ({ ok: ctx.state.cleared, detail: json(await gutter(ctx)) }) },
            ],
            capture: {
                file: 'docs/images/code-coverage.gif', panel: 'open', box: { x: 0, y: 35, width: 1600, height: 945 }, scale: 960,
                shows: async ctx => [{ name: 'Calculator.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Calculator.cs' }) }],
            },
        },
        {
            id: 'S-code-coverage.4', title: 'For the site: no CodeLens, Multiply\'s comment left out (the whole file fits)', budget: 120,
            tour: { do: 'Set `"editor.codeLens": false` in the workspace settings; delete the comment line above Multiply.', expect: 'Calculator.cs has no comment on Multiply.' },
            run: async ctx => {
                await fresh(ctx);
                mkdirSync(ctx.at('.vscode'), { recursive: true });
                writeFileSync(ctx.at('.vscode/settings.json'), '{\n  "editor.codeLens": false\n}\n');
                writeFileSync(ctx.at(CALCULATOR), readFileSync(ctx.at(CALCULATOR), 'utf8').split('\n').filter(line => !line.includes('Tested only on net10.0')).join('\n'));
            },
            expect: [{ id: 'S-code-coverage.4/comment-gone', check: async ctx => { const { ok, text } = await ctx.file(CALCULATOR, t => !t.includes('Tested only on net10.0')); return { ok, detail: text.slice(0, 200) }; } }],
        },
        {
            id: 'S-code-coverage.5', title: 'Run Tests with Coverage again: the Test Coverage view at the top of the side bar, Calculator.cs marked', budget: 600,
            tour: {
                do: 'Click **Run Tests with Coverage**; fold the **Test Explorer** section; click into the editor.',
                expect: 'The Test Coverage view lists Calculator.cs with its percentage; Add, Subtract and Multiply covered, Divide missed.',
                doc: 'docs/tests.md#code-coverage',
            },
            run: async ctx => {
                await ready(ctx);
                ctx.state.shown = await runWithCoverage(ctx);
                ctx.state.gutter = await gutter(ctx);
                // Test Explorer folded, so the Test Coverage view starts at the top; a click in the editor, so no row of the view is selected
                const header = ctx.win.locator('.part.sidebar .pane-header', { hasText: /Test Explorer/i }).first();
                if (await header.getAttribute('aria-expanded') === 'true') await header.click();
                await ctx.waitFor(async () => await header.getAttribute('aria-expanded', { timeout: 1000 }) === 'false', 10, 200);
                await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click({ position: { x: 600, y: 600 } });
                await ctx.waitFor(async () => (await coverageRows(ctx)).some(r => r.includes('Calculator.cs')), 30);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: 'S-code-coverage.5/covered', check: async ctx => ({ ok: ctx.state.shown && ctx.state.gutter.hit === 9 && ctx.state.gutter.miss > 0, detail: json(ctx.state.gutter) }) },
                {
                    id: 'S-code-coverage.5/percentage',
                    check: async ctx => { const rows = (await coverageRows(ctx)).map(r => r.replace(/\s+/g, ' ')); return { ok: rows.some(r => /Calculator\.cs\s+\d+(\.\d+)?%/.test(r)), detail: json(rows) }; },
                },
            ],
            capture: {
                file: 'site/assets/images/coverage.png', panel: 'closed', box: { x: 48, y: 35, width: 1062, height: 620 },
                shows: async ctx => [
                    { name: 'the Test Coverage view', locator: ctx.win.locator('.test-coverage-list-item').first() },
                    { name: 'a covered line', locator: ctx.win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-hit').first() },
                ],
            },
        },
    ],
};
