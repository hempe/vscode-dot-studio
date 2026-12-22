// Reverse Engineer (database-first) as EF Core Power Tools does it: its `efpt.config.json` (the file Power Tools for Visual Studio
// writes into the project, so a team mixing Visual Studio and VS Code shares one), and its cross-platform engine, the `efcpt` tool
// (ErikEJ.EFCorePowerTools.Cli), which reads its own `efcpt-config.json`: each run gets one made from efpt.config.json.
// No vscode or Node imports: the wizard (webview) uses the options too.

/** The database providers of the wizard */
export type EfProvider = 'sqlserver' | 'sqlite' | 'postgres';

export const EF_PROVIDERS: readonly EfProvider[] = ['sqlserver', 'sqlite', 'postgres'];

/** Product names, not translated */
export const EF_PROVIDER_NAMES: Readonly<Record<EfProvider, string>> = { sqlserver: 'SQL Server', sqlite: 'SQLite', postgres: 'PostgreSQL' };

/** The provider package the generated code needs */
export const EF_PROVIDER_PACKAGES: Readonly<Record<EfProvider, string>> = {
    sqlserver: 'Microsoft.EntityFrameworkCore.SqlServer',
    sqlite: 'Microsoft.EntityFrameworkCore.Sqlite',
    postgres: 'Npgsql.EntityFrameworkCore.PostgreSQL',
};

/** efcpt's names of the providers */
const EFCPT_PROVIDERS: Readonly<Record<EfProvider, string>> = { sqlserver: 'mssql', sqlite: 'sqlite', postgres: 'postgres' };

export const EFCPT_TOOL = 'ErikEJ.EFCorePowerTools.Cli';
export const EFCPT_COMMAND = 'efcpt';

export type DbObjectType = 'table' | 'view' | 'procedure' | 'function';

/** A table, view, stored procedure or function, by its name as Power Tools writes it (`[dbo].[Orders]`; SQLite: `Orders`) */
export interface DbObject {
    readonly name: string;
    readonly type: DbObjectType;
}

/** Power Tools' `ObjectType` numbers */
const OBJECT_TYPES: Readonly<Record<DbObjectType, number>> = { table: 0, procedure: 1, function: 2, view: 3 };
const TYPE_ORDER: readonly DbObjectType[] = ['table', 'view', 'procedure', 'function'];
/** The lists of efcpt-config.json */
const CLI_LISTS: Readonly<Record<DbObjectType, string>> = { table: 'tables', view: 'views', procedure: 'stored-procedures', function: 'functions' };

export type GenerateWhat = 'all' | 'dbcontext' | 'entities';
const GENERATE: readonly GenerateWhat[] = ['all', 'dbcontext', 'entities'];

/** The options of the wizard (Power Tools' "Generate EF Core Model" dialog) */
export interface ReverseEngineerOptions {
    readonly contextName: string;
    /** The project's namespace the others start with (`ProjectRootNamespace`) */
    readonly rootNamespace: string;
    /** The folder of the entity classes, relative to the project (`OutputPath`) */
    readonly entitiesPath: string;
    /** The folder of the DbContext (`OutputContextPath`); empty: the entities' folder */
    readonly contextPath: string;
    /** After the root namespace (`ModelNamespace`); empty: the root namespace and the folders */
    readonly modelNamespace: string;
    readonly contextNamespace: string;
    /** Attributes on the entities where they can configure the model; else only the fluent API in OnModelCreating */
    readonly dataAnnotations: boolean;
    /** Plural DbSet names, singular entity names (`UseInflector`) */
    readonly pluralize: boolean;
    readonly nullableReferences: boolean;
    /** The table and column names as they are in the database */
    readonly useDatabaseNames: boolean;
    /** OnConfiguring with the connection string in the DbContext */
    readonly includeConnectionString: boolean;
    readonly generate: GenerateWhat;
}

export function defaultOptions(rootNamespace: string, contextName: string): ReverseEngineerOptions {
    return {
        contextName, rootNamespace, entitiesPath: 'Models', contextPath: '', modelNamespace: '', contextNamespace: '',
        dataAnnotations: false, pluralize: true, nullableReferences: true, useDatabaseNames: false, includeConnectionString: false, generate: 'all',
    };
}

export type EfptConfig = Record<string, unknown>;

/** How the file is written: Power Tools writes a byte order mark; the line endings are those of the file */
export interface EfptFormat {
    readonly bom: boolean;
    readonly eol: string;
}

