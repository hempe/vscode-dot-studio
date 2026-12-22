// manual-testing.md, "Drag & drop of solution nodes" on a .slnx and on a .sln: a project into another solution folder, a solution folder with
// projects into another and back to the solution root, a solution item into another folder; the file keeps its formatting (.slnx: only the moved
// lines change; .sln: only lines of `GlobalSection(NestedProjects)` and the `ProjectSection(SolutionItems)` blocks, CRLF kept); a solution folder
// name taken in the target is refused with a message and the file stays byte-identical; `dotnet build` of the moved .slnx still works.
// Not covered: that Visual Studio 2022 opens the results with the same tree (needs Windows and Visual Studio).
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, check, part, writeSln, waitForToast, clearToasts, rowsNamed, dragRow } from './lib.mjs';

const rowOf = tree => n => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).first();

await part('slnx', async () => {
    const ws = prepareWorkspace({});
    const slnx = () => readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8');
    const before = slnx();
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'Solution Items', 'src', 'tests']);
        await win.waitForTimeout(1000);
        const row = rowOf(tree);
        const drag = (from, to) => dragRow(win, row(from), row(to), { settleMs: 2500 });
        // The project into another solution folder
        await drag('Shop.Worker', 'tests');
        const after1 = slnx();
        check('Shop.Worker is in the tests folder now', /<Folder Name="\/tests\/">[\s\S]*Shop\.Worker\.csproj[\s\S]*<\/Folder>/.test(after1) && !/<Folder Name="\/src\/">[\s\S]*?Shop\.Worker[\s\S]*?<\/Folder>\s*<Folder Name="\/tests\/">/.test(after1), after1);
        const sorted = t => t.split('\n').sort().join('\n');
        check('the file keeps its lines (only the moved one changed place)', sorted(after1) === sorted(before));
        // The solution item into another folder
        await drag('README.md', 'src');
        const after2 = slnx();
        check('README.md is in the src folder now', /<Folder Name="\/src\/">[\s\S]*README\.md[\s\S]*<\/Folder>/.test(after2) && !/<Folder Name="\/Solution Items\/">[\s\S]*README\.md/.test(after2), after2);
    } finally { await app.close(); }
    // The moved solution still builds (restores from nuget.org)
    const build = spawnSync('dotnet', ['build', 'Contoso.slnx', '-nologo', '-v:q'], { cwd: ws.folder, encoding: 'utf8', timeout: 600000 });
    check('dotnet build Contoso.slnx still works', build.status === 0, `exit ${build.status}: ${`${build.stdout}${build.stderr}`.split('\n').filter(l => /error/i.test(l)).slice(0, 5).join(' | ') || build.error}`);
});

