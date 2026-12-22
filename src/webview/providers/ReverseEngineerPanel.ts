import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { privateTempDir } from '../../core/privateTemp';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
import { ReverseEngineerInit, ReverseEngineerMessage, ReverseEngineerRequest } from '../../types/reverseEngineer';
import {
    EF_PROVIDERS, EF_PROVIDER_NAMES, EFCPT_COMMAND, EFCPT_TOOL, EfProvider, defaultOptions, optionsFromConfig, selectionFromConfig, sqliteConnectionString, suggestContextName,
} from '../../services/entityFramework/efptConfig';
import {
    EfcptToolDeps, RefreshDeps, StoredConnection, configReadProblem, ensureEfcpt, projectConfigs, providerOfPackages, readConfig, readDatabaseObjects, refreshFromDatabase, reverseEngineer,
} from '../../services/entityFramework/reverseEngineer';
import { efCoreVersion } from '../../services/entityFramework/efToolVersion';
import { ensureTool, restoreWithProgress, showFailure, toolsOutput } from '../../services/tools/toolInstallOffer';
import { findTool, runProcess, updateTool } from '../../services/tools/dotnetTools';
import { ProjectItemsService } from '../../services/project/items/projectItemsService';
import { PackageBrowseService } from '../../services/nuget/packageBrowseService';
import { NamespaceService } from '../../services/code/namespaceService';
import { DebugConfigService } from '../../services/debug/debugConfigService';
import { featureContext } from '../../features/loaders';
import { scaffoldDeps } from './ScaffoldWizardPanel';

const log = logger('ReverseEngineer');

let output: vscode.OutputChannel | undefined;
const efcptOutput = () => output ??= vscode.window.createOutputChannel('Shinobi .NET Studio: EF Core Power Tools');

const NOTED_KEY = 'shinobi.entityFramework.efcptVersionNoted';
const SECRET_PREFIX = 'shinobi.efpt.connection:';
/** The connections of this session, when the secret storage cannot keep them */
const sessionConnections = new Map<string, StoredConnection>();

/** The package references of the project as MSBuild evaluates them */
async function packagesOf(project: string): Promise<{ id: string; version: string }[]> {
    const evaluated = await ProjectItemsService.instance.evaluatePackages(project).catch(() => undefined);
    return evaluated ? evaluated.references.map(reference => ({ id: reference.id, version: reference.version })) : scaffoldDeps.projectPackages(project);
}

/** Where `dotnet tool install --global` puts a tool's command */
function globalToolPath(command: string): string {
    const home = process.env.DOTNET_CLI_HOME || os.homedir();
    return path.join(home, '.dotnet', 'tools', process.platform === 'win32' ? `${command}.exe` : command);
}

