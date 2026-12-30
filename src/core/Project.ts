import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ProjectFileParser } from '../parsers/projectFileParser';
import { entityFrameworkInAssets, isExecutableProject, isWebProject, usesEntityFramework, usesEntityFramework6, projectFileKind, ProjectFileKind, RestoredEntityFramework } from '../parsers/projectKind';
import { parseTargetFrameworks } from '../parsers/targetFrameworks';
import { projectTextWithBuildProps } from '../parsers/buildProps';
import { firstContributed, ProjectFileText, ProjectMarks, projectContributors } from './projectContributors';
import { SolutionProject } from '../types/solution';
import { shouldSkipDirectory, isExcluded, HARD_SKIP_DIRECTORIES } from '../core/constants';
import { FileNestingService, NestedFile } from '../services/solution/fileNesting';
import { Settings } from '../services/shared/settings';
import { NodeId, NodeIdService } from '../services/solution/nodeIdService';
import { logger } from './logger';
import { t } from './i18n';
import { FILE_GONE_MS } from './fileGone';
import { ProjectChild } from '../types';
import { dependencyCategories, dependencyNodes, ProjectDependency } from './dependencyNodes';
export { dependencyLabel } from './dependencyNodes';
export type { ProjectDependency } from './dependencyNodes';
import { ProjectItemsService } from '../services/project/items/projectItemsService';
import { layoutFolder, ItemState, BUILD_OUTPUT_FOLDERS } from '../services/project/items/folderLayout';
import { ShowAllFiles } from '../services/solution/showAllFiles';
import { holdsProject, inNestedProject } from '../services/project/items/projectItemEdits';
import { ProjectItems, pathKey } from '../services/project/items/projectItems';
import { declaredItems } from '../services/project/items/declaredItems';
import { inCompileOrder, isFsharpProject, moveAvailability, orderByCompile } from '../services/project/items/fsharpOrder';
import { changedSince, isUserFile, unlistedEntries } from '../services/project/items/unseenFiles';
import { INCLUDED_ITEM, EXCLUDED_ITEM, LINKED_ITEM, MISSING_ITEM } from './contextMenus';
import { OwnWrites } from '../services/shared/ownWrites';
import { globLiteral } from '../services/shared/globLiteral';
import { referencedProjectPaths } from '../services/solution/projectDependencies';

export interface ProjectFileNode {
    name: string;
    path: string;
    type: 'file' | 'folder';
    children?: ProjectFileNode[];
    isLoaded?: boolean; // Track if children have been loaded
    hasChildren?: boolean; // Indicates if the node has children that can be loaded
    itemState?: ItemState; // What the project's items say about it (undefined while unknown)
}

const log = logger('Project');
const REEVALUATE_AFTER_CREATE_MS = 300;

/** A folder entry as a file or folder: a symbolic link (a junction on Windows) as what it points to, undefined when it points nowhere */
async function entryKind(folder: string, entry: fs.Dirent): Promise<'file' | 'directory' | undefined> {
    if (entry.isFile()) {
        return 'file';
    }
    if (entry.isDirectory()) {
        return 'directory';
    }
    if (!entry.isSymbolicLink()) {
        return undefined;
    }
    const target = await fs.promises.stat(path.join(folder, entry.name)).catch(() => undefined);
    return target?.isFile() ? 'file' : target?.isDirectory() ? 'directory' : undefined;
}

/** Folders Visual Studio shows first at a project's root, in this order, right after Dependencies */
const PINNED_ROOT_FOLDERS: readonly string[] = ['Properties', 'wwwroot'];

export class Project {
    private _disposables: vscode.Disposable[] = [];
    private _fileWatcher?: vscode.FileSystemWatcher;
    private _fileTree?: ProjectFileNode;
    private _dependencies: ProjectDependency[] = [];
    private _frameworks: string[] = [];
    private _isExecutable = false;
    private _usesEntityFramework = false;
    private _usesEntityFramework6 = false;
    /** The Entity Framework its last restore resolved (`obj/project.assets.json`), also through other packages (#206); read again on a restore */
    private _restoredEntityFramework: RestoredEntityFramework = {};
    /** Counts the reads of project.assets.json: an older read that ends late is dropped */
    private _assetsReads = 0;
    private _isWebProject = false;
    /** What the features read from the project file (core/projectContributors.ts): test project, Aspire orchestration */
    private _marks: ProjectMarks = {};
    /** Counts the parses: a feature's late answer for an older one is dropped */
    private _parses = 0;
    private _isSdkStyle = false;
    private _changeEmitter = new vscode.EventEmitter<void>();
    private _isInitialized = false;
    /** Disposed: what was still running (initialization, an evaluation, a timer, a late watcher event) does nothing more */
    private _disposed = false;
    private _collapsedState: Map<string, boolean> = new Map(); // Track expanded/collapsed state
    /** Lazy folder watchers, per folder: the watcher and its three listeners, released together */
    private _folderWatchers: Map<string, vscode.Disposable[]> = new Map();
    private _reevaluateTimer?: ReturnType<typeof setTimeout>; // New files: evaluate once a burst is over
    /**
     * The burst the timer evaluates for: the new files that asked for it, and whether anything else did (a deletion of a listed file, a
     * project edit). A burst of new files only, all gone again when it ends (an editor's temporary file of a safe save), evaluates nothing.
     */
    private _burst: { appeared: Set<string>; other: boolean } = { appeared: new Set(), other: false };
    private _retryTimer?: ReturnType<typeof setTimeout>; // A failed evaluation: try again after its delay
    private _goneTimer?: ReturnType<typeof setTimeout>; // The project file was deleted: waits for it to come back (a replaced file)
    private _evaluatedProjectFile?: string; // Stamp of the project file the last evaluation was asked for
    private _reevaluatedFor = new Set<string>(); // Unlisted entries (path and change time) and listed files gone (path and list version) that asked for an evaluation
    private _wasUnloaded: boolean; // Unloaded when the unloaded projects last changed: Reload reads the project again

    public readonly onDidChange = this._changeEmitter.event;

    private _frameworksEmitter = new vscode.EventEmitter<void>();
    /** Fires when the project file was read again and lists other target frameworks (`TargetFramework(s)` edited) */
    public readonly onDidChangeFrameworks = this._frameworksEmitter.event;

    /**
     * @param _isUnloaded whether the user unloaded the project: then MSBuild does not evaluate it
     * @param _solutionProjects the project files of the solution: a folder holding one of them is not offered Exclude
     * @param _activeFramework the solution's active framework (Select Framework's pick, else the Startup configuration's); none
     * given: the project is in no solution and a multi-targeted one shows what MSBuild evaluated
     */
    constructor(
        private _projectPath: string,
        private _solutionProject: SolutionProject,
        private readonly _isUnloaded: () => boolean = () => false,
        private readonly _solutionProjects: () => readonly string[] = () => [],
        private readonly _activeFramework?: () => string | null
    ) {
        this._wasUnloaded = this._isUnloaded();
        this.ready = this.initialize().catch(error => log.error(`Failed to initialize project ${this.name}:`, error));
    }

