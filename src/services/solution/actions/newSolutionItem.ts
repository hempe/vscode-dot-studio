import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { NodeIdString } from '../../../types/nodeId';
import { WizardInit } from '../../../types/templateWizard';
import { SolutionProject } from '../../../types/solution';
import type { Solution } from '../../../core/Solution';
import { NodeIdService } from '../nodeIdService';
import { SolutionService } from '../solutionService';
import { itemNameProblem } from '../../project/itemNames';
import { createSolutionItemFile, solutionItemPath, solutionItemWizardTemplates } from '../../templates/templateService';
import { solutionItemFolderGuid } from './solutionFileActions';

const log = logger('NewSolutionItem');

/** The name of the solution or solution folder the new item goes in, for the wizard's title */
export function newSolutionItemTarget(nodeId: NodeIdString): string {
    const node = NodeIdService.parse(nodeId);
    return node.type === 'solutionFolder' ? node.name : path.parse(SolutionService.getActiveSolution()?.solutionPath ?? '').name;
}

/**
 * Add New Item on the solution or a solution folder, as in Visual Studio: the file goes next to the solution
 * (also for a solution folder, which is only in the solution file) and becomes a solution item
 */
export async function newSolutionItemWizard(nodeId: NodeIdString): Promise<WizardInit> {
    const solution = SolutionService.getActiveSolution();
    return {
        kind: 'item',
        title: t('Add New Item to {0}', newSolutionItemTarget(nodeId)),
        templates: await solutionItemWizardTemplates(),
        location: solution ? path.dirname(solution.solutionPath) : '',
        preferredValues: {},
    };
}

/** Creates the file, adds it to the solution folder of `nodeId` ("Solution Items" for the solution) and opens it */
export async function createSolutionItem(
    nodeId: NodeIdString, templateId: string, name: string, values: Record<string, string | boolean>
): Promise<{ error?: string }> {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        return { error: t('No active solution found') };
    }
    const folder = path.dirname(solution.solutionPath);
    const target = solutionItemPath(templateId, folder, name.trim());
    if (!target) {
        return { error: t('Unknown template.') };
    }
    const fileName = path.basename(target);
    const problem = itemNameProblem(fileName);
    if (problem) {
        return { error: t('Cannot create "{0}": {1}', fileName, problem) };
    }

    const exists = fs.existsSync(target);
    if (exists) {
        const replace = await vscode.window.showWarningMessage(
            t('A file with the name \'{0}\' already exists. Do you want to replace it?', fileName),
            { modal: true },
            t('Replace')
        );
        if (replace !== t('Replace')) {
            return { error: t('{0} already exists', fileName) };
        }
    }

    const created = await createSolutionItemFile(templateId, folder, name.trim(), values, exists);
    if (!created.file) {
        return { error: created.error };
    }

    const folderGuid = await solutionItemFolderGuid(solution, NodeIdService.parse(nodeId));
    if (!folderGuid) {
        return { error: t('Error adding solution item: {0}', t('no solution folder')) };
    }
    const folderProject = solution.solutionFile?.projects.find(p => p.guid.toUpperCase() === folderGuid.toUpperCase());
    if (!isItemOf(solution, folderProject, created.file)) {
        await solution.addSolutionItem(folderGuid, created.file);
    }
    log.info(`Solution item created: ${created.file}`);
    await vscode.window.showTextDocument(vscode.Uri.file(created.file));
    return {};
}

/** A replaced file that already is a solution item of the folder is not added a second time */
function isItemOf(solution: Solution, folder: SolutionProject | undefined, file: string): boolean {
    const solutionDir = path.dirname(solution.solutionPath);
    return !!folder && solution.getSolutionItems(folder)
        .some(item => path.resolve(solutionDir, item.replace(/\\/g, '/')).toLowerCase() === file.toLowerCase());
}
