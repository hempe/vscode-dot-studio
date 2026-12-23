// Helpers of the Central Package Management checks (check-cpm-*.mjs): a copy of src/__fixtures__/central-packages/cpm whose packages come
// from a local feed (packages packed with `dotnet pack` into a folder in the check's /tmp copy, served by startFeed), a throwaway HOME,
// and the NuGet manager's controls (the version dropdown, the buttons, the lists).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { prepareFixture, isolateHome, sh, startFeed, findFrame, contextMenu, runCommand, expandPath, launch as launchCode } from './lib.mjs';

/** lib.mjs's launch with the passwords kept in a file (no keyring asked for, also on a desktop without one) */
export const launch = (ws, options = {}) => launchCode(ws, { ...options, args: ['--password-store=basic', ...(options.args ?? [])] });

// The user's package cache, read before isolateHome changes HOME
const realPackages = join(homedir(), '.nuget', 'packages');

/** The versions on the local feed: SourceLink has no newer version (Updates must not list it), the others have */
export const FEED = {
    'Newtonsoft.Json': ['13.0.1', '13.0.2', '13.0.3'],
    Serilog: ['3.1.1', '4.0.0'],
    Polly: ['8.0.0', '8.1.0', '8.2.0'],
    'Microsoft.SourceLink.GitHub': ['8.0.0'],
    'Humanizer.Core': ['2.14.1'],
};

/**
 * Copy of the cpm fixture (with `files` added or replaced, path below the folder -> text) with its own HOME and a nuget.config that has
 * only the local feed (`packages`: id -> versions), restored once. Returns { ws, feed, read, write, pack }: `read`/`write` take a path below
 * the folder, `pack(id, version)` adds a package to the feed. `frameworks`: target frameworks of projects the check writes later (net10.0),
 * besides those of the fixture's projects (with `files`), for the targeting packs on the feed.
 */
export async function prepareCpm({ settings = {}, files = {}, packages = FEED, restore = 'Central.slnx', frameworks = [] } = {}) {
    const ws = prepareFixture('central-packages/cpm', settings, files);
    isolateHome(ws);
    const feedDir = join(ws.work, 'feed');
    const lib = join(ws.work, 'pkg');
    mkdirSync(feedDir, { recursive: true });
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>');
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    // Built once, packed under every id and version (no build servers left running under the throwaway HOME)
    const built = await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    const pack = (id, version) => sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=${version} -o "${feedDir}"`);
    for (const [id, versions] of Object.entries(packages)) for (const version of versions) await pack(id, version);
    // A machine whose SDK lacks a targeting pack of a framework the projects target (Arch's .NET 8 SDK: the ASP.NET Core pack; an SDK 11
    // without the ASP.NET Core 10 pack: NU1102 Microsoft.AspNetCore.App.Ref 10.0.x in Legacy's net8.0;net10.0) restores it as a package:
    // the copies of those majors from the user's cache go on the feed (the CI runners have the packs and need none)
    for (const major of targetedMajors(ws.folder, frameworks)) {
        for (const pack of ['microsoft.aspnetcore.app.ref', 'microsoft.netcore.app.ref']) {
            const dir = join(realPackages, pack);
            if (!existsSync(dir)) continue;
            for (const version of readdirSync(dir).filter(v => v.startsWith(`${major}.`))) {
                const file = join(dir, version, `${pack}.${version}.nupkg`);
                if (existsSync(file)) copyFileSync(file, join(feedDir, `${pack}.${version}.nupkg`));
            }
        }
    }
    const feed = await startFeed(feedDir);
    writeFileSync(join(ws.folder, 'nuget.config'), `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);
    const restored = restore ? await sh(ws, `dotnet restore ${restore} --disable-build-servers`) : '';
    if (restore && /error/i.test(restored) && !/0 Error/.test(restored)) console.log(`restore said:\n${restored}\nbuild said:\n${built}`);
    const read = rel => readFileSync(join(ws.folder, rel), 'utf8');
    const write = (rel, text) => { mkdirSync(join(ws.folder, rel, '..'), { recursive: true }); writeFileSync(join(ws.folder, rel), text); };
    return { ws, feed, read, write, pack };
}

