import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { privateTempDir } from '../../core/privateTemp';
import { cliFailureReason, execDotnet } from '../nuget/dotnetCli';
import { SolutionService } from '../solution/solutionService';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import {
    EfMigration, EfTarget, currentRuntime, databaseLabel, efContextInfoArgs, efFramework, parseContextInfo, revertsDatabase, scriptFileName,
} from './efArgs';
import { t } from '../../core/i18n';
import { ensureTool, showFailure, toolsOutput } from '../tools/toolInstallOffer';
import { findTool, runProcess, updateTool } from '../tools/dotnetTools';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { PackageBrowseService } from '../nuget/packageBrowseService';
import { featureContext } from '../../features/loaders';
import { EfToolDeps, ensureEfTool, majorOf, projectEfCoreVersion } from './efToolVersion';
import { Ef6Invocation, connectionInArgs, ef6Args, efCoreArgs, maskedCommandLine } from './efCommandLine';
import { processTerminal } from './processTerminal';
import { EfFormCommand, EfFormValues, INITIAL, efFormProblems } from '../../types/efForm';
import {
    EF6_HOST, EF6_PROPERTIES, Ef6Properties, ef6Errors, ef6HostDeps, ef6HostProject, ef6Invocation, ef6NetFrameworkHostInvocation, ef6OnDotnet, ef6PackageFolder,
    ef6StagedFile, ef6Tool, needsMigrationResourceConvention, packageFolders, parseEf6Script, RESOURCE_CONVENTION, runtimeConfigText, startupConfigFile,
} from './ef6Tool';
import { isRefusal, setProperty } from '../../parsers/projectPropertyWriter';
import { queryProperties } from '../project/properties/msbuildProperties';
import { runTask } from '../build/runTask';
import { writeFileRetrying } from '../shared/writeFileRetrying';

/** What Run of the Entity Framework form needs from VS Code and the tools; replaced in tests */
export interface EfDeps {
    /**
     * Whether `dotnet ef` runs in `cwd`: found, restored from the tool manifest, or installed after asking (the newest of the
     * project's EF Core major, see `efToolVersion.ts`)
     */
    ensureTool(cwd: string, project: string): Promise<boolean>;
    isExecutable(project: string): boolean;
    /** The `--framework` for the project and its startup project (undefined: the tools' default), see `efFramework` */
    framework(project: string, startupProject: string | undefined): string | undefined;
    confirm(message: string, button: string): Promise<boolean>;
    /** Runs the command in a task (its output in the terminal); resolves with its exit code once it ends (undefined: it did not start) */
    run(file: string, args: string[], cwd: string, label: string): Promise<number | undefined>;
    /** The migration file (not its Designer file) `migrations add` wrote under `folder` since `since` (ms), see findNewMigration */
    findMigration(folder: string, migrationName: string, since: number): Promise<string | undefined>;
    /** Opens a file in the editor */
    open(file: string): Promise<void>;
    /** The time now (ms) */
    now(): number;
    scriptPath(fileName: string): string;
    /** `dotnet ef migrations script` into `file`; `open`: the file is the one asked for (else a temp file: an unsaved editor) */
    script(args: string[], cwd: string, file: string, keep: boolean): Promise<void>;
    fail(message: string, error: unknown): void;
    /** The runtime identifier of this machine */
    runtime(): string;
    /** The output of `dotnet ef dbcontext info` */
    contextInfo(args: string[], cwd: string): Promise<string>;
    /** Whether the project was restored (its `obj/project.assets.json` is there) */
    isRestored(project: string): boolean;
    /** `dotnet restore` of the projects (shows the failure); false when it failed */
    restore(projects: string[]): Promise<boolean>;
    /**
     * EF6, before the build: an SDK-style .NET Framework project gets EmbeddedResourceUseDependentUponConvention, without which its
     * migrations' resources cannot be found (needsMigrationResourceConvention); says so, or why it could not be written
     */
    migrationResources(project: string, framework: string | undefined): Promise<void>;
    /** EF6: builds the project in a task (errors to the Error List); false when it failed */
    build(project: string, framework: string | undefined): Promise<boolean>;
    /** EF6: how ef6 runs for the project (after its build), or why it cannot */
    ef6(project: string, startupProject: string | undefined, framework: string | undefined): Promise<Ef6Invocation | string>;
    /** EF6 Generate SQL Script: runs ef6 and gives its exit code and output */
    runProcess(file: string, args: string[], cwd: string): Promise<{ code: number | null; output: string }>;
    /** The SQL in an unsaved editor, or written into `file` and opened */
    showScript(sql: string, file: string | undefined): Promise<void>;
    /** The EF Core version the project uses (its package references, else its restore), see projectEfCoreVersion */
    efCoreVersion(project: string): Promise<string | undefined>;
    /** A notification: what a command found */
    notify(message: string, warning: boolean): void;
}

