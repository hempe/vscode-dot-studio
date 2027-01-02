// Chapter 7, part b: the startup project in the status bar, the rest of check-status-bar-startup.mjs (its first assertions are 7.1-7.3):
// picked in the status bar with Shop.Web's second launch profile (https), and #135: as in Visual Studio any project can be the startup
// project; a class library as startup project says Visual Studio's "cannot be started directly" at F5 and Ctrl+F5 and builds nothing.
// Leaves the chapter as 7.22 did: Shop.Web: http the startup project, launch.json and tasks.json as in the sample, Shop.Core built.
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, debugOutput, fresh, json, recorded, sampleText } from '../steps-lib.mjs';

const startupItem = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.startupProject"]');
const startupText = async ctx => (await startupItem(ctx).innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
/** Shop.Core's bin while the library is the startup project: kept beside the workspace, so "nothing built" means no bin at all */
const keptBin = ctx => join(ctx.ws.work, 'Shop.Core-bin-7.31');

export default {
    id: 7, title: 'Run and debug', from: 'checkpoint-2',
    steps: [
        {
            id: '7.30', title: 'The status bar picker: Shop.Web with its https launch profile', budget: 90,
            tour: {
                do: 'Click **Shop.Web: http** in the status bar, pick **Shop.Worker**; click it again, pick **Shop.Web**, then **https**.',
                expect: 'The item says Shop.Web: https.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await fresh(ctx);
                // Shop.Worker first (as the check had it after Set as Startup Project): picking the project that is not current asks its profile
                await startupItem(ctx).click();
                await ctx.waitFor(async () => (await ctx.L.quickItems(ctx.win)).length > 0, 15);
                await ctx.L.pickQuick(ctx.win, /^Shop\.Worker/);
                await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Worker', 20);
                await startupItem(ctx).click();
                await ctx.waitFor(async () => (await ctx.L.quickItems(ctx.win)).length > 0, 15);
                await ctx.L.pickQuick(ctx.win, /^Shop\.Web/);
                // Shop.Web has two launch profiles: picking it asks which
                await ctx.L.pickQuick(ctx.win, /^https/);
                ctx.record('the-item-says-shop-web-https', await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: https', 20), await startupText(ctx));
            },
            expect: recorded(['the-item-says-shop-web-https']),
        },
        {
            id: '7.31', title: 'A class library as startup project (#135): Set as Startup Project on Shop.Core and Shop.Core.Tests; the picker marks Shop.Core', budget: 120,
            tour: {
                do: 'Right-click **Shop.Core.Tests**, then **Shop.Core**; on Shop.Core click **Set as Startup Project**; right-click it again; click the status bar item; **Escape**.',
                expect: 'Both menus offer Set as Startup Project (the library keeps Pack, has no Debug and no launch settings); the item says Shop.Core; its menu no longer offers it; the picker marks Shop.Core current.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.expandPath(win, tree, ['Contoso', 'tests']);
                const testMenu = await L.menuLabels(win, tree, 'Shop.Core.Tests');
                ctx.record('the-test-project-offers-set-as', testMenu.includes('Set as Startup Project'), json(testMenu));
                const coreMenu = await L.menuLabels(win, tree, 'Shop.Core');
                ctx.record('the-library-offers-set-as-startup', coreMenu.includes('Set as Startup Project'), json(coreMenu));
                ctx.record('and-keeps-pack-without-launch-settings', coreMenu.includes('Pack') && !coreMenu.includes('Open Launch Settings') && !coreMenu.includes('Debug'), json(coreMenu));
                await L.contextMenu(win, tree, 'Shop.Core', ['Set as Startup Project']);
                ctx.record('the-item-says-shop-core', await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Core', 30), await startupText(ctx));
                const startupMenu = await L.menuLabels(win, tree, 'Shop.Core');
                ctx.record('the-startup-library-no-set-as', !startupMenu.includes('Set as Startup Project') && startupMenu.includes('Pack'), json(startupMenu));

                await startupItem(ctx).click();
                await ctx.waitFor(async () => (await L.quickItems(win)).length > 0, 15);
                const items = await L.quickItems(win);
                // any row can still carry the detail line of an earlier quick pick (Attach to Process's command line, hidden but in its
                // textContent, seen on Shop.Web and on Shop.Core): the rows are matched by their label and description at the start
                const row = pattern => items.some(item => pattern.test(item));
                ctx.record('the-picker-marks-shop-core-current', row(/^Shop\.Core \(current\)(\s|$)/) && row(/^Shop\.Web(\s|$)/) && !row(/^Shop\.Web \(current\)/), json(items));
                await win.keyboard.press('Escape');
            },
            expect: recorded(['the-test-project-offers-set-as', 'the-library-offers-set-as-startup', 'and-keeps-pack-without-launch-settings', 'the-item-says-shop-core', 'the-startup-library-no-set-as', 'the-picker-marks-shop-core-current']),
        },
        {
            id: '7.32', title: 'F5 and Ctrl+F5 on the class library: Visual Studio\'s "cannot be started directly", nothing built or started', budget: 120,
            tour: {
                do: 'Press **F5**, **OK**; press **Ctrl+F5**, **OK**.',
                expect: 'Each time a dialog: "A project with an Output Type of Class Library cannot be started directly ..."; no build, no debug session.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                // Shop.Core's build output out of the way: a build would make bin again
                const bin = ctx.at('src', 'Shop.Core', 'bin');
                rmSync(keptBin(ctx), { recursive: true, force: true, maxRetries: 5 });
                // (Windows: a file of bin that a process still holds keeps the folder in place; then "nothing built" is its dll unchanged)
                const dll = ctx.at(debugOutput('src/Shop.Core', 'Shop.Core'));
                ctx.state.coreDll = existsSync(dll) ? statSync(dll).mtimeMs : undefined;
                if (existsSync(bin)) try { renameSync(bin, keptBin(ctx)); } catch (error) { ctx.note(`Shop.Core's bin stays (${error.code}): the dll's time is compared`); }
                const built = () => existsSync(bin) && (ctx.state.coreDll === undefined || !existsSync(dll) || statSync(dll).mtimeMs !== ctx.state.coreDll);
                for (const [key, name] of [['F5', 'F5'], ['Control+F5', 'Ctrl+F5']]) {
                    // The editor area has the focus, not the webview: F5 is VS Code's own key
                    await win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } }).catch(() => undefined);
                    await win.keyboard.press(key);
                    const asked = await L.modal(win, 20);
                    ctx.record('visual-studio-s-message', !!asked && /A project with an Output Type of Class Library cannot be started directly/.test(asked.text)
                        && /add an executable project to this solution which references the library project/.test(asked.text), `${name}: ${asked?.text}`);
                    if (asked) await asked.press(asked.buttons.find(label => /^OK$/i.test(label)) ?? asked.buttons[0]);
                    // nothing may be built or started: a few seconds in which neither shows (ends early when one does)
                    const debugging = () => win.locator('.debug-toolbar').isVisible().catch(() => false);
                    await ctx.waitFor(async () => built() || await debugging(), 4, 250);
                    ctx.record('nothing-built-no-bin-of-shop', !built(), `${name}: ${bin}`);
                    const panel = await win.locator('.part.panel').innerText({ timeout: 2000 }).catch(() => '');
                    ctx.record('the-startupprebuild-task-did-not-run', !/StartupPreBuild/.test(panel), `${name}: ${panel.slice(0, 300)}`);
                    ctx.record('no-debug-session', await debugging() === false, name);
                }
            },
            expect: recorded(['visual-studio-s-message', 'nothing-built-no-bin-of-shop', 'the-startupprebuild-task-did-not-run', 'no-debug-session']),
        },
        {
            id: '7.33', title: 'Clean-up: Shop.Web: http the startup project again, Shop.Core\'s build output back, launch.json and tasks.json as in the sample', budget: 120, cleanup: '7.30',
            tour: { do: '(Shop.Web with its http profile picked in the status bar; the sample\'s launch.json and tasks.json)', expect: 'The status bar says Shop.Web: http.' },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                const bin = ctx.at('src', 'Shop.Core', 'bin');
                if (existsSync(keptBin(ctx))) {
                    rmSync(bin, { recursive: true, force: true, maxRetries: 5 });
                    renameSync(keptBin(ctx), bin);
                }
                await startupItem(ctx).click();
                await ctx.waitFor(async () => (await L.quickItems(win)).length > 0, 15);
                await L.pickQuick(win, /^Shop\.Web/);
                await L.pickQuick(win, /^http\b/);
                await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 20);
                writeFileSync(ctx.at('.vscode/launch.json'), sampleText(ctx, '.vscode/launch.json'));
                writeFileSync(ctx.at('.vscode/tasks.json'), sampleText(ctx, '.vscode/tasks.json'));
            },
            expect: [{
                id: '7.33/sample-again',
                check: async ctx => {
                    const same = () => read(ctx, '.vscode/launch.json') === sampleText(ctx, '.vscode/launch.json') && read(ctx, '.vscode/tasks.json') === sampleText(ctx, '.vscode/tasks.json');
                    const ok = await ctx.waitFor(same, 10) && await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 20);
                    // and it stays so (nothing writes it again a moment later)
                    const rewritten = await ctx.waitFor(() => !same(), 3, 250);
                    return { ok: ok && !rewritten && existsSync(ctx.at('src', 'Shop.Core', 'bin')), detail: `${await startupText(ctx)} | ${read(ctx, '.vscode/launch.json').slice(0, 300)}` };
                },
            }],
        },
    ],
};
