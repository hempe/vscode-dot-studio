// docs/entity-framework.md, "Reverse Engineer (database-first)" against database servers: SQL Server and PostgreSQL, each in a throwaway
// Docker container (mcr.microsoft.com/mssql/server:2022-latest, postgres:17-alpine; named shinobi-check-*, on a free port Docker picks,
// removed at the end, also when the check fails or is ended). Needs Docker with Linux containers: without it (Windows runners) the check
// says SKIP and passes. On a copy of src/__fixtures__/reverse-engineer-servers (Shop.SqlServer and Shop.Postgres: C# libraries without
// Entity Framework), with a throwaway HOME (efcpt goes into the copy's tool manifest through the question).
// Per server, through the UI:
// - the schema: two tables, a view, and for SQL Server a stored procedure and a function, for PostgreSQL a function (efcpt lists
//   PostgreSQL's functions as stored procedures)
// - the wizard: the provider, the connection string; the objects grouped as efcpt names them ([dbo].[Customers], public.customers), the
//   tables and the view checked, the routines not; the routines checked by hand; ShopContext from the database's name; folder Entities
// - Generate: the provider package question (Microsoft.EntityFrameworkCore.SqlServer / Npgsql.EntityFrameworkCore.PostgreSQL 10.x), the
//   entity classes, the DbContext and the routines' classes in Entities with the namespace <project>.Entities, the package in the
//   project, `dotnet build`
// - a column added on the server: Refresh from Database writes it, the project still builds
// Restores from nuget.org; pulls the images when they are not there.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { platform } from 'node:process';
import { spawnSync } from 'node:child_process';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, findFrame, modal, editorTabs, waitForToast, clearToasts, isolateHome, sh, settle, part, check, rowByName,
} from './lib.mjs';

const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 600000 });
const dockerWorks = () => {
    if (platform === 'win32') return false;
    const info = docker('info', '--format', '{{.OSType}}');
    return info.status === 0 && info.stdout.trim() === 'linux';
};
if (!dockerWorks()) {
    console.log('SKIP  Reverse Engineer against SQL Server and PostgreSQL: no Docker with Linux containers here (Windows runners have none)');
    process.exit(0);
}

// Containers of an earlier run that was killed (its time budget ends the process without its exit handler)
for (const stale of docker('ps', '-a', '--filter', 'name=shinobi-check-', '--format', '{{.Names}}').stdout.split('\n').filter(Boolean)) {
    const pid = Number(/^shinobi-check-(?:sqlserver|postgres)-(\d+)-/.exec(stale)?.[1]);
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch { /* gone */ }
    if (pid && !alive) docker('rm', '-f', stale);
}

/** The containers this check started: removed at the end, also when it fails or is ended (its time budget) */
const containers = [];
const removeContainers = () => { for (const name of containers.splice(0)) docker('rm', '-f', name); };
process.on('exit', removeContainers);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { removeContainers(); process.exit(1); });

const PASSWORD = 'Shinobi_Check_9f3!';
/** Starts a container with the port published on a free port of 127.0.0.1; returns its name and that port */
function startContainer(kind, image, port, env) {
    const name = `shinobi-check-${kind}-${process.pid}-${Date.now()}`;
    containers.push(name);
    const run = docker('run', '-d', '--name', name, '-p', `127.0.0.1::${port}`, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image);
    if (run.status !== 0) throw new Error(`docker run ${image} failed: ${run.stderr}`);
    const published = docker('port', name, `${port}/tcp`).stdout.trim().split('\n')[0];
    return { name, port: Number(published.split(':').pop()) };
}

