import { DbProvider } from '../../types/scaffolding';
import { PROVIDER_PACKAGES } from './scaffolders';

/**
 * Identity's DbContext left unregistered (#151): dotnet-aspnet-codegenerator 10.0's Identity scaffolder writes
 * `AddDefaultIdentity<...>().AddEntityFrameworkStores<TContext>()` into Program.cs, but leaves out `AddDbContext<TContext>(...)` when
 * Program.cs has AddDbContext lines already. The app then cannot be built in Development (the service provider is validated), and every
 * Entity Framework scaffolder after it fails, because the generator gets its DbContexts from the app's services ("Unable to resolve
 * service for type DbContextOptions<...>"). Read from the source text, before the generator runs.
 */
export interface UnregisteredIdentityContext {
    /** The file with AddEntityFrameworkStores (relative to the project, `Program.cs`) */
    readonly file: string;
    /** The DbContext as AddEntityFrameworkStores names it */
    readonly context: string;
    /** The line that registers it; undefined when the database provider cannot be told */
    readonly line?: string;
}

/** Comments and string literals blanked out (a registration in a comment does not count); the text keeps its length */
const withoutCommentsAndStrings = (source: string) =>
    source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|@"(?:[^"]|"")*"|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)'/g, match => match.replace(/[^\n]/g, ' '));

const shortName = (type: string) => type.trim().replace(/^global::/, '').split('.').pop() ?? '';

const USE_METHODS: Partial<Record<DbProvider, string>> = { sqlserver: 'UseSqlServer', sqlite: 'UseSqlite', postgres: 'UseNpgsql' };

/** The provider of a connection string as the generator writes them (SQLite `Data Source=x.db`, SQL Server `Server=...;Database=`, ...) */
function providerOfConnection(connection: string): DbProvider | undefined {
    if (/AccountEndpoint\s*=/i.test(connection)) {
        return 'cosmos';
    }
    if (/\b(Username|User\s*Name|Host)\s*=/i.test(connection)) {
        return 'postgres';
    }
    if (/^\s*(Data Source|Filename)\s*=[^;]*\.(db|sqlite3?)\s*;?\s*$/i.test(connection)) {
        return 'sqlite';
    }
    if (/\b(Server|Data Source)\s*=.*\b(Database|Initial Catalog)\s*=/i.test(connection)) {
        return 'sqlserver';
    }
    return undefined;
}

function connectionStringOf(appSettings: string, name: string): string {
    try {
        const value = JSON.parse(appSettings)?.ConnectionStrings?.[name];
        return typeof value === 'string' ? value : '';
    } catch {
        return '';
    }
}

/**
 * The DbContext that `AddEntityFrameworkStores<T>` names and no `AddDbContext<T>` (or a pool, factory or Aspire's `Add...DbContext<T>`)
 * registers, in the C# files given (the project's and those of the projects it references); undefined when there is none.
 * `appSettings`: appsettings.json's text, `providerPackages`: the package ids of the project (for the provider of the line)
 */
export function findUnregisteredIdentityContext(sources: readonly { file: string; text: string }[], appSettings: string,
    providerPackages: readonly string[]): UnregisteredIdentityContext | undefined {
    const code = sources.map(source => ({ file: source.file, text: source.text, code: withoutCommentsAndStrings(source.text) }));
    const registered = new Set(code.flatMap(source => [...source.code.matchAll(/\bAdd\w*DbContext\w*\s*<([^<>]*(?:<[^<>]*>[^<>]*)*)>\s*\(/g)]
        .flatMap(match => match[1].split(',').map(shortName))));
    for (const source of code) {
        for (const stores of source.code.matchAll(/\bAddEntityFrameworkStores\s*<\s*([\w.:]+)\s*>/g)) {
            const context = shortName(stores[1]);
            if (registered.has(context)) {
                continue;
            }
            return { file: source.file, context, line: registrationLine(source.text, source.code, context, appSettings, providerPackages) };
        }
    }
    return undefined;
}

/** `builder.Services.AddDbContext<T>(options => options.UseSqlite(connectionString));` in the style of the file */
function registrationLine(text: string, code: string, context: string, appSettings: string, providerPackages: readonly string[]): string | undefined {
    // The receiver of the Identity registration: `builder.Services` (Program.cs) or `services` (Startup.cs)
    const receiver = /\b((?:\w+\.)?\w+)\s*\.\s*Add(?:Default)?Identity(?:Core)?\s*</.exec(code)?.[1] ?? 'builder.Services';
    const configuration = receiver.endsWith('.Services') ? `${receiver.slice(0, -'.Services'.length)}.Configuration` : 'Configuration';
    // The generator's `var connectionString = builder.Configuration.GetConnectionString("<Context>Connection") ?? throw ...;`
    const variable = /\bvar\s+connectionString\s*=[^;]*?GetConnectionString\s*\(\s*"([^"]+)"/.exec(text);
    const name = variable?.[1] ?? `${context}Connection`;
    const provider = providerOfConnection(connectionStringOf(appSettings, name)) ?? onlyProvider(providerPackages);
    const use = provider && USE_METHODS[provider];
    if (!use) {
        return undefined;
    }
    const argument = variable ? 'connectionString' : `${configuration}.GetConnectionString("${name}")`;
    return `${receiver}.AddDbContext<${context}>(options => options.${use}(${argument}));`;
}

function onlyProvider(packageIds: readonly string[]): DbProvider | undefined {
    const ids = new Set(packageIds.map(id => id.toLowerCase()));
    const providers = (Object.keys(PROVIDER_PACKAGES) as DbProvider[]).filter(provider => ids.has(PROVIDER_PACKAGES[provider].toLowerCase()));
    return providers.length === 1 ? providers[0] : undefined;
}
