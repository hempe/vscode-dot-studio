// docs/entity-framework.md, "Entity Framework 6" against SQL Server (lib-db-servers.mjs: a throwaway Docker container on Linux, SQL Server
// LocalDB on Windows; without one the check says SKIP with the reason), on a copy of src/__fixtures__/entity-framework-6 with a throwaway HOME:
// - Shop.Ef6 (SDK-style, net10.0, `dotnet exec ... ef6.dll`): Enable Migrations... and Add Migration... Initial through the forms, then
//   Update Database... with the form's connection string (System.Data.SqlClient): the database has the Blogs table and __MigrationHistory with
//   Initial (read with the server's own client)
// - Shop.Net48 (SDK-style, net48, the connection string ShopContext and the provider in its App.config, which ef6 gets as --config, pointed
//   at the server's database by the check): Enable Migrations..., Add Migration... Initial, Update Database... (no connection string in the
//   form), the tables and the history as above. On Windows with the package's ef6.exe; elsewhere with its ef6.dll on .NET against the net48
//   build (Mono cannot run ef6.exe): the command line runs `dotnet exec --depsfile .../ef6host.deps.json ... ef6.dll` with the build copied
//   to a private temp folder. Enable Migrations adds EmbeddedResourceUseDependentUponConvention to the project (without it the SDK embeds
//   the migration's .resx under the file's name and Update Database fails with a MissingManifestResourceException, on Windows too).
//   A fingerprint of the generated migration (its .cs and Designer.cs with the migration ID left out, the model in its .resx unzipped) is
//   printed, to compare ef6.exe's output on Windows with ef6.dll's elsewhere.
// - Outside Windows, with Mono installed: ef6.exe itself is run under Mono to see that it still fails (XFAIL: a NullReferenceException in
//   EF6's ForwardingProxy before any command); the day Mono runs it, this part fails (then ef6.exe could be used again)
// Restores from nuget.org; pulls SQL Server's image when it is not there.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { platform } from 'node:process';
import { spawnSync } from 'node:child_process';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, modal, terminalText, isolateHome, sh, settle, part, check, appFramework } from './lib.mjs';
import { sqlServer, tablesOf } from './lib-db-servers.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const server = await sqlServer();
if (server.skip) {
    console.log(`SKIP  EF6 against SQL Server: ${server.skip}`);
    process.exit(0);
}
const database = `shop6_${process.pid}`;
const database48 = `shop6net48_${process.pid}`;
console.log(`(${server.label}: ${server.where}, databases ${database} and ${database48})`);

