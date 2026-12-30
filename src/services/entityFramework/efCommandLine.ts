import { upperCaseDrive } from '../../core/windowsPath';
import { EfFormCommand, EfFormValues, takesConnection } from '../../types/efForm';

// The command lines of the Entity Framework form: what Run starts (a process, no shell) and what the form shows to copy.

/** What the EF Core command needs besides the form: `--framework` of a multi-targeted project, this machine's runtime, the temp script file */
export interface EfCoreExtras {
    readonly framework?: string;
    /** Bundle Migrations self-contained without a runtime picked: this machine's (the SDK needs one) */
    readonly thisRuntime?: string;
    /** Generate SQL Script without an output file: where the run writes it to open it in an editor */
    readonly scriptFile?: string;
}

const trimmed = (value: string) => value.trim();

/** `--project`, `--startup-project` (not when it is the project itself), `--context`, `--framework` */
function coreTarget(values: EfFormValues, framework: string | undefined): string[] {
    const startup = trimmed(values.startupProject);
    const context = trimmed(values.context);
    return [
        '--project', upperCaseDrive(values.project),
        ...(startup && startup !== values.project ? ['--startup-project', upperCaseDrive(startup)] : []),
        ...(context ? ['--context', context] : []),
        ...(framework ? ['--framework', framework] : []),
    ];
}

/** The `dotnet` arguments of an EF Core command (Visual Studio's Package Manager Console parameters as `dotnet ef` options) */
export function efCoreArgs(command: EfFormCommand, values: EfFormValues, extras: EfCoreExtras): string[] {
    const target = coreTarget(values, extras.framework);
    const connection = takesConnection(command, 'core') && trimmed(values.connection) ? ['--connection', trimmed(values.connection)] : [];
    const option = (name: string, value: string) => trimmed(value) ? [name, trimmed(value)] : [];
    switch (command) {
        case 'addMigration':
            return ['ef', 'migrations', 'add', trimmed(values.name), ...option('--output-dir', values.outputDir), ...option('--namespace', values.namespace), ...target];
        case 'removeMigration':
            return ['ef', 'migrations', 'remove', ...(values.force ? ['--force'] : []), ...target];
        case 'updateDatabase':
            return ['ef', 'database', 'update', ...(trimmed(values.target) ? [trimmed(values.target)] : []), ...connection, ...target];
        case 'generateScript': {
            const output = trimmed(values.output) ? upperCaseDrive(trimmed(values.output)) : extras.scriptFile;
            return ['ef', 'migrations', 'script', trimmed(values.from) || '0', ...(trimmed(values.to) ? [trimmed(values.to)] : []),
                ...(values.idempotent ? ['--idempotent'] : []), ...(output ? ['--output', output, '--prefix-output'] : []), ...target];
        }
        case 'listMigrations':
            return ['ef', 'migrations', 'list', ...connection, ...target];
        case 'bundleMigrations': {
            const runtime = trimmed(values.runtime) || (values.selfContained ? extras.thisRuntime : undefined);
            return ['ef', 'migrations', 'bundle', '--output', upperCaseDrive(trimmed(values.output)), '--force',
                ...(values.selfContained ? ['--self-contained'] : []), ...(runtime ? ['--target-runtime', runtime] : []), ...target];
        }
        case 'optimizeDbContext':
            return ['ef', 'dbcontext', 'optimize', '--output-dir', trimmed(values.outputDir), ...option('--namespace', values.namespace), ...target];
        case 'dropDatabase':
            // `--force`: Run asked first, naming the database
            return ['ef', 'database', 'drop', '--force', ...target];
        case 'checkPendingModelChanges':
            // EF Core 8 and later; exit code 1 when the model has changes that no migration has (#175)
            return ['ef', 'migrations', 'has-pending-model-changes', ...target];
        case 'dbContextInfo':
            return ['ef', 'dbcontext', 'info', ...target];
        case 'enableMigrations':
            // EF Core has none (its migrations need no configuration class); the menu offers it on EF6 projects only
            throw new Error('Enable Migrations is an EF6 command');
    }
}

/**
 * How ef6 runs for a project, found after its build (`ef6Tool.ts`): `dotnet exec ... ef6.dll` for .NET, `ef6.exe` for .NET Framework,
 * and the options the Package Manager Console passes (EntityFramework6.psm1)
 */
export interface Ef6Invocation {
    readonly file: string;
    /** The arguments before ef6's own (`exec --depsfile ... ef6.dll`); none for ef6.exe */
    readonly prefix: readonly string[];
    /** The built assembly of the DbContext project (`--assembly`) */
    readonly assembly: string;
    readonly projectDir: string;
    readonly language: 'C#' | 'VB';
    readonly rootNamespace?: string;
    /** The startup project's App.config or Web.config (`--config`: named connection strings, providers) */
    readonly config?: string;
    /** The startup project's App_Data (`--data-dir`, `|DataDirectory|`) */
    readonly dataDir?: string;
    /** Where it runs: the output folder, as in Visual Studio */
    readonly cwd: string;
}

