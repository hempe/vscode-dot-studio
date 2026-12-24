// Visual polish of every view the extension has, in four colour themes: Default Dark Modern, Default Light Modern, Default High Contrast
// and Fili.VSCode2026 Dark (a third-party theme from Open VSX, installed into the run's own extensions folder). For each view and page
// (lib-ui-polish.mjs, auditPage) every visible text and icon:
// - contrast against what is behind it (its ancestors' backgrounds and opacities over the editor's, side bar's or panel's colour): at least
//   4.5:1 for text, 3:1 for large text and icons (WCAG AA); disabled controls are exempt; never the colour of its background
// - no box whose content runs out of it sideways (unless it scrolls or ends in an ellipsis); no box that cuts content off without a scroll
//   bar; no list whose rows run out of it
// - checkboxes left of their label and in one column per list; form labels left-aligned and in one column
// - the font is VS Code's (--vscode-font-family; code may use the editor's font)
// Then the consistency part: each view's layout primitives (heading size, button heights and kinds, where the dialog buttons are, list
// row height, icons in lists, selection colour, list borders, search box, paddings) against the majority; printed as a report, and the
// rules the views agree on are checked (the primary button is the right-most of its row, the dialog buttons use the theme's button colours).
// Sessions: Contoso (Solution Explorer, NuGet, .NET Tools, Error List, Project Properties, Configuration Manager, Startup Projects, Publish,
// Options, Configure Service Reference, Add New Project, Add New Item, Add New Scaffolded Item and its pages, Reverse Engineer and its three pages
// (a SQLite database made here; efcpt restored from the copy's tool manifest), the resx editor, File Properties, Exception Settings), src/__fixtures__/endpoints (Endpoints
// Explorer and a .http response), src/__fixtures__/refactorings with the C# extension (the refactoring forms; UI_POLISH_CSHARP=0 skips it).
// Screenshots of every view, page and theme go to UI_POLISH_RESULTS (default: a new folder under the temp folder), with report.json.
// SESSIONS=contoso,endpoints,refactorings and VIEWS=a,b (substrings of the view names) narrow a run; THEMES=dark,light,... the themes.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
    prepareWorkspace, prepareFixture, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, runCommand, installExtension, linkCSharp,
    check, part, screenshotFailure, startServer, tempRoot, settle, quickInput, pickQuick, repo,
} from './lib.mjs';
import { auditPage, outliers } from './lib-ui-polish.mjs';

const FILI = 'FiliArrochada.fili-vscode2026';
// Fili's settings defaults move the activity bar to the top (as Visual Studio 2026 has it), where the checks' helpers do not look for the
// Solution Explorer's item; its icon and product icon themes stay (the user's setup)
const userSettings = { 'workbench.activityBar.location': 'default' };
const ALL_THEMES = [
    { id: 'dark', name: 'Default Dark Modern' },
    { id: 'light', name: 'Default Light Modern' },
    { id: 'hc', name: 'Default High Contrast' },
    { id: 'fili', name: 'Fili.VSCode2026 Dark' },
];
const THEMES = process.env.THEMES ? ALL_THEMES.filter(t => process.env.THEMES.split(',').includes(t.id)) : ALL_THEMES;
const results = process.env.UI_POLISH_RESULTS ?? mkdtempSync(join(tempRoot, 'ui-polish-'));
mkdirSync(results, { recursive: true });
console.log(`results: ${results}`);
const wanted = (list, name) => !list || list.split(',').some(w => name.toLowerCase().includes(w.toLowerCase()));

/** Every finding: { session, view, page, theme, kind, path, text, detail } */
const report = { violations: [], layouts: {}, buttons: {} };