const efcptToolDeps: EfcptToolDeps = {
    efCoreVersion: async project => efCoreVersion(await packagesOf(project)),
    framework: async project => (await DebugConfigService.extractTargetFrameworks(project))[0],
    installed: async cwd => {
        const found = await findTool(EFCPT_TOOL, cwd);
        return found && { version: found.version, scope: found.scope };
    },
    versions: async () => {
        const details = await PackageBrowseService.getPackageDetails(EFCPT_TOOL);
        return details ? [...(details.versions ?? []), details.currentVersion].filter(Boolean) : [];
    },
    // The same install as every tool: restored when the manifest lists it, else for the repository or globally after asking
    install: (cwd, question, version) => ensureTool({ packageId: EFCPT_TOOL, cwd, question, ...(version && { version }) }),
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
        const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Updating {0}...', EFCPT_TOOL) },
            () => updateTool(EFCPT_TOOL, scope, { cwd, from, version }));
        out.appendLine(result.output);
        if (result.code !== 0) {
            void showFailure(t('Updating {0} failed.', EFCPT_TOOL), out);
            return false;
        }
        return true;
    },
    command: scope => scope === 'local'
        ? { file: 'dotnet', args: ['tool', 'run', EFCPT_COMMAND, '--'] }
        : { file: globalToolPath(EFCPT_COMMAND), args: [] },
    // efcpt --version ends with exit code 1 (its parser's way after --version): its version line says it ran
    runs: async (command, cwd) => /efcpt\.\d+ \d+\./.test((await runProcess(command.file, [...command.args, '--version'], cwd, { DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' })).output),
    restore: cwd => restoreWithProgress(cwd, efcptOutput()),
};

export const reverseEngineerDeps: RefreshDeps = {
    efcpt: project => ensureEfcpt(project, efcptToolDeps),
    run: (command, args, cwd) => runProcess(command.file, [...command.args, ...args], cwd, { DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' }),
    tempDir: () => privateTempDir('efpt', randomUUID()),
    removeDir: dir => fs.promises.rm(dir, { recursive: true, force: true }),
    readText: file => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } },
    writeText: (file, text) => fs.promises.writeFile(file, text, 'utf8'),
    listDir: dir => { try { return fs.readdirSync(dir); } catch { return []; } },
    // The connection string can hold a password: in VS Code's secret storage of this machine, not in the shared file
    // (a system without a keyring: for this session only)
    getConnection: async file => {
        try {
            const stored = await featureContext()?.secrets.get(SECRET_PREFIX + file);
            const parsed = stored ? JSON.parse(stored) as StoredConnection : undefined;
            if (parsed && EF_PROVIDERS.includes(parsed.provider) && typeof parsed.connectionString === 'string') {
                return parsed;
            }
        } catch (error) {
            log.error('Reading the connection from the secret storage failed:', error);
        }
        return sessionConnections.get(file);
    },
    setConnection: async (file, connection) => {
        sessionConnections.set(file, connection);
        try {
            await featureContext()?.secrets.store(SECRET_PREFIX + file, JSON.stringify(connection));
        } catch (error) {
            log.error('Keeping the connection in the secret storage failed:', error);
        }
    },
    efCoreVersion: async project => efCoreVersion(await packagesOf(project)),
    projectPackages: packagesOf,
    versions: id => scaffoldDeps.versions(id),
    installPackages: (project, packages) => scaffoldDeps.installPackages(project, packages),
    ask: async (message, detail, button) => await vscode.window.showWarningMessage(message, { modal: true, detail }, button) === button,
    progress: (title, task) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, task)),
    log: text => { if (text.trim()) { efcptOutput().appendLine(text.trimEnd()); } },
    refreshProject: project => scaffoldDeps.refresh(project),
    pick: async (items, placeHolder) => (await vscode.window.showQuickPick(items, { placeHolder }))?.value,
    askConnection: async provider => {
        const picked = await vscode.window.showQuickPick(
            [provider, ...EF_PROVIDERS.filter(p => p !== provider)].map(p => ({ label: EF_PROVIDER_NAMES[p], value: p })),
            { placeHolder: t('Which database provider? This machine has no connection for this configuration yet.') });
        if (!picked) {
            return undefined;
        }
        const connectionString = await vscode.window.showInputBox({
            prompt: t('Connection string of the {0} database (kept on this machine, not in efpt.config.json)', EF_PROVIDER_NAMES[picked.value]),
            placeHolder: CONNECTION_EXAMPLES[picked.value],
            ignoreFocusOut: true,
            validateInput: value => value.trim() ? undefined : t('Enter a connection string'),
        });
        return connectionString?.trim() ? { provider: picked.value, connectionString: connectionString.trim() } : undefined;
    },
    confirm: async (message, button) => await vscode.window.showWarningMessage(message, { modal: true }, button) === button,
    info: message => { void vscode.window.showInformationMessage(message); },
    warn: message => { void vscode.window.showWarningMessage(message); },
    fail: message => { void showFailure(message, efcptOutput()); },
};

/** What a connection string of each provider looks like */
const CONNECTION_EXAMPLES: Readonly<Record<EfProvider, string>> = {
    sqlserver: 'Server=localhost;Database=Shop;Trusted_Connection=True;TrustServerCertificate=True',
    sqlite: 'Data Source=shop.db',
    postgres: 'Host=localhost;Database=shop;Username=postgres;Password=...',
};

/** The project's namespace: MSBuild's RootNamespace, else the project's name */
async function rootNamespaceOf(project: string): Promise<string> {
    const fromMsBuild = await NamespaceService.calculateExpectedNamespace(path.join(path.dirname(project), 'File.cs'), project).catch(() => null);
    return fromMsBuild || path.basename(project, path.extname(project)).replace(/[^A-Za-z0-9_.]/g, '_');
}

async function wizardInit(project: string, configFile: string): Promise<ReverseEngineerInit> {
    const { config, existing } = readConfig(configFile, reverseEngineerDeps);
    const stored = await reverseEngineerDeps.getConnection(configFile);
    const provider = stored?.provider ?? providerOfPackages(await packagesOf(project).catch(() => []));
    return {
        projectName: path.basename(project, path.extname(project)),
        configFile: path.basename(configFile),
        existing,
        provider,
        connectionString: stored?.connectionString ?? '',
        options: optionsFromConfig(config, defaultOptions(await rootNamespaceOf(project), '')),
        selection: selectionFromConfig(config),
    };
}

/** Entity Framework > Reverse Engineer...: EF Core Power Tools' wizard in an editor tab (connection, objects, options) */
export async function openReverseEngineer(extensionUri: vscode.Uri, project: string): Promise<void> {
    const projectName = path.basename(project, path.extname(project));
    const configs = projectConfigs(project, reverseEngineerDeps);
    // Power Tools asks which configuration when a project has several (efpt.<name>.config.json)
    const configFile = configs.length > 1
        ? await reverseEngineerDeps.pick(configs.map(file => ({ label: path.basename(file), value: file })), t('Which configuration of {0}?', projectName))
        : configs[0] ?? path.join(path.dirname(project), 'efpt.config.json');
    if (!configFile) {
        return;
    }
    try {
        readConfig(configFile, reverseEngineerDeps);
    } catch (error) {
        reverseEngineerDeps.fail(configReadProblem(configFile, error));
        return;
    }

    const title = t('Reverse Engineer: {0}', projectName);
    const panel = vscode.window.createWebviewPanel('shinobi.reverseEngineer', title, vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
    });
    panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, panel.webview, title, 'ef-reverse-engineer', true);
    // The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false
    const webview = panel.webview;
    const post = (message: ReverseEngineerMessage) => webview.postMessage(message);
    let running = false;
    /** One request at a time (Enter twice would run efcpt twice); errors go to the wizard */
    const busy = async (work: () => Promise<void>) => {
        if (running) {
            return;
        }
        running = true;
        await post({ type: 'busy', busy: true });
        try {
            await work();
        } catch (error) {
            log.error('Reverse Engineer failed:', error);
            await post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        }
        running = false;
        await post({ type: 'busy', busy: false });
    };

    panel.webview.onDidReceiveMessage(async (message: ReverseEngineerRequest) => {
        switch (message.type) {
            case 'ready':
                try {
                    await post({ type: 'init', payload: await wizardInit(project, configFile) });
                } catch (error) {
                    log.error('Reading the project failed:', error);
                    await post({ type: 'error', message: String(error) });
                }
                break;
            case 'browse': {
                const picked = await vscode.window.showOpenDialog({
                    canSelectMany: false,
                    defaultUri: vscode.Uri.file(path.dirname(project)),
                    filters: { [t('SQLite databases')]: ['db', 'sqlite', 'sqlite3', 'db3'], [t('All files')]: ['*'] },
                    openLabel: t('Select'),
                });
                if (picked?.[0]) {
                    await post({ type: 'browsed', connectionString: sqliteConnectionString(picked[0].fsPath) });
                }
                break;
            }
            case 'connect':
                await busy(async () => {
                    const connection = { provider: message.provider, connectionString: message.connectionString.trim() };
                    const objects = await readDatabaseObjects(project, connection, reverseEngineerDeps);
                    if (objects) {
                        await post({ type: 'objects', objects, contextName: suggestContextName(connection.connectionString, connection.provider) });
                    }
                });
                break;
            case 'generate':
                await busy(async () => {
                    const outcome = await reverseEngineer(project, configFile, {
                        connection: { provider: message.provider, connectionString: message.connectionString.trim() },
                        objects: message.objects,
                        options: message.options,
                    }, reverseEngineerDeps);
                    if (outcome.kind === 'done') {
                        panel.dispose();
                        void vscode.window.showInformationMessage(t('The code of {0} was generated from the database; the choices are in {1}.', projectName, path.basename(configFile)));
                    } else if (outcome.kind === 'error') {
                        await post({ type: 'error', message: outcome.message });
                    }
                });
                break;
            case 'cancel':
                panel.dispose();
                break;
        }
    });
}

/** Entity Framework > Refresh from Database */
export function refreshProjectFromDatabase(project: string): Promise<void> {
    return refreshFromDatabase(project, reverseEngineerDeps);
}
