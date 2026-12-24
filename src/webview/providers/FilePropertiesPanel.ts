import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { SolutionService } from '../../services/solution/solutionService';
import { BuildConfiguration } from '../../services/build/buildConfiguration';
import { OwnWrites } from '../../services/shared/ownWrites';
import { globLiteral } from '../../services/shared/globLiteral';
import { FilePropertiesService } from '../../services/project/items/filePropertiesService';
import { sameFile } from '../../services/project/items/itemPaths';
import type { WriteResult } from '../../services/project/properties/projectPropertiesService';
import { ITEM_TYPE_TAG, type FilePropertiesMessage, type FilePropertiesRequest, type FilePropertiesState } from '../../types/fileProperties';
import { TemplateWizardWebview } from './views/TemplateWizardWebview';

const log = logger('FilePropertiesPanel');


/**
 * Visual Studio's Properties window (F4) for a file of a project: Build Action, Copy to Output Directory, Custom Tool,
 * Custom Tool Namespace, File Name and Full Path. One tab, like Visual Studio's one window: F4 on another file shows
 * that file in it.
 */
export class FilePropertiesPanel {
    static extensionUri: vscode.Uri | undefined;
    /** How long MSBuild waits after a change (ms): a save arrives as a save and as a file change */
    static evaluationDelay = 200;
    /** The model of one file; `projectChanged` is called after a write on disk */
    static createService: (projectPath: string, file: string, projectChanged: () => Promise<void>) => FilePropertiesService =
        (projectPath, file, projectChanged) => new FilePropertiesService(projectPath, file, undefined, undefined, undefined, projectChanged);
    private static current: FilePropertiesPanel | undefined;

    /** Shows the file's properties (in the open tab, when there is one) */
    static show(file: string, projectPath: string): void {
        if (!this.extensionUri) {
            log.error('FilePropertiesPanel.extensionUri is not set');
            return;
        }
        if (this.current) {
            this.current.showFile(file, projectPath);
            this.current.panel.reveal(undefined, false);
            return;
        }
        this.current = new FilePropertiesPanel(this.extensionUri, file, projectPath);
    }

    private readonly panel: vscode.WebviewPanel;
    /** The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false */
    private readonly webview: vscode.Webview;
    private service!: FilePropertiesService;
    private readonly subscriptions: vscode.Disposable[] = [];
    private fileSubscriptions: vscode.Disposable[] = [];
    private refreshes = 0;
    private posted = 0;
    private disposed = false;
    private evaluationTimer?: ReturnType<typeof setTimeout>;
    private solutionWatcher?: { dispose(): void };

