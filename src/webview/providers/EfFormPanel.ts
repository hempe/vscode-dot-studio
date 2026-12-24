import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
import {
    EF_TOOL_COMMANDS, EfFormCommand, EfFormInit, EfFormMessage, EfFormMigration, EfFormRequest, EfFormValues, EfProjectChoice, EfTool, needsMigrations, takesConnection,
} from '../../types/commands/efForm';
import { EfFormMemory, contextKey, formDefaults, rememberForm } from '../../services/entityFramework/efFormMemory';
import * as efCommands from '../../services/entityFramework/efCommands';
import type { EfRunOutcome } from '../../services/entityFramework/efCommands';
import { BUNDLE_RUNTIMES, bundleFileName, currentRuntime, efDbContextListArgs, efMigrationsListArgs, efStartup, parseDbContexts, parseMigrations } from '../../services/entityFramework/efArgs';
import { Ef6Invocation, commandLine, ef6Args, efCoreArgs } from '../../services/entityFramework/efCommandLine';
import { ef6Migrations, findClasses } from '../../services/entityFramework/ef6Tool';
import { cliFailureReason, execDotnet } from '../../services/nuget/dotnetCli';
import { SolutionService } from '../../services/solution/solutionService';
import { DebugConfigService } from '../../services/debug/debugConfigService';
import { featureContext } from '../../features/loaders';

const log = logger('EfForm');

/** A project of the solution as the form needs it */
export interface EfSolutionProject {
    readonly path: string;
    readonly name: string;
    readonly isExecutable: boolean;
    /** References EF Core / EF6 */
    readonly core: boolean;
    readonly ef6: boolean;
}

/** What the form needs from VS Code, the solution and the tools; replaced in tests */
export interface EfFormEnv {
    /** The .NET projects of the solution */
    projects(): EfSolutionProject[];
    solutionStartup(): string | null;
    /** The memory of the solution (workspace state) */
    memory(): EfFormMemory;
    saveMemory(memory: EfFormMemory): void;
    /** The connection string kept for the project on this machine (secret storage) */
    connection(project: string): Promise<{ connection: string; provider: string } | undefined>;
    saveConnection(project: string, value: { connection: string; provider: string } | undefined): Promise<void>;
    /** The DbContexts (EF6: migrations configurations; Enable Migrations: DbContexts) of the values' project */
    listContexts(values: EfFormValues, command: EfFormCommand): Promise<{ contexts: string[]; error?: string }>;
    listMigrations(command: EfFormCommand, values: EfFormValues): Promise<{ migrations: EfFormMigration[]; error?: string }>;
    commandLine(command: EfFormCommand, values: EfFormValues): Promise<string>;
    run(command: EfFormCommand, values: EfFormValues, migrations: readonly EfFormMigration[]): Promise<EfRunOutcome>;
    /** Save As for the output file of the command (the script, the bundle) */
    saveAs(command: EfFormCommand, values: EfFormValues): Promise<string | undefined>;
    copy(text: string): void;
    /** Bundle Migrations: the file to start with */
    bundleOutput(): string;
    runtime(): string;
}

const TITLES: Readonly<Record<EfFormCommand, () => string>> = {
    addMigration: () => t('Add Migration'),
    enableMigrations: () => t('Enable Migrations'),
    removeMigration: () => t('Remove Migration'),
    updateDatabase: () => t('Update Database'),
    generateScript: () => t('Generate SQL Script'),
    listMigrations: () => t('List Migrations'),
    bundleMigrations: () => t('Bundle Migrations'),
    optimizeDbContext: () => t('Optimize DbContext'),
    dropDatabase: () => t('Drop Database'),
};

const open = new Map<string, vscode.WebviewPanel>();

