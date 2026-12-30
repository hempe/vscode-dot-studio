// Side tour S-any-project-types: any MSBuild project in the solution (vscode-solution-explorer's #327), on src/__fixtures__/any-project-types
// (its .slnx only): the SQL database project, the JavaScript project, the shared project and the Docker Compose project show as projects with
// their icons and files. Its own folder (capture.sh opened it in the window for any-project-types.png), so a side tour, not a main chapter.
// Steps 2-8: lift and shift of check-any-project-types.mjs, its loop over the .slnx (2-4) and the .sln (5-7): the files of each project,
// the shared project's tooltip, the MSBuild project menu, Build on the .sqlproj (Db.dacpac) and the .esproj (npm's build), F2 on the
// .sqlproj (a detour). The old check's second launch() on the .sln is a Developer: Reload Window with the .sln written from the fixture
// and the .slnx deleted (5); 8 brings the .slnx back. Needs node and npm (the .esproj's build runs npm), as the old check.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, recorded } from '../steps-lib.mjs';

const ID = 'S-any-project-types';
const DOC = 'docs/solution-explorer.md';
const iconOf = (ctx, tree, name) => ctx.L.rowByName(tree, name).locator('.node-icon .codicon').first().getAttribute('class').catch(() => '');
const firstRow = tree => tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).then(t => t.trim(), () => '');
const rowNamesOf = async (ctx, tree) => json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => []));
const fixtureText = (ctx, file) => readFileSync(join(ctx.L.repo, 'src/__fixtures__/any-project-types', file), 'utf8');

/** Developer: Reload Window, then the Solution Explorer with AnyProjectTypes at its top (the old check's second launch()) */
async function reloadWindow(ctx) {
    return (ctx.phase ?? ((kind, fn) => fn()))('reload', () => reloadWindowUntimed(ctx), { what: 'Developer: Reload Window' });
}
async function reloadWindowUntimed(ctx) {
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    let tree;
    const ok = await ctx.waitFor(async () => {
        tree = await ctx.L.openSolutionExplorer(ctx.win).catch(() => undefined);
        return !!tree && await firstRow(tree) === 'AnyProjectTypes';
    }, 120, 1000);
    if (!ok) throw new Error('after Reload Window the tree\'s first row is not AnyProjectTypes');
    return ctx.tree();
}

/** The four projects' rows and icons, their files, the shared project's tooltip and the MSBuild project menu (one format's parts 1-3) */
async function inspect(ctx) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes']);
    await ctx.L.settle(ctx.win, tree);
    for (const [name, icon] of [['Db', 'codicon-database'], ['web.client', 'codicon-json'], ['Shared', 'codicon-project'], ['docker-compose', 'codicon-project']]) {
        const info = await ctx.L.rowInfo(tree, name);
        const shown = await iconOf(ctx, tree, name);
        ctx.record('project-row-icon', !!info?.expandable && shown.includes(icon), `${name}: ${json(info)} ${shown}`);
    }
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes', 'Db', 'Tables']);
    ctx.record('db-shows-customer-sql', !!await ctx.L.rowInfo(tree, 'Customer.sql'), await rowNamesOf(ctx, tree));
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes', 'web.client', 'src']);
    ctx.record('web-client-shows-files', !!await ctx.L.rowInfo(tree, 'package.json') && !!await ctx.L.rowInfo(tree, 'main.js'), await rowNamesOf(ctx, tree));
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes', 'docker-compose']);
    ctx.record('docker-compose-shows-yml', !!await ctx.L.rowInfo(tree, 'docker-compose.yml'), await rowNamesOf(ctx, tree));
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes', 'Shared']);
    ctx.record('shared-shows-helper-not-projitems', !!await ctx.L.rowInfo(tree, 'Helper.cs') && !await ctx.L.rowInfo(tree, 'Shared.projitems'), await rowNamesOf(ctx, tree));
    ctx.record('no-dependencies', !await ctx.L.rowInfo(tree, 'Dependencies'), await rowNamesOf(ctx, tree));
    ctx.record('no-project-file-as-file', !await ctx.L.rowInfo(tree, 'Db.sqlproj') && !await ctx.L.rowInfo(tree, 'web.client.esproj'), await rowNamesOf(ctx, tree));
    // The shared project's evaluation fails (Visual Studio's CodeSharing targets): its tooltip says the folder's files are shown
    const title = () => ctx.L.rowByName(tree, 'Shared').locator('.node-name').getAttribute('title', { timeout: 1000 }).catch(() => '');
    ctx.record('shared-tooltip-msbuild-could-not-read', await ctx.waitFor(async () => /MSBuild could not read this project here/.test(await title() ?? ''), 30, 500), await title());
    const menu = await ctx.L.menuLabels(ctx.win, tree, 'Db');
    await ctx.win.keyboard.press('Escape');
    ctx.record('db-menu-msbuild', ['Build', 'Rebuild', 'Clean', 'Edit Project File'].every(label => menu.includes(label))
        && !menu.some(label => /NuGet|^Properties$|Add Project Reference/.test(label)), json(menu));
}
const INSPECTED = ['project-row-icon', 'db-shows-customer-sql', 'web-client-shows-files', 'docker-compose-shows-yml', 'shared-shows-helper-not-projitems', 'no-dependencies', 'no-project-file-as-file', 'shared-tooltip-msbuild-could-not-read', 'db-menu-msbuild'];

