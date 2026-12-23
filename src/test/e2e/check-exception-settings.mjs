// docs/run-and-debug.md, "Exception Settings": Visual Studio's Exception Settings window (Ctrl+Alt+E) in the real VS Code with both
// C# extensions' debuggers, on a small console app (written by the check) that loops: each round it throws an InvalidOperationException
// caught in user code, and a Demo.OrderException and a NotSupportedException from user lambdas that a library (optimized, no symbols:
// not user code) swallows, so both are user-unhandled.
// Per debugger (Microsoft's C# extension with vsdbg: needs Microsoft's VS Code, CODE_EXECUTABLE; the Open VSX one with netcoredbg):
// - Ctrl+Alt+E and .NET: Exception Settings open the tab, a second call shows the same tab
// - every type continuing when user-unhandled (the category row's context menu): F5 runs without a stop; Break When Thrown on
//   InvalidOperationException set while it runs stops there from the next throw
// - user-unhandled per type (Continue When Unhandled in User Code in a row's context menu): every type breaking, then all but
//   Demo.OrderException (a "!" condition on the user-unhandled filter), then only Demo.OrderException (a list): this measures whether a
//   condition on the user-unhandled filter works with each debugger
// - the next F5 applies the window from the first throw
// - All Exceptions ticked in the Breakpoints section during the session: every type stops; cleared again: the window's choices stay
// - from an exception stop, the Call Stack's Don't Break on This Exception Type and Break When This Exception Type Is Thrown, and the
//   next throws; Break When Thrown is not offered when the type breaks when thrown already
// - the settings survive Reload Window; Add (refused name, the added type checked), Delete in the row's menu, Restore to Default
//   (Cancel keeps, Restore clears)
// - with Microsoft's VS Code: what VS Code itself binds to Ctrl+Alt+E (Keyboard Shortcuts editor)
// Then VS Code in Chinese: the tab's texts and the row's context menu.
// PW_CSHARP=microsoft or open-vsx runs one debugger (default: both; Microsoft's only with CODE_EXECUTABLE). PW_CHINESE=off leaves the
// Chinese part out.
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, repo, launch, openSolutionExplorer, check, part, runCommand, findFrame, pickMenu, modal, editorTabs, closeActiveEditor,
    screenshotFailure, chinese, zh,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const IOE = 'System.InvalidOperationException';
const ORDER = 'Demo.OrderException';
const NSE = 'System.NotSupportedException';
const TYPES = { 'IOE-MARK': IOE, 'ORDER-MARK': ORDER, 'NSE-MARK': NSE };
/** Where a row is right-clicked: on the type name near the left; the row's middle can lie outside a narrow tab (CI's 1024x768 screen) */
const ON_NAME = { x: 170, y: 8 };

const PROGRAM = `using Lib;

namespace Demo;

public class OrderException(string message) : Exception(message);

public static class Program
{
    public static void Main()
    {
        for (var round = 0; ; round++)
        {
            File.WriteAllText("round.txt", round.ToString());
            try { throw new InvalidOperationException("IOE-MARK caught in user code"); }
            catch (InvalidOperationException) { }
            Helper.Swallow(() => throw new OrderException("ORDER-MARK swallowed by Lib"));
            Helper.Swallow(() => throw new NotSupportedException("NSE-MARK swallowed by Lib"));
            Thread.Sleep(300);
        }
    }
}
`;
const HELPER = `namespace Lib;

public static class Helper
{
    // Calls user code and swallows what it throws: user-unhandled for the debugger (this library is not user code)
    public static void Swallow(Action action)
    {
        try { action(); }
        catch (Exception) { }
    }
}
`;

/**
 * The app's target framework: PW_TFM if set; else net10.0 while a .NET 10 runtime is installed; else the SDK's major version.
 * Arch's source-built .NET 11 runtime (11.0.1) makes netcoredbg crash at startup (its DAC, libmscordaccore.so; netcoredbg issue
 * #165), so the debugger parts can't pass on it. Drop the net10 preference once Arch ships a runtime 11 that netcoredbg can debug.
 */
