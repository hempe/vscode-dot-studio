import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { Solution } from '../../core/Solution';
import { SolutionService } from '../../services/solution/solutionService';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { declaredNames } from '../../parsers/projectConfigurationEdits';
import { readConfigurationModel, renderConfigurationModel } from '../../services/build/configurationManager/configurationManager';
<<<<<<< HEAD
import { applyRequest } from '../../services/build/configurationManager/requests';
import { ConfigurationManagerMessage, ConfigurationManagerProject, ConfigurationManagerRequest, ConfigurationManagerState, configurationManagerRequests } from '../../types/configurationManager';
import { followActiveSolution, OpenPanels, PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
=======
import { applyConfigurationRequest } from '../../services/build/configurationManager/projectRequests';
import { writeFileRetrying } from '../../services/shared/writeFileRetrying';
import { diffRange } from '../../parsers/xmlTextLines';
import { ConfigurationManagerMessage, ConfigurationManagerProject, ConfigurationManagerRequest, ConfigurationManagerState } from '../../types/configurationManager';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';
>>>>>>> origin/1.8
import { t } from '../../core/i18n';
import { isSaveCancelled } from '../../core/saveCancelled';
import { SimpleDebounceManager } from '../../services/shared/debounceManager';

const log = logger('ConfigurationManagerPanel');

const openDocument = (file: string) => (vscode.workspace?.textDocuments ?? []).find(document => path.normalize(document.uri.fsPath) === path.normalize(file));

/** The project file's text, from its editor when it is open (unsaved edits included); empty when it cannot be read */
async function readProjectFile(file: string): Promise<string> {
    return openDocument(file)?.getText() ?? fs.promises.readFile(file, 'utf8').catch(() => '');
}

/**
 * Writes a project file the Configuration Manager changed. An open one is changed in its editor (on its undo stack) and saved, as
 * Visual Studio saves the project: a build right after must see the new platform.
 */
async function writeProjectFile(file: string, before: string, after: string): Promise<void> {
    const document = openDocument(file);
    if (!document) {
        await writeFileRetrying(file, after);
        return;
    }
    const change = diffRange(before, after);
    if (change && document.getText() === before) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(change.range.start), document.positionAt(change.range.end)), change.replacement);
        if (!await vscode.workspace.applyEdit(edit)) {
            throw new Error(t('The change could not be applied to {0}.', path.basename(file)));
        }
    } else if (change) {
        throw new Error(t('{0} changed while saving. Try again.', path.basename(file)));
    }
    await document.save();
}

/** How long the tab waits for more solution changes before it sends the grid again */
const SOLUTION_CHANGE_DEBOUNCE_MS = 100;

/** Visual Studio's Configuration Manager, in an editor tab */
export class ConfigurationManagerPanel {
    private static readonly open = new OpenPanels<ConfigurationManagerPanel>();

    /** Opens (or shows) the Configuration Manager tab */
    static show(ctx: FeatureContext): void {
        if (!SolutionService.getActiveSolution()) {
            vscode.window.showInformationMessage(t('Open a solution to use the Configuration Manager.'));
            return;
        }
        if (this.open.reveal()) {
            return;
        }
        this.open.add(undefined, new ConfigurationManagerPanel(ctx.extensionUri));
    }

    readonly host: PanelHost<ConfigurationManagerMessage>;

    /**
     * The solution fires for every file a project's open folders see change: a branch switch gives hundreds at once,
     * and the grid reads every project file. It is sent once they stop.
     */
    private readonly solutionChanged = new SimpleDebounceManager(() => this.postState(), SOLUTION_CHANGE_DEBOUNCE_MS);

    private constructor(extensionUri: vscode.Uri) {
        this.host = new PanelHost({ viewType: 'shinobi.configurationManager', title: t('Configuration Manager'), extensionUri, bundle: 'configuration-view', log });
        this.host.onRequest(configurationManagerRequests, (request: ConfigurationManagerRequest) => this.handle(request), (request, error) => {
            // The temporary solution was not saved: the grid shows the unchanged solution again
            if (isSaveCancelled(error)) {
                void this.postState();
                return;
            }
            log.error(`${request.type} failed:`, error);
            void this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        });
        this.host.register(BuildConfiguration.onDidChange(() => void this.postState()), this.solutionChanged);
        // Refreshes the tab when the solution open at that time changes; Open Solution replaces the solution: it follows the new one
        followActiveSolution(this.host, SolutionService, solution => [solution.onDidChange(() => this.solutionChanged.trigger())], () => void this.postState());
    }

    private post(message: ConfigurationManagerMessage): Thenable<boolean> {
        return this.host.post(message);
    }

    private async state(solution: Solution): Promise<ConfigurationManagerState> {
        const model = solution.configurationModel;
        const files = await this.projectFiles(solution);
        const projects: ConfigurationManagerProject[] = solution.configurationProjects.map(ref =>
            ({ path: ref.path, name: path.basename(ref.path, path.extname(ref.path)), ...declaredNames(files[ref.path]) }));
        const mappings: ConfigurationManagerState['mappings'] = {};
        for (const [project, forProject] of Object.entries(model.mappings)) {
            for (const [pair, mapping] of Object.entries(forProject)) {
                mappings[`${project}|${pair}`] = mapping;
            }
        }
        return {
            configurations: model.configurations,
            platforms: model.platforms,
            activeConfiguration: BuildConfiguration.active,
            activePlatform: BuildConfiguration.activePlatform,
            projects,
            mappings,
        };
    }

    /** Each project file's text by the project's solution path */
    private async projectFiles(solution: Solution): Promise<Record<string, string>> {
        const entries = await Promise.all(solution.configurationProjects.map(async ref =>
            [ref.path, await readProjectFile(this.projectPath(solution, ref.path))] as const));
        return Object.fromEntries(entries);
    }

    private projectPath(solution: Solution, project: string): string {
        return path.resolve(path.dirname(solution.solutionPath), project);
    }

    private async postState(): Promise<void> {
        const solution = SolutionService.getActiveSolution();
        if (solution) {
            await this.post({ type: 'state', state: await this.state(solution) });
        }
    }

    private async handle(request: ConfigurationManagerRequest): Promise<void> {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            throw new Error(t('No solution is open.'));
        }
        switch (request.type) {
            case 'ready':
                break;
            case 'setActive':
                await BuildConfiguration.set(request.configuration);
                await BuildConfiguration.setPlatform(request.platform);
                break;
            default: {
                const refs = solution.configurationProjects;
                const paths = refs.map(ref => ref.path);
                const files = await this.projectFiles(solution);
                let projectTexts: Record<string, string> = {};
                // Throws, and so writes nothing (neither the solution nor a project file), for invalid input
                await solution.editSolutionText((content, type) => {
                    const edit = applyConfigurationRequest(readConfigurationModel(type, content, refs), request, paths, files);
                    projectTexts = edit.projectTexts;
                    return renderConfigurationModel(type, content, edit.model, refs);
                });
                for (const [project, text] of Object.entries(projectTexts)) {
                    await writeProjectFile(this.projectPath(solution, project), files[project], text);
                }
                // The renamed one stays active under its new name, as in Visual Studio (not back to Debug or Any CPU)
                if (request.type === 'renameConfiguration') {
                    BuildConfiguration.renamed(request.from, request.to.trim());
                } else if (request.type === 'renamePlatform') {
                    BuildConfiguration.renamedPlatform(request.from, request.to.trim());
                }
            }
        }
        await this.postState();
    }
}
