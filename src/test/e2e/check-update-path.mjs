// Updating the extension (every user goes through it): an older released .vsix installed into an isolated VS Code (own user data and
// extensions folders), the Contoso sample used the way people do, VS Code closed, the new .vsix installed over it (as the Marketplace and
// Open VSX update it), VS Code opened again. On the sample without its .vscode launch.json and tasks.json (the old version writes them) and
// with workspace settings of ours (fileNesting off, tests' verbosity and discovery, NuGet prerelease):
// - with the old version: nodes expanded (src, Shop.Web, Pages, Shop.Core), Set as Startup Project on Shop.Worker, a startup profile
//   (Contoso.slnLaunch, Shop.Web and Shop.Worker) picked with Select Startup Profile..., Build of the solution, Show All Files, Unload Project
//   on Shop.Api, the solution configuration Release, the NuGet manager (Browse fills its request cache), and from 1.7 on Exception Settings
//   (System.InvalidOperationException: Break When Thrown)
// - after the update: the same rows open, appsettings.Development.json not nested (the setting), bin shown, Shop.Api unloaded, Release, the
//   profile active (the view's title names it), the exception still ticked, the NuGet manager lists packages; launch.json and tasks.json
//   unchanged and without a configuration, compound or task twice; the workspace state the old version kept is still there with the same
//   values; no [error] line in the extension's log and no failed activation in the extension host's log
// - in the new version: Single: Shop.Worker and the profile again through Select Startup Profile...: still no duplicates in launch.json
// - a downgrade afterwards (users switching between pre-release and stable): the older version starts on the newer state, shows the same
//   tree and settings, and logs no error
// Which versions (each run is a fresh profile and copy of the sample):
//   PW_UPDATE_FROM  comma-separated release tags (downloaded from the GitHub release: shinobi-dotnet.vsix) or .vsix paths; default v1.6.0,v1.7.0
//   PW_UPDATE_TO    the new .vsix; unset: `npx vsce package` of this repository (a production build) into the temp folder
//   PW_UPDATE_DOWNGRADE  the .vsix or tag to go back to after the last update; default the last of PW_UPDATE_FROM; `none` skips it
// Without the C# extension (nothing here needs it; its warning is part of a plain start).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    tempRoot, repo, prepareWorkspace, installExtension, launch, openSolutionExplorer, closeHint, expandPath, settle, rowByName, rowInfo,
    contextMenu, runCommand, pickQuick, quickItems, findFrame, openNuGetManager, closeActiveEditor, check, part,
} from './lib.mjs';

const EXTENSION = 'shinobi.dotnet-studio';
const PROFILE = 'Web and Worker';
const SETTINGS = {
    'shinobi.solutionExplorer.fileNesting': 'off',
    'shinobi.tests.verbosity': 'detailed',
    'shinobi.tests.discoverAfterBuild': false,
    'shinobi.nuget.includePrerelease': true,
};

const EXCEPTION = 'System.InvalidOperationException';

const vsixCache = join(tempRoot, 'shinobi-update-vsix');
mkdirSync(vsixCache, { recursive: true });

/** A .vsix path, or a release tag downloaded once into the temp folder */
async function vsixOf(spec) {
    if (spec.endsWith('.vsix')) return spec;
    const file = join(vsixCache, `${spec}.vsix`);
    if (!existsSync(file)) {
        const response = await fetch(`https://github.com/hempe/vscode-dot-studio/releases/download/${spec}/shinobi-dotnet.vsix`);
        if (!response.ok) throw new Error(`no .vsix for ${spec}: HTTP ${response.status}`);
        writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    }
    return file;
}

/** The .vsix of this repository (PW_UPDATE_TO, else packaged now) */
function newVsix() {
    if (process.env.PW_UPDATE_TO) return process.env.PW_UPDATE_TO;
    const file = join(vsixCache, 'this-repository.vsix');
    execFileSync('npx', ['vsce', 'package', '9.9.9', '--no-update-package-json', '--no-dependencies', '--out', file, '--no-git-tag-version'],
        { cwd: repo, stdio: 'inherit', shell: process.platform === 'win32' });
    return file;
}

const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const jsonc = text => { try { return JSON.parse(text.replace(/^﻿/, '').replace(/^\s*\/\/.*$/mg, '').replace(/,(\s*[}\]])/g, '$1')); } catch { return undefined; } };
const duplicates = names => names.filter((name, i) => names.indexOf(name) !== i);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const deepEqual = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = value => Array.isArray(value) ? value.map(sortKeys)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sortKeys(value[k])])) : value;

