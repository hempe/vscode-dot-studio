import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { WizardInit, WizardMessage, WizardRequest, wizardRequests } from '../../types/templateWizard';
import { PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
import { createItem, createNewSolution, createProject, newItemWizard, newProjectWizard, newSolutionWizard, rememberProjectLanguage } from '../../services/templates/templateService';
import { t } from '../../core/i18n';
import { isSaveCancelled } from '../../core/saveCancelled';
import { SolutionService } from '../../services/solution/solutionService';
import { createSolutionItem, newSolutionItemTarget, newSolutionItemWizard } from '../../services/solution/actions/newSolutionItem';
import { NodeIdString } from '../../types/nodeId';
import { Placement } from '../../services/project/items/fsharpOrder';
import { addToFsharpProject } from '../../services/solution/actions/compileOrderActions';
import { assertNever } from '../../core/assertNever';

const log = logger('TemplateWizard');

type CreateRequest = Extract<WizardRequest, { type: 'create' }>;

/** The Add New Project / Add New Item wizard: a webview in an editor tab, like Visual Studio's dialogs */
export class TemplateWizardPanel {

    /** Opens the wizard; `create` returns an error message, which keeps the wizard open */
    static open(ctx: FeatureContext, title: string, init: () => Promise<WizardInit>, create: (request: CreateRequest) => Promise<string | undefined>): void {
        const panel = new PanelHost<WizardMessage>({ viewType: 'shinobi.templateWizard', title, extensionUri: ctx.extensionUri, bundle: 'template-wizard', log });
        const post = (message: WizardMessage) => panel.post(message);

        let creating = false;
        panel.onRequest(wizardRequests, async (request: WizardRequest) => {
            switch (request.type) {
                case 'ready':
                    try {
                        await post({ type: 'init', payload: await init() });
                    } catch (error) {
                        log.error('Loading templates failed:', error);
                        await post({ type: 'error', message: `Loading the templates failed: ${error}` });
                    }
                    break;
                case 'create': {
                    if (creating) {
                        break; // a second request while one runs (Enter twice) would run `dotnet new` into the same folder again
                    }
                    creating = true;
                    await post({ type: 'busy', busy: true });
                    let error: string | undefined;
                    try {
                        error = await create(request);
                    } catch (e) {
                        log.error('Creating from template failed:', e);
                        error = String(e);
                    }
                    if (error) {
                        await post({ type: 'error', message: error });
                        await post({ type: 'busy', busy: false });
                        creating = false;
                    } else {
                        panel.dispose();
                    }
                    break;
                }
                case 'browseFolder': {
                    const [folder] = await vscode.window.showOpenDialog({
                        canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
                        defaultUri: request.current ? vscode.Uri.file(request.current) : undefined,
                        openLabel: t('Select Folder'),
                    }) ?? [];
                    if (folder) {
                        await post({ type: 'folderPicked', path: folder.fsPath });
                    }
                    break;
                }
                case 'cancel':
                    panel.dispose();
                    break;
                default:
                    // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                    assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
            }
        });
    }
}

/** "Add New Project...": into the solution root, or a solution folder ("a/b") */
export async function openNewProjectWizard(ctx: FeatureContext, solutionFolderPath?: string): Promise<void> {
    // A temporary solution is saved first: the new project's location is relative to the solution's folder
    const solution = SolutionService.getActiveSolution();
    if (solution?.isTemporary) {
        try {
            await solution.ensureSavedForNewProject();
        } catch (error) {
            if (isSaveCancelled(error)) {
                return;
            }
            throw error;
        }
    }
    TemplateWizardPanel.open(ctx,
        t('Add New Project'),
        () => newProjectWizard(solutionFolderPath),
        async request => {
            const error = await createProject(request.templateId, request.name.trim(), request.location ?? request.name, request.values, solutionFolderPath);
            if (!error) {
                await rememberProjectLanguage(request.language);
            }
            return error;
        });
}

/** "Add New Item..." in `folder` of `projectPath`; the new file opens and goes to `onCreated` (the Solution Explorer selects it, #124) */
export function openNewItemWizard(ctx: FeatureContext, folder: string, projectPath: string, placement?: Placement, onCreated?: (file: string) => void): void {
    TemplateWizardPanel.open(ctx,
        t('Add New Item: {0}', path.basename(folder)),
        () => newItemWizard(folder, projectPath),
        async request => {
            const result = await createItem(request.templateId, folder, request.name.trim(), projectPath, request.values);
            // F#: the new files get their items, at the end of the folder or above / below the clicked file
            await addToFsharpProject(projectPath, result.files ?? [], placement ?? { position: 'end', folder });
            if (result.file) {
                await vscode.window.showTextDocument(vscode.Uri.file(result.file));
                onCreated?.(result.file);
            }
            return result.error;
        });
}

/** "Add New Item..." on the solution or a solution folder: a file next to the solution, added as a solution item and opened */
export async function openNewSolutionItemWizard(ctx: FeatureContext, nodeId: NodeIdString): Promise<void> {
    // A temporary solution is saved first: the file goes in the solution's folder
    const solution = SolutionService.getActiveSolution();
    if (solution?.isTemporary) {
        try {
            await solution.ensureSavedForNewProject();
        } catch (error) {
            if (isSaveCancelled(error)) {
                return;
            }
            throw error;
        }
    }
    TemplateWizardPanel.open(ctx,
        t('Add New Item: {0}', newSolutionItemTarget(nodeId)),
        () => newSolutionItemWizard(nodeId),
        async request => (await createSolutionItem(nodeId, request.templateId, request.name, request.values)).error);
}

/** Visual Studio's "Create a new project": a new solution with its first project, which then opens */
export function openNewSolutionWizard(ctx: FeatureContext): void {
    TemplateWizardPanel.open(ctx, t('Create a New Project'), newSolutionWizard, async request => {
        // Remembered before: the new solution may open in another window, which ends this one
        await rememberProjectLanguage(request.language);
        return createNewSolution(request);
    });
}

