// Side tour S-test-frameworks: MSTest and TUnit in the Test Explorer (docs/tests.md), on src/__fixtures__/test-frameworks in a folder
// TestFrameworks: MSTestMtp (MSTest.Sdk on Microsoft.Testing.Platform, with Microsoft's coverage extension), MSTestVsTest (MSTest on
// VSTest) and TUnitTests (TUnit), three tests each, one failing on purpose, all testing Numbers.Calculator.
// - check-test-frameworks.mjs: the refresh builds and discovers them (.3); Run All Tests gives two passed and one failed per project with
//   the failure's message, the estimate counting the 9 tests (.4); the gutter's glyphs of the class and of a single test, which runs that
//   test only (.5); Run with Coverage of each project (.6)
// - check-test-explorer-project-changes.mjs ("When the Testing view updates"): a framework added to TargetFrameworks and taken out (.7), a
//   project file MSBuild can't read (.8), a project that gets a test package (.9), all edited from outside VS Code
// - check-test-build-props.mjs: a test project whose test packages come from a Directory.Build.props above it (.10: the fixture
//   test-build-props copied into BuildProps/ and added to the solution)
// - a framework whose runtime is not installed (.2): net9.0 added to MSTestMtp's TargetFrameworks comes as "not built yet"; Refresh Tests
//   builds it, and with the .NET 9 runtime missing its item says "net9.0: the .NET 9.0 runtime is not installed" instead of dotnet's own
//   output. Where the .NET 9 runtime is installed (some CI runners), the built runtimeconfig.json asks for a .NET 99.0 runtime instead.
//   Carries tests-missing-runtime.png.
// A HOME of its own (`ownHome`): the restore never reads the user's NuGet.Config.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collapseTests, expandTests, json, recorded, runIn, testRow, testRows, tfm } from '../steps-lib.mjs';
import { collectRun, testing, writeWhenFree } from '../helpers/p7.mjs';

const MTP = 'MSTestMtp/MSTestMtp.csproj';
const rows = testRows;
const rowTexts = async ctx => (await rows(ctx).allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
const net9Missing = () => !/^Microsoft\.NETCore\.App 9\./m.test(execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8' }));
const notBuilt = async ctx => (await rowTexts(ctx)).filter(t => t.includes('not built yet')).length;
/** The text of the project's root row ("MSTestMtp (net8.0) not built yet: ..."), or undefined when it isn't listed */
const projectRow = async (ctx, name) => (await rowTexts(ctx)).find(t => t.replace(/\s*not built yet.*$/, '').replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, '') === name);

const PROJECTS = [
    { name: 'MSTestMtp', passing: ['MtpAdds', 'MtpSubtracts'], failing: 'MtpFailsOnPurpose', message: /Assertion failed\. Expected values to be equal/, single: 'MtpAdds', hits: 6 },
    { name: 'MSTestVsTest', passing: ['VsTestAdds', 'VsTestDivides'], failing: 'VsTestFailsOnPurpose', message: /Assertion failed\. Expected values to be equal/, single: 'VsTestAdds', hits: 7 },
    { name: 'TUnitTests', passing: ['TUnitAdds', 'TUnitSubtracts'], failing: 'TUnitFailsOnPurpose', message: /Expected to be 5/, single: 'TUnitAdds', hits: 6 },
];

/**
 * Every row of the Testing view by its name (without a run's duration): the view is a virtual list, so the rows are collected while
 * opening and walking down with the keys (check-test-frameworks.mjs's walk)
 */
async function walkNames(ctx) {
    const { win } = ctx;
    const seen = new Map();
    const read = () => rows(ctx).evaluateAll(l => l.map(e => ({
        text: e.innerText.replace(/\s+/g, ' ').trim(),
        state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|skipped|unset)-icon/)?.[1] ?? '',
    })));
    await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
    await win.keyboard.press('Home');
    const focusedIndex = () => win.locator('.part.sidebar .pane-body .monaco-list-row.focused').first().getAttribute('data-index', { timeout: 500 }).catch(() => null);
    // down to the last row: the walk ends when the focus stayed on the same row three times (its 40 rounds ran on after the end, 2026-12-30)
    for (let i = 0, still = 0, last = null; i < 40 && still < 3; i++) {
        await win.keyboard.press('ArrowRight');
        await win.waitForTimeout(120); // the pause of the walk: a busy machine draws the opened row's children late
        await win.keyboard.press('ArrowDown');
        await win.waitForTimeout(40);
        for (const row of await read()) seen.set(row.text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, ''), row);
        const index = await focusedIndex();
        still = index !== null && index === last ? still + 1 : 0;
        last = index;
    }
    return seen;
}