/** The arguments of an EF6 command, after `invocation.file` */
export function ef6Args(command: EfFormCommand, values: EfFormValues, invocation: Ef6Invocation): string[] {
    const context = trimmed(values.context);
    const config = context ? ['--migrations-config', context] : [];
    const flag = (on: boolean, name: string) => on ? [name] : [];
    let own: string[];
    switch (command) {
        case 'enableMigrations':
            own = ['migrations', 'enable', ...(context ? ['--context', context] : []), ...(trimmed(values.migrationsDir) ? ['--migrations-dir', trimmed(values.migrationsDir)] : []),
                ...flag(values.auto, '--auto'), ...flag(values.force, '--force')];
            break;
        case 'addMigration':
            own = ['migrations', 'add', trimmed(values.name), ...flag(values.force, '--force'), ...flag(values.ignoreChanges, '--ignore-changes'), ...config];
            break;
        case 'updateDatabase':
            own = ['database', 'update', ...(trimmed(values.target) ? ['--target', trimmed(values.target)] : []), ...flag(values.force, '--force'), ...config];
            break;
        case 'generateScript':
            // Update-Database -Script: the SQL on standard output; from 0 ($InitialDatabase) it checks the history table (idempotent)
            own = ['database', 'update', '--script', '--source', trimmed(values.from) || '0', ...(trimmed(values.to) ? ['--target', trimmed(values.to)] : []), ...config];
            break;
        case 'listMigrations':
            own = ['migrations', 'list', ...config];
            break;
        default:
            throw new Error(`${command} is not an EF6 command`);
    }
    const connection = takesConnection(command, 'ef6') && trimmed(values.connection)
        ? ['--connection-string', trimmed(values.connection), '--connection-provider', trimmed(values.connectionProvider)]
        : [];
    return [
        ...invocation.prefix, ...own,
        '--assembly', invocation.assembly, '--project-dir', invocation.projectDir, '--language', invocation.language,
        ...(invocation.rootNamespace ? ['--root-namespace', invocation.rootNamespace] : []),
        ...(invocation.dataDir ? ['--data-dir', invocation.dataDir] : []),
        ...(invocation.config ? ['--config', invocation.config] : []),
        ...connection,
        // The script is read from the `data:` lines
        ...(command === 'generateScript' ? ['--no-color', '--prefix-output'] : []),
    ];
}

/** Arguments a POSIX shell takes as they are */
const POSIX_SAFE = /^[A-Za-z0-9_\-+=/:.,@%^]+$/;
/** Arguments PowerShell takes as they are (no `,` array, `@` splat, `$` variable, `;` statement, quotes, spaces) */
const POWERSHELL_SAFE = /^[A-Za-z0-9_\-+=/:.\\%^]+$/;

/**
 * The command as one line to copy into a terminal: on Windows for PowerShell (VS Code's default terminal there, and the Package
 * Manager Console), single quotes with `'` doubled and `&` before a quoted program; elsewhere POSIX single quotes
 */
export function commandLine(file: string, args: readonly string[], platform: NodeJS.Platform): string {
    if (platform === 'win32') {
        // PowerShell takes the typographic single quotes (\u2018 \u2019 \u201A \u201B) as `'` too: doubled as well
        const quote = (arg: string) => POWERSHELL_SAFE.test(arg) ? arg : `'${arg.replace(/['\u2018\u2019\u201A\u201B]/g, mark => mark + mark)}'`;
        const program = quote(file);
        return [program === file ? file : `& ${program}`, ...args.map(quote)].join(' ');
    }
    const quote = (arg: string) => POSIX_SAFE.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
    return [quote(file), ...args.map(quote)].join(' ');
}

/** The options whose value is a connection string: EF Core's `--connection`, EF6's `--connection-string` */
const CONNECTION_OPTIONS = new Set(['--connection', '--connection-string']);

/** Connection string keys whose value is a secret (compared in lower case without spaces) */
const SECRET_KEYS = new Set(['password', 'pwd', 'accountkey', 'sharedaccesskey', 'sharedaccesssignature', 'token', 'accesstoken']);

/** `key=value` pairs of a connection string; a value may be quoted with " or ' (the quote doubled inside) and then holds `;` */
const PAIR = /(^|;)(\s*)([^=;]+?)(\s*=\s*)("(?:[^"]|"")*"|'(?:[^']|'')*'|[^;]*)/g;

/**
 * The connection string with its secrets replaced by `***`: the values of Password, Pwd, AccountKey, SharedAccessKey,
 * SharedAccessSignature, Token and Access Token (any case), and the password of a URL's `user:password@`
 */
export function maskConnectionSecrets(connectionString: string): string {
    return connectionString
        .replace(PAIR, (pair, start: string, space: string, key: string, equals: string) =>
            SECRET_KEYS.has(key.replace(/\s+/g, '').toLowerCase()) ? `${start}${space}${key}${equals}***` : pair)
        .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@;]+:)[^\s/@;]+@/gi, '$1***@');
}

/** Whether the arguments pass a connection string (it can hold a password) */
export function connectionInArgs(args: readonly string[]): boolean {
    return args.some((arg, index) => CONNECTION_OPTIONS.has(arg) && index + 1 < args.length);
}

/** The command line as `commandLine` writes it, with the connection string's secrets masked */
export function maskedCommandLine(file: string, args: readonly string[], platform: NodeJS.Platform): string {
    return commandLine(file, args.map((arg, index) => index > 0 && CONNECTION_OPTIONS.has(args[index - 1]) ? maskConnectionSecrets(arg) : arg), platform);
}