/** What Run did: started (the tab can close), stopped by a question, or refused with the reason (the tab shows it) */
export type EfRunOutcome = { readonly kind: 'started' } | { readonly kind: 'cancelled' } | { readonly kind: 'error'; readonly message: string };

const nameOf = (project: string) => path.basename(project, path.extname(project));

/** The startup project of the values: none when it is empty or the project itself */
export function startupOf(values: EfFormValues): string | undefined {
    const startup = values.startupProject.trim();
    return startup && startup !== values.project ? startup : undefined;
}

/**
 * Run of the form: the values as the form sent them (checked again), `migrations` as the form listed them (Update Database asks
 * before going back to an earlier one)
 */
export async function runEfForm(command: EfFormCommand, values: EfFormValues, migrations: readonly EfMigration[], deps: EfDeps = vscodeDeps): Promise<EfRunOutcome> {
    if (Object.keys(efFormProblems(command, values)).length > 0) {
        return { kind: 'error', message: t('Some fields are not filled in correctly.') };
    }
    return values.tool === 'ef6' ? runEf6(command, values, migrations, deps) : runEfCore(command, values, migrations, deps);
}

/** The name of a migration as the questions and labels say it: `(initial)` for 0 */
const migrationLabel = (migrations: readonly EfMigration[], id: string) => id === INITIAL ? t('(initial)') : migrations.find(m => m.id === id)?.name ?? id;

/**
 * Update Database to an earlier migration runs the Down methods of the later ones: asks first. With EF6 (whose list does not say
 * which are applied) anything but the last migration may go back
 */
async function confirmRevert(values: EfFormValues, migrations: readonly EfMigration[], deps: EfDeps): Promise<boolean> {
    const to = values.target.trim();
    return !to || migrations.length === 0 || !revertsDatabase(migrations, to)
        || deps.confirm(t('This reverts the database to {0}; the data of later migrations may be lost. Continue?', migrationLabel(migrations, to)), t('Update Database'));
}