/** Build on Db (Db.dacpac) and on web.client (npm's build: dist/main.js, its output in the terminal); the outputs deleted first */
async function buildBoth(ctx) {
    rmSync(ctx.at('Db/bin'), { recursive: true, force: true });
    rmSync(ctx.at('web.client/dist'), { recursive: true, force: true });
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes']);
    await ctx.L.contextMenu(ctx.win, tree, 'Db', ['Build']);
    ctx.record('build-db-makes-dacpac', await ctx.waitFor(() => existsSync(ctx.at('Db/bin/Debug/Db.dacpac')), 240, 1000), (await ctx.L.terminalText(ctx.win)).slice(-400));
    await ctx.L.contextMenu(ctx.win, tree, 'web.client', ['Build']);
    ctx.record('build-web-client-runs-npm', await ctx.waitFor(() => existsSync(ctx.at('web.client/dist/main.js')), 240, 1000), (await ctx.L.terminalText(ctx.win)).slice(-400));
    ctx.record('npm-output-in-build-output', await ctx.waitFor(async () => /web\.client: built dist\/main\.js/.test(await ctx.L.terminalText(ctx.win)), 15, 500), (await ctx.L.terminalText(ctx.win)).slice(-400));
}
const BUILT = ['build-db-makes-dacpac', 'build-web-client-runs-npm', 'npm-output-in-build-output'];