    /**
     * Settles when the project's initialization ended: it is initialized then, unless it failed (logged; the tree shows it as it
     * could read it) or the project was disposed meanwhile. Never rejects.
     */
    readonly ready: Promise<void>;

    get projectPath(): string {
        return this._projectPath;
    }

    get solutionProject(): SolutionProject {
        return this._solutionProject;
    }

    get name(): string {
        return this._solutionProject.name || path.basename(this._projectPath, path.extname(this._projectPath));
    }

    /** The references; packages as MSBuild evaluated them once it has (Central Package Management versions, global packages) */
    get dependencies(): ProjectDependency[] {
        return firstContributed(contributor => contributor.evaluatedDependencies?.(this._projectPath, this._dependencies)) ?? [...this._dependencies];
    }

    /** The project files it references (`ProjectReference`), absolute, as last read from the project file */
    get projectReferences(): string[] {
        return referencedProjectPaths(this._projectPath, this._dependencies);
    }

    /**
     * Whether the project can be started, i.e. can be the startup project. A test project cannot, also when it is an
     * Exe (xUnit v3 and Microsoft.Testing.Platform projects are, without Microsoft.NET.Test.Sdk to tell them apart)
     */
    get isExecutable(): boolean {
        return this._isExecutable && !this.isTestProject;
    }

    /** Whether the project references Entity Framework Core (it gets the Entity Framework menu: migrations) */
    get usesEntityFramework(): boolean {
        return this._usesEntityFramework || !!this._restoredEntityFramework.core;
    }

    /** Whether the project references Entity Framework 6 (the `EntityFramework` package): migrations with ef6 */
    get usesEntityFramework6(): boolean {
        return this._usesEntityFramework6 || !!this._restoredEntityFramework.ef6;
    }

    /** Whether the project is a web or worker app that can get Add > .NET Aspire Orchestrator Support (not an AppHost or ServiceDefaults) */
    get canAddAspireOrchestration(): boolean {
        return !!this._marks.canAddAspireOrchestration;
    }

    /** Whether the project uses the web SDK (its icon in the tree, as in Visual Studio) */
    get isWebProject(): boolean {
        return this._isWebProject;
    }

    /**
     * What the project file is: a .NET project (C#, Visual Basic, F#), a JavaScript project (`.esproj`), a SQL database project (`.sqlproj`)
     * or another MSBuild project. Only .NET projects have Dependencies, NuGet, references, Properties and run.
     */
    get kind(): ProjectFileKind {
        return projectFileKind(this._projectPath) ?? 'msbuild';
    }

    /** Whether MSBuild could not evaluate the project (Visual Studio's targets on Linux, a missing SDK): the tree shows its folder's files */
    get filesFromDisk(): boolean {
        return !this._isUnloaded() && ProjectItemsService.instance.failed(this._projectPath);
    }

    /** Neither started nor a test project: what Pack makes a NuGet package of */
    /** Whether the project builds an executable (OutputType Exe or WinExe, the web SDK...), test projects included (an MTP test project is one) */
    get hasExecutableOutput(): boolean {
        return this._isExecutable;
    }

    get isLibrary(): boolean {
        return !this._isExecutable && !this.isTestProject;
    }

    /** Whether the project references a test framework (it gets Run Tests / Debug Tests) */
    get isTestProject(): boolean {
        return !!this._marks.isTestProject;
    }

    get frameworks(): string[] {
        return this._frameworks;
    }

    get fileTree(): ProjectFileNode | undefined {
        return this._fileTree;
    }

    get isInitialized(): boolean {
        return this._isInitialized;
    }

    private async initialize(): Promise<void> {
        // Set up file watcher for the project folder
        this.setupFileWatcher();

        // Parse project file to get dependencies and frameworks
        await this.parseProjectFile();
        // What the last restore resolved (then on each restore: the watcher of project.assets.json)
        await this.readRestoredPackages();

        // Initialize root file tree structure (but don't load all files yet)
        await this.initializeFileTree();

        if (this._disposed) {
            return;
        }
        this._isInitialized = true;
        void this.evaluateItems();
        log.debug(`Initialized project: ${this.name}`);
    }

    private setupFileWatcher(): void {
        const projectDir = path.dirname(this._projectPath);

        // Watch only the project file itself, not the entire directory
        // Folder-specific watchers will be created lazily when folders are expanded
        this._fileWatcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(projectDir, globLiteral(path.basename(this._projectPath)))
        );

        this._fileWatcher.onDidCreate(this.handleFileCreated, this, this._disposables);
        this._fileWatcher.onDidChange(this.handleFileChanged, this, this._disposables);
        this._fileWatcher.onDidDelete(this.handleFileDeleted, this, this._disposables);

        this._disposables.push(this._fileWatcher);