/** The Testing view's row texts of a walk (check-test-explorer-project-changes.mjs's walk: the texts without a run's duration) */
const walkTexts = async ctx => [...(await walkNames(ctx)).keys()];

/** Opens a file by Quick Open and waits until its tab is the active one */
async function open(ctx, path) {
    const { win } = ctx;
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(path);
    const name = path.split('/').pop();
    await ctx.L.pickQuick(win, new RegExp(`^${name.replace(/\./g, '\\.')}\\b`), 15);
    await ctx.waitFor(async () => await win.locator('.tabs-container .tab.active', { hasText: name }).count() > 0, 15, 200);
}

/** The fixture src/__fixtures__/test-build-props, its frameworks set to the run's */
const BUILD_PROPS = fileURLToPath(new URL('../../../../__fixtures__/test-build-props/', import.meta.url));
function copyBuildProps(target) {
    cpSync(BUILD_PROPS, target, { recursive: true, filter: source => !/[\\/](bin|obj)$/.test(source) });
    const visit = dir => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) visit(path);
            else if (/\.(csproj|props)$/.test(name)) writeFileSync(path, readFileSync(path, 'utf8').replace(/<TargetFramework>net\d+\.\d+<\/TargetFramework>/, `<TargetFramework>${tfm()}</TargetFramework>`));
        }
    };
    visit(target);
}

