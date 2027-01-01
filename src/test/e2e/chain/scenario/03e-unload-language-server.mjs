// Chapter 3, part e: an unloaded project is gone for the C# language server too (check-unload-language-server.mjs, moved in nearly as it
// was: its assertions recorded with ctx.record). Unload Project on Shop.Core.Tests writes .vs/Contoso/Contoso.slnf (the other projects; a
// .gitignore of * next to it), points dotnet.defaultSolution at it and has the running server open it; that server only adds projects
// (#64), so Reload Window is offered, after which the new server loads the filter without the test project and the project's file is in no
// project of it; Reload Project takes the setting out again, the server opens the solution, and nothing is offered. The last step puts the
// settings back and reloads the window (a server with every project).
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, quickOpen, recorded, rowNames } from '../steps-lib.mjs';
import { HOST, completedLoads, loadedExactly, loadsAfter } from '../helpers/host-loads.mjs';

const settingsPath = ctx => ctx.at('.vscode', 'settings.json');
const settings = ctx => { try { return JSON.parse(readFileSync(settingsPath(ctx), 'utf8') || '{}'); } catch { return {}; } };
/** The C# extension's log lines of its project system (every session of this run) */
function csharpLog(ctx) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry.includes('C#') && entry.endsWith('.log')) out.push(readFileSync(full, 'utf8'));
        }
    };
    walk(join(ctx.ws.work, 'profile', 'logs'));
    return out.join('\n').split('\n').filter(line => line.includes('LanguageServerProjectSystem')).join('\n');
}
const count = (text, pattern) => text.split(pattern).length;
/** The C# language status of the active editor (the `{}` item's hover): its project context and the open solution */
async function projectContext(ctx) {
    const win = ctx.win;
    await win.locator('.statusbar-item[id*="languageStatus"]').first().hover().catch(() => {});
    await win.locator('.hover-language-status').first().waitFor({ timeout: 5000 }).catch(() => {});
    const text = (await win.locator('.hover-language-status').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
    await win.mouse.move(800, 300);
    return text;
}
async function reloadWindow(ctx, viaToast) {
    if (viaToast) await viaToast.getByRole('button', { name: 'Reload Window' }).click();
    else await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    await ctx.win.waitForLoadState('domcontentloaded');
    await ctx.waitFor(async () => (await ctx.L.rows(await ctx.tree())).length > 0, 60, 1000);
}

/** The other eight projects of Contoso, without Shop.Core.Tests (3.52 with the host) */
const OTHER_EIGHT = ['Shop.Api', 'Shop.Core', 'Shop.Core.NUnitTests', 'Shop.Core.XUnit2Tests', 'Shop.Generators', 'Shop.Storefront', 'Shop.Web', 'Shop.Worker']
    .map(name => `${name}.csproj`);

/** 3.52 with the host: the server restarts with the eight other projects, nothing is written for it, nothing offered */
async function unloadWithHost(ctx) {
    await fresh(ctx);
    ctx.state.unloadSettings = existsSync(settingsPath(ctx)) ? readFileSync(settingsPath(ctx), 'utf8') : undefined;
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
    if (!await ctx.waitFor(() => completedLoads(csharpLog(ctx)) > 0, 180, 1000)) ctx.note('the host\'s server did not report a loaded solution');
    const before = completedLoads(csharpLog(ctx));
    await ctx.L.clearToasts(ctx.win);
    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core.Tests', ['Unload Project']);
    ctx.record('server-loads-the-others', await ctx.waitFor(() => loadedExactly(loadsAfter(csharpLog(ctx), before), OTHER_EIGHT), 120, 1000), json(loadsAfter(csharpLog(ctx), before)));
    ctx.record('no-default-solution', !('dotnet.defaultSolution' in settings(ctx)), json(settings(ctx)));
    // nothing to offer: the host restarted its server with the projects (the C# extensions' notice comes within a second or two of the
    // server's open; none within 5 s)
    const offered = await ctx.waitFor(async () => (await ctx.L.toasts(ctx.win)).some(text => /until the window reloads/.test(text)), 5, 250);
    ctx.record('nothing-offered', !offered, json(await ctx.L.toasts(ctx.win)));
    const beforeReload = completedLoads(csharpLog(ctx));
    await reloadWindow(ctx);
    // the new server's first load: the other eight (no load of all nine before it: the host waits for our projects, opensWorkspace)
    const again = await ctx.waitFor(() => completedLoads(csharpLog(ctx)) > beforeReload, 180, 1000);
    const afterReload = loadsAfter(csharpLog(ctx), beforeReload);
    ctx.record('after-reload-without-unloaded', again && loadedExactly(afterReload.slice(0, 1), OTHER_EIGHT), json(afterReload));
    // Roslyn loads the project of an opened file that no loaded project has (on demand): the host's gap, being fixed (gaps2)
    ctx.knownIssue('file-in-no-project', 'host: on-demand load', 'vscode-roslyn-host\'s server loads a left-out project when one of its files opens');
    await quickOpen(ctx, 'tests/Shop.Core.Tests/PriceCalculatorTests.cs');
    let context = '';
    await ctx.waitFor(async () => /\S/.test(context = await projectContext(ctx)), 20, 2000);
    ctx.record('file-in-no-project', /\S/.test(context) && !/Shop\.Core\.Tests \(net/.test(context), context);
}

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: no broken file, no x64, no solution filter, every project loaded',
    steps: [
        {
            id: '3.52', title: 'C#: Unload Project on Shop.Core.Tests gives the server a filter without it; Reload Window is offered (#64)', budget: 420,
            tour: {
                do: 'Right-click **Shop.Core.Tests** > **Unload Project**; click **Reload Window** in the notification; open **PriceCalculatorTests.cs**.',
                expect: 'dotnet.defaultSolution names .vs/Contoso/Contoso.slnf (the eight other projects, a .gitignore of * next to it); the running server opens it and Reload Window is offered; the new server loads the filter without Shop.Core.Tests, and PriceCalculatorTests.cs is in no project of it.',
                doc: 'docs/solution-explorer.md',
            },
            run: HOST ? unloadWithHost : async ctx => {
                await fresh(ctx);
                ctx.state.unloadSettings = existsSync(settingsPath(ctx)) ? readFileSync(settingsPath(ctx), 'utf8') : undefined;
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
                // the server's load of the whole solution (3.45 reloaded the window)
                if (!await ctx.waitFor(() => /Completed \(re\)load of \d+ project/.test(csharpLog(ctx)), 180, 1000)) ctx.note('the C# server did not report a loaded solution');
                const filters = count(csharpLog(ctx), /Loading .*Contoso\.slnf/);
                await ctx.L.clearToasts(ctx.win);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core.Tests', ['Unload Project']);
                ctx.record('default-solution', await ctx.waitFor(() => settings(ctx)['dotnet.defaultSolution'] === '.vs/Contoso/Contoso.slnf', 10, 250), json(settings(ctx)));
                const { text } = await ctx.file('.vs/Contoso/Contoso.slnf', t => { try { return !!JSON.parse(t).solution; } catch { return false; } }, 20);
                let projects = [];
                try { projects = JSON.parse(text).solution.projects; } catch { /* not written */ }
                ctx.record('filter-projects', projects.length === 8 && !projects.some(p => /Shop\.Core\.Tests\.csproj/.test(p)), json(projects));
                const ignore = await ctx.file('.vs/Contoso/.gitignore', t => t.trim() === '*', 10);
                ctx.record('gitignore', ignore.ok, ignore.text);
                ctx.record('server-opens-filter', await ctx.waitFor(() => count(csharpLog(ctx), /Loading .*Contoso\.slnf/) > filters, 120, 1000), csharpLog(ctx).split('\n').slice(-6).join('\n'));
                // #64: the running server only adds projects (it keeps Shop.Core.Tests): Reload Window is offered
                const toast = await ctx.L.waitForToast(ctx.win, /keeps the projects it has loaded until the window reloads/, 30);
                ctx.record('reload-offered', !!toast && await toast.getByRole('button', { name: 'Reload Window' }).count() === 1, json(await ctx.L.toasts(ctx.win)));
                const loads = count(csharpLog(ctx), /Loading .*Contoso\.slnf/);
                await reloadWindow(ctx, toast);
                const since = () => csharpLog(ctx).split(/Loading .*Contoso\.slnf/).slice(loads).join('\n');
                ctx.record('new-server-loads-filter', await ctx.waitFor(() => /Completed \(re\)load of \d+ project/.test(since()), 180, 1000), csharpLog(ctx).split('\n').slice(-6).join('\n'));
                const loaded = [...since().matchAll(/Successfully completed load of (\S+)/g)].map(m => m[1].replace(/^.*[\\/]/, ''));
                ctx.record('without-unloaded', loaded.length > 0 && !loaded.includes('Shop.Core.Tests.csproj'), json(loaded));
                // the effect: a file of the unloaded project is in no project of the server
                await quickOpen(ctx, 'tests/Shop.Core.Tests/PriceCalculatorTests.cs');
                let context = '';
                await ctx.waitFor(async () => /\S/.test(context = await projectContext(ctx)), 20, 2000);
                ctx.record('file-in-no-project', /\S/.test(context) && !/Shop\.Core\.Tests \(net/.test(context), context);
            },
            expect: recorded(HOST
                ? ['server-loads-the-others', 'no-default-solution', 'nothing-offered', 'after-reload-without-unloaded', 'file-in-no-project']
                : ['default-solution', 'filter-projects', 'gitignore', 'server-opens-filter', 'reload-offered', 'new-server-loads-filter', 'without-unloaded', 'file-in-no-project']),
        },
        {
            id: '3.53', title: 'C#: Reload Project takes the setting out; the server opens Contoso.slnx again, nothing offered', budget: 120,
            tour: { do: 'Right-click **Shop.Core.Tests (unloaded)** > **Reload Project**.', expect: 'dotnet.defaultSolution is gone from the settings; the running server opens Contoso.slnx; no Reload Window notification.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
                const opens = count(csharpLog(ctx), /Loading .*Contoso\.slnx/);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core.Tests (unloaded)', ['Reload Project']);
                ctx.record('setting-out', await ctx.waitFor(() => !('dotnet.defaultSolution' in settings(ctx)), 10, 250), json(settings(ctx)));
                // the server only gains a project: it opens the solution, and no Reload Window is offered (none within 2 s)
                ctx.record('server-opens-solution', await ctx.waitFor(() => count(csharpLog(ctx), /Loading .*Contoso\.slnx/) > opens, 30, 500), csharpLog(ctx).split('\n').slice(-4).join('\n'));
                const offered = await ctx.waitFor(async () => (await ctx.L.toasts(ctx.win)).some(text => /until the window reloads/.test(text)), 2, 250);
                ctx.record('nothing-offered', !offered, json(await ctx.L.toasts(ctx.win)));
            },
            expect: recorded(['setting-out', 'server-opens-solution', 'nothing-offered']),
        },
        {
            id: '3.54', title: 'Clean-up: the settings as before, no .vs folder, every project loaded', budget: 60, cleanup: '3.52',
            tour: { do: '(the sample as it was: the settings put back, .vs deleted)', expect: 'Every project is loaded.' },
            run: async ctx => {
                await fresh(ctx);
                if (ctx.state.unloadSettings !== undefined) writeFileSync(settingsPath(ctx), ctx.state.unloadSettings);
                rmSync(ctx.at('.vs'), { recursive: true, force: true });
            },
            expect: [{
                id: '3.54/all-loaded',
                check: async ctx => {
                    const tree = await ctx.tree();
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
                    const names = async () => rowNames(tree);
                    const ok = await ctx.waitFor(async () => (await names()).includes('Shop.Core.Tests') && !(await names()).some(n => n.endsWith('(unloaded)')), 15, 250);
                    return { ok: ok && !existsSync(ctx.at('.vs')), detail: json(await names()) };
                },
            }],
        },
    ],
};
