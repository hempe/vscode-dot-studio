// Chapter 7, part d: F5 on a web project starts it with its launch profile (check-f5-web-profile.mjs). Shop.Web is the startup project
// with the profile "http" (applicationUrl http://localhost:5184, ASPNETCORE_ENVIRONMENT Development). Microsoft's C# extension applies
// `launchSettingsProfile` itself; the Open VSX one (netcoredbg) ignored it once and the app started on ASP.NET Core's default, port 5000, in
// Production. The app's output goes to the Debug Console (shinobi.debug.console internalConsole, for this part only), where it is read.
// Leaves the chapter as before: nothing running, the sample's settings.json, launch.json and tasks.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fresh, recorded, sampleText } from '../steps-lib.mjs';
import { answers, browserStandIn, debugConsoleText, killListener, portFree, startupText, stopDebugging } from '../helpers/p8.mjs';

const PROFILE_URL = 'http://localhost:5184';
const DEFAULT_URL = 'http://localhost:5000';
const SETTINGS = '.vscode/settings.json';
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const parse = text => { try { return JSON.parse(text.replace(/^﻿/, '').replace(/^\s*\/\/.*$/mg, '')); } catch { return undefined; } };

export default {
    id: 7, title: 'Run and debug', from: 'checkpoint-2',
    steps: [
        {
            id: '7.60', title: 'F5 starts Shop.Web with its launch profile http: port 5184, Development (its output in the Debug Console)', budget: 420,
            tour: {
                do: 'Set **shinobi.debug.console** to **internalConsole**; press **F5**.',
                expect: 'Shop.Web answers on http://localhost:5184 (not on 5000); the Debug Console says "Hosting environment: Development" and "Now listening on: http://localhost:5184".',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                browserStandIn();
                ctx.record('port-5184-the-profile-s-is', await portFree(5184));
                ctx.record('port-5000-asp-net-core-s', await portFree(5000));
                ctx.record('the-startup-project-is-shop-web', await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 30), await startupText(ctx));
                ctx.state.settingsBefore ??= read(ctx, SETTINGS);
                const settings = parse(read(ctx, SETTINGS)) ?? {};
                writeFileSync(ctx.at(SETTINGS), JSON.stringify({ ...settings, 'shinobi.debug.console': 'internalConsole' }, null, 2));
                // the setting rewrites "console" of the Startup configuration
                await ctx.file('.vscode/launch.json', text => /"console":\s*"internalConsole"/.test(text), 30);
                await win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } }).catch(() => {});
                await L.runCommand(win, 'Debug: Start Debugging');
                // the build of the solution, the C# extension's debugger and the app's start
                const started = await ctx.waitFor(async () => await answers(PROFILE_URL) || await answers(DEFAULT_URL), 300, 1000);
                ctx.record('the-app-started', started, (await debugConsoleText(ctx)).slice(-1500));
                ctx.record('it-answers-on-the-profile-s', await answers(PROFILE_URL), (await debugConsoleText(ctx)).slice(-1500));
                ctx.record('it-does-not-answer-on', !await answers(DEFAULT_URL));
                let text = '';
                await ctx.waitFor(async () => /Hosting environment:/.test(text = await debugConsoleText(ctx, 'Hosting environment:')), 20);
                const environment = text.match(/Hosting environment:\s*(\w+)/)?.[1];
                let listening = '';
                await ctx.waitFor(async () => /Now listening on:/.test(listening = await debugConsoleText(ctx, 'Now listening on:')), 10);
                const all = await debugConsoleText(ctx);
                ctx.record('the-output-says-hosting-environment-development', environment === 'Development', text || all.slice(-1500));
                ctx.record('the-output-says-now-listening-on', listening.includes(`Now listening on: ${PROFILE_URL}`), listening || all.slice(-1500));
                await debugConsoleText(ctx, '');
            },
            expect: recorded(['port-5184-the-profile-s-is', 'port-5000-asp-net-core-s', 'the-startup-project-is-shop-web', 'the-app-started', 'it-answers-on-the-profile-s',
                'it-does-not-answer-on', 'the-output-says-hosting-environment-development', 'the-output-says-now-listening-on']),
        },
        {
            id: '7.61', title: "Stop (the debug toolbar's button) ends Shop.Web; clean-up: the sample's settings, launch.json and tasks.json", budget: 120, cleanup: '7.60',
            tour: { do: 'Click **Stop** in the debug toolbar; set **shinobi.debug.console** back.', expect: 'Port 5184 is free again.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await stopDebugging(ctx);
                ctx.record('the-app-s-port-is-free', await ctx.waitFor(async () => await portFree(5184) && await portFree(5000), 30));
                for (const port of [5184, 5000]) killListener(port, ctx.ws.folder);
                await fresh(ctx);
                // the setting back first: the extension rewrites "console" of launch.json for it; then the sample's files
                if (ctx.state.settingsBefore !== undefined) writeFileSync(ctx.at(SETTINGS), ctx.state.settingsBefore);
                await ctx.file('.vscode/launch.json', text => /"console":\s*"integratedTerminal"/.test(text), 30);
                for (const path of ['.vscode/launch.json', '.vscode/tasks.json']) writeFileSync(ctx.at(path), sampleText(ctx, path));
            },
            expect: [
                ...recorded(['the-app-s-port-is-free']),
                {
                    id: '7.61/sample-again',
                    check: async ctx => {
                        const same = () => ['.vscode/launch.json', '.vscode/tasks.json'].every(path => read(ctx, path) === sampleText(ctx, path))
                            && !/shinobi\.debug\.console/.test(read(ctx, SETTINGS));
                        const ok = await ctx.waitFor(same, 10);
                        const rewritten = await ctx.waitFor(() => !same(), 3, 250);
                        return { ok: ok && !rewritten, detail: read(ctx, '.vscode/launch.json').slice(0, 400) };
                    },
                },
            ],
        },
    ],
};
