// Side tour S-any-project-types: any MSBuild project in the solution (vscode-solution-explorer's #327), on src/__fixtures__/any-project-types
// (its .slnx only): the SQL database project, the JavaScript project, the shared project and the Docker Compose project show as projects with
// their icons and files. Its own folder (capture.sh opened it in the window for any-project-types.png), so a side tour, not a main chapter.
import { json } from '../steps-lib.mjs';

const iconOf = (ctx, tree, name) => ctx.L.rowByName(tree, name).locator('.node-icon .codicon').first().getAttribute('class').catch(() => '');

export default {
    id: 'S-any-project-types', title: 'Other project types', from: 'any-project-types',
    leaves: 'AnyProjectTypes as the fixture',
    steps: [
        {
            id: 'S-any-project-types.1', title: 'A database, a JavaScript, a shared and a Docker Compose project with their icons and files', budget: 180,
            tour: {
                do: 'Open the folder; expand **AnyProjectTypes**, **Db** > **Tables** and **web.client** > **src**; open **Customer.sql**.',
                expect: 'Db has the database icon, web.client the braces, docker-compose and Shared the plain project icon; Db shows Tables/Customer.sql, web.client src/main.js and package.json, no Dependencies.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes', 'Db', 'Tables']);
                await ctx.L.expandPath(ctx.win, tree, ['web.client', 'src']);
                await ctx.L.rowByName(tree, 'Customer.sql').click();
                await ctx.win.keyboard.press('Enter');
                await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('Customer.sql'), 20, 200);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: 'S-any-project-types.1/project-icons',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const wanted = [['Db', 'codicon-database'], ['web.client', 'codicon-json'], ['Shared', 'codicon-project'], ['docker-compose', 'codicon-project']];
                        const seen = [];
                        for (const [name, icon] of wanted) {
                            const info = await ctx.L.rowInfo(tree, name);
                            const shown = await iconOf(ctx, tree, name);
                            seen.push(`${name}: ${info?.expandable ? 'project' : 'no project row'} ${shown}`);
                            if (!info?.expandable || !shown.includes(icon)) return { ok: false, detail: json(seen) };
                        }
                        return { ok: true, detail: json(seen) };
                    },
                },
                {
                    id: 'S-any-project-types.1/their-files',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const has = async name => !!await ctx.L.rowInfo(tree, name);
                        const ok = await has('Customer.sql') && await has('main.js') && await has('package.json') && !await has('Dependencies') && !await has('Db.sqlproj') && !await has('web.client.esproj');
                        return { ok, detail: json(await ctx.L.rows(tree).then(r => r.map(x => x.name))) };
                    },
                },
                {
                    id: 'S-any-project-types.1/sql-open',
                    check: async ctx => ({ ok: (await ctx.L.editorTabs(ctx.win)).includes('Customer.sql'), detail: json(await ctx.L.editorTabs(ctx.win)) }),
                },
            ],
            capture: {
                file: 'docs/images/any-project-types.png', box: { x: 0, y: 0, width: 1100, height: 352 }, panel: 'closed',
                shows: async ctx => [{ name: 'Customer.sql in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Customer.sql' }) }],
            },
        },
    ],
};
