// Add New Item on the solution and on a solution folder, as in Visual Studio (docs/solution-explorer.md, vscode-solution-explorer's #226):
// - the solution's menu > Add > New Item... > EditorConfig file: .editorconfig next to Contoso.slnx, under Solution Items in the tree and the .slnx, open in the editor
// - Ctrl+Shift+A on the "tests" solution folder > JSON File "testsettings": testsettings.json next to the solution (not in tests/), under tests, open
// - the same JSON file again: asks before replacing it; Cancel keeps the file and adds nothing
// - Shift+Alt+A on the "tests" solution folder (Add > Existing Item...): the file dialog, an existing file lands under tests
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, rowInfo, contextMenu, findFrame, modal, editorTabs, answerFileDialog, part, settle, check } from './lib.mjs';

const ws = prepareWorkspace({});
const slnx = () => readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    await settle(win, tree);

    const pick = async (wiz, template, name) => {
        await wiz.getByPlaceholder('Search templates').fill(template);
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: new RegExp(`^${template}`) }).first().click();
        await win.waitForTimeout(500);
        if (name !== undefined) await wiz.locator('#name').fill(name);
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
    };

    await part('on the solution: EditorConfig file', async () => {
        await contextMenu(win, tree, 'Contoso', ['Add', 'New Item...']);
        const wiz = await findFrame(win, /Add New Item to Contoso/, 60);
        const names = await wiz.locator('[role=listbox] [role=option]').allInnerTexts();
        check('the wizard offers the plain files and solution-level templates, no C# items',
            names.some(n => /^Text File/.test(n)) && names.some(n => /^JSON File/.test(n)) && names.some(n => /^EditorConfig/i.test(n)) && !names.some(n => /^(Class|API Controller)\b/.test(n)),
            JSON.stringify(names.map(n => n.split('\n')[0])));
        await pick(wiz, 'EditorConfig');
        const file = join(ws.folder, '.editorconfig');
        check('.editorconfig is written next to the solution', await until(() => existsSync(file)), file);
        check('it is in the .slnx under Solution Items', await until(() => /<Folder Name="\/Solution Items\/">[^]*?<File Path="\.editorconfig" \/>[^]*?<\/Folder>/.test(slnx())), slnx());
        check('it is open in the editor', await until(async () => (await editorTabs(win)).includes('.editorconfig')), JSON.stringify(await editorTabs(win)));
        await expandPath(win, tree, ['Contoso', 'Solution Items']);
        check('the tree shows it under Solution Items', await until(async () => !!await rowInfo(tree, '.editorconfig')));
    });

    await part('on a solution folder with Ctrl+Shift+A: JSON File', async () => {
        await rowByName(tree, 'tests').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+Shift+A');
        const wiz = await findFrame(win, /Add New Item to tests/, 60);
        await pick(wiz, 'JSON File', 'testsettings');
        const file = join(ws.folder, 'testsettings.json');
        check('testsettings.json is written next to the solution', await until(() => existsSync(file)), file);
        check('not into a tests folder on disk', !existsSync(join(ws.folder, 'tests', 'testsettings.json')));
        check('it is in the .slnx under tests', await until(() => /<Folder Name="\/tests\/">[^]*?<File Path="testsettings\.json" \/>[^]*?<\/Folder>/.test(slnx())), slnx());
        check('it is open in the editor', await until(async () => (await editorTabs(win)).includes('testsettings.json')), JSON.stringify(await editorTabs(win)));
        await expandPath(win, tree, ['Contoso', 'tests']);
        check('the tree shows it under tests', await until(async () => !!await rowInfo(tree, 'testsettings.json')));
    });

    await part('a name already taken', async () => {
        const file = join(ws.folder, 'testsettings.json');
        writeFileSync(file, '{ "keep": true }\n');
        const before = slnx();
        await contextMenu(win, tree, 'tests', ['Add', 'New Item...']);
        const wiz = await findFrame(win, /Add New Item to tests/, 60);
        await pick(wiz, 'JSON File', 'testsettings');
        const question = await modal(win, 10);
        check('it asks before replacing the file', !!question && /testsettings\.json' already exists/.test(question.text), question?.text);
        if (question) await question.press('Cancel');
        await win.waitForTimeout(1500); // deliberate: Cancel must NOT replace the file, nothing to wait for
        check('Cancel keeps the file', readFileSync(file, 'utf8') === '{ "keep": true }\n', readFileSync(file, 'utf8'));
        check('and the .slnx', slnx() === before, slnx());
        await wiz.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => { });
    });

    await part('Shift+Alt+A on a solution folder: an existing file', async () => {
        const file = join(ws.folder, 'NOTES.txt');
        writeFileSync(file, 'notes\n');
        await rowByName(tree, 'tests').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Shift+Alt+A');
        await answerFileDialog(win, file);
        check('it is in the .slnx under tests', await until(() => /<Folder Name="\/tests\/">[^]*?<File Path="NOTES\.txt" \/>[^]*?<\/Folder>/.test(slnx())), slnx());
        check('the file is not copied or changed', readFileSync(file, 'utf8') === 'notes\n');
        await expandPath(win, tree, ['Contoso', 'tests']);
        check('the tree shows it under tests', await until(async () => !!await rowInfo(tree, 'NOTES.txt')));
    });
} finally {
    await app.close();
}