async function runEfCore(command: EfFormCommand, values: EfFormValues, migrations: readonly EfMigration[], deps: EfDeps): Promise<EfRunOutcome> {
    const project = values.project;
    const cwd = path.dirname(project);
    const name = nameOf(project);
    const startupProject = startupOf(values);
    // The project picked as its own startup project starts itself, also a library (its design-time factory supplies the context, #135)
    if (!values.startupProject.trim() && !deps.isExecutable(project)) {
        return { kind: 'error', message: t("Entity Framework runs the startup project's configuration (connection string, services): {0} cannot start. Pick the project that starts your application as startup project.", name) };
    }
    if (!await deps.ensureTool(cwd, project)) {
        return { kind: 'cancelled' };
    }
    // dotnet ef reads the project's metadata before it builds, and that needs a restore: a fresh clone failed with "project.assets.json
    // not found" (Visual Studio restores the solution when it opens it)
    const unrestored = [project, ...(startupProject ? [startupProject] : [])].filter(file => !deps.isRestored(file));
    if (unrestored.length > 0 && !await deps.restore(unrestored)) {
        return { kind: 'cancelled' };
    }
    const framework = deps.framework(project, startupProject);
    const extras = { framework, thisRuntime: deps.runtime() };
    const target: EfTarget = { project, startupProject, context: values.context.trim() || undefined, framework };

    switch (command) {
        case 'updateDatabase': {
            const to = values.target.trim();
            if (!await confirmRevert(values, migrations, deps)) {
                return { kind: 'cancelled' };
            }
            start(deps, 'dotnet', efCoreArgs(command, values, extras), cwd, to ? t('Update Database to {0} ({1})', migrationLabel(migrations, to), name) : t('Update Database ({0})', name));
            return { kind: 'started' };
        }
        case 'dropDatabase': {
            let info;
            try {
                info = parseContextInfo(await deps.contextInfo(efContextInfoArgs(target, true), cwd));
            } catch (error) {
                return { kind: 'error', message: `${t('Could not read the database of {0}.', name)} ${cliFailureReason(error)}` };
            }
            if (!info) {
                return { kind: 'error', message: t('Could not read the database of {0}.', name) };
            }
            const database = databaseLabel(info);
            const question = database.server
                ? t('Drop the database {0} on {1} of {2}? All its data is lost.', database.name, database.server, name)
                : t('Drop the database {0} of {1}? All its data is lost.', database.name, name);
            if (!await deps.confirm(question, t('Drop Database'))) {
                return { kind: 'cancelled' };
            }
            start(deps, 'dotnet', efCoreArgs(command, values, extras), cwd, t('Drop Database ({0})', name));
            return { kind: 'started' };
        }
        case 'generateScript': {
            const output = values.output.trim();
            const file = output || deps.scriptPath(scriptFileName(name, values.from.trim() || INITIAL, values.to.trim()));
            try {
                await deps.script(efCoreArgs(command, values, { ...extras, scriptFile: file }), cwd, file, !!output);
            } catch (error) {
                return { kind: 'error', message: `${t('Generate SQL Script failed for {0}.', name)} ${cliFailureReason(error)}` };
            }
            return { kind: 'started' };
        }
        case 'checkPendingModelChanges': {
            // dotnet ef has the command since EF Core 8; an older tool says only "Unrecognized command"
            const version = await deps.efCoreVersion(project);
            const major = version === undefined ? undefined : majorOf(version);
            if (major !== undefined && major < 8) {
                return { kind: 'error', message: t('Check Pending Model Changes needs Entity Framework Core 8 or later; {0} uses {1}.', name, version!) };
            }
            const label = t('Check Pending Model Changes ({0})', name);
            void deps.run('dotnet', efCoreArgs(command, values, extras), cwd, label).then(exitCode => {
                // Exit code 1 is both "changes without a migration" and a failure (a build error): the terminal says which
                if (exitCode === 0) {
                    deps.notify(t('The model of {0} has no changes since the last migration.', name), false);
                } else if (exitCode !== undefined) {
                    deps.notify(t('The model of {0} has changes that no migration has yet, or the check failed: the terminal "{1}" says which.', name, label), true);
                }
            });
            return { kind: 'started' };
        }
        default: {
            const labels: Partial<Record<EfFormCommand, string>> = {
                addMigration: t('Add Migration {0} ({1})', values.name.trim(), name),
                dbContextInfo: t('DbContext Info ({0})', name),
                removeMigration: t('Remove Migration ({0})', name),
                listMigrations: t('List Migrations ({0})', name),
                bundleMigrations: t('Bundle Migrations ({0})', name),
                optimizeDbContext: t('Optimize DbContext ({0})', name),
            };
            start(deps, 'dotnet', efCoreArgs(command, values, extras), cwd, labels[command] ?? name, command === 'addMigration' ? values.name.trim() : undefined);
            return { kind: 'started' };
        }
    }
}

