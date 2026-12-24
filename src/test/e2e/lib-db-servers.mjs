// Database servers for the Entity Framework checks (check-ef-reverse-engineer-servers.mjs, check-ef-servers.mjs, check-ef6-servers.mjs).
// Linux and macOS: SQL Server and PostgreSQL each in a throwaway Docker container (mcr.microsoft.com/mssql/server:2022-latest,
// postgres:17-alpine; named shinobi-check-<kind>-<pid>-<time>, on a free port Docker picks, removed at the end, also when the check fails
// or is ended by its budget; a later run removes those of a run that was killed). Windows: no Linux containers on GitHub's runners;
// SQL Server is LocalDB (`(localdb)\MSSQLLocalDB`, Visual Studio's SQL LocalDB component of the windows-latest image) and PostgreSQL the
// runner's own PostgreSQL 17 (its service is disabled on the image: started only on GitHub's runners, never on a developer's machine).
// A server that is not there says why (`skip`); the check then skips its parts with that reason.
// The queries that verify what the extension did go through the server's own client: sqlcmd and psql in the container, on Windows
// PowerShell's System.Data.SqlClient for LocalDB and the runner's psql.exe.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { platform } from 'node:process';
import { spawnSync } from 'node:child_process';

export const PASSWORD = 'Shinobi_Check_9f3!';

export const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 600000 });

/** Docker with Linux containers (none on GitHub's Windows runners) */
export function dockerWorks() {
    if (platform === 'win32') return false;
    const info = docker('info', '--format', '{{.OSType}}');
    return info.status === 0 && info.stdout.trim() === 'linux';
}

/** Removes the containers of an earlier run that was killed (its time budget ends the process without its exit handler) */
export function removeStaleContainers() {
    for (const stale of docker('ps', '-a', '--filter', 'name=shinobi-check-', '--format', '{{.Names}}').stdout.split('\n').filter(Boolean)) {
        const pid = Number(/^shinobi-check-(?:sqlserver|postgres)-(\d+)-/.exec(stale)?.[1]);
        let alive = false;
        try { process.kill(pid, 0); alive = true; } catch { /* gone */ }
        if (pid && !alive) docker('rm', '-f', stale);
    }
}

/** The containers this process started: removed at the end, also when it fails or is ended (its time budget) */
const containers = [];
export const removeContainers = () => { for (const name of containers.splice(0)) docker('rm', '-f', name); };
let handlersSet = false;
function removeOnExit() {
    if (handlersSet) return;
    handlersSet = true;
    process.on('exit', removeContainers);
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { removeContainers(); process.exit(1); });
}

/** Starts a container with the port published on a free port of 127.0.0.1; returns its name and that port */
export function startContainer(kind, image, port, env) {
    removeOnExit();
    if (docker('image', 'inspect', image).status !== 0) {
        const pull = docker('pull', '-q', image);
        if (pull.status !== 0) throw new Error(`docker pull ${image} failed: ${pull.stderr}`);
    }
    const name = `shinobi-check-${kind}-${process.pid}-${Date.now()}`;
    containers.push(name);
    const run = docker('run', '-d', '--name', name, '-p', `127.0.0.1::${port}`, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image);
    if (run.status !== 0) throw new Error(`docker run ${image} failed: ${run.stderr}`);
    const published = docker('port', name, `${port}/tcp`).stdout.trim().split('\n')[0];
    return { name, port: Number(published.split(':').pop()) };
}

