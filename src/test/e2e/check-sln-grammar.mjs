// docs/manual-testing.md, "A .sln opened in the editor is highlighted": the Contoso sample as a .sln (toSln) opened as text: the status bar's
// language is "Solution File", and the grammar (syntaxes/sln.grammar.json) colours `Global`, `GlobalSection`, a project GUID and the
// configuration name `Debug|Any CPU` differently from plain text, in Default Dark Modern and in Default Light Modern (the editor's token
// spans: their class is not plain text's mtk1 and their computed colour is not the editor's foreground). Whether the colours are pleasant is
// not asserted.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, toSln, quickInput, pickQuick, screenshotFailure } from './lib.mjs';

const ws = prepareWorkspace({ 'shinobi.solution.offerSlnxConversion': false });
await toSln(ws);
const { app, win } = await launch(ws, { userSettings: { 'workbench.colorTheme': 'Default Dark Modern' } });
const userSettingsPath = join(ws.work, 'profile/User/settings.json');

/** The token spans of the lines the editor shows: text, class and computed colour, with the editor's own foreground */
const tokens = () => win.locator('.editor-group-container.active .monaco-editor .view-lines').first().evaluate(lines => ({
    foreground: getComputedStyle(lines).color,
    spans: [...lines.querySelectorAll('.view-line > span > span')].map(span => ({ text: span.textContent.replace(/\u00a0/g, ' '), cls: span.className, color: getComputedStyle(span).color })),
}));

/** All token spans of the file: the top, then scrolled to the end (the editor renders the visible lines only) */
async function allTokens() {
    await win.keyboard.press('Control+Home');
    await win.waitForTimeout(500);
    const top = await tokens();
    await win.keyboard.press('Control+End');
    await win.waitForTimeout(500);
    const bottom = await tokens();
    await win.keyboard.press('Control+Home');
    return { foreground: top.foreground, spans: [...top.spans, ...bottom.spans] };
}

/** The tokens of the theme: each word's span is not plain text (class and colour) */
async function checkHighlighted(theme) {
    // the theme is applied when its body class or the editor's colour changed: give it a moment and read until the words are there
    let found = { foreground: '', spans: [] };
    for (let i = 0; i < 20; i++) {
        found = await allTokens();
        if (found.spans.some(span => span.text.trim() === 'GlobalSection')) break;
        await win.waitForTimeout(500);
    }
    const { foreground, spans } = found;
    const words = {
        Global: span => span.text.trim() === 'Global',
        GlobalSection: span => span.text.trim() === 'GlobalSection',
        'a project GUID': span => /^\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/i.test(span.text.trim()),
        Debug: span => span.text.trim() === 'Debug',
        'Any CPU': span => span.text.trim() === 'Any CPU',
    };
    for (const [word, matches] of Object.entries(words)) {
        const span = spans.find(matches);
        check(`${theme}: ${word} is highlighted`, !!span && !/\bmtk1\b/.test(span.cls) && span.color !== foreground,
            JSON.stringify({ span, foreground }));
    }
    // a GUID is a string, not a keyword: another colour than Global's
    const colour = matches => spans.find(matches)?.color;
    check(`${theme}: a GUID has another colour than the keyword Global`, !!colour(words.Global) && colour(words.Global) !== colour(words['a project GUID']),
        JSON.stringify({ Global: colour(words.Global), guid: colour(words['a project GUID']) }));
}

try {
    await openSolutionExplorer(win);
    await part('opened as text: the language', async () => {
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+p');
        if (!await quickInput(win)) throw new Error('Quick Open did not open');
        await win.keyboard.type('Contoso.sln');
        await pickQuick(win, /^Contoso\.sln\b/);
        await win.locator('.tab.active', { hasText: 'Contoso.sln' }).waitFor({ timeout: 15000 });
        await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
        const language = win.locator('#status\\.editor\\.mode');
        let text = '';
        for (let i = 0; i < 20 && text !== 'Solution File'; i++) { text = (await language.innerText({ timeout: 1000 }).catch(() => '')).trim(); if (text !== 'Solution File') await win.waitForTimeout(500); }
        check('the status bar\'s language is "Solution File"', text === 'Solution File', text);
    });

    await part('Default Dark Modern', async () => {
        const theme = await win.locator('.monaco-workbench').getAttribute('class');
        check('the profile starts in a dark theme', /\bvs-dark\b/.test(theme ?? ''), theme);
        await checkHighlighted('Default Dark Modern');
    });

    await part('Default Light Modern', async () => {
        const settings = JSON.parse(readFileSync(userSettingsPath, 'utf8'));
        writeFileSync(userSettingsPath, JSON.stringify({ ...settings, 'workbench.colorTheme': 'Default Light Modern' }, null, 2));
        const workbench = win.locator('.monaco-workbench');
        for (let i = 0; i < 40 && !/(^|\s)vs(\s|$)/.test(await workbench.getAttribute('class', { timeout: 1000 }).catch(() => '') ?? ''); i++) await win.waitForTimeout(250);
        check('the window turned to the light theme', /(^|\s)vs(\s|$)/.test(await workbench.getAttribute('class') ?? ''), await workbench.getAttribute('class'));
        await win.waitForTimeout(1000);
        await checkHighlighted('Default Light Modern');
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