function appFramework() {
    if (process.env.PW_TFM) return process.env.PW_TFM;
    const runtimes = execSync('dotnet --list-runtimes', { encoding: 'utf8' });
    if (/^Microsoft\.NETCore\.App 10\./m.test(runtimes)) return 'net10.0';
    return `net${execSync('dotnet --version', { encoding: 'utf8' }).trim().split('.')[0]}.0`;
}

/** The console app in a folder of its own, built */
function prepareApp() {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Demo');
    const tfm = appFramework();
    const write = (path, text) => { mkdirSync(join(folder, path, '..'), { recursive: true }); writeFileSync(join(folder, path), text); };
    write('Demo.slnx', '<Solution>\n  <Project Path="App/App.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n');
    write('App/App.csproj', `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="../Lib/Lib.csproj" />\n  </ItemGroup>\n</Project>\n`);
    write('App/Program.cs', PROGRAM);
    // Not user code for Just My Code: optimized, no symbols
    write('Lib/Lib.csproj', `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n    <Optimize>true</Optimize>\n    <DebugType>none</DebugType>\n    <DebugSymbols>false</DebugSymbols>\n  </PropertyGroup>\n</Project>\n`);
    write('Lib/Helper.cs', HELPER);
    // read-only: keys typed while a stop takes the focus (a palette closed by it) must not land in the code
    write('.vscode/settings.json', JSON.stringify({ 'files.readonlyInclude': { '**/*.cs': true } }, null, 2));
    write('.vscode/launch.json', JSON.stringify({
        version: '0.2.0',
        configurations: [{
            name: 'Demo App', type: 'coreclr', request: 'launch', program: `\${workspaceFolder}/App/bin/Debug/${tfm}/App.dll`,
            cwd: '${workspaceFolder}/App', console: 'internalConsole', stopAtEntry: false,
        }],
    }, null, 2));
    execSync('dotnet build Demo.slnx -v q -nologo', { cwd: folder, stdio: 'ignore' });
    return { work, folder };
}

