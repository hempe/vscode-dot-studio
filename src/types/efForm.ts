// The Entity Framework form (a tab per command, Visual Studio's Package Manager Console parameters): what the webview and the
// extension send each other, and the field rules both use. Browser-safe: no vscode, no Node.
import { MessageSchema, is } from './messageSchema';

/** The commands of the Entity Framework submenu that open the form (Reverse Engineer keeps its wizard) */
export type EfFormCommand = 'addMigration' | 'enableMigrations' | 'removeMigration' | 'updateDatabase' | 'generateScript'
    | 'listMigrations' | 'bundleMigrations' | 'optimizeDbContext' | 'dropDatabase' | 'checkPendingModelChanges' | 'dbContextInfo';

/** EF Core (`dotnet ef`) or Entity Framework 6 (the `ef6` of the EntityFramework package) */
export type EfTool = 'core' | 'ef6';

/** The commands each tool has: EF6 has no remove, bundle, compiled model, drop, pending model check or context info; only EF6 needs Enable Migrations */
export const EF_TOOL_COMMANDS: Readonly<Record<EfTool, readonly EfFormCommand[]>> = {
    core: ['addMigration', 'removeMigration', 'updateDatabase', 'generateScript', 'listMigrations', 'bundleMigrations', 'optimizeDbContext', 'dropDatabase',
        'checkPendingModelChanges', 'dbContextInfo'],
    ef6: ['enableMigrations', 'addMigration', 'updateDatabase', 'generateScript', 'listMigrations'],
};

/** The migration that stands for the empty database (EF Core's and EF6's `0`, the Package Manager Console's `$InitialDatabase`) */
export const INITIAL = '0';

/** What the form holds; a command uses some of them. Strings are trimmed when used; '' is "not given" */
export interface EfFormValues {
    readonly tool: EfTool;
    /** The project with the DbContext and the migrations (`--project`; EF6: its assembly) */
    readonly project: string;
    /** The project that supplies the configuration (`--startup-project`; EF6: its App.config); '' or the project itself: none */
    readonly startupProject: string;
    /** The DbContext (`--context`); EF6: the migrations configuration (`--migrations-config`), Enable Migrations: the DbContext */
    readonly context: string;
    /** A connection string instead of the configured one (EF Core: `--connection`; EF6: `--connection-string`) */
    readonly connection: string;
    /** EF6: the provider invariant name of the connection string (`--connection-provider`) */
    readonly connectionProvider: string;
    /** Add Migration: the name */
    readonly name: string;
    /** Add Migration (EF Core) and Optimize DbContext: the folder in the project (`--output-dir`) */
    readonly outputDir: string;
    /** Add Migration (EF Core) and Optimize DbContext: `--namespace` */
    readonly namespace: string;
    /** Remove Migration: revert it when applied; EF6 Add Migration: re-scaffold; EF6 Update Database: data loss is acceptable; Enable: overwrite */
    readonly force: boolean;
    /** EF6 Add Migration: an empty migration (`--ignore-changes`) */
    readonly ignoreChanges: boolean;
    /** Update Database: the migration to update to ('' the last, `0` none) */
    readonly target: string;
    /** Generate SQL Script: from (`0` the empty database) and to ('' the last) */
    readonly from: string;
    readonly to: string;
    readonly idempotent: boolean;
    /** Generate SQL Script: the file ('' an unsaved editor); Bundle Migrations: the executable */
    readonly output: string;
    /** Bundle Migrations: the runtime identifier ('' this machine) and whether the .NET runtime goes in */
    readonly runtime: string;
    readonly selfContained: boolean;
    /** EF6 Enable Migrations: the folder (`--migrations-dir`, '' Migrations) and automatic migrations (`--auto`) */
    readonly migrationsDir: string;
    readonly auto: boolean;
}

export const EMPTY_VALUES: EfFormValues = {
    tool: 'core', project: '', startupProject: '', context: '', connection: '', connectionProvider: '', name: '', outputDir: '', namespace: '',
    force: false, ignoreChanges: false, target: '', from: INITIAL, to: '', idempotent: false, output: '', runtime: '', selfContained: false,
    migrationsDir: '', auto: false,
};

export interface EfProjectChoice {
    readonly path: string;
    readonly name: string;
}

/** What the form starts with */
export interface EfFormInit {
    readonly command: EfFormCommand;
    /** The project the command was started on */
    readonly projectName: string;
    /** The tools the project has (two: the form asks which) */
    readonly tools: readonly EfTool[];
    /** The projects that can hold the DbContext, per tool */
    readonly projects: Readonly<Record<EfTool, readonly EfProjectChoice[]>>;
    /** The projects that can be the startup project */
    readonly startupProjects: readonly EfProjectChoice[];
    readonly values: EfFormValues;
    /** Bundle Migrations: the runtimes offered and this machine's */
    readonly runtimes: readonly string[];
    readonly thisRuntime: string;
}