/** The container images and how to reach them */
export const CONTAINERS = {
    sqlserver: {
        image: 'mcr.microsoft.com/mssql/server:2022-latest', port: 1433,
        env: { ACCEPT_EULA: 'Y', MSSQL_SA_PASSWORD: PASSWORD, MSSQL_MEMORY_LIMIT_MB: '1024' },
        /** sqlcmd in the container: rows as `a|b`, no header, no row count */
        query: (name, sql, database = 'master') => docker('exec', name, '/opt/mssql-tools18/bin/sqlcmd', '-C', '-b', '-S', 'localhost', '-U', 'sa', '-P', PASSWORD,
            '-d', database, '-h', '-1', '-W', '-s', '|', '-Q', `SET NOCOUNT ON; ${sql}`),
        connection: (port, database) => `Server=127.0.0.1,${port};Database=${database};User Id=sa;Password=${PASSWORD};TrustServerCertificate=True`,
    },
    postgres: {
        image: 'postgres:17-alpine', port: 5432,
        env: { POSTGRES_PASSWORD: PASSWORD, POSTGRES_DB: 'shop' },
        query: (name, sql, database = 'postgres') => docker('exec', name, 'psql', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|', '-c', sql),
        connection: (port, database) => `Host=127.0.0.1;Port=${port};Database=${database};Username=postgres;Password=${PASSWORD}`,
    },
};

/** Waits until `ready()` holds, at most `seconds` (a server in a fresh container takes 10-60 s) */
async function waitReady(ready, seconds = 180) {
    for (let i = 0; i < seconds / 2; i++) {
        if (ready()) return true;
        await new Promise(resolve => setTimeout(resolve, 2000)); // deliberate: the pause of the readiness polling loop
    }
    return false;
}

const lines = result => result.status === 0 ? result.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean) : undefined;

/** `{ ok, rows, text }` of a query: rows are the result's lines `a|b` (undefined when the query failed), text what the client printed */
const answer = result => ({ ok: result.status === 0, rows: lines(result) ?? [], text: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? String(result.error) : ''}` });

/** The SQL Server LocalDB tool of the windows image (on PATH, or in the SQL Server folder) */
function sqlLocalDb() {
    if (spawnSync('SqlLocalDB', ['info'], { encoding: 'utf8', timeout: 60000 }).status === 0) return 'SqlLocalDB';
    const root = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft SQL Server');
    const versions = existsSync(root) ? readdirSync(root).filter(d => /^\d+$/.test(d)).sort((a, b) => Number(b) - Number(a)) : [];
    return versions.map(v => join(root, v, 'Tools', 'Binn', 'SqlLocalDB.exe')).find(existsSync);
}

/** A query through Windows PowerShell's System.Data.SqlClient (.NET Framework), rows as `a|b`; the connection and SQL by environment */
function windowsSqlQuery(connection, sql) {
    const script = [
        '$c = New-Object System.Data.SqlClient.SqlConnection $env:SHINOBI_Q_CONNECTION; $c.Open()',
        '$q = $c.CreateCommand(); $q.CommandText = $env:SHINOBI_Q_SQL; $r = $q.ExecuteReader()',
        'do { while ($r.Read()) { $v = @(); for ($i = 0; $i -lt $r.FieldCount; $i++) { $v += [string]$r.GetValue($i) }; $v -join "|" } } while ($r.NextResult())',
        '$c.Close()',
    ].join('; ');
    return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${script}`],
        { encoding: 'utf8', timeout: 120000, env: { ...process.env, SHINOBI_Q_CONNECTION: connection, SHINOBI_Q_SQL: sql } });
}

/**
 * SQL Server: `{ label, where, connection(database), query(sql, database) -> { ok, rows, text } }`, or `{ skip }` with the reason.
 * Docker (Linux, macOS) or LocalDB (Windows).
 */
export async function sqlServer() {
    if (platform === 'win32') {
        const tool = sqlLocalDb();
        if (!tool) return { skip: 'no SQL Server LocalDB on this Windows (SqlLocalDB.exe not found; GitHub\'s windows-latest has it with Visual Studio)' };
        // Creates the default instance when it is missing, and starts it
        const start = spawnSync(tool, ['start', 'MSSQLLocalDB'], { encoding: 'utf8', timeout: 180000 });
        if (start.status !== 0) {
            const create = spawnSync(tool, ['create', 'MSSQLLocalDB', '-s'], { encoding: 'utf8', timeout: 180000 });
            if (create.status !== 0) return { skip: `SQL Server LocalDB did not start: ${start.stdout}${start.stderr}${create.stdout}${create.stderr}` };
        }
        const connection = database => `Server=(localdb)\\MSSQLLocalDB;Database=${database};Integrated Security=True;TrustServerCertificate=True`;
        const server = { key: 'sqlserver', label: 'SQL Server', where: 'LocalDB (localdb)\\MSSQLLocalDB', connection, query: (sql, database = 'master') => answer(windowsSqlQuery(connection(database), sql)) };
        if (!await waitReady(() => server.query('SELECT 1').ok, 120)) return { skip: `SQL Server LocalDB does not answer: ${server.query('SELECT 1').text}` };
        return server;
    }
    if (!dockerWorks()) return { skip: 'no Docker with Linux containers here' };
    removeStaleContainers();
    const c = CONTAINERS.sqlserver;
    const { name, port } = startContainer('sqlserver', c.image, c.port, c.env);
    const server = { key: 'sqlserver', label: 'SQL Server', where: `container ${name}, port ${port}`, name, port, connection: database => c.connection(port, database), query: (sql, database) => answer(c.query(name, sql, database)) };
    if (!await waitReady(() => server.query('SELECT 1').ok)) return { skip: `SQL Server did not start in its container in 3 minutes: ${server.query('SELECT 1').text}` };
    return server;
}

