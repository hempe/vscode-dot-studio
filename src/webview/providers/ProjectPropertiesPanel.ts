import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { SolutionService } from '../../services/solution/solutionService';
import { UnloadedProjects } from '../../services/solution/unloadedProjects';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { OwnWrites } from '../../services/shared/ownWrites';
import { globLiteral } from '../../services/shared/globLiteral';
import { projectForPath } from '../../services/templates/templateService';
import { projectFileKind } from '../../parsers/projectKind';
import { ProjectPropertiesService, type WriteResult } from '../../services/project/properties/projectPropertiesService';
import type { ProjectPropertiesMessage, ProjectPropertiesRequest, ProjectPropertiesState } from '../../types/projectProperties';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';

const log = logger('ProjectPropertiesPanel');

const keyOf = (file: string) => {
    const normalized = path.normalize(file);
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
};
const sameFile = (a: string, b: string) => keyOf(a) === keyOf(b);
const projectName = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));

/** The tag a request's answer (writeResult) is posted under: the property's, or `profile:<name>` for launch profiles */
function resultTag(request: ProjectPropertiesRequest): string {
    switch (request.type) {
        case 'setProperty':
        case 'overrideProperty':
        case 'clearProperty':
            return request.tag;
        case 'setBuildEvent':
            return `buildEvent:${request.event}`;
        case 'addProfile':
        case 'renameProfile':
        case 'duplicateProfile':
        case 'deleteProfile':
        case 'setProfileFields':
            return `profile:${request.name}`;
        default:
            return request.type;
    }
}

/** Visual Studio's project Properties (Application, Build, Package, Debug) in an editor tab, one per project */
export class ProjectPropertiesPanel {
    static extensionUri: vscode.Uri | undefined;
    /** Creates the model of a tab (replaced in tests) */
    static createService: (projectPath: string) => ProjectPropertiesService = projectPath => new ProjectPropertiesService(projectPath);
    /**
     * How long MSBuild waits after a change (ms): one save arrives as a save and as a file change (twice when VS Code
     * also sees it on disk), and each would evaluate again
     */
    static evaluationDelay = 200;
    private static readonly open = new Map<string, ProjectPropertiesPanel>();

    /** Opens (or shows) the Properties tab of the project */
    static show(projectPath: string): void {
        const solution = SolutionService.getActiveSolution();
        if (solution && UnloadedProjects.isUnloaded(solution.solutionPath, projectPath)) {
            void vscode.window.showInformationMessage(t('{0} is unloaded. Reload the project to see its properties.', projectName(projectPath)));
            return;
        }
        const existing = this.open.get(keyOf(projectPath));
        if (existing) {
            existing.panel.reveal();
            return;
        }
        if (!this.extensionUri) {
            log.error('ProjectPropertiesPanel.extensionUri is not set');
            return;
        }
        this.open.set(keyOf(projectPath), new ProjectPropertiesPanel(this.extensionUri, projectPath));
    }

