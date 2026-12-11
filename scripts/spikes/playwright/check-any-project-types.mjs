// Any MSBuild project in the solution (vscode-solution-explorer's #327), on src/__fixtures__/any-project-types as a .slnx and as a .sln: the SQL database
// project (Db.sqlproj), the JavaScript project (web.client.esproj), the shared project (Shared.shproj) and the Docker Compose project (docker-compose.dcproj)
// show as projects with their icons (database, braces, the plain project icon), expand to their files without Dependencies, have the MSBuild project
// menu (Build, no Manage NuGet Packages), and Build on the .sqlproj and the .esproj runs `dotnet build` in the terminal: Db.dacpac, and npm's build
// script writing dist/main.js. The shared project needs Visual Studio's targets, which `dotnet msbuild` lacks: the tree shows its folder's files and
// its tooltip says so. Needs node and npm (the .esproj's build runs npm). About a minute per solution format.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, expandPath, rowInfo, rowByName, contextMenu, menuLabels, terminalText, settle, part, check } from './lib.mjs';

const iconOf = (tree, name) => rowByName(tree, name).locator('.node-icon .codicon').first().getAttribute('class').catch(() => '');

for (const format of ['slnx', 'sln']) {
    const ws = prepareFixture('any-project-types');
    rmSync(join(ws.folder, format === 'slnx' ? 'AnyProjectTypes.sln' : 'AnyProjectTypes.slnx'));
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await part(`[${format}] the four projects and their icons`, async () => {
            await expandPath(win, tree, ['AnyProjectTypes']);
            await settle(win, tree);
            for (const [name, icon] of [['Db', 'codicon-database'], ['web.client', 'codicon-json'], ['Shared', 'codicon-project'], ['docker-compose', 'codicon-project']]) {
                const info = await rowInfo(tree, name);
                const shown = await iconOf(tree, name);
                check(`[${format}] ${name} is a project row with the ${icon} icon`, !!info?.expandable && shown.includes(icon), `${JSON.stringify(info)} ${shown}`);
            }
        });
        await part(`[${format}] their files`, async () => {
            await expandPath(win, tree, ['AnyProjectTypes', 'Db', 'Tables']);
            check(`[${format}] Db shows Tables/Customer.sql`, !!await rowInfo(tree, 'Customer.sql'));
            await expandPath(win, tree, ['AnyProjectTypes', 'web.client', 'src']);
            check(`[${format}] web.client shows package.json and src/main.js`, !!await rowInfo(tree, 'package.json') && !!await rowInfo(tree, 'main.js'));
            await expandPath(win, tree, ['AnyProjectTypes', 'docker-compose']);
            check(`[${format}] docker-compose shows docker-compose.yml`, !!await rowInfo(tree, 'docker-compose.yml'));
            await expandPath(win, tree, ['AnyProjectTypes', 'Shared']);
            check(`[${format}] Shared shows Helper.cs, not Shared.projitems`, !!await rowInfo(tree, 'Helper.cs') && !await rowInfo(tree, 'Shared.projitems'));
            check(`[${format}] no Dependencies under any of them`, !await rowInfo(tree, 'Dependencies'));
            check(`[${format}] no project file shown as a file`, !await rowInfo(tree, 'Db.sqlproj') && !await rowInfo(tree, 'web.client.esproj'));
            // The shared project's evaluation fails (Visual Studio's CodeSharing targets): its tooltip says the folder's files are shown
            let title = '';
            for (let i = 0; i < 60 && !/MSBuild could not read/.test(title); i++) {
                title = await rowByName(tree, 'Shared').locator('.node-name').getAttribute('title').catch(() => '') ?? '';
                await win.waitForTimeout(500);
            }
            check(`[${format}] Shared's tooltip says MSBuild could not read it`, /MSBuild could not read this project here/.test(title), title);
        });
        await part(`[${format}] the MSBuild project menu`, async () => {
            const menu = await menuLabels(win, tree, 'Db');
            check(`[${format}] Db's menu has Build, Rebuild, Clean and Edit Project File, no Manage NuGet Packages or Properties`,
                ['Build', 'Rebuild', 'Clean', 'Edit Project File'].every(label => menu.includes(label))
                && !menu.some(label => /NuGet|^Properties$|Add Project Reference/.test(label)), JSON.stringify(menu));
        });
        await part(`[${format}] Build on the sqlproj and the esproj`, async () => {
            const dacpac = join(ws.folder, 'Db/bin/Debug/Db.dacpac');
            await contextMenu(win, tree, 'Db', ['Build']);
            for (let i = 0; i < 240 && !existsSync(dacpac); i++) await win.waitForTimeout(1000);
            await win.waitForTimeout(3000);
            const text = await terminalText(win);
            check(`[${format}] Build on Db makes Db.dacpac`, existsSync(dacpac), text.slice(-400));
            const dist = join(ws.folder, 'web.client/dist/main.js');
            await contextMenu(win, tree, 'web.client', ['Build']);
            for (let i = 0; i < 240 && !existsSync(dist); i++) await win.waitForTimeout(1000);
            await win.waitForTimeout(3000);
            const npm = await terminalText(win);
            check(`[${format}] Build on web.client runs npm's build (dist/main.js)`, existsSync(dist), npm.slice(-400));
            check(`[${format}] and npm's output is in the build output`, /web\.client: built dist\/main\.js/.test(npm), npm.slice(-400));
        });
        await part(`[${format}] F2 renames the sqlproj`, async () => {
            await rowByName(tree, 'Db').click();
            await win.waitForTimeout(600);
            await win.keyboard.press('F2');
            const input = tree.locator('input[type="text"]').first();
            await input.waitFor({ timeout: 8000 });
            await input.fill('DbRenamed');
            await input.press('Enter');
            const renamed = join(ws.folder, 'Db/DbRenamed.sqlproj');
            for (let i = 0; i < 20 && !existsSync(renamed); i++) await win.waitForTimeout(500);
            await settle(win, tree);
            const solution = readFileSync(join(ws.folder, `AnyProjectTypes.${format}`), 'utf8');
            check(`[${format}] F2 on Db -> DbRenamed: the file, the solution entry and the row`,
                existsSync(renamed) && !existsSync(join(ws.folder, 'Db/Db.sqlproj')) && /DbRenamed\.sqlproj/.test(solution) && !!await rowInfo(tree, 'DbRenamed') && !await rowInfo(tree, 'Db'),
                solution.split('\n').filter(line => /sqlproj/.test(line)).join(' | '));
        });
    } finally { await app.close(); }
}
