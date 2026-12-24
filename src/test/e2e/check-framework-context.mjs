// manual-testing.md, "Select Framework for the whole solution": a solution written by the check (Fw.slnx: Lib targets net10.0;net471, with
// Microsoft.NETFramework.ReferenceAssemblies from the SDK and `#if NET471` regions in two files; App targets net10.0 and is the startup
// project), the C# extension in the profile. Select Framework lists Lib's frameworks; net10.0 picked first (the server may start a file on
// either), then net471 with Lib's Which.cs open: the C# language status (the `{}` item's hover) says `Lib (net471)` and the `#if NET471`
// region turns active while the `#else` one turns grey (the check colours the inactive token grey); Other.cs, opened later, comes up in net471 too;
// Lib's Dependencies > Frameworks loses Microsoft.NETCore.App (#53); App keeps net10.0 in the Startup configuration; Auto switches nothing
// back (#51).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, launch, openSolutionExplorer, expandPath, rows, runCommand, quickItems, pickQuick, settle, check, part, screenshotFailure, contextMenu, rowByName, appFramework } from './lib.mjs';
import { waitForCSharp } from './lib-refactor.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'Fw');
const region = (cls, what) => `namespace Lib;\n\npublic static class ${cls}\n{\n#if NET471\n    public static string Name => "${what} framework region";\n#else\n    public static string Name => "${what} modern region";\n#endif\n}\n`;
const files = {
    '.vscode/settings.json': '{}',
    'Fw.slnx': '<Solution>\n  <Project Path="App/App.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n',
    'Lib/Lib.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>${tfm};net471</TargetFrameworks>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n</Project>\n`,
    'Lib/Which.cs': region('Which', 'which'),
    'Lib/Other.cs': region('Other', 'other'),
    'App/App.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n  </ItemGroup>\n</Project>\n`,
    'App/Program.cs': 'System.Console.WriteLine(Lib.Which.Name);\n',
};
for (const [path, text] of Object.entries(files)) { mkdirSync(join(folder, path, '..'), { recursive: true }); writeFileSync(join(folder, path), text); }
execFileSync('dotnet', ['restore', 'Fw.slnx', '-nologo', '-v', 'q'], { cwd: folder, stdio: 'ignore' });
const ws = { work, folder };