const SERVERS = [
    {
        key: 'sqlserver', project: 'Shop.SqlServer', providerLabel: 'SQL Server', image: 'mcr.microsoft.com/mssql/server:2022-latest', port: 1433,
        env: { ACCEPT_EULA: 'Y', MSSQL_SA_PASSWORD: PASSWORD, MSSQL_MEMORY_LIMIT_MB: '1024' },
        query: (name, sql, database = 'Shop') => docker('exec', name, '/opt/mssql-tools18/bin/sqlcmd', '-C', '-b', '-S', 'localhost', '-U', 'sa', '-P', PASSWORD, '-d', database, '-Q', sql),
        create: c => {
            c.query('CREATE DATABASE Shop', 'master');
            return c.query(`CREATE TABLE dbo.Customers (Id int PRIMARY KEY, Name nvarchar(50) NOT NULL);
                CREATE TABLE dbo.Orders (Id int PRIMARY KEY, CustomerId int NOT NULL REFERENCES dbo.Customers(Id), Total decimal(10,2) NOT NULL);
                EXEC('CREATE VIEW dbo.BigOrders AS SELECT Id, Total FROM dbo.Orders WHERE Total > 100');
                EXEC('CREATE PROCEDURE dbo.GetCustomers AS SELECT Id, Name FROM dbo.Customers');
                EXEC('CREATE FUNCTION dbo.Twice(@x int) RETURNS int AS BEGIN RETURN @x * 2 END');`);
        },
        addColumn: c => c.query('ALTER TABLE dbo.Customers ADD Phone nvarchar(20) NULL'),
        ready: c => c.query('SELECT 1', 'master').status === 0,
        connection: port => `Server=127.0.0.1,${port};Database=Shop;User Id=sa;Password=${PASSWORD};TrustServerCertificate=True`,
        objects: ['# Tables', '[dbo].[Customers] [x]', '[dbo].[Orders] [x]', '# Views', '[dbo].[BigOrders] [x]', '# Stored Procedures', '[dbo].[GetCustomers] [ ]', '# Functions', '[dbo].[Twice] [ ]'],
        routines: ['[dbo].[GetCustomers]', '[dbo].[Twice]'],
        files: ['ShopContext', 'Customer', 'Order', 'BigOrder', 'ShopContextProcedures', 'GetCustomersResult', 'ShopContext.Functions'],
        package: 'Microsoft.EntityFrameworkCore.SqlServer',
    },
    {
        key: 'postgres', project: 'Shop.Postgres', providerLabel: 'PostgreSQL', image: 'postgres:17-alpine', port: 5432,
        env: { POSTGRES_PASSWORD: PASSWORD, POSTGRES_DB: 'shop' },
        query: (name, sql) => docker('exec', name, 'psql', '-U', 'postgres', '-d', 'shop', '-v', 'ON_ERROR_STOP=1', '-c', sql),
        create: c => c.query(`CREATE TABLE customers (id int PRIMARY KEY, name text NOT NULL);
            CREATE TABLE orders (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers(id), total numeric(10,2) NOT NULL);
            CREATE VIEW big_orders AS SELECT id, total FROM orders WHERE total > 100;
            CREATE FUNCTION twice(x int) RETURNS int AS 'SELECT x * 2' LANGUAGE sql;`),
        addColumn: c => c.query('ALTER TABLE customers ADD COLUMN phone text'),
        // pg_isready answers before the init scripts are done: a query on the database it creates
        ready: c => c.query('SELECT 1').status === 0,
        connection: port => `Host=127.0.0.1;Port=${port};Database=shop;Username=postgres;Password=${PASSWORD}`,
        objects: ['# Tables', 'public.customers [x]', 'public.orders [x]', '# Views', 'public.big_orders [x]', '# Stored Procedures', 'public.twice [ ]'],
        routines: ['public.twice'],
        files: ['ShopContext', 'Customer', 'Order', 'BigOrder', 'ShopContextFunctions', 'twiceResult'],
        package: 'Npgsql.EntityFrameworkCore.PostgreSQL',
    },
];

