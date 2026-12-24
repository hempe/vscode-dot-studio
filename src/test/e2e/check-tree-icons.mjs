// docs/manual-testing.md, "Solution Explorer icons" and "Review fixes, webviews" (1): the window's network is off (every host name but
// localhost resolves to nothing: --host-resolver-rules), the Contoso sample with a gRPC reference (Connected Services) and restored
// (Dependencies with Analyzers, Frameworks, Packages, Projects):
// - files use the file icon theme: Seti's font glyph (the theme's font loaded); with Minimal (Visual Studio Code) files and folders show its
//   pictures (Properties too, a folder); the rows no theme covers (solution, projects, Dependencies and its categories, Properties, Connected Services, analyzers,
//   gRPC references) and the chevrons show VS Code's codicons: the codicon font is loaded and each icon has a glyph and a size
// - nothing is asked for from the internet: VS Code's main process records every request of the window (Electron's webRequest), none of
//   the Solution Explorer's webview goes to a host other than localhost, and none at all to api.iconify.design
// - in Default Light Modern and Default High Contrast the codicons are visible: their colour has a contrast of at least 3:1 (WCAG's
//   minimum for icons) to the side bar's background. Whether they look right stays a person's judgement.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, sh, check, part, runCommand, screenshotFailure } from './lib.mjs';

const ws = prepareWorkspace({ 'shinobi.solutionExplorer.fileNesting': 'off' });
// A gRPC reference in Shop.Web: Connected Services with greet.proto
const web = join(ws.folder, 'src/Shop.Web/Shop.Web.csproj');
writeFileSync(web, readFileSync(web, 'utf8').replace('</Project>', '  <ItemGroup>\n    <Protobuf Include="Protos/greet.proto" GrpcServices="Client" />\n  </ItemGroup>\n</Project>'));
mkdirSync(join(ws.folder, 'src/Shop.Web/Protos'), { recursive: true });
writeFileSync(join(ws.folder, 'src/Shop.Web/Protos/greet.proto'), 'syntax = "proto3";\npackage greet;\nservice Greeter { rpc SayHello (HelloRequest) returns (HelloReply); }\nmessage HelloRequest { string name = 1; }\nmessage HelloReply { string message = 1; }\n');
// Restored with the network (the window's is off): Dependencies lists the analyzers and packages
await sh(ws, 'dotnet restore Contoso.slnx');

const { app, win } = await launch(ws, {
    userSettings: { 'workbench.colorTheme': 'Default Dark Modern', 'workbench.iconTheme': 'vs-seti' },
    args: process.env.PW_ONLINE ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
});
const userSettingsPath = join(ws.work, 'profile/User/settings.json');
const setUser = values => writeFileSync(userSettingsPath, JSON.stringify({ ...JSON.parse(readFileSync(userSettingsPath, 'utf8')), ...values }, null, 2));

// Every request of the window's pages and frames, recorded in the main process (VS Code itself uses onBeforeRequest and
// onHeadersReceived; onCompleted and onErrorOccurred are free)
await app.evaluate(({ session }) => {
    globalThis.__shinobiRequests = [];
    const record = details => globalThis.__shinobiRequests.push({ url: details.url, referrer: details.referrer ?? '', frame: (() => { try { return details.frame?.url ?? ''; } catch { return ''; } })(), error: details.error ?? '' });
    session.defaultSession.webRequest.onCompleted(record);
    session.defaultSession.webRequest.onErrorOccurred(record);
});
const requests = () => app.evaluate(() => globalThis.__shinobiRequests);

/** The icons of the tree's rows: node type, name, the icon element's kind and look */
const icons = tree => tree.locator('.tree-node').evaluateAll(rows => {
    // what is behind the icons: the page's background (the side bar's colour), else the side bar's colour itself
    const body = getComputedStyle(document.body).backgroundColor;
    const sideBar = body && !/rgba\(0, 0, 0, 0\)|transparent/.test(body) ? body : getComputedStyle(document.documentElement).getPropertyValue('--vscode-sideBar-background').trim();
    return rows.map(row => {
        let type = '';
        try { type = JSON.parse(row.getAttribute('data-vscode-context') ?? '{}').nodeType ?? ''; } catch { /* a temporary row */ }
        const holder = row.querySelector('.node-icon');
        const element = holder?.firstElementChild;
        const glyph = element?.classList.contains('codicon') ? getComputedStyle(element, '::before') : undefined;
        const box = element?.getBoundingClientRect();
        const chevron = row.querySelector('.expand-icon');
        const chevronGlyph = chevron ? getComputedStyle(chevron, '::before') : undefined;
        return {
            type, name: row.textContent.trim(),
            kind: !element ? 'none' : element.tagName === 'IMG' ? 'img' : element.classList.contains('theme-glyph') ? 'theme-glyph' : element.classList.contains('codicon') ? 'codicon' : element.tagName,
            cls: element?.className ?? '',
            src: element?.tagName === 'IMG' ? element.getAttribute('src') ?? '' : '',
            loaded: element?.tagName === 'IMG' ? element.complete && element.naturalWidth > 0 : undefined,
            font: element?.classList.contains('theme-glyph') ? getComputedStyle(element).fontFamily : glyph?.fontFamily ?? '',
            glyph: glyph?.content ?? (element?.classList.contains('theme-glyph') ? element.textContent : ''),
            color: element ? getComputedStyle(element).color : '',
            width: box?.width ?? 0, height: box?.height ?? 0,
            chevron: chevron ? { cls: chevron.className, glyph: chevronGlyph?.content ?? '', font: chevronGlyph?.fontFamily ?? '', width: chevron.getBoundingClientRect().width } : undefined,
            sideBar,
        };
    });
});

