import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { SharedCandidate, SharedInput, analyzeShared, candidateItem, planShared, sharedPreview } from './sharedPackages';
import { collectSharedInput, diskFiles, writeShared } from './sharedPackagesFiles';
import { projectFileKind } from '../../parsers/projectKind';
import { PackageOperationResult } from '../../types/nuget';
import { PackageOperationsService } from './packageOperationsService';
import { solutionProjectStates, vscodeHost } from './centralPackageOperations';
import { SolutionService } from '../solution/solutionService';
import { NodeId } from '../solution/nodeIdService';
import { solutionItemFolderGuid } from '../solution/actions/solutionFileActions';

const log = logger('SharedPackages');

/** What the command needs from VS Code, the CLI and the solution; replaced in tests */
export interface SharedHost {
    /** The candidates the user picked; undefined for Cancel */
    pick(candidates: readonly SharedCandidate[]): Promise<readonly SharedCandidate[] | undefined>;
    /** A modal question; the chosen button, or undefined for Cancel */
    ask(message: string, detail: string, ...buttons: string[]): Promise<string | undefined>;
    /** A modal note (nothing is moved) */
    refuse(message: string): Promise<void>;
    /** Shows a new Directory.Build.props next to the solution as a solution item ("Solution Items") */
    addSolutionItem(file: string): Promise<void>;
    restore(solutionPath: string): Promise<PackageOperationResult>;
    reevaluate(projectPaths: readonly string[]): Promise<void>;
    report(success: boolean, message: string, file: string): Promise<void>;
}

export type SharedOutcome = 'refused' | 'cancelled' | 'failed' | 'moved';

/** Move Shared Packages to Directory.Build.props...: the candidates to pick, a preview, the write, then a restore */
export async function moveSharedPackages(solutionPath: string, input: SharedInput, host: SharedHost): Promise<SharedOutcome> {
    const analysis = analyzeShared(input);
    if (analysis.refusal) {
        await host.refuse(analysis.refusal);
        return 'refused';
    }
    const chosen = await host.pick(analysis.candidates);
    if (!chosen || chosen.length === 0) {
        return 'cancelled';
    }
    const plan = planShared(input, chosen);
    const preview = sharedPreview(plan, input.solutionDir);
    if (await host.ask(preview.message, preview.detail, t('Move')) === undefined) {
        return 'cancelled';
    }
    try {
        await writeShared(plan);
    } catch (error) {
        log.error('Could not move the packages:', error);
        await host.report(false, t('Could not move the packages to Directory.Build.props: {0}', error instanceof Error ? error.message : String(error)), plan.targets[0].path);
        return 'failed';
    }
    log.info(`Moved ${plan.moved.length} packages into ${plan.targets.length} Directory.Build.props files, ${plan.edits.length} project files changed`);
    for (const target of plan.targets.filter(entry => entry.created && path.dirname(entry.path) === path.dirname(solutionPath))) {
        try {
            await host.addSolutionItem(target.path);
        } catch (error) {
            log.warn('Could not add Directory.Build.props to the solution:', error);
        }
    }
    const restore = await host.restore(solutionPath);
    await host.reevaluate(input.projects.map(project => project.path));
    const one = plan.moved.length === 1;
    await host.report(restore.success, restore.success
        ? (one ? t('Moved 1 package to Directory.Build.props. The solution restored.') : t('Moved {0} packages to Directory.Build.props. The solution restored.', plan.moved.length))
        : (one ? t('Moved 1 package to Directory.Build.props, but the restore failed: {0}', restore.message)
            : t('Moved {0} packages to Directory.Build.props, but the restore failed: {1}', plan.moved.length, restore.message)), plan.targets[0].path);
    return 'moved';
}

/** Report with a button that opens the (first) Directory.Build.props; not waited for (a notification stays until it is closed) */
function report(success: boolean, message: string, file: string): Promise<void> {
    const open = t('Open Directory.Build.props');
    const buttons = fs.existsSync(file) ? [open] : [];
    const shown = success ? vscode.window.showInformationMessage(message, ...buttons) : vscode.window.showErrorMessage(message, ...buttons);
    void Promise.resolve(shown).then(choice => choice === open ? vscode.window.showTextDocument(vscode.Uri.file(file)) : undefined);
    return Promise.resolve();
}

/** The solution node's Move Shared Packages to Directory.Build.props... */
export async function handleMoveSharedPackages(nodeId: NodeId): Promise<void> {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        void vscode.window.showErrorMessage(t('No active solution found'));
        return;
    }
    const solutionDir = path.dirname(solution.solutionPath);
    const host: SharedHost = {
        pick: async candidates => {
            const items = candidates.map(candidate => ({ ...candidateItem(candidate, solutionDir), candidate }));
            const picked = await vscode.window.showQuickPick(items, {
                canPickMany: true,
                title: t('Move Shared Packages to Directory.Build.props'),
                placeHolder: t('Pick the packages to declare once, in the Directory.Build.props of the folder their projects share'),
                matchOnDescription: true,
            });
            return picked?.map(item => item.candidate);
        },
        ask: (message, detail, ...buttons) => Promise.resolve(vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons)),
        refuse: async message => { await vscode.window.showWarningMessage(message, { modal: true }); },
        addSolutionItem: async file => {
            const folder = await solutionItemFolderGuid(solution, nodeId);
            if (folder) {
                await solution.addSolutionItem(folder, file);
            }
        },
        restore: target => Promise.resolve(vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: t('Restoring the solution (dotnet restore)...') },
            () => PackageOperationsService.restorePackages(target))),
        reevaluate: projects => vscodeHost.reevaluate(projects),
        report,
    };
    try {
        const states = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Window, title: t('Reading the projects\' packages...') },
            () => solutionProjectStates());
        // The projects NuGet does not manage here (.esproj, .sqlproj, ...): a Directory.Build.props above them would reach them too
        const others = [...solution.projects.values()].map(project => project.projectPath).filter(file => projectFileKind(file) !== 'dotnet');
        const input = collectSharedInput(solutionDir, states.map(state => ({ path: state.path, packages: state.packages })), diskFiles, others);
        await moveSharedPackages(solution.solutionPath, input, host);
    } catch (error) {
        log.error('Move Shared Packages failed:', error);
        void vscode.window.showErrorMessage(t('Could not move the packages to Directory.Build.props: {0}', error instanceof Error ? error.message : String(error)));
    }
}
