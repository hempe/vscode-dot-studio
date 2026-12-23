import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { SolutionService } from '../../services/solution/solutionService';
import { workspaceFolderOf } from '../../services/solution/workspaceFolders';
import { PackageBrowseService } from '../../services/nuget/packageBrowseService';
import { NuGetV3Service } from '../../services/nuget/nugetV3Service';
import { invalidateNuGetCaches } from '../../services/nuget/nugetCaches';
import { NuGetCredentialManager } from '../../services/nuget/nugetCredentialManager';
import { installTool, isToolRestored, listGlobalTools, ProcessResult, uninstallTool, updateTool } from '../../services/tools/dotnetTools';
import { restoreWithProgress, showFailure, toolsOutput } from '../../services/tools/toolInstallOffer';
import { readToolCommands, readToolsState, searchTools, ToolCommandsCache, ToolsCatalogDeps } from '../../services/tools/toolsCatalog';
import { DotnetToolsMessage, DotnetToolsRequest } from '../../types/dotnetTools';
import { NuGetWebview } from './views/NuGetWebview';

const log = logger('DotnetToolsPanel');

const catalogDeps: ToolsCatalogDeps = {
    listGlobal: cwd => listGlobalTools(cwd),
    details: id => PackageBrowseService.getPackageDetails(id),
    sources: () => PackageBrowseService.getPackageSources(),
    search: options => PackageBrowseService.searchPackages(options),
    download: (url, id, version, token) => NuGetV3Service.downloadPackage(url, id, version, token),
    token: source => NuGetCredentialManager.getSourceToken(source),
    restored: (id, version) => isToolRestored(id, version),
};

/**
 * Manage .NET Tools, in an editor tab: the NuGet manager's lists and details (same webview bundle, its tools mode) for
 * NuGet packages of type DotnetTool; installed into the repository's tool manifest or globally
 */
export class DotnetToolsPanel {
    static extensionUri: vscode.Uri | undefined;
    private static current: DotnetToolsPanel | undefined;

    static show(): void {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            void vscode.window.showInformationMessage(t('Open a solution to manage its .NET tools.'));
            return;
        }
        if (this.current) {
            this.current.panel.reveal();
            void this.current.postState();
            return;
        }
        if (!this.extensionUri) {
            log.error('DotnetToolsPanel.extensionUri is not set');
            return;
        }
        this.current = new DotnetToolsPanel(this.extensionUri);
    }

    private readonly panel: vscode.WebviewPanel;
    private readonly subscriptions: vscode.Disposable[] = [];
    private readonly commandCache = new ToolCommandsCache();
    /** The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false */
    private readonly webview: vscode.Webview;

    private constructor(extensionUri: vscode.Uri) {
        this.panel = vscode.window.createWebviewPanel('shinobi.dotnetTools', t('.NET Tools'), vscode.ViewColumn.Active, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out', 'webview')],
        });
        this.webview = this.panel.webview;
        this.webview.html = NuGetWebview.getHtmlForWebview(extensionUri, this.webview, false, 'tools');
        this.subscriptions.push(
            this.webview.onDidReceiveMessage((request: DotnetToolsRequest) => this.handle(request).catch(error => {
                log.error(`${request.type} failed:`, error);
                void this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
            })),
            SolutionService.onDidChangeActiveSolution(() => void this.postState()),
        );
        // The manifest edited by hand, or by `dotnet tool` in a terminal
        const watcher = vscode.workspace.createFileSystemWatcher('**/dotnet-tools.json');
        const changed = () => void this.postState();
        this.subscriptions.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
        this.panel.onDidDispose(() => {
            DotnetToolsPanel.current = undefined;
            this.subscriptions.forEach(subscription => subscription.dispose());
        });
    }

    /** The solution's folder (the CLI finds the manifest from there) and the repository's (a new manifest goes there) */
    private folders(): { solutionDir: string; repository: string } | undefined {
        const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
        if (!solutionPath) {
            return undefined;
        }
        const solutionDir = path.dirname(solutionPath);
        return { solutionDir, repository: workspaceFolderOf(solutionPath)?.uri.fsPath ?? solutionDir };
    }

    private post(message: DotnetToolsMessage): Thenable<boolean> {
        return this.webview.postMessage(message);
    }

    private stateRequest = 0;

    /** The installed tools at once, then again with their package details (descriptions, versions for Updates) */
    private async postState(): Promise<void> {
        const folders = this.folders();
        if (!folders) {
            return;
        }
        const request = ++this.stateRequest;
        await this.post({ type: 'state', state: await readToolsState(folders.solutionDir, folders.repository, catalogDeps, false) });
        const full = await readToolsState(folders.solutionDir, folders.repository, catalogDeps, true);
        if (request === this.stateRequest) {
            await this.post({ type: 'state', state: full });
        }
    }

    /** A `dotnet tool` command with a progress notification; its output goes to the .NET Tools output */
    private async change(title: string, failure: string, run: () => Promise<ProcessResult>): Promise<void> {
        await this.post({ type: 'busy', busy: true });
        try {
            const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, run);
            toolsOutput().appendLine(result.output);
            if (result.code !== 0) {
                void showFailure(failure);
            }
        } finally {
            await this.post({ type: 'busy', busy: false });
            await this.postState();
        }
    }

    private async handle(request: DotnetToolsRequest): Promise<void> {
        const folders = this.folders();
        if (!folders) {
            throw new Error(t('No solution is open.'));
        }
        const cwd = folders.solutionDir;
        switch (request.type) {
            case 'ready':
            case 'refresh':
                if (request.type === 'refresh') {
                    await invalidateNuGetCaches();
                    this.commandCache.clear();
                }
                await this.postState();
                break;
            case 'search': {
                try {
                    const results = await searchTools(request.query, request.source, catalogDeps);
                    await this.post({ type: 'searchResults', requestId: request.requestId, results });
                } catch (error) {
                    await this.post({ type: 'searchResults', requestId: request.requestId, results: [], error: error instanceof Error ? error.message : String(error) });
                }
                break;
            }
            case 'commands': {
                const commands = await this.commandCache.get(request.id, request.version,
                    () => readToolCommands(request.id, request.version, request.source, catalogDeps));
                await this.post({ type: 'commands', id: request.id, version: request.version, commands });
                break;
            }
            case 'install':
                await this.change(t('Installing {0}...', request.id), t('Installing {0} failed.', request.id),
                    () => installTool(request.id, request.scope, { cwd, manifestDir: folders.repository, version: request.version }));
                break;
            case 'update':
                await this.change(t('Updating {0}...', request.id), t('Updating {0} failed.', request.id),
                    () => updateTool(request.id, request.scope, { cwd, version: request.version, from: request.from }));
                break;
            case 'uninstall':
                await this.change(t('Uninstalling {0}...', request.id), t('Uninstalling {0} failed.', request.id),
                    () => uninstallTool(request.id, request.scope, { cwd }));
                break;
            case 'restore':
                await this.post({ type: 'busy', busy: true });
                try {
                    await restoreWithProgress(cwd);
                } finally {
                    await this.post({ type: 'busy', busy: false });
                    await this.postState();
                }
                break;
            case 'openManifest':
                // Only a manifest the tab was told about
                if (path.basename(request.path) === 'dotnet-tools.json') {
                    await vscode.window.showTextDocument(vscode.Uri.file(request.path));
                }
                break;
        }
    }
}