/** The file is JSON, but not an object (the caller says so in the user's language) */
export class EfptNotAnObjectError extends Error { }

export function parseEfptConfig(text: string): { config: EfptConfig; format: EfptFormat } {
    const bom = text.startsWith('﻿');
    const parsed: unknown = JSON.parse(bom ? text.slice(1) : text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new EfptNotAnObjectError();
    }
    return { config: parsed as EfptConfig, format: { bom, eol: text.includes('\r\n') ? '\r\n' : '\n' } };
}

/** Keys in ordinal order, as .NET's DataContractJsonSerializer writes them */
function sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sortKeys);
    }
    if (value && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        return Object.fromEntries(entries.map(([key, item]) => [key, sortKeys(item)]));
    }
    return value;
}

/** The file as Power Tools writes it: keys in ordinal order, indented by three spaces */
export function serializeEfptConfig(config: EfptConfig, format: EfptFormat): string {
    const json = JSON.stringify(sortKeys(config), null, 3).replace(/\n/g, format.eol);
    return (format.bom ? '﻿' : '') + json;
}

/** A new file with Power Tools' defaults (ReverseEngineerOptions of RevEng.Shared) */
export function newEfptConfig(): EfptConfig {
    return {
        CodeGenerationMode: 6, ContextClassName: null, ContextNamespace: null, FilterSchemas: false, IncludeConnectionString: false,
        ModelNamespace: null, OutputContextPath: null, OutputPath: 'Models', PreserveCasingWithRegex: true, ProjectRootNamespace: null,
        Schemas: null, SelectedHandlebarsLanguage: 2, SelectedToBeGenerated: 0, T4TemplatePath: null, Tables: [], UiHint: null,
        UncountableWords: null, UseAsyncStoredProcedureCalls: true, UseBoolPropertiesWithoutDefaultSql: false, UseDatabaseNames: false,
        UseDatabaseNamesForRoutines: true, UseDateOnlyTimeOnly: true, UseDbContextSplitting: false, UseDecimalDataAnnotationForSprocResult: true,
        UseFluentApiOnly: true, UseHandleBars: false, UseHierarchyId: false, UseInflector: true, UseInternalAccessModifiersForSprocsAndFunctions: false,
        UseLegacyPluralizer: false, UseManyToManyEntity: false, UseNoDefaultConstructor: false, UseNoNavigations: false, UseNoObjectFilter: false,
        UseNodaTime: false, UseNullableReferences: true, UsePrefixNavigationNaming: false, UseSchemaFolders: false, UseSchemaNamespaces: false,
        UseSpatial: false, UseT4: false, UseT4Split: false,
    };
}

const str = (value: unknown, fallback: string) => typeof value === 'string' ? value : fallback;
const bool = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
const nullIfEmpty = (value: string) => value.trim() ? value.trim() : null;

export function optionsFromConfig(config: EfptConfig, defaults: ReverseEngineerOptions): ReverseEngineerOptions {
    return {
        contextName: str(config.ContextClassName, defaults.contextName),
        rootNamespace: str(config.ProjectRootNamespace, defaults.rootNamespace),
        entitiesPath: str(config.OutputPath, defaults.entitiesPath),
        contextPath: str(config.OutputContextPath, defaults.contextPath),
        modelNamespace: str(config.ModelNamespace, defaults.modelNamespace),
        contextNamespace: str(config.ContextNamespace, defaults.contextNamespace),
        dataAnnotations: !bool(config.UseFluentApiOnly, !defaults.dataAnnotations),
        pluralize: bool(config.UseInflector, defaults.pluralize),
        nullableReferences: bool(config.UseNullableReferences, defaults.nullableReferences),
        useDatabaseNames: bool(config.UseDatabaseNames, defaults.useDatabaseNames),
        includeConnectionString: bool(config.IncludeConnectionString, defaults.includeConnectionString),
        generate: typeof config.SelectedToBeGenerated === 'number' && GENERATE[config.SelectedToBeGenerated] ? GENERATE[config.SelectedToBeGenerated] : defaults.generate,
    };
}

interface TableEntry { Name: string; ObjectType: number; [key: string]: unknown }

const tableEntries = (config: EfptConfig): TableEntry[] => (Array.isArray(config.Tables) ? config.Tables : [])
    .filter((t): t is TableEntry => typeof t?.Name === 'string' && typeof t?.ObjectType === 'number');

const typeOf = (objectType: number): DbObjectType | undefined => TYPE_ORDER.find(type => OBJECT_TYPES[type] === objectType);

