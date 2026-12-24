// manual-testing.md, "Code Cleanup" (the three entries), on the sample with messy C# files written by the check (bad indentation, an unused using):
// - from the tree's menu on a file, a folder, a project and the solution: the progress names the three steps, the files are cleaned on disk, the
//   message counts them; a file outside the target stays as it was; on a file that is not C# it says Code Cleanup works on C# files
// - Cancel during the second step of a solution run: the message says it was cancelled
// - in the editor: a dirty C# file is saved first and cleaned by Ctrl+K, Ctrl+E (the editor shows the cleaned text), .NET: Code Cleanup from the
//   palette does the same; in a non-C# file the palette has no .NET: Code Cleanup
// - shinobi.codeCleanup.severity: a rule the .editorconfig sets to suggestion (use var) is left alone with error and fixed with info
// - a project pinned to the 8.0 SDK by its global.json: the unused using stays, and goes once the .editorconfig raises IDE0005 to warning
// - a project that cannot restore: the error names the step, Show Output opens the Code Cleanup output with dotnet format's message
// - review fixes batch 6 (2): a project whose .editorconfig sets IDE0130 to warning, with a namespace that does not match its folder: the run
//   finishes (it failed at "Applying code style fixes") and leaves the namespace alone
// Not covered: the Sort Usings quick action (the C# extension's own).
// dotnet format restores the sample's projects (nuget.org) and needs the .NET SDK 10 and 8 (CI installs both).
import { execFileSync } from 'node:child_process';
import { EOL } from 'node:os';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, quickItems, pickQuick, waitForToast, clearToasts, editorTabs,
    settle, part, check, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const sdks = execFileSync('dotnet', ['--list-sdks'], { encoding: 'utf8' });
const sdk8 = sdks.match(/^(8\.0\.\d+)/m)?.[1];
check('an 8.0 SDK and the 10.0 SDK are installed (the check needs both)', !!sdk8 && /^10\./m.test(sdks), sdks);

// Written with the system's line ends, as the sample's files are after a checkout (dotnet format keeps them)
const lines = (...text) => text.join(EOL) + EOL;
const messy = (namespace, type) => lines('using System.Text;', '', `namespace ${namespace};`, '', `public class ${type}`, '{', `      public int Value()`, '   {', '  return 1;', '         }', '}');
const files = {
    'src/Shop.Core/Catalog/Messy.cs': messy('Shop.Core.Catalog', 'Messy'),
    'src/Shop.Core/Catalog/Messy2.cs': messy('Shop.Core.Catalog', 'Messy2'),
    'src/Shop.Core/Orders/MessyOrder.cs': messy('Shop.Core.Orders', 'MessyOrder'),
    'src/Shop.Worker/MessyWorker.cs': messy('Shop.Worker', 'MessyWorker'),
    'tests/Shop.Core.Tests/MessyTest.cs': messy('Shop.Core.Tests', 'MessyTest'),
    'src/Shop.Core/Severity/.editorconfig': lines('[*.cs]', 'csharp_style_var_for_built_in_types = true', 'dotnet_diagnostic.IDE0007.severity = suggestion'),
    'src/Shop.Core/Severity/Var.cs': lines('namespace Shop.Core.Severity;', '', 'public class Var', '{', '    public int Count()', '    {', '        int count = 1;', '        return count;', '    }', '}'),
    // Added to the solution by their parts: a solution run would build them too
    'src/Legacy8/Legacy8.csproj': lines('<Project Sdk="Microsoft.NET.Sdk">', '', '  <PropertyGroup>', '    <OutputType>Exe</OutputType>', '    <TargetFramework>net8.0</TargetFramework>', '    <ImplicitUsings>enable</ImplicitUsings>', '  </PropertyGroup>', '', '</Project>'),
    'src/Legacy8/Program.cs': lines('using System.Text;', '', 'Console.WriteLine("legacy");'),
    'src/Legacy8/global.json': JSON.stringify({ sdk: { version: sdk8 ?? '8.0.100', rollForward: 'latestPatch' } }, null, 2),
    'src/Broken/Broken.csproj': lines('<Project Sdk="Microsoft.NET.Sdk">', '', '  <PropertyGroup>', `    <TargetFramework>${tfm}</TargetFramework>`, '  </PropertyGroup>', '', '  <ItemGroup>', '    <PackageReference Include="Shinobi.Does.Not.Exist" Version="1.0.0" />', '  </ItemGroup>', '', '</Project>'),
    'src/Broken/Broken.cs': lines('namespace Broken;', '', 'public class Broken', '{', '}'),
};
const ws = prepareWorkspace({}, files);
const path = file => join(ws.folder, ...file.split('/'));
const read = file => readFileSync(path(file), 'utf8');
const addToSolution = project => writeFileSync(path('Contoso.slnx'), read('Contoso.slnx').replace('<Project Path="src/Shop.Core/Shop.Core.csproj" />', `<Project Path="${project}" />\n    <Project Path="src/Shop.Core/Shop.Core.csproj" />`));
/** Cleaned: no unused using, every line indented by a multiple of four */
const cleaned = text => !/System\.Text/.test(text) && text.split(/\r?\n/).every(line => /^( {4})*(\S|$)/.test(line)) && /^ {8}return 1;/m.test(text);