/** The Solution Explorer's frame after it was loaded again: the new frame (not the detached one) once it shows rows */
async function reloadedTree() {
    await win.waitForTimeout(1500);
    for (let i = 0; i < 60; i++) {
        for (const frame of win.frames()) {
            if (frame.isDetached() || !frame.url().includes('fake.html')) continue;
            if (await frame.locator('[data-vscode-context]').count().catch(() => 0) > 0) {
                await frame.addStyleTag({ content: '.diagnostics-hint { pointer-events: none !important; }' }).catch(() => {});
                return frame;
            }
        }
        await win.waitForTimeout(500);
    }
    throw new Error('the Solution Explorer did not show rows after the reload');
}

/** WCAG contrast of two CSS colours (rgb(), rgba() or #rrggbb) */
function contrast(a, b) {
    const parse = text => {
        const hex = /^#([0-9a-f]{6})/i.exec(text);
        if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16));
        return (/rgba?\(([^)]+)\)/.exec(text)?.[1] ?? '0,0,0').split(',').slice(0, 3).map(Number);
    };
    const luminance = rgb => {
        const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [x, y] = [luminance(parse(a)), luminance(parse(b))].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

/** The rows the built-in codicons stand for (no file icon theme covers them) */
const BUILT_IN = [
    ['the solution', r => r.type === 'solution'],
    ['projects', r => r.type === 'project'],
    ['Dependencies', r => r.type === 'dependencies'],
    ['the Dependencies categories', r => r.type === 'dependencyCategory'],
    ['Properties', r => r.name === 'Properties'],
    ['Connected Services', r => r.name === 'Connected Services'],
    ['analyzers', r => r.type === 'analyzer' || r.type === 'sourceGenerator'],
    ['gRPC references', r => r.type === 'grpcReference'],
];

/** Every built-in kind of row is there and shows a codicon with a glyph of the codicon font and a size */
function checkBuiltIn(rows, label, except = []) {
    for (const [name, matches] of BUILT_IN.filter(([name]) => !except.includes(name))) {
        const found = rows.filter(matches);
        const bad = found.filter(r => r.kind !== 'codicon' || !/codicon-/.test(r.cls) || !/codicon/.test(r.font) || ['', 'none', 'normal', '""'].includes(r.glyph) || r.width <= 0 || r.height <= 0);
        check(`${label}: ${name} show a codicon (${found.length} rows)`, found.length > 0 && bad.length === 0, JSON.stringify(bad.length ? bad.slice(0, 3) : found.slice(0, 1)));
    }
}

try {
    let tree = await openSolutionExplorer(win);

    await part('the codicon font and the chevrons', async () => {
        // The webview loaded before the recording started: another view in the side bar disposes it, back to the Solution Explorer
        // loads it again, recorded
        await win.locator('.activitybar [role=tab]:has(a[aria-label^="Explorer"])').first().click();
        await win.waitForTimeout(1500);
        await win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').click();
        tree = await reloadedTree();
        for (const path of [['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Analyzers'], ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Packages'], ['Contoso', 'src', 'Shop.Core', 'Orders'],
            ['Contoso', 'src', 'Shop.Web', 'Connected Services'], ['Contoso', 'src', 'Shop.Web', 'Properties'], ['Contoso', 'src', 'Shop.Web', 'Pages']]) {
            await expandPath(win, tree, path);
        }
        const fonts = await tree.evaluate(async () => { await document.fonts.ready; return [...document.fonts].map(face => `${face.family}:${face.status}`); });
        check('the codicon font is loaded in the Solution Explorer', fonts.some(face => /codicon.*:loaded/.test(face)), JSON.stringify(fonts));
        const rows = await icons(tree);
        const chevrons = rows.filter(r => r.chevron);
        const badChevrons = chevrons.filter(r => !/codicon-chevron-right/.test(r.chevron.cls) || !/codicon/.test(r.chevron.font) || ['', 'none', 'normal'].includes(r.chevron.glyph) || r.chevron.width <= 0);
        check(`the chevrons show (${chevrons.length} rows that open)`, chevrons.length > 10 && badChevrons.length === 0, JSON.stringify(badChevrons.slice(0, 3)));
    });

    await part('Seti: files by the theme, the rest built in', async () => {
        const rows = await icons(tree);
        const files = rows.filter(r => r.type === 'file' && /\.(cs|json|cshtml)$/.test(r.name));
        const fonts = await tree.evaluate(() => [...document.fonts].map(face => `${face.family}:${face.status}`));
        check('the theme\'s font (Seti) is loaded', fonts.some(face => /theme-icon-.*:loaded/.test(face)), JSON.stringify(fonts));
        const notTheme = files.filter(r => r.kind !== 'theme-glyph' || !/theme-icon-/.test(r.font) || !r.glyph || r.width <= 0);
        check(`files (.cs, .json, .cshtml) show Seti's glyphs (${files.length} rows)`, files.length > 5 && notTheme.length === 0, JSON.stringify(notTheme.slice(0, 3)));
        checkBuiltIn(rows, 'Seti');
    });

    await part('Minimal: files and folders by the theme', async () => {
        setUser({ 'workbench.iconTheme': 'vs-minimal' });
        const minimal = async () => (await icons(tree = await reloadedTree())).filter(r => r.type === 'folder' && r.name !== 'Properties' && r.name !== 'Connected Services');
        for (let i = 0; i < 40 && !(await minimal()).some(r => r.kind === 'img'); i++) await win.waitForTimeout(250);
        await win.waitForTimeout(1000);
        tree = await reloadedTree();
        const rows = await icons(tree);
        const folders = rows.filter(r => r.type === 'folder' && !['Properties', 'Connected Services', 'wwwroot'].includes(r.name));
        const files = rows.filter(r => r.type === 'file');
        const pictures = list => list.filter(r => r.kind !== 'img' || !r.loaded);
        check(`folders show Minimal's folder picture (${folders.length} rows)`, folders.length > 3 && pictures(folders).length === 0, JSON.stringify(pictures(folders).slice(0, 3)));
        check(`files show Minimal's file picture (${files.length} rows)`, files.length > 5 && pictures(files).length === 0, JSON.stringify(pictures(files).slice(0, 3)));
        // file+.vscode-resource.vscode-cdn.net is VS Code's address for local files in a webview (its service worker serves them)
        const remote = [...folders, ...files].filter(r => /^https?:/i.test(r.src) && !/^https?:\/\/(localhost|127\.0\.0\.1|file%2B\.vscode-resource\.vscode-cdn\.net)[:/]/i.test(r.src));
        check('the pictures come from VS Code, not the internet', remote.length === 0, JSON.stringify(remote.slice(0, 2)));
        // Properties is a folder: a theme with folder icons (Minimal) draws it as one; Seti has none, so it keeps its wrench
        checkBuiltIn(rows, 'Minimal', ['Properties']);
        setUser({ 'workbench.iconTheme': 'vs-seti' });
    });

    for (const [theme, kind] of [['Default Light Modern', /(^|\s)vs(\s|$)/], ['Default High Contrast', /\bhc-black\b/]]) {
        await part(theme, async () => {
            setUser({ 'workbench.colorTheme': theme });
            const workbench = win.locator('.monaco-workbench');
            for (let i = 0; i < 40 && !kind.test(await workbench.getAttribute('class', { timeout: 1000 }).catch(() => '') ?? ''); i++) await win.waitForTimeout(250);
            check(`the window turned to ${theme}`, kind.test(await workbench.getAttribute('class') ?? ''), await workbench.getAttribute('class'));
            await win.waitForTimeout(1500);
            tree = await reloadedTree();
            const rows = await icons(tree);
            checkBuiltIn(rows, theme);
            const codicons = rows.filter(r => r.kind === 'codicon');
            const faint = codicons.map(r => ({ type: r.type, name: r.name, color: r.color, sideBar: r.sideBar, contrast: Number(contrast(r.color, r.sideBar).toFixed(2)) })).filter(r => r.contrast < 3);
            check(`${theme}: every codicon has a contrast of at least 3:1 to the side bar (${codicons.length} rows)`, codicons.length > 10 && faint.length === 0,
                JSON.stringify([...new Map(faint.map(r => [`${r.type} ${r.color}`, r])).values()]));
        });
    }

    await part('nothing from the internet', async () => {
        const all = await requests();
        const internet = all.filter(r => /^https?:/i.test(r.url) && !/^https?:\/\/(localhost|127\.0\.0\.1|file%2B\.vscode-resource\.vscode-cdn\.net)[:/]/i.test(r.url));
        const fromWebviews = internet.filter(r => /^vscode-webview:/.test(r.referrer) || /^vscode-webview:/.test(r.frame));
        console.log(`requests recorded: ${all.length}, of them to the internet: ${internet.length}`);
        check('the recording saw the Solution Explorer\'s webview load', all.some(r => /^vscode-webview:/.test(r.url) || /^vscode-webview:/.test(r.frame)), JSON.stringify(all.slice(0, 5)));
        check('no request of a webview goes to the internet', fromWebviews.length === 0, JSON.stringify(fromWebviews.slice(0, 5)));
        check('no request to api.iconify.design at all', !all.some(r => /api\.iconify\.design/i.test(r.url)), JSON.stringify(all.filter(r => /iconify/.test(r.url))));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