export function selectionFromConfig(config: EfptConfig): DbObject[] {
    return tableEntries(config).flatMap(entry => {
        const type = typeOf(entry.ObjectType);
        return type ? [{ name: entry.Name, type }] : [];
    });
}

/** Power Tools' `CodeGenerationMode` of an EF Core major: 4 and 5 for EF Core 8 and 9 (Power Tools moves them to 10), 6 for 10, 7 for 11 */
export function codeGenerationMode(efMajor: number | undefined): number {
    if (efMajor === undefined || efMajor === 10) {
        return 6;
    }
    return efMajor <= 8 ? 4 : efMajor === 9 ? 5 : 6 + (efMajor - 10);
}

/**
 * The file with the choices of the wizard; what it does not ask stays as it is. Objects that stay selected keep their entry
 * (excluded columns, mapped types); the list is in Power Tools' order: tables, views, procedures, functions.
 */
export function applyToConfig(config: EfptConfig, options: ReverseEngineerOptions, objects: readonly DbObject[], efMajor: number | undefined): EfptConfig {
    const existing = tableEntries(config);
    const tables = TYPE_ORDER.flatMap(type => objects.filter(o => o.type === type).map((o): TableEntry =>
        existing.find(e => e.Name === o.name && e.ObjectType === OBJECT_TYPES[type]) ?? { Name: o.name, ObjectType: OBJECT_TYPES[type] }));
    return {
        ...config,
        CodeGenerationMode: codeGenerationMode(efMajor),
        ContextClassName: options.contextName.trim(),
        ProjectRootNamespace: options.rootNamespace.trim(),
        OutputPath: options.entitiesPath.trim() || 'Models',
        OutputContextPath: nullIfEmpty(options.contextPath),
        ModelNamespace: nullIfEmpty(options.modelNamespace),
        ContextNamespace: nullIfEmpty(options.contextNamespace),
        UseFluentApiOnly: !options.dataAnnotations,
        UseInflector: options.pluralize,
        UseNullableReferences: options.nullableReferences,
        UseDatabaseNames: options.useDatabaseNames,
        IncludeConnectionString: options.includeConnectionString,
        SelectedToBeGenerated: GENERATE.indexOf(options.generate),
        Tables: tables,
    };
}

const forwardSlashes = (value: unknown) => typeof value === 'string' ? value.replace(/\\/g, '/') : null;
const words = (value: unknown) => Array.isArray(value) ? value : null;

/** The entry of an object in efcpt-config.json, with what Power Tools keeps per object */
function cliEntry(entry: TableEntry): Record<string, unknown> {
    return {
        name: entry.Name,
        ...(Array.isArray(entry.ExcludedColumns) && entry.ExcludedColumns.length > 0 ? { excludedColumns: entry.ExcludedColumns } : {}),
        ...(Array.isArray(entry.ExcludedIndexes) && entry.ExcludedIndexes.length > 0 ? { excludedIndexes: entry.ExcludedIndexes } : {}),
        ...(typeof entry.MappedType === 'string' && entry.MappedType ? { 'mapped-type': entry.MappedType } : {}),
        ...(entry.UseLegacyResultSetDiscovery === true ? { 'use-legacy-resultset-discovery': true } : {}),
        ...(entry.GenerateEmptyResultType === true ? { 'generate-empty-result-type': true } : {}),
    };
}

/**
 * efcpt-config.json for one run of efcpt: the same choices (CliConfigMapper of RevEng.Shared maps them back), only the listed objects
 * (`refresh-object-lists` off, so efcpt neither adds new ones nor rewrites the file), and files of objects no longer generated deleted
 */