    private constructor(extensionUri: vscode.Uri, file: string, projectPath: string) {
        const title = t('{0} Properties', path.basename(file));
        this.panel = vscode.window.createWebviewPanel('shinobi.fileProperties', title, vscode.ViewColumn.Beside, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
        });
        this.webview = this.panel.webview;
        this.panel.webview.html = TemplateWizardWebview.getHtmlForWebview(extensionUri, this.panel.webview, title, 'file-properties-view');
        this.subscriptions.push(
            this.panel.webview.onDidReceiveMessage((request: FilePropertiesRequest) => void this.handle(request)),
            BuildConfiguration.onDidChange(() => this.reevaluate()),
            // The tab belongs to the solution: it closes with it
            SolutionService.onDidChangeActiveSolution(() => {
                this.watchSolution();
                if (!SolutionService.getActiveSolution() && !SolutionService.switching) {
                    this.panel.dispose();
                }
            }),
        );
        this.watchSolution();
        this.attach(file, projectPath);
        this.panel.onDidDispose(() => {
            this.disposed = true;
            FilePropertiesPanel.current = undefined;
            clearTimeout(this.evaluationTimer);
            this.solutionWatcher?.dispose();
            this.fileSubscriptions.forEach(subscription => subscription.dispose());
            this.subscriptions.forEach(subscription => subscription.dispose());
        });
    }

    private showFile(file: string, projectPath: string): void {
        if (sameFile(file, this.service.file) && sameFile(projectPath, this.service.projectPath)) {
            return;
        }
        this.attach(file, projectPath);
        this.refresh(this.service.read());
        this.refresh(this.service.evaluate());
    }

    /** Follows the file and its project file */
    private attach(file: string, projectPath: string): void {
        this.fileSubscriptions.forEach(subscription => subscription.dispose());
        // The project as the solution has it at the time of the write (a reload replaces it)
        this.service = FilePropertiesPanel.createService(projectPath, file,
            async () => { await SolutionService.getActiveSolution()?.projects.get(projectPath)?.reevaluateItems(); });
        this.panel.title = t('{0} Properties', path.basename(file));
        const isProject = (uri: vscode.Uri) => sameFile(uri.fsPath, projectPath);
        this.fileSubscriptions = [
            ...this.watch(projectPath, () => this.reevaluate()),
            vscode.workspace.onDidSaveTextDocument(document => {
                if (isProject(document.uri)) {
                    this.reevaluate();
                }
            }),
            vscode.workspace.onDidChangeTextDocument(event => {
                if (isProject(event.document.uri)) {
                    this.refresh(this.service.read());
                }
            }),
        ];
    }

    private watchSolution(): void {
        this.solutionWatcher?.dispose();
        // The project left the solution: nothing to show any more
        this.solutionWatcher = SolutionService.getActiveSolution()?.onDidChange(() => {
            const solution = SolutionService.getActiveSolution();
            if (!solution || ![...solution.projects.keys()].some(project => sameFile(project, this.service.projectPath))) {
                this.panel.dispose();
            }
        });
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

    private reevaluate(): void {
        this.service.invalidate();
        this.refresh(this.service.read());
        clearTimeout(this.evaluationTimer);
        this.evaluationTimer = setTimeout(() => {
            this.evaluationTimer = undefined;
            this.refresh(this.service.evaluate());
        }, FilePropertiesPanel.evaluationDelay);
    }

    private refresh(pending: Promise<FilePropertiesState>): void {
        const number = ++this.refreshes;
        const service = this.service;
        void pending.then(state => {
            // A state of the file shown before (F4 on another file meanwhile) or older than the last one posted
            if (this.disposed || number < this.posted || service !== this.service) {
                return;
            }
            this.posted = number;
            void this.post({ type: 'state', state });
        }).catch(error => log.error('The file properties could not be read:', error));
    }

    private post(message: FilePropertiesMessage): Thenable<boolean> {
        return this.webview.postMessage(message);
    }

    private async handle(request: FilePropertiesRequest): Promise<void> {
        const tag = request.type === 'setMetadata' ? request.name : ITEM_TYPE_TAG;
        try {
            const result = await this.run(request);
            if (result) {
                await this.post({ type: 'writeResult', tag, ...result });
                this.refresh(this.service.read());
                this.refresh(this.service.evaluate());
            }
        } catch (error) {
            log.error(`${request.type} failed:`, error);
            await this.post({ type: 'writeResult', tag, ok: false, message: error instanceof Error ? error.message : String(error) });
        }
    }

    private async run(request: FilePropertiesRequest): Promise<WriteResult | undefined> {
        switch (request.type) {
            case 'ready':
                this.refresh(this.service.read());
                this.refresh(this.service.evaluate());
                return undefined;
            case 'openFile': {
                const document = await vscode.workspace.openTextDocument(request.file);
                const line = request.line;
                await vscode.window.showTextDocument(document, line === undefined ? {} : { selection: new vscode.Range(line, 0, line, 0) });
                return undefined;
            }
            case 'setItemType':
                return this.service.setItemType(request.itemType);
            case 'setMetadata':
                return this.service.setMetadata(request.name, request.value);
        }
    }
}
