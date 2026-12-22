// Probe (not a check, not in CI): the C# extension's setting `dotnet.codeActions.exclude` (muhammad-sammy.csharp, free-vscode-csharp
// PR #118) hides the server's own entries that our refactorings replace, and leaves ours in the menu.
// - without the setting, Ctrl+. on a class lists the server's "Extract interface..." and "Extract base class..." next to our
//   "Extract interface (choose members)..." and "Extract superclass (choose members)..."; on a selected statement its "Extract method"
//   and "Extract local function" next to our "(checked)" ones;
// - the setting written into the workspace's .vscode/settings.json while the editor runs: the server's entries are gone, ours remain
//   (the C# extension reads the setting per request, no reload).
// The C# extension: EXTENSIONS_DIR, a folder holding the unpacked C# extension and ms-dotnettools.vscode-dotnet-runtime (folders named
// publisher.name-version, as an extensions folder has them); without it the newest muhammad-sammy.csharp (linux-x64) and the runtime
// extension are downloaded from Open VSX. Linux only (unzip). Run it in its own Xvfb display, e.g.
//   unset WAYLAND_DISPLAY; xvfb-run -n 94 -s '-screen 0 1600x1000x24' node probe-codeactions-exclude.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, check, part } from './lib.mjs';
import { prepareRefactorings, waitForCSharp, cursorOnName, cursorAt, codeActions, codeActionsOnce } from './lib-refactor.mjs';

/** What the probe writes into the workspace settings: the server's four entries, by their exact titles (ours start the same way) */
const EXCLUDE = ['^Extract interface\\.\\.\\.$', '^Extract base class\\.\\.\\.$', '^Extract method$', '^Extract local function$'];

const NATIVE_CLASS = /^Extract (interface|base class)\.\.\.$/;
const OURS_CLASS = /^Extract (interface|superclass) \(choose members\)\.\.\./;
const NATIVE_SELECTION = /^Extract (method|local function)$/;
const OURS_SELECTION = /^Extract (method|local function) \(checked\)\.\.\./;

const ws = prepareRefactorings();
const extensions = join(ws.work, 'extensions');
mkdirSync(extensions, { recursive: true });

async function openVsx(namespace, name, platform) {
    const meta = await (await fetch(`https://open-vsx.org/api/${namespace}/${name}${platform ? `/${platform}` : ''}`)).json();
    const vsix = join(ws.work, `${namespace}.${name}.vsix`);
    writeFileSync(vsix, Buffer.from(await (await fetch(meta.files.download)).arrayBuffer()));
    const unpacked = join(ws.work, `${namespace}.${name}-unpacked`);
    execFileSync('unzip', ['-q', vsix, 'extension/*', '-d', unpacked]);
    const folder = `${namespace}.${name}-${meta.version}${platform ? `-${platform}` : ''}`;
    renameSync(join(unpacked, 'extension'), join(extensions, folder));
    return folder;
}

if (process.env.EXTENSIONS_DIR) {
    for (const entry of readdirSync(process.env.EXTENSIONS_DIR)) symlinkSync(join(process.env.EXTENSIONS_DIR, entry), join(extensions, entry));
} else {
    await openVsx('muhammad-sammy', 'csharp', 'linux-x64');
    await openVsx('ms-dotnettools', 'vscode-dotnet-runtime');
}
console.log(`extensions: ${readdirSync(extensions).join(', ')}`);

const { app, win } = await launch(ws, { args: ['--password-store=basic'] });

/** The entries of Ctrl+. on the name of Keeper and on the statement selected in Keeper.Greet */
async function entries() {
    // Keeper: a class without a base class (the server offers no Extract base class... on Dog, which derives from Animal)
    await cursorOnName(win, ws, 'Zoo.Core/Keepers/Keeper.cs', 'public class Keeper', 'Keeper');
    const onClass = await codeActions(win, OURS_CLASS, 15);
    await win.keyboard.press('Escape');
    // a second look after the menu filled in (the answers come in one after another)
    const onClassAgain = await codeActionsOnce(win, 4);
    const statement = 'Console.WriteLine(dog.Name);';
    await cursorAt(win, ws, 'Zoo.Core/Keepers/Keeper.cs', statement);
    for (let i = 0; i < statement.length; i++) await win.keyboard.press('Shift+ArrowRight');
    const onSelection = await codeActions(win, OURS_SELECTION, 15);
    await win.keyboard.press('Escape');
    await win.keyboard.press('Escape');
    return { onClass: [...new Set([...onClass, ...onClassAgain])], onSelection };
}

try {
    check('the C# language server loaded the solution', await waitForCSharp(ws, win, 300));

    await part('without the setting', async () => {
        const { onClass, onSelection } = await entries();
        console.log(`      class: ${JSON.stringify(onClass)}`);
        console.log(`      selection: ${JSON.stringify(onSelection)}`);
        check('class: the server\'s Extract interface... and Extract base class... are listed', onClass.filter(item => NATIVE_CLASS.test(item)).length === 2, JSON.stringify(onClass));
        check('class: ours are listed', onClass.filter(item => OURS_CLASS.test(item)).length === 2, JSON.stringify(onClass));
        check('selection: the server\'s Extract method and Extract local function are listed', onSelection.filter(item => NATIVE_SELECTION.test(item)).length === 2, JSON.stringify(onSelection));
        check('selection: ours are listed', onSelection.filter(item => OURS_SELECTION.test(item)).length === 2, JSON.stringify(onSelection));
    });

    await part('with the setting (written while the editor runs)', async () => {
        writeFileSync(join(ws.folder, '.vscode/settings.json'), JSON.stringify({ 'dotnet.codeActions.exclude': EXCLUDE }, null, 2));
        await win.waitForTimeout(3000); // deliberate: nothing in the window shows that the setting was read; a pause before Ctrl+. (the probe looks at what it lists then)
        const { onClass, onSelection } = await entries();
        console.log(`      class: ${JSON.stringify(onClass)}`);
        console.log(`      selection: ${JSON.stringify(onSelection)}`);
        check('class: the server\'s Extract interface... and Extract base class... are gone', !onClass.some(item => NATIVE_CLASS.test(item)), JSON.stringify(onClass));
        check('class: ours remain', onClass.filter(item => OURS_CLASS.test(item)).length === 2, JSON.stringify(onClass));
        check('selection: the server\'s Extract method and Extract local function are gone', !onSelection.some(item => NATIVE_SELECTION.test(item)), JSON.stringify(onSelection));
        check('selection: ours remain', onSelection.filter(item => OURS_SELECTION.test(item)).length === 2, JSON.stringify(onSelection));
    });
} finally {
    await app.close();
}