export interface EfFormMigration {
    readonly id: string;
    readonly name: string;
    /** undefined: the database was not read */
    readonly applied?: boolean;
}

export type EfFormRequest =
    | { readonly type: 'ready' }
    /** A value changed: the extension answers with the command line (and lists the contexts again when the project changed) */
    | { readonly type: 'change'; readonly values: EfFormValues }
    | { readonly type: 'run'; readonly values: EfFormValues }
    /** Pick the output file (Save As) */
    | { readonly type: 'browse'; readonly values: EfFormValues }
    | { readonly type: 'copy'; readonly text: string }
    | { readonly type: 'cancel' };

export type EfFormMessage =
    | { readonly type: 'init'; readonly payload: EfFormInit }
    /** The DbContexts (EF6: the migrations configurations) of the project; `loading` while they are looked for */
    | { readonly type: 'contexts'; readonly loading: boolean; readonly contexts: readonly string[]; readonly context: string; readonly error?: string }
    | { readonly type: 'migrations'; readonly loading: boolean; readonly migrations: readonly EfFormMigration[]; readonly error?: string }
    | { readonly type: 'commandLine'; readonly text: string }
    | { readonly type: 'browsed'; readonly path: string }
    | { readonly type: 'busy'; readonly busy: boolean }
    | { readonly type: 'error'; readonly message: string };

/** What is wrong with a field: the form shows it under the field and does not run */
export type EfFieldProblem = 'empty' | 'notClassName' | 'outside' | 'notNamespace' | 'noProject';

const CLASS_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Why a folder cannot be used: none given (when needed), or not inside the project */
export function folderProblem(folder: string, required: boolean): EfFieldProblem | undefined {
    // As it is used: trimmed; a segment `.. ` is `..` on Windows, which drops trailing spaces
    const trimmed = folder.trim();
    if (!trimmed) {
        return required ? 'empty' : undefined;
    }
    return /^([\\/]|[A-Za-z]:)/.test(trimmed) || trimmed.split(/[\\/]/).some(segment => segment.trim() === '..') ? 'outside' : undefined;
}

/** Why a namespace cannot be used ('' is fine: the tool's default) */
export function namespaceProblem(value: string): EfFieldProblem | undefined {
    const trimmed = value.trim();
    return !trimmed || trimmed.split('.').every(part => CLASS_NAME.test(part)) ? undefined : 'notNamespace';
}

/** Why a migration name cannot be used (it becomes a C# class name) */
export function migrationNameProblem(name: string): EfFieldProblem | undefined {
    if (!name.trim()) {
        return 'empty';
    }
    return CLASS_NAME.test(name.trim()) ? undefined : 'notClassName';
}

/** The problems of the fields the command uses, by field; empty: it can run */
export function efFormProblems(command: EfFormCommand, values: EfFormValues): Partial<Record<keyof EfFormValues, EfFieldProblem>> {
    const problems: Partial<Record<keyof EfFormValues, EfFieldProblem>> = {};
    const set = (field: keyof EfFormValues, problem: EfFieldProblem | undefined) => { if (problem) { problems[field] = problem; } };
    if (!values.project) {
        problems.project = 'noProject';
    }
    if (command === 'addMigration') {
        set('name', migrationNameProblem(values.name));
        if (values.tool === 'core') {
            set('outputDir', folderProblem(values.outputDir, false));
            set('namespace', namespaceProblem(values.namespace));
        }
    }
    if (command === 'optimizeDbContext') {
        set('outputDir', folderProblem(values.outputDir, true));
        set('namespace', namespaceProblem(values.namespace));
    }
    if (command === 'enableMigrations') {
        set('migrationsDir', folderProblem(values.migrationsDir, false));
    }
    if (command === 'bundleMigrations' && !values.output.trim()) {
        problems.output = 'empty';
    }
    if (values.tool === 'ef6' && values.connection.trim() && !values.connectionProvider.trim()) {
        problems.connectionProvider = 'empty';
    }
    return problems;
}

/** Whether the command takes a connection string with the tool (dotnet ef: only `database update` and `migrations list`) */
export function takesConnection(command: EfFormCommand, tool: EfTool): boolean {
    return tool === 'ef6' ? command !== 'generateScript' : command === 'updateDatabase' || command === 'listMigrations';
}

/** Whether the command needs the list of migrations (the form's From, To and Target) */
export function needsMigrations(command: EfFormCommand): boolean {
    return command === 'updateDatabase' || command === 'generateScript';
}

/** The form's requests as `EfFormPanel` checks them where they arrive (see messageSchema.ts); the values are checked by efFormProblems */
export const efFormRequests: MessageSchema<EfFormRequest> = {
    ready: {},
    change: { values: is.anyObject },
    run: { values: is.anyObject },
    browse: { values: is.anyObject },
    copy: { text: is.string },
    cancel: {},
};