async function runEf6(command: EfFormCommand, values: EfFormValues, migrations: readonly EfMigration[], deps: EfDeps): Promise<EfRunOutcome> {
    const project = values.project;
    const name = nameOf(project);
    const startupProject = startupOf(values);
    if (command === 'updateDatabase' && !await confirmRevert(values, migrations, deps)) {
        return { kind: 'cancelled' };
    }
    const framework = deps.framework(project, undefined);
    await deps.migrationResources(project, framework);
    // As Visual Studio's Package Manager Console: the project is built first, ef6 loads its assembly
    if (!await deps.build(project, framework)) {
        return { kind: 'error', message: t('{0} did not build; the errors are in the Error List.', name) };
    }
    const invocation = await deps.ef6(project, startupProject, framework);
    if (typeof invocation === 'string') {
        return { kind: 'error', message: invocation };
    }
    const args = ef6Args(command, values, invocation);
    if (command === 'generateScript') {
        const result = await deps.runProcess(invocation.file, args, invocation.cwd);
        if (result.code !== 0) {
            return { kind: 'error', message: `${t('Generate SQL Script failed for {0}.', name)} ${ef6Errors(result.output)}`.trim() };
        }
        await deps.showScript(parseEf6Script(result.output), values.output.trim() || undefined);
        return { kind: 'started' };
    }
    const labels: Partial<Record<EfFormCommand, string>> = {
        enableMigrations: t('Enable Migrations ({0})', name),
        addMigration: t('Add Migration {0} ({1})', values.name.trim(), name),
        updateDatabase: values.target.trim() ? t('Update Database to {0} ({1})', migrationLabel(migrations, values.target.trim()), name) : t('Update Database ({0})', name),
        listMigrations: t('List Migrations ({0})', name),
    };
    start(deps, invocation.file, args, invocation.cwd, labels[command] ?? name, command === 'addMigration' ? values.name.trim() : undefined, path.dirname(project));
    return { kind: 'started' };
}

/**
 * Starts the command in a task; Run's tab closes without waiting for it. With `migrationName` (Add Migration) the new migration
 * opens once the task ended well, like Visual Studio's Add-Migration, to review its Up and Down (#157)
 */
function start(deps: EfDeps, file: string, args: string[], cwd: string, label: string, migrationName?: string, projectFolder = cwd): void {
    const started = deps.now();
    const ended = deps.run(file, args, cwd, label);
    if (!migrationName) {
        return;
    }
    void ended.then(async exitCode => {
        if (exitCode !== 0) {
            return;
        }
        const migration = await deps.findMigration(projectFolder, migrationName, started);
        if (migration) {
            await deps.open(migration);
        }
    });
}

/** Folders `dotnet ef` never writes a migration into */
const NOT_MIGRATION_FOLDERS = new Set(['bin', 'obj', 'node_modules']);

/**
 * The file of the migration `migrations add <name>` just wrote: `<timestamp>_<name>.cs` (`.vb` with the Visual Basic
 * design package), not its `.Designer.cs` or the model snapshot, anywhere under the project folder (Migrations/ by default, the
 * folder of the existing migrations or `--output-dir` else), changed since `since`. The newest when there are several.
 */
export async function findNewMigration(folder: string, migrationName: string, since: number): Promise<string | undefined> {
    const pattern = new RegExp(`^\\d+_${migrationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(cs|vb)$`, 'i');
    const found: Array<{ file: string; time: number }> = [];
    const walk = async (dir: string): Promise<void> => {
        let entries: fs.Dirent[];
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!entry.name.startsWith('.') && !NOT_MIGRATION_FOLDERS.has(entry.name.toLowerCase())) {
                    await walk(full);
                }
            } else if (pattern.test(entry.name)) {
                const time = await fs.promises.stat(full).then(stat => stat.mtimeMs, () => 0);
                // The file system's clock can round down to the second (or two on FAT)
                if (time >= since - 2000) {
                    found.push({ file: full, time });
                }
            }
        }
    };
    await walk(folder);
    return found.sort((a, b) => b.time - a.time || b.file.localeCompare(a.file))[0]?.file;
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