// The same on a .sln: folders Solution Items (README.md), src (the Shop projects and an empty solution folder `docs`), tests, and an empty `docs`
// at the root. Fixed GUIDs from writeSln: {0000000N-0000-4000-8000-000000000000}, N counted in the order written.
await part('sln', async () => {
    const ws = prepareWorkspace({});
    rmSync(join(ws.folder, 'Contoso.slnx'));
    writeSln(ws, 'Contoso.sln', {
        'Solution Items': [],
        src: ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'],
        tests: ['tests/Shop.Core.Tests/Shop.Core.Tests.csproj', 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'],
        docs: [],
    });
    const guid = n => `{${n.toString(16).padStart(8, '0').toUpperCase()}-0000-4000-8000-000000000000}`;
    const [items, src, coreTests, tests, docs, innerDocs] = [guid(1), guid(2), guid(8), guid(7), guid(11), guid(12)];
    const path = join(ws.folder, 'Contoso.sln');
    const folderLine = (name, g) => `Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "${name}", "${name}", "${g}"`;
    const text = readFileSync(path, 'utf8')
        .replace(`${folderLine('Solution Items', items)}\r\nEndProject`, `${folderLine('Solution Items', items)}\r\n\tProjectSection(SolutionItems) = preProject\r\n\t\tREADME.md = README.md\r\n\tEndProjectSection\r\nEndProject`)
        .replace('\r\nGlobal\r\n', `\r\n${folderLine('docs', innerDocs)}\r\nEndProject\r\nGlobal\r\n`)
        .replace('\tGlobalSection(NestedProjects) = preSolution\r\n', `\tGlobalSection(NestedProjects) = preSolution\r\n\t\t${innerDocs} = ${src}\r\n`);
    writeFileSync(path, text);
    const sln = () => readFileSync(path, 'utf8');
    const before = sln();
    // The lines outside NestedProjects and the SolutionItems blocks, as they are (with their CR)
    const outside = t => {
        const kept = [];
        let skip;
        for (const line of t.split('\n')) {
            if (!skip && /GlobalSection\(NestedProjects\)/.test(line)) skip = /EndGlobalSection/;
            else if (!skip && /ProjectSection\(SolutionItems\)/.test(line)) skip = /EndProjectSection/;
            else if (skip && skip.test(line)) skip = undefined;
            else if (!skip) kept.push(line);
        }
        return kept;
    };
    const parentOf = (t, child) => t.match(new RegExp(`^\\s*${child.replace(/[{}]/g, '\\$&')} = (\\{[^}]+\\})`, 'mi'))?.[1];
    const itemsOf = (t, g) => {
        const block = t.split(/\r?\n/).slice(t.split(/\r?\n/).findIndex(l => l.includes(`"${g}"`)));
        const end = block.indexOf('EndProject');
        return block.slice(1, end).filter(l => /^\t\t/.test(l)).map(l => l.trim());
    };
    const sameOutside = t => { const a = outside(before), b = outside(t); return a.length === b.length && a.every((l, i) => l === b[i]); };

    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        // src stays collapsed: its inner docs would share the name with the root's
        await expandPath(win, tree, ['Contoso', 'Solution Items', 'tests']);
        await win.waitForTimeout(1000);
        const row = rowOf(tree);
        const drag = (from, to) => dragRow(win, row(from), row(to), { settleMs: 2500 });
        const collapseSrc = async () => {
            if ((await rowsNamed(tree, 'docs')).length > 1) { await row('src').click(); await win.keyboard.press('ArrowLeft'); await win.waitForTimeout(800); }
        };

        // A name taken in the target: the root docs onto src, which has a docs
        await drag('docs', 'src');
        const taken = await waitForToast(win, /already contains "docs"/, 10);
        check('docs onto src (which has a docs) is refused with a message', !!taken, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        check('and Contoso.sln is byte-identical', sln() === before);
        await clearToasts(win);
        await collapseSrc();

        // A project into a solution folder
        await drag('Shop.Core.Tests', 'docs');
        check('Shop.Core.Tests is in docs now', parentOf(sln(), coreTests) === docs, sln());
        // A solution folder with projects into another, then to the solution root
        await collapseSrc();
        await drag('tests', 'docs');
        check('tests (with its projects) is in docs now', parentOf(sln(), tests) === docs, sln());
        await collapseSrc();
        await drag('tests', 'Contoso');
        check('and back at the root', parentOf(sln(), tests) === undefined && parentOf(sln(), guid(9)) === tests, sln());
        // A solution item into another solution folder
        await collapseSrc();
        await drag('README.md', 'tests');
        const after = sln();
        check('README.md is a solution item of tests now', itemsOf(after, tests).includes('README.md = README.md') && !itemsOf(after, items).includes('README.md = README.md'), after);
        check('only NestedProjects and SolutionItems lines changed (CRLF kept)', sameOutside(after), JSON.stringify(outside(after).filter((l, i) => l !== outside(before)[i]).slice(0, 5)));
        check('the inner docs is still in src', parentOf(after, innerDocs) === src);
    } finally { await app.close(); }
});
