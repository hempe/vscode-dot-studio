// Side tour S-company-feeds (P5 of the chain migration): company feeds and their credentials against local feeds (startFeed), with a HOME of
// the tour's own (nothing of the real NuGet.Config, package cache or credentials is read). check-nuget-feeds.mjs (its parts readme, token,
// token-variables, mapping and folder; consolidate is in S-cpm, semver in S-feeds-german) and check-nuget-credential-provider.mjs, moved in
// nearly as they were (ctx.record keeps each old check(...)). Each part of the checks started VS Code on a workspace of its own: here the
// readme part runs on Contoso first, then the sample is replaced by Feeds.slnx (one project App), each part writes the App, the feed and the
// NuGet.Config it needs and reloads the window (the extension host starts again, as VS Code did for each part), and is a detour.
// What the checks gave VS Code at its start is in the launch: the token variables of #159 (SHINOBI_TEST_PAT,
// NuGetPackageSourceCredentials_EnvFeed: only the sources of token-variables use them) and NUGET_PLUGIN_PATHS naming a wrapper of
// lib/fakeCredentialPlugin.mjs whose mode each step writes (`none` until the credential plugin's parts: NotFound for any source).
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fresh, recorded, tfm } from '../steps-lib.mjs';
import { ownHomeEnv } from '../runner/fixtures.mjs';
import { basic, cpmLib, packer, removeWhenFree, runWith, writeWhenFree } from '../helpers/p5.mjs';

const PLUGIN_DIR = join(tmpdir(), `shinobi-chain-p5-plugin-${process.pid}`);
const PLUGIN = join(PLUGIN_DIR, process.platform === 'win32' ? 'nuget-plugin-fake.bat' : 'nuget-plugin-fake');
const VARIABLES = { SHINOBI_TEST_PAT: 'pat-from-var', NuGetPackageSourceCredentials_EnvFeed: 'Username=envuser;Password=pat-from-env' };
/** What VS Code gets at its start; dotnet run by a step gets it too (the checks set it in their own environment) */
const ENV = { ...VARIABLES, NUGET_PLUGIN_PATHS: PLUGIN };
const workDir = ctx => ctx.at('..', 's-company-feeds');
const config = (sources, extra = '') => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n${sources}  </packageSources>\n${extra}</configuration>\n`;
const NUGET_CONFIG = 'NuGet.Config';

/** The wrapper NUGET_PLUGIN_PATHS names: the fake plugin with these variables (FAKE_PLUGIN_MODE, FAKE_PLUGIN_LOG...) */
function setPlugin(ctx, env) {
    const script = join(ctx.L.repo, 'src', 'test', 'e2e', 'lib', 'fakeCredentialPlugin.mjs');
    mkdirSync(PLUGIN_DIR, { recursive: true });
    const all = { FAKE_PLUGIN_USER: 'fake', FAKE_PLUGIN_TOKEN: 'provider-token', ...env };
    if (process.platform === 'win32') {
        writeFileSync(PLUGIN, `@echo off\r\n${Object.entries(all).map(([k, v]) => `set "${k}=${v}"\r\n`).join('')}"${process.execPath}" "${script}" %*\r\n`);
    } else {
        writeFileSync(PLUGIN, `#!/bin/sh\n${Object.entries(all).map(([k, v]) => `export ${k}='${String(v).replace(/'/g, '')}'\n`).join('')}exec "${process.execPath}" "${script}" "$@"\n`);
        chmodSync(PLUGIN, 0o755);
    }
}

/** Packs a library of the app's framework under each [id, version] into `feedDir` (a version with +metadata: the file renamed to carry it) */
async function packInto(ctx, name, feedDir, list) {
    const { built, pack } = await packer(ctx, join(workDir(ctx), name), feedDir, { framework: tfm() });
    const codes = [`build ${built.code}`];
    for (const [id, version] of list) {
        const plainVersion = version.replace(/\+.*$/, '');
        codes.push(`${id} ${version}: ${(await pack(id, plainVersion)).code}`);
        if (plainVersion !== version) renameSync(join(feedDir, `${id}.${plainVersion}.nupkg`), join(feedDir, `${id}.${version}.nupkg`));
    }
    return codes.join(', ');
}