/** The host of ef6.dll for .NET Framework builds (`ef6HostProject`), built once per EntityFramework version and .NET SDK */
async function ef6Host(project: string, entityFrameworkVersion: string): Promise<{ deps: string; runtimeConfig: string; packageFolders: string[] } | string> {
    try {
        // The SDK of the project's folder (global.json) builds the host for its own .NET
        const sdk = (await execDotnet(['--version'], { cwd: path.dirname(project), timeout: 60000 })).stdout.trim();
        const targetFramework = `net${sdk.split('.')[0]}.0`;
        const dir = privateTempDir('ef6-host', `${entityFrameworkVersion}-${targetFramework}`);
        const output = path.join(dir, 'bin', 'Debug', targetFramework);
        const depsFile = path.join(output, `${EF6_HOST}.deps.json`);
        const runtimeConfig = path.join(output, `${EF6_HOST}.runtimeconfig.json`);
        if (!fs.existsSync(depsFile) || !fs.existsSync(runtimeConfig)) {
            const csproj = path.join(dir, `${EF6_HOST}.csproj`);
            fs.writeFileSync(csproj, ef6HostProject(entityFrameworkVersion, targetFramework));
            await execDotnet(['build', csproj, '-nologo', '-v', 'q'], { cwd: dir, timeout: 600000 });
        }
        const assets = fs.readFileSync(path.join(dir, 'obj', 'project.assets.json'), 'utf8');
        return { deps: ef6HostDeps(fs.readFileSync(depsFile, 'utf8'), EF6_HOST), runtimeConfig, packageFolders: packageFolders(assets) };
    } catch (error) {
        return t('Preparing ef6 on .NET for {0} failed: {1}', nameOf(project), cliFailureReason(error));
    }
}

/**
 * A copy of the .NET Framework build without its net45 EntityFramework assemblies, with the host's deps.json, in a private temp folder
 * of the project (made again for each command: the build changes)
 */
function stageBuild(project: string, targetDir: string, deps: string): string {
    const dir = privateTempDir('ef6-stage', createHash('sha256').update(project).digest('hex').slice(0, 16));
    for (const entry of fs.readdirSync(dir)) {
        fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
    }
    if (fs.existsSync(targetDir)) {
        fs.cpSync(targetDir, dir, { recursive: true, filter: source => ef6StagedFile(path.basename(source)) });
    }
    fs.writeFileSync(path.join(dir, `${EF6_HOST}.deps.json`), deps);
    return dir;
}

/**
 * How ef6 runs for a project after its build: MSBuild's properties of the project, the EntityFramework package it restored
 * (project.assets.json), the ef6 of that package for its framework; the startup project's App.config / Web.config and App_Data
 */