// The server marks an inactive region's text with the semantic token `excludedCode`, which the C# extension maps to the scope
// support.other.excluded.cs. Few themes colour that scope: the inactive region then has the colour of an active one (on CI, run
// 50408482202, VS Code 1.151 fell back to Abyss, which colours neither, and Dark Modern does not either). The check gives the token a
// colour of its own, so an inactive region is told by it in any theme
const INACTIVE = 'rgb(128, 128, 128)';
const { app, win } = await launch(ws, { csharp: true, userSettings: {
    'workbench.colorTheme': 'Default Dark Modern',
    'editor.semanticTokenColorCustomizations': { rules: { excludedCode: '#808080' } },
} });
const until = async (fn, seconds) => { for (let i = 0; i < seconds * 2; i++) { const v = await fn(); if (v) return v; await win.waitForTimeout(500); } return false; };
/** Opens a file with Ctrl+P */
const openFile = async name => {
    await win.keyboard.press('Escape');
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(name);
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await until(async () => (await win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim() === name.split('/').pop(), 10);
};
/** The C# project context of the active editor, from the language status hover (the `{}` item in the status bar) */
const projectContext = async () => {
    const item = win.locator('.statusbar-item[id*="languageStatus"]').first();
    await item.hover();
    const hover = win.locator('.hover-language-status');
    await hover.first().waitFor({ timeout: 5000 }).catch(() => {});
    const text = (await hover.allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
    await win.mouse.move(800, 300);
    await win.waitForTimeout(300);
    return text;
};
/** The colour of the text (a string literal) on the editor line that contains `needle`: INACTIVE in an inactive region, the theme's
 *  string colour in an active one */
const lineColour = needle => win.locator('.editor-group-container.active .view-lines .view-line').evaluateAll((lines, n) => {
    const line = lines.find(l => (l.textContent ?? '').replace(/\u00a0/g, ' ').includes(n));
    const span = line && [...line.querySelectorAll('span span')].find(s => (s.textContent ?? '').includes(n.split(' ').pop()));
    return span ? getComputedStyle(span).color : undefined;
}, needle);
/** { framework, modern }: the colours of the two regions' strings of a file (`which` / `other`) */
const regions = async what => ({ framework: await lineColour(`${what} framework region`), modern: await lineColour(`${what} modern region`) });

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded Fw.slnx', await waitForCSharp(ws, win), '');

    await expandPath(win, tree, ['Fw']);
    await contextMenu(win, tree, 'App', ['Set as Startup Project']);
    await win.waitForTimeout(3000);
    // Lib's Dependencies (App, above it, has a Dependencies row too: App is closed first)
    const libRows = async () => {
        const all = (await rows(tree)).slice(1);
        const lib = all.findIndex(r => r.name === 'Lib');
        const below = [];
        for (const r of all.slice(lib + 1)) { if (r.depth <= all[lib].depth) break; below.push(r.name); }
        return below;
    };
    const dependencies = async () => {
        // the Dependencies row can be rebuilt while it opens (the project's evaluation arrives): tried again until its categories show
        for (let attempt = 1; attempt <= 5 && !(await libRows()).includes('Frameworks'); attempt++) {
            const appChevron = rowByName(tree, 'App').locator('.expand-icon').first();
            if (await appChevron.evaluate(e => e.style.transform.includes('rotate(90deg)'), undefined, { timeout: 1000 }).catch(() => false)) { await appChevron.click(); await win.waitForTimeout(800); }
            await expandPath(win, tree, ['Fw', 'Lib', 'Dependencies']).catch(() => {});
            await win.waitForTimeout(2000);
        }
        for (const node of ['Frameworks', 'Packages', 'Analyzers']) await expandPath(win, tree, ['Fw', 'Lib', 'Dependencies', node]).catch(() => {});
        await win.waitForTimeout(1500);
        return libRows();
    };
    const frameworksOf = names => { const i = names.indexOf('Frameworks'); const p = names.indexOf('Packages'); return i < 0 ? [] : names.slice(i + 1, p < 0 ? undefined : p); };
    /** Picks a framework in Select Framework (from the palette); the picks it listed */
    const select = async pattern => { await runCommand(win, '.NET: Select Framework'); const items = await quickItems(win); await pickQuick(win, pattern); return items; };

    await part('net471 picked', async () => {
        await openFile('Lib/Which.cs');
        // The server starts a file on one of its frameworks: net10.0 is picked first, to know where the switch starts from
        const items = await select(new RegExp(String.raw`^${tfm.replace('.', '\\.')}`));
        check(`Select Framework lists net471 and ${tfm} (Lib's, not only the startup project's)`, items.some(i => /^net471/.test(i)) && items.some(i => i.startsWith(tfm)), JSON.stringify(items));
        check(`${tfm}: Which.cs is in Lib (${tfm})`, await until(async () => (await projectContext()).includes(`Lib (${tfm})`), 60), await projectContext());
        // the inactive region's colour shows once the server has classified the file
        const start = await until(async () => { const r = await regions('which'); return r.framework === INACTIVE && r.modern && r.modern !== INACTIVE && r; }, 60);
        check(`${tfm}: the #if NET471 region is inactive, the #else region active`, !!start, JSON.stringify(await regions('which')));
        const depsBefore = await dependencies();
        console.log(`note: Lib's Dependencies on ${tfm}: ${JSON.stringify(depsBefore)}`);
        check(`${tfm}: Lib's Dependencies > Frameworks has Microsoft.NETCore.App`, frameworksOf(depsBefore).includes('Microsoft.NETCore.App'), JSON.stringify(depsBefore));

        await select(/^net471/);
        const context = await until(async () => { const t = await projectContext(); return /Lib \(net471\)/.test(t) && t; }, 30);
        check('net471: the language status of Which.cs says Lib (net471)', !!context, await projectContext());
        const swapped = await until(async () => { const r = await regions('which'); return r.modern === INACTIVE && r.framework && r.framework !== INACTIVE; }, 30);
        check('the #if NET471 region is active now and the #else region inactive', !!swapped, `${JSON.stringify(start)} -> ${JSON.stringify(await regions('which'))}`);

        await openFile('Lib/Other.cs');
        check('Other.cs, opened later: Lib (net471)', await until(async () => /Lib \(net471\)/.test(await projectContext()), 30), await projectContext());
        check('and its #if NET471 region is active', await until(async () => { const r = await regions('other'); return r.modern === INACTIVE && r.framework && r.framework !== INACTIVE; }, 30), JSON.stringify(await regions('other')));

        const depsAfter = await dependencies();
        console.log(`note: Lib's Dependencies on net471: ${JSON.stringify(depsAfter)}`);
        check('net471: Lib\'s Dependencies show net471\'s (Frameworks without Microsoft.NETCore.App)', depsAfter.includes('Frameworks') && !frameworksOf(depsAfter).includes('Microsoft.NETCore.App'), JSON.stringify(depsAfter));
    });

    await part('App keeps its framework', async () => {
        const launchJson = join(folder, '.vscode/launch.json');
        const text = existsSync(launchJson) ? readFileSync(launchJson, 'utf8') : '';
        check(`App (${tfm} only) keeps ${tfm} in the Startup configuration`, new RegExp(`App[\\\\/]+bin[\\\\/]+Debug[\\\\/]+${tfm.replace('.', '\\.')}`).test(text) && !/net471/.test(text), text.slice(0, 800));
    });

    await part('Auto', async () => {
        await openFile('Lib/Which.cs');
        check('Which.cs back in front: still Lib (net471)', await until(async () => /Lib \(net471\)/.test(await projectContext()), 20), await projectContext());
        await select(/^Auto/);
        await win.waitForTimeout(5000); // deliberate: Auto must switch nothing back; the context stays as it was (nothing to wait for)
        check('Auto switches nothing back: Which.cs stays Lib (net471)', /Lib \(net471\)/.test(await projectContext()), await projectContext());
    });
} finally {
    await screenshotFailure(win);
    await app.close();
}