export function toCliConfig(config: EfptConfig): Record<string, any> {
    const d = newEfptConfig();
    const b = (key: string) => bool(config[key], d[key] as boolean);
    const entries = tableEntries(config);
    const list = (type: DbObjectType) => entries.filter(e => e.ObjectType === OBJECT_TYPES[type]).map(cliEntry);
    const irregular = Array.isArray(config.IrregularWords) ? config.IrregularWords as { Singular?: string; Plural?: string; MatchEnding?: boolean }[] : null;
    const rules = (value: unknown) => Array.isArray(value) ? (value as { Rule?: string; Replacement?: string }[]).map(r => ({ rule: r.Rule, replacement: r.Replacement })) : null;
    const generated = typeof config.SelectedToBeGenerated === 'number' ? GENERATE[config.SelectedToBeGenerated] ?? 'all' : 'all';
    return {
        'code-generation': {
            'refresh-object-lists': false,
            'soft-delete-obsolete-files': true,
            type: generated,
            'enable-on-configuring': b('IncludeConnectionString'),
            'remove-defaultsql-from-bool-properties': b('UseBoolPropertiesWithoutDefaultSql'),
            't4-template-path': typeof config.T4TemplatePath === 'string' ? config.T4TemplatePath : null,
            'use-data-annotations': !b('UseFluentApiOnly'),
            'use-database-names': b('UseDatabaseNames'),
            'use-database-names-for-routines': b('UseDatabaseNamesForRoutines'),
            'use-decimal-data-annotation-for-sproc-results': b('UseDecimalDataAnnotationForSprocResult'),
            'use-inflector': b('UseInflector'),
            'use-internal-access-modifiers-for-sprocs-and-functions': b('UseInternalAccessModifiersForSprocsAndFunctions'),
            'use-legacy-inflector': b('UseLegacyPluralizer'),
            'use-many-to-many-entity': b('UseManyToManyEntity'),
            'use-max-size-for-string-input-parameters': bool(config.UseMaxSizeForStringInputParameters, false),
            'use-no-navigations-preview': b('UseNoNavigations'),
            'use-nullable-reference-types': b('UseNullableReferences'),
            'use-prefix-navigation-naming': b('UsePrefixNavigationNaming'),
            'use-typed-tvp-parameters': bool(config.UseTypedTvpParameters, true),
            'use-t4': b('UseT4'),
            'use-t4-split': b('UseT4Split'),
        },
        'file-layout': {
            'output-path': forwardSlashes(config.OutputPath) ?? 'Models',
            'output-dbcontext-path': forwardSlashes(config.OutputContextPath),
            'use-schema-folders-preview': b('UseSchemaFolders'),
            'use-schema-namespaces-preview': b('UseSchemaNamespaces'),
            'split-dbcontext-preview': b('UseDbContextSplitting'),
        },
        names: {
            'dbcontext-name': typeof config.ContextClassName === 'string' ? config.ContextClassName : null,
            'root-namespace': typeof config.ProjectRootNamespace === 'string' ? config.ProjectRootNamespace : null,
            'model-namespace': typeof config.ModelNamespace === 'string' ? config.ModelNamespace : null,
            'dbcontext-namespace': typeof config.ContextNamespace === 'string' ? config.ContextNamespace : null,
        },
        replacements: {
            'preserve-casing-with-regex': b('PreserveCasingWithRegex'),
            'uncountable-words': words(config.UncountableWords),
            'irregular-words': irregular?.map(w => ({ singular: w.Singular, plural: w.Plural, 'match-ending': w.MatchEnding ?? false })) ?? null,
            'plural-rules': rules(config.PluralRules),
            'singular-rules': rules(config.SingularRules),
        },
        'type-mappings': {
            'use-DateOnly-TimeOnly': b('UseDateOnlyTimeOnly'),
            'use-HierarchyId': b('UseHierarchyId'),
            'use-spatial': b('UseSpatial'),
            'use-NodaTime': b('UseNodaTime'),
            'use-pgvector': bool(config.UsePgvector, false),
        },
        tables: list('table'),
        views: list('view'),
        'stored-procedures': list('procedure'),
        functions: list('function'),
    };
}

/** Options of efpt.config.json that efcpt does not apply (Power Tools for Visual Studio does), when they differ from the default */
export function unsupportedOptions(config: EfptConfig): string[] {
    const differs: [string, boolean][] = [
        ['UseHandleBars', false], ['FilterSchemas', false], ['UseNoObjectFilter', false], ['UseAsyncStoredProcedureCalls', true], ['UseNoDefaultConstructor', false],
    ];
    return differs.filter(([key, normal]) => typeof config[key] === 'boolean' && config[key] !== normal).map(([key]) => key);
}

/** Power Tools' configuration files in a project folder: `efpt.config.json`, then `efpt.<name>.config.json` (Power Tools lets you pick one) */
export function configFileNames(files: readonly string[]): string[] {
    const configs = files.filter(file => /^efpt(\.[^.]+)?\.config\.json$/i.test(file));
    return configs.sort((a, b) => (a.toLowerCase() === 'efpt.config.json' ? -1 : 0) - (b.toLowerCase() === 'efpt.config.json' ? -1 : 0) || a.localeCompare(b));
}