export async function ef6InvocationFor(project: string, startupProject: string | undefined, framework: string | undefined): Promise<Ef6Invocation | string> {
    const name = nameOf(project);
    const props = await queryProperties(project, { tags: EF6_PROPERTIES, configuration: 'Debug', framework });
    if (!props?.TargetPath) {
        return t('MSBuild could not evaluate {0}.', name);
    }
    let assets = '';
    try {
        assets = fs.readFileSync(props.ProjectAssetsFile || path.join(path.dirname(project), 'obj', 'project.assets.json'), 'utf8');
    } catch {
        return t('{0} is not restored (no project.assets.json); build it first.', name);
    }
    const packageFolder = ef6PackageFolder(assets, fs.existsSync);
    const listDir = (dir: string) => { try { return fs.readdirSync(dir); } catch { return []; } };
    // .NET Framework outside Windows: the package's ef6.dll on .NET against the build (Mono cannot run ef6.exe, see ef6OnDotnet)
    const onDotnet = ef6OnDotnet(props.TargetFrameworkIdentifier, process.platform);
    const tool = packageFolder && ef6Tool(packageFolder, onDotnet
        ? { identifier: '.NETCoreApp', version: 'v6.0', platformTarget: '' }
        : { identifier: props.TargetFrameworkIdentifier, version: props.TargetFrameworkVersion, platformTarget: props.PlatformTarget ?? '' },
    { exists: fs.existsSync, listDir });
    if (!packageFolder || !tool) {
        return t('The EntityFramework package of {0} has no ef6 for {1} (EF6 6.3 or later has it).', name, `${props.TargetFrameworkIdentifier} ${props.TargetFrameworkVersion}`);
    }
    let invocation: Omit<Ef6Invocation, 'config' | 'dataDir'>;
    if (onDotnet) {
        const host = await ef6Host(project, path.basename(packageFolder));
        if (typeof host === 'string') {
            return host;
        }
        const stageDir = stageBuild(project, props.TargetDir, host.deps);
        invocation = ef6NetFrameworkHostInvocation(project, props as unknown as Ef6Properties, tool.file, {
            stageDir, depsFile: path.join(stageDir, `${EF6_HOST}.deps.json`), runtimeConfig: host.runtimeConfig, packageFolders: host.packageFolders,
        });
    } else {
        invocation = ef6Invocation(project, props as unknown as Ef6Properties, tool, {
            packageFolders: packageFolders(assets),
            exists: fs.existsSync,
            runtimeConfig: version => {
                const file = path.join(privateTempDir('ef6'), `net${version}.runtimeconfig.json`);
                fs.writeFileSync(file, runtimeConfigText(version));
                return file;
            },
        });
    }
    const startupDir = path.dirname(startupProject ?? project);
    const config = startupConfigFile(startupDir, (() => { try { return fs.readdirSync(startupDir); } catch { return []; } })());
    const isWeb = SolutionService.getActiveSolution()?.getProject(startupProject ?? project)?.isWebProject ?? false;
    return { ...invocation, ...(config ? { config } : {}), ...(isWeb ? { dataDir: path.join(startupDir, 'App_Data') } : {}) };
}

let efOutput: vscode.OutputChannel | undefined;

const EF_TOOL = 'dotnet-ef';
const NOTED_KEY = 'shinobi.entityFramework.toolVersionNoted';

/** The EF Core version of a project: its package references (MSBuild's evaluation), else its restore */
async function efCoreVersionOf(project: string): Promise<string | undefined> {
    const evaluated = await ProjectItemsService.instance.evaluatePackages(project).catch(() => undefined);
    return projectEfCoreVersion(project, evaluated?.references ?? []);
}