/** One run of VS Code with one C# extension: `kind` is 'microsoft' (vsdbg) or 'open-vsx' (netcoredbg) */
async function runWith(kind) {
    const ws = prepareApp();
    const label = kind === 'microsoft' ? 'vsdbg' : 'netcoredbg';
    console.log(`\n=== ${label} (${kind === 'microsoft' ? 'ms-dotnettools.csharp' : 'muhammad-sammy.csharp'}) ===`);
    const { app, win } = await launch(ws, kind === 'microsoft' ? { csharp: true, microsoftOnly: true } : { csharp: 'open-vsx' });
    const round = () => { try { return Number(readFileSync(join(ws.folder, 'App/round.txt'), 'utf8')); } catch { return -1; } };
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 4; i++) {
            if (await Promise.resolve().then(condition).catch(() => false)) return true; // a read that timed out: not yet
            await win.waitForTimeout(250);
        }
        return false;
    };

    // ---- the debugger ----
    const continueButton = () => win.locator('.debug-toolbar .codicon-debug-continue').first();
    const toolbar = () => win.locator('.debug-toolbar');
    const paused = () => continueButton().isVisible().catch(() => false);
    /** The exception widget's text at the stop (the type from the marker in its message) */
    const stopInfo = async () => {
        let text = '';
        for (let i = 0; i < 40 && !/-MARK/.test(text); i++) {
            text = (await win.locator('.exception-widget').allInnerTexts().catch(() => [])).join(' ').replace(/\s+/g, ' ').trim();
            if (!/-MARK/.test(text)) await win.waitForTimeout(250);
        }
        const marker = Object.keys(TYPES).find(key => text.includes(key));
        return { type: marker ? TYPES[marker] : `? ${text.slice(0, 160)}`, text };
    };
    /** The next stop within `seconds` (undefined: the program ran on) */
    const nextStop = async seconds => await waitFor(paused, seconds) ? stopInfo() : undefined;
    const resume = async () => {
        await continueButton().click();
        await waitFor(async () => !await paused(), 5);
        // the widget of the stop before must be gone, or the next stop reads it
        await waitFor(async () => await win.locator('.exception-widget').count() === 0, 3);
    };
    /** The types of the next `count` stops (each continued), fewer when the program runs on for `seconds` */
    const stops = async (count, seconds = 10) => {
        const types = [];
        for (let i = 0; i < count; i++) {
            const stop = await nextStop(seconds);
            if (!stop) break;
            types.push(stop.type);
            if (process.env.PW_VERBOSE) console.log(`      stop: ${stop.text.slice(0, 120)}`);
            await resume();
        }
        return types;
    };
    /** After a change: a stop of the settings before (already on its way) is continued, then the stops of the new ones are read */
    const drain = async () => {
        await win.waitForTimeout(1500);
        for (let i = 0; i < 3 && await paused(); i++) { await resume(); await win.waitForTimeout(700); }
    };
    const start = async () => {
        // a session a failed part left running
        if (await toolbar().isVisible().catch(() => false)) await stopSession();
        await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
        await runCommand(win, 'Debug: Start Debugging');
        const running = await waitFor(async () => await toolbar().isVisible().catch(() => false), 60);
        const rounds = await waitFor(async () => round() >= 0, 60);
        check(`${label}: F5 starts the app in the debugger`, running && rounds, `toolbar ${running}, round.txt ${round()}`);
    };
    const stopSession = async () => {
        // the toolbar's button: keys typed into the palette could go into the editor when a stop takes the focus
        if (await toolbar().isVisible().catch(() => false)) await win.locator('.debug-toolbar .codicon-debug-stop').first().click();
        await waitFor(async () => !await toolbar().isVisible().catch(() => false), 30);
        writeFileSync(join(ws.folder, 'App/round.txt'), '-1');
    };

    // ---- the Exception Settings tab ----
    const exceptionTabs = async () => (await editorTabs(win)).filter(name => name === 'Exception Settings').length;
    let frame;
    /** Opens the tab, kept in a locked group of its own on the right: a stop opens Program.cs in the other group, the tab stays in view */
    const openTab = async () => {
        await runCommand(win, '.NET: Exception Settings');
        frame = await findFrame(win, /Common Language Runtime Exceptions/, 30);
        const groups = win.locator('.editor-group-container');
        const inFirst = async () => (await groups.first().locator('.tab .label-name').allTextContents()).some(name => name.trim() === 'Exception Settings');
        if (await groups.count() < 2 && await inFirst()) {
            await runCommand(win, 'View: Move Editor into Right Group');
            await waitFor(async () => await groups.count() === 2, 5);
            await runCommand(win, 'View: Lock Editor Group');
        } else if (await inFirst()) {
            await runCommand(win, 'View: Move Editor into Next Group');
        }
        await win.waitForTimeout(800);
        frame = await findFrame(win, /Common Language Runtime Exceptions/, 30);
        return frame;
    };
    const box = name => frame.getByLabel(`${name}: Break When Thrown`, { exact: true });
    const rowOf = name => frame.locator('tr').filter({ has: frame.locator('td', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\(added\\))?$`) }) }).first();
    const categoryRow = () => frame.locator('tr.root');
    const rowContext = async row => JSON.parse(await row.getAttribute('data-vscode-context'));
    /** Sets Break When Thrown of a type (searching for it, as a user would) */
    const setThrown = async (name, value) => {
        await frame.getByLabel('Search', { exact: true }).fill(name);
        await win.waitForTimeout(300);
        if (await box(name).isChecked() !== value) await box(name).click();
        await waitFor(async () => await box(name).isChecked({ timeout: 1000 }) === value, 5);
        await frame.getByLabel('Search', { exact: true }).fill('');
    };
    /** The labels of a webview row's context menu, closed again */
    const menuOf = async row => {
        await row.scrollIntoViewIfNeeded();
        const menu = win.locator('.context-view .monaco-menu:visible').first();
        for (let attempt = 0; attempt < 3; attempt++) {
            await row.click({ button: 'right', position: ON_NAME });
            if (await menu.waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
        }
        await menu.waitFor({ timeout: 3000 });
        const items = await menu.locator('.action-item').evaluateAll(items => items.map(item => ({
            label: item.querySelector('.action-label')?.textContent?.trim() ?? '',
            checked: item.querySelector('.action-menu-item')?.getAttribute('aria-checked') === 'true'
                || !!item.querySelector('.menu-item-check:not([style*="display: none"])')?.offsetParent && item.classList.contains('checked'),
            raw: item.outerHTML.slice(0, 300),
        })).filter(item => item.label));
        await win.keyboard.press('Escape');
        await win.waitForTimeout(300);
        return items;
    };
    /** Continue When Unhandled in User Code on a row (a type's, or the category's) until its context says `continues` */
    const setContinues = async (row, continues) => {
        if ((await rowContext(row)).exceptionContinuesUnhandled === continues) return;
        await row.scrollIntoViewIfNeeded();
        // a menu a focus change closed at once (CI run 50923949819): right-click again
        const menu = win.locator('.context-view .monaco-menu:visible').first();
        for (let attempt = 0; attempt < 3; attempt++) {
            await row.click({ button: 'right', position: ON_NAME });
            if (await menu.waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
        }
        await pickMenu(win, ['Continue When Unhandled in User Code']);
        await waitFor(async () => (await rowContext(row)).exceptionContinuesUnhandled === continues, 5);
    };

    // ---- the Call Stack ----
    const callStackMenu = async () => {
        await runCommand(win, 'Debug: Focus on Call Stack View');
        const top = win.locator('.debug-call-stack .monaco-list-row').filter({ hasText: /Program|Main|<Main>|lambda/i }).first();
        await top.waitFor({ timeout: 10000 });
        await top.click({ button: 'right' });
        await win.locator('.context-view .monaco-menu:visible').first().waitFor({ timeout: 8000 });
        return top;
    };
    const callStackLabels = async () => {
        await callStackMenu();
        const labels = (await win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(text => text.trim()).filter(Boolean);
        await win.keyboard.press('Escape');
        return labels;
    };

    // ---- the Breakpoints section ----
    const allExceptionsFilter = async () => {
        await runCommand(win, 'Debug: Focus on Breakpoints View');
        const row = win.locator('.debug-breakpoints .monaco-list-row').filter({ hasText: kind === 'microsoft' ? /^\s*All Exceptions/ : /^\s*all\s*$/ }).first();
        await row.waitFor({ timeout: 10000 });
        const box = row.locator('input[type=checkbox], [role=checkbox], .monaco-checkbox').first();
        const isChecked = async () => await box.evaluate(e => e.checked === true || e.getAttribute('aria-checked') === 'true' || e.classList.contains('checked')).catch(() => false);
        /** Ticks or clears it with a click (VS Code's checkbox is drawn over the input) */
        return {
            set: async value => {
                if (await isChecked() !== value) await box.click({ force: true });
                await waitFor(async () => await isChecked() === value, 5);
                return await isChecked() === value;
            },
        };
    };

    try {
        await openSolutionExplorer(win);

        await part(`${label}: opening the tab`, async () => {
            await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
            await win.keyboard.press('Control+Alt+e');
            const byKey = await waitFor(async () => await exceptionTabs() === 1, 15);
            check(`${label}: Ctrl+Alt+E opens the Exception Settings tab`, byKey, JSON.stringify(await editorTabs(win)));
            if (byKey) await closeActiveEditor(win);
            await openTab();
            check(`${label}: .NET: Exception Settings opens the tab`, !!frame && await exceptionTabs() === 1, JSON.stringify(await editorTabs(win)));
            await openTab();
            await openTab();
            check(`${label}: a second call shows the same tab (one tab)`, await exceptionTabs() === 1, JSON.stringify(await editorTabs(win)));
            const headers = (await frame.locator('th').allTextContents()).map(text => text.trim());
            check(`${label}: Visual Studio's columns (Break When Thrown, Exception, Additional Actions)`, JSON.stringify(headers) === JSON.stringify(['Break When Thrown', 'Exception', 'Additional Actions']), JSON.stringify(headers));
            const note = await frame.locator('p.note').allTextContents();
            check(`${label}: the note names the debugger`, note.join(' ').includes(kind === 'microsoft' ? 'Microsoft\'s debugger' : 'netcoredbg'), JSON.stringify(note));
        });

        await part(`${label}: Break When Thrown set during the session`, async () => {
            // Every type continues when user-unhandled: nothing stops the loop
            await setContinues(categoryRow(), true);
            check(`${label}: the category row shows Continue when unhandled in user code`, (await categoryRow().innerText()).includes('Continue when unhandled in user code'));
            await start();
            const quiet = await nextStop(5);
            check(`${label}: with every type continuing and nothing checked, the app runs without a stop`, !quiet && round() > 2, `${quiet?.type ?? 'no stop'}, round ${round()}`);
            await setThrown(IOE, true);
            const after = await stops(3, 10);
            check(`${label}: Break When Thrown on ${IOE} set while it runs stops on it from the next throw (only there)`, after.length === 3 && after.every(type => type === IOE), JSON.stringify(after));
            check(`${label}: the root row shows the dash (some types checked)`, await frame.getByLabel('Common Language Runtime Exceptions: Break When Thrown', { exact: true }).evaluate(e => e.indeterminate));
        });

        await part(`${label}: user-unhandled per type`, async () => {
            // The choices are made with no session: while every type breaks when user-unhandled the app stops every few hundred ms, and
            // a stop that takes the focus closes the row's context menu (CI runs 50915907937, 50923949819: netcoredbg once, vsdbg once).
            // Changes during a session are covered by Break When Thrown above, the Breakpoints section and the Call Stack below.
            await stopSession();
            await setThrown(IOE, false);
            // Add the custom type: as in Visual Studio it comes checked; cleared again here
            await frame.getByRole('button', { name: 'Add', exact: true }).click();
            const input = frame.getByLabel('Exception type to add', { exact: true });
            await input.fill(ORDER);
            await input.press('Enter');
            await waitFor(async () => await box(ORDER).count() > 0, 5);
            check(`${label}: Add puts ${ORDER} in the list, checked`, await box(ORDER).isChecked().catch(() => false));
            await setThrown(ORDER, false);
            await setContinues(categoryRow(), false);
            /** F5 with the window's choices as they are now: the types of its first stops, then the session is stopped */
            const run = async count => {
                await start();
                const types = await stops(count, 15);
                await stopSession();
                return types;
            };
            const all = await run(6);
            check(`${label}: every type breaking when user-unhandled (the category's menu): both swallowed exceptions stop, the caught one not`,
                all.includes(ORDER) && all.includes(NSE) && !all.includes(IOE), JSON.stringify(all));
            const menu = await menuOf(rowOf(ORDER));
            const item = menu.find(entry => entry.label === 'Continue When Unhandled in User Code');
            check(`${label}: a row's context menu has Continue When Unhandled in User Code, and Delete for an added type`, !!item && menu.some(entry => entry.label === 'Delete'), JSON.stringify(menu.map(entry => entry.label)));
            await setContinues(rowOf(ORDER), true);
            check(`${label}: the row shows Continue when unhandled in user code`, (await rowOf(ORDER).innerText()).includes('Continue when unhandled in user code'));
            const notOrder = await run(4);
            check(`${label}: MEASURED a "!" condition on the user-unhandled filter: Continue on ${ORDER} leaves only ${NSE}`,
                notOrder.length === 4 && notOrder.every(type => type === NSE), JSON.stringify(notOrder));
            await setContinues(categoryRow(), true);
            await setContinues(rowOf(ORDER), false);
            // the window's state before F5: the other types continue (the category row shows the mix), Demo.OrderException does not
            check(`${label}: ${NSE} continues when user-unhandled, ${ORDER} does not`, await waitFor(async () => (await rowContext(rowOf(NSE))).exceptionContinuesUnhandled === true
                && (await rowContext(rowOf(ORDER))).exceptionContinuesUnhandled === false, 5));
            const onlyOrder = await run(4);
            check(`${label}: MEASURED a list condition on the user-unhandled filter: only ${ORDER} breaking when user-unhandled stops only on it`,
                onlyOrder.length === 4 && onlyOrder.every(type => type === ORDER), JSON.stringify(onlyOrder));
        });

        await part(`${label}: the next F5`, async () => {
            await setThrown(IOE, true);
            await start();
            const first = await stops(4, 20);
            check(`${label}: the next F5 applies the window from the first throw (${IOE} thrown, ${ORDER} user-unhandled)`,
                first[0] === IOE && first.includes(ORDER) && !first.includes(NSE), JSON.stringify(first));
        });

        await part(`${label}: the Breakpoints section during the session`, async () => {
            // While paused: a stop while typing into the palette would take the keys
            await nextStop(15);
            const filter = await allExceptionsFilter();
            check(`${label}: All Exceptions ticked in the Breakpoints section`, await filter.set(true));
            await resume();
            await drain();
            const ticked = await stops(6, 10);
            check(`${label}: All Exceptions ticked in the Breakpoints section: every type stops when thrown`,
                [IOE, ORDER, NSE].every(type => ticked.includes(type)), JSON.stringify(ticked));
            await nextStop(15);
            check(`${label}: All Exceptions cleared again`, await (await allExceptionsFilter()).set(false));
            await resume();
            await drain();
            const cleared = await stops(6, 10);
            check(`${label}: cleared again: the window's choices stay (${IOE} thrown, ${ORDER} user-unhandled, ${NSE} not)`,
                cleared.includes(IOE) && cleared.includes(ORDER) && !cleared.includes(NSE), JSON.stringify(cleared));
        });

        await part(`${label}: the Call Stack's commands`, async () => {
            let stop = await nextStop(10);
            for (let i = 0; i < 4 && stop && stop.type !== IOE; i++) { await resume(); stop = await nextStop(10); }
            check(`${label}: stopped on ${IOE}`, stop?.type === IOE, JSON.stringify(stop));
            const labels = await callStackLabels();
            check(`${label}: thrown and checked: the Call Stack offers Don't Break on This Exception Type, not Break When Thrown`,
                labels.includes('Don\'t Break on This Exception Type') && !labels.includes('Break When This Exception Type Is Thrown') && labels.includes('Exception Settings'), JSON.stringify(labels));
            await callStackMenu();
            await pickMenu(win, ['Don\'t Break on This Exception Type']);
            await waitFor(async () => !await box(IOE).isChecked({ timeout: 1000 }), 5);
            check(`${label}: Don't Break clears ${IOE} in the window`, !await box(IOE).isChecked());
            const selected = await rowOf(IOE).getAttribute('aria-selected');
            check(`${label}: the window selects the stopped type's row`, selected === 'true', String(selected));
            await resume();
            const without = await stops(4, 10);
            check(`${label}: the next stops leave ${IOE} out`, without.length > 0 && !without.includes(IOE), JSON.stringify(without));
            stop = await nextStop(10);
            check(`${label}: stopped on ${ORDER} (user-unhandled)`, stop?.type === ORDER, JSON.stringify(stop));
            const orderLabels = await callStackLabels();
            check(`${label}: user-unhandled: Break When This Exception Type Is Thrown and Don't Break are offered`,
                orderLabels.includes('Break When This Exception Type Is Thrown') && orderLabels.includes('Don\'t Break on This Exception Type'), JSON.stringify(orderLabels));
            await callStackMenu();
            await pickMenu(win, ['Break When This Exception Type Is Thrown']);
            await waitFor(async () => await box(ORDER).isChecked({ timeout: 1000 }), 5);
            check(`${label}: Break When Thrown checks ${ORDER} in the window`, await box(ORDER).isChecked());
            await resume();
            const thrown = await stops(3, 10);
            check(`${label}: ${ORDER} now stops when thrown (and still only it)`, thrown.length === 3 && thrown.every(type => type === ORDER), JSON.stringify(thrown));
            // Checked, Demo.OrderException stops when thrown and then again as user-unhandled (the debugger tells them apart in
            // exceptionInfo's breakMode, which the page does not show): Don't Break clears the column it stopped for, whichever it was
            stop = await nextStop(10);
            await callStackMenu();
            await pickMenu(win, ['Don\'t Break on This Exception Type']);
            const isThrownCleared = () => box(ORDER).isChecked({ timeout: 1000 }).then(checked => !checked, () => false);
            const isContinues = async () => !!JSON.parse(await rowOf(ORDER).getAttribute('data-vscode-context', { timeout: 1000 }).catch(() => null) ?? '{}').exceptionContinuesUnhandled;
            // one of the two columns changes: wait for either, then tell which
            await waitFor(async () => await isThrownCleared() || await isContinues(), 5);
            const thrownCleared = await isThrownCleared();
            const continues = await isContinues();
            console.log(`      Don't Break on ${ORDER}: ${thrownCleared ? 'Break When Thrown cleared (a thrown stop)' : continues ? 'Continue When Unhandled set (a user-unhandled stop)' : 'nothing changed'}`);
            check(`${label}: Don't Break clears one column (Break When Thrown, or sets Continue When Unhandled)`, thrownCleared !== !!continues, `thrown cleared ${thrownCleared}, continues ${continues}`);
            await resume();
            await drain();
            const after = await stops(3, 10);
            check(`${label}: ${ORDER} keeps stopping by the other column only`, after.length >= 1 && after.every(type => type === ORDER), JSON.stringify(after));
            await stopSession();
        });

        await part(`${label}: Reload Window keeps the settings`, async () => {
            await setThrown(IOE, true);
            await runCommand(win, 'Developer: Reload Window');
            await win.waitForTimeout(3000);
            await win.locator('.monaco-workbench').waitFor({ timeout: 60000 });
            await openSolutionExplorer(win);
            // VS Code may bring the tab back by itself (a webview panel without a serializer does not): open it
            await openTab();
            check(`${label}: after Reload Window ${IOE} is still checked and ${ORDER} still listed`,
                !!frame && await box(IOE).isChecked().catch(() => false) && await box(ORDER).count() === 1, '');
        });

        await part(`${label}: Add, Delete, Restore to Default`, async () => {
            await frame.getByRole('button', { name: 'Add', exact: true }).click();
            const input = frame.getByLabel('Exception type to add', { exact: true });
            await input.fill('not a type');
            const problem = await frame.locator('.add-row .problem').innerText().catch(() => '');
            const addButtons = frame.locator('.add-row button', { hasText: /^Add$/ });
            check(`${label}: Add refuses a name with a space`, /full type name/.test(problem) && await addButtons.isDisabled(), problem);
            await input.fill('My.Other+Nested');
            await input.press('Enter');
            await waitFor(async () => await box('My.Other+Nested').count() > 0, 5);
            check(`${label}: a nested type is added, checked`, await box('My.Other+Nested').isChecked().catch(() => false));
            await rowOf('My.Other+Nested').click({ button: 'right', position: ON_NAME });
            await pickMenu(win, ['Delete']);
            check(`${label}: Delete in the row's menu removes the added type`, await waitFor(async () => await box('My.Other+Nested').count() === 0, 5));
            const catalogMenu = await menuOf(rowOf(NSE));
            check(`${label}: no Delete for a type of the list`, !catalogMenu.some(entry => entry.label === 'Delete'), JSON.stringify(catalogMenu.map(entry => entry.label)));

            await frame.getByRole('button', { name: 'Restore to Default', exact: true }).click();
            let dialog = await modal(win);
            check(`${label}: Restore to Default asks`, !!dialog && /Restore the exception settings/.test(dialog.text), dialog?.text);
            await dialog?.press('Cancel');
            check(`${label}: Cancel keeps the settings`, await box(IOE).isChecked() && await box(ORDER).count() === 1);
            await frame.getByRole('button', { name: 'Restore to Default', exact: true }).click();
            dialog = await modal(win);
            await dialog?.press('Restore');
            check(`${label}: Restore clears the choices and the added types`, await waitFor(async () => await box(ORDER).count() === 0 && !await box(IOE).isChecked({ timeout: 1000 }), 5));
        });

        if (kind === 'microsoft' && process.env.CODE_EXECUTABLE) {
            await part('Ctrl+Alt+E in VS Code\'s own key bindings', async () => {
                await runCommand(win, 'Preferences: Open Keyboard Shortcuts');
                // Microsoft's VS Code 1.151 opens it as a modal editor; a key in quotes lists the bindings of exactly that key
                const search = win.getByPlaceholder('Type to search in keybindings').first();
                await search.waitFor({ timeout: 15000 });
                await search.click();
                await win.keyboard.type('"ctrl+alt+e"');
                const readRows = async () => (await win.locator('.keybindings-editor .monaco-list-row, .keybindings-table-container .monaco-list-row').allInnerTexts().catch(() => []))
                    .map(text => text.replace(/\s+/g, ' ').trim());
                // the list filters as the search is typed: wait until it lists Exception Settings and no longer the whole table
                await waitFor(async () => { const listed = await readRows(); return listed.length < 10 && listed.some(text => /Exception Settings/.test(text)); }, 10);
                const rows = await readRows();
                console.log(`      Ctrl+Alt+E in Microsoft's VS Code on ${process.platform}: ${JSON.stringify(rows)}`);
                const others = rows.filter(text => !/Exception Settings/.test(text));
                check('Ctrl+Alt+E: the Keyboard Shortcuts editor lists Exception Settings for it', rows.some(text => /Exception Settings/.test(text)), JSON.stringify(rows));
                check('Ctrl+Alt+E: no other command of VS Code binds it on this system', others.length === 0, JSON.stringify(others));
                await closeActiveEditor(win);
            });
        }
    } finally {
        await screenshotFailure(win);
        await app.close();
    }
}

