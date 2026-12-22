import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { SolutionFileParser } from '../parsers/solutionFileParser';
import { SolutionFolderEditor, SolutionEditHost } from './solutionFolderEditor';
import { renameProjectInSln, renameProjectInSlnx, retargetProjectReferences } from '../parsers/projectRename';
import { SolutionFile, SolutionProject } from '../types/solution';
import { ISolutionFileHandler, createSolutionFileHandler } from '../handlers';
import { configurationProjectsOf, readConfigurationModel } from '../services/build/configurationManager/configurationManager';
import { ConfigurationModel } from '../services/build/configurationManager/model';
import { BuildConfiguration } from '../services/build/buildConfiguration';
import { Project } from './Project';
import { logger } from './logger';
import { globLiteral } from '../services/shared/globLiteral';
import { SimpleDebounceManager } from '../services/shared/debounceManager';
import { workspaceFolderOf } from '../services/solution/workspaceFolders';
import { UnloadedProjects } from '../services/solution/unloadedProjects';
import { pathKey } from '../services/project/items/projectItems';
import { FrameworkChoice } from '../services/project/frameworkChoice';
import { t } from './i18n';
import { FILE_GONE_MS } from './fileGone';
import { SaveCancelledError } from './saveCancelled';
import { dotnetSlnAdd } from '../services/solution/dotnetSlnAdd';
import { keepSolutionTextStyle } from '../services/shared/keepSolutionTextStyle';
import { dotnetSlnAddHandles, projectFileKind, slnProjectTypeGuid, slnxProjectType } from '../parsers/projectKind';
import { SolutionFileEditor } from '../parsers/solutionFileEditor';
import { SolutionXFileEditor } from '../parsers/solutionXFileEditor';
import * as crypto from 'crypto';

/** A reload that read the solution file empty or half written (#32) reads it again after this long when no further event comes */
export const INCOMPLETE_RETRY_MS = 500;

export interface SolutionFileTreeNode {
    name: string;
    type: 'solutionFolder' | 'file';
    files?: SolutionFileItem[];
}

export type { SolutionNodeMove } from './solutionFolderEditor';

export interface SolutionFileItem {
    name: string;
    path: string;
    relativePath: string;
}

/** Line ending used by the file, so line-based edits don't mix CRLF and LF */
const eolOf = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';

const log = logger('Solution');

/**
 * Where the solution reads the startup project and the framework of the Startup configuration (launch.json): handed in by
 * `SolutionService.setStartupReader` (wired in extension.ts to DebugConfigService), so the model does not import debug
 */
export interface StartupReader {
    project(): string | null;
    framework(): string | null;
}

/** No startup state: a solution nobody gave a reader (the tests) */
const noStartup: StartupReader = { project: () => null, framework: () => null };

export class Solution {
    private _disposables: vscode.Disposable[] = [];
    private _changeEmitter = new vscode.EventEmitter<void>();
    /** The solution file's watcher and its listeners: replaced together when the solution moves to another file (`retarget`) */
    private _fileWatch: vscode.Disposable[] = [];
    /** Per project: the forwarding of its events, released when the project is */
    private _projectSubscriptions = new Map<string, vscode.Disposable[]>();
    private _launchJsonWatcher?: vscode.FileSystemWatcher;
    private _solutionFile?: SolutionFile;
    private _solutionText = '';
    private _configurationModel?: ConfigurationModel;
    /** `configurationKey()` the projects' items were last shown for: an edit of ours (Configuration Manager) parses the file before
     * the watcher's reload, so the reload compares with this, not with the model it finds */
    private _shownConfigurationKey?: string;
    private _projects: Map<string, Project> = new Map();
    private _fileTree: Record<string, SolutionFileTreeNode> = {}; // Solution files tree structure
    private _isInitialized = false;
    private _handler: ISolutionFileHandler;

    // Cached startup project and framework from launch.json
    private _cachedStartupProject: string | null = null;
    private _cachedFramework: string | null = null;

    // Debounce manager for launch.json changes
    private _launchJsonDebouncer: SimpleDebounceManager;

    public readonly onDidChange = this._changeEmitter.event;

    private _parseEmitter = new vscode.EventEmitter<void>();
    /**
     * Fires after the solution file was read again (it changed on disk, or an edit of the extension wrote it), unlike
     * `onDidChange`, which also fires for launch.json and project changes. For what depends on the project list only.
     */
    public readonly onDidParse = this._parseEmitter.event;

    private _projectFrameworksEmitter = new vscode.EventEmitter<string>();
    /** Fires with a project's path when its target frameworks changed (its file edited) */
    public readonly onDidChangeProjectFrameworks = this._projectFrameworksEmitter.event;

    /** Settles when the solution is loaded; rejects with the reason if it could not be loaded */
    public readonly ready: Promise<void>;

    private readonly _folders = new SolutionFolderEditor(this.editHost());