    /** The palette command: the project of the active editor's file, else one picked from the solution's projects */
    static async showForActiveEditorOrPick(): Promise<void> {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            void vscode.window.showInformationMessage(t('Open a solution to see the properties of its projects.'));
            return;
        }
        const activeFile = vscode.window.activeTextEditor?.document.uri;
        // The properties editor is for .NET projects: the menu and Alt+Enter leave it out for SQL, JavaScript and other MSBuild projects
        const projects = [...solution.projects.keys()].filter(project => projectFileKind(project) === 'dotnet');
        const fromEditor = activeFile?.scheme === 'file'
            ? projects.find(project => sameFile(project, activeFile.fsPath)) ?? projectForPath(activeFile.fsPath, 'dotnet')
            : undefined;
        if (fromEditor) {
            this.show(fromEditor);
            return;
        }
        if (projects.length === 0) {
            void vscode.window.showInformationMessage(solution.projects.size === 0
                ? t('The solution has no projects.')
                : t('The solution has no C#, Visual Basic or F# projects.'));
            return;
        }
        const solutionDir = path.dirname(solution.solutionPath);
        const picked = await vscode.window.showQuickPick(
            projects
                .map(project => ({ label: projectName(project), description: path.relative(solutionDir, project), project }))
                .sort((a, b) => a.label.localeCompare(b.label)),
            { placeHolder: t('Select the project whose properties to show') });
        if (picked) {
            this.show(picked.project);
        }
    }

    private readonly panel: vscode.WebviewPanel;
    private readonly service: ProjectPropertiesService;
    private readonly subscriptions: vscode.Disposable[] = [];
    /** Watchers of the files the values come from; re-created when that list changes */
    private originWatchers: vscode.Disposable[] = [];
    private watchedOrigins = '';
    /** Refreshes are numbered: a state that resolves after a newer one was posted is dropped */
    private refreshes = 0;
    private posted = 0;
    private disposed = false;
    /** The evaluation `reevaluate()` has scheduled */
    private evaluationTimer?: ReturnType<typeof setTimeout>;
    /** What listens to the active solution's changes; replaced when another solution is opened */
    private solutionWatcher?: { dispose(): void };

    private constructor(extensionUri: vscode.Uri, private readonly projectPath: string) {
        const title = t('{0} Properties', projectName(projectPath));
        this.service = ProjectPropertiesPanel.createService(projectPath);
        this.panel = vscode.window.createWebviewPanel('shinobi.projectProperties', title, vscode.ViewColumn.Active, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
        });
        this.panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, this.panel.webview, title, 'properties-view');
        const isProject = (file: vscode.Uri) => sameFile(file.fsPath, projectPath);
        // The profiles are read from the editor, unsaved edits included
        const isReadFromEditor = (file: vscode.Uri) => isProject(file) || sameFile(file.fsPath, this.service.launchSettingsPath);
        this.subscriptions.push(
            this.panel.webview.onDidReceiveMessage((request: ProjectPropertiesRequest) => void this.handle(request)),
            ...this.watch(projectPath, () => this.reevaluate()),
            ...this.watch(this.service.launchSettingsPath, () => this.refresh(this.service.read())),
            BuildConfiguration.onDidChange(() => this.reevaluate(false)),
            // MSBuild reads the file on disk: saved, it evaluates again (the watcher may report the same save:
            // `reevaluate` asks MSBuild once for both); edited, the values are 'outdated'
            vscode.workspace.onDidSaveTextDocument(document => {
                if (isProject(document.uri)) {
                    this.reevaluate();
                }
            }),
            vscode.workspace.onDidChangeTextDocument(event => {
                if (isReadFromEditor(event.document.uri)) {
                    this.refresh(this.service.read());
                }
            }),
            // The tab belongs to the solution: it closes with it, or when the project leaves it
            SolutionService.onDidChangeActiveSolution(() => this.followSolution()),
        );
        this.watchSolution();
        this.panel.onDidDispose(() => {
            this.disposed = true;
            ProjectPropertiesPanel.open.delete(keyOf(projectPath));
            clearTimeout(this.evaluationTimer);
            this.solutionWatcher?.dispose();
            this.originWatchers.forEach(watcher => watcher.dispose());
            this.subscriptions.forEach(subscription => subscription.dispose());
        });
    }

    /** Another solution was opened (or it was closed): the tab stays only if the project is in the new one */
    private followSolution(): void {
        this.watchSolution();
        // Open Solution disposes the old solution before it loads the new one: the tab waits for the new one (or for the end of an opening that failed)
        if (!SolutionService.getActiveSolution() && SolutionService.switching) {
            return;
        }
        this.closeUnlessInSolution();
    }

    private watchSolution(): void {
        this.solutionWatcher?.dispose();
        this.solutionWatcher = SolutionService.getActiveSolution()?.onDidChange(() => this.closeUnlessInSolution());
    }

    private closeUnlessInSolution(): void {
        const solution = SolutionService.getActiveSolution();
        if (!solution || ![...solution.projects.keys()].some(project => sameFile(project, this.projectPath))) {
            this.panel.dispose();
        }
    }

    /** Calls `changed` when the file is created, changed or deleted, except by the extension's own write */
    private watch(file: string, changed: () => void): vscode.Disposable[] {
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(file), globLiteral(path.basename(file))));
        const listener = () => {
            if (!OwnWrites.isOwn(file)) {
                changed();
            }
        };
        return [watcher, watcher.onDidCreate(listener), watcher.onDidChange(listener), watcher.onDidDelete(listener)];
    }

    /** Follows Directory.Build.props/targets and the files they import, as read for the last state */
    private watchOrigins(): void {
        const files = this.service.originFiles().filter(file => !sameFile(file, this.projectPath)).sort();
        if (files.join('\n') === this.watchedOrigins) {
            return;
        }
        this.originWatchers.forEach(watcher => watcher.dispose());
        this.watchedOrigins = files.join('\n');
        this.originWatchers = files.flatMap(file => this.watch(file, () => this.reevaluate()));
    }

    /** The files changed (or the configuration): the state from the files at once, then MSBuild's answer */
    private reevaluate(invalidate = true): void {
        if (invalidate) {
            this.service.invalidate();
        }
        this.refresh(this.service.read());
        // Changes in a row (a save is also a file change) ask MSBuild once, after the last one
        clearTimeout(this.evaluationTimer);
        this.evaluationTimer = setTimeout(() => {
            this.evaluationTimer = undefined;
            this.refresh(this.service.evaluate());
        }, ProjectPropertiesPanel.evaluationDelay);
    }

    private refresh(pending: Promise<ProjectPropertiesState>): void {
        const number = ++this.refreshes;
        void pending.then(state => {
            if (this.disposed || number < this.posted) {
                return;
            }
            this.posted = number;
            this.watchOrigins();
            void this.post({ type: 'state', state });
        }).catch(error => log.error('The project properties could not be read:', error));
    }

    private post(message: ProjectPropertiesMessage): Thenable<boolean> {
        return this.panel.webview.postMessage(message);
    }

    /** Answers a request; nothing escapes: a failure is logged and answered as a refused write */
    private async handle(request: ProjectPropertiesRequest): Promise<void> {
        try {
            const result = await this.run(request);
            if (result) {
                await this.post({ type: 'writeResult', tag: resultTag(request), ...result });
                // The write changed the files (the watchers skip the extension's own writes)
                this.refresh(this.service.read());
                this.refresh(this.service.evaluate());
            }
        } catch (error) {
            log.error(`${request.type} failed:`, error);
            await this.post({ type: 'writeResult', tag: resultTag(request), ok: false, message: error instanceof Error ? error.message : String(error) });
        }
    }

    /** Runs the request; a write answers its result */
    private async run(request: ProjectPropertiesRequest): Promise<WriteResult | undefined> {
        switch (request.type) {
            case 'ready':
                this.refresh(this.service.read());
                this.refresh(this.service.evaluate());
                return undefined;
            case 'selectFramework': {
                // selectFramework switches at once: the read state is already the new framework's (values locked)
                const evaluated = this.service.selectFramework(request.framework);
                this.refresh(this.service.read());
                this.refresh(evaluated);
                return undefined;
            }
            case 'openFile': {
                const document = await vscode.workspace.openTextDocument(request.file);
                const line = request.line;
                await vscode.window.showTextDocument(document, line === undefined ? {} : {
                    selection: new vscode.Range(line, 0, line, 0),
                });
                return undefined;
            }
            case 'setProperty':
                return this.service.setProperty(request.tag, request.value);
            case 'overrideProperty':
                return this.service.overrideProperty(request.tag, request.value);
            case 'clearProperty':
                return this.service.clearProperty(request.tag);
            case 'setBuildEvent':
                return this.service.setBuildEvent(request.event, request.command);
            case 'addProfile':
                return this.service.addProfile(request.name);
            case 'renameProfile':
                return this.service.renameProfile(request.name, request.newName);
            case 'duplicateProfile':
                return this.service.duplicateProfile(request.name, request.newName);
            case 'deleteProfile':
                return this.service.deleteProfile(request.name);
            case 'setProfileFields':
                return this.service.setProfileFields(request.name, request.fields);
        }
    }
}