const ws = prepareFixture('entity-framework-6');
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
// Shop.Net48's App.config names LocalDB's Shop6Net48: this run's database on this run's server (the provider: System.Data.SqlClient)
const appConfig = join(ws.folder, 'Shop.Net48', 'App.config');
writeFileSync(appConfig, readFileSync(appConfig, 'utf8').replace(/connectionString="[^"]*"/, `connectionString="${server.connection(database48).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`));
const restore = await sh(ws, 'dotnet restore Shop6.slnx 2>&1');
check(`the fixture restores (EntityFramework 6.5.1 for ${tfm} and net48)`, /Restored|up-to-date/.test(restore) && !/\berror\b/i.test(restore), restore.slice(-800));

const migrationsOf = project => { const dir = join(ws.folder, project, 'Migrations'); return existsSync(dir) ? readdirSync(dir) : []; };
const migrationId = (project, name) => migrationsOf(project).find(f => new RegExp(`^\\d{15}_${name}\\.cs$`).test(f))?.replace(/\.cs$/, '');

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    // By the clock: a query of a database that is not there yet takes seconds on LocalDB (the Windows run used up its budget counting rounds)
    const until = async (fn, seconds = 30) => { const end = Date.now() + seconds * 1000; while (Date.now() < end) { if (await fn()) return true; await win.waitForTimeout(500); } return !!await fn(); };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
    // Notifications (the keyring's, the C# extension's hint) can lie over the form's Run button at the bottom right: closed first (no
    // Escape, which the form would get)
    const runButton = form => ({
        click: async () => {
            for (const close of await win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
            await form.getByRole('button', { name: 'Run', exact: true }).click();
        },
    });
    const closed = async (title, seconds = 60) => until(async () => !(await findFrame(win, new RegExp(title), 1)), seconds);
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));
    const openForm = async (project, item, title) => {
        await contextMenu(win, tree, project, ['Entity Framework', item]);
        const form = await findFrame(win, new RegExp(`${title}: ${project.replace(/\./g, '\\.')}`), 60);
        check(`(the form ${title}: ${project} opens)`, !!form);
        return form;
    };
    /** VS Code's own question when the connection string goes into the secret storage on a Linux without a keyring */
    const answerKeyring = async () => {
        const box = await modal(win, 5);
        if (/OS keyring couldn't be identified/.test(box?.text ?? '')) await box.press('Use weaker encryption');
        else if (box) check('(no other question)', false, box.text);
    };

    await expandPath(win, tree, ['Shop6']);
    await settle(win, tree);

    /** Enable Migrations, Add Migration Initial and Update Database on the project through the forms; `connection` in the form or none */
    const migrateAndUpdate = async (project, db, connection) => {
        const title = name => `${name}: ${project.replace(/\./g, '\\.')}`;
        const form = await openForm(project, 'Enable Migrations...', 'Enable Migrations');
        check(`${project}: the form finds the DbContext`, await until(async () => new RegExp(`${project.replace(/\./g, '\\.')}\\.ShopContext`).test(await formText(form)), 30), await formText(form));
        check(`${project}: the command line of the package's ef6`, await until(async () => /ef6\.(dll|exe)'? migrations enable/.test(await commandLine(form)), 120), await commandLine(form));
        await runButton(form).click();
        check(`${project}: Run closes the form`, await closed(title('Enable Migrations'), 120));
        check(`${project}: the build, then ef6: Migrations/Configuration.cs`, await until(() => migrationsOf(project).includes('Configuration.cs'), 240), JSON.stringify(migrationsOf(project)));
        await until(taskEnded, 60);

        const add = await openForm(project, 'Add Migration...', 'Add Migration');
        check(`${project}: the migrations configuration found`, await until(async () => new RegExp(`Migrations configuration\\s*${project.replace(/\./g, '\\.')}\\.Migrations\\.Configuration`).test(await formText(add)), 30), await formText(add));
        await add.locator('#name').fill('Initial');
        await add.locator('#name').press('Enter');
        check(`${project}: Enter runs it, the form closes`, await closed(title('Add Migration'), 120));
        check(`${project}: the migration's .cs, .Designer.cs and .resx`, await until(() => ['.cs', '.Designer.cs', '.resx'].every(s => migrationsOf(project).some(f => /^\d{15}_Initial/.test(f) && f.endsWith(`_Initial${s}`))), 240), JSON.stringify(migrationsOf(project)));
        await until(taskEnded, 60);

        const update = await openForm(project, 'Update Database...', 'Update Database');
        await until(async () => /ef6\.(dll|exe)'? database update/.test(await commandLine(update)), 120);
        if (connection) {
            await update.locator('#connection').fill(connection);
            check(`${project}: the provider of the connection string is System.Data.SqlClient`, await update.locator('#connectionProvider').inputValue() === 'System.Data.SqlClient', await update.locator('#connectionProvider').inputValue());
            check(`${project}: the command line passes it (--connection-string, --connection-provider)`, await until(async () => /--connection-string .*--connection-provider System\.Data\.SqlClient/s.test(await commandLine(update)), 30), await commandLine(update));
        }
        await runButton(update).click();
        await answerKeyring();
        check(`${project}: Run closes the form (the last migration: no question)`, await closed(title('Update Database'), 120));
        check(`${project}: the database ${db} has the Blogs table and __MigrationHistory`,
            await until(() => ['Blogs', '__MigrationHistory'].every(t => tablesOf(server, db)?.includes(t)), 300), `${JSON.stringify(tablesOf(server, db))}\n${(await terminalText(win)).slice(-1500)}`);
        const history = server.query('SELECT MigrationId FROM dbo.__MigrationHistory', db);
        check(`${project}: with Initial applied (${migrationId(project, 'Initial')})`, history.ok && JSON.stringify(history.rows) === JSON.stringify([migrationId(project, 'Initial')]), history.text.slice(0, 600));
        await until(taskEnded, 60);
    };

    await part(`${tfm}: enable, add, update database`, async () => {
        await migrateAndUpdate('Shop.Ef6', database, server.connection(database));
    });

    /** The migration without its ID (a timestamp) and the model in its .resx unzipped, as hashes: ef6.exe's output against ef6.dll's */
    const fingerprint = project => {
        const dir = join(ws.folder, project, 'Migrations');
        const id = migrationId(project, 'Initial');
        if (!id) return 'no migration';
        const text = file => readFileSync(join(dir, file), 'utf8').replace(new RegExp(id, 'g'), '<id>').replace(/\r\n/g, '\n');
        const resx = readFileSync(join(dir, `${id}.resx`), 'utf8');
        const model = gunzipSync(Buffer.from(/<data name="Target"[^>]*>\s*<value>([^<]+)<\/value>/.exec(resx)?.[1] ?? '', 'base64')).toString('utf8')
            // XmlWriter's line ends are the system's (ef6.exe on Windows: CRLF); EF6 reads the model as XML, so they do not count
            .replace(/\r\n/g, '\n');
        const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
        return `cs ${hash(text(`${id}.cs`))}, Designer.cs ${hash(text(`${id}.Designer.cs`))}, model ${hash(model)} (${model.length} chars)`;
    };

    await part(`net48: ${platform === 'win32' ? 'ef6.exe' : 'ef6.dll on .NET against the net48 build'}, enable, add, update database with App.config`, async () => {
        const csproj = join(ws.folder, 'Shop.Net48', 'Shop.Net48.csproj');
        if (platform !== 'win32') {
            const form = await openForm('Shop.Net48', 'Add Migration...', 'Add Migration');
            check('net48 outside Windows: the command line runs ef6.dll on .NET with the host\'s deps.json against a copy of the build',
                await until(async () => /dotnet exec --depsfile \S*ef6host\.deps\.json .*--runtimeconfig \S*ef6host\.runtimeconfig\.json \S*entityframework[\\/]6\.5\.1[\\/]tools[\\/]net6\.0[\\/]any[\\/]ef6\.dll'? migrations add .*--assembly \S*ef6-stage\S*Shop\.Net48\.exe/s.test(await commandLine(form)), 300),
                await commandLine(form));
            await form.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
        await migrateAndUpdate('Shop.Net48', database48, undefined);
        check('the project got EmbeddedResourceUseDependentUponConvention (an SDK-style .NET Framework project needs it for the migrations\' .resx)',
            /<EmbeddedResourceUseDependentUponConvention>true<\/EmbeddedResourceUseDependentUponConvention>/.test(readFileSync(csproj, 'utf8')), readFileSync(csproj, 'utf8'));
        console.log(`(fingerprint of Shop.Net48's Initial with ${platform === 'win32' ? 'ef6.exe' : 'ef6.dll'}: ${fingerprint('Shop.Net48')})`);
    });

    if (platform !== 'win32') {
        await part('net48 outside Windows: ef6.exe under Mono still fails (XFAIL)', async () => {
            if (spawnSync('mono', ['--version'], { encoding: 'utf8' }).status !== 0) {
                console.log('SKIP  ef6.exe under Mono: no Mono here');
                return;
            }
            const bin = join(ws.folder, 'Shop.Net48', 'bin', 'Debug', 'net48');
            const assets = JSON.parse(readFileSync(join(ws.folder, 'Shop.Net48', 'obj', 'project.assets.json'), 'utf8'));
            const ef6 = Object.keys(assets.packageFolders).map(f => join(f, 'entityframework', '6.5.1', 'tools', 'net45', 'any', 'ef6.exe')).find(existsSync);
            const run = spawnSync('mono', [ef6, 'migrations', 'list', '--assembly', join(bin, 'Shop.Net48.exe'), '--project-dir', join(ws.folder, 'Shop.Net48'),
                '--language', 'C#', '--root-namespace', 'Shop.Net48', '--config', appConfig, '--verbose'], { cwd: bin, encoding: 'utf8', timeout: 180000 });
            const out = `${run.stdout}${run.stderr}`;
            const fails = run.status !== 0 && /NullReferenceException/.test(out) && /ForwardingProxy/.test(out);
            if (fails) console.log('XFAIL ef6.exe under Mono: NullReferenceException in EF6\'s ForwardingProxy (Mono\'s remoting); the extension runs ef6.dll on .NET instead');
            check('ef6.exe under Mono still fails in ForwardingProxy (when this fails, Mono runs it now)', fails, `exit ${run.status}: ${out.slice(0, 1500)}`);
        });
    }
} finally {
    await app.close();
}
