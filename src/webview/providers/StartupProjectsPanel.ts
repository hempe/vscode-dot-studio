import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { Solution } from '../../core/Solution';
import { SolutionService } from '../../services/solution/solutionService';
import { UnloadedProjects } from '../../services/solution/unloadedProjects';
import { StartupChoice, readStartupProfiles, writeStartupProfiles } from '../../services/debug/startupProfiles/startupChoice';
import { slnLaunchPaths } from '../../services/debug/startupProfiles/slnLaunch';
import { currentSingle } from '../../services/debug/startupProfiles/startProfile';
import { startupState } from '../../services/debug/startupState';
import { launchProfileNames } from '../../services/debug/launch/launchProfiles';
import { planRequest, toEntry } from '../../services/debug/startupProfiles/requests';
import { StartupProfileEntry, StartupProjectsMessage, StartupProjectsRequest, StartupProjectsState, startupProjectsRequests } from '../../types/startupProjects';
import { followActiveSolution, OpenPanels, PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
import { t } from '../../core/i18n';
import { SimpleDebounceManager } from '../../services/shared/debounceManager';
import { setStartupProject } from '../../services/debug/startupProject';
import { assertNever } from '../../core/assertNever';

const log = logger('StartupProjectsPanel');

/** How long the tab waits for more solution changes before it sends the state again */
const SOLUTION_CHANGE_DEBOUNCE_MS = 100;

/** Visual Studio's Configure Startup Projects (Solution Properties), in an editor tab */
export class StartupProjectsPanel {
    private static readonly open = new OpenPanels<StartupProjectsPanel>();

    /** Opens (or shows) the Configure Startup Projects tab */
    static show(ctx: FeatureContext): void {
        if (!SolutionService.getActiveSolution()) {
            vscode.window.showInformationMessage(t('Open a solution to configure its startup projects.'));
            return;
        }
        if (this.open.reveal()) {
            return;
        }
        this.open.add(undefined, new StartupProjectsPanel(ctx.extensionUri));
    }

    readonly host: PanelHost<StartupProjectsMessage>;

    /**
     * The solution fires for every file a project's open folders see change: a branch switch gives hundreds at once.
     * The state is sent once they stop.
     */
    private readonly solutionChanged = new SimpleDebounceManager(() => this.postState(), SOLUTION_CHANGE_DEBOUNCE_MS);

    private constructor(extensionUri: vscode.Uri) {
        this.host = new PanelHost({ viewType: 'shinobi.startupProjects', title: t('Configure Startup Projects'), extensionUri, bundle: 'startup-view', log });
        this.host.onRequest(startupProjectsRequests, (request: StartupProjectsRequest) => this.handle(request));
        this.host.register(StartupChoice.onDidChange(() => void this.postState()), this.solutionChanged);
        // Open Solution replaces the solution: follow the new one
        followActiveSolution(this.host, SolutionService, solution => this.watchSolution(solution), () => void this.postState());
    }

    /**
     * Refreshes the tab when the solution or its profile files change (in Visual Studio, by hand), and when a project's
     * launchSettings.json does (the Launch profile column lists its profiles)
     */
    private watchSolution(solution: Solution): vscode.Disposable[] {
        const files = slnLaunchPaths(solution.solutionPath);
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(path.dirname(files.shared), `${path.basename(files.shared)}*`));
        const launchSettings = vscode.workspace.createFileSystemWatcher('**/Properties/launchSettings.json');
        const changed = () => void this.postState();
        return [
            solution.onDidChange(() => this.solutionChanged.trigger()),
            ...[watcher, launchSettings].flatMap(each => [each, each.onDidCreate(changed), each.onDidChange(changed), each.onDidDelete(changed)]),
        ];
    }

    private post(message: StartupProjectsMessage): Thenable<boolean> {
        return this.host.post(message);
    }

    private state(solution: Solution): StartupProjectsState {
        const solutionDir = path.dirname(solution.solutionPath);
        const relative = (absolute: string) => path.relative(solutionDir, absolute).replace(/\\/g, '/');
        const projects = solution.configurationProjects.map(ref => {
            const absolute = path.resolve(solutionDir, ref.path);
            return {
                path: ref.path,
                name: path.basename(ref.path, path.extname(ref.path)),
                launchProfiles: launchProfileNames(absolute),
                unloaded: UnloadedProjects.isUnloaded(solution.solutionPath, absolute),
                // The projects "Set as Startup Project" is offered on: every loaded .NET project, as in Visual Studio (#135)
                startable: solution.getProject(absolute)?.kind === 'dotnet' && !UnloadedProjects.isUnloaded(solution.solutionPath, absolute),
            };
        });
        const files = readStartupProfiles(solution.solutionPath);
        const resolved = StartupChoice.resolve(solution.solutionPath);
        const single = startupState.project() ?? StartupChoice.rememberedSingle(solution.solutionPath)?.projectPath;
        const profiles: StartupProfileEntry[] = [
            ...files.shared.profiles.map(profile => toEntry(profile, 'shared')),
            ...files.user.profiles.map(profile => toEntry(profile, 'user')),
        ];
        return {
            projects: projects.map(({ startable: _startable, ...project }) => project),
            startable: projects.filter(project => project.startable).map(project => project.path),
            singleProject: single ? relative(single) : undefined,
            active: resolved.kind === 'profile' ? { name: resolved.profile.name, shared: resolved.source === 'shared' } : undefined,
            profiles,
            unreadable: [files.shared, files.user].filter(file => file.error).map(file => t('{0} cannot be read: {1}', path.basename(file.path), file.error)),
        };
    }

    private async postState(): Promise<void> {
        const solution = SolutionService.getActiveSolution();
        if (solution) {
            await this.post({ type: 'state', state: this.state(solution) });
        }
    }

    private async handle(request: StartupProjectsRequest): Promise<void> {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            throw new Error(t('No solution is open.'));
        }
        const solutionPath = solution.solutionPath;
        switch (request.type) {
            case 'ready':
                break;
            case 'useSingle':
                await StartupChoice.chooseSingle(solutionPath);
                break;
            case 'setSingle':
                // The same path as "Set as Startup Project"; it also ends an active profile
                await setStartupProject(solution, path.resolve(path.dirname(solutionPath), request.project));
                break;
            case 'applyProfile':
            case 'deleteProfile': {
                // Throws, and so writes nothing, for invalid input and for a file that cannot be read
                const plan = planRequest(readStartupProfiles(solutionPath), request);
                const single = currentSingle();
                for (const write of plan.writes) {
                    writeStartupProfiles(solutionPath, write.source, write.profiles);
                }
                if (plan.active) {
                    await StartupChoice.chooseProfile(solutionPath, plan.active, single);
                } else if (request.type === 'deleteProfile') {
                    const active = StartupChoice.profileRef(solutionPath);
                    if (active?.name === request.name && (active.source === 'shared') === request.shared) {
                        await StartupChoice.chooseSingle(solutionPath);
                    }
                }
                await startupState.invalidate('startup projects');
                break;
            }
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
        await this.postState();
    }
}