// The servers first (pulling SQL Server's image takes a while on a fresh runner), while nothing else runs
for (const server of SERVERS) {
    if (docker('image', 'inspect', server.image).status !== 0) {
        const pull = docker('pull', '-q', server.image);
        if (pull.status !== 0) throw new Error(`docker pull ${server.image} failed: ${pull.stderr}`);
    }
    Object.assign(server, startContainer(server.key, server.image, server.port, server.env));
    server.query = server.query.bind(null, server.name);
}
for (const server of SERVERS) {
    let ready = false;
    for (let i = 0; i < 90 && !ready; i++) {
        ready = server.ready(server);
        if (!ready) await new Promise(resolve => setTimeout(resolve, 2000)); // deliberate: the pause of the readiness polling loop above (up to 3 minutes)
    }
    const created = ready && server.create(server);
    check(`${server.providerLabel} runs in its container (${server.name}, port ${server.port}) with the schema`, ready && created?.status === 0, created ? `${created.stdout}${created.stderr}` : 'not ready in 3 minutes');
}

const ws = prepareFixture('reverse-engineer-servers');
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';

const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const namespaceOf = file => /^\s*namespace\s+([\w.]+)/m.exec(read(file))?.[1];

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    /** Entity Framework > <item> of a project, opening the submenu until it is open */
    const efMenu = async (project, label) => {
        const menus = win.locator('.context-view .monaco-menu:visible');
        const itemIn = (menu, text) => menu.locator('.action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).last();
        await rowByName(tree, project).click({ button: 'right' });
        await menus.first().waitFor({ timeout: 8000 });
        await win.waitForTimeout(600);
        const sub = itemIn(menus.first(), 'Entity Framework');
        for (let i = 0; i < 4 && await menus.count() < 2; i++) {
            if (i > 0) {
                const box = await sub.boundingBox();
                if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
                await win.waitForTimeout(300);
            }
            await sub.hover();
            if (i > 0) await win.keyboard.press('ArrowRight');
            for (let j = 0; j < 20 && await menus.count() < 2; j++) await win.waitForTimeout(150);
        }
        const item = itemIn(menus.last(), label);
        await item.waitFor({ timeout: 8000 });
        await win.waitForTimeout(400);
        await item.click();
    };
    /** The next modal dialog, after VS Code's own keyring question (Linux without a keyring) is answered */
    const nextModal = async seconds => {
        let box = await modal(win, seconds);
        if (/OS keyring couldn't be identified/.test(box?.text ?? '')) {
            await box.press('Use weaker encryption');
            box = await modal(win, seconds);
        }
        return box;
    };
    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);
    let efcptAsked = false;

    for (const server of SERVERS) {
        const dir = join(ws.folder, server.project);
        const entities = join(dir, 'Entities');

        await part(`${server.key}: reverse engineer`, async () => {
            await efMenu(server.project, 'Reverse Engineer...');
            const wiz = await findFrame(win, new RegExp(`into ${server.project.replace('.', '\\.')} from a database`), 60);
            await wiz.locator('#provider').click();
            await wiz.getByRole('option', { name: server.providerLabel, exact: true }).click();
            await wiz.locator('#connection').fill(server.connection(server.port));
            await wiz.getByRole('button', { name: 'Next', exact: true }).click();
            if (!efcptAsked) {
                const tool = await nextModal(120);
                check('efcpt is missing: install efcpt 10.x for the repository', !!tool && /Install efcpt 10\.\d+\.\d+ \(for EF Core 10\)/.test(tool.text), JSON.stringify(tool));
                await tool?.press('Install for this Repository');
                efcptAsked = true;
            }
            await wiz.getByRole('heading', { name: 'Choose Database Objects' }).waitFor({ timeout: 300000 });
            const list = await wiz.locator('ul.checklist li').evaluateAll(items => items.map(li => {
                const box = li.querySelector('input[type=checkbox]');
                return box ? `${li.textContent.trim()}${box.checked ? ' [x]' : ' [ ]'}` : `# ${li.textContent.trim()}`;
            }));
            check(`${server.providerLabel}: the tables, the view and the routines as efcpt names them, grouped; the routines not checked`, JSON.stringify(list) === JSON.stringify(server.objects), JSON.stringify(list));
            for (const routine of server.routines) await wiz.getByLabel(routine, { exact: true }).check();
            await wiz.getByRole('button', { name: 'Next', exact: true }).click();
            await wiz.getByRole('heading', { name: 'Options' }).waitFor({ timeout: 15000 });
            check(`${server.providerLabel}: ShopContext from the database's name, the project's namespace`,
                await wiz.locator('#contextName').inputValue() === 'ShopContext' && await wiz.locator('#rootNamespace').inputValue() === server.project,
                `${await wiz.locator('#contextName').inputValue()} / ${await wiz.locator('#rootNamespace').inputValue()}`);
            await wiz.locator('#entitiesPath').fill('Entities');
            await wiz.getByRole('button', { name: 'Generate', exact: true }).click();

            const pkg = await nextModal(300);
            check(`${server.providerLabel}: asks before adding ${server.package} 10.x`, !!pkg && new RegExp(`The generated code needs the ${server.providerLabel} provider package\\. Add it to ${server.project.replace('.', '\\.')}\\?`).test(pkg.text)
                && new RegExp(`${server.package.replace(/\./g, '\\.')} 10\\.\\d+\\.\\d+`).test(pkg.text), JSON.stringify(pkg));
            await pkg?.press('Add Package');

            const files = server.files.map(f => join(entities, `${f}.cs`));
            const expected = `${server.project}.Entities`;
            check(`${server.providerLabel}: the entities, the DbContext and the routines' classes in Entities/, namespace ${expected}`,
                await until(() => files.every(f => namespaceOf(f) === expected), 300), JSON.stringify(files.map(f => [f.split(/[\\/]/).pop(), namespaceOf(f)])) + ` in ${existsSync(entities) ? readdirSync(entities).join(', ') : 'no Entities'}`);
            check(`${server.providerLabel}: efpt.config.json lists the routines`, await until(() => server.routines.every(r => read(join(dir, 'efpt.config.json')).includes(`"Name": "${r}"`)), 30), read(join(dir, 'efpt.config.json')).slice(0, 1500));
            check(`${server.providerLabel}: ${server.package} is in the project`, await until(() => new RegExp(`<PackageReference Include="${server.package.replace(/\./g, '\\.')}" Version="10\\.`).test(read(join(dir, `${server.project}.csproj`))), 120),
                read(join(dir, `${server.project}.csproj`)));
            check(`${server.providerLabel}: says it is done`, !!await waitForToast(win, new RegExp(`The code of ${server.project.replace('.', '\\.')} was generated from the database`), 60));
            await clearToasts(win);
            check(`${server.providerLabel}: the tab is closed`, !(await editorTabs(win)).some(tab => /Reverse Engineer/.test(tab)), JSON.stringify(await editorTabs(win)));
            const build = await sh(ws, `dotnet build "${join(dir, `${server.project}.csproj`)}" 2>&1`);
            check(`${server.providerLabel}: ${server.project} builds`, /Build succeeded/.test(build) && / 0 Error\(s\)/.test(build), build.slice(-1500));
        });

        await part(`${server.key}: refresh`, async () => {
            const changed = server.addColumn(server);
            check(`${server.providerLabel}: a column added on the server`, changed.status === 0, `${changed.stdout}${changed.stderr}`);
            await settle(win, tree);
            await efMenu(server.project, 'Refresh from Database');
            const customer = join(entities, 'Customer.cs');
            check(`${server.providerLabel}: Refresh writes it into Customer.cs`, await until(() => /public string\? Phone \{ get; set; \}/.test(read(customer)), 300), read(customer));
            check(`${server.providerLabel}: says so`, !!await waitForToast(win, new RegExp(`The code of ${server.project.replace('.', '\\.')} was generated again from the database`), 60));
            await clearToasts(win);
            const build = await sh(ws, `dotnet build "${join(dir, `${server.project}.csproj`)}" 2>&1`);
            check(`${server.providerLabel}: ${server.project} still builds`, /Build succeeded/.test(build) && / 0 Error\(s\)/.test(build), build.slice(-1500));
        });
    }
} finally {
    await app.close();
    removeContainers();
}
