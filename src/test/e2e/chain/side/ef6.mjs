// Side tour S-ef6: Entity Framework 6 on .NET (src/__fixtures__/entity-framework-6 in a folder Shop6: Shop.Ef6, an SDK-style net10.0
// project with the EntityFramework 6.5 package and a DbContext, and Shop.Both). Enable Migrations... opens its form: the DbContext found,
// the command line of the package's ef6. Its own folder (capture.sh opened it in the window for
// entity-framework-6-enable-migrations.png), so a side tour. A HOME of its own (`ownHome`): the packages come from nuget.org into the
// runs' shared packages folder below the temp folder, so the command line names no home folder.
import { existsSync } from 'node:fs';
import { frameWith, json, runIn, debugOutput } from '../steps-lib.mjs';

const body = frame => frame.locator('body').innerText({ timeout: 2000 }).then(t => t.replace(/\s+/g, ' '), () => '');
const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');

export default {
    id: 'S-ef6', title: 'Entity Framework 6', from: 'entity-framework-6',
    leaves: 'Shop6 built, no migrations',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-ef6.1', title: 'Shop6 restores and builds (EntityFramework 6.5.1 from nuget.org)', budget: 420,
            tour: { do: 'Run `dotnet build Shop6.slnx`.', expect: 'Shop.Ef6 builds.', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                await ctx.tree();
                ctx.state.build = await runIn(ctx, 'dotnet', ['build', 'Shop6.slnx', '-v', 'q', '-nologo'], { seconds: 400 });
            },
            expect: [{ id: 'S-ef6.1/builds', check: async ctx => ({ ok: ctx.state.build?.code === 0 && existsSync(ctx.at(debugOutput('Shop.Ef6', 'Shop.Ef6'))), detail: ctx.state.build?.out?.slice(-800) }) }],
        },
        {
            id: 'S-ef6.2', title: 'Entity Framework > Enable Migrations... on Shop.Ef6: the DbContext found, the command line of the package\'s ef6', budget: 240,
            tour: {
                do: 'Expand **Shop6**; right-click **Shop.Ef6** > **Entity Framework** > **Enable Migrations...**.',
                expect: 'The form finds Shop.Ef6.ShopContext; the command line runs `dotnet exec ... ef6.dll migrations enable` of the EntityFramework package.',
                doc: 'docs/entity-framework.md#entity-framework-6',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop6']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Ef6', ['Entity Framework', 'Enable Migrations...']);
                const form = ctx.state.form = await frameWith(ctx, /Enable Migrations: Shop\.Ef6/, 60);
                if (!form) throw new Error('the Enable Migrations form did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.waitFor(async () => /Shop\.Ef6\.ShopContext/.test(await body(form)), 60);
                await ctx.waitFor(async () => /ef6\.dll'? migrations enable/.test(await commandLine(form)), 120);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: 'S-ef6.2/context-found', check: async ctx => ({ ok: /Shop\.Ef6\.ShopContext/.test(await body(ctx.state.form)), detail: (await body(ctx.state.form)).slice(0, 400) }) },
                {
                    id: 'S-ef6.2/ef6-command-line',
                    check: async ctx => {
                        const line = await commandLine(ctx.state.form);
                        return { ok: /dotnet exec --depsfile \S*Shop\.Ef6\.deps\.json.*entityframework[\\/]6\.5\.1[\\/]tools[\\/]net6\.0[\\/]any[\\/]ef6\.dll'? migrations enable .*--assembly \S*Shop\.Ef6\.dll/s.test(line), detail: json(line) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/entity-framework-6-enable-migrations.png', box: { x: 0, y: 0, width: 1600, height: 690 }, panel: 'closed',
                shows: async ctx => [{ name: 'the command line', locator: ctx.state.form.locator('#command-line') }],
                // the work folder's random name is in the paths
                volatile: async ctx => [ctx.state.form.locator('#command-line')],
            },
        },
    ],
};