/** Switches the colour theme (user settings) and waits until the window has it */
async function setTheme(ws, win, theme) {
    const file = join(ws.work, 'profile/User/settings.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), 'workbench.colorTheme': theme.name }, null, 2));
    const id = () => win.evaluate(() => [...document.querySelector('.monaco-workbench')?.classList ?? []].join(' '));
    for (let i = 0; i < 60; i++) {
        // the workbench names the theme's file in a class (vscode-theme-defaults-themes-light_modern-json, ...-fili...)
        const cls = await id();
        const ok = { dark: /dark_modern/, light: /light_modern/, hc: /hc_black/, fili: /fili/i }[theme.id].test(cls);
        if (ok) { await win.waitForTimeout(1200); return; }
        await win.waitForTimeout(250);
    }
    throw new Error(`the window did not turn to ${theme.name}: ${await id()}`);
}

/** Waits until a webview's page has the theme's colours (VS Code hands them to the page a moment after the window) */
async function frameHasTheme(frame, win, theme) {
    for (let i = 0; i < 40; i++) {
        const attrs = await frame.evaluate(() => `${document.body.dataset.vscodeThemeId ?? ''}|${document.body.dataset.vscodeThemeName ?? ''}`).catch(() => '');
        if (attrs.includes(theme.name.replace(/^Default /, ''))) return true;
        await win.waitForTimeout(250);
    }
    return false;
}

/** The frames of webviews (their content pages) */
const webviewFrames = win => win.frames().filter(f => !f.isDetached() && f.url().includes('fake.html'));

/** A webview frame that is not one of `known` and whose text matches */
async function newFrame(win, pattern, known, seconds = 60) {
    for (let i = 0; i < seconds * 2; i++) {
        for (const f of webviewFrames(win)) {
            if (known.has(f)) continue;
            const text = await f.locator('body').innerText({ timeout: 1000 }).catch(() => '');
            if (pattern.test(text)) { await win.waitForTimeout(800); return f.isDetached() ? newFrame(win, pattern, known, seconds) : f; }
        }
        await win.waitForTimeout(500);
    }
    throw new Error(`no webview showing ${pattern}`);
}

/**
 * Audits a view in every theme: `target()` returns the frame (or { main: scope selector } for VS Code's own parts), `pages` is a list of
 * [name, enter] (enter shows the page in the frame); `base` the CSS variable behind the view
 */
async function auditView(session, ws, win, view, target, { pages = [['main', async () => {}]], base = '--vscode-editor-background' } = {}) {
    if (!wanted(process.env.VIEWS, view)) return;
    await part(`${session}: ${view}`, async () => {
        const t = await target();
        const pageList = typeof pages === 'function' ? await pages(t) : pages;
        for (const theme of THEMES) {
            await setTheme(ws, win, theme);
            if (!t.main) {
                if (!await frameHasTheme(t, win, theme)) console.log(`NOTE  ${view}: the page did not report ${theme.name} (body data-vscode-theme-*); audited anyway`);
            }
            for (const [page, enter] of pageList) {
                await enter(t);
                await win.waitForTimeout(400);
                const frame = t.main ? win : t;
                const { violations, layout, buttons, audited, themeId } = await frame.evaluate(auditPage, { base, scope: t.main, contrastOnly: !!t.main });
                console.log(`      ${view} / ${page} / ${theme.id}: ${audited} texts and icons (page theme: ${themeId})`);
                const key = page === 'main' ? view : `${view} / ${page}`;
                const shot = join(results, theme.id, `${key.replace(/[^\w]+/g, '-')}.png`);
                mkdirSync(join(results, theme.id), { recursive: true });
                await win.screenshot({ path: shot }).catch(() => {});
                for (const v of violations) report.violations.push({ session, view: key, theme: theme.id, ...v });
                if (theme.id === 'dark') { report.layouts[key] = layout; report.buttons[key] = buttons; }
                const summary = violations.slice(0, 6).map(v => `\n        ${v.kind}: ${v.path} "${v.text}" ${v.detail}`).join('');
                check(`${key} in ${theme.name}: no contrast, overflow, alignment or font problems`, violations.length === 0,
                    `${violations.length} found:${summary}${violations.length > 6 ? `\n        ... (${results}/report.json)` : ''}`);
            }
        }
    });
}

/** Closes all editors (the next view opens alone) */
const closeEditors = async win => { await runCommand(win, 'View: Close All Editors'); await win.waitForTimeout(800); };

// ---------------------------------------------------------------- Contoso
if (wanted(process.env.SESSIONS, 'contoso')) {
    const resx = name => `<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>\n  <resheader name="version"><value>2.0</value></resheader>\n  <resheader name="reader"><value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>\n  <resheader name="writer"><value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>\n  <data name="Hello" xml:space="preserve"><value>${name}</value><comment>Shown on start</comment></data>\n  <data name="Bye" xml:space="preserve"><value>Goodbye, and thanks for all the fish: a longer text that needs more room than the column has</value></data>\n</root>\n`;
    const ws = prepareWorkspace({}, {
        'src/Shop.Web/Resources/Strings.resx': resx('Hello'),
        'src/Shop.Web/Resources/Strings.de.resx': resx('Hallo'),
        '.config/dotnet-tools.json': JSON.stringify({
            version: 1, isRoot: true, tools: {
                'dotnet-ef': { version: '10.0.0', commands: ['dotnet-ef'], rollForward: false },
                // Reverse Engineer's engine, restored when the wizard reads the database (nothing global)
                'erikej.efcorepowertools.cli': { version: '10.1.1620', commands: ['efcpt'], rollForward: false },
            },
        }, null, 2),
        // a WCF reference for Configure Service Reference (the form only: nothing is generated)
        'src/Shop.Web/Connected Services/CardOperations/ConnectedService.json': readFileSync(join(repo, 'src/__fixtures__/service-references/CardService/Connected Services/CardOperations/ConnectedService.json'), 'utf8'),
        'src/Shop.Web/Connected Services/CardOperations/CardOperations.wsdl': readFileSync(join(repo, 'src/__fixtures__/service-references/CardService/Connected Services/CardOperations/CardOperations.wsdl'), 'utf8'),
    });
    // Reverse Engineer's database: two tables and a view
    const shopDb = join(ws.folder, 'shop.db');
    const database = new DatabaseSync(shopDb);
    database.exec('CREATE TABLE Customers (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL); CREATE TABLE Orders (Id INTEGER PRIMARY KEY, CustomerId INTEGER REFERENCES Customers(Id)); CREATE VIEW Names AS SELECT Name FROM Customers;');
    database.close();
    await installExtension(ws, FILI);
    const { app, win } = await launch(ws, { userSettings });
    const known = new Set();
    const remember = f => { known.add(f); return f; };
    try {
        const tree = await openSolutionExplorer(win);
        known.add(tree);
        // the build's warnings fill the Error List; the tree marks the rows
        await win.keyboard.press('Control+Shift+b');
        await settle(win, tree);
        for (const path of [['Contoso', 'src', 'Shop.Web', 'Resources'], ['Contoso', 'src', 'Shop.Core', 'Dependencies'], ['Contoso', 'src', 'Shop.Core', 'Orders']]) {
            await expandPath(win, tree, path).catch(() => {});
        }
        await auditView('contoso', ws, win, 'Solution Explorer', async () => tree, { base: '--vscode-sideBar-background' });

        await auditView('contoso', ws, win, 'Error List', async () => {
            await runCommand(win, '.NET: Show Error List');
            for (let i = 0; i < 120; i++) {
                for (const f of webviewFrames(win)) if (!known.has(f) && await f.locator('table tbody tr.row').count().catch(() => 0) > 0) return remember(f);
                await win.waitForTimeout(1000);
            }
            throw new Error('the Error List showed no rows');
        }, { base: '--vscode-panel-background' });
        await runCommand(win, 'View: Close Panel');

        await auditView('contoso', ws, win, 'NuGet manager', async () => {
            await runCommand(win, '.NET: Open NuGet Package Manager for Solution');
            return remember(await newFrame(win, /Browse\s+Installed\s+Updates/, known));
        }, {
            pages: ['Installed', 'Updates', 'Consolidate', 'Browse'].map(tab => [tab, async f => {
                const button = f.getByRole('tab', { name: new RegExp(`^${tab}`) }).first();
                if (await button.count()) await button.click(); else await f.getByText(tab, { exact: true }).first().click().catch(() => {});
                await win.waitForTimeout(tab === 'Browse' ? 4000 : 1500);
                // the lists are loaded (a small window's run reached the tab while it still said Initializing...)
                for (let i = 0; i < 120 && /Initializing\.\.\./.test(await f.locator('body').innerText({ timeout: 1000 }).catch(() => '')); i++) await win.waitForTimeout(500);
                // the first package: its details
                await f.locator('.package-item, [role=option]').first().click({ timeout: 3000 }).catch(() => {});
                await win.waitForTimeout(800);
            }]),
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, '.NET Tools', async () => {
            await contextMenu(win, tree, 'Contoso', ['Manage .NET Tools...']);
            return remember(await newFrame(win, /Browse\s+Installed\s+Updates/, known));
        }, {
            pages: ['Installed', 'Updates', 'Browse'].map(tab => [tab, async f => {
                const button = f.getByRole('tab', { name: new RegExp(`^${tab}`) }).first();
                if (await button.count()) await button.click(); else await f.getByText(tab, { exact: true }).first().click().catch(() => {});
                await win.waitForTimeout(tab === 'Browse' ? 4000 : 1500);
                for (let i = 0; i < 120 && /Initializing\.\.\./.test(await f.locator('body').innerText({ timeout: 1000 }).catch(() => '')); i++) await win.waitForTimeout(500);
                await f.locator('.package-item, [role=option]').first().click({ timeout: 3000 }).catch(() => {});
                await win.waitForTimeout(800);
            }]),
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Project Properties', async () => {
            await contextMenu(win, tree, 'Shop.Web', ['Properties']);
            return remember(await newFrame(win, /Shop\.Web\s+Configuration: Debug/, known, 40));
        }, {
            pages: async f => (await f.locator('[role=tab]').allInnerTexts()).map((name, i) => [name.trim(), async g => { await g.locator('[role=tab]').nth(i).click(); }]),
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Configuration Manager', async () => {
            await contextMenu(win, tree, 'Contoso', ['Configuration Manager...']);
            return remember(await newFrame(win, /Active solution configuration/i, known, 40));
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Configure Startup Projects', async () => {
            await runCommand(win, '.NET: Configure Startup Projects...');
            return remember(await newFrame(win, /Configure Startup Projects/, known, 40));
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Configure Service Reference', async () => {
            await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Connected Services']);
            await contextMenu(win, tree, 'CardOperations', ['Configure Service Reference...']);
            return remember(await newFrame(win, /Configure Service Reference: CardOperations[\s\S]*Client Options/, known, 60));
        }, {
            pages: [
                ['main', async () => {}],
                // a problem shown under the address, the reuse list enabled
                ['problems and reuse', async f => {
                    await f.locator('#address').fill('ftp://example.com/Cards.wsdl');
                    await f.locator('#reuse').check();
                    await f.locator('#reuse-specified').check();
                }],
            ],
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Publish', async () => {
            await contextMenu(win, tree, 'Shop.Web', ['Publish...']);
            return remember(await newFrame(win, /Publish Shop\.Web/, known, 40));
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Options', async () => {
            await runCommand(win, '.NET: Options...');
            return remember(await newFrame(win, /Settings to change/, known, 40));
        }, {
            pages: async f => (await f.locator('.op-tree .op-row').allInnerTexts()).map((name, i) => [name.trim(), async g => { await g.locator('.op-tree .op-row').nth(i).click(); }]),
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Add New Project', async () => {
            await contextMenu(win, tree, 'Contoso', ['Add', 'New Project...']);
            const f = remember(await newFrame(win, /Add New Project/, known, 60));
            await f.locator('[role=option]').first().waitFor({ timeout: 60000 }).catch(() => {});
            return f;
        }, {
            pages: [['templates', async f => { await f.locator('[role=option]').nth(1).click().catch(() => {}); }]],
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Add New Item', async () => {
            await contextMenu(win, tree, 'Shop.Web', ['Add', 'New Item...']);
            const f = remember(await newFrame(win, /Add New Item to/, known, 60));
            await f.locator('[role=option]').first().waitFor({ timeout: 60000 }).catch(() => {});
            return f;
        }, {
            pages: [['templates', async f => { await f.locator('[role=option]').nth(1).click().catch(() => {}); }]],
        });
        await closeEditors(win);

        // The scaffolders: the list, then each one's page (Back returns to the list)
        await auditView('contoso', ws, win, 'Add New Scaffolded Item', async () => {
            await contextMenu(win, tree, 'Shop.Web', ['Add', 'New Scaffolded Item...']);
            const f = remember(await newFrame(win, /Add New Scaffolded Item/, known, 60));
            await f.locator('[role=option]').first().waitFor({ timeout: 30000 });
            return f;
        }, {
            pages: async f => [['list', async g => {
                const back = g.getByRole('button', { name: 'Back', exact: true });
                if (await back.count()) await back.click();
            }], ...(await f.locator('[role=option]').allInnerTexts()).map((name, i) => [name.split('\n')[0].trim(), async g => {
                const back = g.getByRole('button', { name: 'Back', exact: true });
                if (await back.count()) { await back.click(); await win.waitForTimeout(300); }
                const option = g.locator('[role=option]').nth(i);
                await option.click();
                await g.getByRole('button', { name: 'Add', exact: true }).click();
                await g.locator('h1', { hasText: /^Add / }).waitFor({ timeout: 20000 }).catch(() => {});
                await win.waitForTimeout(800);
            }])],
        });
        await closeEditors(win);

        // Reverse Engineer: the connection, the database's objects (efcpt reads them), the options
        await auditView('contoso', ws, win, 'Reverse Engineer', async () => {
            await contextMenu(win, tree, 'Shop.Web', ['Entity Framework', 'Reverse Engineer...']);
            const f = remember(await newFrame(win, /Database provider/, known, 60));
            await f.locator('#provider').click();
            await f.getByRole('option', { name: 'SQLite', exact: true }).click();
            await f.locator('#connection').fill(`Data Source=${shopDb}`);
            return f;
        }, {
            pages: (() => {
                const heading = async f => (await f.locator('h1').innerText().catch(() => '')).trim();
                const back = async f => { await f.getByRole('button', { name: 'Back', exact: true }).click(); await win.waitForTimeout(400); };
                const next = async (f, title, seconds) => {
                    await f.getByRole('button', { name: 'Next', exact: true }).click();
                    await f.locator('h1', { hasText: title }).waitFor({ timeout: seconds * 1000 });
                };
                return [
                    ['connection', async f => { while (await heading(f) !== 'Reverse Engineer') await back(f); }],
                    ['objects', async f => {
                        if (await heading(f) === 'Options') await back(f);
                        if (await heading(f) === 'Reverse Engineer') await next(f, 'Choose Database Objects', 180);
                    }],
                    ['options', async f => { if (await heading(f) === 'Choose Database Objects') await next(f, 'Options', 15); }],
                ];
            })(),
        });
        await closeEditors(win);

        await auditView('contoso', ws, win, 'Resource editor', async () => {
            await rowByName(tree, 'Strings.resx').dblclick();
            return remember(await newFrame(win, /Neutral value/, known, 30));
        });
        await closeEditors(win);

        // File Properties (F4) of a .resx, once MSBuild has answered (the fields enabled, the badges there)
        await auditView('contoso', ws, win, 'File Properties', async () => {
            await contextMenu(win, tree, 'Strings.resx', ['Properties']);
            const f = remember(await newFrame(win, /Strings\.resx\s+Project: Shop\.Web/, known, 30));
            for (let i = 0; i < 180 && !(await f.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false)
                && await f.getByText('Asking MSBuild', { exact: false }).count() === 0); i++) await win.waitForTimeout(500);
            return f;
        });
        await closeEditors(win);

        // Exception Settings (no debug session: the filters as the debugger sets them by default); a row selected, then the add row
        await auditView('contoso', ws, win, 'Exception Settings', async () => {
            await runCommand(win, '.NET: Exception Settings');
            return remember(await newFrame(win, /Common Language Runtime Exceptions/, known, 30));
        }, {
            pages: [
                ['main', async f => { await f.locator('tbody tr').nth(2).click().catch(() => {}); }],
                ['add', async f => {
                    if (!await f.getByLabel('Exception type to add', { exact: true }).count()) await f.getByRole('button', { name: 'Add', exact: true }).first().click();
                    await f.getByLabel('Exception type to add', { exact: true }).fill('not a type');
                }],
            ],
        });
        await closeEditors(win);
    } catch (error) {
        await screenshotFailure(win);
        throw error;
    } finally { await app.close(); }
}

// ---------------------------------------------------------------- Endpoints Explorer and a .http response
if (wanted(process.env.SESSIONS, 'endpoints')) {
    const server = await startServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: 1, title: 'Walk the dog', done: false, tags: ['home', 'daily'] })); });
    const ws = prepareFixture('endpoints', {}, { 'TodoApi/requests.http': `@host=${server.url}\n\nGET {{host}}/todos/1\nAccept: application/json\n` });
    await installExtension(ws, FILI);
    const { app, win } = await launch(ws, { userSettings });
    try {
        await auditView('endpoints', ws, win, 'Endpoints Explorer', async () => {
            // as check-http-client.mjs opens it: the pane under the Solution Explorer, which is collapsed to give it room
            const header = win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
            await header.waitFor({ timeout: 30000 });
            if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
            const solutionHeader = win.locator('.pane-header', { hasText: /^\s*Solution Explorer/i }).first();
            if (await solutionHeader.getAttribute('aria-expanded') === 'true') await solutionHeader.click();
            const pane = win.locator('.pane', { has: header });
            await pane.locator('.monaco-list-row', { hasText: 'GET' }).first().waitFor({ timeout: 60000 });
            // ours in VS Code's tree: the rows' texts and icons
            await pane.evaluate(element => element.setAttribute('data-ui-polish', 'endpoints'));
            return { main: '[data-ui-polish=endpoints] .monaco-list-rows' };
        }, { base: '--vscode-sideBar-background' });
        await auditView('endpoints', ws, win, '.http response', async () => {
            await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
            await win.keyboard.press('Control+p');
            if (!await quickInput(win)) throw new Error('Quick Open did not open');
            await win.keyboard.type('requests.http');
            await pickQuick(win, /^requests\.http\b/);
            const lens = win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' }).first();
            await lens.waitFor({ timeout: 30000 });
            await lens.click();
            await win.locator('.tab', { hasText: 'Response requests.http' }).first().waitFor({ timeout: 30000 });
            await win.waitForTimeout(1500);
            // ours in VS Code's editors: the colours of the .http file and of the response (their grammars)
            return { main: '.part.editor .monaco-editor .view-lines' };
        });
    } catch (error) {
        await screenshotFailure(win);
        throw error;
    } finally { await app.close(); server.close(); }
}