/** Entity Framework > <command>...: the form of the command for the project, in an editor tab */
export async function openEfForm(extensionUri: vscode.Uri, command: EfFormCommand, project: string, env: EfFormEnv = vscodeEnv): Promise<void> {
    const key = `${command}|${project}`;
    const existing = open.get(key);
    if (existing) {
        existing.reveal();
        return;
    }
    const projectName = path.basename(project, path.extname(project));
    const title = t('{0}: {1}', TITLES[command](), projectName);
    const panel = vscode.window.createWebviewPanel('shinobi.efForm', title, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
    });
    open.set(key, panel);
    panel.onDidDispose(() => open.delete(key));
    panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, panel.webview, title, 'ef-command', true);
    // The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false
    const webview = panel.webview;
    const post = (message: EfFormMessage) => Promise.resolve(webview.postMessage(message)).then(() => undefined, () => undefined);

    let values: EfFormValues | undefined;
    let migrations: readonly EfFormMigration[] = [];
    /** What the contexts were listed for (project, startup project, tool): another one lists them again */
    let contextsFor = '';
    /** The latest list: an older answer that comes late is dropped */
    let contextsRun = 0;
    let migrationsRun = 0;
    let running = false;

    const sendCommandLine = async () => {
        if (values) {
            const current = values;
            const text = await env.commandLine(command, current).catch(error => String(error));
            if (current === values) {
                await post({ type: 'commandLine', text });
            }
        }
    };
    const loadMigrations = async () => {
        if (!values || !needsMigrations(command)) {
            return;
        }
        const run = ++migrationsRun;
        await post({ type: 'migrations', loading: true, migrations: [] });
        const result = await env.listMigrations(command, values).catch(error => ({ migrations: [], error: String(error) }));
        if (run === migrationsRun) {
            migrations = result.migrations;
            await post({ type: 'migrations', loading: false, migrations: result.migrations, ...(result.error ? { error: result.error } : {}) });
        }
    };
    const loadContexts = async () => {
        if (!values) {
            return;
        }
        contextsFor = `${values.tool}|${values.project}|${values.startupProject}`;
        const run = ++contextsRun;
        await post({ type: 'contexts', loading: true, contexts: [], context: values.context });
        const result = await env.listContexts(values, command).catch(error => ({ contexts: [] as string[], error: String(error) }));
        if (run !== contextsRun || !values) {
            return;
        }
        // One: no --context needed; several: the remembered one or the one given, else the first
        const remembered = env.memory().contexts?.[contextKey(values.tool, values.project)];
        const context = result.contexts.length <= 1 ? ''
            : [values.context, remembered].find(c => c && result.contexts.includes(c)) ?? result.contexts[0];
        values = { ...values, context };
        await post({ type: 'contexts', loading: false, contexts: result.contexts, context, ...(result.error ? { error: result.error } : {}) });
        await sendCommandLine();
        await loadMigrations();
    };

    panel.webview.onDidReceiveMessage(async (message: EfFormRequest) => {
        try {
            switch (message.type) {
                case 'ready': {
                    const init = await formInit(command, project, env);
                    values = init.values;
                    await post({ type: 'init', payload: init });
                    await sendCommandLine();
                    void loadContexts();
                    break;
                }
                case 'change': {
                    const before = values;
                    values = message.values;
                    await sendCommandLine();
                    if (`${values.tool}|${values.project}|${values.startupProject}` !== contextsFor) {
                        void loadContexts();
                    } else if (before && before.context !== values.context) {
                        void loadMigrations();
                    }
                    break;
                }
                case 'run': {
                    if (running) {
                        return;
                    }
                    running = true;
                    await post({ type: 'busy', busy: true });
                    const runValues = message.values;
                    try {
                        const outcome = await env.run(command, runValues, migrations);
                        if (outcome.kind === 'started') {
                            env.saveMemory(rememberForm(env.memory(), command, runValues));
                            if (takesConnection(command, runValues.tool)) {
                                await env.saveConnection(runValues.project, runValues.connection.trim()
                                    ? { connection: runValues.connection.trim(), provider: runValues.connectionProvider.trim() } : undefined);
                            }
                            panel.dispose();
                            return;
                        }
                        if (outcome.kind === 'error') {
                            await post({ type: 'error', message: outcome.message });
                        }
                    } finally {
                        running = false;
                        await post({ type: 'busy', busy: false });
                    }
                    break;
                }
                case 'browse': {
                    const picked = await env.saveAs(command, message.values);
                    if (picked) {
                        await post({ type: 'browsed', path: picked });
                    }
                    break;
                }
                case 'copy':
                    env.copy(message.text);
                    break;
                case 'cancel':
                    panel.dispose();
                    break;
            }
        } catch (error) {
            log.error('The Entity Framework form failed:', error);
            await post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        }
    });
}

/** The menu's way in: the extension's folder from the activation */
export async function openEfFormFromMenu(command: EfFormCommand, project: string): Promise<void> {
    const extensionUri = featureContext()?.extensionUri;
    if (extensionUri) {
        await openEfForm(extensionUri, command, project);
    }
}

