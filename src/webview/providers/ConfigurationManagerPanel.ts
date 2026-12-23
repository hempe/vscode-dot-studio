import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { Solution } from '../../core/Solution';
import { SolutionService } from '../../services/solution/solutionService';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { parseProjectConfigurations } from '../../parsers/projectConfigurations';
import { readConfigurationModel, renderConfigurationModel } from '../../services/build/configurationManager/configurationManager';
import { applyRequest } from '../../services/build/configurationManager/requests';
import { ConfigurationManagerMessage, ConfigurationManagerProject, ConfigurationManagerRequest, ConfigurationManagerState, configurationManagerRequests } from '../../types/configurationManager';
import { followActiveSolution, OpenPanels, PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
import { t } from '../../core/i18n';
import { isSaveCancelled } from '../../core/saveCancelled';
import { SimpleDebounceManager } from '../../services/shared/debounceManager';

const log = logger('ConfigurationManagerPanel');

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
        const projects: ConfigurationManagerProject[] = await Promise.all(solution.configurationProjects.map(async ref => {
            const xml = await fs.promises.readFile(path.resolve(path.dirname(solution.solutionPath), ref.path), 'utf8').catch(() => '');
            return { path: ref.path, name: path.basename(ref.path, path.extname(ref.path)), ...await parseProjectConfigurations(xml) };
        }));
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
                // Throws, and so writes nothing, for invalid input
                await solution.editSolutionText((content, type) =>
                    renderConfigurationModel(type, content, applyRequest(readConfigurationModel(type, content, refs), request, paths), refs));
            }
        }
        await this.postState();
    }
}
