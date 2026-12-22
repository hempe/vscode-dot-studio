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
    BUNDLE_RUNTIMES, EfAction, EfMigration, EfTarget, INITIAL_MIGRATION, bundleFileName, currentRuntime, databaseLabel, efArgs, efBundleArgs, efContextInfoArgs, efDbContextListArgs, efFramework,
    efMigrationsListArgs, efOptimizeArgs, efScriptArgs, efStartup, migrationNameProblem, outputFolderProblem, parseContextInfo, parseDbContexts, parseMigrations, revertsDatabase, scriptFileName,
} from './efArgs';
import { t } from '../../core/i18n';
import { ensureTool, showFailure, toolsOutput } from '../tools/toolInstallOffer';
import { findTool, updateTool } from '../tools/dotnetTools';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { PackageBrowseService } from '../nuget/packageBrowseService';
import { featureContext } from '../../features/loaders';
import { EfToolDeps, efCoreVersion, ensureEfTool } from './efToolVersion';

/** What the Entity Framework commands need from VS Code and the tool; replaced in tests */
export interface EfDeps {
    /**
     * Whether `dotnet ef` runs in `cwd`: found, restored from the tool manifest, or installed after asking (the newest of the
     * project's EF Core major, see `efToolVersion.ts`)
     */
    ensureTool(cwd: string, project: string): Promise<boolean>;
    isExecutable(project: string): boolean;
    solutionStartup(): string | null;
    /** The `--framework` for the project and its startup project (undefined: the tools' default), see `efFramework` */
    framework(project: string, startupProject: string | undefined): string | undefined;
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
    /** The runtime identifier of this machine */
    runtime(): string;
    /** Where to write the bundle (a save dialog), or undefined */
    askBundlePath(fileName: string): Promise<string | undefined>;
    /** An input box with a value to start with; undefined on Escape */
    askText(prompt: string, value: string, validate: (value: string) => string | undefined): Promise<string | undefined>;
    /** The output of `dotnet ef dbcontext info` */
    contextInfo(args: string[], cwd: string): Promise<string>;
    /** Whether the project was restored (its `obj/project.assets.json` is there) */
    isRestored(project: string): boolean;
    /** `dotnet restore` of the projects (shows the failure); false when it failed */
    restore(projects: string[]): Promise<boolean>;
}

export interface EfPickItem { readonly label: string; readonly description?: string; readonly value: string }

/** Add Migration, Update Database and Remove Last Migration of a project, with the `dotnet ef` tool in a task */
export async function runEfAction(action: EfAction, project: string, deps: EfDeps = vscodeDeps): Promise<void> {
    const cwd = path.dirname(project);
    const name = path.basename(project, path.extname(project));
    if (!await deps.ensureTool(cwd, project)) {
        return;
    }

    const startup = efStartup(project, deps.isExecutable(project), deps.solutionStartup());
    if (startup.needed) {
        deps.warn(t("Entity Framework runs the startup project's configuration (connection string, services): {0} cannot start. Set the project that starts your application as startup project first.", name));
        return;
    }
    const base = { project, startupProject: startup.startupProject, framework: deps.framework(project, startup.startupProject) };

    // The name first: asking which DbContext builds the project, which takes a moment
    let migrationName: string | undefined;
    if (action === 'addMigration') {
        migrationName = await deps.askName(value => {
            switch (migrationNameProblem(value)) {
                case 'empty':
                    return t('Enter a name');
                case 'notClassName':
                    return t('Use letters, digits and underscores, not starting with a digit (the name becomes a class name)');
                default:
                    return undefined;
            }
        });
        if (!migrationName) {
            return;
        }
    }

    // dotnet ef reads the project's metadata before it builds, and that needs a restore: a fresh clone failed with "project.assets.json
    // not found" (Visual Studio restores the solution when it opens it)
    const unrestored = [project, ...(startup.startupProject ? [startup.startupProject] : [])].filter(file => !deps.isRestored(file));
    if (unrestored.length > 0 && !await deps.restore(unrestored)) {
        return;
    }
    const contexts = parseDbContexts(await deps.listContexts(efDbContextListArgs(base), cwd).catch(() => ''));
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
    if (action === 'bundleMigrations') {
        await bundleMigrations(target, name, cwd, deps);
        return;
    }
    if (action === 'optimizeDbContext') {
        await optimizeDbContext(target, name, cwd, deps);
        return;
    }
    if (action === 'dropDatabase') {
        await dropDatabase(target, name, cwd, contexts.length === 0, deps);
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
    const labels: Record<typeof action, string> = {
        addMigration: t('Add Migration {0} ({1})', migrationName, name),
        updateDatabase: t('Update Database ({0})', name),
        removeMigration: t('Remove Migration ({0})', name),
        listMigrations: t('List Migrations ({0})', name),
    };
    await deps.run(efArgs(action, target, migrationName), cwd, labels[action]);
}

/** Optimize DbContext... (Visual Studio's `Optimize-DbContext -OutputDir -Namespace`): the compiled model into a folder of the project */
async function optimizeDbContext(target: EfTarget, name: string, cwd: string, deps: EfDeps): Promise<void> {
    const outputDir = await deps.askText(t('Folder of the compiled model, in the project'), 'CompiledModels',
        value => outputFolderProblem(value) ? t('Enter a folder inside the project') : undefined);
    if (outputDir === undefined) {
        return;
    }
    const namespace = await deps.askText(t('Namespace of the compiled model (empty: from the project and the folder)'), '',
        value => !value.trim() || value.trim().split('.').every(part => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part)) ? undefined : t('Enter a namespace (names separated by dots) or nothing'));
    if (namespace === undefined) {
        return;
    }
    await deps.run(efOptimizeArgs(target, { outputDir: outputDir.trim(), namespace: namespace.trim() || undefined }), cwd, t('Optimize DbContext ({0})', name));
}

