import { upperCaseDrive } from '../../core/windowsPath';

/** The `dotnet ef` actions of the Entity Framework menu */
export type EfAction = 'addMigration' | 'updateDatabase' | 'removeMigration' | 'generateScript' | 'updateDatabaseToMigration'
    | 'listMigrations' | 'bundleMigrations' | 'optimizeDbContext' | 'dropDatabase';

export interface EfTarget {
    /** The project with the DbContext and the migrations */
    readonly project: string;
    /** The project that supplies the connection string and the services (the web app); undefined: the project itself */
    readonly startupProject?: string;
    /** The DbContext, when the project has several */
    readonly context?: string;
    /** The target framework (`--framework`), for a multi-targeted project: EF Core 10's tools refuse one without it */
    readonly framework?: string;
}

/** The options that say which project, startup project and DbContext */
function targetOptions(target: EfTarget): string[] {
    return [
        '--project', upperCaseDrive(target.project),
        ...(target.startupProject ? ['--startup-project', upperCaseDrive(target.startupProject)] : []),
        ...(target.context ? ['--context', target.context] : []),
        ...(target.framework ? ['--framework', target.framework] : []),
    ];
}

/** `dotnet ef dbcontext list` (it builds the project) */
export function efDbContextListArgs(target: EfTarget): string[] {
    return ['ef', 'dbcontext', 'list', ...targetOptions(target)];
}

/**
 * The `--framework` of the commands: undefined unless the project or its startup project targets several frameworks; then the
 * startup project's (EF builds and runs it), the active one (Select Framework) when it targets that, else its first
 */
export function efFramework(projectFrameworks: readonly string[], startupFrameworks: readonly string[] | undefined, active: string | null | undefined): string | undefined {
    const startup = startupFrameworks ?? projectFrameworks;
    if (projectFrameworks.length <= 1 && startup.length <= 1) {
        return undefined;
    }
    return active && startup.includes(active) ? active : startup[0];
}

/** `dotnet` arguments of an action (run in the project's folder); `migrationName`: the new migration, or the one to update to */
export function efArgs(action: Exclude<EfAction, 'generateScript' | 'bundleMigrations' | 'optimizeDbContext'>, target: EfTarget, migrationName?: string): string[] {
    const options = targetOptions(target);
    switch (action) {
        case 'addMigration': return ['ef', 'migrations', 'add', migrationName ?? '', ...options];
        case 'updateDatabase': return ['ef', 'database', 'update', ...options];
        case 'updateDatabaseToMigration': return ['ef', 'database', 'update', migrationName ?? '', ...options];
        case 'removeMigration': return ['ef', 'migrations', 'remove', ...options];
        // Get-Migration: the migrations, "(Pending)" after those the database does not have yet
        case 'listMigrations': return ['ef', 'migrations', 'list', ...options];
        // Drop-Database; `--force`: the extension asked, naming the database
        case 'dropDatabase': return ['ef', 'database', 'drop', '--force', ...options];
    }
}

/** Where Optimize DbContext... writes the compiled model: a folder of the project, and its namespace (undefined: EF's, from the folder) */
export interface EfOptimize {
    readonly outputDir: string;
    readonly namespace?: string;
}

/**
 * `dotnet ef dbcontext optimize` (Optimize-DbContext -OutputDir -Namespace). Always with `--output-dir` (#109): without it, dotnet-ef 10
 * put the model of a DbContext in a sub-namespace (Shop.Web.Data) into /Data, at the root of the file system, and failed
 */
export function efOptimizeArgs(target: EfTarget, optimize: EfOptimize): string[] {
    return ['ef', 'dbcontext', 'optimize', '--output-dir', optimize.outputDir, ...(optimize.namespace ? ['--namespace', optimize.namespace] : []), ...targetOptions(target)];
}

/** Why a folder cannot take the compiled model: none given, or not inside the project */
export function outputFolderProblem(folder: string): 'empty' | 'outside' | undefined {
    // As it is used: trimmed; a segment `.. ` is `..` on Windows, which drops trailing spaces
    const trimmed = folder.trim();
    if (!trimmed) {
        return 'empty';
    }
    return /^([\\/]|[A-Za-z]:)/.test(trimmed) || trimmed.split(/[\\/]/).some(segment => segment.trim() === '..') ? 'outside' : undefined;
}

/** `dotnet ef dbcontext info` as JSON: the database a DbContext uses; `build: false` when the project was just built */
export function efContextInfoArgs(target: EfTarget, build: boolean): string[] {
    return ['ef', 'dbcontext', 'info', '--json', '--prefix-output', ...(build ? [] : ['--no-build']), ...targetOptions(target)];
}

export interface EfContextInfo {
    readonly providerName: string;
    readonly databaseName: string;
    readonly dataSource: string;
}

/** The database of `efContextInfoArgs`' output, or undefined (no JSON: EF failed) */
export function parseContextInfo(output: string): EfContextInfo | undefined {
    const json = output.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice('data:'.length)).join('\n');
    try {
        const info = JSON.parse(json) as Record<string, unknown>;
        const text = (value: unknown) => typeof value === 'string' ? value : '';
        return { providerName: text(info.providerName), databaseName: text(info.databaseName), dataSource: text(info.dataSource) };
    } catch {
        return undefined;
    }
}

/** The database as the question names it: SQLite's file (its database is always `main`), else the database and its server */
export function databaseLabel(info: EfContextInfo): { readonly name: string; readonly server?: string } {
    if (/sqlite/i.test(info.providerName)) {
        return { name: info.dataSource || info.databaseName };
    }
    return info.dataSource ? { name: info.databaseName, server: info.dataSource } : { name: info.databaseName };
}

