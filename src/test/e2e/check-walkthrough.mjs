// The Getting Started walkthrough (package.json `contributes.walkthroughs`, docs/README.md "The walkthrough"):
// - .NET: Getting Started opens it on VS Code's Welcome page: its title and the five steps, each with its image (out/walkthrough, copied
//   from docs/images by webpack); Welcome: Open Walkthrough... lists it
// - each step's buttons run their commands: Open the Solution Explorer shows the tree, Create New Project opens the wizard, Set Startup
//   Project shows the startup project picker, Start Debugging starts (the step is ticked; without the C# extension VS Code then says it
//   has no coreclr debugger, which is enough here: F5 itself has its own checks), Manage NuGet Packages for Solution opens the manager,
//   Open the Test Explorer shows VS Code's Testing view, Show This Extension's Keys opens the Keyboard Shortcuts editor filtered to them
// - each step is ticked once its button ran (the completion events)
// - a folder without a solution: the Solution Explorer's "Getting started" link opens the walkthrough
// Not covered: VS Code opening the walkthrough by itself after an install (a .vsix installed with Extensions: Install from VSIX... in a
// window started with extensionPath null found every extension "temporarily disabled", 2026-12-24)
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, runCommand, check, part, findFrame, quickInput, quickItems, editorTabs, closeActiveEditor, screenshotFailure } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const TITLE = 'Getting Started with Shinobi .NET Studio';
const STEP = id => `shinobi.dotnet-studio#gettingStarted#${id}`;
const STEPS = [
    ['solutionExplorer', 'Open a solution'],
    ['startupProject', 'Set the startup project, press F5'],
    ['nuget', 'Manage NuGet packages'],
    ['tests', 'Run tests in the Test Explorer'],
    ['keys', 'Visual Studio\'s keys'],
];

/** The walkthrough's page (VS Code's Getting Started editor, in the workbench's DOM, not a webview) */
const page = win => win.locator('.gettingStartedContainer').first();
const stepButton = (win, id) => page(win).locator(`button.getting-started-step[data-step-id="${STEP(id)}"]`);
const ticked = async (win, id) => (await stepButton(win, id).getAttribute('aria-checked', { timeout: 1000 }).catch(() => '')) === 'true';

/** Back to the walkthrough (a button's editor or view took the focus) and the step opened */
async function openStep(win, id) {
    await runCommand(win, '.NET: Getting Started');
    await page(win).locator('h2.category-title', { hasText: TITLE }).waitFor({ timeout: 15000 });
    const step = stepButton(win, id);
    const expanded = async () => (await step.getAttribute('aria-expanded', { timeout: 1000 }).catch(() => '')) === 'true';
    // Opened until it stays open: on a page that is open already the title is there at once, and the command's openWalkthrough (through
    // the extension host) reaches the page later; VS Code then selects the first step not done, which closed a step that is done again
    // after the click (CI run 51969580691, Linux and Windows: the Solution Explorer step, ticked by its first button, closed again before
    // Create New Project, and its button was gone)
    await checkEventually(`${id}: the step opens`, async () => {
        if (!await expanded()) await step.click({ timeout: 5000 }).catch(() => {});
        await win.waitForTimeout(1500);
        return expanded();
    }, ok => ok, { timeout: 20000 });
}

/** Clicks a button of the open step by its text; `id`: the step, opened again when its button is not there (VS Code closed it) */
async function press(win, label, id) {
    const button = page(win).getByRole('button', { name: label, exact: true }).locator('visible=true').first();
    if (id && !await button.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
        console.log(`      ${id}: "${label}" not shown, the step opened again`);
        await openStep(win, id);
    }
    await button.waitFor({ timeout: 10000 });
    await button.click({ timeout: 10000 });
}