/**
 * Drop Database... (Visual Studio's `Drop-Database`): asks first, naming the database the DbContext uses (EF's `dbcontext info`),
 * then drops it in a task. `build`: no DbContext was found, so the build runs again and its errors show.
 */
async function dropDatabase(target: EfTarget, name: string, cwd: string, build: boolean, deps: EfDeps): Promise<void> {
    let info;
    try {
        info = parseContextInfo(await deps.contextInfo(efContextInfoArgs(target, build), cwd));
    } catch (error) {
        deps.fail(t('Could not read the database of {0}.', name), error);
        return;
    }
    if (!info) {
        deps.fail(t('Could not read the database of {0}.', name), undefined);
        return;
    }
    const database = databaseLabel(info);
    const question = database.server
        ? t('Drop the database {0} on {1} of {2}? All its data is lost.', database.name, database.server, name)
        : t('Drop the database {0} of {1}? All its data is lost.', database.name, name);
    if (!await deps.confirm(question, t('Drop Database'))) {
        return;
    }
    await deps.run(efArgs('dropDatabase', target), cwd, t('Drop Database ({0})', name));
}

/**
 * Bundle Migrations... (Visual Studio's `Bundle-Migration`): an executable that applies the migrations, for a deployment
 * that has no SDK and no source. Asks the runtime (this machine first), whether the .NET runtime goes in, and where.
 */
