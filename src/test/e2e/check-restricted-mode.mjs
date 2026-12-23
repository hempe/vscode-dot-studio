// manual-testing.md, "Review fixes, keys and packaging": the Extensions view says why the extension is off
// The extension is installed from its .vsix (VSIX=<file>, npx vsce package --no-dependencies --out <file>) into the test profile, as a user has
// it: a development copy (--extensionDevelopmentPath) runs in Restricted Mode and virtual workspaces anyway.
// - in Restricted Mode (workspace trust on, the folder not trusted): with the text of capabilities.untrustedWorkspaces.description
// - in a virtual workspace (a folder of a file system provider, here `memfs:` of a small test extension written for the run; vscode-vfs://
//   of GitHub needs the network and an account): with the text of capabilities.virtualWorkspaces.description
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, repo, check, part, modal, installExtension } from './lib.mjs';

const vsix = process.env.VSIX;
if (!vsix) {
    console.error('VSIX (npx vsce package --no-dependencies --out <file>) is needed');
    process.exit(2);
}
const nls = JSON.parse(readFileSync(join(repo, 'package.nls.json'), 'utf8'));
const untrusted = nls['capabilities.untrustedWorkspaces.description'];
const virtual = nls['capabilities.virtualWorkspaces.description'];
const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await new Promise(r => setTimeout(r, 250)); } return false; };
const flat = text => text.replace(/\s+/g, ' ');

/** Shows the extension in the Extensions view and returns the text it shows for it: the list row, its hover and its editor's header */
async function extensionTexts(win) {
    await win.keyboard.press('Control+Shift+x');
    // The search box has the focus once the view is open
    await win.locator('.extensions-viewlet').first().waitFor({ timeout: 20000 });
    await win.waitForTimeout(1500);
    await win.keyboard.press('Control+a');
    await win.keyboard.type('@id:shinobi.dotnet-studio');
    // The only row of the search (its display name is the Marketplace's, not "Shinobi .NET Studio")
    const row = win.locator('.extensions-viewlet .monaco-list-row').filter({ hasText: 'shinobi' }).first();
    await row.waitFor({ timeout: 30000 });
    await win.waitForTimeout(1500);
    const rowText = flat(await row.innerText());
    // A disabled extension's row is drawn greyed out (the class `disabled` on its item)
    const disabled = await row.evaluate(e => !!e.querySelector('.extension-list-item.disabled') || e.classList.contains('disabled'));
    // The hover of the row and of its status icon (the shield of Restricted Mode, the warning of a virtual workspace)
    const hovers = [];
    for (const target of [row.locator('.extension-status-label, .extension-status, .codicon-shield, .codicon-warning, .codicon-info').first(), row.locator('.name').first()]) {
        if (!await target.count()) continue;
        await target.hover().catch(() => {});
        await win.waitForTimeout(2500);
        hovers.push(...await win.locator('.monaco-hover, .workbench-hover').allInnerTexts().catch(() => []));
        await win.mouse.move(800, 700);
        await win.waitForTimeout(500);
    }
    const hover = flat(hovers.join(' | '));
    await row.click();
    const editor = win.locator('.extension-editor').first();
    await editor.waitFor({ timeout: 20000 }).catch(() => {});
    await win.waitForTimeout(1500);
    const header = flat(await editor.locator('.header').innerText().catch(() => ''));
    return { disabled, rowText, hover, header, all: `${rowText} | ${hover} | ${header}` };
}