/** The version of the extension installed in the run's extensions folder */
function installedVersion(ws) {
    const list = JSON.parse(read(join(ws.work, 'extensions', 'extensions.json')) || '[]');
    return list.find(entry => entry.identifier?.id?.toLowerCase() === EXTENSION)?.version;
}

const newer = (version, than) => {
    const [a, b] = [version, than].map(v => (v ?? '0').split('.').map(Number));
    for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
    return true;
};

/** The extension's state (globalState or workspaceState: the Memento VS Code keeps in a state.vscdb under the extension's ID) */
async function memento(dbFile) {
    if (!existsSync(dbFile)) return {};
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
        const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(EXTENSION);
        return row ? JSON.parse(row.value) : {};
    } finally {
        db.close();
    }
}

/** The workspace's state.vscdb (the folder of workspaceStorage whose workspace.json names the sample's folder) */
function workspaceDb(ws) {
    const root = join(ws.work, 'profile', 'User', 'workspaceStorage');
    const uri = pathToFileURL(ws.folder).href.toLowerCase();
    for (const dir of existsSync(root) ? readdirSync(root) : []) {
        const folder = jsonc(read(join(root, dir, 'workspace.json')))?.folder;
        if (folder && decodeURIComponent(folder).toLowerCase() === decodeURIComponent(uri)) return join(root, dir, 'state.vscdb');
    }
    return join(root, 'none', 'state.vscdb');
}

/** The log sessions of the profile so far (a start of VS Code adds one or two folders named by the time) */
const logSessions = ws => { const logs = join(ws.work, 'profile', 'logs'); return existsSync(logs) ? readdirSync(logs) : []; };

/** The [error] lines of the extension's log and the failed activations in the extension host's log, of the sessions not in `seen` */
function logErrors(ws, seen) {
    const logs = join(ws.work, 'profile', 'logs');
    const sessions = logSessions(ws).filter(session => !seen.includes(session));
    const errors = [];
    let ours = 0;
    const walk = dir => {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (/[\\/]exthost[\\/]shinobi\.dotnet-studio[\\/]/i.test(full)) { ours++; errors.push(...read(full).split('\n').filter(line => /\[error\]/.test(line)).map(line => `${entry}: ${line}`)); }
            else if (entry === 'exthost.log') errors.push(...read(full).split('\n').filter(line => /shinobi/i.test(line) && /\[error\]|failed/i.test(line)).map(line => `exthost.log: ${line}`));
        }
    };
    for (const session of sessions) walk(join(logs, session));
    // No log of ours at all: the extension did not start (or the logs moved), which no error line would tell
    if (ours === 0) errors.push(`no log of the extension in ${JSON.stringify(sessions)}`);
    return errors;
}

/** The names of the open rows of the tree */
const openRows = tree => tree.locator('.tree-node').evaluateAll(nodes => nodes
    .filter(node => node.querySelector('.expand-icon')?.style.transform.includes('rotate(90deg)'))
    .map(node => (node.querySelector('[data-vscode-context]') ?? node).textContent.trim()));

/** The launch.json configuration and compound names, the tasks.json labels */
function launchNames(ws) {
    const launchJson = jsonc(read(join(ws.folder, '.vscode', 'launch.json'))) ?? {};
    const tasksJson = jsonc(read(join(ws.folder, '.vscode', 'tasks.json'))) ?? {};
    return {
        configurations: (launchJson.configurations ?? []).map(c => c.name),
        compounds: (launchJson.compounds ?? []).map(c => c.name),
        tasks: (tasksJson.tasks ?? []).map(t => t.label),
    };
}

function checkNoDuplicates(label, ws) {
    const names = launchNames(ws);
    check(`${label}: launch.json has no configuration twice`, duplicates(names.configurations).length === 0, JSON.stringify(names.configurations));
    check(`${label}: launch.json has no compound twice`, duplicates(names.compounds).length === 0, JSON.stringify(names.compounds));
    check(`${label}: tasks.json has no task twice`, duplicates(names.tasks).length === 0, JSON.stringify(names.tasks));
}