/** VS Code in Chinese (Open VSX C# extension; no debug session): the tab's texts and a row's context menu */
async function chineseRun() {
    const ws = prepareApp();
    const args = await chinese(ws, { csharp: 'open-vsx' });
    const { app, win } = await launch(ws, { csharp: 'open-vsx', args });
    try {
        await part('Chinese', async () => {
            // Not lib's openSolutionExplorer: it looks for the activity bar item by its English label, which turns Chinese once the
            // language pack is loaded (on Windows between its wait and the next look, run 50915907937). The Solution Explorer is open: its
            // rows mean the extension is active, so Ctrl+Alt+E's when clause holds
            const hasRows = async () => {
                for (const f of win.frames().filter(f => f.url().includes('fake.html'))) {
                    if (await f.locator('[data-vscode-context]').count().catch(() => 0) > 0) return true;
                }
                return false;
            };
            await checkEventually('Chinese: the Solution Explorer shows its rows', hasRows, Boolean, { timeout: 60000 });
            await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
            await win.keyboard.press('Control+Alt+e');
            const nls = JSON.parse(readFileSync(join(repo, 'package.nls.zh-cn.json'), 'utf8'));
            const frame = await findFrame(win, new RegExp(zh('Common Language Runtime Exceptions')), 30);
            check('Chinese: Ctrl+Alt+E opens the tab with its Chinese texts', !!frame);
            if (!frame) return;
            const headers = (await frame.locator('th').allTextContents()).map(text => text.trim());
            check('Chinese: the column headers', JSON.stringify(headers) === JSON.stringify([zh('Break When Thrown'), zh('Exception'), zh('Additional Actions')]), JSON.stringify(headers));
            check('Chinese: the tab\'s title', (await editorTabs(win)).includes(zh('Exception Settings')), JSON.stringify(await editorTabs(win)));
            const body = await frame.locator('body').innerText();
            check('Chinese: the buttons', [zh('Restore to Default'), zh('Show only checked')].every(text => body.includes(text)), body.slice(0, 400));
            await frame.locator('tr').filter({ hasText: IOE }).first().click({ button: 'right', position: ON_NAME });
            const menu = win.locator('.context-view .monaco-menu:visible').first();
            await menu.waitFor({ timeout: 8000 });
            const labels = (await menu.locator('.action-label').allTextContents()).map(text => text.trim()).filter(Boolean);
            check('Chinese: the row\'s context menu', labels.includes(nls['command.shinobi.debug.exceptionSettings.continueWhenUnhandled.title']), JSON.stringify(labels));
            await win.keyboard.press('Escape');
        });
    } finally {
        await app.close();
    }
}

const wanted = process.env.PW_CSHARP ? [process.env.PW_CSHARP] : [...(process.env.CODE_EXECUTABLE ? ['microsoft'] : []), 'open-vsx'];
if (!process.env.CODE_EXECUTABLE && !process.env.PW_CSHARP) console.log('NOTE  no CODE_EXECUTABLE: Microsoft\'s debugger (vsdbg) runs only in Microsoft\'s VS Code, its part is left out');
for (const kind of wanted) await runWith(kind);
if (process.env.PW_CHINESE !== 'off') await chineseRun();
process.exit(process.exitCode ?? 0);
