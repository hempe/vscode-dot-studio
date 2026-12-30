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
import { abortSignalOf } from '../../core/abortSignal';
import { readToolCommands, readToolsState, searchTools, ToolCommandsCache, ToolsCatalogDeps } from '../../services/tools/toolsCatalog';
import { DotnetToolsMessage, DotnetToolsRequest, dotnetToolsRequests } from '../../types/dotnetTools';
import { NuGetWebview } from './views/NuGetWebview';
import { sourcePackageIcon, sourcePackageReadme } from '../../services/nuget/packageAssetsHost';
import { OpenPanels, PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
import { assertNever } from '../../core/assertNever';

const log = logger('DotnetToolsPanel');

const catalogDeps: ToolsCatalogDeps = {
    listGlobal: cwd => listGlobalTools(cwd),
    details: id => PackageBrowseService.getPackageDetails(id),
    sources: () => PackageBrowseService.getPackageSources(),
    search: options => PackageBrowseService.searchPackages(options),
    download: (url, id, version, token) => NuGetV3Service.downloadPackage(url, id, version, token),
    token: source => NuGetCredentialManager.getSourceToken(source),
    restored: (id, version) => isToolRestored(id, version),
    assets: async (id, version, sourceName) => {
        const [icon, readme] = await Promise.all([sourcePackageIcon(id, version, sourceName), sourcePackageReadme(id, version, sourceName)]);
        return { icon, readme };
    },
};

/**
 * Manage .NET Tools, in an editor tab: the NuGet manager's lists and details (same webview bundle, its tools mode) for
 * NuGet packages of type DotnetTool; installed into the repository's tool manifest or globally
 */
export class DotnetToolsPanel {
    private static readonly open = new OpenPanels<DotnetToolsPanel>();

    static show(ctx: FeatureContext): void {
        const solution = SolutionService.getActiveSolution();
        if (!solution) {
            void vscode.window.showInformationMessage(t('Open a solution to manage its .NET tools.'));
            return;
        }
        const existing = this.open.reveal();
        if (existing) {
            void existing.postState();
            return;
        }
        this.open.add(undefined, new DotnetToolsPanel(ctx.extensionUri));
    }

    readonly host: PanelHost<DotnetToolsMessage>;
    private readonly commandCache = new ToolCommandsCache();

    private constructor(extensionUri: vscode.Uri) {
        this.host = new PanelHost({
            viewType: 'shinobi.dotnetTools', title: t('.NET Tools'), extensionUri, log,
            html: webview => NuGetWebview.getHtmlForWebview(extensionUri, webview, false, 'tools'),
        });
        this.host.onRequest(dotnetToolsRequests, (request: DotnetToolsRequest) => this.handle(request));
        // The manifest edited by hand, or by `dotnet tool` in a terminal
        const watcher = vscode.workspace.createFileSystemWatcher('**/dotnet-tools.json');
        const changed = () => void this.postState();
        this.host.register(
            SolutionService.onDidChangeActiveSolution(() => void this.postState()),
            watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed),
        );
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
        return this.host.post(message);
    }

    private stateRequest = 0;

    /**
     * The installed tools at once, then again with their package details (descriptions, versions for Updates). Reads overlap (an
     * install's and the watcher's of the manifest it created): only the newest read posts, or an older quick read answered late
     * replaces the complete state and Updates stays on "Reading the .NET tools..."
     */
    private async postState(): Promise<void> {
        const folders = this.folders();
        if (!folders) {
            return;
        }
        const request = ++this.stateRequest;
        const quick = await readToolsState(folders.solutionDir, folders.repository, catalogDeps, false);
        if (request !== this.stateRequest) {
            return;
        }
        await this.post({ type: 'state', state: quick });
        const full = await readToolsState(folders.solutionDir, folders.repository, catalogDeps, true);
        if (request === this.stateRequest) {
            await this.post({ type: 'state', state: full });
        }
    }

    /** A `dotnet tool` command with a progress notification; its output goes to the .NET Tools output */
    private async change(title: string, failure: string, run: (signal: AbortSignal) => Promise<ProcessResult>): Promise<void> {
        await this.post({ type: 'busy', busy: true });
        try {
            // Cancellable: an install or update waits for the feed, which may accept and never answer
            const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true },
                (_progress, token) => run(abortSignalOf(token)));
            toolsOutput().appendLine(result.output);
            if (result.code !== 0 && !result.cancelled) {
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
                    signal => installTool(request.id, request.scope, { cwd, manifestDir: folders.repository, version: request.version, signal }));
                break;
            case 'update':
                await this.change(t('Updating {0}...', request.id), t('Updating {0} failed.', request.id),
                    signal => updateTool(request.id, request.scope, { cwd, version: request.version, from: request.from, signal }));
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
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
    }
}