await part('Restricted Mode', async () => {
    const ws = prepareWorkspace({});
    await installExtension(ws, vsix);
    const { app, win } = await launch(ws, { extensionPath: null, workspaceTrust: true, userSettings: { 'security.workspace.trust.enabled': true, 'security.workspace.trust.startupPrompt': 'always' } });
    try {
        // The trust question at the start: not trusted
        const question = await modal(win, 30);
        check('VS Code asks whether to trust the folder', /trust/i.test(question?.text ?? ''), question?.text);
        await question?.press("No, I don't trust the authors");
        check('the window is in Restricted Mode', await until(async () => /Restricted Mode/.test(await win.locator('.part.statusbar').innerText({ timeout: 1000 })), 20));
        const texts = await extensionTexts(win);
        console.log(`Extensions view: ${texts.all.slice(0, 300)}`);
        check('the Extensions view shows the extension as off (its row greyed out)', texts.disabled);
        check(`and says why with the reason of the extension ("${untrusted.slice(0, 40)}...") in the row's hover`, texts.hover.includes(untrusted), texts.hover.slice(0, 600));
        check('and on its page', texts.header.includes(untrusted), texts.header.slice(0, 600));
        check('no Solution Explorer in the activity bar', await win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').count() === 0);
    } finally { await app.close(); }
});

await part('virtual workspace', async () => {
    const ws = prepareWorkspace({});
    // A test extension with an in-memory file system `memfs:` holding a folder with a solution file
    const memfs = join(ws.work, 'memfs-extension');
    mkdirSync(memfs, { recursive: true });
    writeFileSync(join(memfs, 'package.json'), JSON.stringify({
        name: 'memfs-test', publisher: 'test', version: '0.0.1', engines: { vscode: '^1.80.0' }, main: './extension.js',
        activationEvents: ['onFileSystem:memfs'], capabilities: { virtualWorkspaces: true, untrustedWorkspaces: { supported: true } },
    }));
    writeFileSync(join(memfs, 'extension.js'), `
const vscode = require('vscode');
const enc = new TextEncoder();
const files = new Map([['/repo/App.slnx', enc.encode('<Solution>\\n  <Project Path="App/App.csproj" />\\n</Solution>\\n')], ['/repo/App/App.csproj', enc.encode('<Project Sdk="Microsoft.NET.Sdk" />\\n')]]);
const dirs = new Set(['/', '/repo', '/repo/App']);
const stat = p => dirs.has(p) ? { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 } : files.has(p) ? { type: vscode.FileType.File, ctime: 0, mtime: 0, size: files.get(p).length } : undefined;
exports.activate = context => {
    const emitter = new vscode.EventEmitter();
    context.subscriptions.push(vscode.workspace.registerFileSystemProvider('memfs', {
        onDidChangeFile: emitter.event,
        watch: () => new vscode.Disposable(() => {}),
        stat: uri => { const s = stat(uri.path); if (!s) throw vscode.FileSystemError.FileNotFound(uri); return s; },
        readDirectory: uri => [...dirs, ...files.keys()].filter(p => p !== uri.path && p.startsWith(uri.path === '/' ? '/' : uri.path + '/') && !p.slice(uri.path.length + 1).includes('/')).map(p => [p.split('/').pop(), stat(p).type]),
        readFile: uri => { if (!files.has(uri.path)) throw vscode.FileSystemError.FileNotFound(uri); return files.get(uri.path); },
        createDirectory: () => { throw vscode.FileSystemError.NoPermissions(); },
        writeFile: () => { throw vscode.FileSystemError.NoPermissions(); },
        delete: () => { throw vscode.FileSystemError.NoPermissions(); },
        rename: () => { throw vscode.FileSystemError.NoPermissions(); },
    }, { isCaseSensitive: true }));
};
`);
    await installExtension(ws, vsix);
    const { app, win } = await launch({ work: ws.work, folder: null }, { extensionPath: memfs, args: ['--folder-uri', 'memfs:/repo'] });
    try {
        check('the window opens the memfs folder', await until(async () => /repo/.test(await win.title()), 60), await win.title());
        const explorer = win.locator('.explorer-folders-view .monaco-list-row').filter({ hasText: 'App.slnx' });
        await win.keyboard.press('Control+Shift+e');
        check('its files show in the Explorer (the file system works)', await until(async () => await explorer.count() > 0, 30));
        const texts = await extensionTexts(win);
        console.log(`Extensions view: ${texts.all.slice(0, 300)}`);
        check('the Extensions view shows the extension as off (its row greyed out)', texts.disabled);
        check(`and says why with the reason of the extension ("${virtual.slice(0, 40)}...") in the row's hover`, texts.hover.includes(virtual), texts.hover.slice(0, 600));
        check('and on its page', texts.header.includes(virtual), texts.header.slice(0, 600));
        check('no Solution Explorer in the activity bar', await win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').count() === 0);
    } finally { await app.close(); }
});
