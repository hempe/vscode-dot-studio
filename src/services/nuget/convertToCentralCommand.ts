import * as vscode from 'vscode';
import * as fs from 'fs';
import { logger } from '../../core/logger';
import { projectFileKind } from '../../parsers/projectKind';
import { t } from '../../core/i18n';
import { ConversionInput, VersionStrategy, analyzeConversion, planConversion, previewText } from './convertToCentral';
import { collectConversionInput, writeConversion } from './convertToCentralFiles';
import { PackageOperationResult } from '../../types/nuget';
import { PackageOperationsService } from './packageOperationsService';
import { vscodeHost } from './centralPackageOperations';
import { SolutionService } from '../solution/solutionService';
import { NodeId } from '../solution/nodeIdService';
import { solutionItemFolderGuid } from '../solution/actions/solutionFileActions';

const log = logger('ConvertToCentral');


/** What the command needs from VS Code, the CLI and the solution; replaced in tests */
export interface ConvertHost {
    /** A modal question; the chosen button, or undefined for Cancel */
    ask(message: string, detail: string, ...buttons: string[]): Promise<string | undefined>;
    /** A modal note (the conversion does not run) */
    refuse(message: string): Promise<void>;
    /** Shows Directory.Packages.props as a solution item ("Solution Items") */
    addSolutionItem(file: string): Promise<void>;
    restore(solutionPath: string): Promise<PackageOperationResult>;
    reevaluate(projectPaths: readonly string[]): Promise<void>;
    report(success: boolean, message: string, propsPath: string): Promise<void>;
}

export type ConvertOutcome = 'refused' | 'cancelled' | 'failed' | 'converted';

/**
 * Convert to Central Package Management...: checks, asks how to handle differing versions, previews, writes, then
 * restores the solution and says how that went.
 */
export async function convertToCentralPackageManagement(solutionPath: string, projectPaths: readonly string[], host: ConvertHost,
    input: ConversionInput = collectConversionInput(solutionPath, projectPaths)): Promise<ConvertOutcome> {
    const analysis = analyzeConversion(input);
    if (analysis.refusal) {
        await host.refuse(analysis.refusal);
        return 'refused';
    }
    let strategy: VersionStrategy = 'highest';
    if (analysis.conflicts.length > 0) {
        const highest = t('Use the Highest Version');
        const override = t('Keep Them as VersionOverride');
        const lines = analysis.conflicts.map(conflict => `  ${conflict.id}: ${conflict.versions.join(', ')}`);
        const choice = await host.ask(
            analysis.conflicts.length === 1
                ? t('1 package has different versions in different projects.')
                : t('{0} packages have different versions in different projects.', analysis.conflicts.length),
            t('{0}\n\nUse the highest version for all projects, or keep the version most projects use central and give the other projects their own version as VersionOverride.', lines.join('\n')),
            highest, override);
        if (!choice) {
            return 'cancelled';
        }
        strategy = choice === override ? 'override' : 'highest';
    }
    const plan = planConversion(analysis, strategy);
    const preview = previewText(plan, input.solutionDir);
    if (await host.ask(preview.message, preview.detail, t('Convert')) === undefined) {
        return 'cancelled';
    }

    try {
        await writeConversion(plan);
    } catch (error) {
        log.error('Could not write the conversion:', error);
        await host.report(false, t('Could not convert to Central Package Management: {0}', error instanceof Error ? error.message : String(error)), plan.propsPath);
        return 'failed';
    }
    log.info(`Converted ${plan.edits.length} files to Central Package Management, ${plan.packageVersions.length} package versions`);
    try {
        await host.addSolutionItem(plan.propsPath);
    } catch (error) {
        log.warn('Could not add Directory.Packages.props to the solution:', error);
    }
    const restore = await host.restore(solutionPath);
    await host.reevaluate(projectPaths);
    if (restore.success) {
        await host.report(true, t(plan.packageVersions.length === 1
            ? 'Converted to Central Package Management: {0} package version in Directory.Packages.props. The solution restored.'
            : 'Converted to Central Package Management: {0} package versions in Directory.Packages.props. The solution restored.', plan.packageVersions.length), plan.propsPath);
    } else {
        await host.report(false, t('Converted to Central Package Management, but the restore failed: {0}', restore.message), plan.propsPath);
    }
    return 'converted';
}

/** Report with a button that opens Directory.Packages.props; not waited for (a notification stays until it is closed) */
export function reportConversion(success: boolean, message: string, propsPath: string): Promise<void> {
    const open = t('Open Directory.Packages.props');
    const buttons = fs.existsSync(propsPath) ? [open] : [];
    const shown = success ? vscode.window.showInformationMessage(message, ...buttons) : vscode.window.showErrorMessage(message, ...buttons);
    void Promise.resolve(shown).then(choice => choice === open ? vscode.window.showTextDocument(vscode.Uri.file(propsPath)) : undefined);
    return Promise.resolve();
}

/** The solution node's Convert to Central Package Management... */
export async function handleConvertToCentralPackageManagement(nodeId: NodeId): Promise<void> {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        void vscode.window.showErrorMessage(t('No active solution found'));
        return;
    }
    // NuGet's projects: C#, Visual Basic and F# (a JavaScript or SQL project is not one), as in the NuGet manager
    const projectPaths = [...solution.projects.values()].map(project => project.projectPath).filter(file => projectFileKind(file) === 'dotnet');
    const host: ConvertHost = {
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
        report: reportConversion,
    };
    try {
        await convertToCentralPackageManagement(solution.solutionPath, projectPaths, host);
    } catch (error) {
        log.error('Convert to Central Package Management failed:', error);
        void vscode.window.showErrorMessage(t('Could not convert to Central Package Management: {0}', error instanceof Error ? error.message : String(error)));
    }
}