/** The PostgreSQL of GitHub's windows image (service postgresql-x64-17, user postgres, password root; PGBIN names its bin folder) */
const WINDOWS_POSTGRES = { service: 'postgresql-x64-17', password: 'root' };

/**
 * PostgreSQL: `{ label, where, connection(database), query(sql, database) -> { ok, rows, text } }`, or `{ skip }` with the reason.
 * Docker (Linux, macOS) or the runner's own server (Windows on GitHub only: its service is started).
 */
export async function postgres() {
    if (platform === 'win32') {
        const psql = process.env.PGBIN && join(process.env.PGBIN, 'psql.exe');
        if (!psql || !existsSync(psql)) return { skip: 'no PostgreSQL on this Windows (PGBIN is not set; GitHub\'s windows-latest has PostgreSQL 17)' };
        if (process.env.GITHUB_ACTIONS !== 'true') return { skip: 'PostgreSQL on Windows only on GitHub\'s runners (the check starts its service there, never on a developer\'s machine)' };
        // Disabled on the image: allowed to start, then started (the runner is an administrator)
        const start = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            `Set-Service -Name ${WINDOWS_POSTGRES.service} -StartupType Manual; Start-Service -Name ${WINDOWS_POSTGRES.service}`], { encoding: 'utf8', timeout: 180000 });
        const env = { ...process.env, PGPASSWORD: WINDOWS_POSTGRES.password };
        const query = (sql, database = 'postgres') => answer(spawnSync(psql, ['-h', '127.0.0.1', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|', '-c', sql],
            { encoding: 'utf8', timeout: 120000, env }));
        const server = {
            key: 'postgres', label: 'PostgreSQL', where: `the runner's PostgreSQL (${WINDOWS_POSTGRES.service})`, query,
            connection: database => `Host=127.0.0.1;Port=5432;Database=${database};Username=postgres;Password=${WINDOWS_POSTGRES.password}`,
        };
        if (!await waitReady(() => query('SELECT 1').ok, 120)) return { skip: `PostgreSQL did not start (${start.stdout}${start.stderr}): ${query('SELECT 1').text}` };
        return server;
    }
    if (!dockerWorks()) return { skip: 'no Docker with Linux containers here' };
    removeStaleContainers();
    const c = CONTAINERS.postgres;
    const { name, port } = startContainer('postgres', c.image, c.port, c.env);
    const server = { key: 'postgres', label: 'PostgreSQL', where: `container ${name}, port ${port}`, name, port, connection: database => c.connection(port, database), query: (sql, database) => answer(c.query(name, sql, database)) };
    // pg_isready answers before the init scripts are done: a query on the database they create
    if (!await waitReady(() => server.query('SELECT 1', 'shop').ok)) return { skip: `PostgreSQL did not start in its container in 3 minutes: ${server.query('SELECT 1').text}` };
    return server;
}

/** The tables of a database (SQL Server: dbo's; PostgreSQL: public's), or undefined when it cannot be read (no such database) */
export function tablesOf(server, database) {
    const sql = server.key === 'sqlserver'
        ? 'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = \'BASE TABLE\' ORDER BY TABLE_NAME'
        : 'SELECT table_name FROM information_schema.tables WHERE table_schema = \'public\' ORDER BY table_name';
    const result = server.query(sql, database);
    return result.ok ? result.rows : undefined;
}

/** Whether the server has the database */
export function databaseExists(server, database) {
    const result = server.key === 'sqlserver'
        ? server.query(`SELECT name FROM sys.databases WHERE name = '${database}'`)
        : server.query(`SELECT datname FROM pg_database WHERE datname = '${database}'`);
    return result.ok && result.rows.includes(database);
}
