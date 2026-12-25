import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { Settings } from '../shared/settings';
import { SolutionService } from '../solution/solutionService';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { PackageBrowseService } from './packageBrowseService';
import { LookupCache } from './lookupCache';
import { NuGetPackage } from '../../types/nuget';
import {
    PackageEntry, Span, centralVersionOf, contextAt, findPackageEntries, hoverMarkdown, isPackageFile, latestStable, outdatedEntries,
    packageCodeActions, versionCompletions,
} from './projectFilePackages';

const log = logger('ProjectFileNuGet');

/** Project files and the `Directory.*` files MSBuild imports */
export const PACKAGE_FILE_SELECTOR: vscode.DocumentSelector = [
    { scheme: 'file', pattern: '**/*.{csproj,vbproj,fsproj}' },
    { scheme: 'file', pattern: '**/{Directory.Build.props,Directory.Build.targets,Directory.Packages.props}' },
];

/**
 * How long the package details are kept: a found answer 10 minutes, a failed lookup (a feed that did not answer) only 30 seconds,
 * so it is asked again soon: it would turn the underline, hover and completion off (#37)
 */
export const DETAILS_CACHE_TIMES = { foundMs: 10 * 60 * 1000, failedMs: 30 * 1000 } as const;
const TYPING_MS = 250;
const DECORATE_MS = 500;

const isProjectFile = (file: string) => /\.(cs|vb|fs)proj$/i.test(file);
const toRange = (document: vscode.TextDocument, span: Span) => new vscode.Range(document.positionAt(span.start), document.positionAt(span.end));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** The nearest `Directory.Packages.props` above a file, as MSBuild finds it */
function nearestPackagesProps(file: string): string | undefined {
    let dir = path.dirname(file);
    for (;;) {
        const candidate = path.join(dir, 'Directory.Packages.props');
        if (fs.existsSync(candidate)) {
            return candidate;
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return undefined;
        }
        dir = parent;
    }
}

/**
 * NuGet in project files and `Directory.*.props` (port of fernandoescolar/vscode-solution-explorer's idea): completion of package ids
 * and versions from the feeds of the solution's nuget.config (as the NuGet manager searches: same sources, credentials and cache), a
 * hover with the newer version, an outdated version underlined (a decoration, not a diagnostic: no Problems entry) and quick fixes
 * that open the NuGet manager at the package or update a plain version. The newer version is the tree's "4.3.0 available": the
 * newest stable one, asked only while `shinobi.nuget.checkForUpdates` is on.
 */