const efToolDeps: EfToolDeps = {
    efCoreVersion: efCoreVersionOf,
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

/** `dotnet-ef` is there (or installed after asking), for the form's DbContext list and Run */
export const ensureDotnetEf = (cwd: string, project: string) => ensureEfTool(cwd, project, efToolDeps);

/** The `--framework` of a project and its startup project, from the solution model */
export function frameworkOf(project: string, startupProject: string | undefined): string | undefined {
    const solution = SolutionService.getActiveSolution();
    const frameworks = (file: string) => solution?.getProject(file)?.frameworks ?? [];
    return efFramework(frameworks(project), startupProject ? frameworks(startupProject) : undefined, solution?.getActiveFramework());
}

const isRestored = (project: string) => fs.existsSync(path.join(path.dirname(project), 'obj', 'project.assets.json'));

export const vscodeDeps: EfDeps = {
    ensureTool: ensureDotnetEf,
    isExecutable: project => SolutionService.getActiveSolution()?.getProject(project)?.isExecutable ?? false,
    framework: frameworkOf,
    confirm: async (message, button) => (await vscode.window.showWarningMessage(message, { modal: true }, button)) === button,
    run: (file, args, cwd, label) => {
        if (!connectionInArgs(args)) {
            return runTask(new vscode.Task({ type: 'shinobi-dotnet-ef' }, solutionWorkspaceFolder() ?? vscode.TaskScope.Workspace,
                label, 'shinobi-dotnet', new vscode.ProcessExecution(file, args, { cwd }), '$msCompile'));
        }
        // VS Code echoes a process task's command line at the top of its terminal, where a connection string's password would stay
        // in the scrollback: with one, the terminal runs the process itself and shows the line with the secrets masked
        return new Promise<number | undefined>(resolve => {
            const execution = new vscode.CustomExecution(async () => processTerminal(file, args, cwd, maskedCommandLine(file, args, process.platform), undefined, resolve));
            const task = new vscode.Task({ type: 'shinobi-dotnet-ef' }, solutionWorkspaceFolder() ?? vscode.TaskScope.Workspace, label, 'shinobi-dotnet', execution, '$msCompile');
            task.presentationOptions = { echo: false };
            vscode.tasks.executeTask(task).then(undefined, () => resolve(undefined));
        });
    },
    findMigration: findNewMigration,
    open: async file => { await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false }); },
    now: () => Date.now(),
    scriptPath: efScriptPath,
    // Like Visual Studio's Script-Migration, the script opens in an editor: unsaved unless a file was asked for
    script: (args, cwd, file, keep) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Generating the SQL script...') }, async () => {
        if (keep) {
            await execDotnet(args, { cwd, timeout: 180000 });
            await vscode.window.showTextDocument(vscode.Uri.file(file));
            return;
        }
        const content = await readGeneratedScript(file, async () => { await execDotnet(args, { cwd, timeout: 180000 }); });
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'sql', content }));
    })),
    runtime: () => currentRuntime(process.platform, process.arch),
    contextInfo: (args, cwd) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Reading the database of the DbContext...') },
        () => execDotnet(args, { cwd, timeout: 180000 }).then(result => result.stdout))),
    isRestored,
    restore: projects => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Restoring packages...') }, async () => {
        for (const project of projects) {
            try {
                await execDotnet(['restore', project], { cwd: path.dirname(project), timeout: 300000 });
            } catch (error) {
                vscodeDeps.fail(t('Restoring {0} failed.', nameOf(project)), error);
                return false;
            }
        }
        return true;
    })),
    build: async (project, framework) => {
        const task = new vscode.Task({ type: 'shinobi-dotnet-ef' }, solutionWorkspaceFolder() ?? vscode.TaskScope.Workspace, t('Build {0}', nameOf(project)), 'shinobi-dotnet',
            new vscode.ProcessExecution('dotnet', ['build', project, ...(framework ? ['--framework', framework] : [])], { cwd: path.dirname(project) }), '$msCompile');
        return await runTask(task) === 0;
    },
    ef6: ef6InvocationFor,
    migrationResources: async (project, framework) => {
        const props = await queryProperties(project, { tags: ['TargetFrameworkIdentifier', RESOURCE_CONVENTION], configuration: 'Debug', framework });
        let text: string;
        try {
            text = await fs.promises.readFile(project, 'utf8');
        } catch {
            return;
        }
        if (!props || !needsMigrationResourceConvention(props.TargetFrameworkIdentifier ?? '', props[RESOURCE_CONVENTION], text)) {
            return;
        }
        const written = setProperty(text, RESOURCE_CONVENTION, 'true', { insertOnly: true });
        if (isRefusal(written.outcome)) {
            void vscode.window.showWarningMessage(t('{0} needs <{1}>true</{1}> for the migrations\' resources (an SDK-style .NET Framework project), and it cannot be written ({2}). Add it to the project file yourself.',
                nameOf(project), RESOURCE_CONVENTION, written.outcome));
            return;
        }
        if (written.outcome !== 'unchanged') {
            await writeFileRetrying(project, written.text);
            void vscode.window.showInformationMessage(t('{0}: added <{1}>true</{1}>. Without it an SDK-style .NET Framework project embeds the migrations\' .resx files under their file names, and Update Database cannot find them.',
                nameOf(project), RESOURCE_CONVENTION));
        }
    },
    runProcess: (file, args, cwd) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Generating the SQL script...') },
        () => runProcess(file, args, cwd, { DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' }))),
    showScript: async (sql, file) => {
        if (file) {
            await fs.promises.writeFile(file, sql, 'utf8');
            await vscode.window.showTextDocument(vscode.Uri.file(file));
            return;
        }
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'sql', content: sql }));
    },
    efCoreVersion: efCoreVersionOf,
    notify: (message, warning) => {
        void (warning ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message));
    },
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