    private _temporary: boolean;
    /**
     * Set by SolutionService for a temporary solution: saves it where the user wants (asking first) and returns the saved
     * file, or undefined when the user cancelled. Called before the first change that writes the solution file.
     */
    saveGuard: (() => Promise<string | undefined>) | undefined;
    private _saving: Promise<void> | undefined;
    private _retargetEmitter = new vscode.EventEmitter<void>();
    /** Fires when the solution moved to another file (a temporary solution that was saved) */
    public readonly onDidRetarget = this._retargetEmitter.event;
    private _closeEmitter = new vscode.EventEmitter<void>();
    /** Fires when the solution closes because its file was deleted and stayed gone; the solution is disposed right after */
    public readonly onDidClose = this._closeEmitter.event;
    /** Runs while the solution file was deleted, until it comes back or the solution closes */
    private _goneTimer: ReturnType<typeof setTimeout> | undefined;
    /** The retry of a reload that read the solution file empty or half written (#32); `_incompleteRetry`: the next reload is it */
    private _incompleteTimer: ReturnType<typeof setTimeout> | undefined;
    private _incompleteRetry = false;
    private _reloading: Promise<void> | undefined;
    private _reloadAgain = false;
    private _disposed = false;
    private readonly _startupReader: StartupReader;

    constructor(private _solutionPath: string, options: { temporary?: boolean; startupReader?: StartupReader } = {}) {
        this._temporary = !!options.temporary;
        this._startupReader = options.startupReader ?? noStartup;
        // Create the appropriate file handler based on file extension
        this._handler = createSolutionFileHandler(_solutionPath);
        // Initialize debouncer for launch.json changes
        this._launchJsonDebouncer = new SimpleDebounceManager(async () => {
            log.debug('launch.json changed, refreshing startup project and framework cache...');

            try {
                await this.refreshLaunchJsonCache();

                // Notify UI that solution has changed (this will trigger tree refresh)
                log.debug('Firing solution change event to notify UI...');
                this._changeEmitter.fire();
            } catch (error) {
                log.error('Error handling launch.json change:', error);
            }
        }, 100);

        this.ready = this.initialize();
        // Callers that need the outcome await `ready`; don't report an unhandled rejection meanwhile
        this.ready.catch(() => undefined);
    }

    /** What the folder editor needs of this solution */
    private editHost(): SolutionEditHost {
        return {
            handler: () => this._handler,
            solutionFile: () => this._solutionFile,
            solutionPath: () => this._solutionPath,
            isSlnx: () => this.isSlnx,
            parse: () => this.parseSolutionFile(),
            editSlnx: edit => this.editSlnx(edit),
            editSlnLines: edit => this.editSlnLines(edit),
            getSolutionItems: project => this.getSolutionItems(project),
        };
    }

    /** Visual Studio's temporary solution: a folder or project opened without a solution, not saved yet */
    get isTemporary(): boolean {
        return this._temporary;
    }

    /** Before a change of the solution file: a temporary solution is saved first (once, also for changes that come at the same time) */
    private async ensureSaved(): Promise<void> {
        if (!this._temporary) {
            return;
        }
        this._saving ??= (async () => {
            const saved = await this.saveGuard?.();
            if (!saved) {
                throw new SaveCancelledError();
            }
            await this.retarget(saved);
        })().finally(() => { this._saving = undefined; });
        await this._saving;
    }

    /** New Project into a temporary solution: saved before anything is created */
    async ensureSavedForNewProject(): Promise<void> {
        await this.ensureSaved();
    }

    /** The solution now lives in another file (a saved temporary solution): that one is watched and read; the projects stay */
    async retarget(solutionPath: string): Promise<void> {
        this._solutionPath = solutionPath;
        this._temporary = false;
        this._handler = createSolutionFileHandler(solutionPath);
        this.setupFileWatcher();
        await this.parseSolutionFile();
        this._shownConfigurationKey = this.configurationKey();
        await this.initializeProjects();
        this._retargetEmitter.fire();
        this._changeEmitter.fire();
    }

    get solutionPath(): string {
        return this._solutionPath;
    }

    get solutionFile(): SolutionFile | undefined {
        return this._solutionFile;
    }

    get projects(): Map<string, Project> {
        return this._projects;
    }

    get fileTree(): Record<string, SolutionFileTreeNode> {
        return this._fileTree;
    }

    get isInitialized(): boolean {
        return this._isInitialized;
    }

    private async initialize(): Promise<void> {
        try {
            // Set up file watcher for the solution file
            this.setupFileWatcher();

            // Set up file watcher for launch.json
            this.setupLaunchJsonWatcher();

            // A reloaded project was not evaluated by MSBuild while unloaded (the others return their cached list)
            this._disposables.push(UnloadedProjects.onDidChange(() => this.evaluateProjects()));
            // Items and packages can be conditional on the configuration: the tree follows the active one (a pair
            // evaluated before is cached, so switching back costs no MSBuild run)
            this._disposables.push(BuildConfiguration.onDidChange(() => this.showConfiguration()));

            // Parse the solution file initially
            await this.parseSolutionFile();
            this._shownConfigurationKey = this.configurationKey();

            // Initialize projects
            await this.initializeProjects();

            // Load initial startup project and framework from launch.json
            await this.refreshLaunchJsonCache();

            this._isInitialized = true;
            log.info(`Initialized solution: ${path.basename(this._solutionPath)}`);
        } catch (error) {
            log.error('Failed to initialize solution:', error);
            throw error;
        }
    }

