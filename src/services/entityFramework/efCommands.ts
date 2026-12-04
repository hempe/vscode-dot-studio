import * as vscode from 'vscode';
import * as path from 'path';
import { execDotnet } from '../nuget/dotnetCli';
import { SolutionService } from '../solution/solutionService';
import { DebugConfigService } from '../debug/debugConfigService';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { EfAction, efArgs, efStartup, migrationNameProblem, parseDbContexts } from './efArgs';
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
}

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
};
