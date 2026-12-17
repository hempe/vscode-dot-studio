import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { privateTempDir } from '../../core/privateTemp';
import { cliFailureReason, execDotnet } from '../nuget/dotnetCli';
import { SolutionService } from '../solution/solutionService';
import { DebugConfigService } from '../debug/debugConfigService';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import {
    EfAction, EfMigration, EfTarget, INITIAL_MIGRATION, efArgs, efMigrationsListArgs, efScriptArgs, efStartup, migrationNameProblem,
    parseDbContexts, parseMigrations, revertsDatabase, scriptFileName,
} from './efArgs';
import { t } from '../../core/i18n';

/** What the Entity Framework commands need from VS Code and the tool; replaced in tests */
export interface EfDeps {
    hasTool(cwd: string): Promise<boolean>;
    offerToolInstall(): Promise<void>;
    isExecutable(project: string): boolean;
    solutionStartup(): string | null;
    /** The output of `dotnet ef dbcontext list` (it builds the project) */
    listContexts(args: string[], cwd: string): Promise<string>;
    askName(validate: (value: string) => string | undefined): Promise<string | undefined>;
    pick(items: string[], placeHolder: string): Promise<string | undefined>;
    confirm(message: string, button: string): Promise<boolean>;
    run(args: string[], cwd: string, label: string): Promise<void>;
    warn(message: string): void;
    listMigrations(args: string[], cwd: string): Promise<string>;
    pickItem(items: EfPickItem[], placeHolder: string): Promise<string | undefined>;
    scriptPath(fileName: string): string;
    script(args: string[], cwd: string, file: string): Promise<void>;
    fail(message: string, error: unknown): void;
}

export interface EfPickItem { readonly label: string; readonly description?: string; readonly value: string }

/** Add Migration, Update Database and Remove Last Migration of a project, with the `dotnet ef` tool in a task */
export async function runEfAction(action: EfAction, project: string, deps: EfDeps = vscodeDeps): Promise<void> {
    const cwd = path.dirname(project);
    const name = path.basename(project, path.extname(project));
    if (!await deps.hasTool(cwd)) {
        await deps.offerToolInstall();
        return;
    }

    const startup = efStartup(project, deps.isExecutable(project), deps.solutionStartup());
    if (startup.needed) {
        deps.warn(t("Entity Framework runs the startup project's configuration (connection string, services): {0} cannot start. Set the project that starts your application as startup project first.", name));
        return;
    }
    const base = { project, startupProject: startup.startupProject };

    // The name first: asking which DbContext builds the project, which takes a moment
    let migrationName: string | undefined;
    if (action === 'addMigration') {
        migrationName = await deps.askName(migrationNameProblem);
        if (!migrationName) {
            return;
        }
    }

    const contexts = parseDbContexts(await deps.listContexts(['ef', 'dbcontext', 'list', '--project', project, ...(startup.startupProject ? ['--startup-project', startup.startupProject] : [])], cwd).catch(() => ''));
    let context: string | undefined;
    if (contexts.length > 1) {
        context = await deps.pick(contexts, t('Which DbContext of {0}?', name));
        if (!context) {
            return;
        }
    }
    const target = { ...base, context };
    if (action === 'generateScript' || action === 'updateDatabaseToMigration') {
        // `dbcontext list` built the project when it found a DbContext; else build again so the build error shows
        await runMigrationAction(action, target, name, cwd, contexts.length === 0, deps);
        return;
    }
    const updateQuestion = startup.startupProject
        ? t('Apply the pending migrations of {0} to the database with the configuration of {1}?', name, path.basename(startup.startupProject, path.extname(startup.startupProject)))
        : t('Apply the pending migrations of {0} to the database?', name);

    if (action === 'updateDatabase' && !await deps.confirm(updateQuestion, t('Update Database'))) {
        return;
    }
    if (action === 'removeMigration' && !await deps.confirm(t('Remove the last migration of {0}? Its files are deleted; this fails when it is already applied to the database.', name), t('Remove Migration'))) {
        return;
    }
    await deps.run(efArgs(action, target, migrationName), cwd, action === 'addMigration'
        ? t('Add Migration {0} ({1})', migrationName, name)
        : action === 'updateDatabase' ? t('Update Database ({0})', name) : t('Remove Migration ({0})', name));
}

/**
 * Generate SQL Script... (Visual Studio's `Script-Migration`) and Update Database to Migration... (`Update-Database
 * -Migration`): both pick from the project's migrations. The script does not need the database (`--no-connect`); the
 * update reads which migrations are applied, to ask before going back.
 */