/** How Bundle Migrations... builds: the file, the runtime (undefined: this machine's) and whether the .NET runtime goes in */
export interface EfBundle {
    readonly output: string;
    readonly runtime?: string;
    readonly selfContained?: boolean;
}

/** `dotnet ef migrations bundle` (Bundle-Migration): `--force` because the save dialog asked before replacing the file */
export function efBundleArgs(target: EfTarget, bundle: EfBundle): string[] {
    return ['ef', 'migrations', 'bundle', '--output', upperCaseDrive(bundle.output), '--force',
        ...(bundle.selfContained ? ['--self-contained'] : []), ...(bundle.runtime ? ['--target-runtime', bundle.runtime] : []), ...targetOptions(target)];
}

/** The runtimes a bundle is usually built for (servers and the developers' machines) */
export const BUNDLE_RUNTIMES = ['linux-x64', 'linux-arm64', 'linux-musl-x64', 'win-x64', 'win-arm64', 'osx-arm64', 'osx-x64'] as const;

/** The file name of a bundle: EF's default `efbundle`, an `.exe` for Windows */
export function bundleFileName(runtime: string): string {
    return runtime.startsWith('win') ? 'efbundle.exe' : 'efbundle';
}

/** The .NET runtime identifier of this machine (`process.platform`, `process.arch`) */
export function currentRuntime(platform: string, arch: string): string {
    const os = platform === 'win32' ? 'win' : platform === 'darwin' ? 'osx' : 'linux';
    return `${os}-${arch === 'ia32' ? 'x86' : arch}`;
}

/** The "migration" that stands for the empty database, before the first migration */
export const INITIAL_MIGRATION = '0';

/** A migration of `dotnet ef migrations list --json`; `applied` is undefined when the database could not be read */
export interface EfMigration {
    readonly id: string;
    readonly name: string;
    readonly applied?: boolean;
}

/**
 * `dotnet ef migrations list` as JSON. `--prefix-output` marks the JSON lines with `data:`, so build messages and
 * warnings (`info:`, `warn:`) can be told apart; `connect: false` (`--no-connect`) skips the database (whether a
 * migration is applied is then unknown); `build: false` when the project was just built.
 */
export function efMigrationsListArgs(target: EfTarget, how: { connect: boolean; build: boolean }): string[] {
    return ['ef', 'migrations', 'list', '--json', '--prefix-output',
        ...(how.connect ? [] : ['--no-connect']), ...(how.build ? [] : ['--no-build']), ...targetOptions(target)];
}

/** The migrations in the output of `efMigrationsListArgs`, oldest first; empty when there is no JSON in it */
export function parseMigrations(output: string): EfMigration[] {
    const json = output.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice('data:'.length)).join('\n');
    try {
        const parsed: unknown = JSON.parse(json);
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed
            .filter((m): m is { id: string; name?: unknown; applied?: unknown } => typeof m?.id === 'string')
            .map(m => ({ id: m.id, name: typeof m.name === 'string' ? m.name : m.id, applied: typeof m.applied === 'boolean' ? m.applied : undefined }));
    } catch {
        return [];
    }
}

/**
 * `dotnet ef migrations script <from> <to>` into a file: the script applies the migrations after `from` up to and
 * including `to` (`0`: from the empty database). An idempotent script checks the migrations history table before
 * each migration, for a database at any of them (SQLite cannot). `--no-build`: listing the migrations just built the
 * project; `--prefix-output`: a failure is an `error:` line (else only a stack trace says why).
 */
export function efScriptArgs(target: EfTarget, from: string, to: string, idempotent: boolean, output: string): string[] {
    return ['ef', 'migrations', 'script', from, to, ...(idempotent ? ['--idempotent'] : []), '--output', output, '--no-build', '--prefix-output', ...targetOptions(target)];
}

/**
 * Whether updating to `to` reverts applied migrations (their Down methods run; the data of their tables and columns
 * may be lost). When the database could not be read, anything but the last migration may go back.
 */
export function revertsDatabase(migrations: readonly EfMigration[], to: string): boolean {
    const target = to === INITIAL_MIGRATION ? -1 : migrations.findIndex(m => m.id === to);
    if (migrations.some(m => m.applied === undefined)) {
        return target < migrations.length - 1;
    }
    let lastApplied = -1;
    migrations.forEach((m, i) => { if (m.applied) { lastApplied = i; } });
    return target < lastApplied;
}

/** The file name of a generated script: the project and the migrations it goes between */
export function scriptFileName(project: string, from: string, to: string): string {
    return `${project}-${from}-${to}.sql`;
}

/** Why a migration name cannot be used (it becomes a C# class name), or undefined */
export function migrationNameProblem(name: string): 'empty' | 'notClassName' | undefined {
    if (!name.trim()) {
        return 'empty';
    }
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? undefined : 'notClassName';
}

/** The DbContext class names in the output of `dotnet ef dbcontext list` (build messages and the like are left out) */
export function parseDbContexts(output: string): string[] {
    return [...new Set(output.split(/\r?\n/).map(line => line.trim()).filter(line => /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)*$/.test(line)))];
}

/**
 * Which project supplies the startup of the tools: a project that can start is its own; a library (the usual place of
 * the DbContext) uses the solution's startup project. `needed` says there is none to use.
 */
export function efStartup(project: string, isExecutable: boolean, solutionStartup: string | null): { startupProject?: string; needed: boolean } {
    if (isExecutable) {
        return { needed: false };
    }
    if (solutionStartup && solutionStartup !== project) {
        return { startupProject: solutionStartup, needed: false };
    }
    return { needed: true };
}