/** What the form starts with: the tools of the project that have the command, the projects, the remembered values */
async function formInit(command: EfFormCommand, project: string, env: EfFormEnv): Promise<EfFormInit> {
    const projects = env.projects();
    const self = projects.find(p => p.path === project);
    const tools = (['core', 'ef6'] as const).filter(tool => (tool === 'core' ? self?.core : self?.ef6) && EF_TOOL_COMMANDS[tool].includes(command));
    const choice = (p: EfSolutionProject): EfProjectChoice => ({ path: p.path, name: p.name });
    const startupProjects = [...projects.filter(p => p.isExecutable), ...projects.filter(p => !p.isExecutable)].map(choice);
    const guess = efStartup(project, self?.isExecutable ?? false, env.solutionStartup());
    const usable: EfTool[] = tools.length > 0 ? tools : ['core'];
    return {
        command,
        projectName: self?.name ?? path.basename(project, path.extname(project)),
        tools: usable,
        projects: { core: projects.filter(p => p.core).map(choice), ef6: projects.filter(p => p.ef6).map(choice) },
        startupProjects,
        values: formDefaults({
            command, project, tools: usable, memory: env.memory(), startupGuess: guess.startupProject ?? '', startupChoices: startupProjects.map(p => p.path),
            bundleOutput: env.bundleOutput(), connection: await env.connection(project),
        }),
        runtimes: BUNDLE_RUNTIMES,
        thisRuntime: env.runtime(),
    };
}

// ---- VS Code ----

const MEMORY_KEY = 'shinobi.entityFramework.forms';
const SECRET_PREFIX = 'shinobi.ef.connection:';
/** The connection strings of this session, when the secret storage cannot keep them */
const sessionConnections = new Map<string, { connection: string; provider: string }>();

const solutionPath = () => SolutionService.getActiveSolution()?.solutionPath ?? '';
const startupOf = (values: EfFormValues) => values.startupProject.trim() && values.startupProject !== values.project ? values.startupProject.trim() : undefined;

/** The .cs files of a project's folder (not bin, obj or hidden folders), for EF6's classes and migrations */
function sourceFiles(dir: string, depth = 0): string[] {
    if (depth > 8) {
        return [];
    }
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return [];
    }
    return entries.flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return /^(bin|obj|node_modules)$/i.test(entry.name) || entry.name.startsWith('.') ? [] : sourceFiles(full, depth + 1);
        }
        return entry.name.endsWith('.cs') || entry.name.endsWith('.vb') ? [full] : [];
    });
}

/** ef6's invocation for the command line shown, per project, startup project and framework (an MSBuild evaluation each) */
const invocations = new Map<string, Promise<Ef6Invocation | string>>();