/** F2 on Db -> DbRenamed: the .sqlproj, the solution's entry and the row */
async function renameDb(ctx, format) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['AnyProjectTypes']);
    await ctx.L.rowByName(tree, 'Db').click();
    await ctx.waitFor(async () => /\bselected\b/.test(await ctx.L.rowByName(tree, 'Db').getAttribute('class', { timeout: 1000 }).catch(() => '')), 5, 200);
    await ctx.win.keyboard.press('F2');
    const input = tree.locator('input[type="text"]').first();
    await input.waitFor({ timeout: 8000 });
    await input.fill('DbRenamed');
    await input.press('Enter');
    const solution = () => ctx.L.readText(ctx.at(`AnyProjectTypes.${format}`));
    const ok = await ctx.waitFor(async () => existsSync(ctx.at('Db/DbRenamed.sqlproj')) && !existsSync(ctx.at('Db/Db.sqlproj')) && /DbRenamed\.sqlproj/.test(solution())
        && !!await ctx.L.rowInfo(tree, 'DbRenamed') && !await ctx.L.rowInfo(tree, 'Db'), 20, 500);
    ctx.record('f2-renames-sqlproj', ok, solution().split('\n').filter(line => /sqlproj/.test(line)).join(' | '));
}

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
        {
            id: `${ID}.2`, title: '[slnx] Each project\'s files, the shared project\'s tooltip and the MSBuild project menu', budget: 180,
            tour: {
                do: 'Expand **Db** > **Tables**, **web.client** > **src**, **docker-compose** and **Shared**; hover **Shared**; right-click **Db**.',
                expect: 'Customer.sql, package.json and main.js, docker-compose.yml, Helper.cs (no Shared.projitems), no Dependencies, no project file as a file; Shared\'s tooltip says MSBuild could not read it; Db\'s menu has Build, Rebuild, Clean, Edit Project File, no NuGet or Properties.',
                doc: DOC,
            },
            run: inspect,
            expect: recorded(INSPECTED),
        },
        {
            id: `${ID}.3`, title: '[slnx] Build on the .sqlproj makes Db.dacpac; Build on the .esproj runs npm\'s build', budget: 600,
            tour: {
                do: 'Right-click **Db** > **Build**, then **web.client** > **Build**.',
                expect: 'Db/bin/Debug/Db.dacpac; web.client/dist/main.js and npm\'s "web.client: built dist/main.js" in the build output.',
                doc: DOC,
            },
            run: buildBoth,
            expect: recorded(BUILT),
        },
        {
            id: `${ID}.4`, title: '[slnx] F2 on the .sqlproj renames the file, the solution entry and the row', budget: 120, detour: true,
            tour: { do: 'Select **Db**, press **F2**, type **DbRenamed**, Enter.', expect: 'Db/DbRenamed.sqlproj, the .slnx lists it, the row is DbRenamed.', doc: DOC },
            run: ctx => renameDb(ctx, 'slnx'),
            expect: recorded(['f2-renames-sqlproj']),
        },
        {
            id: `${ID}.5`, title: '[sln] The same solution as a .sln: the projects, icons, files, tooltip and menu', budget: 300,
            tour: {
                do: 'Replace AnyProjectTypes.slnx with the fixture\'s AnyProjectTypes.sln and reload the window; expand the projects as before.',
                expect: 'The same rows, icons, files, tooltip and Db menu as with the .slnx.',
                doc: DOC,
            },
            run: async ctx => {
                ctx.state.slnx = readFileSync(ctx.at('AnyProjectTypes.slnx'), 'utf8');
                writeFileSync(ctx.at('AnyProjectTypes.sln'), fixtureText(ctx, 'AnyProjectTypes.sln'));
                rmSync(ctx.at('AnyProjectTypes.slnx'));
                await ctx.L.runCommand(ctx.win, 'View: Close All Editors').catch(() => {});
                await reloadWindow(ctx);
                await inspect(ctx);
            },
            expect: recorded(INSPECTED),
        },
        {
            id: `${ID}.6`, title: '[sln] Build on the .sqlproj and the .esproj', budget: 600,
            tour: { do: 'Right-click **Db** > **Build**, then **web.client** > **Build**.', expect: 'Db.dacpac; dist/main.js and npm\'s output, as with the .slnx.', doc: DOC },
            run: buildBoth,
            expect: recorded(BUILT),
        },
        {
            id: `${ID}.7`, title: '[sln] F2 on the .sqlproj renames the file, the .sln entry and the row', budget: 120, detour: true,
            tour: { do: 'Select **Db**, press **F2**, type **DbRenamed**, Enter.', expect: 'Db/DbRenamed.sqlproj, the .sln lists it, the row is DbRenamed.', doc: DOC },
            run: ctx => renameDb(ctx, 'sln'),
            expect: recorded(['f2-renames-sqlproj']),
        },
        {
            id: `${ID}.8`, title: 'Back to the .slnx (the fixture as the side tour found it)', budget: 180,
            tour: { do: 'Put AnyProjectTypes.slnx back, delete the .sln and reload the window.', expect: 'The tree shows AnyProjectTypes from the .slnx.', doc: DOC },
            run: async ctx => {
                writeFileSync(ctx.at('AnyProjectTypes.slnx'), ctx.state.slnx ?? fixtureText(ctx, 'AnyProjectTypes.slnx'));
                rmSync(ctx.at('AnyProjectTypes.sln'), { force: true });
                await reloadWindow(ctx);
            },
            expect: [{
                id: `${ID}.8/back-on-the-slnx`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    return { ok: existsSync(ctx.at('AnyProjectTypes.slnx')) && !existsSync(ctx.at('AnyProjectTypes.sln')) && await firstRow(tree) === 'AnyProjectTypes', detail: await rowNamesOf(ctx, tree) };
                },
            }],
        },
    ],
};