/** Polls `probe` until `ok(value)` (default: truthy) or the time is up; the last value */
async function until(win, probe, ok = Boolean, seconds = 30) {
    let value;
    for (const end = Date.now() + seconds * 1000; ;) {
        value = await probe();
        if (ok(value) || Date.now() > end) return value;
        await win.waitForTimeout(500);
    }
}

const header = async win => (await win.locator('.pane-header', { hasText: 'Solution Explorer' }).first().innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/g, ' ');
const configurationButton = tree => tree.getByRole('button', { name: 'Solution Configuration' });

/** Select Startup Profile... and the row matching `pattern` (the palette again while the list does not have it yet) */
async function selectStartup(win, pattern) {
    for (let attempt = 1; ; attempt++) {
        await runCommand(win, '.NET: Select Startup Profile...');
        const items = await until(win, () => quickItems(win), items => items.some(item => pattern.test(item)), 10);
        if (items.some(item => pattern.test(item))) { await pickQuick(win, pattern); return; }
        await win.keyboard.press('Escape');
        if (attempt >= 3) throw new Error(`Select Startup Profile... has no ${pattern}: ${JSON.stringify(items)}`);
    }
}

/** The Exception Settings tab; whether the exception's Break When Thrown is ticked (`set`: tick it first) */
async function exceptionThrown(win, set = false) {
    await runCommand(win, '.NET: Exception Settings');
    const frame = await findFrame(win, /Common Language Runtime Exceptions/, 30);
    if (!frame) return 'no Exception Settings tab';
    await frame.getByLabel('Search', { exact: true }).fill(EXCEPTION);
    const box = frame.getByLabel(`${EXCEPTION}: Break When Thrown`, { exact: true });
    await box.waitFor({ timeout: 10000 });
    if (set && !await box.isChecked()) await box.click();
    const checked = await until(win, () => box.isChecked({ timeout: 1000 }), Boolean, set ? 10 : 3);
    await closeActiveEditor(win);
    return checked;
}

/** The NuGet manager's Browse tab lists packages (its requests go through the request cache) */
async function nugetBrowses(win) {
    const manager = await openNuGetManager(win);
    if (!manager) return 'no NuGet manager';
    const count = await until(win, () => manager.locator('[role=option]').count().catch(() => 0), n => n > 0, 90);
    await closeActiveEditor(win);
    return count;
}

/** The old version's side: install, open, use; returns what the next version must find */
async function useOldVersion(ws, vsix) {
    // Before the install: its CLI can start a log session in the same second as the window (one folder for both)
    const seen = logSessions(ws);
    await installExtension(ws, vsix);
    const version = installedVersion(ws);
    console.log(`      old version ${version} (${vsix})`);
    const { app, win } = await launch(ws, { extensionPath: null });
    const before = { version };
    try {
        const tree = await openSolutionExplorer(win);
        await closeHint(win, tree);
        await settle(win, tree);
        await part(`${version}: use the solution`, async () => {
            await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
            await expandPath(win, tree, ['Shop.Core']);
            await contextMenu(win, tree, 'Shop.Worker', ['Set as Startup Project']);
            const launchJson = join(ws.folder, '.vscode', 'launch.json');
            check(`${version}: Set as Startup Project writes launch.json for Shop.Worker`, await until(win, () => /Shop\.Worker\.dll/.test(read(launchJson))), read(launchJson));

            writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), JSON.stringify([{ Name: PROFILE, Projects: [
                { Path: 'src\\Shop.Web\\Shop.Web.csproj', Action: 'Start' },
                { Path: 'src\\Shop.Worker\\Shop.Worker.csproj', Action: 'StartWithoutDebugging' },
            ] }], null, 2));
            await selectStartup(win, new RegExp(`^${PROFILE}`));
            check(`${version}: the profile writes the Startup compound`, await until(win, () => launchNames(ws).compounds.includes('Startup')), read(launchJson));

            await contextMenu(win, tree, 'Contoso', ['Build']);
            const built = () => ['Shop.Core', 'Shop.Worker'].every(p => {
                const debug = join(ws.folder, 'src', p, 'bin', 'Debug');
                return existsSync(debug) && readdirSync(debug).some(tfm => existsSync(join(debug, tfm, `${p}.dll`)));
            });
            check(`${version}: Build of the solution builds`, await until(win, built, Boolean, 240));

            await runCommand(win, '.NET: Show All Files');
            check(`${version}: Show All Files shows bin`, await until(win, async () => await rowByName(tree, 'bin').count() > 0));
            await contextMenu(win, tree, 'Shop.Api', ['Unload Project']);
            check(`${version}: Shop.Api unloaded`, await until(win, () => rowInfo(tree, 'Shop.Api (unloaded)')));

            await runCommand(win, '.NET: Select Solution Configuration...');
            await pickQuick(win, /^Release/);
            check(`${version}: the configuration is Release`, await until(win, async () => /Release/.test(await configurationButton(tree).innerText({ timeout: 2000 }).catch(() => ''))));
        });
        await part(`${version}: NuGet manager`, async () => {
            const count = await nugetBrowses(win);
            check(`${version}: the NuGet manager's Browse lists packages`, typeof count === 'number' && count > 0, String(count));
        });
        if (newer(version, '1.7.0')) {
            await part(`${version}: Exception Settings`, async () => {
                before.exception = await exceptionThrown(win, true);
                check(`${version}: ${EXCEPTION} breaks when thrown`, before.exception === true, String(before.exception));
            });
        }
        await settle(win, tree);
        before.open = await openRows(tree);
        before.header = await header(win);
    } finally {
        await app.close();
    }
    before.workspaceState = await memento(workspaceDb(ws));
    before.globalState = await memento(join(ws.work, 'profile', 'User', 'globalStorage', 'state.vscdb'));
    before.launchJson = read(join(ws.folder, '.vscode', 'launch.json'));
    before.tasksJson = read(join(ws.folder, '.vscode', 'tasks.json'));
    before.errors = logErrors(ws, seen);
    const cache = join(ws.work, 'profile', 'User', 'globalStorage', EXTENSION, 'nuget-requests');
    before.cacheFiles = existsSync(cache) ? readdirSync(cache).length : 0;
    console.log(`      ${version}: open rows ${JSON.stringify(before.open)}; state keys ${JSON.stringify(Object.keys(before.workspaceState))}; ${before.cacheFiles} cached requests`);
    if (before.errors.length) console.log(`NOTE  ${version} itself logged errors:\n        ${before.errors.join('\n        ')}`);
    return before;
}