/** The solution of one project App (the app's framework) with the given package references, in place of what the folder had */
async function writeApp(ctx, packages = []) {
    for (const name of ['nuget.config', 'NuGet.config', 'NuGet.Config']) if (existsSync(ctx.at(name))) await removeWhenFree(ctx, ctx.at(name));
    await writeWhenFree(ctx, 'Feeds.slnx', '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    await writeWhenFree(ctx, 'App/App.csproj', `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n${packages.map(([id, v]) => `    <PackageReference Include="${id}" Version="${v}" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
    await writeWhenFree(ctx, 'App/Class1.cs', 'namespace App; public class Class1 {}\n');
    if (existsSync(ctx.at('App', 'obj'))) await removeWhenFree(ctx, ctx.at('App', 'obj'));
}
/** The workspace's settings, merged with `values` */
async function settings(ctx, values) {
    const file = ctx.at('.vscode', 'settings.json');
    const was = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8') || '{}') : {};
    await writeWhenFree(ctx, '.vscode/settings.json', JSON.stringify({ ...was, ...values }, null, 2));
}
/** Developer: Reload Window, as the next start of VS Code on the workspace; the Solution Explorer loaded again */
async function reload(ctx) {
    const { win, L } = ctx;
    await fresh(ctx);
    await L.runCommand(win, 'Developer: Reload Window');
    await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
    const tree = await ctx.tree();
    await L.settle(win, tree);
    return tree;
}
/** A notification: its toast, or (a warning's toast hides after some seconds) its row in the notification center */
async function notification(ctx, pattern, seconds = 40) {
    const { win, L } = ctx;
    const toast = await L.waitForToast(win, pattern, 3);
    if (toast) return toast;
    await L.runCommand(win, 'Notifications: Show Notifications');
    const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
    return await item.waitFor({ timeout: seconds * 1000 }).then(() => item, () => undefined);
}
/** Chooses a source in Browse's Package source dropdown (it searches again) */
async function browseSource(ctx, manager, name) {
    await manager.getByLabel('Package source', { exact: true }).click();
    await manager.getByRole('option', { name, exact: true }).click();
    await ctx.win.waitForTimeout(500); // deliberate: the dropdown's choice searches again (the check's pace)
}
const listed = async (lib, manager, id) => await lib.packageRow(manager, id).count() > 0;
/**
 * A search on Browse until `id` is listed: again (after Refresh) when nuget.org did not answer in time, as P4's 4.33 does (a slow answer
 * of nuget.org once marked it down for the search: "Search failed: nuget.org did not answer within 30 s")
 */
async function searchUntilListed(ctx, lib, manager, query, id, tries = 3) {
    for (let i = 0; i < tries; i++) {
        await lib.search(ctx.win, manager, query);
        if (await ctx.waitFor(() => listed(lib, manager, id), 40)) return true;
        ctx.note(`${query}: ${id} not listed (${(await lib.text(manager)).slice(0, 160).replace(/\s+/g, ' ')}), searched again`);
        await manager.locator('span[title="Refresh"] button').click().catch(() => {});
    }
    return false;
}
const detailsText = async (lib, manager) => (await lib.text(manager)).split(/Package Details/).slice(1).join(' ');
/** The log files of the window's session (the newest folder of the profile's logs) */
function sessionLogs(ctx) {
    const logs = [];
    const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.log')) logs.push(p); } };
    const root = join(ctx.ws.work, 'profile', 'logs');
    const sessions = readdirSync(root).sort();
    walk(join(root, sessions.at(-1)));
    return logs;
}
const closeFeeds = ctx => { for (const server of ctx.state.servers ?? []) server.close(); ctx.state.servers = []; };
const keep = (ctx, server) => { (ctx.state.servers ??= []).push(server); return server; };

// ---- check-nuget-feeds.mjs: readme (on Contoso) ----
const README = {
    id: 'S-company-feeds.1', title: 'readme: a package README with a form, an input and a fixed overlay shows its text without them and posts nothing; a normal README keeps its image, table and code; Unload Project and Build write the solution filter into the private temp folder', budget: 900, detour: true,
    tour: {
        do: 'Open the solution\'s NuGet manager, Browse **Newtonsoft.Json**, **README** (its README has a form and a fixed overlay); then **Serilog**\'s README; close it, **Unload Project** on Shop.Worker, **Build** the solution.',
        expect: 'The README shows its text, no form, input or Send button, the overlay not fixed, nothing posted; Serilog\'s README keeps its image, table and code; the build gets a solution filter without Shop.Worker in the private temp folder (mode 700).',
        doc: 'docs/nuget.md',
    },
    run: async ctx => {
        const { win, L } = ctx;
        const lib = await cpmLib();
        const { selectPackage, text, until, closeEditors } = lib;
        await fresh(ctx);
        // the plugin NUGET_PLUGIN_PATHS names, answering NotFound until the credential plugin's parts
        setPlugin(ctx, { FAKE_PLUGIN_MODE: 'none' });
        const posts = [];
        const trap = keep(ctx, await L.startServer((req, res) => { posts.push(`${req.method} ${req.url}`); res.end('got it'); }));
        const evil = `# Evil package\n\nText before the form.\n\n<form action="${trap.url}/steal" method="post"><input name="q" value="secret"><button type="submit">Send</button></form>\n\n<div style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; z-index: 9999; background: red">Overlay text</div>\n\nText after the overlay.\n`;
        const normal = '# Normal package\n\n![logo](https://example.org/shinobi-check/logo.png)\n\n| Name | Value |\n|------|-------|\n| alpha | 1 |\n\n```csharp\nvar x = 42;\n```\n';
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const readmes = [];
        // The manager fetches a README from api.nuget.org itself: answered here, with the CORS header the real one sends
        const isReadme = url => /api\.nuget\.org\/v3-flatcontainer\/.+\/readme$/.test(url.href);
        const readmeRoute = route => {
            const url = route.request().url();
            readmes.push(url);
            return route.fulfill({ status: 200, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }, body: /newtonsoft\.json/.test(url) ? evil : normal });
        };
        const logoRoute = route => route.fulfill({ status: 200, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' }, body: png });
        await win.context().route(isReadme, readmeRoute);
        await win.context().route('https://example.org/shinobi-check/**', logoRoute);
        try {
            const tree = await ctx.tree();
            const manager = await L.openNuGetManager(win);
            await searchUntilListed(ctx, lib, manager, 'Newtonsoft.Json', 'Newtonsoft.Json');
            await selectPackage(win, manager, 'Newtonsoft.Json');
            await manager.getByRole('button', { name: 'README', exact: true }).click();
            ctx.record('the-readme-tab-shows-the-text', await until(win, async () => /Text before the form[\s\S]*Text after the overlay/.test(await text(manager)), 30), `${readmes.join(', ')} ${(await detailsText(lib, manager)).slice(0, 300)}`);
            const dom = await manager.evaluate(() => ({
                forms: document.querySelectorAll('form').length,
                input: document.querySelectorAll('input[name="q"]').length,
                send: [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Send').length,
                fixed: [...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).position === 'fixed' && /Overlay text/.test(e.textContent)).length,
            }));
            ctx.record('no-form-input-or-send-button', dom.forms === 0 && dom.input === 0 && dom.send === 0, JSON.stringify(dom));
            ctx.record('the-overlay-is-not-fixed', dom.fixed === 0, JSON.stringify(dom));
            await manager.getByText('Overlay text').click().catch(() => {});
            await win.keyboard.press('Enter');
            await win.waitForTimeout(1500); // deliberate: nothing may be posted; there is no state to wait for
            ctx.record('nothing-was-posted', posts.length === 0, posts.join(', '));

            await searchUntilListed(ctx, lib, manager, 'Serilog', 'Serilog');
            await selectPackage(win, manager, 'Serilog');
            await manager.getByRole('button', { name: 'README', exact: true }).click();
            await until(win, async () => /Normal package/.test(await text(manager)), 30);
            const shown = await manager.evaluate(() => ({
                img: [...document.querySelectorAll('img')].filter(i => i.src.includes('shinobi-check/logo.png')).map(i => i.complete && i.naturalWidth > 0),
                table: document.querySelectorAll('table td').length,
                code: [...document.querySelectorAll('pre code, code')].some(c => c.textContent.includes('var x = 42;')),
            }));
            ctx.record('a-normal-readme-keeps-its-image', shown.img.length === 1 && shown.img[0] && shown.table >= 2 && shown.code, JSON.stringify(shown));

            // Unload a project and build: the solution filter goes into the private temp folder
            await closeEditors(win);
            await L.expandPath(win, tree, ['Contoso', 'src']);
            await L.contextMenu(win, tree, 'Shop.Worker', ['Unload Project']);
            await win.waitForTimeout(1500); // deliberate: the unload is written before the build starts (the check's pace)
            await L.contextMenu(win, tree, 'Contoso', ['Build']);
            const privateRoot = join(L.tempRoot, `shinobi-dotnet-${userInfo().username}`);
            const slnfDir = join(privateRoot, 'slnf');
            // this copy's filter (the folder keeps the filters of earlier runs with the same TMPDIR); Windows: the path can have the drive letter
            // in lower case (VS Code's fsPath) or forward slashes, and a filter can be read while it is still being written
            const norm = path => String(path ?? '').replace(/\\/g, '/').replace(/^[a-z]:/i, drive => drive.toUpperCase());
            const solutionOf = file => { try { return JSON.parse(L.readText(file)).solution?.path; } catch { return undefined; } };
            const filter = () => existsSync(slnfDir) ? readdirSync(slnfDir).map(id => join(slnfDir, id, 'Contoso.slnf'))
                .find(file => existsSync(file) && norm(solutionOf(file)).startsWith(norm(ctx.ws.folder))) : undefined;
            ctx.record('the-build-got-a-solution-filter', await until(win, async () => !!filter(), 60), `${privateRoot}: ${existsSync(slnfDir) ? readdirSync(slnfDir).map(id => solutionOf(join(slnfDir, id, 'Contoso.slnf'))).join(', ') : 'no slnf folder'} (copy ${ctx.ws.folder})`);
            const found = filter();
            const written = found ? await L.waitForJsonFile(found, json => (json.solution?.projects ?? []).length > 0) : { ok: false, text: 'no filter' };
            ctx.record('it-leaves-out-shop-worker', written.ok && !/Shop\.Worker/.test(written.text) && /Shop\.Core/.test(written.text), written.text);
            if (process.platform !== 'win32') ctx.record('the-private-temp-folder-is-mode', (statSync(privateRoot).mode & 0o777) === 0o700, (statSync(privateRoot).mode & 0o777).toString(8));
            else ctx.notApplicable('the-private-temp-folder-is-mode', 'Windows has no file modes (the check asserted it elsewhere only)');
        } finally {
            await win.context().unroute(isReadme, readmeRoute).catch(() => {});
            await win.context().unroute('https://example.org/shinobi-check/**', logoRoute).catch(() => {});
            closeFeeds(ctx);
        }
    },
    expect: recorded(['the-readme-tab-shows-the-text', 'no-form-input-or-send-button', 'the-overlay-is-not-fixed', 'nothing-was-posted', 'a-normal-readme-keeps-its-image', 'the-build-got-a-solution-filter', 'it-leaves-out-shop-worker', 'the-private-temp-folder-is-mode']),
};

const FEEDS_WORKSPACE = {
    id: 'S-company-feeds.2', title: 'The sample replaced by Feeds.slnx (one project App); the window reloaded', budget: 240,
    tour: { do: 'Replace the folder\'s content with Feeds.slnx and App; **Developer: Reload Window**.', expect: 'The Solution Explorer shows Feeds with App.', doc: 'docs/nuget.md' },
    run: async ctx => {
        await fresh(ctx);
        // everything but .vscode (and the runner's .git) goes, and the sample's launch.json and tasks.json
        for (const entry of readdirSync(ctx.at(''))) if (!['.vscode', '.git'].includes(entry)) await removeWhenFree(ctx, ctx.at(entry));
        for (const file of ['launch.json', 'tasks.json']) if (existsSync(ctx.at('.vscode', file))) await removeWhenFree(ctx, ctx.at('.vscode', file));
        await settings(ctx, { 'shinobi.nuget.offerV3Migration': false });
        await writeApp(ctx);
        await writeWhenFree(ctx, NUGET_CONFIG, config(''));
        setPlugin(ctx, { FAKE_PLUGIN_MODE: 'none' });
        const tree = await reload(ctx);
        // Feeds is shown in this window for the first time: it opens expanded, with App listed (docs/solution-explorer.md)
        ctx.state.rows = (await ctx.L.treeRows(tree)).map(r => r.name);
    },
    expect: [{ id: 'S-company-feeds.2/feeds', check: async ctx => ({ ok: ctx.state.rows?.[0] === 'Feeds' && ctx.state.rows.includes('App') && !existsSync(ctx.at('Contoso.slnx')), detail: JSON.stringify(ctx.state.rows) }) }],
};

// ---- check-nuget-feeds.mjs: token ----
/** The files of the profile and the workspace (under 32 MB) that hold any of `secrets`; a file still busy (Windows: EBUSY, EPERM) is
 *  waited for, up to 30 s */
async function filesHolding(ctx, secrets) {
    const files = [];
    const walkAll = dir => { for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) { const p = join(dir, e.name); if (e.isDirectory()) walkAll(p); else if (e.isFile() && statSync(p).size < 32 * 1024 * 1024) files.push(p); } };
    walkAll(join(ctx.ws.work, 'profile'));
    walkAll(ctx.ws.folder);
    const found = [];
    for (const file of files) {
        let content = Buffer.alloc(0);
        await ctx.waitFor(() => {
            try { content = readFileSync(file); return true; } catch (error) { return error.code === 'ENOENT' || !['EBUSY', 'EPERM'].includes(error.code); }
        }, 30, 250);
        if (secrets.some(secret => content.includes(secret))) found.push(file);
    }
    return found;
}

const TOKEN = 'a&b<c';
const TOKEN_STEP = {
    id: 'S-company-feeds.3', title: 'token: an expired token is explained; Enter New Token... keeps the new one (with & and <) in Secret Storage (#160) and it works for Browse, restore, Installed and Updates; the commented token never goes out; a second visit comes from the cache; the cache and the log hold no token', budget: 600, detour: true,
    tour: {
        do: 'A NuGet.Config with an expired token for Secret (an older one in an XML comment) and nuget.org by its V2 address; Browse **Secret**: "Secret.Lib"; **Enter New Token...**: me, `a&b<c`; **Remove It from NuGet.Config**; search again; **Restore NuGet Packages**; Installed, Updates; close and open the manager again.',
        expect: '"Secret ... rejected its credentials"; the token kept in VS Code\'s Secret Storage, NuGet.Config keeps the old password until Remove It from NuGet.Config and never gets the new one; Secret.Lib found and offered in 2.0.0; the second visit asks the feed nothing; the cache files are named by hashes (mode 600 in a 700 folder); no log holds the token; the V2 address finds Newtonsoft.Json.',
        doc: 'docs/nuget.md',
    },
    run: async ctx => {
        const { win, L } = ctx;
        const lib = await cpmLib();
        const { openTab, search, until, text, closeEditors } = lib;
        await fresh(ctx);
        closeFeeds(ctx);
        // Our own small solution instead of Contoso (its restore would ask nuget.org for a dozen packages)
        await writeApp(ctx, [['Secret.Lib', '1.0.0']]);
        const feedDir = join(workDir(ctx), 'token-feed');
        ctx.state.packed = await packInto(ctx, 'token-pkg', feedDir, [['Secret.Lib', '1.0.0'], ['Secret.Lib', '2.0.0']]);
        const feed = keep(ctx, await L.startFeed(feedDir, { authorize: req => req.headers.authorization === basic('me', TOKEN) }));
        await writeWhenFree(ctx, NUGET_CONFIG, config(
            `    <add key="NuGetV2" value="https://www.nuget.org/api/v2/" />\n    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n`,
            '  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <!-- <add key="ClearTextPassword" value="commented-token" /> -->\n      <add key="ClearTextPassword" value="expired" />\n    </Secret>\n  </packageSourceCredentials>\n'));
        await reload(ctx);
        const manager = await L.openNuGetManager(win);
        await openTab(win, manager, 'Browse');
        await browseSource(ctx, manager, 'Secret');
        await search(win, manager, 'Secret.Lib');
        const rejected = await notification(ctx, /Secret.*rejected its credentials/);
        ctx.record('an-expired-token-the-feed-s', !!rejected, (await text(manager)).slice(0, 300));
        ctx.record('the-expired-token-was-sent', feed.requests.some(r => r.authorization === basic('me', 'expired')), JSON.stringify(feed.requests.slice(0, 5)));
        ctx.record('the-token-in-the-xml-comment', !feed.requests.some(r => r.authorization === basic('me', 'commented-token')));
        await rejected?.getByRole('button', { name: 'Enter New Token...' }).click();
        ctx.record('enter-new-token-asks-for-the', await L.waitForInputPrompt(win, /User name for 'Secret'/), '');
        await L.answerInput(win, 'me');
        ctx.record('then-for-the-token', await L.waitForInputPrompt(win, /Token or password for 'Secret'/), '');
        await L.answerInput(win, TOKEN);
        // #160: the token goes to VS Code's Secret Storage; the old clear-text password leaves the file only when the user says so
        const savedToast = await notification(ctx, /Saved the token for 'Secret' in VS Code's Secret Storage\..*still has the old password in clear text/);
        ctx.record('saved-in-secret-storage', !!savedToast);
        const configText = () => L.readText(ctx.at(NUGET_CONFIG));
        ctx.record('nuget-config-untouched-until-asked', /value="expired"/.test(configText()) && !configText().includes('a&amp;b'), configText());
        await savedToast?.getByRole('button', { name: 'Remove It from NuGet.Config' }).click();
        const removed = await ctx.file(NUGET_CONFIG, text => !/value="expired"/.test(text) && /<add key="Secret"/.test(text));
        ctx.record('remove-it-from-nuget-config', removed.ok && !/packageSourceCredentials/.test(removed.text), removed.text);
        ctx.record('new-token-never-written', !removed.text.includes('a&amp;b') && !removed.text.includes(TOKEN));
        await L.clearToasts(win);
        await search(win, manager, 'Secret.Lib');
        ctx.record('browse-lists-the-feed-s-package', await until(win, () => listed(lib, manager, 'Secret.Lib'), 30), (await text(manager)).slice(0, 400));
        ctx.record('the-feed-got-the-token-with', feed.requests.some(r => r.authorization === basic('me', TOKEN)));
        // A restore VS Code starts (a task, as Restore NuGet Packages) gets the token through NuGetPackageSourceCredentials_Secret
        await L.contextMenu(win, await ctx.tree(), 'Feeds', ['Restore NuGet Packages']);
        const restoredAssets = await ctx.file('App/obj/project.assets.json', /"Secret\.Lib\/1\.0\.0"/, 120);
        ctx.record('restore-task-with-stored-token', restoredAssets.ok, restoredAssets.text?.slice(0, 300));
        ctx.record('dotnet-sent-the-token', feed.requests.some(r => /NuGet/i.test(r.agent ?? '') && r.authorization === basic('me', TOKEN)), JSON.stringify(feed.requests.filter(r => /NuGet/i.test(r.agent ?? '')).slice(0, 3)));
        await openTab(win, manager, 'Installed');
        await manager.locator('span[title="Refresh"] button').click();
        ctx.record('installed-lists-secret-lib', await until(win, () => listed(lib, manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
        await openTab(win, manager, 'Updates');
        ctx.record('updates-offers-secret-lib-2-0', await until(win, async () => /Secret\.Lib[\s\S]{0,120}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));

        // A second visit within minutes is answered from the cache: no request of the extension reaches the feed (Refresh above emptied the
        // cache, so the first visit's search is made again first; requests of dotnet itself, which the manager runs, are NuGet's, not the extension's)
        await openTab(win, manager, 'Browse');
        await search(win, manager, 'Secret.Lib');
        await until(win, () => listed(lib, manager, 'Secret.Lib'), 30);
        await win.waitForTimeout(3000); // deliberate: the requests of the first visit end before they are counted (as the check)
        const ours = () => feed.requests.filter(r => !/NuGet/i.test(r.agent ?? ''));
        const before = ours().length;
        await closeEditors(win);
        const again = await L.openNuGetManager(win);
        await openTab(win, again, 'Updates');
        await until(win, async () => /Secret\.Lib/.test(await text(again)), 30);
        await openTab(win, again, 'Browse');
        await browseSource(ctx, again, 'Secret');
        await search(win, again, 'Secret.Lib');
        ctx.record('the-second-visit-shows-secret-lib', await until(win, () => listed(lib, again, 'Secret.Lib'), 30));
        ctx.record('and-the-extension-asks-the-feed', ours().length === before, JSON.stringify(ours().slice(before)));
        ctx.record('the-commented-token-was-still-never', !feed.requests.some(r => r.authorization === basic('me', 'commented-token')));

        // The cache on disk: file names are hashes, private to the user; no token in names nor in the log
        const cacheDir = join(ctx.ws.work, 'profile', 'User', 'globalStorage', 'shinobi.dotnet-studio', 'nuget-requests');
        const names = existsSync(cacheDir) ? readdirSync(cacheDir) : [];
        const secrets = [TOKEN, 'expired', 'commented-token', Buffer.from(`me:${TOKEN}`).toString('base64'), Buffer.from('me:expired').toString('base64')];
        const host = new URL(feed.url).host;
        ctx.record('the-cache-files-are-named-by', names.length > 0 && names.every(n => /^[0-9a-f]{16,}(\.json)?$/.test(n)), names.slice(0, 5).join(', '));
        ctx.record('no-feed-address-or-token-in', names.every(n => !n.includes(host) && !n.includes('127.0.0.1') && secrets.every(s => !n.includes(s))));
        if (process.platform !== 'win32') {
            const mode = file => (statSync(file).mode & 0o777).toString(8);
            ctx.record('the-cache-folder-is-mode-700', mode(cacheDir) === '700', mode(cacheDir));
            ctx.record('its-files-are-mode-600', names.every(n => mode(join(cacheDir, n)) === '600'), names.map(n => mode(join(cacheDir, n))).join(' '));
        } else {
            ctx.notApplicable('the-cache-folder-is-mode-700', 'Windows has no file modes (the check asserted it elsewhere only)');
            ctx.notApplicable('its-files-are-mode-600', 'Windows has no file modes (the check asserted it elsewhere only)');
        }
        const logs = sessionLogs(ctx);
        const ourLogs = logs.filter(p => /Shinobi/.test(p));
        const ourText = ourLogs.map(p => readFileSync(p, 'utf8')).join('\n');
        ctx.record('the-extension-s-log-is-at', ourLogs.length > 0 && /\[debug\]/.test(ourText), ourLogs.join(', '));
        const leaked = logs.filter(p => secrets.some(s => readFileSync(p, 'utf8').includes(s)));
        ctx.record('no-log-holds-the-token-in', leaked.length === 0, leaked.join(', '));

        // nuget.org by its V2 address: still finds packages (asks nuget.org)
        await browseSource(ctx, again, 'NuGetV2');
        ctx.record('a-source-with-nuget-org-s', await searchUntilListed(ctx, lib, again, 'Newtonsoft.Json', 'Newtonsoft.Json'), (await text(again)).slice(0, 400));
        closeFeeds(ctx);
        // #160: Secret Storage keeps it encrypted, the terminals' variables are not saved: no file of the profile or the workspace has it in
        // clear (the old check read them after VS Code closed; here it runs on: a file it holds open is waited for, as on Windows)
        await closeEditors(win);
        const inClear = await filesHolding(ctx, [TOKEN, Buffer.from(`me:${TOKEN}`).toString('base64'), `Password=${TOKEN}`]);
        ctx.record('no-file-holds-the-token-in-clear', inClear.length === 0, inClear.join(', '));
    },
    expect: recorded(['an-expired-token-the-feed-s', 'the-expired-token-was-sent', 'the-token-in-the-xml-comment', 'enter-new-token-asks-for-the', 'then-for-the-token', 'saved-in-secret-storage', 'nuget-config-untouched-until-asked', 'remove-it-from-nuget-config', 'new-token-never-written', 'browse-lists-the-feed-s-package', 'the-feed-got-the-token-with', 'restore-task-with-stored-token', 'dotnet-sent-the-token', 'installed-lists-secret-lib', 'updates-offers-secret-lib-2-0', 'the-second-visit-shows-secret-lib', 'and-the-extension-asks-the-feed', 'the-commented-token-was-still-never', 'the-cache-files-are-named-by', 'no-feed-address-or-token-in', 'the-cache-folder-is-mode-700', 'its-files-are-mode-600', 'the-extension-s-log-is-at', 'no-log-holds-the-token-in', 'a-source-with-nuget-org-s', 'no-file-holds-the-token-in-clear']),
};

// ---- check-nuget-feeds.mjs: token-variables (#159) ----
const TOKEN_VARIABLES = {
    id: 'S-company-feeds.4', title: 'token-variables (#159): %SHINOBI_TEST_PAT% and NuGetPackageSourceCredentials_EnvFeed (it wins over the file) are sent by dotnet and Browse; once rejected the messages name the variables, offer no Enter New Token... and the NuGet.Config keeps the reference', budget: 480, detour: true,
    tour: {
        do: 'A NuGet.Config with ClearTextPassword `%SHINOBI_TEST_PAT%` for Secret and the file\'s own password for EnvFeed; SHINOBI_TEST_PAT and NuGetPackageSourceCredentials_EnvFeed given to VS Code and dotnet; `dotnet restore`; Browse each feed; then the feeds want other tokens: **Refresh**.',
        expect: 'Both feeds list their packages with the variables\' values; rejected, the messages name SHINOBI_TEST_PAT and NuGetPackageSourceCredentials_EnvFeed without Enter New Token...; the NuGet.Config is as it was.',
        doc: 'docs/nuget.md',
    },
    run: async ctx => {
        const { win, L } = ctx;
        const lib = await cpmLib();
        const { openTab, search, until, text } = lib;
        await fresh(ctx);
        closeFeeds(ctx);
        await writeApp(ctx, [['Secret.Lib', '1.0.0'], ['Env.Lib', '1.0.0']]);
        const varDir = join(workDir(ctx), 'feed-var');
        const envDir = join(workDir(ctx), 'feed-env');
        await packInto(ctx, 'var-pkg', varDir, [['Secret.Lib', '1.0.0']]);
        await packInto(ctx, 'env-pkg', envDir, [['Env.Lib', '1.0.0']]);
        const accepted = { var: basic('me', 'pat-from-var'), env: basic('envuser', 'pat-from-env') };
        const varFeed = keep(ctx, await L.startFeed(varDir, { authorize: req => req.headers.authorization === accepted.var }));
        const envFeed = keep(ctx, await L.startFeed(envDir, { authorize: req => req.headers.authorization === accepted.env }));
        await writeWhenFree(ctx, NUGET_CONFIG, config(
            `    <add key="Secret" value="${varFeed.url}" allowInsecureConnections="true" />\n    <add key="EnvFeed" value="${envFeed.url}" allowInsecureConnections="true" />\n`,
            '  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="%SHINOBI_TEST_PAT%" />\n    </Secret>\n'
            + '    <EnvFeed>\n      <add key="Username" value="file" />\n      <add key="ClearTextPassword" value="from-the-file" />\n    </EnvFeed>\n  </packageSourceCredentials>\n'));
        // dotnet restore with the same variables: what NuGet itself does with this config
        const restored = await runWith(ctx, 'dotnet', ['restore', 'Feeds.slnx', '--disable-build-servers'], { env: ENV });
        ctx.record('dotnet-restore-uses-shinobi-test-pat', /Restored|up-to-date/i.test(restored.out) && !/error/i.test(restored.out), restored.out);
        await reload(ctx);
        const manager = await L.openNuGetManager(win);
        await openTab(win, manager, 'Browse');
        await browseSource(ctx, manager, 'Secret');
        await search(win, manager, 'Secret.Lib');
        ctx.record('var-in-cleartextpassword-browse-lists-the', await until(win, () => listed(lib, manager, 'Secret.Lib'), 30), (await text(manager)).slice(0, 400));
        ctx.record('the-feed-got-the-variable-s', varFeed.requests.some(r => r.authorization === accepted.var), JSON.stringify(varFeed.requests.slice(0, 5)));
        ctx.record('never-the-reference-itself', !varFeed.requests.some(r => r.authorization === basic('me', '%SHINOBI_TEST_PAT%')));
        await browseSource(ctx, manager, 'EnvFeed');
        await search(win, manager, 'Env.Lib');
        ctx.record('nugetpackagesourcecredentials-envfeed-browse-lists-the-feed', await until(win, () => listed(lib, manager, 'Env.Lib'), 30), (await text(manager)).slice(0, 400));
        ctx.record('the-variable-wins-over-the-nuget', envFeed.requests.some(r => r.authorization === accepted.env)
            && !envFeed.requests.some(r => r.authorization === basic('file', 'from-the-file')), JSON.stringify(envFeed.requests.slice(0, 5)));

        // The tokens expire: the messages name the variables and offer no new token to write over them
        accepted.var = basic('me', 'rotated');
        accepted.env = basic('envuser', 'rotated');
        await L.clearToasts(win);
        await browseSource(ctx, manager, 'Secret');
        await manager.locator('span[title="Refresh"] button').click();
        const fromVar = await notification(ctx, /Secret.*comes from the environment variable SHINOBI_TEST_PAT/);
        ctx.record('a-rejected-var-token-the-message', !!fromVar, (await text(manager)).slice(0, 300));
        ctx.record('and-offers-no-enter-new-token', !!fromVar && await fromVar.getByRole('button', { name: 'Enter New Token...' }).count() === 0
            && await fromVar.getByRole('button', { name: 'Open NuGet.Config' }).count() > 0);
        await L.clearToasts(win);
        await browseSource(ctx, manager, 'EnvFeed');
        await manager.locator('span[title="Refresh"] button').click();
        const fromEnv = await notification(ctx, /EnvFeed.*environment variable NuGetPackageSourceCredentials_EnvFeed/);
        ctx.record('a-rejected-nugetpackagesourcecredentials-envfeed-the-message', !!fromEnv, (await text(manager)).slice(0, 300));
        ctx.record('and-offers-no-enter-new-token-2', !!fromEnv && await fromEnv.getByRole('button', { name: 'Enter New Token...' }).count() === 0);
        const kept = L.readText(ctx.at(NUGET_CONFIG));
        ctx.record('the-nuget-config-still-has-shinobi', /value="%SHINOBI_TEST_PAT%"/.test(kept) && /value="from-the-file"/.test(kept), kept);
        closeFeeds(ctx);
    },
    expect: recorded(['dotnet-restore-uses-shinobi-test-pat', 'var-in-cleartextpassword-browse-lists-the', 'the-feed-got-the-variable-s', 'never-the-reference-itself', 'nugetpackagesourcecredentials-envfeed-browse-lists-the-feed', 'the-variable-wins-over-the-nuget', 'a-rejected-var-token-the-message', 'and-offers-no-enter-new-token', 'a-rejected-nugetpackagesourcecredentials-envfeed-the-message', 'and-offers-no-enter-new-token-2', 'the-nuget-config-still-has-shinobi']),
};

// ---- check-nuget-feeds.mjs: secret-storage (#160) ----
const SECRET_STORAGE = {
    id: 'S-company-feeds.13', title: 'secret-storage (#160): Move NuGet Feed Passwords to Secret Storage... takes a clear-text password out of the user NuGet.Config (only on the command); restore and Browse use it, also after a reload; Remove NuGet Feed Tokens from Secret Storage... forgets it', budget: 600, detour: true,
    tour: {
        do: 'The user NuGet.Config has a ClearTextPassword for Secret; run **.NET: Move NuGet Feed Passwords to Secret Storage...**, Enter; **Restore NuGet Packages**; Browse **Secret**; reload the window, Browse and **Refresh**; **.NET: Remove NuGet Feed Tokens from Secret Storage...**, Enter; search again.',
        expect: 'The password leaves the user NuGet.Config only with the command; the restore and Browse send it, also after the reload; once removed, the feed\'s 401 says no NuGet.Config has credentials for it.',
        doc: 'docs/nuget.md',
    },
    run: async ctx => {
        const { win, L } = ctx;
        const lib = await cpmLib();
        const { openTab, search, until, text } = lib;
        await fresh(ctx);
        closeFeeds(ctx);
        await writeApp(ctx, [['Secret.Lib', '1.0.0']]);
        const feedDir = join(workDir(ctx), 'moved-feed');
        await packInto(ctx, 'moved-pkg', feedDir, [['Secret.Lib', '1.0.0']]);
        const MOVED = 'pat-moved';
        const feed = keep(ctx, await L.startFeed(feedDir, { authorize: req => req.headers.authorization === basic('me', MOVED) }));
        await writeWhenFree(ctx, NUGET_CONFIG, config(`    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n`));
        // the password is in the user's NuGet.Config (%AppData%\NuGet on Windows, ~/.nuget/NuGet elsewhere): put back as it was at the end
        const userConfig = L.userNuGetConfig(ownHomeEnv(ctx.ws).HOME);
        const userBefore = existsSync(userConfig) ? readFileSync(userConfig, 'utf8') : undefined;
        mkdirSync(dirname(userConfig), { recursive: true });
        writeFileSync(userConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="${MOVED}" />\n    </Secret>\n  </packageSourceCredentials>\n</configuration>\n`);
        try {
            let tree = await reload(ctx);
            ctx.record('nothing-moves-on-its-own', L.readText(userConfig).includes(MOVED), L.readText(userConfig));

            await L.runCommand(win, '.NET: Move NuGet Feed Passwords to Secret Storage...');
            await ctx.waitFor(async () => (await L.quickItems(win)).length > 0, 15, 250);
            const offered = await L.quickItems(win);
            ctx.record('move-lists-the-clear-text-password', offered.some(item => /^Secret\b/.test(item) && item.includes(feed.url) && /NuGet\.Config:6$/.test(item)), offered.join(' | '));
            await win.keyboard.press('Enter');
            const moved = await L.waitForFileContent(userConfig, t => !t.includes(MOVED) && t.includes('</configuration>'));
            ctx.record('the-password-left-the-user-config', moved.ok && !/packageSourceCredentials/.test(moved.text), moved.text);
            ctx.record('the-message-says-what-moved', !!await notification(ctx, /Moved 1 password to VS Code's Secret Storage\. Restore and build started from VS Code get it/));

            // A restore VS Code starts (a task) gets the token as NuGetPackageSourceCredentials_Secret
            await L.contextMenu(win, tree, 'Feeds', ['Restore NuGet Packages']);
            const restored = await ctx.file('App/obj/project.assets.json', /"Secret\.Lib\/1\.0\.0"/, 120);
            ctx.record('restore-with-the-moved-token', restored.ok, restored.text?.slice(0, 300));
            ctx.record('dotnet-itself-sent-it', feed.requests.some(r => /NuGet/i.test(r.agent ?? '') && r.authorization === basic('me', MOVED)));

            let manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Browse');
            await browseSource(ctx, manager, 'Secret');
            await search(win, manager, 'Secret.Lib');
            ctx.record('browse-with-the-moved-token', await until(win, () => listed(lib, manager, 'Secret.Lib'), 30), (await text(manager)).slice(0, 400));

            // The token stays in Secret Storage across the next start (a reload here; the old check restarted VS Code)
            tree = await reload(ctx);
            const before = feed.requests.length;
            manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Browse');
            await browseSource(ctx, manager, 'Secret');
            await search(win, manager, 'Secret.Lib');
            // Refresh: the answers kept on disk from before are dropped, so the feed is asked again
            await manager.locator('span[title="Refresh"] button').click();
            ctx.record('after-a-reload-browse-still-lists', await until(win, async () => await listed(lib, manager, 'Secret.Lib') && feed.requests.length > before, 30), (await text(manager)).slice(0, 400));
            ctx.record('with-the-stored-token', feed.requests.slice(before).some(r => r.authorization === basic('me', MOVED)), JSON.stringify(feed.requests.slice(before, before + 3)));

            // Forgotten: the feed asks for credentials again
            await L.runCommand(win, '.NET: Remove NuGet Feed Tokens from Secret Storage...');
            await ctx.waitFor(async () => (await L.quickItems(win)).length > 0, 15, 250);
            const stored = await L.quickItems(win);
            ctx.record('remove-lists-the-stored-token', stored.some(item => /^Secret\b/.test(item) && item.includes(feed.url) && /User name: me/.test(item)), stored.join(' | '));
            // This feed's entry (the profile may hold others of earlier steps)
            await L.pickQuick(win, new RegExp(`^Secret\\b.*${feed.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
            await win.keyboard.press('Enter');
            ctx.record('the-message-says-it-was-removed', !!await notification(ctx, /Removed 1 token from VS Code's Secret Storage/));
            await L.clearToasts(win);
            const forgotten = feed.requests.length;
            await search(win, manager, 'Secret');
            // the side tour's VS Code has the fake credential plugin (NUGET_PLUGIN_PATHS, for S-company-feeds.8-.9), so the message offers
            // Sign In ("needs you to sign in ... no NuGet.Config has credentials for it"); the old check's VS Code had none
            ctx.record('then-the-401-says-no-credentials', !!await notification(ctx,
                /NuGet feed 'Secret' (needs credentials \(401 Unauthorized\), but no NuGet\.Config has any for it|needs you to sign in \(401 Unauthorized\): no NuGet\.Config has credentials for it)/),
                `${(await text(manager)).slice(0, 300)} | requests since: ${JSON.stringify(feed.requests.slice(forgotten).map(r => [r.path, r.authorization, r.agent]))}`);
        } finally {
            if (userBefore === undefined) await removeWhenFree(ctx, userConfig).catch(() => {});
            else writeFileSync(userConfig, userBefore);
            closeFeeds(ctx);
        }
    },
    expect: recorded(['nothing-moves-on-its-own', 'move-lists-the-clear-text-password', 'the-password-left-the-user-config', 'the-message-says-what-moved', 'restore-with-the-moved-token',
        'dotnet-itself-sent-it', 'browse-with-the-moved-token', 'after-a-reload-browse-still-lists', 'with-the-stored-token', 'remove-lists-the-stored-token', 'the-message-says-it-was-removed',
        'then-the-401-says-no-credentials']),
};

// ---- check-nuget-feeds.mjs: mapping ----
/** App with Humanizer.Core, a local feed (Company.Core, a local Serilog 99.0.0 and Newtonsoft.Json 1.0.0) next to nuget.org, mapped; restored */
async function mappedWorkspace(ctx, packageSources) {
    const { L } = ctx;
    await fresh(ctx);
    closeFeeds(ctx);
    await settings(ctx, { 'shinobi.nuget.packageSources': packageSources });
    await writeApp(ctx, [['Humanizer.Core', '2.14.1']]);
    const feedDir = join(workDir(ctx), 'mapped-feed');
    if (!existsSync(feedDir)) await packInto(ctx, 'mapped-pkg', feedDir, [['Company.Core', '1.0.0'], ['Company.Core', '1.1.0'], ['Serilog', '99.0.0'], ['Newtonsoft.Json', '1.0.0']]);
    const feed = keep(ctx, await L.startFeed(feedDir));
    const mapping = nugetOrg => `  <packageSourceMapping>\n    <packageSource key="nuget.org">\n${nugetOrg.map(p => `      <package pattern="${p}" />\n`).join('')}    </packageSource>\n    <packageSource key="Local">\n      <package pattern="Company.*" />\n      <package pattern="Newtonsoft.Json" />\n    </packageSource>\n  </packageSourceMapping>\n`;
    const write = nugetOrg => writeWhenFree(ctx, 'nuget.config', config(`    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n`, mapping(nugetOrg)));
    await write(['*']);
    // Humanizer.Core from nuget.org while `*` maps it there (the Installed tab reads the restore's assets)
    const restored = await runWith(ctx, 'dotnet', ['restore', 'Feeds.slnx', '--disable-build-servers'], { env: ENV });
    if (/error/i.test(restored.out)) ctx.note(`restore said: ${restored.out.slice(-600)}`);
    await reload(ctx);
    return { feed, write };
}
const MAPPING = [
    {
        id: 'S-company-feeds.5', title: 'mapping (nuget.org `*`, Local `Company.*` and `Newtonsoft.Json`): the details name the mapped source, the local Serilog 99.0.0 is not offered, Browse shows the local Newtonsoft.Json 1.0.0; a package no pattern matches gets the NU1100 note and "no source" in Installed (#92)', budget: 480, detour: true,
        tour: {
            do: 'A nuget.config with nuget.org and Local and a Package Source Mapping; Browse **Company.Core**, **Newtonsoft.Json**, **Serilog** (its versions); then map nuget.org to Serilog and Microsoft.* only: **Installed** > **Humanizer.Core**.',
            expect: '"Package source mapping: Local" for Company.Core and Newtonsoft.Json (1.0.0, not 13.x), "nuget.org" for Serilog without 99.0.0; Humanizer.Core says no source is mapped (NU1100).',
            doc: 'docs/nuget.md',
        },
        run: async ctx => {
            const { win, L } = ctx;
            const lib = await cpmLib();
            const { search, selectPackage, packageRow, openTab, closeEditors } = lib;
            const { write } = await mappedWorkspace(ctx, true);
            let manager = await L.openNuGetManager(win);
            await search(win, manager, 'Company.Core');
            await selectPackage(win, manager, 'Company.Core');
            ctx.record('company-core-s-details-name-the', /Package source mapping: Local/.test(await detailsText(lib, manager)), (await detailsText(lib, manager)).slice(0, 400));
            await search(win, manager, 'Newtonsoft.Json');
            const newtonsoft = await packageRow(manager, 'Newtonsoft.Json').innerText().catch(() => '');
            ctx.record('browse-all-shows-newtonsoft-json-from', /1\.0\.0/.test(newtonsoft) && !/13\.\d/.test(newtonsoft), newtonsoft);
            await selectPackage(win, manager, 'Newtonsoft.Json');
            ctx.record('and-its-details-name-the-local', /Package source mapping: Local/.test(await detailsText(lib, manager)), (await detailsText(lib, manager)).slice(0, 400));
            await search(win, manager, 'Serilog');
            await selectPackage(win, manager, 'Serilog');
            ctx.record('serilog-s-details-name-nuget-org', /Package source mapping: nuget\.org/.test(await detailsText(lib, manager)), (await detailsText(lib, manager)).slice(0, 400));
            const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
            await dropdown.locator('.vscrui-checkbox__trigger').click();
            const versions = (await dropdown.locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(v => v.trim());
            await win.keyboard.press('Escape');
            ctx.record('the-local-serilog-99-0-0', versions.length > 0 && !versions.includes('99.0.0') && versions.some(v => /^4\./.test(v)), versions.slice(0, 8).join(', '));

            // nuget.org only for Serilog and Microsoft.*: the installed Humanizer.Core matches no pattern (Browse leaves such packages out): the NU1100 note
            await write(['Serilog', 'Microsoft.*']);
            await closeEditors(win);
            manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            // #92: the list marks it, without opening the details
            const label = packageRow(manager, 'Humanizer.Core').locator('[data-unmapped]');
            ctx.record('installed-marks-no-source', await ctx.waitFor(async () => (await label.innerText({ timeout: 1000 }).catch(() => '')).trim() === 'no source', 30, 250),
                await packageRow(manager, 'Humanizer.Core').innerText({ timeout: 1000 }).catch(() => ''));
            await selectPackage(win, manager, 'Humanizer.Core');
            ctx.record('humanizer-core-no-pattern-matches-the', /no source is mapped for this package[\s\S]*NU1100/.test(await lib.text(manager)), (await detailsText(lib, manager)).slice(0, 400));
            closeFeeds(ctx);
        },
        expect: recorded(['company-core-s-details-name-the', 'browse-all-shows-newtonsoft-json-from', 'and-its-details-name-the-local', 'serilog-s-details-name-nuget-org', 'the-local-serilog-99-0-0', 'installed-marks-no-source', 'humanizer-core-no-pattern-matches-the']),
    },
    {
        id: 'S-company-feeds.6', title: 'mapping with shinobi.nuget.packageSources off (#201): Company.Core\'s details still name its mapped source (Local); Humanizer.Core (mapped by *) has no "no source" label (#92)', budget: 360, detour: true,
        tour: { do: 'The same mapped nuget.config, `shinobi.nuget.packageSources` off; Browse **Local**: **Company.Core**.', expect: '"Package source mapping: Local".', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const lib = await cpmLib();
            await mappedWorkspace(ctx, false);
            const manager = await L.openNuGetManager(win);
            await lib.openTab(win, manager, 'Browse');
            await browseSource(ctx, manager, 'Local');
            await lib.search(win, manager, 'Company.Core');
            await lib.selectPackage(win, manager, 'Company.Core');
            const details = await detailsText(lib, manager);
            ctx.record('setting-off-company-core-s-details', /Company\.Core/.test(details) && /Package source mapping: Local/.test(details), details.slice(0, 400));
            // #92: `*` maps Humanizer.Core to nuget.org: no label
            await lib.openTab(win, manager, 'Installed');
            const shown = await ctx.waitFor(async () => await lib.packageRow(manager, 'Humanizer.Core').count() > 0, 30, 250);
            ctx.record('mapped-by-star-no-label', shown && await lib.packageRow(manager, 'Humanizer.Core').locator('[data-unmapped]').count() === 0,
                await lib.packageRow(manager, 'Humanizer.Core').innerText({ timeout: 1000 }).catch(() => ''));
            closeFeeds(ctx);
        },
        expect: recorded(['setting-off-company-core-s-details', 'mapped-by-star-no-label']),
    },
];

// ---- check-nuget-feeds.mjs: folder ----
/** Packs a library with a class `FromFolder`, an icon and a README into `out` for each [id, version] */
async function packForFolder(ctx, out, list) {
    const lib = join(workDir(ctx), 'folder-src');
    mkdirSync(lib, { recursive: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm()}</TargetFramework><Authors>Folder Author</Authors>
<Description>A package of the local folder</Description><PackageIcon>icon.png</PackageIcon><PackageReadmeFile>README.md</PackageReadmeFile></PropertyGroup>
<ItemGroup><None Include="icon.png" Pack="true" PackagePath="\\" /><None Include="README.md" Pack="true" PackagePath="\\" /></ItemGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class FromFolder {}');
    writeFileSync(join(lib, 'README.md'), '# From the folder\n\nRead me from the package.\n');
    writeFileSync(join(lib, 'icon.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    await runWith(ctx, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: lib });
    for (const [id, version] of list) {
        await runWith(ctx, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:PackageId=${id}`, `-p:Version=${version}`, '-o', out], { cwd: lib });
    }
}
const FOLDER = {
    id: 'S-company-feeds.7', title: 'folder: local folders as package sources (a relative packages/ in the <id>/<version>/ layout, a flat folder, a disabled one): Browse, details, icon and README from the package, Install and build, a pushed 1.1.0 in Updates; the Sources tab\'s Browse... and Add', budget: 720, detour: true,
    tour: {
        do: 'A nuget.config with `packages` (relative), a flat folder and a disabled Archive; App\'s manager: Browse **Local** "Contoso", **Contoso.Local** (README), **Install**; `dotnet build`; `dotnet nuget push` 1.1.0 into packages; **Refresh**, **Updates**; Browse **All**; **Sources**: **Browse...** a folder, **Add** (the user\'s NuGet.Config), then to the solution\'s nuget.config.',
        expect: 'Contoso.Local from packages/ with its description, authors, icon and README; Install writes and restores it, the project builds; Updates offers 1.1.0; All lists Contoso.Flat, not Contoso.Archived; Add saves to the user\'s NuGet.Config, not the solution\'s; the second Add shows on the Sources tab.',
        doc: 'docs/nuget.md',
    },
    run: async ctx => {
        const { win, L } = ctx;
        const lib = await cpmLib();
        const { openTab, search, selectPackage, until, text, button } = lib;
        await fresh(ctx);
        closeFeeds(ctx);
        await settings(ctx, { 'shinobi.nuget.packageSources': true });
        await writeApp(ctx);
        const work = workDir(ctx);
        const built = join(work, 'built');
        await packForFolder(ctx, built, [['Contoso.Local', '1.0.0'], ['Contoso.Local', '1.1.0'], ['Contoso.Flat', '2.0.0'], ['Contoso.Archived', '1.0.0']]);
        // `packages` next to the nuget.config (relative, as NuGet resolves it): Contoso.Local in the <id>/<version>/ layout `nuget add` writes
        // (`dotnet nuget push` into an empty folder writes a flat file; into this one it follows the layout, below). A folder is one layout or the
        // other (NuGet reads a folder with .nupkg files at the top as flat and does not find the <id>/<version>/ ones): Contoso.Flat in its own
        const feedDir = ctx.at('packages');
        // what `nuget add` writes: the package, its SHA-512 (NuGet counts a package of this layout only with it) and its nuspec
        const versionDir = join(feedDir, 'contoso.local', '1.0.0');
        mkdirSync(versionDir, { recursive: true });
        copyFileSync(join(built, 'Contoso.Local.1.0.0.nupkg'), join(versionDir, 'contoso.local.1.0.0.nupkg'));
        writeFileSync(join(versionDir, 'contoso.local.1.0.0.nupkg.sha512'), createHash('sha512').update(readFileSync(join(versionDir, 'contoso.local.1.0.0.nupkg'))).digest('base64'));
        writeFileSync(join(versionDir, 'contoso.local.nuspec'), '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">\n  <metadata>\n    <id>Contoso.Local</id>\n    <version>1.0.0</version>\n    <authors>Folder Author</authors>\n    <description>A package of the local folder</description>\n  </metadata>\n</package>\n');
        const flatDir = join(work, 'flat');
        mkdirSync(flatDir, { recursive: true });
        copyFileSync(join(built, 'Contoso.Flat.2.0.0.nupkg'), join(flatDir, 'Contoso.Flat.2.0.0.nupkg'));
        const archive = join(work, 'archive');
        mkdirSync(archive, { recursive: true });
        copyFileSync(join(built, 'Contoso.Archived.1.0.0.nupkg'), join(archive, 'Contoso.Archived.1.0.0.nupkg'));
        await writeWhenFree(ctx, 'nuget.config', config(`    <add key="Local" value="packages" />\n    <add key="Flat" value="${flatDir}" />\n    <add key="Archive" value="${archive}" />\n`,
            '  <disabledPackageSources>\n    <add key="Archive" value="true" />\n  </disabledPackageSources>\n'));
        await writeWhenFree(ctx, 'App/Use.cs', 'namespace App; public class Use { public object Make() => new global::FromFolder(); }\n');
        const tree = await reload(ctx);
        await L.expandPath(win, tree, ['Feeds']);
        await L.contextMenu(win, tree, 'App', ['Manage NuGet Packages...']);
        const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        await openTab(win, manager, 'Browse');
        await browseSource(ctx, manager, 'Local');
        await search(win, manager, 'Contoso');
        ctx.record('browse-with-the-folder-chosen-lists', await until(win, () => listed(lib, manager, 'Contoso.Local'), 30), (await text(manager)).slice(0, 400));
        ctx.record('and-not-those-of-the-other', !(await listed(lib, manager, 'Contoso.Flat')) && !(await listed(lib, manager, 'Contoso.Archived')));
        await selectPackage(win, manager, 'Contoso.Local');
        const details = await detailsText(lib, manager);
        ctx.record('the-details-show-the-description-and', /A package of the local folder/.test(details) && /Folder Author/.test(details), details.slice(0, 400));
        const icon = await manager.locator('img[alt="Contoso.Local icon"]').first().evaluate(img => ({ src: img.src.slice(0, 22), loaded: img.complete && img.naturalWidth > 0 })).catch(e => ({ error: e.message }));
        ctx.record('the-list-shows-the-icon-from', icon.src === 'data:image/png;base64,' && icon.loaded, JSON.stringify(icon));
        await manager.getByRole('button', { name: 'README', exact: true }).click();
        ctx.record('the-readme-tab-shows-the-readme', await until(win, async () => /Read me from the package/.test(await text(manager)), 30), (await detailsText(lib, manager)).slice(0, 300));

        await button(manager, 'Install').click();
        const csproj = ctx.at('App', 'App.csproj');
        ctx.record('install-writes-the-reference-to-the', await until(win, async () => /<PackageReference Include="Contoso\.Local" Version="1\.0\.0" \/>/.test(L.readText(csproj)), 120), L.readText(csproj));
        const assets = ctx.at('App', 'obj', 'project.assets.json');
        ctx.record('and-restores-it-from-the-folder', await until(win, async () => existsSync(assets) && /contoso\.local\/1\.0\.0/i.test(L.readText(assets)), 120));
        const build = await runWith(ctx, 'dotnet', ['build', 'Feeds.slnx', '--disable-build-servers', '-nologo'], { env: ENV });
        ctx.record('the-project-builds-against-the-package', /Build succeeded|0 Error\(s\)/i.test(build.out) && !/error CS/.test(build.out), build.out.split('\n').slice(-12).join('\n'));

        // A newer version pushed into the folder: Updates offers it after Refresh
        const pushed = await runWith(ctx, 'dotnet', ['nuget', 'push', join(built, 'Contoso.Local.1.1.0.nupkg'), '--source', feedDir], { env: ENV });
        ctx.record('dotnet-nuget-push-adds-1-1', existsSync(join(feedDir, 'contoso.local', '1.1.0', 'contoso.local.1.1.0.nupkg')), pushed.out);
        await openTab(win, manager, 'Installed');
        ctx.record('installed-lists-contoso-local', await until(win, () => listed(lib, manager, 'Contoso.Local'), 60), (await text(manager)).slice(0, 400));
        await manager.locator('span[title="Refresh"] button').click();
        await openTab(win, manager, 'Updates');
        ctx.record('updates-offers-contoso-local-1-1', await until(win, async () => /Contoso\.Local[\s\S]{0,160}1\.1\.0/.test(await text(manager)), 90), (await text(manager)).slice(0, 600));

        // All: the folder is searched next to the other sources
        await openTab(win, manager, 'Browse');
        await browseSource(ctx, manager, 'All');
        await search(win, manager, 'Contoso.Flat');
        ctx.record('browse-under-all-lists-the-flat', await until(win, () => listed(lib, manager, 'Contoso.Flat'), 30), (await text(manager)).slice(0, 400));
        await search(win, manager, 'Contoso');
        ctx.record('and-not-the-disabled-folder-s', await until(win, () => listed(lib, manager, 'Contoso.Local'), 30) && !(await listed(lib, manager, 'Contoso.Archived')), (await text(manager)).slice(0, 400));

        // The Sources tab: Browse... picks a folder (the simple dialog), Add saves it to the user's NuGet.Config
        await manager.getByRole('tab', { name: 'Sources', exact: true }).click();
        await until(win, async () => /Add a package source/.test(await text(manager)) && /packages/.test(await text(manager)), 30);
        const picked = join(work, 'picked');
        mkdirSync(picked, { recursive: true });
        await manager.getByRole('button', { name: 'Browse...', exact: true }).click();
        await L.answerFileDialog(win, picked);
        const address = manager.getByPlaceholder('https://.../index.json or a folder');
        const typed = async () => (await address.inputValue().catch(() => '')).replace(/[\\/]+$/, '');
        // VS Code's dialog gives the drive letter in lower case on Windows (Uri.fsPath: c:\...); NuGet reads either
        ctx.record('browse-puts-the-picked-folder-into', await until(win, async () => L.samePath(await typed(), picked), 20), await typed());
        await manager.getByPlaceholder('Name', { exact: true }).fill('Picked');
        await button(manager, 'Add').click();
        const userConfig = L.userNuGetConfig(ownHomeEnv(ctx.ws).HOME);
        ctx.record('add-saves-the-folder-to-the', await until(win, async () => existsSync(userConfig) && L.readText(userConfig).toLowerCase().includes(picked.toLowerCase()), 60), existsSync(userConfig) ? L.readText(userConfig) : 'no user NuGet.Config');
        // The solution's nuget.config clears the other configs' sources (<clear />): the user's source does not apply here, as in NuGet; before the
        // fix dotnet wrote it into that nuget.config instead
        ctx.record('and-not-into-the-solution-s', !L.readText(ctx.at('nuget.config')).toLowerCase().includes(picked.toLowerCase()), L.readText(ctx.at('nuget.config')));
        await manager.getByPlaceholder('Name', { exact: true }).fill('Picked Here');
        await manager.getByPlaceholder(/index\.json or a folder/).fill(picked);
        await manager.getByLabel('Where to save the source').click();
        await manager.getByRole('option', { name: "The solution's nuget.config" }).click();
        await button(manager, 'Add').click();
        ctx.record('add-to-the-solution-s-nuget', await until(win, async () => /Picked Here/.test(await text(manager)), 30), (await text(manager)).slice(0, 600));
    },
    expect: recorded(['browse-with-the-folder-chosen-lists', 'and-not-those-of-the-other', 'the-details-show-the-description-and', 'the-list-shows-the-icon-from', 'the-readme-tab-shows-the-readme', 'install-writes-the-reference-to-the', 'and-restores-it-from-the-folder', 'the-project-builds-against-the-package', 'dotnet-nuget-push-adds-1-1', 'installed-lists-contoso-local', 'updates-offers-contoso-local-1-1', 'browse-under-all-lists-the-flat', 'and-not-the-disabled-folder-s', 'browse-puts-the-picked-folder-into', 'add-saves-the-folder-to-the', 'and-not-into-the-solution-s', 'add-to-the-solution-s-nuget']),
};

// ---- check-nuget-credential-provider.mjs (#194, #193) ----
/** The GetAuthenticationCredentials requests the plugin got */
const authRequests = pluginLog => existsSync(pluginLog)
    ? readFileSync(pluginLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(m => m.Type === 'Request' && m.Method === 'GetAuthenticationCredentials').map(m => m.Payload)
    : [];
/**
 * A credential part's start: App with Secret.Lib 1.0.0, a feed with 1.0.0 and 2.0.0 that wants `user:password` (in `name`, a folder of its
 * own: a new address each part), its NuGet.Config, the plugin's mode (`pluginEnv`) and a log of its own; the window reloaded.
 */
async function credentialPart(ctx, name, user, password, pluginEnv, { feedOptions = {}, before } = {}) {
    const { L } = ctx;
    await fresh(ctx);
    closeFeeds(ctx);
    await writeApp(ctx, [['Secret.Lib', '1.0.0']]);
    const feedDir = join(workDir(ctx), `${name}-feed`);
    await packInto(ctx, `${name}-pkg`, feedDir, [['Secret.Lib', '1.0.0'], ['Secret.Lib', '2.0.0']]);
    const feed = keep(ctx, await L.startFeed(feedDir, { authorize: req => req.headers.authorization === basic(user, password), ...feedOptions }));
    await writeWhenFree(ctx, NUGET_CONFIG, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);
    const pluginLog = join(workDir(ctx), `${name}-plugin.log`);
    setPlugin(ctx, { FAKE_PLUGIN_LOG: pluginLog, ...pluginEnv });
    if (before) await before(feed);
    await reload(ctx);
    return { feed, pluginLog };
}
async function browseSecret(ctx, manager) {
    const { openTab, search } = await cpmLib();
    await openTab(ctx.win, manager, 'Browse');
    await search(ctx.win, manager, 'Secret.Lib');
}
/** A forward proxy for http requests (absolute form): feed.test goes to 127.0.0.1, every other host gets 502, https (CONNECT) is refused */
async function startPlainProxy() {
    const { createServer, request } = await import('node:http');
    const server = createServer((req, res) => {
        let url;
        try { url = new URL(req.url); } catch { res.statusCode = 400; res.end(); return; }
        if (url.hostname !== 'feed.test') { res.statusCode = 502; res.end(); return; }
        const headers = { ...req.headers };
        delete headers['proxy-connection'];
        const upstream = request({ hostname: '127.0.0.1', port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, answer => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => { if (!res.headersSent) res.statusCode = 502; res.end(); });
        req.on('error', () => upstream.destroy());
        res.on('error', () => undefined);
        req.pipe(upstream);
    });
    server.on('connect', (_req, socket) => {
        socket.on('error', () => undefined);
        socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}
const CREDENTIALS = [
    {
        id: 'S-company-feeds.8', title: 'provider: the credential plugin has a session token: Browse lists the feed\'s package after the first 401 without a message, Installed and Updates work, dotnet restore gets the same token; no log holds it', budget: 480, detour: true,
        tour: { do: 'No credentials in NuGet.Config; a credential plugin with a token in NUGET_PLUGIN_PATHS; Browse "Secret.Lib"; Installed; Updates; `dotnet restore --force`.', expect: 'Secret.Lib listed with the plugin\'s token, the plugin asked without prompting, no message; 2.0.0 offered; the restore signs in through the same plugin.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const lib = await cpmLib();
            const { until, text, openTab, closeEditors } = lib;
            const { feed, pluginLog } = await credentialPart(ctx, 'provider', 'fake', 'provider-token', { FAKE_PLUGIN_MODE: 'token' });
            const manager = await L.openNuGetManager(win);
            await browseSecret(ctx, manager);
            ctx.record('browse-lists-the-feed-s-package', await until(win, () => listed(lib, manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
            ctx.record('the-feed-got-the-plugin-s', feed.requests.some(r => r.authorization === basic('fake', 'provider-token') && !/NuGet/i.test(r.agent ?? '')), JSON.stringify(feed.requests.slice(0, 6)));
            const asked = authRequests(pluginLog);
            ctx.record('the-plugin-was-asked-without-prompting', asked.length > 0 && asked.every(p => p.IsNonInteractive === true && p.CanShowDialog === false && p.Uri === feed.url), JSON.stringify(asked));
            ctx.record('no-message-about-credentials', !(await L.waitForToast(win, /Secret/, 3)));
            await openTab(win, manager, 'Installed');
            ctx.record('installed-lists-secret-lib', await until(win, () => listed(lib, manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
            await openTab(win, manager, 'Updates');
            ctx.record('updates-offers-secret-lib-2-0', await until(win, async () => /Secret\.Lib[\s\S]{0,120}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
            const restored = await runWith(ctx, 'dotnet', ['restore', 'Feeds.slnx', '--disable-build-servers', '--force'], { env: ENV });
            ctx.record('dotnet-restore-signs-in-through-the', /Restored|up-to-date/i.test(restored.out) && !/error/i.test(restored.out) && feed.requests.some(r => r.authorization === basic('fake', 'provider-token') && /NuGet/i.test(r.agent ?? '')), restored.out);
            await closeEditors(win);
            const secrets = ['provider-token', Buffer.from('fake:provider-token').toString('base64')];
            const leaked = sessionLogs(ctx).filter(p => secrets.some(s => readFileSync(p, 'utf8').includes(s)));
            ctx.record('no-log-holds-the-token-in', leaked.length === 0, leaked.join(', '));
            closeFeeds(ctx);
        },
        expect: recorded(['browse-lists-the-feed-s-package', 'the-feed-got-the-plugin-s', 'the-plugin-was-asked-without-prompting', 'no-message-about-credentials', 'installed-lists-secret-lib', 'updates-offers-secret-lib-2-0', 'dotnet-restore-signs-in-through-the', 'no-log-holds-the-token-in']),
    },
    {
        id: 'S-company-feeds.9', title: 'sign in: the plugin signs in only when it may ask: the 401 message says to sign in and offers Sign In; Sign In shows the device code message (Copy Code and Open Browser), then Browse lists the package with the token', budget: 360, detour: true,
        tour: { do: 'The plugin without a saved sign-in; Browse "Secret.Lib"; **Sign In** in the message.', expect: '"Secret ... needs you to sign in" with Sign In; then the plugin\'s FAKE1234 message with Copy Code and Open Browser; "Signed in to \'Secret\'"; Secret.Lib listed.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const lib = await cpmLib();
            const { until, text, search } = lib;
            const signedIn = join(workDir(ctx), 'signed-in');
            const { feed, pluginLog } = await credentialPart(ctx, 'signin', 'fake', 'provider-token', { FAKE_PLUGIN_MODE: 'signin', FAKE_PLUGIN_SIGNED_IN: signedIn },
                { before: async () => { if (existsSync(signedIn)) await removeWhenFree(ctx, signedIn); } });
            const manager = await L.openNuGetManager(win);
            await browseSecret(ctx, manager);
            const rejected = await notification(ctx, /Secret.*needs you to sign in/, 60);
            ctx.record('no-saved-sign-in-the-401', !!rejected, (await text(manager)).slice(0, 300));
            ctx.record('and-offers-sign-in', !!rejected && await rejected.getByRole('button', { name: 'Sign In' }).count() > 0);
            ctx.record('nothing-was-asked-of-the-user', authRequests(pluginLog).every(p => p.IsNonInteractive === true), JSON.stringify(authRequests(pluginLog)));
            await rejected?.getByRole('button', { name: 'Sign In' }).click();
            const code = await notification(ctx, /FAKE1234/, 30);
            ctx.record('sign-in-shows-the-plugin-s', !!code);
            ctx.record('with-copy-code-and-open-browser', !!code && await code.getByRole('button', { name: 'Copy Code and Open Browser' }).count() > 0);
            ctx.record('the-plugin-was-asked-allowed-to', authRequests(pluginLog).some(p => p.IsNonInteractive === false && p.CanShowDialog === true));
            ctx.record('then-signed-in', !!(await notification(ctx, /Signed in to 'Secret'/, 30)));
            await L.clearToasts(win);
            await search(win, manager, 'Secret.Lib');
            ctx.record('browse-lists-the-package-with-the', await until(win, () => listed(lib, manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
            ctx.record('the-feed-got-the-token', feed.requests.some(r => r.authorization === basic('fake', 'provider-token')));
            closeFeeds(ctx);
        },
        expect: recorded(['no-saved-sign-in-the-401', 'and-offers-sign-in', 'nothing-was-asked-of-the-user', 'sign-in-shows-the-plugin-s', 'with-copy-code-and-open-browser', 'the-plugin-was-asked-allowed-to', 'then-signed-in', 'browse-lists-the-package-with-the', 'the-feed-got-the-token']),
    },
    {
        id: 'S-company-feeds.10', title: 'http feed: http://feed.test (through VS Code\'s http.proxy) wants Basic credentials, NuGet.Config has a ClearTextPassword and allowInsecureConnections: the extension sends none, the message says why, no plugin is asked', budget: 360, detour: true,
        tour: { do: 'An http:// feed on another machine (http.proxy) with credentials in NuGet.Config; Browse "Secret.Lib".', expect: '"\'Secret\' has credentials, but its URL is http://: they are not sent" (allowInsecureConnections, https) with Open NuGet.Config, no Sign In or Enter Token; the feed got no Authorization header from the extension.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const lib = await cpmLib();
            const { text } = lib;
            // An http:// feed on another machine (feed.test, reached through VS Code's http.proxy) that wants Basic credentials, with a ClearTextPassword
            // and allowInsecureConnections: the credentials are not sent (security review D2), the message names the feed, no plugin is asked
            let proxy;
            const { feed, pluginLog } = await credentialPart(ctx, 'http', 'me', 'http-pat', { FAKE_PLUGIN_MODE: 'token' }, {
                feedOptions: { origin: port => `http://feed.test:${port}` },
                before: async feed => {
                    // started here: the part's start stops every server of the step before (closeFeeds)
                    proxy = keep(ctx, await startPlainProxy());
                    await writeWhenFree(ctx, NUGET_CONFIG, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="http-pat" />\n    </Secret>\n  </packageSourceCredentials>\n</configuration>\n`);
                    // VS Code's http.proxy (the user settings; the runner writes the mark's back after the detour)
                    const file = join(ctx.ws.work, 'profile', 'User', 'settings.json');
                    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), 'http.proxy': proxy.url }, null, 2));
                },
            });
            const manager = await L.openNuGetManager(win);
            await browseSecret(ctx, manager);
            const told = await notification(ctx, /'Secret' has credentials, but its URL is http:\/\/: they are not sent/, 60);
            ctx.record('the-message-names-the-feed-its', !!told, (await text(manager)).slice(0, 300));
            ctx.record('it-mentions-allowinsecureconnections-and-https', !!told && /allowInsecureConnections[\s\S]*https:\/\//.test(await told.innerText()));
            ctx.record('and-offers-open-nuget-config-no', !!told && await told.getByRole('button', { name: 'Open NuGet.Config' }).count() > 0
                && await told.getByRole('button', { name: 'Sign In' }).count() === 0 && await told.getByRole('button', { name: /Enter (New )?Token/ }).count() === 0);
            const ofExtension = () => feed.requests.filter(r => !/NuGet/i.test(r.agent ?? ''));
            await ctx.waitFor(() => ofExtension().length > 0, 30);
            const extension = ofExtension();
            ctx.record('the-extension-asked-the-feed-through', extension.length > 0, JSON.stringify(feed.requests.slice(0, 6)));
            // dotnet's own requests (NuGet's User-Agent: a restore with allowInsecureConnections sends them, NuGet's choice) are not the extension's
            ctx.record('the-feed-got-no-authorization-header', extension.every(r => r.authorization === undefined), JSON.stringify(extension.filter(r => r.authorization).slice(0, 4)));
            ctx.record('no-credential-plugin-was-asked-for', authRequests(pluginLog).length === 0, JSON.stringify(authRequests(pluginLog)));
            ctx.record('browse-does-not-list-the-package', !(await listed(lib, manager, 'Secret.Lib')));
            closeFeeds(ctx);
        },
        expect: recorded(['the-message-names-the-feed-its', 'it-mentions-allowinsecureconnections-and-https', 'and-offers-open-nuget-config-no', 'the-extension-asked-the-feed-through', 'the-feed-got-no-authorization-header', 'no-credential-plugin-was-asked-for', 'browse-does-not-list-the-package']),
    },
    {
        id: 'S-company-feeds.11', title: 'dpapi (Windows): `dotnet nuget update source --password` writes an encrypted Password; Browse sends it decrypted and lists the package, without a message; no log holds it', budget: 360, detour: true, only: ['windows'],
        tour: { do: '`dotnet nuget update source Secret --username me --password pat-from-dpapi`; Browse "Secret.Lib".', expect: 'NuGet.Config has an encrypted Password; Secret.Lib listed with Basic me:pat-from-dpapi; no message.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const lib = await cpmLib();
            const { until, text } = lib;
            // No plugin here: the encrypted password alone has to do
            let updated;
            const { feed } = await credentialPart(ctx, 'dpapi', 'me', 'pat-from-dpapi', { FAKE_PLUGIN_MODE: 'none' }, {
                before: async () => {
                    updated = await runWith(ctx, 'dotnet', ['nuget', 'update', 'source', 'Secret', '--username', 'me', '--password', 'pat-from-dpapi', '--configfile', ctx.at(NUGET_CONFIG)], { env: ENV });
                },
            });
            const configText = (await ctx.file(NUGET_CONFIG, /key="Password"/)).text;
            ctx.record('dotnet-nuget-update-source-wrote-an', /key="Password"/.test(configText ?? '') && !/pat-from-dpapi/.test(configText ?? ''), `${updated?.out}\n${configText}`);
            const manager = await L.openNuGetManager(win);
            await browseSecret(ctx, manager);
            ctx.record('browse-lists-the-package-with-the', await until(win, () => listed(lib, manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
            ctx.record('the-feed-got-basic-me-the', feed.requests.some(r => r.authorization === basic('me', 'pat-from-dpapi')));
            ctx.record('no-message-about-credentials', !(await L.waitForToast(win, /Secret/, 3)));
            const leaked = sessionLogs(ctx).filter(p => ['pat-from-dpapi', Buffer.from('me:pat-from-dpapi').toString('base64')].some(s => readFileSync(p, 'utf8').includes(s)));
            ctx.record('no-log-holds-the-password', leaked.length === 0, leaked.join(', '));
            closeFeeds(ctx);
        },
        expect: recorded(['dotnet-nuget-update-source-wrote-an', 'browse-lists-the-package-with-the', 'the-feed-got-basic-me-the', 'no-message-about-credentials', 'no-log-holds-the-password']),
    },
];

export default {
    id: 'S-company-feeds', title: 'Company feeds: tokens, variables, mapping, folders, credential plugins', from: 'contoso',
    leaves: 'Feeds.slnx (App) in place of the sample; the feeds stopped',
    // the extension's log at debug level (the token part reads it), the passwords in a file; what the checks gave VS Code at its start
    launch: { ownHome: true, args: ['--password-store=basic', '--log=shinobi.dotnet-studio:debug'], env: ENV },
    steps: [
        README,
        FEEDS_WORKSPACE,
        TOKEN_STEP,
        TOKEN_VARIABLES,
        SECRET_STORAGE,
        ...MAPPING,
        FOLDER,
        ...CREDENTIALS,
        {
            id: 'S-company-feeds.12', title: 'Clean-up: the feeds stopped, their folders and the plugin gone', budget: 60,
            tour: { do: '(the feeds stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await fresh(ctx);
                closeFeeds(ctx);
                await removeWhenFree(ctx, workDir(ctx));
                await removeWhenFree(ctx, PLUGIN_DIR);
            },
            expect: [{ id: 'S-company-feeds.12/gone', check: async ctx => ({ ok: !existsSync(workDir(ctx)) && !existsSync(PLUGIN_DIR), detail: workDir(ctx) }) }],
        },
    ],
};