// ---------------------------------------------------------------- The refactoring forms (C# extension)
if (process.env.UI_POLISH_CSHARP !== '0' && wanted(process.env.SESSIONS, 'refactorings')) {
    const { prepareRefactorings, waitForCSharp, cursorOnName, runCodeAction, refactorForm, escapeInForm, formClosed } = await import('./lib-refactor.mjs');
    const ws = prepareRefactorings();
    linkCSharp(ws, true);
    await installExtension(ws, FILI);
    const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'], userSettings });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('the C# language server loaded the solution', await waitForCSharp(ws, win));
        const forms = [
            ['Pull Members Up', 'Zoo.Core/Animals/Puppy.cs', 'public class Puppy', 'Puppy', /^Pull members up\.\.\./, /Pull Members Up/],
            ['Push Members Down', 'Zoo.Core/Shapes/Shape.cs', 'public abstract class Shape', 'Shape', /^Push members down\.\.\./, /Push Members Down/],
            ['Extract Interface', 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog', /^Extract interface \(choose members\)/, /Extract Interface/],
            ['Extract Superclass', 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog', /^Extract superclass \(choose members\)/, /Extract Superclass/],
            ['Extract Class', 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog', /^Extract class \(choose members\)/, /Extract Class/],
            ['Extract Partial', 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog', /^Extract members to partial class/, /Extract .*[Pp]artial/],
            ['Use Base Type', 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog', /^Use base type where possible\.\.\./, /Use Base Type/],
            ['Convert to Interface', 'Zoo.Core/Shapes/Shape.cs', 'public abstract class Shape', 'Shape', /^Convert abstract class to interface\.\.\./, /Convert to Interface/],
            ['Change Signature', 'Zoo.Core/Birds/Parrot.cs', 'public string Speak(int times)', 'Speak', /^Change signature\.\.\./, /Change Signature/],
            ['Move Type to Namespace', 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog', /^Move type to namespace\.\.\./, /Move .*[Nn]amespace/],
        ];
        for (const [name, file, needle, word, entry, heading] of forms) {
            await auditView('refactorings', ws, win, `Refactoring: ${name}`, async () => {
                await cursorOnName(win, ws, file, needle, word);
                await runCodeAction(win, entry, 15);
                return refactorForm(win, heading);
            });
            const open = await (await import('./lib-refactor.mjs')).findFormNow(win, heading);
            if (open) { await escapeInForm(open).catch(() => {}); await formClosed(win, heading); }
        }
    } catch (error) {
        await screenshotFailure(win);
        throw error;
    } finally { await app.close(); }
}

// ---------------------------------------------------------------- Report
writeFileSync(join(results, 'report.json'), JSON.stringify(report, null, 2));
const byView = new Map();
for (const v of report.violations) {
    const key = `${v.view} [${v.theme}]`;
    byView.set(key, (byView.get(key) ?? 0) + 1);
}
console.log(`\nviolations per view and theme (${report.violations.length} in all):`);
for (const [key, n] of [...byView].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${key}`);

// Consistency: each layout primitive against the majority of the views (the dark theme's measurements)
const headingOf = l => l.heading;
headingOf.label = 'heading (h1 size/weight)';
const barPlace = l => l.buttonBar === 'none' ? 'none' : `${l.buttonBar.fixed || 'inline'} ${l.buttonBar.primaryRightmost ? 'primary right-most' : 'primary not right-most'}`;
barPlace.label = 'dialog buttons (place, order)';
const found = outliers(report.layouts, [headingOf, 'bodyPadding', 'contentLeft', 'buttonHeights', 'buttonRadius', 'buttonFontSizes', barPlace, 'rowHeight', 'selection', 'listBorders', 'search']);
console.log('\nconsistency: outliers against the majority (dark theme):');
for (const f of found) {
    console.log(`  ${f.key}: majority ${f.majority} (${f.count} views)`);
    for (const o of f.outliers) console.log(`      ${o.view}: ${o.value}`);
}
writeFileSync(join(results, 'consistency.json'), JSON.stringify({ outliers: found, layouts: report.layouts }, null, 2));
// The rules every view keeps
for (const [view, layout] of Object.entries(report.layouts)) {
    if (layout.buttonBar === 'none') continue;
    check(`${view}: the primary button is the right-most of its row`, layout.buttonBar.primaryRightmost, JSON.stringify(layout.buttonBar));
    check(`${view}: buttons have one height`, layout.buttonHeights.length <= 1, JSON.stringify(layout.buttonHeights));
}