/** `efcpt <connection> <provider> --input <efcpt-config.json> --output <project folder> --no-readme` */
export function efcptArgs(connection: string, provider: EfProvider, configFile: string, output: string): string[] {
    return [connection, EFCPT_PROVIDERS[provider], '--input', configFile, '--output', output, '--no-readme'];
}

/**
 * The configuration that reads the database's objects: efcpt adds every object it finds to the lists of a configuration with
 * `refresh-object-lists` and writes the file back; the wildcards exclude them all from the generation (it only writes a DbContext)
 */
export function schemaListConfig(): Record<string, any> {
    const none = () => [{ exclusionWildcard: '*' }];
    return {
        'code-generation': { 'refresh-object-lists': true, 'soft-delete-obsolete-files': false },
        names: { 'dbcontext-name': 'SchemaListContext', 'root-namespace': 'SchemaList' },
        tables: none(), views: none(), 'stored-procedures': none(), functions: none(),
    };
}

/** The objects in the configuration efcpt wrote back (see schemaListConfig) */
export function parseSchemaObjects(text: string): DbObject[] {
    const config = JSON.parse(text.replace(/^﻿/, '')) as Record<string, unknown>;
    return TYPE_ORDER.flatMap(type => {
        const list = config[CLI_LISTS[type]];
        return (Array.isArray(list) ? list : [])
            .filter((entry): entry is { name: string } => typeof entry?.name === 'string')
            .map(entry => ({ name: entry.name, type }));
    });
}

/** The efcpt major to install: the project's EF Core major, else its framework's, at most the newest there is */
export function efcptMajor(efMajor: number | undefined, frameworkMajor: number | undefined, available: readonly number[]): number | undefined {
    if (available.length === 0) {
        return undefined;
    }
    const newest = Math.max(...available);
    const wanted = efMajor ?? frameworkMajor;
    if (wanted === undefined || wanted > newest) {
        return newest;
    }
    return available.includes(wanted) ? wanted : newest;
}

/** A value of a connection string (`key=value;...`, keys without case) */
function connectionValue(connectionString: string, keys: readonly string[]): string | undefined {
    for (const part of connectionString.split(';')) {
        const at = part.indexOf('=');
        if (at > 0 && keys.includes(part.slice(0, at).trim().toLowerCase())) {
            return part.slice(at + 1).trim().replace(/^["']|["']$/g, '');
        }
    }
    return undefined;
}

/** The DbContext name for a database: its name (SQLite: the file's) in PascalCase and `Context` */
export function suggestContextName(connectionString: string, provider: EfProvider): string {
    let name = provider === 'sqlite'
        ? connectionValue(connectionString, ['data source', 'datasource', 'filename'])?.split(/[\\/]/).pop()?.replace(/\.[^.]*$/, '')
        : connectionValue(connectionString, ['database', 'initial catalog']);
    name = (name ?? '').split(/[^A-Za-z0-9]+/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join('');
    if (!name) {
        return 'DatabaseContext';
    }
    return `${/^\d/.test(name) ? '_' : ''}${name}Context`;
}

export function sqliteConnectionString(file: string): string {
    return `Data Source=${file}`;
}

export type OptionsProblem = 'identifier' | 'namespace' | 'path';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isNamespace = (value: string) => value.split('.').every(part => IDENTIFIER.test(part));
/** A folder in the project: relative, without `..`; checked as it is written (trimmed; Windows drops the spaces after `..`) */
const isProjectFolder = (value: string) => !!value.trim() && !/^([\\/]|[A-Za-z]:)/.test(value.trim()) && !value.trim().split(/[\\/]/).some(segment => segment.trim() === '..');

/** What is wrong with the options of the wizard, per field (nothing: they can be used) */
export function optionsProblems(options: ReverseEngineerOptions): Partial<Record<keyof ReverseEngineerOptions, OptionsProblem>> {
    const problems: Partial<Record<keyof ReverseEngineerOptions, OptionsProblem>> = {};
    if (!IDENTIFIER.test(options.contextName.trim())) {
        problems.contextName = 'identifier';
    }
    if (!isNamespace(options.rootNamespace.trim())) {
        problems.rootNamespace = 'namespace';
    }
    for (const key of ['modelNamespace', 'contextNamespace'] as const) {
        if (options[key].trim() && !isNamespace(options[key].trim())) {
            problems[key] = 'namespace';
        }
    }
    if (!isProjectFolder(options.entitiesPath)) {
        problems.entitiesPath = 'path';
    }
    if (options.contextPath.trim() && !isProjectFolder(options.contextPath)) {
        problems.contextPath = 'path';
    }
    return problems;
}