// Typed text goes into the editor as it is
const { app, win } = await launch(ws, { userSettings: { 'editor.autoClosingBrackets': 'never', 'editor.autoIndent': 'none' }, args: ['--password-store=basic'] });
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined); // a read that timed out: not yet
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};
const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => []));
/** The steps the progress notification named during a run ("Formatting (1 of 3)"), watched in the window */
const watchProgress = () => win.evaluate(() => {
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
const steps = () => win.evaluate(() => window.__steps);
const finished = () => waitForToast(win, /Code Cleanup finished/, 300);
/** Runs a palette command once the palette's input has the focus with its '>' (typing earlier lands in the editor) */
const palette = async (title, run = true) => {
    for (let attempt = 1; ; attempt++) {
        await win.keyboard.press('Control+Shift+p');
        if (await until(() => win.evaluate(() => !!document.activeElement?.matches('.quick-input-widget .quick-input-box input') && document.activeElement.value === '>'), 3)) break;
        if (attempt >= 3) throw new Error(`the command palette did not open for ${title}`);
        await win.keyboard.press('Escape');
        if (await win.evaluate(() => document.activeElement === document.body)) await win.locator('.tabs-container .tab.active').first().click().catch(() => {});
    }
    await win.keyboard.type(title);
    await win.waitForTimeout(900);
    if (run) await win.keyboard.press('Enter');
};
const quickOpen = async name => {
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(name);
    await pickQuick(win, new RegExp(`^${name.split('/').pop().replace(/\./g, '\\.')}\\b`));
    await until(async () => (await editorTabs(win)).includes(name.split('/').pop()), 10);
};
const editorText = () => win.locator('.editor-instance .view-lines').first().innerText().then(t => t.replace(/\u00a0/g, ' '), () => '');

try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Catalog']);

    await part('file', async () => {
        await watchProgress();
        await contextMenu(win, tree, 'Messy.cs', ['Code Cleanup']);
        const done = await finished();
        check('Code Cleanup on a C# file in the tree: the message counts 1 file', !!done && /Code Cleanup finished: 1 file changed/.test(await done.innerText()), await toastText());
        check('the progress named the three steps', JSON.stringify(await steps()) === JSON.stringify(['Formatting (1 of 3)', 'Removing unused usings (2 of 3)', 'Applying code style fixes (3 of 3)']), JSON.stringify(await steps()));
        check('the file is cleaned on disk (indentation, the unused using gone)', cleaned(read('src/Shop.Core/Catalog/Messy.cs')), read('src/Shop.Core/Catalog/Messy.cs'));
        check('a file outside it stays messy', read('src/Shop.Core/Orders/MessyOrder.cs') === files['src/Shop.Core/Orders/MessyOrder.cs'] && read('src/Shop.Core/Catalog/Messy2.cs') === files['src/Shop.Core/Catalog/Messy2.cs']);
        await clearToasts(win);
    });

    await part('not C#', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker']);
        await contextMenu(win, tree, 'appsettings.json', ['Code Cleanup']);
        check('on a file that is not C# it says Code Cleanup works on C# files', !!await waitForToast(win, /Code Cleanup works on C# files/, 15), await toastText());
        await clearToasts(win);
    });

    await part('folder', async () => {
        await watchProgress();
        await contextMenu(win, tree, 'Orders', ['Code Cleanup']);
        const done = await finished();
        check('Code Cleanup on a folder: the message counts the files', !!done && /Code Cleanup finished: \d+ files? changed/.test(await done.innerText()), await toastText());
        check('the folder\'s messy file is cleaned', cleaned(read('src/Shop.Core/Orders/MessyOrder.cs')), read('src/Shop.Core/Orders/MessyOrder.cs'));
        check('the three steps', (await steps()).length === 3, JSON.stringify(await steps()));
        check('a file of the project outside the folder stays messy', read('src/Shop.Core/Catalog/Messy2.cs') === files['src/Shop.Core/Catalog/Messy2.cs']);
        await clearToasts(win);
    });

    await part('project', async () => {
        await watchProgress();
        await contextMenu(win, tree, 'Shop.Worker', ['Code Cleanup']);
        const done = await finished();
        check('Code Cleanup on a project: the message counts the files', !!done && /Code Cleanup finished: \d+ files? changed/.test(await done.innerText()), await toastText());
        check('the project\'s messy file is cleaned', cleaned(read('src/Shop.Worker/MessyWorker.cs')), read('src/Shop.Worker/MessyWorker.cs'));
        check('the three steps', (await steps()).length === 3, JSON.stringify(await steps()));
        check('another project\'s file stays messy', read('tests/Shop.Core.Tests/MessyTest.cs') === files['tests/Shop.Core.Tests/MessyTest.cs']);
        await clearToasts(win);
    });

    await part('IDE0130', async () => {
        // IDE0130 (namespace does not match the folder) at warning: its fix crashed `dotnet format style` ("Changing document properties is not
        // supported"), the run failed at "Applying code style fixes"; Code Cleanup leaves the namespace to Sync Namespaces
        const editorconfig = 'src/Shop.Worker/.editorconfig';
        const wrong = 'src/Shop.Worker/Jobs/Wrong.cs';
        writeFileSync(path(editorconfig), lines('[*.cs]', 'dotnet_diagnostic.IDE0130.severity = warning'));
        mkdirSync(path('src/Shop.Worker/Jobs'), { recursive: true });
        writeFileSync(path(wrong), messy('Elsewhere.Somewhere', 'Wrong'));
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker', 'Jobs']);
        await watchProgress();
        await contextMenu(win, tree, 'Shop.Worker', ['Code Cleanup']);
        const outcome = await waitForToast(win, /Code Cleanup finished|Code Cleanup failed/, 300);
        const text = outcome ? await outcome.innerText() : await toastText();
        check('with IDE0130 at warning and a namespace that does not match its folder, Code Cleanup of the project finishes', !!outcome && /Code Cleanup finished/.test(text), text);
        check('it does not fail at "Applying code style fixes"', !/failed at "Applying code style fixes"/.test(text), text);
        check('the three steps ran', (await steps()).length === 3, JSON.stringify(await steps()));
        check('the file is cleaned, its namespace left alone', cleaned(read(wrong)) && /namespace Elsewhere\.Somewhere;/.test(read(wrong)), read(wrong));
        await clearToasts(win);
        rmSync(path(editorconfig));
        rmSync(path(wrong));
    });

    await part('Cancel', async () => {
        await watchProgress();
        await contextMenu(win, tree, 'Contoso', ['Code Cleanup']);
        const progress = win.locator('.notification-toast').filter({ hasText: 'Removing unused usings (2 of 3)' }).first();
        check('the solution run reaches the second step', await until(async () => await progress.count() > 0, 300), JSON.stringify(await steps()));
        await progress.getByRole('button', { name: 'Cancel' }).click();
        const cancelled = await waitForToast(win, /Code Cleanup of Contoso\.slnx was cancelled/, 60);
        check('Cancel stops it: the message says so (files of the first step stay changed)', !!cancelled && /earlier steps stay changed/.test(await cancelled.innerText()), await toastText());
        check('no third step', !(await steps()).some(step => step.includes('3 of 3')), JSON.stringify(await steps()));
        await clearToasts(win);
    });

    await part('solution', async () => {
        // Messy again: how much the cancelled run left to do depends on when Cancel landed (on CI it once took 9 s, step 2 had finished,
        // and this run found nothing to change)
        for (const [file, text] of Object.entries(files)) if (/Messy\w*\.cs$/.test(file)) writeFileSync(path(file), text);
        await watchProgress();
        await contextMenu(win, tree, 'Contoso', ['Code Cleanup']);
        const done = await finished();
        check('Code Cleanup on the solution: the message counts the files', !!done && /Code Cleanup finished: \d+ files? changed/.test(await done.innerText()), await toastText());
        check('the three steps', (await steps()).length === 3, JSON.stringify(await steps()));
        check('a messy file of a test project is cleaned', cleaned(read('tests/Shop.Core.Tests/MessyTest.cs')), read('tests/Shop.Core.Tests/MessyTest.cs'));
        check('and one in Shop.Core', cleaned(read('src/Shop.Core/Catalog/Messy2.cs')), read('src/Shop.Core/Catalog/Messy2.cs'));
        await clearToasts(win);
    });

    await part('editor', async () => {
        writeFileSync(path('src/Shop.Core/Catalog/Messy2.cs'), files['src/Shop.Core/Catalog/Messy2.cs']);
        await quickOpen('Messy2.cs');
        const tab = win.locator('.tabs-container .tab').filter({ hasText: 'Messy2.cs' });
        check('the messy file is in the editor', await until(async () => /System\.Text/.test(await editorText())), await editorText());
        // A change at the end, not saved
        await win.locator('.editor-instance .view-lines').first().click();
        await win.keyboard.press('Control+End');
        await win.keyboard.type('// typed');
        check('the editor is dirty', await until(async () => /\bdirty\b/.test(await tab.getAttribute('class', { timeout: 1000 }) ?? ''), 5));
        await win.keyboard.press('Control+k');
        await win.keyboard.press('Control+e');
        const done = await finished();
        check('Ctrl+K, Ctrl+E in a C# file runs Code Cleanup (1 file)', !!done && /1 file changed/.test(await done.innerText()), await toastText());
        check('the change typed was saved first (on disk, cleaned)', /\/\/ typed/.test(read('src/Shop.Core/Catalog/Messy2.cs')) && cleaned(read('src/Shop.Core/Catalog/Messy2.cs')), read('src/Shop.Core/Catalog/Messy2.cs'));
        check('the editor shows the cleaned text, not dirty', await until(async () => !/System\.Text/.test(await editorText()) && !/\bdirty\b/.test(await tab.getAttribute('class', { timeout: 1000 }) ?? '')), await editorText());
        await clearToasts(win);

        writeFileSync(path('src/Shop.Core/Catalog/Messy2.cs'), files['src/Shop.Core/Catalog/Messy2.cs']);
        check('written messy again, the editor follows the file', await until(async () => /System\.Text/.test(await editorText())), await editorText());
        await palette('.NET: Code Cleanup');
        const again = await finished();
        check('.NET: Code Cleanup from the palette cleans the file in the editor', !!again && cleaned(read('src/Shop.Core/Catalog/Messy2.cs')), `${await toastText()} ${read('src/Shop.Core/Catalog/Messy2.cs')}`);
        check('and the editor shows it', await until(async () => !/System\.Text/.test(await editorText())), await editorText());
        await clearToasts(win);

        await quickOpen('Shop.Worker/appsettings.json');
        await palette('.NET: Code Cleanup', false);
        const items = await quickItems(win);
        check('in a non-C# file the palette has no .NET: Code Cleanup', !items.some(item => item.startsWith('.NET: Code Cleanup')), JSON.stringify(items));
        await win.keyboard.press('Escape');
    });

    await part('severity', async () => {
        const settings = path('.vscode/settings.json');
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Severity']);
        writeFileSync(settings, JSON.stringify({ 'shinobi.codeCleanup.severity': 'error' }, null, 2));
        // No sign in the window that VS Code has read the settings file again: give its watcher a moment
        await win.waitForTimeout(2000); // deliberate: no state shows that the setting was read; a pause before the input (the check waits for the cleanup's toast)
        await contextMenu(win, tree, 'Var.cs', ['Code Cleanup']);
        const nothing = await finished();
        check('severity error: a rule set to suggestion is left alone (nothing to change)', !!nothing && /nothing to change in Var\.cs/.test(await nothing.innerText()) && /int count = 1;/.test(read('src/Shop.Core/Severity/Var.cs')), `${await toastText()} ${read('src/Shop.Core/Severity/Var.cs')}`);
        await clearToasts(win);
        writeFileSync(settings, JSON.stringify({ 'shinobi.codeCleanup.severity': 'info' }, null, 2));
        await win.waitForTimeout(2000); // deliberate: as above, no state shows that the setting was read
        await contextMenu(win, tree, 'Var.cs', ['Code Cleanup']);
        const done = await finished();
        check('severity info: the same rule is fixed (var count)', !!done && /var count = 1;/.test(read('src/Shop.Core/Severity/Var.cs')), `${await toastText()} ${read('src/Shop.Core/Severity/Var.cs')}`);
        await clearToasts(win);
        writeFileSync(settings, '{}');
    });

    await part('8.0 SDK', async () => {
        addToSolution('src/Legacy8/Legacy8.csproj');
        await expandPath(win, tree, ['Contoso', 'src', 'Legacy8']);
        await settle(win, tree, 1000);
        await contextMenu(win, tree, 'Program.cs', ['Code Cleanup']);
        const first = await finished();
        check('under the 8.0 SDK (global.json) the unused using stays', !!first && /using System\.Text;/.test(read('src/Legacy8/Program.cs')), `${await toastText()} ${read('src/Legacy8/Program.cs')}`);
        await clearToasts(win);
        writeFileSync(path('src/Legacy8/.editorconfig'), lines('[*.cs]', 'dotnet_diagnostic.IDE0005.severity = warning'));
        await contextMenu(win, tree, 'Program.cs', ['Code Cleanup']);
        const second = await finished();
        check('with IDE0005 at warning in .editorconfig it goes', !!second && !/System\.Text/.test(read('src/Legacy8/Program.cs')) && /Console\.WriteLine/.test(read('src/Legacy8/Program.cs')), `${await toastText()} ${read('src/Legacy8/Program.cs')}`);
        await clearToasts(win);
    });

    await part('cannot restore', async () => {
        addToSolution('src/Broken/Broken.csproj');
        await rowByName(tree, 'Broken').waitFor({ timeout: 30000 });
        await contextMenu(win, tree, 'Broken', ['Code Cleanup']);
        const failed = await waitForToast(win, /Code Cleanup failed at "Removing unused usings"/, 300);
        check('a project that cannot restore: the error names the step and the reason', !!failed && /Restore operation failed/.test(await failed.innerText()), await toastText());
        await failed?.getByRole('button', { name: 'Show Output' }).click();
        const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
        // The output shows the lines in view (the end, a stack trace): its start too, from Ctrl+Home inside it. The trace names the
        // dotnet-format sources only where the SDK has them (Linux); Microsoft.CodeAnalysis.Tools is in its frames everywhere
        const end = await until(async () => /dotnet-format|Microsoft\.CodeAnalysis\.Tools/.test(await output()) && await output(), 15);
        // The editor's box, not its .view-lines: the lines are as tall as the text and scrolled, so in a smaller window (Windows CI, 1024x720)
        // the middle of .view-lines lies above the panel, on its title bar, and the click never lands
        await win.locator('.part.panel .monaco-editor').first().click();
        await win.keyboard.press('Control+Home');
        const start = await until(async () => /^> dotnet format/m.test(await output()) && await output(), 10);
        const seen = `${start || ''}\n${end || ''}`;
        check('Show Output opens the Code Cleanup output: the dotnet format command and its message', /^> dotnet format whitespace/m.test(seen) && /Restore operation failed/.test(seen), seen.slice(0, 1500));
    });
} finally {
    await app.close();
}
