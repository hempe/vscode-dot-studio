// manual-testing.md, Visual Studio basics in VS Code (on the Contoso sample):
// - the log: .NET: Show Log shows Output > Shinobi .NET Studio with lines; Developer: Set Log Level... > Trace adds debug and trace lines
// - Collapse All (only the solution and its top rows stay), Sync with Active Document with Ctrl+[, S in the tree (a nested file opened with
//   Ctrl+P is revealed and selected); the toolbar's Sync button and the palette's .NET: Sync with Active Document do the same
// - type-to-find (typing "Sh" moves the focus to the first Shop.* row), Home and End
// - Add Existing Item on a folder copies a file in; the same name again asks to replace, Replace overwrites, Cancel leaves it
// - Edit Project File opens the .csproj, Copy Full Path puts the path on the clipboard, Open in Terminal opens a terminal in the folder
// - multi-select: Shift+click and Ctrl+click select several files, Delete asks once naming the count and moves them to the trash, Cut and
//   Paste move several files (#45: the deleted rows stayed as missing files); two projects selected > Build builds both
// - keys (review fixes): Ctrl+[ in a C# editor outdents the line and no chord waits for a second key; in the terminal Ctrl+[ is Escape
//   (Linux and macOS: cat -v)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, settle, check, part, editorTabs, modal, contextMenu,
    answerFileDialog, runCommand, pickQuick, terminalText, isolateHome, samePath, DOTNET_IN_TERMINAL,
} from './lib.mjs';

