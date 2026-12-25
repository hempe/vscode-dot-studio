import { EMPTY_VALUES, EfFormCommand, EfFormValues, EfTool, INITIAL } from '../../types/efForm';

// What the Entity Framework form starts with and what it keeps for next time (workspace state, per solution). The connection
// string is kept apart, in VS Code's secret storage (it can hold a password).

export interface EfFormMemory {
    /** The startup project used last in the solution */
    readonly startupProject?: string;
    /** The tool used last per project (projects with EF Core and EF6) */
    readonly tools?: Readonly<Record<string, EfTool>>;
    /** The DbContext (EF6: migrations configuration) used last, per `<tool>|<project>` */
    readonly contexts?: Readonly<Record<string, string>>;
    /** The choices of each command used last */
    readonly commands?: Partial<Readonly<Record<EfFormCommand, Partial<EfFormValues>>>>;
}

/**
 * The fields each command remembers: choices that stay (folders, namespaces, the script's and bundle's options). Not the name,
 * the target migration, Force, Ignore changes: one-off, and dangerous to find prefilled
 */
export const REMEMBERED_FIELDS: Readonly<Record<EfFormCommand, readonly (keyof EfFormValues)[]>> = {
    addMigration: ['outputDir', 'namespace'],
    enableMigrations: ['migrationsDir', 'auto'],
    removeMigration: [],
    updateDatabase: [],
    generateScript: ['idempotent', 'output'],
    listMigrations: [],
    bundleMigrations: ['runtime', 'selfContained', 'output'],
    optimizeDbContext: ['outputDir', 'namespace'],
    dropDatabase: [],
    checkPendingModelChanges: [],
    dbContextInfo: [],
};

export const contextKey = (tool: EfTool, project: string) => `${tool}|${project}`;

export interface FormDefaultsInput {
    readonly command: EfFormCommand;
    /** The project the command was started on */
    readonly project: string;
    /** The tools it references, EF Core first */
    readonly tools: readonly EfTool[];
    readonly memory: EfFormMemory;
    /** The startup project before any is remembered: the solution's (#135), else the project itself when it can start ('' none) */
    readonly startupGuess: string;
    /** The projects the form offers as startup project */
    readonly startupChoices: readonly string[];
    /** Bundle Migrations: the file to start with (the solution's folder) */
    readonly bundleOutput: string;
    /** The connection string kept for the project, if any */
    readonly connection?: { readonly connection: string; readonly provider: string };
}

/** EF6's provider of a connection string without one: SQL Server, as in Visual Studio's examples */
export const DEFAULT_EF6_PROVIDER = 'System.Data.SqlClient';

export function formDefaults(input: FormDefaultsInput): EfFormValues {
    const { memory, project } = input;
    const remembered = memory.tools?.[project];
    const tool: EfTool = remembered && input.tools.includes(remembered) ? remembered : input.tools[0] ?? 'core';
    const startupProject = memory.startupProject && input.startupChoices.includes(memory.startupProject) ? memory.startupProject : input.startupGuess;
    const commandDefaults: Partial<EfFormValues> = {
        ...(input.command === 'optimizeDbContext' ? { outputDir: 'CompiledModels' } : {}),
        ...(input.command === 'bundleMigrations' ? { output: input.bundleOutput } : {}),
    };
    const fields = REMEMBERED_FIELDS[input.command];
    const fromMemory = Object.fromEntries(Object.entries(memory.commands?.[input.command] ?? {}).filter(([field]) => fields.includes(field as keyof EfFormValues)));
    return {
        ...EMPTY_VALUES,
        tool,
        project,
        startupProject,
        context: memory.contexts?.[contextKey(tool, project)] ?? '',
        from: INITIAL,
        connectionProvider: tool === 'ef6' ? DEFAULT_EF6_PROVIDER : '',
        ...commandDefaults,
        ...fromMemory,
        ...(input.connection ? { connection: input.connection.connection, connectionProvider: input.connection.provider || (tool === 'ef6' ? DEFAULT_EF6_PROVIDER : '') } : {}),
    };
}

/** The memory after Run (a new object; the old one is not changed) */
export function rememberForm(memory: EfFormMemory, command: EfFormCommand, values: EfFormValues): EfFormMemory {
    const choices = Object.fromEntries(REMEMBERED_FIELDS[command].map(field => [field, values[field]]));
    return {
        ...memory,
        startupProject: values.startupProject.trim() || memory.startupProject,
        tools: { ...memory.tools, [values.project]: values.tool },
        contexts: values.context.trim() ? { ...memory.contexts, [contextKey(values.tool, values.project)]: values.context.trim() } : memory.contexts,
        commands: { ...memory.commands, [command]: choices },
    };
}