/** The majors of the .NET frameworks (net8.0 -> 8) in the project files below folder (the fixture with `files`) and in `frameworks` */
function targetedMajors(folder, frameworks) {
    const texts = [...frameworks];
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) { if (!['bin', 'obj', 'node_modules'].includes(entry.name)) walk(join(dir, entry.name)); }
            else if (/\.(cs|fs|vb)proj$|\.props$/.test(entry.name)) texts.push(readFileSync(join(dir, entry.name), 'utf8'));
        }
    };
    walk(folder);
    return [...new Set(texts.flatMap(text => [...text.matchAll(/\bnet(\d+)\.\d+\b/g)].map(m => m[1])))];
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Waits until fn() is true (checked twice a second) */
export async function until(win, fn, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) { if (await fn().catch(() => false)) return true; await win.waitForTimeout(500); }
    return false;
}

/** Closes every editor (the manager tabs too: findFrame takes the first frame that matches) */
export async function closeEditors(win) {
    await runCommand(win, 'View: Close All Editors');
    await win.waitForTimeout(800);
}

/** Opens a project's NuGet manager from its context menu; returns the frame */
export async function openProjectManager(win, tree, project) {
    // The solution row opened first (left alone when it is open)
    await expandPath(win, tree, ['Central']);
    await contextMenu(win, tree, project, ['Manage NuGet Packages...']);
    return findFrame(win, /Browse\s+Installed\s+Updates/, 60);
}

/** The manager's text */
export const text = manager => manager.locator('body').innerText();

/** Clicks a tab of the manager and waits for its list (Installed: the top-level packages; Updates: its count; Consolidate: loaded) */
export async function openTab(win, manager, name) {
    await manager.getByRole('tab', { name, exact: true }).click();
    const loaded = {
        Installed: /Top-level packages \(\d+\)/,
        Updates: /Updates \(\d+\)|No updates available/,
        Consolidate: /Consolidate \(\d+\)|No packages need consolidation/,
        Browse: /./,
    }[name];
    // The Consolidate list says "Consolidate (0)" above "Loading consolidation data..." while it loads (run 50159164948 read that)
    await until(win, async () => { const body = await text(manager); return loaded.test(body) && !/Loading consolidation data|Loading installed packages/.test(body); }, 90);
}

/** The row of a package in the shown list (role=option) */
export const packageRow = (manager, id) => manager.locator('[role="option"]').filter({ has: manager.getByText(id, { exact: true }) }).first();

/** Selects a package in the shown list and waits for its details (the version dropdown) */
export async function selectPackage(win, manager, id) {
    const row = packageRow(manager, id);
    await row.waitFor({ timeout: 60000 });
    await row.click();
    await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });
    await win.waitForTimeout(800);
}

/** Picks a version in the details' Version dropdown (vscrui's Dropdown: a button that opens a list of buttons) */
export async function chooseVersion(win, manager, version) {
    const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
    await dropdown.locator('.vscrui-checkbox__trigger').click();
    await win.waitForTimeout(300);
    await dropdown.locator('.vscrui-checkbox__listbox__item').filter({ hasText: new RegExp(`^\\s*${escape(version)}\\s*$`) }).first().click();
    await win.waitForTimeout(300);
}

/** The version the dropdown shows */
export async function shownVersion(manager) {
    return (await manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]').locator('.vscrui-checkbox__trigger').innerText()).trim();
}

/** A button of the manager by its text */
export const button = (manager, name) => manager.getByRole('button', { name, exact: true });

/** Ticks or unticks a project in the details' project list (the solution's manager) */
export async function tickProject(manager, name, on = true) {
    const row = manager.locator('div').filter({ has: manager.getByText(name, { exact: true }) }).filter({ has: manager.getByRole('checkbox') }).last();
    const box = row.getByRole('checkbox').first();
    if (await box.evaluate(e => e.checked) !== on) await box.evaluate(e => e.click());
}

/** The version text of each project in the details' project list: { App: 'v13.0.1', ... } */
export async function projectVersions(manager, names) {
    const out = {};
    for (const name of names) {
        const label = manager.getByText(name, { exact: true }).first();
        out[name] = (await label.locator('xpath=following-sibling::*[1]').innerText().catch(() => '')).trim();
    }
    return out;
}