const notes = Object.fromEntries(['n1', 'n2', 'n3', 'n4', 'n5'].map(n => [`src/Shop.Core/Notes/${n}.txt`, `${n}\n`]));
const ws = prepareWorkspace({}, {
    ...notes,
    // A C# file indented by 4 with a line indented twice (line 6) for Ctrl+[
    'src/Shop.Core/Indent.cs': 'namespace Shop.Core;\n\npublic class Outer\n{\n    public int A;\n        public class Indented { }\n}\n',
    // What Add Existing Item copies in (outside the solution), twice with the same name
    '../extra/first/Extra.cs': 'namespace Shop.Core.Catalog;\n\npublic class Extra { } // first\n',
    '../extra/second/Extra.cs': 'namespace Shop.Core.Catalog;\n\npublic class Extra { } // second\n',
});
// The trash of Delete, the clipboard and the shell's profile stay out of the user's home
isolateHome(ws);
const extra = join(ws.work, 'extra');
const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 250)); } return false; };

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const visible = async () => (await tree.locator('.tree-node .node-name').allTextContents()).map(t => t.trim());
    const selected = async () => (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim());
    const focusedRow = async () => (await tree.locator('.tree-node.focused .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
    const openFile = async name => {
        await win.keyboard.press('Control+p');
        await win.keyboard.type(name);
        await win.waitForTimeout(900);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(1500);
    };
    const statusBar = () => win.locator('.part.statusbar').innerText().catch(() => '');
    const chordWaiting = text => /waiting for second key/i.test(text);
    // Closes every editor, unsaved ones without saving
    const closeEditors = async () => {
        await win.keyboard.press('Control+k'); await win.keyboard.press('w');
        const ask = await modal(win, 2);
        if (ask) await ask.press("Don't Save");
        await win.waitForTimeout(500);
    };

    await part('log', async () => {
        await runCommand(win, '.NET: Show Log');
        const output = win.locator('.part.panel .output-view, .part.panel .monaco-editor').first();
        const outputText = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n');
        check('.NET: Show Log opens the Output panel', await until(() => output.isVisible().catch(() => false), 15));
        const channel = async () => (await win.locator('.part.panel select, .part.panel .monaco-select-box, .part.panel [aria-label*="Output"]').allInnerTexts().catch(() => [])).join(' ')
            + (await win.locator('.part.panel select').evaluateAll(s => s.map(e => e.options[e.selectedIndex]?.text ?? '')).catch(() => [])).join(' ');
        check('on the Shinobi .NET Studio channel', /Shinobi \.NET Studio/.test(await channel()), await channel());
        check('which has [info] lines', await until(async () => /\[info\]/.test(await outputText()), 15), (await outputText()).slice(0, 300));
        check('and no [debug] or [trace] lines at the default level', !/\[(debug|trace)\]/.test(await outputText()), (await outputText()).slice(0, 300));

        await runCommand(win, 'Developer: Set Log Level...');
        await pickQuick(win, /Shinobi \.NET Studio/);
        await pickQuick(win, /^Trace/);
        await win.waitForTimeout(1000);
        // Something that logs: the tree is read again
        await tree.locator('button[aria-label="Refresh"], button[title^="Refresh"]').first().click().catch(() => {});
        await runCommand(win, '.NET: Show Log');
        check('Set Log Level > Trace adds [debug] or [trace] lines', await until(async () => /\[(debug|trace)\]/.test(await outputText()), 30), (await outputText()).slice(-400));
        await win.keyboard.press('Control+j'); // the panel closes again
    });

    await part('Collapse All and Sync with Active Document', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
        await expandPath(win, tree, ['Contoso', 'tests', 'Shop.Core.Tests']);
        await settle(win, tree, 1000);
        check('before: Pages and Shop.Core.Tests are open', (await visible()).includes('Index.cshtml') && (await visible()).includes('Catalog'), JSON.stringify(await visible()));
        await tree.locator('button[aria-label="Collapse All"]').click();
        await settle(win, tree, 1000);
        const top = await visible();
        check('Collapse All leaves the solution and its top rows only', JSON.stringify(top) === JSON.stringify(['Contoso', 'Solution Items', 'src', 'tests']), JSON.stringify(top));

        // A file three folders down in Shop.Core, opened with Ctrl+P; the tree does not follow (trackActiveItem is off)
        await openFile('src/Shop.Core/Pricing/Discounts/BulkDiscount.cs');
        check('BulkDiscount.cs is open in the editor', (await editorTabs(win)).includes('BulkDiscount.cs'), JSON.stringify(await editorTabs(win)));
        check('the tree did not follow it (trackActiveItem off)', !(await visible()).includes('BulkDiscount.cs'));
        // Focus the tree (Ctrl+Alt+L, View > Solution Explorer), then Visual Studio's chord
        await win.keyboard.press('Control+Alt+l');
        await win.waitForTimeout(800);
        await win.keyboard.press('Control+BracketLeft');
        await win.waitForTimeout(150);
        const between = await statusBar();
        await win.keyboard.press('s');
        const revealed = await until(async () => (await selected()).includes('BulkDiscount.cs'), 15);
        check('Ctrl+[, S in the tree reveals and selects BulkDiscount.cs', revealed, `selected ${JSON.stringify(await selected())}, rows ${JSON.stringify(await visible())}`);
        const path = await visible();
        check('through Shop.Core > Pricing > Discounts', ['Shop.Core', 'Pricing', 'Discounts', 'BulkDiscount.cs'].every(n => path.includes(n)), JSON.stringify(path));
        const row = rowByName(tree, 'BulkDiscount.cs');
        const inView = await row.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }).catch(() => false);
        check('and the row is scrolled into view', inView);
        console.log(`      status bar between the two keys: ${JSON.stringify(between.replace(/\s+/g, ' ').slice(0, 200))}`);

        // The toolbar's Sync button does the same after another Collapse All
        await tree.locator('button[aria-label="Collapse All"]').click();
        await settle(win, tree, 1000);
        await openFile('src/Shop.Web/Pages/Index.cshtml.cs');
        await tree.locator('button[aria-label^="Sync with Active Document"]').click();
        check('the toolbar\'s Sync with Active Document reveals the nested Index.cshtml.cs', await until(async () => (await selected()).includes('Index.cshtml.cs'), 15), JSON.stringify(await selected()));

        // And the palette's .NET: Sync with Active Document, from the editor
        await tree.locator('button[aria-label="Collapse All"]').click();
        await settle(win, tree, 1000);
        await openFile('src/Shop.Worker/Worker.cs');
        await runCommand(win, '.NET: Sync with Active Document');
        check('the palette\'s .NET: Sync with Active Document reveals Worker.cs', await until(async () => (await selected()).includes('Worker.cs'), 15), JSON.stringify(await selected()));
        await closeEditors();
    });

    await part('type-to-find, Home and End', async () => {
        await tree.locator('button[aria-label="Collapse All"]').click();
        await settle(win, tree, 1000);
        await expandPath(win, tree, ['Contoso', 'src']);
        await settle(win, tree, 1000);
        // expandPath clicked src: the tree has the keyboard focus
        await win.keyboard.press('Home');
        await win.waitForTimeout(300);
        check('Home focuses the first row (the solution)', await focusedRow() === 'Contoso', await focusedRow());
        await win.keyboard.type('Sh', { delay: 80 });
        await win.waitForTimeout(400);
        check('typing "Sh" moves the focus to the first row starting with it (Shop.Core)', await focusedRow() === 'Shop.Core', await focusedRow());
        await win.keyboard.press('End');
        await win.waitForTimeout(300);
        const all = await visible();
        check('End focuses the last row', await focusedRow() === all.at(-1), `${await focusedRow()} / ${all.at(-1)}`);
        await win.waitForTimeout(1200); // the typed text is forgotten
        await win.keyboard.press('Home');
        await win.keyboard.type('t');
        await win.waitForTimeout(300);
        check('typing "t" finds the tests folder', await focusedRow() === 'tests', await focusedRow());
    });

    await part('Add Existing Item and replacing a file', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Catalog']);
        await settle(win, tree, 1000);
        const target = join(ws.folder, 'src/Shop.Core/Catalog/Extra.cs');
        await contextMenu(win, tree, 'Catalog', ['Add', 'Existing Item...']);
        await answerFileDialog(win, join(extra, 'first/Extra.cs'));
        check('Add Existing Item copies the file into the folder', await until(() => existsSync(target), 15));
        check('with its text', existsSync(target) && /first/.test(readFileSync(target, 'utf8')));
        check('and the row shows under Catalog', await until(async () => (await visible()).includes('Extra.cs'), 15), JSON.stringify(await visible()));

        await contextMenu(win, tree, 'Catalog', ['Add', 'Existing Item...']);
        await answerFileDialog(win, join(extra, 'second/Extra.cs'));
        let question = await modal(win);
        check('the same name again asks to replace it', /A file with the name 'Extra\.cs' already exists\. Do you want to replace it\?/.test(question?.text ?? ''), question?.text);
        await question?.press('Cancel');
        await win.waitForTimeout(800);
        check('Cancel leaves the file as it was', /first/.test(readFileSync(target, 'utf8')));

        await contextMenu(win, tree, 'Catalog', ['Add', 'Existing Item...']);
        await answerFileDialog(win, join(extra, 'second/Extra.cs'));
        question = await modal(win);
        await question?.press('Replace');
        check('Replace overwrites it', await until(() => /second/.test(readFileSync(target, 'utf8')), 10), readFileSync(target, 'utf8'));
        check('one Extra.cs row', (await visible()).filter(n => n === 'Extra.cs').length === 1, JSON.stringify(await visible()));
    });

    await part('Edit Project File', async () => {
        await contextMenu(win, tree, 'Shop.Core', ['Edit Project File']);
        check('Edit Project File opens Shop.Core.csproj', await until(async () => (await editorTabs(win)).includes('Shop.Core.csproj'), 15), JSON.stringify(await editorTabs(win)));
        const editorText = await win.locator('.editor-instance .view-lines').first().innerText().catch(() => '');
        check('as text (the project XML)', /Project Sdk=/.test(editorText.replace(/ /g, ' ')), editorText.slice(0, 200));
        await closeEditors();
    });

    await part('Copy Full Path', async () => {
        await app.evaluate(({ clipboard }) => clipboard.writeText('nothing yet'));
        await contextMenu(win, tree, 'Catalog', ['Copy Full Path']);
        const wanted = join(ws.folder, 'src/Shop.Core/Catalog');
        let text = '';
        check('Copy Full Path on a folder puts its full path on the clipboard', await until(async () => (text = await app.evaluate(({ clipboard }) => clipboard.readText())) && samePath(text, wanted), 10), text);
        // Visual Studio's spelling, not VS Code's c:\... (#65)
        if (process.platform === 'win32') check('with the drive letter in upper case', /^[A-Z]:\\/.test(text), text);
        await contextMenu(win, tree, 'Product.cs', ['Copy Full Path']);
        const file = join(ws.folder, 'src/Shop.Core/Catalog/Product.cs');
        check('and on a file its path', await until(async () => (text = await app.evaluate(({ clipboard }) => clipboard.readText())) && samePath(text, file), 10), text);
    });

    await part('Open in Terminal', async () => {
        await contextMenu(win, tree, 'Catalog', ['Open in Terminal']);
        const tab = win.locator('.terminal-tabs-entry, .single-terminal-tab, .terminal-tab').filter({ hasText: 'Catalog' });
        const named = await until(async () => await tab.count() > 0 || /Catalog/.test(await win.locator('.part.panel .composite.title, .part.panel').first().innerText().catch(() => '')), 20);
        check('Open in Terminal on Catalog opens a terminal named Catalog', named);
        const xterm = win.locator('.terminal-wrapper.active .xterm').first();
        await xterm.waitFor({ timeout: 15000 });
        await win.waitForTimeout(2000); // the shell's prompt
        // The keys go to the terminal (the tree kept the focus after the menu)
        await xterm.click();
        await win.waitForTimeout(300);
        await win.keyboard.type('pwd');
        await win.keyboard.press('Enter');
        const folder = join(ws.folder, 'src/Shop.Core/Catalog');
        check('whose working folder is the folder (pwd)', await until(async () => (await terminalText(win)).replace(/\s+/g, '').includes(folder.replace(/\s+/g, '')), 15), (await terminalText(win)).slice(-400));
    });

    await part('Ctrl+[ in the terminal is Escape', async () => {
        // The terminal of the part before: cat -v shows what a key sends (a Unix shell; PowerShell has no such tool)
        if (process.platform === 'win32') { console.log('NOTE  Ctrl+[ in the terminal: Linux and macOS only (cat -v)'); return; }
        await win.locator('.terminal-wrapper.active .xterm').first().click();
        await win.waitForTimeout(300);
        await win.keyboard.type('cat -v');
        await win.keyboard.press('Enter');
        await win.waitForTimeout(800);
        await win.keyboard.press('Control+BracketLeft');
        await win.waitForTimeout(150);
        const between = await statusBar();
        await win.keyboard.press('Enter');
        check('Ctrl+[ reaches the shell as Escape (cat -v shows ^[)', await until(async () => /\^\[/.test(await terminalText(win)), 10), (await terminalText(win)).slice(-300));
        check('and the status bar waits for no second key', !chordWaiting(between), between);
        await win.keyboard.press('Control+c');
        await runCommand(win, 'Terminal: Kill All Terminals');
        await win.waitForTimeout(800);
    });

    await part('Ctrl+[ in a C# editor outdents', async () => {
        await openFile('src/Shop.Core/Indent.cs');
        await win.keyboard.press('Control+g');
        await win.keyboard.type('6');
        await win.keyboard.press('Enter');
        await win.waitForTimeout(400);
        await win.keyboard.press('Control+BracketLeft');
        await win.waitForTimeout(150);
        const between = await statusBar();
        await win.waitForTimeout(400);
        await win.keyboard.press('Control+s');
        const file = join(ws.folder, 'src/Shop.Core/Indent.cs');
        const line = () => readFileSync(file, 'utf8').split('\n')[5];
        // 8 spaces before, indented by 4 (VS Code's Outdent Line, editor.action.outdentLines)
        check('Ctrl+[ outdents the line by one level', await until(() => line() === '    public class Indented { }', 10), JSON.stringify(line()));
        check('and the status bar waits for no second key', !chordWaiting(between), between);
        await closeEditors();
    });

    await part('multi-select: Delete', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Notes']);
        await settle(win, tree, 1000);
        await rowByName(tree, 'n1.txt').click();
        await win.waitForTimeout(600);
        await rowByName(tree, 'n3.txt').click({ modifiers: ['Shift'] });
        await win.waitForTimeout(400);
        check('Shift+click selects n1 to n3', JSON.stringify((await selected()).filter(n => /^n\d/.test(n)).sort()) === '["n1.txt","n2.txt","n3.txt"]', JSON.stringify(await selected()));
        await win.keyboard.press('Delete');
        const question = await modal(win);
        check('Delete asks once, naming three items', /Delete 3 items\? They are moved to the trash\./.test(question?.text ?? ''), question?.text);
        await question?.press('Delete');
        const gone = ['n1', 'n2', 'n3'].map(n => join(ws.folder, `src/Shop.Core/Notes/${n}.txt`));
        check('the three files are gone from the folder', await until(() => gone.every(f => !existsSync(f)), 15));
        // The freedesktop trash of the isolated home (Windows: the Recycle Bin, not looked at)
        if (process.platform === 'linux') check('and in the trash', await until(() => ['n1', 'n2', 'n3'].every(n => existsSync(join(process.env.HOME, `.local/share/Trash/files/${n}.txt`))), 10));
        check('n4 and n5 stay', existsSync(join(ws.folder, 'src/Shop.Core/Notes/n4.txt')) && existsSync(join(ws.folder, 'src/Shop.Core/Notes/n5.txt')));
        check('the rows go', await until(async () => !(await visible()).some(n => /^n[123]\.txt$/.test(n)), 15), JSON.stringify(await visible()));
    });

    await part('multi-select: Cut and Paste', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Notes']);
        await rowByName(tree, 'n4.txt').click();
        await win.waitForTimeout(600);
        await rowByName(tree, 'n5.txt').click({ modifiers: ['Control'] });
        await win.waitForTimeout(400);
        check('Ctrl+click adds n5 to the selection', JSON.stringify((await selected()).filter(n => /^n\d/.test(n)).sort()) === '["n4.txt","n5.txt"]', JSON.stringify(await selected()));
        await win.keyboard.press('Control+x');
        await win.waitForTimeout(500);
        await contextMenu(win, tree, 'Catalog', ['Paste']);
        const moved = ['n4', 'n5'].map(n => join(ws.folder, `src/Shop.Core/Catalog/${n}.txt`));
        const ok = await until(() => moved.every(existsSync), 15);
        const question = ok ? undefined : await modal(win, 2);
        check('Paste on Catalog moves both files there', ok, question?.text ?? JSON.stringify(await selected()));
        check('and they leave Notes', ['n4', 'n5'].every(n => !existsSync(join(ws.folder, `src/Shop.Core/Notes/${n}.txt`))));
    });

    await part('multi-select: Build two projects', async () => {
        await tree.locator('button[aria-label="Collapse All"]').click();
        await settle(win, tree, 1000);
        await expandPath(win, tree, ['Contoso', 'src']);
        await settle(win, tree, 1000);
        // Two projects that do not reference each other (both reference Shop.Core); src, which expandPath selected, leaves the selection
        await rowByName(tree, 'src').click({ modifiers: ['Control'] });
        await rowByName(tree, 'Shop.Web').click({ modifiers: ['Control'] });
        await rowByName(tree, 'Shop.Worker').click({ modifiers: ['Control'] });
        await win.waitForTimeout(400);
        const both = await selected();
        check('Ctrl+click selects Shop.Web and Shop.Worker', both.length === 2 && both.includes('Shop.Web') && both.includes('Shop.Worker'), JSON.stringify(both));
        await contextMenu(win, tree, 'Shop.Worker', ['Build']);
        // The task terminal is reused: collect the tasks it runs while the builds go on
        const tasks = new Set();
        const watch = setInterval(async () => {
            for (const m of (await terminalText(win)).replace(/\n/g, '').matchAll(new RegExp(String.raw`Executing task: ${DOTNET_IN_TERMINAL} build \S*?(Shop\.\w+)\.csproj`, 'g'))) tasks.add(m[1]);
        }, 300);
        const web = join(ws.folder, 'src/Shop.Web/bin/Debug/net10.0/Shop.Web.dll');
        const worker = join(ws.folder, 'src/Shop.Worker/bin/Debug/net10.0/Shop.Worker.dll');
        check('Build builds Shop.Web', await until(() => existsSync(web), 300));
        check('and Shop.Worker', await until(() => existsSync(worker), 300));
        await win.waitForTimeout(1500);
        clearInterval(watch);
        check('one after the other in the task terminal', tasks.has('Shop.Web') && tasks.has('Shop.Worker'), JSON.stringify([...tasks]));
    });
} finally {
    await app.close();
}