/** Opens the solution with the version now installed and checks that nothing of `before` is lost; `act` then uses it */
async function verifyVersion(ws, vsix, before, label, { act = false, force = false } = {}) {
    const seen = logSessions(ws);
    await installExtension(ws, vsix, { force });
    const version = installedVersion(ws);
    check(`${label}: ${version} is installed`, !!version && version !== before.version, `${before.version} -> ${version}`);
    const { app, win } = await launch(ws, { extensionPath: null });
    try {
        const tree = await openSolutionExplorer(win);
        await closeHint(win, tree);
        await part(`${label}: the state`, async () => {
            const open = await until(win, () => openRows(tree), rows => sameSet(rows, before.open), 45);
            check(`${label}: the same rows are open`, sameSet(open, before.open), `${JSON.stringify(before.open)} -> ${JSON.stringify(open)}`);
            check(`${label}: fileNesting off still applies (appsettings.Development.json not nested)`, await until(win, () => rowInfo(tree, 'appsettings.Development.json')));
            check(`${label}: Show All Files is still on (bin)`, await until(win, async () => await rowByName(tree, 'bin').count() > 0));
            check(`${label}: Shop.Api is still unloaded`, await until(win, () => rowInfo(tree, 'Shop.Api (unloaded)')));
            const configuration = await until(win, () => configurationButton(tree).innerText({ timeout: 2000 }).catch(() => ''), text => /Release/.test(text));
            check(`${label}: the configuration is still Release`, /Release/.test(configuration), configuration);
            const title = await until(win, () => header(win), text => text.includes(PROFILE));
            check(`${label}: the startup profile is still active (the view's title names it)`, title.includes(PROFILE), `${before.header} -> ${title}`);
            check(`${label}: launch.json is unchanged`, read(join(ws.folder, '.vscode', 'launch.json')) === before.launchJson, read(join(ws.folder, '.vscode', 'launch.json')));
            check(`${label}: tasks.json is unchanged`, read(join(ws.folder, '.vscode', 'tasks.json')) === before.tasksJson, read(join(ws.folder, '.vscode', 'tasks.json')));
            checkNoDuplicates(label, ws);
        });
        if (before.exception !== undefined) {
            await part(`${label}: Exception Settings`, async () => {
                const thrown = await exceptionThrown(win);
                check(`${label}: ${EXCEPTION} still breaks when thrown`, thrown === true, String(thrown));
            });
        }
        await part(`${label}: NuGet manager`, async () => {
            const count = await nugetBrowses(win);
            check(`${label}: the NuGet manager's Browse lists packages (with the older request cache)`, typeof count === 'number' && count > 0, String(count));
        });
        if (act) {
            await part(`${label}: startup choices`, async () => {
                await selectStartup(win, /^Single: Shop\.Worker/);
                const single = await until(win, () => launchNames(ws), names => !names.compounds.includes('Startup') && names.configurations.includes('Startup'));
                check(`${label}: Single: Shop.Worker writes the single Startup configuration`, !single.compounds.includes('Startup') && /Shop\.Worker\.dll/.test(read(join(ws.folder, '.vscode', 'launch.json'))), read(join(ws.folder, '.vscode', 'launch.json')));
                checkNoDuplicates(`${label}, single`, ws);
                await selectStartup(win, new RegExp(`^${PROFILE}`));
                check(`${label}: the profile again writes the Startup compound`, (await until(win, () => launchNames(ws), names => names.compounds.includes('Startup'))).compounds.includes('Startup'));
                checkNoDuplicates(`${label}, profile again`, ws);
            });
        }
        await settle(win, tree);
    } finally {
        await app.close();
    }
    const state = await memento(workspaceDb(ws));
    // The keys the older version kept: still there; those the steps here did not change: the same values (the open rows as a set)
    const lost = Object.keys(before.workspaceState).filter(key => !(key in state));
    check(`${label}: no workspace state key of ${before.version} is lost`, lost.length === 0, JSON.stringify(lost));
    const changed = Object.keys(before.workspaceState).filter(key => key in state && !['shinobi.tests.durations'].includes(key)
        && !(key === 'solutionTreeExpanded' ? sameSet(state[key], before.workspaceState[key]) : deepEqual(state[key], before.workspaceState[key])));
    check(`${label}: the workspace state keeps its values`, changed.length === 0, changed.map(key => `${key}: ${JSON.stringify(before.workspaceState[key])} -> ${JSON.stringify(state[key])}`).join('; '));
    const global = await memento(join(ws.work, 'profile', 'User', 'globalStorage', 'state.vscdb'));
    const lostGlobal = Object.keys(before.globalState).filter(key => !(key in global));
    check(`${label}: no global state key of ${before.version} is lost`, lostGlobal.length === 0, JSON.stringify(lostGlobal));
    const errors = logErrors(ws, seen).filter(line => !before.errors.some(old => old.replace(/^.*?\[error\]/, '') === line.replace(/^.*?\[error\]/, '')));
    check(`${label}: no error in the extension's log`, errors.length === 0, `\n        ${errors.join('\n        ')}`);
    return { ...before, version, workspaceState: state, globalState: global, launchJson: read(join(ws.folder, '.vscode', 'launch.json')), tasksJson: read(join(ws.folder, '.vscode', 'tasks.json')), errors: [...before.errors, ...errors] };
}

const from = (process.env.PW_UPDATE_FROM ?? 'v1.6.0,v1.7.0').split(',').map(s => s.trim()).filter(Boolean);
const to = newVsix();
const downgrade = process.env.PW_UPDATE_DOWNGRADE ?? from[from.length - 1];

for (const [index, spec] of from.entries()) {
    const old = await vsixOf(spec);
    // The sample without its .vscode launch.json and tasks.json: the old version writes them
    const ws = prepareWorkspace(SETTINGS);
    rmSync(join(ws.folder, '.vscode', 'launch.json'), { force: true });
    rmSync(join(ws.folder, '.vscode', 'tasks.json'), { force: true });
    console.log(`----- ${spec} -> ${to}`);
    const before = await useOldVersion(ws, old);
    const label = `${before.version} -> new`;
    const after = await verifyVersion(ws, to, before, label, { act: true });
    if (index === from.length - 1 && downgrade !== 'none') {
        console.log(`----- back to ${downgrade}`);
        await verifyVersion(ws, await vsixOf(downgrade), after, `new -> ${basename(downgrade)}`, { force: true });
    }
    // The copy and its profile go once the run passed; a failure keeps them for a look
    if (process.exitCode !== 1) rmSync(ws.work, { recursive: true, force: true });
}