const vscodeEnv: EfFormEnv = {
    projects: () => [...(SolutionService.getActiveSolution()?.projects.values() ?? [])]
        .filter(p => p.kind === 'dotnet')
        .map(p => ({ path: p.projectPath, name: p.name, isExecutable: p.isExecutable, core: p.usesEntityFramework, ef6: p.usesEntityFramework6 })),
    solutionStartup: () => DebugConfigService.getStartupProject(),
    memory: () => featureContext()?.workspaceState.get<Record<string, EfFormMemory>>(MEMORY_KEY)?.[solutionPath()] ?? {},
    saveMemory: memory => {
        const state = featureContext()?.workspaceState;
        void state?.update(MEMORY_KEY, { ...state.get<Record<string, EfFormMemory>>(MEMORY_KEY), [solutionPath()]: memory });
    },
    // The connection string can hold a password: VS Code's secret storage of this machine (no keyring: this session only)
    connection: async project => {
        const key = `${SECRET_PREFIX}${solutionPath()}|${project}`;
        try {
            const stored = await featureContext()?.secrets.get(key);
            if (stored) {
                const parsed = JSON.parse(stored) as { connection?: unknown; provider?: unknown };
                if (typeof parsed.connection === 'string') {
                    return { connection: parsed.connection, provider: typeof parsed.provider === 'string' ? parsed.provider : '' };
                }
            }
        } catch (error) {
            log.error('Reading the connection string from the secret storage failed:', error);
        }
        return sessionConnections.get(key);
    },
    saveConnection: async (project, value) => {
        const key = `${SECRET_PREFIX}${solutionPath()}|${project}`;
        const secrets = featureContext()?.secrets;
        try {
            if (value) {
                sessionConnections.set(key, value);
                await secrets?.store(key, JSON.stringify(value));
            } else {
                sessionConnections.delete(key);
                await secrets?.delete(key);
            }
        } catch (error) {
            log.error('Keeping the connection string in the secret storage failed:', error);
        }
    },
    listContexts: async (values, command) => {
        if (values.tool === 'ef6') {
            const sources = sourceFiles(path.dirname(values.project)).filter(file => file.endsWith('.cs')).map(file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } });
            return { contexts: findClasses(sources, command === 'enableMigrations' ? 'DbContext' : 'DbMigrationsConfiguration') };
        }
        const project = values.project;
        const cwd = path.dirname(project);
        if (!await efCommands.ensureDotnetEf(cwd, project)) {
            return { contexts: [], error: t('dotnet-ef is not installed: Run asks again.') };
        }
        const startupProject = startupOf(values);
        const unrestored = [project, ...(startupProject ? [startupProject] : [])].filter(file => !efCommands.vscodeDeps.isRestored(file));
        if (unrestored.length > 0 && !await efCommands.vscodeDeps.restore(unrestored)) {
            return { contexts: [], error: t('Restoring the packages failed.') };
        }
        try {
            const output = (await execDotnet(efDbContextListArgs({ project, startupProject, framework: efCommands.frameworkOf(project, startupProject) }), { cwd, timeout: 180000 })).stdout;
            return { contexts: parseDbContexts(output) };
        } catch (error) {
            return { contexts: [], error: t('Could not list the DbContexts of {0}: {1}', path.basename(project, path.extname(project)), cliFailureReason(error)) };
        }
    },
    listMigrations: async (command, values) => {
        if (values.tool === 'ef6') {
            return { migrations: ef6Migrations(sourceFiles(path.dirname(values.project))) };
        }
        const project = values.project;
        const startupProject = startupOf(values);
        const target = { project, startupProject, context: values.context.trim() || undefined, framework: efCommands.frameworkOf(project, startupProject) };
        try {
            // Update Database reads which are applied (to ask before going back); the script does not need the database
            const output = (await execDotnet(efMigrationsListArgs(target, { connect: command === 'updateDatabase', build: false }), { cwd: path.dirname(project), timeout: 180000 })).stdout;
            return { migrations: parseMigrations(output) };
        } catch (error) {
            return { migrations: [], error: t('Could not read the migrations of {0}.', path.basename(project, path.extname(project))) + ' ' + cliFailureReason(error) };
        }
    },
    commandLine: async (command, values) => {
        const startupProject = startupOf(values);
        if (values.tool === 'core') {
            const extras = { framework: efCommands.frameworkOf(values.project, startupProject), thisRuntime: vscodeEnv.runtime() };
            return commandLine('dotnet', efCoreArgs(command, values, extras), process.platform);
        }
        const framework = efCommands.frameworkOf(values.project, undefined);
        const key = `${values.project}|${startupProject ?? ''}|${framework ?? ''}`;
        let invocation = invocations.get(key);
        if (!invocation) {
            invocation = efCommands.ef6InvocationFor(values.project, startupProject, framework);
            invocations.set(key, invocation);
        }
        const found = await invocation;
        if (typeof found === 'string') {
            invocations.delete(key);
            return found;
        }
        return commandLine(found.file, ef6Args(command, values, found), process.platform);
    },
    run: (command, values, migrations) => efCommands.runEfForm(command, values, migrations),
    saveAs: async (command, values) => {
        const solution = solutionPath();
        const folder = solution ? path.dirname(solution) : path.dirname(values.project);
        const name = path.basename(values.project, path.extname(values.project));
        const current = values.output.trim();
        const fileName = command === 'bundleMigrations' ? bundleFileName(values.runtime || vscodeEnv.runtime()) : `${name}.sql`;
        const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(current || path.join(folder, fileName)),
            saveLabel: t('Select'),
            ...(command === 'generateScript' ? { filters: { [t('SQL scripts')]: ['sql'], [t('All files')]: ['*'] } } : {}),
        });
        return uri?.fsPath;
    },
    copy: text => { void vscode.env.clipboard.writeText(text); },
    bundleOutput: () => {
        const solution = solutionPath();
        return solution ? path.join(path.dirname(solution), bundleFileName(vscodeEnv.runtime())) : '';
    },
    runtime: () => currentRuntime(process.platform, process.arch),
};