        // A restore (re)writes project.assets.json: Entity Framework that another package brings in shows up then (#206)
        const assets = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(projectDir, 'obj/project.assets.json'));
        // Returns the read (VS Code ignores it) so that whoever fires the event can wait for it
        const restored = () => this.restoreChanged();
        assets.onDidCreate(restored, this, this._disposables);
        assets.onDidChange(restored, this, this._disposables);
        assets.onDidDelete(restored, this, this._disposables);
        this._disposables.push(assets);
    }

    /** project.assets.json was written or deleted: the tree is told when that changed whether the project uses Entity Framework */
    private async restoreChanged(): Promise<void> {
        const before = [this.usesEntityFramework, this.usesEntityFramework6].join();
        if (await this.readRestoredPackages() && !this._disposed && before !== [this.usesEntityFramework, this.usesEntityFramework6].join()) {
            this._changeEmitter.fire();
        }
    }

    /**
     * Reads which Entity Framework the last restore resolved (`obj/project.assets.json`, where every feature reads it); none before
     * the first restore. False when a later read overtook this one (or the project was disposed): its answer is dropped.
     */
    private async readRestoredPackages(): Promise<boolean> {
        const read = ++this._assetsReads;
        let found: RestoredEntityFramework = {};
        try {
            const text = await fs.promises.readFile(path.join(path.dirname(this._projectPath), 'obj', 'project.assets.json'), 'utf8');
            // Most projects have no Entity Framework: their (large) file is not parsed
            if (/"(?:EntityFramework|Microsoft\.EntityFrameworkCore)\//i.test(text)) {
                found = entityFrameworkInAssets(text) ?? {};
            }
        } catch {
            // Not restored (yet), or the obj folder was deleted
        }
        if (read !== this._assetsReads || this._disposed) {
            return false;
        }
        this._restoredEntityFramework = found;
        return true;
    }

    private async handleFileCreated(uri: vscode.Uri): Promise<void> {
        if (this._disposed) {
            return;
        }
        const filePath = uri.fsPath;
        const fileName = path.basename(filePath);

        // Skip excluded files (build artifacts, temp files, etc.)
        if (isExcluded(filePath, path.dirname(this._projectPath))) {
            return;
        }

        log.debug(`File created: ${fileName}`);

        if (fileName === path.basename(this._projectPath)) {
            // Project file itself changed (also: back after a deletion, a replaced file)
            this.cancelGoneTimer();
            await this.parseProjectFile();
            if (this._disposed) {
                return;
            }
            this._changeEmitter.fire(); // Simple event - just notify change
            await this.reevaluateItemsIfProjectFileChanged();
        } else {
            // Other file created: one the cached item list already includes (a checkout recreating it) needs no
            // MSBuild, nor does a .user file (the SDK leaves them out: it shows with Show All Files); an unknown one shows as
            // excluded until evaluated again, once per burst of new files, and not at all when it is gone by then (#229)
            if (!ProjectItemsService.instance.get(this._projectPath)?.isIncluded(filePath) && !isUserFile(filePath)) {
                this.scheduleReevaluation([filePath]);
            }
            await this.handleFileSystemChange(filePath, 'created');
        }
    }

    private async handleFileChanged(uri: vscode.Uri): Promise<void> {
        if (this._disposed) {
            return;
        }
        const filePath = uri.fsPath;
        const fileName = path.basename(filePath);

        // Skip excluded files (build artifacts, temp files, etc.)
        if (isExcluded(filePath, path.dirname(this._projectPath))) {
            return;
        }

        if (fileName === path.basename(this._projectPath)) {
            log.debug(`Project file changed: ${fileName}`);
            if (!fs.existsSync(this._projectPath)) {
                // Gone again by now: its deletion's event comes next
                this.projectFileDeleted();
                return;
            }
            this.cancelGoneTimer();
            await this.parseProjectFile();
            if (this._disposed) {
                return;
            }
            this._changeEmitter.fire(); // Simple event - just notify change
            await this.reevaluateItemsIfProjectFileChanged();
        }
        // For other file changes, we don't need to do anything unless we want to show modification indicators
    }

    private async handleFileDeleted(uri: vscode.Uri): Promise<void> {
        if (this._disposed) {
            return;
        }
        const filePath = uri.fsPath;

        // Skip excluded files (build artifacts, temp files, etc.)
        if (isExcluded(filePath, path.dirname(this._projectPath))) {
            return;
        }

        log.debug(`File deleted: ${path.basename(filePath)}`);

        if (filePath === this._projectPath) {
            this.projectFileDeleted();
        } else {
            // A file of the item list: a wildcard's leaves the project, an item of its own stays as missing; only MSBuild tells
            // which (until it has, the tree shows it as missing), once per burst of deletions (#45)
            const items = ProjectItemsService.instance.get(this._projectPath);
            if (items?.isIncluded(filePath) || items?.hasIncludedUnder(filePath)) {
                this.scheduleReevaluation();
            }
            await this.handleFileSystemChange(filePath, 'deleted');
        }
    }

    /**
     * The project file was deleted. The project stays (the solution decides which projects it has) and keeps watching: a file replaced
     * on disk (git checkout, `sed -i`, an editor's safe write) comes back at once and is read again; one that stays gone for
     * `FILE_GONE_MS` shows as unavailable (the tree checks the file) until it comes back.
     */
    private projectFileDeleted(): void {
        if (this._goneTimer || !this._isInitialized || this._disposed) {
            return;
        }
        log.debug(`Project file deleted: ${this.name}, waiting ${FILE_GONE_MS} ms for it to come back`);
        this._goneTimer = setTimeout(() => {
            this._goneTimer = undefined;
            if (!this._isInitialized || this._disposed) {
                return;
            }
            if (fs.existsSync(this._projectPath)) {
                // Back without an event for it
                void this.parseProjectFile().then(() => {
                    if (this._disposed) {
                        return;
                    }
                    this._changeEmitter.fire();
                    return this.reevaluateItemsIfProjectFileChanged();
                });
                return;
            }
            log.debug(`Project file of ${this.name} stayed gone: unavailable`);
            this._changeEmitter.fire();
        }, FILE_GONE_MS);
    }

    private cancelGoneTimer(): void {
        if (this._goneTimer) {
            clearTimeout(this._goneTimer);
            this._goneTimer = undefined;
        }
    }

    private async handleFileSystemChange(filePath: string, changeType: 'created' | 'deleted'): Promise<void> {
        // Only notify about file changes if the area of the tree where this file lives is loaded
        // This avoids unnecessary work for files in unexpanded folders
        if (this._disposed) {
            return;
        }
        const relativePath = path.relative(path.dirname(this._projectPath), filePath);

        if (this.isPathInLoadedArea(relativePath)) {
            log.debug(`File ${changeType} in loaded area: ${relativePath}`);

            // Invalidate the cache for the parent folder so it will be reloaded
            const parentDir = path.dirname(filePath);
            const parentNode = this.findNodeById(parentDir);
            if (parentNode) {
                log.debug(`Invalidating cache for folder: ${parentDir}`);
                parentNode.isLoaded = false;
                parentNode.children = [];
                // A folder read while it was empty has something now (else the tree shows it without an arrow)
                if (changeType === 'created') {
                    parentNode.hasChildren = true;
                }
            }

            this._changeEmitter.fire(); // Simple event - just notify change
        }
    }

    private isPathInLoadedArea(relativePath: string): boolean {
        // Check if the path is in an area of the tree that has been loaded
        // For now, we'll consider the root level as always loaded
        const pathSegments = relativePath.split(path.sep);

        // Root level files are always considered loaded
        if (pathSegments.length === 1) {
            return true;
        }

        // Check if parent folders are expanded
        let currentPath = '';
        for (let i = 0; i < pathSegments.length - 1; i++) {
            currentPath = currentPath ? path.join(currentPath, pathSegments[i]) : pathSegments[i];
            const fullPath = path.join(path.dirname(this._projectPath), currentPath);

            // If this folder is collapsed, then this file change is not in a loaded area
            if (this._collapsedState.get(fullPath) === true) {
                return false;
            }
        }

        return true;
    }

    /**
     * The features' marks of the project (test project, Aspire orchestration); a feature's later answer (MSBuild's whether a project with
     * test packages from a props file is one) replaces its marks unless the project was read again meanwhile
     */
    private readMarks(file: ProjectFileText): void {
        const parse = ++this._parses;
        const read = projectContributors().flatMap(contributor => contributor.marks ? [contributor.marks(file)] : []);
        this._marks = Object.assign({}, ...read.map(answer => answer.marks));
        for (const answer of read) {
            void answer.confirmed?.then(confirmed => {
                const marks = { ...this._marks, ...confirmed };
                const changed = (Object.keys(confirmed) as (keyof ProjectMarks)[]).some(key => marks[key] !== this._marks[key]);
                if (changed && parse === this._parses && !this._disposed) {
                    this._marks = marks;
                    this._changeEmitter.fire();
                }
            }, error => log.warn(`Could not confirm the marks of ${this.name}:`, error));
        }
    }

    private async parseProjectFile(): Promise<void> {
        try {
            const parser = new ProjectFileParser();

            this._dependencies = await parser.parseDependencies(this._projectPath);
            const projectXml = await fs.promises.readFile(this._projectPath, 'utf8');
            // From the project file itself, so editing TargetFrameworks shows up without reloading the solution
            const declared = await parseTargetFrameworks(projectXml).catch(() => []);
            const before = this._frameworks.join(';');
            this._frameworks = declared.length > 0 ? declared : this._solutionProject.targetFrameworks || [];
            if (this._isInitialized && before !== this._frameworks.join(';')) {
                this._frameworksEmitter.fire();
            }
            this._isExecutable = isExecutableProject(projectXml);
            const withProps = projectTextWithBuildProps(this._projectPath);
            this.readMarks({ projectPath: this._projectPath, projectXml, withBuildProps: withProps });
            this._usesEntityFramework = usesEntityFramework(withProps);
            this._usesEntityFramework6 = usesEntityFramework6(withProps);
            this._isWebProject = isWebProject(projectXml);
            this._isSdkStyle = /<Project\b[^>]*\bSdk\s*=/.test(projectXml) || /<Sdk\s+Name\s*=/.test(projectXml);

            log.debug(`Parsed project ${this.name}: ${this._dependencies.length} dependencies, ${this._frameworks.length} frameworks`);
        } catch (error) {
            log.error(`Error parsing project file ${this.name}:`, error);
            this._dependencies = [];
            this._frameworks = [];
            this._isExecutable = false;
            this._marks = {};
            this._parses++;
            this._usesEntityFramework = false;
            this._usesEntityFramework6 = false;
            this._isWebProject = false;
            this._isSdkStyle = false;
        }
    }

    private async initializeFileTree(): Promise<void> {
        const projectDir = path.dirname(this._projectPath);

        // Create root node but don't load all children immediately
        this._fileTree = {
            name: this.name,
            path: projectDir,
            type: 'folder',
            children: [], // Will be loaded on demand
            isLoaded: false
        };

        log.debug(`Initialized file tree for project: ${this.name}`);
    }

    /**
     * Loads children for a specific folder node (lazy loading)
     */
    async loadFolderChildren(folderPath: string): Promise<ProjectFileNode[]> {
        try {
            const showAll = ShowAllFiles.isOn();
            let entries: fs.Dirent[] = [];
            try {
                entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
            } catch (error) {
                // A folder that only exists because of linked files has nothing on disk
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                    throw error;
                }
            }

            // A folder with a skipped name (build, packages, coverage...) still shows when the project includes files from it
            const evaluated = ProjectItemsService.instance.get(this._projectPath);
            // Not read by MSBuild (yet, or it cannot): an MSBuild project that is not a .NET project may show only what its file lists
            const declared = evaluated ? undefined : await this.declaredItemsInsteadOfDisk();
            const knownItems = evaluated ?? declared;
            const holdsItems = (name: string) => !HARD_SKIP_DIRECTORIES.includes(name) && !!knownItems?.hasIncludedUnder(path.join(folderPath, name));
            // A symbolic link (a junction on Windows) is what it points to, as for MSBuild; a dangling one is left out
            const kinds = await Promise.all(entries.map(entry => entryKind(folderPath, entry)));
            const disk = entries
                .map((entry, index) => ({ name: entry.name, kind: kinds[index] }))
                .filter(entry => entry.kind === 'file' || (entry.kind === 'directory' && (!shouldSkipDirectory(entry.name) || (showAll && BUILD_OUTPUT_FOLDERS.includes(entry.name)) || holdsItems(entry.name))))
                .map(entry => ({ name: entry.name, isDirectory: entry.kind === 'directory' }));
            const nonEmptyFolders = new Set<string>();
            for (const entry of disk.filter(entry => entry.isDirectory)) {
                const full = path.join(folderPath, entry.name);
                if (await this.checkFolderHasChildren(full)) {
                    nonEmptyFolders.add(full);
                }
            }
            // The last evaluation failed (the tree shows the plain disk listing): expanding tries again once its delay has passed
            if (ProjectItemsService.instance.retryDue(this._projectPath) && !this._isUnloaded()) {
                void this.evaluateItems();
            }
            const items = ProjectItemsService.instance.get(this._projectPath) ?? declared;
            const laidOut = layoutFolder(folderPath, disk, items, showAll, nonEmptyFolders)
                // What the project file lists is shown as plain files, as the folder's files were: no Exclude From Project on them
                .map(entry => declared && entry.state === 'included' ? { ...entry, state: undefined } : entry);
            if (items && items !== declared) {
                await this.reevaluateIfNewerThanItems(folderPath, disk, items, nonEmptyFolders);
                this.reevaluateIfListedButGone(folderPath, disk, items);
            }

            const children: ProjectFileNode[] = [];
            const folders = laidOut.filter(entry => entry.isDirectory).sort((a, b) => a.name.localeCompare(b.name));
            for (const folder of folders) {
                children.push({
                    name: folder.name,
                    path: folder.path,
                    type: 'folder',
                    children: [], // Will be loaded on demand
                    isLoaded: false,
                    // a disk folder can be empty and still hold linked files
                    hasChildren: nonEmptyFolders.has(folder.path) || folder.state === 'linked' || !!items?.hasLinkedUnder(folder.path),
                    ...(folder.state ? { itemState: folder.state } : {}),
                });
            }

            // Apply file nesting to files (the nested ones keep their own state through `files`)
            const files = laidOut.filter(entry => !entry.isDirectory);
            const fileStates = new Map(files.map(file => [file.path, file.state]));
            const fileList = files.map(file => ({ name: file.name, path: file.path }));

            const nestedFiles = FileNestingService.nestFiles(fileList, Settings.fileNesting());

            // Convert nested files to ProjectFileNode structure
            const convertNestedFiles = (nestedFiles: NestedFile[]): ProjectFileNode[] => {
                return nestedFiles.map(nestedFile => {
                    const node: ProjectFileNode = {
                        name: nestedFile.name,
                        path: nestedFile.path,
                        type: 'file',
                        ...(fileStates.get(nestedFile.path) ? { itemState: fileStates.get(nestedFile.path) } : {}),
                    };

                    // If this file has nested children, add them and mark as expandable
                    if (nestedFile.children?.length) {
                        node.children = convertNestedFiles(nestedFile.children);
                        node.isLoaded = true; // Children are already loaded
                        node.hasChildren = true; // Mark as expandable so UI shows arrow
                    }

                    return node;
                });
            };

            children.push(...convertNestedFiles(nestedFiles));

            // F#: the compile order is the order of the project file, and the tree shows it, as Visual Studio does
            const compileOrder = isFsharpProject(this._projectPath) ? items?.compileOrder() : undefined;
            if (compileOrder?.length) {
                const descendants = (node: ProjectFileNode): string[] => (node.children ?? []).flatMap(child => [child.path, ...descendants(child)]);
                const ordered = orderByCompile(children.map(node => ({ node, path: node.path, isFolder: node.type === 'folder', nested: descendants(node) })), compileOrder, folderPath);
                children.splice(0, children.length, ...ordered.map(entry => entry.node));
            }

            log.debug(`Loaded ${children.length} children for folder: ${folderPath} (with nesting)`);
            return children;
        } catch (error) {
            log.error(`Error loading folder children for ${folderPath}:`, error);
            return [];
        }
    }

    /**
     * The items the project file lists, for an MSBuild project that is not a .NET project while MSBuild has not read it (it cannot
     * read Visual Studio-only types here, or its SDK is missing): undefined where the folder's files are the better guess, an
     * SDK-style project alone in its folder (its SDK includes what is there). A project without an SDK lists its files itself, and
     * a project whose folder holds the solution or other projects (Visual Studio's docker-compose.dcproj next to the .sln) must
     * not show the repository root.
     */
    private async declaredItemsInsteadOfDisk(): Promise<ProjectItems | undefined> {
        if (this.kind === 'dotnet' || this._isUnloaded()) {
            return undefined;
        }
        if (this._isSdkStyle && await this.ownsFolder()) {
            return undefined;
        }
        return declaredItems(this._projectPath);
    }

    /** Whether the project's folder holds no solution file and no other project of the solution (in it or below) */
    private async ownsFolder(): Promise<boolean> {
        const projectDir = path.dirname(this._projectPath);
        const names = await fs.promises.readdir(projectDir).catch(() => [] as string[]);
        if (names.some(name => /\.(sln|slnx|slnf)$/i.test(name))) {
            return false;
        }
        const inside = (file: string) => {
            const relative = path.relative(projectDir, file);
            return !!relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
        };
        return !this._solutionProjects().some(project => pathKey(project) !== pathKey(this._projectPath) && inside(project));
    }

    /**
     * Expands a folder node and loads its children if not already loaded
     */
    async expandFolder(folderPath: string): Promise<ProjectFileNode[]> {
        log.debug(`Expanding folder: ${folderPath}`);

        // Mark as expanded
        this._collapsedState.set(folderPath, false);

        // Find the node in the tree
        const node = this.findNodeById(folderPath);
        if (!node) {
            log.warn(`Could not find node for path: ${folderPath}`);
            return [];
        }

        // Load children if not already loaded
        if (!node.isLoaded) {
            node.children = await this.loadFolderChildren(folderPath);
            node.isLoaded = true;
        } else if (ProjectItemsService.instance.retryDue(this._projectPath) && !this._isUnloaded()) {
            // A folder read before (restored open, collapsed and opened again) also tries a failed evaluation again (#4)
            void this.evaluateItems();
        }

        return node.children || [];
    }

    /**
     * Collapses a folder node
     */
    collapseFolder(folderPath: string): void {
        log.debug(`Collapsing folder: ${folderPath}`);
        this._collapsedState.set(folderPath, true);
    }

    /**
     * Gets the collapsed state for persistence
     */
    getCollapsedState(): Map<string, boolean> {
        return new Map(this._collapsedState);
    }

    /**
     * Finds a node in the file tree by its path
     */
    private findNodeById(targetPath: string): ProjectFileNode | undefined {
        if (!this._fileTree) return undefined;

        const findInNode = (node: ProjectFileNode): ProjectFileNode | undefined => {
            if (node.path === targetPath) {
                return node;
            }

            if (node.children) {
                for (const child of node.children) {
                    const found = findInNode(child);
                    if (found) return found;
                }
            }

            return undefined;
        };

        return findInNode(this._fileTree);
    }

    /** Whether the project node can be expanded: always, every project shows its Dependencies node, as in Visual Studio */
    async hasAnyChildren(): Promise<boolean> {
        return true;
    }

    /**
     * Quick check if a folder has any children without loading them
     */
    private async checkFolderHasChildren(folderPath: string): Promise<boolean> {
        try {
            const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });

            // Check if there are any files or non-skipped directories
            for (const entry of entries) {
                const kind = await entryKind(folderPath, entry);
                if (kind === 'file') {
                    return true; // Found a file
                } else if (kind === 'directory' && !shouldSkipDirectory(entry.name)) {
                    return true; // Found a non-skipped folder
                }
            }

            return false; // No children found
        } catch (error) {
            log.debug(`Error checking folder children for ${folderPath}:`, error);
            return false; // Safe fallback - assume no children on error
        }
    }

    /**
     * Gets the root-level children for this project (dependencies container + root files/folders)
     */
    async getRootChildren(): Promise<ProjectChild[]> {
        const items: ProjectChild[] = [];

        try {
            // Every .NET project has Dependencies, also one without references (as in Visual Studio): its menu adds them. Other MSBuild
            // projects have none: a JavaScript project's packages are npm's, the others show their files only
            if (this.kind === 'dotnet') {
                items.push({
                    type: 'dependencies',
                    // In VS Code's language, as Visual Studio's (the webview goes by the type)
                    name: t('Dependencies'),
                    nodeId: NodeIdService.generateDependenciesId(this._projectPath),
                    hasChildren: true
                });
            }

            // Get root level files and folders
            const projectDir = path.dirname(this._projectPath);

            // Ensure root level is loaded
            if (this._fileTree && !this._fileTree.isLoaded) {
                await this.expandFolder(projectDir);
            }

            // Add root files and folders (excluding .csproj and other project files)
            if (this._fileTree?.children) {
                // Visual Studio's order: Properties, then wwwroot, right after Dependencies; the other folders and files follow
                const pinned = PINNED_ROOT_FOLDERS
                    .map(name => this._fileTree!.children!.find(child => child.type === 'folder' && child.name === name))
                    .filter((folder): folder is NonNullable<typeof folder> => !!folder);
                for (const folder of pinned) {
                    items.push({
                        type: 'folder',
                        name: folder.name,
                        hasChildren: folder.hasChildren,
                        nodeId: NodeIdService.generateFolderId(folder.path),
                        contextValue: this.folderContextValue(folder.path)
                    });
                }

                // Then add all other files and folders
                for (const child of this._fileTree.children) {
                    // Filter out project files
                    if (child.type === 'file' && this.isOwnProjectFile(child.name)) {
                        log.debug(`Filtering out project file: ${child.name}`);
                        continue;
                    }

                    // Skip the folders already added at the top
                    if (child.type === 'folder' && PINNED_ROOT_FOLDERS.includes(child.name)) {
                        continue;
                    }

                    items.push(this.toProjectChild(child));
                }
            }

            // The features' nodes at the top (gRPC or OpenAPI references without a Connected Services folder on disk: Visual Studio's node)
            items.unshift(...projectContributors().flatMap(contributor => contributor.rootNodes?.(this._projectPath, items) ?? []));

            log.debug(`getRootChildren for ${this.name}: ${items.length} items`);
            return items;

        } catch (error) {
            log.error(`Error getting root children for ${this.name}:`, error);
            return [];
        }
    }

    /**
     * Files at the project's root the tree leaves out, as Visual Studio: the project file (and .NET project files next to it), and the
     * `.projitems` of a shared project, whose items the tree shows instead
     */
    private isOwnProjectFile(name: string): boolean {
        const own = path.basename(this._projectPath);
        return name === own
            || /\.(csproj|vbproj|fsproj)$/.test(name)
            || (/\.shproj$/i.test(own) && name === `${path.basename(own, path.extname(own))}.projitems`);
    }

    /**
     * The framework whose dependencies the tree shows: the solution's active framework if the project targets it, else its first;
     * undefined for a single framework or a project in no solution (as `activeFrameworkOf`, which asks the active solution)
     */
    private shownFramework(): string | undefined {
        const frameworks = this.frameworks;
        if (!this._activeFramework || frameworks.length <= 1) {
            return undefined;
        }
        const active = this._activeFramework();
        return active && frameworks.includes(active) ? active : frameworks[0];
    }

    /** The shared frameworks of the project: MSBuild's `FrameworkReference` items, else the ones written in the project file */
    private frameworkNames(): string[] {
        // A multi-targeted project: the framework the Packages node shows too (picked, startup's or first), as restore recorded it
        const framework = this.shownFramework();
        const chosen = framework ? firstContributed(contributor => contributor.frameworkReferences?.(this._projectPath, framework)) : undefined;
        if (chosen) {
            return chosen;
        }
        const evaluated = ProjectItemsService.instance.get(this._projectPath)?.frameworks;
        const names = evaluated?.length ? evaluated.map(framework => framework.name) : this.dependencies.filter(dep => dep.type === 'FrameworkReference').map(dep => dep.name);
        return [...new Set(names)].sort((a, b) => a.localeCompare(b));
    }

    /** The categories under the Dependencies node */
    getDependencies(): ProjectChild[] {
        return dependencyCategories(this._projectPath, this.dependencies, this.frameworkNames());
    }

    /** The children of one dependency category node (packages, projects, assemblies, shared frameworks) */
    getDependenciesByCategory(nodeId: NodeId): ProjectChild[] {
        return dependencyNodes(this._projectPath, this.dependencies, this.frameworkNames(), nodeId);
    }

    /**
     * Gets children for a specific folder path within this project
     */
    /** The context value a feature gives a folder (`Connected Services` and the service reference folders in it, for their menus) */
    private folderContextValue(folderPath: string): string | undefined {
        const projectDir = path.dirname(this._projectPath);
        return firstContributed(contributor => contributor.folderContextValue?.(projectDir, folderPath));
    }

    /** The nodes the features add to a folder after its files and folders */
    private contributedFolderNodes(folderPath: string, contextValue: string | undefined): ProjectChild[] {
        return projectContributors().flatMap(contributor => contributor.folderNodes?.(this._projectPath, folderPath, contextValue) ?? []);
    }

    /** A file or folder for the tree; files bring the files nested under them (Index.cshtml.cs under Index.cshtml) */
    private toProjectChild(node: ProjectFileNode): ProjectChild {
        const isFolder = node.type === 'folder';
        // Remove Link edits the item, which works in old-style project files too
        const itemValue = !isFolder && node.itemState === 'linked' ? LINKED_ITEM
            : !isFolder && node.itemState === 'missing' ? MISSING_ITEM
            : !this._isSdkStyle ? undefined
            : node.itemState === 'excluded' ? EXCLUDED_ITEM
            : node.itemState === 'included' && (!isFolder || this.canExcludeFolder(node.path)) ? INCLUDED_ITEM
            : undefined;
        const folderValue = isFolder ? this.folderContextValue(node.path) : undefined;
        // In a nested project's folder the path alone names that project: the id says this tree shows the node
        const owner = inNestedProject(node.path, this._projectPath, this._solutionProjects()) ? this._projectPath : undefined;
        // F#: files and folders in the compile order move up and down in it, and get new items above and below them
        const compileOrder = isFsharpProject(this._projectPath) && node.itemState !== 'missing' && node.itemState !== 'excluded'
            ? ProjectItemsService.instance.get(this._projectPath)?.compileOrder() : undefined;
        const moves = compileOrder && inCompileOrder(compileOrder, node.path) ? moveAvailability(compileOrder, node.path) : undefined;
        return {
            type: node.type,
            name: node.name,
            ...(moves ? { compileOrder: moves } : {}),
            // A folder the features add nodes to (Connected Services lists the gRPC and OpenAPI references)
            hasChildren: node.hasChildren || (isFolder && this.contributedFolderNodes(node.path, folderValue).length > 0),
            nodeId: isFolder ? NodeIdService.generateFolderId(node.path, owner) : NodeIdService.generateFileId(node.path, owner),
            contextValue: folderValue ?? itemValue,
            ...(node.itemState === 'excluded' || node.itemState === 'linked' || node.itemState === 'missing' ? { itemState: node.itemState } : {}),
            // Folders load their children when expanded; nested files are known with their parent
            ...(!isFolder && node.children?.length ? { children: node.children.map(child => this.toProjectChild(child)) } : {}),
        };
    }

    /**
     * Exclude needs files of this project under the folder (an empty folder, or one holding only linked
     * files, would get a useless `Remove`), and the folder must not be another project of the solution
     */
    private canExcludeFolder(folderPath: string): boolean {
        const items = ProjectItemsService.instance.get(this._projectPath);
        return !!items && items.itemTypesUnder(folderPath).length > 0 && !holdsProject(folderPath, this._solutionProjects());
    }

    async getFolderChildren(folderPath: string): Promise<ProjectChild[]> {
        const items: ProjectChild[] = [];

        try {
            const children = await this.expandFolder(folderPath);

            for (const child of children) {
                items.push(this.toProjectChild(child));
            }
            // The features' nodes after the folder's own (the gRPC and OpenAPI references after the service reference folders)
            items.push(...this.contributedFolderNodes(folderPath, this.folderContextValue(folderPath)));

            log.debug(`getFolderChildren for ${folderPath}: ${items.length} items`);
            return items;

        } catch (error) {
            log.error(`Error getting folder children for ${folderPath}:`, error);
            return [];
        }
    }

    /** Asks MSBuild what the project contains, then shows the tree accordingly (it was drawn from the disk before) */
    async evaluateItems(): Promise<void> {
        if (this._disposed || this._isUnloaded()) {
            return;
        }
        const service = ProjectItemsService.instance;
        const before = service.version(this._projectPath);
        const packagesBefore = service.packagesVersion(this._projectPath);
        const fromDiskBefore = this.filesFromDisk;
        await service.evaluate(this._projectPath);
        if (this._disposed) {
            return;
        }
        this.scheduleRetry();
        // New package versions (Directory.Packages.props changed): Dependencies > Packages shows them. An MSBuild project that is not
        // a .NET project and could not be evaluated: its tooltip says the tree shows the folder's files
        const nodeChanged = service.packagesVersion(this._projectPath) !== packagesBefore
            || (this.kind !== 'dotnet' && this.filesFromDisk !== fromDiskBefore);
        // Same list, or a failure that keeps the last one (or still none): the tree shows what it showed
        if (service.version(this._projectPath) === before) {
            if (nodeChanged) {
                this._changeEmitter.fire();
            }
            return;
        }
        // Nothing of the tree is shown yet (collapsed project): it reads the list when it is first expanded
        const anyExpanded = Array.from(this._collapsedState.values()).some(isCollapsed => !isCollapsed);
        if (!this._fileTree?.isLoaded && !anyExpanded) {
            if (nodeChanged) {
                this._changeEmitter.fire();
            }
            return;
        }
        await this.reloadLoadedFolders();
        this._changeEmitter.fire();
    }

    /**
     * The active configuration changed (or its mapping): the items are those of the new one, from the cache or
     * evaluated now. A cached list already has its version, so `evaluateItems` would see no change: the open
     * folders are read again either way (they stay open).
     */
    async showConfiguration(): Promise<void> {
        if (this._disposed || this._isUnloaded()) {
            return;
        }
        await ProjectItemsService.instance.evaluate(this._projectPath);
        if (this._disposed) {
            return;
        }
        this.scheduleRetry();
        const anyExpanded = Array.from(this._collapsedState.values()).some(isCollapsed => !isCollapsed);
        if (this._fileTree?.isLoaded || anyExpanded) {
            await this.reloadLoadedFolders();
        }
        this._changeEmitter.fire();
    }

    /**
     * The unloaded projects changed (Unload or Reload Project, a solution filter). Reloaded, the project is read again as Visual Studio's
     * Reload does: the project file, MSBuild's items and the open folders (changes made outside whose events were lost show then, #140).
     * Otherwise its cached list (a project not evaluated while it was unloaded gets evaluated).
     */
    async loadStateChanged(): Promise<void> {
        const unloaded = this._isUnloaded();
        const reloaded = this._wasUnloaded && !unloaded;
        this._wasUnloaded = unloaded;
        if (!reloaded || !this._isInitialized) {
            await this.evaluateItems();
            return;
        }
        log.debug(`Reloading project: ${this.name}`);
        this._reevaluatedFor.clear();
        await this.parseProjectFile();
        this._evaluatedProjectFile = this.projectFileStamp();
        ProjectItemsService.instance.invalidate(this._projectPath);
        await ProjectItemsService.instance.evaluate(this._projectPath);
        this.scheduleRetry();
        await this.reloadFileTree();
    }

    /** The project file or a props file changed, or the items were edited: evaluate again */
    async reevaluateItems(): Promise<void> {
        if (this._disposed) {
            return;
        }
        this._evaluatedProjectFile = this.projectFileStamp();
        ProjectItemsService.instance.invalidate(this._projectPath);
        await this.evaluateItems();
    }

    /**
     * A watcher saw the project file change. When it is the version an evaluation was already asked for (an edit
     * of ours like Include or Exclude, or a second watcher of the same folder), that evaluation reads it: no new one.
     * The same for a package edit of the NuGet manager, which evaluates the project itself after its restore.
     */
    private async reevaluateItemsIfProjectFileChanged(): Promise<void> {
        const stamp = this.projectFileStamp();
        if (stamp !== undefined && (stamp === this._evaluatedProjectFile || OwnWrites.isOwn(this._projectPath))) {
            return;
        }
        await this.reevaluateItems();
    }

    private projectFileStamp(): string | undefined {
        try {
            const stat = fs.statSync(this._projectPath);
            return `${stat.mtimeMs}|${stat.size}`;
        } catch {
            return undefined;
        }
    }

    /** A failed evaluation (timeout, half-saved project file) is tried again after a delay that grows with each failure */
    private scheduleRetry(): void {
        const delay = ProjectItemsService.instance.retryDelay(this._projectPath);
        if (delay === undefined || !this._isInitialized || this._disposed) {
            return;
        }
        if (this._retryTimer) {
            clearTimeout(this._retryTimer);
        }
        this._retryTimer = setTimeout(() => {
            this._retryTimer = undefined;
            void this.evaluateItems();
        }, delay);
    }

    /** New files may match a glob: evaluate again when no file was created for a moment */
    /**
     * Evaluates again once the burst of watcher events is over (each event restarts the wait).
     * @param appeared new files or folders that may be missing from the item list: they ask only while they exist, so a file
     * written and deleted within the burst (a safe save's `Program.cs~RF1a2b.TMP`, vim's `4913`) costs no evaluation. Without
     * it, the evaluation runs in any case.
     */
    private scheduleReevaluation(appeared?: readonly string[]): void {
        if (this._disposed) {
            return;
        }
        if (appeared) {
            appeared.forEach(entry => this._burst.appeared.add(entry));
        } else {
            this._burst.other = true;
        }
        if (this._reevaluateTimer) {
            clearTimeout(this._reevaluateTimer);
        }
        this._reevaluateTimer = setTimeout(() => {
            this._reevaluateTimer = undefined;
            const burst = this._burst;
            this._burst = { appeared: new Set(), other: false };
            if (!burst.other && ![...burst.appeared].some(entry => fs.existsSync(entry))) {
                log.debug(`New files of ${this.name} gone again, not evaluating: ${[...burst.appeared].map(entry => path.basename(entry)).join(', ')}`);
                return;
            }
            void this.reevaluateItems();
        }, REEVALUATE_AFTER_CREATE_MS);
    }

    /**
     * Folders not shown are not watched, so files created there meanwhile (a pull, a generator, while the extension
     * was not running) are missing from an item list evaluated before. When a folder is read from disk, entries the
     * list does not include but that changed after its evaluation may be such files: evaluate again (once per entry
     * and change), showing the cached list meanwhile. Genuinely excluded files are older and cost nothing.
     */
    private async reevaluateIfNewerThanItems(folderPath: string, disk: readonly { name: string; isDirectory: boolean }[],
        items: ProjectItems, nonEmptyFolders: ReadonlySet<string>): Promise<void> {
        const evaluatedAt = ProjectItemsService.instance.evaluatedAt(this._projectPath);
        if (evaluatedAt === undefined || this._isUnloaded()) {
            return;
        }
        const unlisted = unlistedEntries(folderPath, disk, items, nonEmptyFolders);
        if (unlisted.length === 0) {
            return;
        }
        // A file moved (renamed) in keeps its old timestamps, but its folder changed: that counts too
        const unseen = (await changedSince([...unlisted, folderPath], evaluatedAt))
            .map(entry => `${entry.path}|${entry.changedAt}`)
            .filter(key => !this._reevaluatedFor.has(key));
        if (unseen.length > 0) {
            log.debug(`Possibly new in ${folderPath}, evaluating again: ${unseen.join(', ')}`);
            unseen.forEach(key => this._reevaluatedFor.add(key));
            // Asks while one of them is still there: the folder's own change (a file moved in) for any of its unlisted entries
            this.scheduleReevaluation(unlisted);
        }
    }

    /**
     * Files of the item list that are no longer in the folder: their deletion reached no watcher (a folder that was not open, an event
     * the system's watcher dropped in a burst of changes, #140), so the tree would show them as missing until something else evaluated
     * the project. Only MSBuild tells whether each was a wildcard's (it leaves) or an item of its own (it stays, as missing): evaluate
     * again, once per file and item list, so an item of its own that stays missing asks once.
     */
    private reevaluateIfListedButGone(folderPath: string, disk: readonly { name: string }[], items: ProjectItems): void {
        if (this._isUnloaded()) {
            return;
        }
        const onDisk = new Set(disk.map(entry => pathKey(entry.name)));
        const version = ProjectItemsService.instance.version(this._projectPath);
        const gone = items.filesIn(folderPath).filter(file => !onDisk.has(pathKey(path.basename(file))));
        const unseen = gone.map(file => `gone|${file}|${version}`).filter(key => !this._reevaluatedFor.has(key));
        if (unseen.length > 0) {
            log.debug(`Listed but not on disk in ${folderPath}, evaluating again: ${gone.map(file => path.basename(file)).join(', ')}`);
            unseen.forEach(key => this._reevaluatedFor.add(key));
            this.scheduleReevaluation();
        }
    }

    private async reloadLoadedFolders(): Promise<void> {
        const projectDir = path.dirname(this._projectPath);
        // Parents before children: reading a folder replaces the nodes of its subfolders, so a subfolder read first
        // would be thrown away again (the expanded folders are kept in the order they were first expanded)
        const depth = (folderPath: string) => path.relative(projectDir, folderPath).split(path.sep).length;
        const loaded = Array.from(this._collapsedState.entries())
            .filter(([folderPath, isCollapsed]) => !isCollapsed && folderPath !== projectDir)
            .map(([folderPath]) => folderPath)
            .sort((a, b) => depth(a) - depth(b));
        const reloaded = new Set<ProjectFileNode>();
        for (const folderPath of [projectDir, ...loaded]) {
            const node = this.findNodeById(folderPath);
            if (node) {
                node.children = await this.loadFolderChildren(folderPath);
                node.isLoaded = true;
                reloaded.add(node);
            }
        }
        // Loaded but collapsed folders keep an old listing: read them again when they are expanded. A file's nested files
        // (Index.cshtml.cs under Index.cshtml) come with the listing of its folder and are never read on their own
        const forget = (node: ProjectFileNode): void => {
            for (const child of node.children ?? []) {
                if (child.type === 'folder' && child.isLoaded && !reloaded.has(child)) {
                    child.isLoaded = false;
                    child.children = [];
                } else {
                    forget(child);
                }
            }
        };
        if (this._fileTree) {
            forget(this._fileTree);
        }
    }

    /** Reads the loaded folders again (e.g. Show All Files was toggled) and redraws once */
    async reloadFileTree(): Promise<void> {
        await this.reloadLoadedFolders();
        this._changeEmitter.fire();
    }

    /**
     * Forces a refresh of the project (re-parse project file and refresh loaded tree areas)
     */
    async refresh(): Promise<void> {
        log.debug(`Forcing refresh of project: ${this.name}`);

        await this.parseProjectFile();

        await this.reloadLoadedFolders();

        this._changeEmitter.fire(); // Simple event - just notify change
    }

    /**
     * Creates a folder watcher for a specific directory when it's expanded
     */
    public createFolderWatcher(folderPath: string): void {
        if (this._disposed) {
            return;
        }
        if (this._folderWatchers.has(folderPath)) {
            log.debug(`Folder watcher already exists for: ${folderPath}`);
            return;
        }

        log.debug(`Creating lazy folder watcher for: ${folderPath}`);

        try {
            // Watch the specific folder for file/directory changes
            const watcher = vscode.workspace.createFileSystemWatcher(
                new vscode.RelativePattern(folderPath, '*')
            );

            // Set up event handlers (kept with the watcher, not in the project's list)
            const own: vscode.Disposable[] = [];
            watcher.onDidCreate((uri) => {
                log.debug(`File created in watched folder: ${uri.fsPath}`);
                void this.handleFileCreated(uri);
            }, this, own);

            watcher.onDidChange((uri) => {
                log.debug(`File changed in watched folder: ${uri.fsPath}`);
                void this.handleFileChanged(uri);
            }, this, own);

            watcher.onDidDelete((uri) => {
                log.debug(`File deleted in watched folder: ${uri.fsPath}`);
                void this.handleFileDeleted(uri);
            }, this, own);

            // Store the watcher with its listeners
            own.push(watcher);
            this._folderWatchers.set(folderPath, own);

            log.debug(`Folder watcher created for: ${folderPath}`);
        } catch (error) {
            log.error(`Failed to create folder watcher for ${folderPath}:`, error);
        }
    }

    /**
     * Disposes all folder watchers
     */
    private _disposeAllFolderWatchers(): void {
        log.debug(`Disposing ${this._folderWatchers.size} folder watchers`);

        for (const [folderPath, disposables] of this._folderWatchers) {
            log.debug(`Disposing folder watcher: ${folderPath}`);
            disposables.forEach(disposable => disposable.dispose());
        }

        this._folderWatchers.clear();
    }

    dispose(): void {
        if (this._disposed) {
            return;
        }
        this._disposed = true;
        log.debug(`Disposing project: ${this.name}`);

        if (this._reevaluateTimer) {
            clearTimeout(this._reevaluateTimer);
            this._reevaluateTimer = undefined;
        }
        if (this._retryTimer) {
            clearTimeout(this._retryTimer);
            this._retryTimer = undefined;
        }
        this.cancelGoneTimer();

        // Dispose event emitter
        this._changeEmitter.dispose();
        this._frameworksEmitter.dispose();

        // Dispose all folder watchers first
        this._disposeAllFolderWatchers();

        // Dispose file watcher and other disposables
        for (const disposable of this._disposables) {
            disposable.dispose();
        }
        this._disposables = [];

        this._isInitialized = false;
    }
}