/**
 * Expands a path of rows where names repeat (Dependencies, Packages of several projects): each name is the first row with that text (or
 * starting with it) below the row of the name before it.
 */
export async function expandAfter(win, tree, names) {
    let from = -1;
    for (const name of names) {
        let index = -1;
        for (let i = 0; i < 60 && index < 0; i++) {
            index = await rowIndex(tree, name, from);
            if (index < 0) await win.waitForTimeout(500);
        }
        if (index < 0) throw new Error(`no row ${name} below row ${from}`);
        const row = tree.locator('.tree-node').nth(index);
        const collapsed = () => row.locator('.expand-icon').first().evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false);
        if (await collapsed()) {
            await row.click();
            await win.waitForTimeout(300);
            if (await collapsed()) await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(800);
        }
        from = index;
    }
}

/** The index of the first row with this text (or starting with it) after row `after` */
export async function rowIndex(tree, name, after = -1) {
    const texts = (await tree.locator('.tree-node').allTextContents()).map(t => t.trim());
    return texts.findIndex((t, at) => at > after && (t === name || t.startsWith(name)));
}

/** The texts of the rows below a row (deeper than it, up to the next row of its depth or less); the row: the first with this text after row `after` */
export async function childrenOf(tree, name, after = -1) {
    const all = await tree.locator('.tree-node').evaluateAll(list => list.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
    const at = all.findIndex((r, i) => i > after && (r.name === name || r.name.startsWith(name)));
    if (at < 0) return [];
    const out = [];
    for (const r of all.slice(at + 1)) { if (r.depth <= all[at].depth) break; out.push(r.name); }
    return out;
}

/** The rows below a project's Dependencies > Packages (texts; the project's path must be open) */
export async function projectPackages(tree, project) {
    const p = await rowIndex(tree, project);
    const d = await rowIndex(tree, 'Dependencies', p);
    return childrenOf(tree, 'Packages', d);
}

/** Searches on the Browse tab (the text, then Enter) */
export async function search(win, manager, query) {
    await openTab(win, manager, 'Browse');
    const box = manager.getByPlaceholder('Search for packages...');
    await box.fill(query);
    await win.waitForTimeout(300);
    await box.press('Enter');
    if (process.env.CPM_DEBUG) console.log(`search box: ${await box.inputValue().catch(e => e.message)}`);
    await until(win, async () => !/Browse \(0\)/.test(await text(manager)), 30);
}

/** lib.mjs's launch arguments that make the extension's log channel keep its debug lines (each evaluation logs its start and end there) */
export const DEBUG_LOG = ['--log=shinobi.dotnet-studio:debug'];

/**
 * The lines of the extension's log channel ("Shinobi .NET Studio", the file VS Code writes below the profile's logs folder): the newest
 * window's file, [] before it exists
 */
export function extensionLog(ws) {
    const found = [];
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name === 'Shinobi .NET Studio.log') found.push(full);
        }
    };
    const logs = join(ws.work, 'profile', 'logs');
    if (existsSync(logs)) walk(logs);
    const newest = found.sort().pop();
    return newest ? readFileSync(newest, 'utf8').split(/\r?\n/).filter(Boolean) : [];
}

/** The lines of the extension's log that start an evaluation ("[ProjectItems] Evaluating <project>") */
export const isEvaluation = line => /\[ProjectItems\] Evaluating /.test(line);

/** Waits until no evaluation runs and the extension's log has had no new line for `ms` (at most `timeout` ms) */
export async function logQuiet(win, ws, ms = 6000, timeout = 120000) {
    let last = extensionLog(ws).length, since = Date.now();
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        await win.waitForTimeout(500);
        const lines = extensionLog(ws);
        const running = lines.filter(isEvaluation).length - lines.filter(l => /\[ProjectItems\] Evaluated /.test(l)).length;
        if (lines.length !== last) { last = lines.length; since = Date.now(); } else if (Date.now() - since >= ms && running <= 0) return true;
    }
    return false;
}