/** The image of the open step has loaded (it is in the package's out/walkthrough) */
async function imageLoads(win, id) {
    // Not only a visible one: VS Code 1.151 (Windows CI, run 51750909277) shows no media next to the step in a narrow editor (1024 px
    // window with the side bar), the image is loaded all the same
    await checkEventually(`${id}: its image loads`, () => page(win).locator('.getting-started-media img').evaluateAll(images =>
        images.filter(img => img.complete && img.naturalWidth > 0).map(img => img.currentSrc).join(' ')).catch(() => ''),
    src => /walkthrough\/[\w-]+\.(png|gif)/.test(src ?? ''), { timeout: 10000 });
}

/** Back on the walkthrough (once a step is done VS Code opens the next one, so the step stays closed) */
async function tickedAfter(win, id) {
    await runCommand(win, '.NET: Getting Started');
    await page(win).locator('h2.category-title', { hasText: TITLE }).waitFor({ timeout: 15000 });
    await checkEventually(`${id}: the step is ticked after its button ran`, () => ticked(win, id), ok => ok, { timeout: 10000 });
}

const ws = prepareWorkspace({});
let { app, win } = await launch(ws);
try {
    await openSolutionExplorer(win);

    await part('.NET: Getting Started opens the walkthrough with its five steps', async () => {
        // The profile template of an earlier run keeps the steps it ticked
        await runCommand(win, 'Developer: Reset Welcome Page Walkthrough Progress');
        await runCommand(win, '.NET: Getting Started');
        await checkEventually('the walkthrough opens with its title', () => page(win).locator('h2.category-title').first().innerText({ timeout: 1000 }).catch(() => ''),
            title => title.includes(TITLE), { timeout: 15000 });
        const titles = await page(win).locator('button.getting-started-step .step-title').allInnerTexts();
        check('five steps: Solution Explorer, F5, NuGet, Test Explorer, the keys', JSON.stringify(titles.map(t => t.trim())) === JSON.stringify(STEPS.map(([, title]) => title)), JSON.stringify(titles));
        await closeActiveEditor(win);
        await runCommand(win, 'Welcome: Open Walkthrough...');
        await quickInput(win);
        await checkEventually('Welcome: Open Walkthrough... lists it', async () => (await quickItems(win)).join('\n'), text => text.includes(TITLE), { timeout: 10000 });
        await win.keyboard.press('Escape');
    });

    await part('Solution Explorer step', async () => {
        await runCommand(win, 'View: Show Explorer');
        await openStep(win, 'solutionExplorer');
        await imageLoads(win, 'solutionExplorer');
        await press(win, 'Open the Solution Explorer');
        const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
        await checkEventually('Open the Solution Explorer shows it', () => tab.getAttribute('aria-expanded', { timeout: 1000 }).catch(() => ''), value => value === 'true', { timeout: 10000 });
        await openStep(win, 'solutionExplorer');
        await press(win, 'Create New Project', 'solutionExplorer');
        const wizard = await findFrame(win, /Create a New Project/, 30);
        check('Create New Project opens the wizard', !!wizard);
        if (wizard) await closeActiveEditor(win);
        await tickedAfter(win, 'solutionExplorer');
    });

    await part('Startup project and F5 step', async () => {
        await openStep(win, 'startupProject');
        await imageLoads(win, 'startupProject');
        await press(win, 'Set Startup Project');
        await quickInput(win);
        await checkEventually('Set Startup Project lists the projects that can start', async () => (await quickItems(win)).join('\n'), text => text.includes('Shop.Web'), { timeout: 15000 });
        await win.keyboard.press('Escape');
        await openStep(win, 'startupProject');
        check('not ticked before Start Debugging', !await ticked(win, 'startupProject'));
        await press(win, 'Start Debugging');
        await tickedAfter(win, 'startupProject');
        // Whatever the debugger does next (no C# extension here): stop it if a session started
        await win.keyboard.press('Shift+F5');
    });

    await part('NuGet step', async () => {
        await openStep(win, 'nuget');
        await imageLoads(win, 'nuget');
        await press(win, 'Manage NuGet Packages for Solution');
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        check('Manage NuGet Packages for Solution opens the manager', !!manager);
        // Closed before the palette: Enter pressed while the manager (a webview) had the focus put it behind the walkthrough between key
        // down and key up, and keyboard.press never returned (Windows CI run 51772376010, hung for 5 minutes)
        if (manager) await closeActiveEditor(win);
        await tickedAfter(win, 'nuget');
    });

    await part('Test Explorer step', async () => {
        await runCommand(win, 'View: Show Explorer');
        await openStep(win, 'tests');
        await imageLoads(win, 'tests');
        await press(win, 'Open the Test Explorer');
        await checkEventually('Open the Test Explorer shows the Testing view', () => win.locator('[id="workbench.view.extension.test"]').isVisible().catch(() => false), ok => ok, { timeout: 10000 });
        await tickedAfter(win, 'tests');
    });

    await part('Keys step', async () => {
        await openStep(win, 'keys');
        await imageLoads(win, 'keys');
        const docs = page(win).locator('a[href*="docs/keyboard-shortcuts.md"]:visible');
        check('the step links the full key list', await docs.count() > 0);
        await press(win, 'Show This Extension\'s Keys');
        // A tab, or (VS Code 1.151, Windows CI) the editor without a tab of its own: its keybindings editor shows
        await checkEventually('Show This Extension\'s Keys opens Keyboard Shortcuts', async () => `${(await editorTabs(win)).join('|')}${await win.locator('.keybindings-editor').first().isVisible().catch(() => false) ? ' (keybindings editor shown)' : ''}`,
            tabs => /Keyboard Shortcuts|keybindings editor shown/.test(tabs), { timeout: 15000 });
        // The search box: an input or a small editor, by VS Code version
        const searchText = () => win.locator('.keybindings-editor .keybindings-header').first().evaluate(header =>
            [...header.querySelectorAll('input, textarea')].map(input => input.value).concat([...header.querySelectorAll('.view-lines')].map(lines => lines.textContent)).join(' '),
        null, { timeout: 1000 }).catch(() => '');
        await checkEventually('filtered to this extension', searchText, text => text.replace(/\u00a0/g, ' ').includes('@ext:shinobi.dotnet-studio'), { timeout: 10000 });
        // The list draws only the rows in view (sorted by command: .NET: Code Cleanup and .NET: Copy came first on Windows CI): typed after
        // the filter, Start Without Debugging is among them
        const search = win.locator('.keybindings-editor .keybindings-header .suggest-input-container, .keybindings-editor .keybindings-header input').first();
        await search.click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('End');
        await win.keyboard.type(' Start Without Debugging');
        await checkEventually('it lists the extension\'s keys (Start Without Debugging)', () => win.locator('.keybindings-editor .monaco-list-row').allInnerTexts().then(rows => rows.join('\n')).catch(() => ''),
            text => text.includes('Start Without Debugging'), { timeout: 10000 });
        // Its list has the focus, where the palette's keys did not arrive: close it first
        await closeActiveEditor(win);
        await tickedAfter(win, 'keys');
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }

// A folder without a solution: the empty Solution Explorer has the link
const empty = { work: mkdtempSync(join(ws.work, 'empty-')), folder: '' };
empty.folder = join(empty.work, 'Notes');
mkdirSync(join(empty.folder, '.vscode'), { recursive: true });
writeFileSync(join(empty.folder, 'README.md'), '# Notes\n');
({ app, win } = await launch({ work: ws.work, folder: empty.folder }));
try {
    await part('the empty Solution Explorer links to the walkthrough', async () => {
        const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
        await tab.waitFor({ timeout: 15000 });
        if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
        const frame = await findFrame(win, /Getting started/, 30);
        check('the empty view shows Getting started', !!frame);
        if (!frame) return;
        await frame.getByText('Getting started', { exact: true }).click();
        await checkEventually('the link opens the walkthrough', () => page(win).locator('h2.category-title').first().innerText({ timeout: 1000 }).catch(() => ''),
            title => title.includes(TITLE), { timeout: 15000 });
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