    private setupFileWatcher(): void {
        disposeAll(this._fileWatch);
        // Watch the solution file for changes: a pattern on its folder (its path as a string would be a glob, which a folder named
        // "App [old]" or "{copy}" never matches, and VS Code drops events outside the workspace for string patterns)
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(path.dirname(this._solutionPath)), globLiteral(path.basename(this._solutionPath))));

        // A file replaced on disk (git checkout, `sed -i`, an editor's safe write) comes as a deletion followed by a creation
        // or a change (VS Code's watcher sometimes merges them into a change): each of those reloads the solution
        watcher.onDidCreate(this.handleSolutionFileChanged, this, this._fileWatch);
        watcher.onDidChange(this.handleSolutionFileChanged, this, this._fileWatch);
        watcher.onDidDelete(this.handleSolutionFileDeleted, this, this._fileWatch);

        this._fileWatch.push(watcher);
    }

    /** A project leaves the solution (or the solution closes): it and the forwarding of its events are released */
    private disposeProject(projectPath: string, project: Project): void {
        const subscriptions = this._projectSubscriptions.get(projectPath);
        if (subscriptions) {
            disposeAll(subscriptions);
            this._projectSubscriptions.delete(projectPath);
        }
        project.dispose();
    }

    private setupLaunchJsonWatcher(): void {
        // Get workspace folder to watch launch.json
        const workspaceFolder = workspaceFolderOf(this._solutionPath);
        if (!workspaceFolder) {
            log.warn('No workspace folder found, cannot watch launch.json');
            return;
        }

        // Watch the launch.json file for changes (a pattern on the folder, as for the solution file)
        this._launchJsonWatcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(workspaceFolder.uri.fsPath), '.vscode/launch.json'));

        this._launchJsonWatcher.onDidChange(this.handleLaunchJsonChanged, this, this._disposables);
        this._launchJsonWatcher.onDidCreate(this.handleLaunchJsonChanged, this, this._disposables);
        this._launchJsonWatcher.onDidDelete(this.handleLaunchJsonDeleted, this, this._disposables);

        this._disposables.push(this._launchJsonWatcher);
    }

    private async handleLaunchJsonChanged(): Promise<void> {
        log.debug('launch.json change detected, debouncing...');
        this._launchJsonDebouncer.trigger();
    }

    private handleLaunchJsonDeleted(): void {
        log.debug('launch.json deleted, clearing cache');
        this._cachedStartupProject = null;
        this._cachedFramework = null;

        // Notify UI that solution has changed
        this._changeEmitter.fire();
    }

    /** Reads the startup project and the Startup configuration's framework again (`setStartupProject` after its write) */
    async refreshStartup(): Promise<void> {
        await this.refreshLaunchJsonCache();
    }

    private async refreshLaunchJsonCache(): Promise<void> {
        try {
            const startupProject = this._startupReader.project();
            log.debug(`Startup reader returned startup project: ${startupProject}`);

            const framework = this._startupReader.framework();
            log.debug(`Startup reader returned framework: ${framework}`);

            this._cachedStartupProject = startupProject;
            this._cachedFramework = framework;

            log.debug(`Refreshed launch.json cache - startup project: ${startupProject}, framework: ${framework}`);
            log.debug(`Cached startup project is now: ${this._cachedStartupProject}`);
        } catch (error) {
            log.error('Error refreshing launch.json cache:', error);
            this._cachedStartupProject = null;
            this._cachedFramework = null;
        }
    }

    /** Asks each project for its items again: those already evaluated for what they are asked now return their cached list */
    private evaluateProjects(): void {
        for (const project of this._projects.values()) {
            void project.evaluateItems();
        }
    }

    /** The configurations, platforms and project mappings, to tell whether a reload changed them */
    private configurationKey(): string {
        return JSON.stringify(this.configurationModel);
    }

    /** Shows each project's items in the active configuration (cached ones at once) */
    private showConfiguration(): void {
        for (const project of this._projects.values()) {
            void project.showConfiguration();
        }
    }

    /** The solution file was created or changed: reloads it (also one that was deleted a moment ago, see `handleSolutionFileDeleted`) */
    private handleSolutionFileChanged(): Promise<void> {
        if (this._disposed) {
            return Promise.resolve();
        }
        if (!fs.existsSync(this._solutionPath)) {
            // Gone again by now: its deletion's event comes next; wait for the file as after a deletion
            this.handleSolutionFileDeleted();
            return Promise.resolve();
        }
        this.cancelGoneTimer();
        return this.reload();
    }

    /** Reads the solution file again; a reload asked for while one runs runs once after it (a burst of events, one reload more) */
    private reload(): Promise<void> {
        if (this._reloading) {
            this._reloadAgain = true;
            return this._reloading;
        }
        this._reloading = (async () => {
            try {
                do {
                    this._reloadAgain = false;
                    await this.reloadOnce();
                } while (this._reloadAgain && !this._disposed);
            } finally {
                this._reloading = undefined;
            }
        })();
        return this._reloading;
    }

    private async reloadOnce(): Promise<void> {
        log.debug('Solution file changed, reparsing...');
        // The retry's timer or another event: this reload reads the file now
        const lastTry = this._incompleteRetry;
        this._incompleteRetry = false;
        this.cancelIncompleteTimer();

        try {
            let read: { text: string; file: SolutionFile };
            try {
                read = await this.readSolutionFile();
            } catch (error) {
                if (!lastTry && !this._disposed && fs.existsSync(this._solutionPath)) {
                    // Half written (.slnx XML that ends early): the end of the write reloads it, else the retry
                    log.debug('Solution file could not be parsed, waiting for the rest of it:', error);
                    this.retryIncomplete();
                    return;
                }
                throw error;
            }
            if (this._disposed) {
                return;
            }
            const incomplete = this.incompleteReason(read.text, read.file);
            if (incomplete) {
                if (!lastTry) {
                    // Empty or half written while it is replaced (git checkout, a safe write): taking it would remove every
                    // project and save an empty list of unloaded projects (and an open filter's session)
                    log.debug(`Solution file looks incomplete (${incomplete}), waiting for the rest of it`);
                    this.retryIncomplete();
                    return;
                }
                if (incomplete === 'no header') {
                    // Parser messages are English too
                    throw new Error('missing the "Microsoft Visual Studio Solution File" header');
                }
                // Still no project a moment later: every project was removed
            }
            this.applySolutionFile(read.text, read.file);
            await this.initializeProjects(true);
            // Configuration Manager may have mapped the active configuration to another project configuration; any other edit
            // (Add Solution Folder, a project added) leaves the projects' items as they are, so their open folders are not read again
            const configuration = this.configurationKey();
            if (configuration !== this._shownConfigurationKey) {
                this._shownConfigurationKey = configuration;
                this.showConfiguration();
            }

            // Notify UI that solution has changed
            this._changeEmitter.fire();

        } catch (error) {
            if (!fs.existsSync(this._solutionPath)) {
                // Deleted while it was read (a replace in progress): waits for it as after a deletion, no warning
                this.handleSolutionFileDeleted();
                return;
            }
            log.error('Error handling solution file change:', error);
            const reason = error instanceof Error ? error.message : String(error);
            vscode.window.showWarningMessage(t('Could not reload {0}: {1}', path.basename(this._solutionPath), reason));
        }
    }

    /**
     * Why a solution file read on a reload looks empty or half written (#32), else undefined: a .sln without its header (a .slnx
     * without its root does not parse), or no project at all while the solution has some (taken on the retry: every project removed)
     */
    private incompleteReason(text: string, file: SolutionFile): 'no header' | 'no projects' | undefined {
        if (!this.isSlnx && !text.includes('Microsoft Visual Studio Solution File')) {
            return 'no header';
        }
        if (this._projects.size > 0 && !file.projects.some(project => SolutionFileParser.isProject(project))) {
            return 'no projects';
        }
        return undefined;
    }

    /** Reads the solution file once more after `INCOMPLETE_RETRY_MS` unless another event reloads it first */
    private retryIncomplete(): void {
        this.cancelIncompleteTimer();
        this._incompleteTimer = setTimeout(() => {
            this._incompleteTimer = undefined;
            if (this._disposed) {
                return;
            }
            this._incompleteRetry = true;
            void this.reload();
        }, INCOMPLETE_RETRY_MS);
    }

    private cancelIncompleteTimer(): void {
        if (this._incompleteTimer) {
            clearTimeout(this._incompleteTimer);
            this._incompleteTimer = undefined;
        }
    }

    /**
     * The solution file was deleted. Visual Studio's way: a file replaced on disk (deleted and created again at once) reloads the
     * solution; only one that stays gone for `FILE_GONE_MS` closes it.
     */
    private handleSolutionFileDeleted(): void {
        if (this._disposed || this._goneTimer) {
            return;
        }
        log.debug(`Solution file deleted, waiting ${FILE_GONE_MS} ms for it to come back`);
        this._goneTimer = setTimeout(() => {
            this._goneTimer = undefined;
            if (this._disposed) {
                return;
            }
            if (fs.existsSync(this._solutionPath)) {
                // Back without an event for it (the watcher can drop one)
                void this.reload();
                return;
            }
            log.info(`${path.basename(this._solutionPath)} was deleted, closing the solution`);
            this._closeEmitter.fire();
            this.dispose();
        }, FILE_GONE_MS);
    }

    private cancelGoneTimer(): void {
        if (this._goneTimer) {
            clearTimeout(this._goneTimer);
            this._goneTimer = undefined;
        }
    }

    private async parseSolutionFile(): Promise<void> {
        try {
            const { text, file } = await this.readSolutionFile();
            this.applySolutionFile(text, file);
        } catch (error) {
            log.error('Error parsing solution file:', error);
            throw error;
        }
    }

    private async readSolutionFile(): Promise<{ text: string; file: SolutionFile }> {
        const text = await this._handler.read();
        return { text, file: await this._handler.parse(text) };
    }

    private applySolutionFile(solutionContent: string, solutionFile: SolutionFile): void {
        this._solutionFile = solutionFile;
        this._solutionText = solutionContent;
        this._configurationModel = undefined;

        // Build file tree for solution folders and solution items
        this.buildSolutionFileTree();

        log.debug(`Parsed solution with ${solutionFile.projects.length} projects`);
        this._parseEmitter.fire();
    }

    private buildSolutionFileTree(): void {
        if (!this._solutionFile) return;

        this._fileTree = {};

        // Build tree structure from solution folders
        for (const project of this._solutionFile.projects) {
            if (SolutionFileParser.isSolutionFolder(project)) {
                const solutionItems = SolutionFileParser.getSolutionItems(project);
                if (solutionItems.length > 0) {
                    this._fileTree[project.guid] = {
                        name: project.name,
                        type: 'solutionFolder',
                        files: solutionItems.map(item => ({
                            name: path.basename(item),
                            path: path.resolve(path.dirname(this._solutionPath), item),
                            relativePath: item
                        }))
                    };
                }
            }
        }
    }

    /**
     * Creates the projects of the parsed solution file. `keepExisting`: after the solution file changed on disk (git pull,
     * `dotnet sln add` in a terminal) only the projects that were added or removed (or renamed) are created or disposed;
     * the others keep their items, watchers and expansion state.
     */
    private async initializeProjects(keepExisting = false): Promise<void> {
        if (!this._solutionFile) return;

        const wanted = new Map<string, string>();
        for (const solutionProject of this._solutionFile.projects) {
            if (SolutionFileParser.isProject(solutionProject)) {
                wanted.set(path.resolve(path.dirname(this._solutionPath), solutionProject.path), solutionProject.name);
            }
        }
        for (const [projectPath, project] of [...this._projects]) {
            if (keepExisting && wanted.get(projectPath) === project.name) {
                continue;
            }
            this.disposeProject(projectPath, project);
            this._projects.delete(projectPath);
        }

        // Initialize new projects and wait for them to be ready
        const projectPromises: Promise<void>[] = [];

        for (const solutionProject of this._solutionFile.projects) {
            if (SolutionFileParser.isProject(solutionProject)) {
                const absolutePath = path.resolve(path.dirname(this._solutionPath), solutionProject.path);
                if (this._projects.has(absolutePath)) {
                    continue; // kept
                }

                try {
                    const project = new Project(absolutePath, solutionProject, () => UnloadedProjects.isUnloaded(this._solutionPath, absolutePath),
                        () => [...this._projects.keys()], () => this.getActiveFramework());

                    // Subscribe to project changes
                    this._projectSubscriptions.set(absolutePath, [
                        project.onDidChange(() => {
                            log.debug(`Project ${project.name} changed, forwarding to solution`);
                            this._changeEmitter.fire(); // Forward to solution listeners
                        }),
                        project.onDidChangeFrameworks(() => this._projectFrameworksEmitter.fire(absolutePath)),
                    ]);

                    this._projects.set(absolutePath, project);

                    // Wait for project initialization
                    const projectInitPromise = this.waitForProjectInitialization(project, solutionProject.name);
                    projectPromises.push(projectInitPromise);
                } catch (error) {
                    log.error(`Failed to initialize project ${solutionProject.name}:`, error);
                }
            }
        }

        // Wait for all projects to initialize
        await Promise.all(projectPromises);
        log.debug(`All ${projectPromises.length} projects initialized`);
        // The unloaded projects and an open filter's session follow the solution's projects
        UnloadedProjects.syncProjects(this._solutionPath, [...this._projects.keys()], this._isInitialized);
    }

    /**
     * Waits for a project to finish initializing
     */
    private async waitForProjectInitialization(project: Project, projectName: string): Promise<void> {
        let retries = 0;
        while (!project.isInitialized && retries < 50) { // Wait up to 5 seconds
            await new Promise(resolve => setTimeout(resolve, 100));
            retries++;
        }

        if (project.isInitialized) {
            log.debug(`Project ${projectName} initialized successfully`);
        } else {
            log.warn(`Project ${projectName} initialization timed out`);
        }
    }

    /** The length of `dir` when `target` is `dir` or inside it (compared whole path segments, case-insensitive where the file system is), else undefined */
    private static containedIn(target: string, dir: string): number | undefined {
        const targetKey = pathKey(path.normalize(target));
        const dirKey = pathKey(path.normalize(dir)).replace(/[\\/]+$/, '');
        if (targetKey === dirKey) {
            return dirKey.length;
        }
        return targetKey.startsWith(dirKey) && /[\\/]/.test(targetKey.charAt(dirKey.length)) ? dirKey.length : undefined;
    }

    /**
     * Gets a project by its file path
     */
    getProject(projectPath: string): Project | undefined {
        log.debug(`getProject called with: ${projectPath}`);
        log.debug(`Available project paths:`, Array.from(this._projects.keys()));

        const project = this._projects.get(projectPath);
        if (!project) {
            // Try to find by matching project file name instead of full path
            for (const [storedPath, proj] of this._projects) {
                if (storedPath === projectPath || proj.projectPath === projectPath) {
                    log.debug(`Found project by alternate matching: ${proj.name}`);
                    return proj;
                }
            }

            // A folder or file inside a project's folder: the innermost project folder that contains it. The name
            // alone is not enough: the folder of "Foo.Tests" starts with the folder of "Foo" without being inside it
            let best: { project: Project; length: number } | undefined;
            for (const [storedPath, proj] of this._projects) {
                for (const dir of new Set([path.dirname(storedPath), path.dirname(proj.projectPath)])) {
                    const length = Solution.containedIn(projectPath, dir);
                    if (length !== undefined && (!best || length > best.length)) {
                        best = { project: proj, length };
                    }
                }
            }
            if (best) {
                log.debug(`Found project by parent matching: ${best.project.name}`);
                return best.project;
            }
            log.debug(`No project found for path: ${projectPath}`);
        } else {
            log.debug(`Found project: ${project.name}`);
        }

        return project;
    }

    /**
     * Gets all .NET projects (excluding solution folders)
     */
    getDotNetProjects(): Project[] {
        return Array.from(this._projects.values());
    }

    /**
     * Gets solution folders from the solution file
     */
    getSolutionFolders(): SolutionProject[] {
        if (!this._solutionFile) return [];
        return this._solutionFile.projects.filter(p => SolutionFileParser.isSolutionFolder(p));
    }

    /**
     * Gets solution items for a solution folder
     */
    getSolutionItems(project: SolutionProject): string[] {
        return SolutionFileParser.getSolutionItems(project);
    }

    /**
     * Checks if a project is a solution folder
     */
    isSolutionFolder(project: SolutionProject): boolean {
        return SolutionFileParser.isSolutionFolder(project);
    }

    /**
     * Checks if a project is a .NET project
     */
    isDotNetProject(project: SolutionProject): boolean {
        return SolutionFileParser.isDotNetProject(project);
    }

    private get isSlnx(): boolean {
        return this._handler.fileType === '.slnx';
    }

    /**
     * Applies a text edit to the .slnx file and re-parses it
     */
    private async editSlnx(edit: (content: string) => string): Promise<void> {
        await this.editSolutionText(edit);
    }

    /**
     * Reads the solution file's text, writes what `edit` returns and re-parses it, so the model is fresh on return
     */
    async editSolutionText(edit: (content: string, type: 'sln' | 'slnx') => string): Promise<void> {
        await this.ensureSaved();
        await this.queueEdit(async () => {
            const content = await this._handler.read();
            await this._handler.write(edit(content, this.isSlnx ? 'slnx' : 'sln'));
            await this.parseSolutionFile();
        });
    }

    private _editQueue: Promise<unknown> = Promise.resolve();

    /** Runs the edit after the ones before it have finished: two quick edits must not read the same text and lose one */
    private queueEdit<T>(operation: () => Promise<T>): Promise<T> {
        const result = this._editQueue.then(operation, operation);
        this._editQueue = result.catch(() => undefined);
        return result;
    }

    /**
     * The solution file's projects (not solution folders), as the configuration code identifies them
     */
    get configurationProjects(): Array<{ path: string; guid: string }> {
        return configurationProjectsOf(this._solutionFile);
    }

    /**
     * The solution's configurations, platforms and project mappings, read from the text of the last parse
     */
    get configurationModel(): ConfigurationModel {
        this._configurationModel ??= readConfigurationModel(this.isSlnx ? 'slnx' : 'sln', this._solutionText, this.configurationProjects);
        return this._configurationModel;
    }

    /** Reads the .sln, applies a line edit, writes it with the file's line endings and re-parses */
    private async editSlnLines(edit: (lines: string[]) => string[]): Promise<void> {
        await this.ensureSaved();
        await this.queueEdit(async () => {
            const content = await this._handler.read();
            await this._handler.write(edit(content.split(/\r?\n/)).join(eolOf(content)));
            await this.parseSolutionFile();
        });
    }

    /**
     * Adds a project to the solution file, at the root or into a solution folder (`Libs/Inner`).
     * Like Visual Studio, a project added at the root stays there; `dotnet sln add` alone would
     * create solution folders mirroring the project's directories.
     */
    async addProject(projectPath: string, solutionFolderPath?: string): Promise<void> {
        log.debug(`Adding project to solution: ${projectPath}${solutionFolderPath ? ` (folder ${solutionFolderPath})` : ''}`);
        await this.ensureSaved();

        try {
            const solutionDir = path.dirname(this._solutionPath);
            if (this.hasProjectFile(projectPath)) {
                throw new Error(t('{0} is already in the solution.', path.basename(projectPath)));
            }
            if (dotnetSlnAddHandles(projectPath)) {
                try {
                    await keepSolutionTextStyle(this._solutionPath, () => dotnetSlnAdd(this._solutionPath, [path.relative(solutionDir, projectPath)],
                        solutionFolderPath ? ['--solution-folder', solutionFolderPath] : ['--in-root'], solutionDir));
                } catch (error) {
                    // A .NET project it refuses is refused; another type may still be written by us below
                    if (projectFileKind(projectPath) === 'dotnet') {
                        throw error;
                    }
                    log.warn(`dotnet sln add failed for ${projectPath}, writing the entry:`, error);
                }
                await this.parseSolutionFile();
            }
            // A type dotnet sln add does not handle (it throws, or skips it with exit code 0): the entry Visual Studio writes
            if (projectFileKind(projectPath) !== 'dotnet' && !this.hasProjectFile(projectPath)) {
                await this.writeProjectEntry(projectPath, solutionFolderPath);
            }

            log.debug(`Successfully added project to solution: ${projectPath}`);

            // Re-parse the solution file and re-initialize projects
            await this.parseSolutionFile();
            await this.initializeProjects();

        } catch (error) {
            log.error(`Error adding project to solution:`, error);
            throw error;
        }
    }

    /** Whether the solution file has this project */
    private hasProjectFile(projectPath: string): boolean {
        const solutionDir = path.dirname(this._solutionPath);
        const key = pathKey(path.resolve(projectPath));
        return (this._solutionFile?.projects ?? []).some(project => SolutionFileParser.isProject(project)
            && pathKey(path.resolve(solutionDir, project.path)) === key);
    }

    /**
     * Writes a project's solution entry as Visual Studio does, for the types `dotnet sln add` cannot add: its type GUID by
     * extension, the project's own `ProjectGuid` (a new one when it has none), no configuration mappings (a shared project
     * has none; another type gets them in the Configuration Manager).
     */
    private async writeProjectEntry(projectPath: string, solutionFolderPath?: string): Promise<void> {
        const solutionDir = path.dirname(this._solutionPath);
        const relativePath = path.relative(solutionDir, projectPath).split(path.sep).join('/');
        const segments = solutionFolderPath ? solutionFolderPath.split(/[\\/]/).filter(Boolean) : [];
        if (this.isSlnx) {
            await this.editSlnx(content => SolutionXFileEditor.addProject(content, segments, relativePath, slnxProjectType(projectPath)));
            return;
        }
        const parentGuid = solutionFolderPath
            ? this.getSolutionFolders().find(folder => this.getSolutionFolderPath(folder.guid) === segments.join('/'))?.guid
            : undefined;
        if (solutionFolderPath && !parentGuid) {
            throw new Error(t('Solution folder \'{0}\' not found.', solutionFolderPath));
        }
        const xml = await fs.promises.readFile(projectPath, 'utf8').catch(() => '');
        const ownGuid = /<ProjectGuid>\s*\{?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}?\s*<\/ProjectGuid>/i.exec(xml)?.[1];
        // A copied project keeps the GUID of its original: that one is taken, it gets a new one
        const taken = (guid: string) => (this._solutionFile?.projects ?? []).some(project => project.guid.toUpperCase() === guid);
        const own = ownGuid && `{${ownGuid.toUpperCase()}}`;
        const guid = own && !taken(own) ? own : `{${crypto.randomUUID().toUpperCase()}}`;
        await this.editSlnLines(lines => SolutionFileEditor.addProjectEntry(lines, {
            typeGuid: slnProjectTypeGuid(projectPath),
            name: path.basename(projectPath, path.extname(projectPath)),
            relativePath,
            guid,
        }, parentGuid));
    }

    /**
     * Renames a project file (not its folder) like Visual Studio: the solution entry keeps its GUID and
     * solution folder, and the other projects' references follow. Returns the new project file.
     */
    async renameProject(projectPath: string, newName: string): Promise<string> {
        const name = newName.trim();
        if (!name || /[\\/:*?"<>|]/.test(name)) {
            throw new Error(t('Invalid project name "{0}"', newName));
        }
        const newPath = path.join(path.dirname(projectPath), name + path.extname(projectPath));
        if (newPath === projectPath) {
            return projectPath;
        }
        if (fs.existsSync(newPath) && newPath.toLowerCase() !== projectPath.toLowerCase()) {
            throw new Error(t('{0} already exists', path.basename(newPath)));
        }
        const solutionDir = path.dirname(this._solutionPath);
        const relative = (file: string) => path.relative(solutionDir, file).split(path.sep).join('/');

        await this.ensureSaved();
        await fs.promises.rename(projectPath, newPath);
        // All or nothing: a solution file or project that cannot be written (read-only, locked by Visual Studio on Windows) puts back
        // the file name and the text of every file written so far
        let solutionBefore: string | undefined;
        const projectsBefore: Array<{ file: string; text: string }> = [];
        try {
            await this.queueEdit(async () => {
                const content = await this._handler.read();
                await this._handler.write(this.isSlnx
                    ? renameProjectInSlnx(content, relative(projectPath), relative(newPath))
                    : renameProjectInSln(content, relative(projectPath), relative(newPath), name));
                solutionBefore = content;
            });

            for (const project of this.getDotNetProjects()) {
                if (project.projectPath === projectPath || !fs.existsSync(project.projectPath)) {
                    continue;
                }
                const xml = await fs.promises.readFile(project.projectPath, 'utf8');
                const updated = retargetProjectReferences(xml, path.dirname(project.projectPath), projectPath, newPath);
                if (updated !== xml) {
                    await fs.promises.writeFile(project.projectPath, updated, 'utf8');
                    projectsBefore.push({ file: project.projectPath, text: xml });
                }
            }
        } catch (error) {
            log.warn(`Renaming ${projectPath} failed, putting it back:`, error);
            const undo = (what: string, step: () => Promise<unknown>) => step().catch(undoError => log.error(`Could not put back ${what}:`, undoError));
            for (const { file, text } of projectsBefore.reverse()) {
                await undo(file, () => fs.promises.writeFile(file, text, 'utf8'));
            }
            const before = solutionBefore;
            if (before !== undefined) {
                await undo(this._solutionPath, () => this.queueEdit(() => this._handler.write(before)));
            }
            await undo(projectPath, () => fs.promises.rename(newPath, projectPath));
            throw error;
        }

        log.debug(`Renamed project ${projectPath} to ${newPath}`);
        await this.parseSolutionFile();
        await this.initializeProjects();
        return newPath;
    }

    /**
     * Removes a project from the solution file with a text edit, as Visual Studio does: solution folders stay, also one
     * the project leaves empty (`dotnet sln remove` drops every empty solution folder of the file, #130), and the rest
     * of the file keeps its text.
     */
    async removeProject(projectPath: string): Promise<void> {
        log.debug(`Removing project from solution: ${projectPath}`);
        await this.ensureSaved();

        try {
            const solutionDir = path.dirname(this._solutionPath);
            const key = pathKey(path.resolve(projectPath));
            const entry = (this._solutionFile?.projects ?? []).find(project => !SolutionFileParser.isSolutionFolder(project)
                && pathKey(path.resolve(solutionDir, project.path)) === key);
            if (!entry) {
                throw new Error(t('{0} is not in the solution', path.basename(projectPath)));
            }
            if (this.isSlnx) {
                await this.editSlnx(content => SolutionXFileEditor.removeProject(content, entry.path));
            } else {
                await this.editSlnLines(lines => SolutionFileEditor.removeProject(lines, entry.guid));
            }

            log.debug(`Successfully removed project from solution: ${projectPath}`);

            // Re-parse the solution file and re-initialize projects
            await this.parseSolutionFile();
            await this.initializeProjects();

        } catch (error) {
            log.error(`Error removing project from solution:`, error);
            throw error;
        }
    }

    /**
     * Forces a refresh of the solution (re-parse and re-initialize projects)
     */
    // Solution folders and items: the edits are in SolutionFolderEditor
    addSolutionFolder(...args: Parameters<SolutionFolderEditor['addSolutionFolder']>): ReturnType<SolutionFolderEditor['addSolutionFolder']> {
        return this._folders.addSolutionFolder(...args);
    }

    findSolutionFolderGuid(...args: Parameters<SolutionFolderEditor['findSolutionFolderGuid']>): ReturnType<SolutionFolderEditor['findSolutionFolderGuid']> {
        return this._folders.findSolutionFolderGuid(...args);
    }

    /** The projects that leave the solution with this solution folder (its subfolders included) */
    projectCountInSolutionFolder(folderGuid: string): number {
        return this._folders.projectCountIn(folderGuid);
    }

    removeSolutionFolder(...args: Parameters<SolutionFolderEditor['removeSolutionFolder']>): ReturnType<SolutionFolderEditor['removeSolutionFolder']> {
        return this._folders.removeSolutionFolder(...args);
    }

    renameSolutionFolder(...args: Parameters<SolutionFolderEditor['renameSolutionFolder']>): ReturnType<SolutionFolderEditor['renameSolutionFolder']> {
        return this._folders.renameSolutionFolder(...args);
    }

    addSolutionItem(...args: Parameters<SolutionFolderEditor['addSolutionItem']>): ReturnType<SolutionFolderEditor['addSolutionItem']> {
        return this._folders.addSolutionItem(...args);
    }

    removeSolutionItem(...args: Parameters<SolutionFolderEditor['removeSolutionItem']>): ReturnType<SolutionFolderEditor['removeSolutionItem']> {
        return this._folders.removeSolutionItem(...args);
    }

    moveToSolutionFolder(...args: Parameters<SolutionFolderEditor['moveToSolutionFolder']>): ReturnType<SolutionFolderEditor['moveToSolutionFolder']> {
        return this._folders.moveToSolutionFolder(...args);
    }

    getSolutionFolderPath(...args: Parameters<SolutionFolderEditor['getSolutionFolderPath']>): ReturnType<SolutionFolderEditor['getSolutionFolderPath']> {
        return this._folders.getSolutionFolderPath(...args);
    }

    async refresh(): Promise<void> {
        log.debug('Forcing refresh...');
        await this.parseSolutionFile();
        await this.initializeProjects();
    }

    dispose(): void {
        if (this._disposed) {
            return;
        }
        this._disposed = true;
        log.debug(`Disposing solution: ${path.basename(this._solutionPath)}`);
        this.cancelGoneTimer();
        this.cancelIncompleteTimer();

        // Dispose debounce manager
        this._launchJsonDebouncer.dispose();

        // Dispose all projects
        for (const [projectPath, project] of this._projects) {
            this.disposeProject(projectPath, project);
        }
        this._projects.clear();

        // Dispose event emitter
        this._changeEmitter.dispose();
        this._parseEmitter.dispose();
        this._projectFrameworksEmitter.dispose();
        this._retargetEmitter.dispose();
        this._closeEmitter.dispose();

        // Dispose file watcher and other disposables
        disposeAll(this._fileWatch);
        disposeAll(this._disposables);

        this._isInitialized = false;
    }

    /**
     * Sets the startup project for the solution
     */
    /** The solution file's entry for a project, by its absolute path or its path relative to the solution (Set as Startup Project) */
    findSolutionProject(projectPath: string): SolutionProject | undefined {
        // Normalize the path for comparison (handle both absolute and relative paths)
        const solutionDir = path.dirname(this._solutionPath);
        const normalizedProjectPath = (path.isAbsolute(projectPath) ? path.relative(solutionDir, projectPath) : projectPath).replace(/\\/g, '/');
        // Normalize solution file path for comparison (handle different path separators)
        return this._solutionFile?.projects.find(p => p.path.replace(/\\/g, '/') === normalizedProjectPath);
    }

    /**
     * Gets the current startup project from cache, refreshing if needed
     */
    getStartupProject(): string | null {
        log.debug(`getStartupProject() called, cached value: ${this._cachedStartupProject}`);

        // Check if we need to refresh the cache synchronously
        const freshStartupProject = this._startupReader.project();
        if (freshStartupProject !== this._cachedStartupProject) {
            log.debug(`Cache is stale (${this._cachedStartupProject} vs ${freshStartupProject}), updating...`);
            this._cachedStartupProject = freshStartupProject;
        }

        log.debug(`getStartupProject() returning: ${this._cachedStartupProject}`);
        return this._cachedStartupProject;
    }

    /**
     * Gets the current active framework from cache
     */
    getActiveFramework(): string | null {
        // The solution-wide choice of Select Framework; else the framework of the Startup configuration
        return FrameworkChoice.get(this._solutionPath) ?? this._cachedFramework;
    }

    /**
     * Forces a refresh of all project file trees
     */
    async forceRefreshAllProjects(): Promise<void> {
        log.debug('Forcing refresh of all project file trees');

        const refreshPromises: Promise<void>[] = [];
        for (const project of this._projects.values()) {
            refreshPromises.push(project.refresh());
        }

        await Promise.all(refreshPromises);
        log.debug('All project file trees refreshed');
    }
}

/** Disposes each and empties the list (it can be filled again) */
function disposeAll(disposables: vscode.Disposable[]): void {
    for (const disposable of disposables.splice(0)) {
        disposable.dispose();
    }
}
