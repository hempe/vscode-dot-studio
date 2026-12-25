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
import { ITEM_TYPE_TAG, type FilePropertiesMessage, type FilePropertiesRequest, type FilePropertiesState, filePropertiesRequests } from '../../types/fileProperties';
import { followActiveSolution, OpenPanels, PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
import { assertNever } from '../../core/assertNever';

const log = logger('FilePropertiesPanel');


/**
 * Visual Studio's Properties window (F4) for a file of a project: Build Action, Copy to Output Directory, Custom Tool,
 * Custom Tool Namespace, File Name and Full Path. One tab, like Visual Studio's one window: F4 on another file shows
 * that file in it.
 */
export class FilePropertiesPanel {
    /** How long MSBuild waits after a change (ms): a save arrives as a save and as a file change */
    static evaluationDelay = 200;
    /** The model of one file; `projectChanged` is called after a write on disk */
    static createService: (projectPath: string, file: string, projectChanged: () => Promise<void>) => FilePropertiesService =
        (projectPath, file, projectChanged) => new FilePropertiesService(projectPath, file, undefined, undefined, undefined, projectChanged);
    private static readonly open = new OpenPanels<FilePropertiesPanel>();

    /** Shows the file's properties (in the open tab, when there is one) */
    static show(ctx: FeatureContext, file: string, projectPath: string): void {
        const existing = this.open.get();
        if (existing) {
            existing.showFile(file, projectPath);
            existing.host.reveal(undefined, false);
            return;
        }
        this.open.add(undefined, new FilePropertiesPanel(ctx.extensionUri, file, projectPath));
    }

    readonly host: PanelHost<FilePropertiesMessage>;
    private service!: FilePropertiesService;
    private fileSubscriptions: vscode.Disposable[] = [];
    private refreshes = 0;
    private posted = 0;
    private evaluationTimer?: ReturnType<typeof setTimeout>;

    private constructor(extensionUri: vscode.Uri, file: string, projectPath: string) {
        this.host = new PanelHost({
            viewType: 'shinobi.fileProperties', title: t('{0} Properties', path.basename(file)), extensionUri, bundle: 'file-properties-view', log,
            column: vscode.ViewColumn.Beside,
        });
        // The handler answers its own failures (writeResult)
        // handle() answers a failure itself (writeResult); the page has no error message
        this.host.onRequest(filePropertiesRequests, (request: FilePropertiesRequest) => this.handle(request), 'log');
        this.host.register(
            BuildConfiguration.onDidChange(() => this.reevaluate()),
            { dispose: () => clearTimeout(this.evaluationTimer) },
            { dispose: () => this.fileSubscriptions.forEach(subscription => subscription.dispose()) },
        );
        // The tab belongs to the solution: it closes with it, or when the project leaves it
        followActiveSolution(this.host, SolutionService, solution => [solution.onDidChange(() => {
            const active = SolutionService.getActiveSolution();
            if (!active || ![...active.projects.keys()].some(project => sameFile(project, this.service.projectPath))) {
                this.host.dispose();
            }
        })], () => {
            if (!SolutionService.getActiveSolution() && !SolutionService.switching) {
                this.host.dispose();
            }
        });
        this.attach(file, projectPath);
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
        this.host.panel.title = t('{0} Properties', path.basename(file));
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
            if (this.host.isDisposed || number < this.posted || service !== this.service) {
                return;
            }
            this.posted = number;
            void this.post({ type: 'state', state });
        }).catch(error => log.error('The file properties could not be read:', error));
    }

    private post(message: FilePropertiesMessage): Thenable<boolean> {
        return this.host.post(message);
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
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
                return undefined;
        }
    }
}