async function bundleMigrations(target: EfTarget, name: string, cwd: string, deps: EfDeps): Promise<void> {
    const here = deps.runtime();
    const runtime = await deps.pickItem([
        { label: t('This machine ({0})', here), value: '' },
        ...BUNDLE_RUNTIMES.map(rid => ({ label: rid, value: rid })),
    ], t('For which runtime?'));
    if (runtime === undefined) {
        return;
    }
    const contained = await deps.pickItem([
        { label: t('No'), description: t('the .NET runtime has to be installed where the bundle runs'), value: 'no' },
        { label: t('Yes'), description: t('the bundle brings the .NET runtime along (larger)'), value: 'yes' },
    ], t('Include the .NET runtime (self-contained)?'));
    if (!contained) {
        return;
    }
    const selfContained = contained === 'yes';
    const output = await deps.askBundlePath(bundleFileName(runtime || here));
    if (!output) {
        return;
    }
    // A self-contained bundle needs a runtime identifier; this machine's when none was picked
    await deps.run(efBundleArgs(target, { output, runtime: runtime || (selfContained ? here : undefined), selfContained }), cwd, t('Bundle Migrations ({0})', name));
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

const EF_TOOL = 'dotnet-ef';
const NOTED_KEY = 'shinobi.entityFramework.toolVersionNoted';

const efToolDeps: EfToolDeps = {
    efCoreVersion: async project => {
        const evaluated = await ProjectItemsService.instance.evaluatePackages(project);
        return evaluated ? efCoreVersion(evaluated.references) : undefined;
    },
    installed: async cwd => {
        const found = await findTool(EF_TOOL, cwd);
        return found && { version: found.version, scope: found.scope };
    },
    // `dotnet ef` runs (a global tool, a restored local one, or one on the PATH)
    runs: cwd => execDotnet(['ef', '--version'], { cwd, timeout: 30000 }).then(() => true, () => false),
    versions: async () => {
        const details = await PackageBrowseService.getPackageDetails(EF_TOOL);
        return details ? [...(details.versions ?? []), details.currentVersion].filter(Boolean) : [];
    },
    // The same install as for every tool: restored when the manifest lists it, else for the repository or globally after asking
    install: async (cwd, question, version) => !!await ensureTool({ packageId: EF_TOOL, cwd, question, ...(version && { version }) }),
    noted: key => (featureContext()?.workspaceState.get<string[]>(NOTED_KEY) ?? []).includes(key),
    markNoted: key => {
        const state = featureContext()?.workspaceState;
        void state?.update(NOTED_KEY, [...(state.get<string[]>(NOTED_KEY) ?? []), key]);
    },
    askUpdate: async (message, button) => {
        const notNow: vscode.MessageItem = { title: t('Not Now'), isCloseAffordance: true };
        return (await vscode.window.showWarningMessage(message, { modal: true }, { title: button }, notNow))?.title === button;
    },
    update: async (cwd, scope, from, version) => {
        const out = toolsOutput();
        const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Updating {0}...', EF_TOOL) },
            () => updateTool(EF_TOOL, scope, { cwd, from, version }));
        out.appendLine(result.output);
        if (result.code !== 0) {
            void showFailure(t('Updating {0} failed.', EF_TOOL), out);
            return false;
        }
        return true;
    },
};

const vscodeDeps: EfDeps = {
    ensureTool: (cwd, project) => ensureEfTool(cwd, project, efToolDeps),
    isExecutable: project => SolutionService.getActiveSolution()?.getProject(project)?.isExecutable ?? false,
    solutionStartup: () => DebugConfigService.getStartupProject(),
    framework: (project, startupProject) => {
        const solution = SolutionService.getActiveSolution();
        const frameworks = (file: string) => solution?.getProject(file)?.frameworks ?? [];
        return efFramework(frameworks(project), startupProject ? frameworks(startupProject) : undefined, solution?.getActiveFramework());
    },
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
    runtime: () => currentRuntime(process.platform, process.arch),
    askBundlePath: async fileName => {
        const solution = SolutionService.getActiveSolution()?.solutionPath;
        const folder = solution ? vscode.Uri.file(path.dirname(solution)) : solutionWorkspaceFolder()?.uri;
        const uri = await vscode.window.showSaveDialog({
            title: t('Bundle Migrations'),
            saveLabel: t('Create Bundle'),
            ...(folder ? { defaultUri: vscode.Uri.joinPath(folder, fileName) } : {}),
        });
        return uri?.fsPath;
    },
    askText: (prompt, value, validate) => Promise.resolve(vscode.window.showInputBox({ prompt, value, validateInput: validate, ignoreFocusOut: true })),
    contextInfo: (args, cwd) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Reading the database of the DbContext...') },
        () => execDotnet(args, { cwd, timeout: 180000 }).then(result => result.stdout))),
    isRestored: project => fs.existsSync(path.join(path.dirname(project), 'obj', 'project.assets.json')),
    restore: projects => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Restoring packages...') }, async () => {
        for (const project of projects) {
            try {
                await execDotnet(['restore', project], { cwd: path.dirname(project), timeout: 300000 });
            } catch (error) {
                vscodeDeps.fail(t('Restoring {0} failed.', path.basename(project, path.extname(project))), error);
                return false;
            }
        }
        return true;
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