export class ProjectFileNuGet implements vscode.CompletionItemProvider, vscode.HoverProvider, vscode.CodeActionProvider, vscode.Disposable {
    static readonly metadata: vscode.CodeActionProviderMetadata = { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] };

    private readonly underline = vscode.window.createTextEditorDecorationType({
        textDecoration: 'underline wavy var(--vscode-editorWarning-foreground)',
        overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.warningForeground'),
        overviewRulerLane: vscode.OverviewRulerLane.Right,
    });
    private readonly details = new LookupCache<NuGetPackage>(id => PackageBrowseService.getPackageDetails(id), DETAILS_CACHE_TIMES);
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly subscriptions: vscode.Disposable[] = [];

    constructor() {
        this.subscriptions.push(
            vscode.window.onDidChangeVisibleTextEditors(editors => editors.forEach(editor => this.schedule(editor.document))),
            vscode.workspace.onDidChangeTextDocument(event => this.schedule(event.document)),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration('shinobi.nuget.checkForUpdates')) {
                    vscode.window.visibleTextEditors.forEach(editor => this.schedule(editor.document, 0));
                }
            }),
        );
        vscode.window.visibleTextEditors.forEach(editor => this.schedule(editor.document, 0));
    }

    register(): vscode.Disposable[] {
        return [
            vscode.languages.registerCompletionItemProvider(PACKAGE_FILE_SELECTOR, this, '"', '\'', '.', '-', '>'),
            vscode.languages.registerHoverProvider(PACKAGE_FILE_SELECTOR, this),
            vscode.languages.registerCodeActionsProvider(PACKAGE_FILE_SELECTOR, this, ProjectFileNuGet.metadata),
            vscode.commands.registerCommand('shinobi.nuget.openAtPackage', (file: string, packageId: string) => this.openManager(file, packageId)),
            this,
        ];
    }

    dispose(): void {
        this.subscriptions.forEach(subscription => subscription.dispose());
        this.details.dispose();
        this.timers.forEach(timer => clearTimeout(timer));
        this.underline.dispose();
    }

    /** The package's details from the configured sources (cached a while: hover, underline and completion ask often) */
    private packageDetails(id: string): Promise<NuGetPackage | null> {
        return this.details.get(id);
    }

    // ---- The underline of outdated versions

    private schedule(document: vscode.TextDocument, delay = DECORATE_MS): void {
        if (document.uri.scheme !== 'file' || !isPackageFile(document.fileName)) {
            return;
        }
        const key = document.uri.toString();
        clearTimeout(this.timers.get(key));
        this.timers.set(key, setTimeout(() => {
            this.timers.delete(key);
            this.decorate(document).catch(error => log.warn('Underlining outdated versions failed:', error));
        }, delay));
    }

    private async decorate(document: vscode.TextDocument): Promise<void> {
        const editors = () => vscode.window.visibleTextEditors.filter(editor => editor.document === document);
        if (!Settings.nugetCheckForUpdates()) {
            editors().forEach(editor => editor.setDecorations(this.underline, []));
            return;
        }
        const version = document.version;
        const entries = findPackageEntries(document.getText());
        const latest = new Map<string, string | undefined>();
        await Promise.all([...new Set(entries.filter(entry => entry.version).map(entry => entry.id.toLowerCase()))].map(async id => {
            latest.set(id, latestStable((await this.packageDetails(id))?.versions));
        }));
        if (document.version !== version) {
            return; // typed meanwhile: the next run underlines
        }
        const ranges = outdatedEntries(entries, id => latest.get(id.toLowerCase())).map(({ entry }) => toRange(document, entry.version!));
        editors().forEach(editor => editor.setDecorations(this.underline, ranges));
    }

    // ---- Completion

    async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.CompletionList | undefined> {
        const context = contextAt(document.getText(), document.offsetAt(position));
        if (!context) {
            return undefined;
        }
        const range = toRange(document, context.span);
        if (context.kind === 'id') {
            if (context.typed.trim().length < 2) {
                return new vscode.CompletionList([], true);
            }
            // Debounce: the next key press cancels this request
            await wait(TYPING_MS);
            if (token.isCancellationRequested) {
                return undefined;
            }
            // A feed that cannot be reached: no completions (the search fails, #61)
            const found = await PackageBrowseService.searchPackages({ query: context.typed.trim(), take: 20 }).catch(() => []);
            const items = found.map((pkg, index) => {
                const item = new vscode.CompletionItem({ label: pkg.id, description: pkg.currentVersion }, vscode.CompletionItemKind.Module);
                item.range = range;
                item.insertText = pkg.id;
                item.filterText = pkg.id;
                item.sortText = String(index).padStart(5, '0');
                item.documentation = pkg.description;
                return item;
            });
            return new vscode.CompletionList(items, true);
        }
        const details = await this.packageDetails(context.id);
        if (token.isCancellationRequested) {
            return undefined;
        }
        const items = versionCompletions(details?.versions ?? [], context.typed, Settings.nugetIncludePrerelease()).map(version => {
            const item = new vscode.CompletionItem(
                { label: version.label, description: version.latest ? t('latest stable') : undefined }, vscode.CompletionItemKind.Constant);
            item.range = range;
            item.sortText = version.sortText;
            item.preselect = version.latest;
            return item;
        });
        return new vscode.CompletionList(items, false);
    }

    // ---- Hover

    async provideHover(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Hover | undefined> {
        const offset = document.offsetAt(position);
        const entry = findPackageEntries(document.getText()).find(candidate =>
            within(candidate.idSpan, offset) || (candidate.version && within(candidate.version, offset)));
        if (!entry) {
            return undefined;
        }
        const span = within(entry.idSpan, offset) ? entry.idSpan : entry.version!;
        const central = entry.version ? undefined : this.centralVersion(document.fileName, entry.id);
        const details = Settings.nugetCheckForUpdates() ? await this.packageDetails(entry.id) : null;
        if (token.isCancellationRequested) {
            return undefined;
        }
        const lines = hoverMarkdown({
            id: entry.id,
            version: entry.version?.text,
            central,
            latest: latestStable(details?.versions),
            description: details?.description,
            managerLink: `command:shinobi.nuget.openAtPackage?${encodeURIComponent(JSON.stringify([document.fileName, entry.id]))}`,
        }, t);
        const markdown = new vscode.MarkdownString(lines.join('\n\n'));
        markdown.isTrusted = { enabledCommands: ['shinobi.nuget.openAtPackage'] };
        return new vscode.Hover(markdown, toRange(document, span));
    }

    /** CPM: the version a PackageReference without one gets: MSBuild's answer when the project was evaluated, else the nearest props file */
    private centralVersion(file: string, id: string): { version: string; file: string } | undefined {
        const evaluated = isProjectFile(file) ? ProjectItemsService.instance.packages(file)?.centralVersions.get(id.toLowerCase()) : undefined;
        if (evaluated) {
            return { version: evaluated.version, file: path.basename(evaluated.file) };
        }
        const props = nearestPackagesProps(file);
        if (!props || path.resolve(props) === path.resolve(file)) {
            return undefined;
        }
        try {
            const version = centralVersionOf(fs.readFileSync(props, 'utf8'), id);
            return version ? { version, file: path.basename(props) } : undefined;
        } catch {
            return undefined;
        }
    }

    /** Whether the file's packages take their versions from Directory.Packages.props */
    private centrallyManaged(file: string): boolean {
        const evaluated = isProjectFile(file) ? ProjectItemsService.instance.packages(file) : undefined;
        if (evaluated) {
            return evaluated.centrallyManaged;
        }
        const props = nearestPackagesProps(file);
        try {
            return !!props && /<ManagePackageVersionsCentrally>\s*true\s*</i.test(fs.readFileSync(props, 'utf8'));
        } catch {
            return false;
        }
    }

    // ---- Quick fixes

    async provideCodeActions(document: vscode.TextDocument, range: vscode.Range | vscode.Selection): Promise<vscode.CodeAction[]> {
        if (!Settings.nugetCheckForUpdates()) {
            return [];
        }
        const start = document.offsetAt(range.start);
        const end = document.offsetAt(range.end);
        const entries = findPackageEntries(document.getText()).filter((entry: PackageEntry) => entry.version && entry.version.start <= end && start <= entry.version.end);
        const centrallyManaged = entries.length ? this.centrallyManaged(document.fileName) : false;
        const actions: vscode.CodeAction[] = [];
        for (const entry of entries) {
            const latest = latestStable((await this.packageDetails(entry.id))?.versions);
            for (const action of packageCodeActions(entry, latest, { centrallyManaged })) {
                if (action.kind === 'manager') {
                    const fix = new vscode.CodeAction(t('Update {0} in NuGet Package Manager...', action.id), vscode.CodeActionKind.QuickFix);
                    fix.command = { title: fix.title, command: 'shinobi.nuget.openAtPackage', arguments: [document.fileName, action.id] };
                    fix.isPreferred = true;
                    actions.push(fix);
                } else {
                    const fix = new vscode.CodeAction(t('Update to {0}', action.version), vscode.CodeActionKind.QuickFix);
                    fix.edit = new vscode.WorkspaceEdit();
                    fix.edit.replace(document.uri, toRange(document, action.span), action.version);
                    actions.push(fix);
                }
            }
        }
        return actions;
    }

    /** The NuGet manager at the package: the project's for a project file, the solution's for a `Directory.*` file */
    private async openManager(file: string, packageId: string): Promise<void> {
        if (isProjectFile(file)) {
            await vscode.commands.executeCommand('shinobi.openNuGetManager', file, { packageId });
        } else {
            await vscode.commands.executeCommand('shinobi.openNuGetManagerForSolution', SolutionService.getActiveSolution()?.solutionPath, { packageId });
        }
    }
}

const within = (span: Span, offset: number) => span.start <= offset && offset <= span.end;