async function runMigrationAction(action: 'generateScript' | 'updateDatabaseToMigration', target: EfTarget, name: string, cwd: string, build: boolean, deps: EfDeps): Promise<void> {
    const script = action === 'generateScript';
    let migrations: EfMigration[];
    try {
        migrations = parseMigrations(await deps.listMigrations(efMigrationsListArgs(target, { connect: !script, build }), cwd));
    } catch (error) {
        deps.fail(t('Could not read the migrations of {0}.', name), error);
        return;
    }
    if (migrations.length === 0) {
        deps.warn(t('{0} has no migrations.', name));
        return;
    }
    const initialLabel = t('(initial)');
    const label = (id: string) => id === INITIAL_MIGRATION ? initialLabel : migrations.find(m => m.id === id)?.name ?? id;
    const migrationItems = (list: readonly EfMigration[]) => list.map(m => ({
        label: m.name,
        description: script ? m.id : m.applied === true ? t('applied') : m.applied === false ? t('not applied') : m.id,
        value: m.id,
    }));

    if (script) {
        const from = await deps.pickItem([{ label: initialLabel, description: t('the empty database'), value: INITIAL_MIGRATION }, ...migrationItems(migrations)],
            t('From which migration? (the script starts after it)'));
        if (!from) {
            return;
        }
        const to = await deps.pickItem(migrationItems([...migrations].reverse()), t('To which migration? (the script ends with it)'));
        if (!to) {
            return;
        }
        const idempotent = await deps.pickItem([
            { label: t('No'), description: t('for a database at the From migration'), value: 'plain' },
            { label: t('Yes'), description: t('checks before each migration whether it is applied: for a database at any migration'), value: 'idempotent' },
        ], t('Idempotent script?'));
        if (!idempotent) {
            return;
        }
        const file = deps.scriptPath(scriptFileName(name, from, to));
        try {
            await deps.script(efScriptArgs(target, from, to, idempotent === 'idempotent', file), cwd, file);
        } catch (error) {
            deps.fail(t('Generate SQL Script failed for {0}.', name), error);
        }
        return;
    }

    const to = await deps.pickItem([{ label: initialLabel, description: t('remove all migrations'), value: INITIAL_MIGRATION }, ...migrationItems(migrations)],
        t('Update the database of {0} to which migration?', name));
    if (!to) {
        return;
    }
    if (revertsDatabase(migrations, to) && !await deps.confirm(t('This reverts the database to {0}; the data of later migrations may be lost. Continue?', label(to)), t('Update Database'))) {
        return;
    }
    await deps.run(efArgs('updateDatabaseToMigration', target, to), cwd, t('Update Database to {0} ({1})', label(to), name));
}

/**
 * Where `dotnet ef migrations script` writes: a new folder with a random name in this user's private temp folder (mode 700),
 * so nobody else can plant the file or a link there and two windows do not write over each other
 */
export function efScriptPath(fileName: string): string {
    return path.join(privateTempDir('ef', randomUUID()), fileName);
}

/** Runs `generate`, which writes the script to `file` (from efScriptPath), and returns its text; the folder is removed either way */
export async function readGeneratedScript(file: string, generate: () => Promise<void>): Promise<string> {
    try {
        await generate();
        return (await fs.promises.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    } finally {
        await fs.promises.rm(path.dirname(file), { recursive: true, force: true });
    }
}

let efOutput: vscode.OutputChannel | undefined;

const vscodeDeps: EfDeps = {
    hasTool: cwd => execDotnet(['ef', '--version'], { cwd, timeout: 30000 }).then(() => true, () => false),
    offerToolInstall: async () => {
        const install = t('Install dotnet-ef');
        const answer = await vscode.window.showErrorMessage(t('The dotnet-ef tool is not installed (a global tool, or a local one in a tool manifest).'), install);
        if (answer === install) {
            await vscode.tasks.executeTask(new vscode.Task({ type: 'shinobi-dotnet-ef' }, solutionWorkspaceFolder() ?? vscode.TaskScope.Workspace,
                install, 'shinobi-dotnet', new vscode.ProcessExecution('dotnet', ['tool', 'install', '--global', 'dotnet-ef'])));
        }
    },
    isExecutable: project => SolutionService.getActiveSolution()?.getProject(project)?.isExecutable ?? false,
    solutionStartup: () => DebugConfigService.getStartupProject(),
    listContexts: (args, cwd) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Looking for DbContexts...') },
        () => execDotnet(args, { cwd, timeout: 180000 }).then(result => result.stdout))),
    askName: validate => Promise.resolve(vscode.window.showInputBox({ prompt: t('Name of the migration'), placeHolder: t('AddCustomerTable'), validateInput: validate })),
    pick: (items, placeHolder) => Promise.resolve(vscode.window.showQuickPick(items, { placeHolder })),
    confirm: async (message, button) => (await vscode.window.showWarningMessage(message, { modal: true }, button)) === button,
    run: async (args, cwd, label) => {
        await vscode.tasks.executeTask(new vscode.Task({ type: 'shinobi-dotnet-ef' }, solutionWorkspaceFolder() ?? vscode.TaskScope.Workspace,
            label, 'shinobi-dotnet', new vscode.ProcessExecution('dotnet', args, { cwd }), '$msCompile'));
    },
    warn: message => { void vscode.window.showWarningMessage(message); },
    listMigrations: (args, cwd) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Reading the migrations...') },
        () => execDotnet(args, { cwd, timeout: 180000 }).then(result => result.stdout))),
    pickItem: async (items, placeHolder) => (await vscode.window.showQuickPick(items, { placeHolder }))?.value,
    scriptPath: efScriptPath,
    // Like Visual Studio's Script-Migration, the script opens as an unsaved editor: you save it where your deployment wants it
    script: (args, cwd, file) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Generating the SQL script...') }, async () => {
        const content = await readGeneratedScript(file, async () => { await execDotnet(args, { cwd, timeout: 180000 }); });
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'sql', content }));
    })),
    fail: (message, error) => {
        const output = efOutput ??= vscode.window.createOutputChannel('Shinobi .NET Studio: Entity Framework');
        const { stdout = '', stderr = '' } = (error ?? {}) as { stdout?: string; stderr?: string };
        output.appendLine(message);
        output.appendLine(`${stdout}${stderr}`.trim() || String(error));
        const showOutput = t('Show Output');
        void Promise.resolve(vscode.window.showErrorMessage(`${message} ${cliFailureReason(error)}`, showOutput)).then(answer => {
            if (answer === showOutput) {
                output.show();
            }
        });
    },
};