export default {
    id: 'S-test-frameworks', title: 'Test frameworks', from: 'test-frameworks',
    leaves: 'TestFrameworks built; MSTestMtp also targets net9.0 (or asks for .NET 99.0)',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-test-frameworks.3', title: 'The three test projects are listed "not built yet"; Refresh Tests builds and discovers their tests', budget: 600,
            tour: {
                do: 'Open the **Testing** view; click **Refresh Tests**.',
                expect: 'MSTestMtp, MSTestVsTest and TUnitTests say "not built yet"; the refresh builds them and lists their three tests each.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await ctx.tree();
                const t = await testing(ctx);
                await t.show();
                await ctx.waitFor(async () => await notBuilt(ctx) === 3, 60);
                ctx.record('listed-not-built', await notBuilt(ctx) === 3, json(await rowTexts(ctx)));
                // The refreshes at the start (the view opening, the solution loading) end before the button's build
                await ctx.win.waitForTimeout(process.env.CI ? 20000 : 5000); // deliberate: as the old checks waited before pressing the button
                await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                ctx.record('refresh-discovers', await ctx.waitFor(async () => await notBuilt(ctx) === 0 && (await rowTexts(ctx)).length >= 3, 240), json(await rowTexts(ctx)));
                const all = PROJECTS.flatMap(p => [...p.passing, p.failing]);
                let seen = new Map();
                await ctx.waitFor(async () => { seen = await walkNames(ctx); return all.every(name => seen.has(name)); }, 60, 3000);
                for (const project of PROJECTS) {
                    const missing = [...project.passing, project.failing].filter(name => !seen.has(name));
                    ctx.record('three-tests', missing.length === 0, `${project.name}: missing ${missing.join(', ')} in ${json([...seen.keys()])}`);
                }
            },
            expect: recorded(['listed-not-built', 'refresh-discovers', 'three-tests']),
        },
        {
            id: 'S-test-frameworks.1', title: 'The Testing view lists MSTestMtp, MSTestVsTest and TUnitTests (built)', budget: 600,
            tour: { do: 'Run `dotnet build TestFrameworks.slnx`; open the **Testing** view.', expect: 'The three test projects are listed.', doc: 'docs/tests.md' },
            run: async ctx => {
                await ctx.tree();
                ctx.state.build = await runIn(ctx, 'dotnet', ['build', 'TestFrameworks.slnx', '-v', 'q', '-nologo'], { seconds: 500 });
                const t = (await import('../../lib-testing.mjs')).testingView(ctx.win);
                await t.show();
                await ctx.waitFor(async () => { const texts = await rowTexts(ctx); return ['MSTestMtp', 'MSTestVsTest', 'TUnitTests'].every(n => texts.some(x => x.startsWith(n)) && !texts.some(x => x.includes('not built yet'))); }, 180);
            },
            expect: [
                { id: 'S-test-frameworks.1/builds', check: async ctx => ({ ok: ctx.state.build?.code === 0, detail: ctx.state.build?.out?.slice(-800) }) },
                { id: 'S-test-frameworks.1/listed', check: async ctx => { const texts = await rowTexts(ctx); return { ok: ['MSTestMtp', 'MSTestVsTest', 'TUnitTests'].every(n => texts.some(x => x.startsWith(n))), detail: json(texts) }; } },
            ],
        },
        {
            id: 'S-test-frameworks.4', title: 'Run All Tests: two passed and one failed per project, the failure\'s message in Test Results; the estimate counts 9', budget: 600,
            tour: {
                do: 'Run **Test: Run All Tests**.',
                expect: 'The status bar counts the 9 tests and is gone at the end; MtpFailsOnPurpose, VsTestFailsOnPurpose and TUnitFailsOnPurpose failed with their messages, the other six passed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { texts, gone } = await collectRun(ctx, () => ctx.L.runCommand(ctx.win, 'Test: Run All Tests'), 300);
                ctx.record('estimate-9', texts.some(t => /^Tests: \d+\/9 · /.test(t)), json(texts));
                ctx.record('counts', texts.some(t => /^Tests: [1-9]\/9 · /.test(t)), json(texts));
                ctx.record('estimate-gone', gone, json(texts));
                let seen = new Map();
                await ctx.waitFor(async () => { seen = await walkNames(ctx); return PROJECTS.every(p => seen.get(p.failing)?.state === 'failed'); }, 60, 2000);
                // the Test Results panel (the chain's settings do not open it on a failure, as VS Code's default does)
                await ctx.L.runCommand(ctx.win, 'Test Results: Focus on Test Results View');
                for (const project of PROJECTS) {
                    const passed = project.passing.filter(name => seen.get(name)?.state === 'passed');
                    ctx.record('two-passed', passed.length === 2, `${project.name}: ${json(project.passing.map(name => seen.get(name)))}`);
                    ctx.record('failed', seen.get(project.failing)?.state === 'failed', `${project.name}: ${json(seen.get(project.failing))}`);
                    const row = ctx.win.locator('.part.panel .monaco-list-row').filter({ hasText: project.failing }).first();
                    let result = '';
                    await ctx.waitFor(async () => { result = (await row.innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' '); return project.message.test(result); }, 20);
                    ctx.record('message', project.message.test(result), `${project.name}: ${result}`);
                }
            },
            expect: recorded(['estimate-9', 'counts', 'estimate-gone', 'two-passed', 'failed', 'message']),
        },
        {
            id: 'S-test-frameworks.5', title: 'The gutter: the class\'s glyph failed on its line, a test\'s glyph its own state; a click runs that test only', budget: 600,
            tour: {
                do: 'Open each project\'s CalculatorTests.cs; click the glyph of its first test in the gutter.',
                expect: 'The class\'s glyph shows failed, the test\'s passed; the click runs that one test (the estimate counts 1), the other results stay.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                for (const project of PROJECTS) {
                    await open(ctx, `${project.name}/CalculatorTests.cs`);
                    const editor = win.locator('.editor-group-container.active .monaco-editor').first();
                    const glyphs = editor.locator('.glyph-margin-widgets .cgmr[class*="testing-"]');
                    await ctx.waitFor(async () => await glyphs.count() >= 2, 30);
                    const topOf = pattern => editor.locator('.view-line').evaluateAll((lines, source) => {
                        const line = lines.find(l => new RegExp(source).test(l.textContent));
                        return line ? parseFloat(line.style.top) : undefined;
                    }, pattern);
                    const lineTop = await topOf(`\\b${project.single}\\(`);
                    const classTop = await topOf('\\bclass\\s+CalculatorTests\\b');
                    const list = await glyphs.evaluateAll(all => all.map(g => ({ top: parseFloat(g.style.top), state: g.className.match(/testing-(passed|failed|error|skipped|unset|queued|running)-icon/)?.[1] ?? g.className })));
                    const tops = list.map(g => g.top);
                    const classGlyph = list.find(g => g.top === classTop);
                    ctx.record('class-glyph', classGlyph?.state === 'failed', `${project.name}: class line top ${classTop}, glyphs ${json(list)}`);
                    const above = tops.filter(top => top <= lineTop && top > classTop);
                    const index = above.length ? tops.indexOf(Math.max(...above)) : -1;
                    ctx.record('test-glyph', index >= 0, `${project.name}: line top ${lineTop}, class line top ${classTop}, glyphs ${json(list)}`);
                    if (index < 0) continue;
                    ctx.record('own-state', list[index].state === 'passed', `${project.name}: ${json(list[index])}`);
                    const { texts, gone } = await collectRun(ctx, () => glyphs.nth(index).click(), 300);
                    ctx.record('runs-one', texts.length > 0 && texts.every(t => /^Tests: \d\/1 · /.test(t)), `${project.name}: ${json(texts)}`);
                    ctx.record('run-ends', gone, project.name);
                    const seen = await walkNames(ctx);
                    ctx.record('single-passed', seen.get(project.single)?.state === 'passed', `${project.name}: ${json(seen.get(project.single))}`);
                    ctx.record('failed-kept', seen.get(project.failing)?.state === 'failed', `${project.name}: ${json(seen.get(project.failing))}`);
                    const other = project.passing.find(name => name !== project.single);
                    ctx.record('other-kept', seen.get(other)?.state === 'passed', `${project.name}: ${json(seen.get(other))}`);
                }
            },
            expect: recorded(['class-glyph', 'test-glyph', 'own-state', 'runs-one', 'run-ends', 'single-passed', 'failed-kept', 'other-kept']),
        },
        {
            id: 'S-test-frameworks.6', title: 'Run Test with Coverage of each project: Numbers/Calculator.cs shows the lines its tests cover', budget: 900,
            tour: {
                do: 'Right-click each project in the Testing view, **Run Test with Coverage**; open **Numbers/Calculator.cs**.',
                expect: 'Each run counts its 3 tests; MSTestMtp and TUnitTests cover 6 lines (Add and Subtract), MSTestVsTest 7 (Add and Divide without its b == 0 branch); the other lines are missed.',
                doc: 'docs/tests.md#code-coverage',
            },
            run: async ctx => {
                const { win } = ctx;
                const gutter = async () => ({
                    hit: await win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-hit').count(),
                    miss: await win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-miss').count(),
                });
                const explorer = win.locator('.part.sidebar .pane-body .monaco-list').first();
                const projectRowOf = async name => {
                    const row = explorer.locator('.monaco-list-row').filter({ hasText: new RegExp(`^${name}(?![A-Za-z])`) }).first();
                    if (await row.isVisible()) return row;
                    await explorer.focus();
                    await win.keyboard.press('Home');
                    for (let i = 0; i < 60 && !await row.isVisible(); i++) await win.keyboard.press('ArrowDown');
                    return row;
                };
                const t = await testing(ctx);
                await t.show();
                await collapseTests(ctx);
                for (const project of PROJECTS) {
                    const row = await projectRowOf(project.name);
                    await row.click({ button: 'right' });
                    const { texts, gone } = await collectRun(ctx, () => ctx.L.pickMenu(win, ['Run Test with Coverage']), 300);
                    ctx.record('runs-three', texts.some(t => /^Tests: \d\/3 · /.test(t)), `${project.name}: ${json(texts)}`);
                    ctx.record('ends', gone, project.name);
                    await open(ctx, 'Numbers/Calculator.cs');
                    // The editor draws only the lines on screen: the Test Results panel closed, so that all of Calculator.cs fits
                    await win.locator('.part.panel .codicon-panel-close').first().click({ timeout: 2000 }).catch(() => {});
                    const shown = await ctx.waitFor(async () => (await gutter()).hit > 0, 60);
                    const g = await gutter();
                    ctx.record('covered-lines', shown, `${project.name}: ${json(g)}`);
                    // a moment for the last decorations of the file to be drawn: the counts are read when they stop changing
                    let last = '';
                    await ctx.waitFor(async () => { const now = json(await gutter()); const same = now === last; last = now; return same; }, 10, 700);
                    const settled = await gutter();
                    ctx.record('hits', settled.hit === project.hits && settled.miss > 0, `${project.name}: ${json(settled)}`);
                    await t.show();
                }
            },
            expect: recorded(['runs-three', 'ends', 'covered-lines', 'hits']),
        },
        {
            id: 'S-test-frameworks.7', title: 'A framework added to TargetFrameworks from outside comes as "not built yet"; taken out, it goes; nothing builds', budget: 300, detour: true,
            tour: {
                do: 'Change MSTestMtp to `<TargetFrameworks>net8.0;netN.0</TargetFrameworks>` in another editor; then put it back.',
                expect: 'MSTestMtp (net8.0) "not built yet" beside MSTestMtp (netN.0), which keeps its tests; put back, MSTestMtp is one item again; nothing was built for net8.0.',
                doc: 'docs/tests.md#when-a-test-project-changes',
            },
            run: async ctx => {
                const original = readFileSync(ctx.at(MTP), 'utf8');
                const withFrameworks = frameworks => original.replace(`<TargetFramework>${tfm()}</TargetFramework>`, `<TargetFrameworks>${frameworks}</TargetFrameworks>`);
                const t = await testing(ctx);
                await t.show();
                await writeWhenFree(ctx, MTP, withFrameworks(`net8.0;${tfm()}`));
                const added = await ctx.waitFor(async () => (await projectRow(ctx, 'MSTestMtp (net8.0)'))?.includes('not built yet') && !!await projectRow(ctx, `MSTestMtp (${tfm()})`), 60);
                ctx.record('net8-not-built', added, json(await rowTexts(ctx)));
                ctx.record('built-framework', !(await projectRow(ctx, `MSTestMtp (${tfm()})`))?.includes('not built yet'), json(await rowTexts(ctx)));
                ctx.record('no-plain-item', !await projectRow(ctx, 'MSTestMtp'), json(await rowTexts(ctx)));
                let seen = [];
                await ctx.waitFor(async () => { seen = await walkTexts(ctx); return seen.includes('MtpAdds'); }, 60, 5000);
                ctx.record('tests-kept', seen.includes('MtpAdds'), json(seen));
                await writeWhenFree(ctx, MTP, original);
                const removed = await ctx.waitFor(async () => !await projectRow(ctx, 'MSTestMtp (net8.0)') && !await projectRow(ctx, `MSTestMtp (${tfm()})`) && !!await projectRow(ctx, 'MSTestMtp'), 60);
                ctx.record('taken-out', removed, json(await rowTexts(ctx)));
                const net8 = ctx.at('MSTestMtp', 'bin', 'Debug', 'net8.0');
                // nothing built: no output in bin/Debug/net8.0 (with the C# extension the folder itself may be there, empty)
                ctx.record('nothing-built', !existsSync(net8) || readdirSync(net8).length === 0, existsSync(net8) ? json(readdirSync(net8).slice(0, 20)) : '');
            },
            expect: recorded(['net8-not-built', 'built-framework', 'no-plain-item', 'tests-kept', 'taken-out', 'nothing-built']),
        },
        {
            id: 'S-test-frameworks.8', title: 'A project file MSBuild can\'t read: the item stays with its tests and says why; fixed, the message goes (#77)', budget: 300, detour: true,
            tour: {
                do: 'Save MSTestMtp.csproj with `</PropertyGrup>` from another editor; then fix it.',
                expect: 'MSTestMtp says "The project file cannot be read:" with MSB4025 and keeps its tests; fixed, the message goes.',
                doc: 'docs/tests.md#when-a-test-project-changes',
            },
            run: async ctx => {
                const original = readFileSync(ctx.at(MTP), 'utf8');
                const unreadable = 'The project file cannot be read:';
                const row = async () => (await rowTexts(ctx)).find(text => text.startsWith('MSTestMtp') && text.includes(unreadable));
                const t = await testing(ctx);
                await t.show();
                await writeWhenFree(ctx, MTP, original.replace('</PropertyGroup>', '</PropertyGrup>'));
                ctx.record('cannot-be-read', await ctx.waitFor(async () => !!await row(), 60), json(await rowTexts(ctx)));
                ctx.record('msb4025', !!(await row())?.includes('MSB4025'), json(await rowTexts(ctx)));
                const seen = await walkTexts(ctx);
                ctx.record('tests-stay', seen.includes('MtpAdds'), json(seen));
                await writeWhenFree(ctx, MTP, original);
                ctx.record('message-goes', await ctx.waitFor(async () => !!await projectRow(ctx, 'MSTestMtp') && !(await rowTexts(ctx)).some(text => text.includes(unreadable)), 60), json(await rowTexts(ctx)));
                const after = await walkTexts(ctx);
                ctx.record('tests-still-there', after.includes('MtpAdds'), json(after));
            },
            expect: recorded(['cannot-be-read', 'msb4025', 'tests-stay', 'message-goes', 'tests-still-there']),
        },
        {
            id: 'S-test-frameworks.9', title: 'A project added to the solution is listed once it gets a test package, its tests after a build; taken out, it goes', budget: 600, detour: true,
            tour: {
                do: 'Add the library Extra to TestFrameworks.slnx; **Ctrl+Shift+B**; give it MSTest packages and a test; **Ctrl+Shift+B**; take it out of the solution.',
                expect: 'As a library Extra is not listed; with the test package it is listed "not built yet", after the build ExtraSaysHello shows; taken out of the solution, Extra goes.',
                doc: 'docs/tests.md#when-a-test-project-changes',
            },
            run: async ctx => {
                const { win } = ctx;
                const slnx = ctx.at('TestFrameworks.slnx');
                const slnxOriginal = readFileSync(slnx, 'utf8');
                const dir = ctx.at('Extra');
                mkdirSync(dir, { recursive: true });
                const plain = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';
                writeFileSync(join(dir, 'Extra.csproj'), plain);
                writeFileSync(join(dir, 'Greeter.cs'), 'namespace Extra;\n\npublic static class Greeter\n{\n    public static string Hello() => "Hello";\n}\n');
                await writeWhenFree(ctx, slnx, slnxOriginal.replace('</Solution>', '  <Project Path="Extra/Extra.csproj" />\n</Solution>'));
                const t = await testing(ctx);
                await t.show();
                const dll = join(dir, 'bin', 'Debug', 'net8.0', 'Extra.dll');
                // the extension reads the changed solution before the build starts: until the Solution Explorer shows Extra
                const tree = await ctx.tree();
                if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Extra').count() > 0, 30)) ctx.note(`DEBUG the tree has no Extra: ${JSON.stringify((await tree.locator('[data-vscode-context]').allInnerTexts().catch(e => [e.message])).map(t => t.replace(/\s+/g, ' ').trim()).slice(0, 30))}`);
                await t.show();
                await win.keyboard.press('Control+Shift+b');
                ctx.record('builds-with-extra', await ctx.waitFor(() => existsSync(dll), 120, 1000));
                await win.waitForTimeout(8000); // deliberate: a library must NOT be listed; it would be within this
                ctx.record('library-not-listed', !await projectRow(ctx, 'Extra'), json(await rowTexts(ctx)));
                await writeWhenFree(ctx, join(dir, 'Extra.csproj'), plain.replace('</Project>', '  <ItemGroup>\n    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="18.13.0" />\n    <PackageReference Include="MSTest.TestAdapter" Version="4.5.3" />\n    <PackageReference Include="MSTest.TestFramework" Version="4.5.3" />\n  </ItemGroup>\n</Project>'));
                writeFileSync(join(dir, 'GreeterTests.cs'), 'using Microsoft.VisualStudio.TestTools.UnitTesting;\n\nnamespace Extra;\n\n[TestClass]\npublic class GreeterTests\n{\n    [TestMethod]\n    public void ExtraSaysHello() => Assert.AreEqual("Hello", Greeter.Hello());\n}\n');
                ctx.record('listed-not-built', await ctx.waitFor(async () => (await projectRow(ctx, 'Extra'))?.includes('not built yet'), 60), json(await rowTexts(ctx)));
                await win.keyboard.press('Control+Shift+b');
                ctx.record('discovered-after-build', await ctx.waitFor(async () => !!await projectRow(ctx, 'Extra') && !(await projectRow(ctx, 'Extra')).includes('not built yet'), 240, 1000), json(await rowTexts(ctx)));
                let seen = [];
                await ctx.waitFor(async () => { seen = await walkTexts(ctx); return seen.includes('ExtraSaysHello'); }, 60, 5000);
                ctx.record('test-listed', seen.includes('ExtraSaysHello'), json(seen));
                await writeWhenFree(ctx, slnx, slnxOriginal);
                ctx.record('taken-out', await ctx.waitFor(async () => !await projectRow(ctx, 'Extra'), 60), json(await rowTexts(ctx)));
            },
            expect: recorded(['builds-with-extra', 'library-not-listed', 'listed-not-built', 'discovered-after-build', 'test-listed', 'taken-out']),
        },
        {
            id: 'S-test-frameworks.10', title: 'A test project whose test packages come from tests/Directory.Build.props is a test project', budget: 600, detour: true,
            tour: {
                do: 'Copy the test-build-props sample (src/Calc, tests/Calc.Tests naming only its framework, tests/Directory.Build.props with xunit) into BuildProps/ and add its projects to the solution; **Refresh Tests**; **Test: Run All Tests**.',
                expect: 'Calc.Tests is listed, the library Calc is not; the refresh discovers AddsTwoNumbers, which passes.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                copyBuildProps(ctx.at('BuildProps'));
                const slnx = ctx.at('TestFrameworks.slnx');
                await writeWhenFree(ctx, slnx, readFileSync(slnx, 'utf8').replace('</Solution>', '  <Project Path="BuildProps/src/Calc/Calc.csproj" />\n  <Project Path="BuildProps/tests/Calc.Tests/Calc.Tests.csproj" />\n</Solution>'));
                const t = await testing(ctx);
                await t.show();
                const listed = await ctx.waitFor(async () => (await t.rowTexts()).some(text => /Calc\.Tests/.test(text)), 90);
                ctx.record('listed', listed, json(await t.rowTexts()));
                ctx.record('not-the-library', !(await t.rowTexts()).some(text => /^Calc\b(?!\.Tests)/.test(text.trim())), json(await t.rowTexts()));
                await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                let entries = [];
                const found = await ctx.waitFor(async () => { entries = await t.walk(300); return t.leaves(entries).some(e => e.name === 'AddsTwoNumbers'); }, 240, 2000);
                ctx.record('discovered', found, JSON.stringify(entries.map(e => `${e.key} [${e.state}]`)));
                entries = await t.runAndRead(() => ctx.L.runCommand(ctx.win, 'Test: Run All Tests'), list => t.leaves(list).some(e => e.name === 'AddsTwoNumbers' && e.state === 'passed'));
                ctx.record('passed', t.leaves(entries).some(e => e.name === 'AddsTwoNumbers' && e.state === 'passed'), JSON.stringify(entries.map(e => `${e.key} [${e.state}]`)));
            },
            expect: recorded(['listed', 'not-the-library', 'discovered', 'passed']),
        },
        {
            id: 'S-test-frameworks.2', title: 'A framework whose runtime is missing: its item says so, not dotnet\'s output', budget: 600,
            tour: {
                do: 'Add net9.0 to MSTestMtp\'s TargetFrameworks (from outside VS Code); click **Refresh Tests**.',
                expect: 'MSTestMtp (net9.0) comes as "not built yet"; after the refresh it says "net9.0: the .NET 9.0 runtime is not installed".',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await (await testing(ctx)).show();
                const original = readFileSync(ctx.at(MTP), 'utf8');
                if (net9Missing()) {
                    ctx.state.item = 'MSTestMtp (net9.0)';
                    ctx.state.expected = 'net9.0: the .NET 9.0 runtime is not installed';
                    await writeWhenFree(ctx, MTP, original.replace(`<TargetFramework>${tfm()}</TargetFramework>`, `<TargetFrameworks>${tfm()};net9.0</TargetFrameworks>`));
                    ctx.state.notBuilt = await ctx.waitFor(async () => (await rowTexts(ctx)).some(t => t.startsWith(ctx.state.item) && t.includes('not built yet')), 90);
                    await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                } else {
                    ctx.note('the .NET 9 runtime is installed here: the built MSTestMtp asks for .NET 99.0');
                    ctx.state.item = 'MSTestMtp';
                    ctx.state.expected = 'net99.0: the .NET 99.0 runtime is not installed';
                    ctx.state.notBuilt = true;
                    const output = ctx.at('MSTestMtp', 'bin', 'Debug', tfm());
                    const config = join(output, 'MSTestMtp.runtimeconfig.json');
                    writeFileSync(config, readFileSync(config, 'utf8').replace(new RegExp(`"version":\\s*"${tfm().replace(/^net(\d+)\..*$/, '$1')}\\.[^"]*"`), '"version": "99.0.0"'));
                    const later = new Date(Date.now() + 5000);
                    utimesSync(join(output, 'MSTestMtp.dll'), later, later);
                    await writeWhenFree(ctx, MTP, `${original}\n`);
                }
                ctx.state.shown = await ctx.waitFor(async () => (await rowTexts(ctx)).some(t => t.includes(ctx.state.expected)), 300, 1000);
                // as the docs show it: the item at the top with the focus, the built framework opened down to its first test. With net9.0
                // the project has an item per framework (MSTestMtp (netN.0) > MSTestMtp > CalculatorTests); with .NET 99 it is one item
                // whose namespace row MSTestMtp is below the message (MSTestMtp > MSTestMtp > CalculatorTests)
                await collapseTests(ctx);
                await expandTests(ctx, [ctx.state.item === 'MSTestMtp' ? 'MSTestMtp' : `MSTestMtp (${tfm()})`, 'MSTestMtp', 'CalculatorTests']);
                // the item selected, as the docs show it (in the .NET 99 case it is the project's own row, open: a click would close it)
                if (ctx.state.item !== 'MSTestMtp') await (await testRow(ctx, ctx.state.item)).click();
                await ctx.pose({ sidebarWidth: 559, panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 900);
            },
            expect: [
                { id: 'S-test-frameworks.2/not-built-yet', check: async ctx => ({ ok: ctx.state.notBuilt, detail: json(await rowTexts(ctx)) }) },
                { id: 'S-test-frameworks.2/runtime-missing', check: async ctx => ({ ok: ctx.state.shown, detail: json(await rowTexts(ctx)) }) },
                { id: 'S-test-frameworks.2/not-dotnets-text', check: async ctx => ({ ok: !(await rowTexts(ctx)).some(t => t.includes('You must install or update .NET')), detail: json(await rowTexts(ctx)) }) },
            ],
            capture: {
                file: 'docs/images/tests-missing-runtime.png', box: { x: 48, y: 35, width: 559, height: 200 },
                shows: async ctx => [{ name: 'the item that says its runtime is missing', locator: rows(ctx).filter({ hasText: ctx.state.expected }).first() }],
            },
        },
    ],
};
