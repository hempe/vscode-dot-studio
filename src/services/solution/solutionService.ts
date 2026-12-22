import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { SolutionFileParser } from '../../parsers/solutionFileParser';
import { SolutionFile } from '../../types/solution';
import { t } from '../../core/i18n';
import { Solution, StartupReader } from '../../core/Solution';
import { SolutionDiscovery } from './solutionDiscovery';
import { logger } from '../../core/logger';
import { checkOmniSharpForSlnx } from '../shared/csharpExtensionCheck';
import { offerSlnxMigration } from './slnxMigration';
import { offerLegacyConfigMove } from '../nuget/legacyConfigOffer';
import { offerNuGetV3Migration } from '../nuget/nugetV3Offer';
import { setActiveSolutionPath } from './workspaceFolders';
import { ShowAllFiles } from './showAllFiles';
import { tempSolutionPath, tempSolutionXml } from './tempSolution';
import { createSolutionFileWithProjects } from './saveSolution';
import { UnloadedProjects } from './unloadedProjects';
import { UnloadedVisibility } from './unloadedVisibility';
import { filterHash as hashOf, isSolutionFilter, readSolutionFilter, SolutionFilter } from './solutionFilter';
import { FrameworkChoice } from '../project/frameworkChoice';
import { pathKey } from '../project/items/projectItems';

const log = logger('SolutionService');

/** Paths compare without case where the file system ignores it (Windows, macOS) */
const samePath = (a: string, b: string) => pathKey(path.normalize(a)) === pathKey(path.normalize(b));

/**
 * Centralized service for solution file operations
 * Now uses the Solution class for better architecture
 */
export class SolutionService {
    private static activeSolution?: Solution;
    /** The solution or filter being opened now (`openSolution`), until it is open or failed */
    private static opening: Promise<Solution | null> | undefined;
    /** `openSolution` runs one opening at a time: the end of the last one queued, how many were asked for, and the last one asked for */
    private static openTail: Promise<void> = Promise.resolve();
    private static openRequests = 0;
    private static latestOpening: Promise<Solution | null> | undefined;
    private static readonly activeSolutionListeners = new Set<() => void>();
    /** Last load error shown, so repeated refreshes don't show the same error again */
    private static lastLoadError?: string;
    /** `<globalStorage>/temp-solutions`, where temporary solutions live */
    private static temporaryRoot: string | undefined;
    /** Where Save proposes to put the temporary solution: the folder of the opened project, or of the folder's first project */
    private static temporaryHome = '';
    /**
     * The solution that closed because its file was deleted and stayed gone: what was opened (the filter, when one was), so it opens
     * again when the file comes back (a checkout of a branch that has it). Cleared when another solution opens.
     */
    private static closed: { solutionPath: string; requested: string; temporary: boolean } | undefined;
    /** The solution file `reopenIfReappeared` is opening again now, and that opening */
    private static reopening: { solutionPath: string; opening: Promise<Solution | null> } | undefined;
    /** How many solution openings (`openSolution`, `discoverAndInitializeSolution`) run now, nested or overlapping */
    private static switchDepth = 0;
    /** The active solution was disposed by an opening that has not set the new one yet: see `switching` */
    private static replacing = false;

    /** Where every solution reads its startup project and framework: set at activation (debug), so this service does not import debug */
    private static startupReader: StartupReader | undefined;

    /** Set at activation, before a solution opens */
    static setStartupReader(reader: StartupReader): void {
        this.startupReader = reader;
    }

    /** Set at activation */
    static setTemporaryRoot(root: string): void {
        this.temporaryRoot = root;
    }

    /**
     * Visual Studio's temporary solution: the projects in a .slnx outside the user's folders, opened as the active solution.
     * `key` is the project file or folder it stands for, `name` the solution's name.
     */
    static async openTemporary(key: string, name: string, projects: readonly string[]): Promise<Solution | null> {
        if (!this.temporaryRoot) {
            return null;
        }
        const file = tempSolutionPath(this.temporaryRoot, key, name);
        const dir = path.dirname(file);
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(file, tempSolutionXml(dir, projects), 'utf8');
        // In use: the cleanup of temporary solutions goes by the folder's time
        const now = new Date();
        await fs.promises.utimes(dir, now, now).catch(() => undefined);
        this.temporaryHome = path.dirname(projects[0] ?? key);
        return this.openSolution(file, { temporary: true });
    }

    /** Save Solution As... on a temporary solution (without a change): writes it, then the Solution moves there */
    static async saveTemporaryAs(solution: Solution): Promise<void> {
        const saved = await this.writeSavedSolution(solution);
        if (saved) {
            await solution.retarget(saved);
        }
    }

    /** Before the first change of a temporary solution: asks, then saves it; the saved file, or undefined when cancelled */
    private static async saveTemporary(solution: Solution): Promise<string | undefined> {
        const save = t('Save...');
        const choice = await vscode.window.showWarningMessage(
            t('The solution {0} is not saved yet. Save it to change it?', path.basename(solution.solutionPath, path.extname(solution.solutionPath))),
            { modal: true }, save);
        return choice === save ? this.writeSavedSolution(solution) : undefined;
    }

    /** Asks where, writes the solution file with dotnet and moves the per-solution state; the file, or undefined when cancelled */
    private static async writeSavedSolution(solution: Solution): Promise<string | undefined> {
        const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(path.join(this.temporaryHome, path.basename(solution.solutionPath))),
            filters: { [t('Solution')]: ['slnx', 'sln'] },
            title: t('Save Solution As'),
        });
        if (!target) {
            return undefined;
        }
        const saved = target.fsPath;
        await createSolutionFileWithProjects(saved, solution.getDotNetProjects().map(project => project.projectPath));
        const from = solution.solutionPath;
        await UnloadedProjects.rename(from, saved);
        await FrameworkChoice.rename(from, saved);
        await ShowAllFiles.rename(from, saved);
        setActiveSolutionPath(saved);
        await SolutionDiscovery.remember(saved);
        log.info(`Saved the temporary solution as ${saved}`);
        return saved;
    }

    /**
     * Reads and parses a solution file with caching, including framework detection
     */
    static async parseSolutionFile(solutionPath: string): Promise<SolutionFile> {
        try {
            const solutionContent = await fs.promises.readFile(solutionPath, 'utf8');
            const solutionFile = await SolutionFileParser.parse(solutionContent, path.dirname(solutionPath));
            return solutionFile;
        } catch (error) {
            log.error('Error parsing solution file:', error);
            throw new Error(`Failed to parse solution file: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Discovers and selects the solution to use based on workspace contents
     * Implements the new discovery logic: single solution auto-selected,
     * multiple solutions prompt user selection, no solution offers creation
     */
    static async discoverAndInitializeSolution(): Promise<Solution | null> {
        // A solution or filter is being opened (Save As Solution Filter, Open Solution...): that one, not the remembered one. A tree
        // refresh meanwhile finds no active solution and would otherwise open the remembered file over it
        if (this.opening) {
            await this.opening.catch(() => undefined);
            if (this.activeSolution) {
                return this.activeSolution;
            }
        }
        return this.inSwitch(() => this.discoverNow());
    }

    private static async discoverNow(): Promise<Solution | null> {
        try {
            // First dispose any existing active solution
            this.replaceActiveSolution();

            // Use the new discovery logic
            // Every folder of a multi-root workspace
            const roots = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
            const found = await SolutionDiscovery.discover(roots);
            if (!found) {
                return null;
            }
            if (found.kind === 'solution' && isSolutionFilter(found.solutionPath)) {
                // A filter that no longer opens (broken, its solution gone): the folder's solution, as if none was remembered
                const opened = await this.openSolution(found.solutionPath);
                if (opened) {
                    return opened;
                }
                await SolutionDiscovery.forget();
                const instead = await SolutionDiscovery.discover(roots);
                return instead?.kind === 'solution' && !isSolutionFilter(instead.solutionPath) ? await this.openSolution(instead.solutionPath)
                    : instead?.kind === 'temporary' ? await this.openTemporary(instead.key, instead.name, instead.projects) : null;
            }
            return found.kind === 'solution'
                ? await this.openSolution(found.solutionPath)
                : await this.openTemporary(found.key, found.name, found.projects);
        } catch (error) {
            log.error('Error discovering and initializing solution:', error);
            return null;
        }
    }

    /**
     * Loads a solution file as the active solution, e.g. after it was renamed. A solution filter (.slnf) opens its solution with only
     * the filter's projects loaded (Visual Studio's), and is what VS Code reopens next time; anything else closes the filter.
     */
    static async openSolution(requested: string, options: { temporary?: boolean } = {}): Promise<Solution | null> {
        const opening = this.queueOpening(requested, options);
        this.opening = opening;
        this.latestOpening = opening;
        try {
            return await opening;
        } finally {
            if (this.opening === opening) {
                this.opening = undefined;
            }
        }
    }

    /**
     * One opening at a time: two at once (the .slnf watcher and Rename Solution, which rewrote the filter and opens it) would each build a
     * Solution and only one would be disposed. An opening that waits while a later one is asked for does not run: the later one wins,
     * and both get what it opens.
     */
    private static async queueOpening(requested: string, options: { temporary?: boolean }): Promise<Solution | null> {
        const ticket = ++this.openRequests;
        const before = this.openTail;
        let release!: () => void;
        this.openTail = new Promise<void>(resolve => { release = resolve; });
        try {
            await before;
            if (ticket !== this.openRequests && this.latestOpening) {
                release();
                return await this.latestOpening;
            }
            return await this.inSwitch(() => this.openSolutionNow(requested, options));
        } finally {
            release();
        }
    }

    private static async openSolutionNow(requested: string, options: { temporary?: boolean }): Promise<Solution | null> {
        this.closed = undefined;
        let filter: SolutionFilter | undefined;
        let filterHash = '';
        if (isSolutionFilter(requested)) {
            try {
                // Read once: the hash is of the content parsed
                const content = await fs.promises.readFile(requested, 'utf8');
                filter = await readSolutionFilter(requested, async () => content);
                filterHash = hashOf(content);
            } catch (error) {
                this.reportLoadError(path.basename(requested), error);
                return null;
            }
        }
        const solutionPath = filter?.solutionPath ?? requested;
        // The error names the filter too: that is what the user opened
        const loadName = filter ? `${path.basename(requested)} (${path.basename(solutionPath)})` : path.basename(solutionPath);
        try {
            const previous = this.activeSolution?.solutionPath;
            // Show/Hide Unloaded Projects is for the session of one solution or filter: another one starts with the default
            const previousOpened = previous && (UnloadedProjects.activeFilter(previous)?.filterPath ?? previous);
            if (UnloadedVisibility.get() !== undefined && (!previousOpened || !samePath(previousOpened, requested))) {
                UnloadedVisibility.set(undefined);
            }
            // The previous solution's filter is closed (its state is not left behind)
            let unloadedChanged = !!previous && !samePath(previous, solutionPath) && UnloadedProjects.closeFilter(previous);
            this.replaceActiveSolution();
            // Before the projects are created: MSBuild never evaluates the projects outside the filter
            if (filter) {
                UnloadedProjects.prepareFilter(solutionPath, requested, filter.projects, filterHash);
                unloadedChanged = true;
            } else if (UnloadedProjects.closeFilter(solutionPath)) {
                unloadedChanged = true;
            }

            // Create and initialize the Solution instance
            const solution = new Solution(solutionPath, { ...options, startupReader: this.startupReader });
            // Its file was deleted and stayed gone: no longer the active solution (nothing works on a disposed one); it opens again when the file is back
            solution.onDidClose(() => this.solutionClosed(solution, requested, !!options.temporary));
            if (options.temporary) {
                solution.saveGuard = () => this.saveTemporary(solution);
                // Saved: the views, tasks and title follow the new file
                solution.onDidRetarget(() => this.setActiveSolution(solution));
            }

            try {
                await solution.ready;
            } catch (error) {
                solution.dispose();
                if (filter) {
                    UnloadedProjects.closeFilter(solutionPath);
                }
                this.reportLoadError(loadName, error);
                if (unloadedChanged) {
                    UnloadedProjects.notify();
                }
                return null;
            }

            // Before the views hear of the solution, so the first tree already shows the filter's projects only
            if (filter) {
                UnloadedProjects.completeFilter(solutionPath, [...solution.projects.keys()]);
            }

            this.lastLoadError = undefined;
            this.setActiveSolution(solution);
            // Now that the solution is active: the listeners (the C# language server's filter) see it
            if (unloadedChanged) {
                UnloadedProjects.notify();
            }
            setActiveSolutionPath(solutionPath);
            ShowAllFiles.setSolution(solutionPath);
            if (options.temporary) {
                log.info(`Initialized a temporary solution: ${path.basename(solutionPath)}`);
                return solution;
            }
            // The filter, when one was opened: VS Code reopens it
            await SolutionDiscovery.remember(requested);
            checkOmniSharpForSlnx(solutionPath).catch(error => log.error('Error checking the C# language server:', error));
            // Not for a filter: converting its solution (the .sln goes) would break the filter
            if (!filter) {
                offerSlnxMigration(solutionPath, {
                    open: async slnxPath => {
                        await this.openSolution(slnxPath);
                        await vscode.commands.executeCommand('shinobi.internal.refreshSolution');
                    },
                }).catch(error => log.error('Error offering the .slnx conversion:', error));
            }
            offerLegacyConfigMove(solutionPath, 'open').catch(error => log.error('Error offering the NuGet.Config move:', error));
            offerNuGetV3Migration(solutionPath).catch(error => log.error('Error offering the nuget.org V3 address:', error));
            log.info(`Initialized solution: ${path.basename(solutionPath)}`);

            return solution;
        } catch (error) {
            log.error(`Error opening ${requested}:`, error);
            return null;
        }
    }

    private static solutionClosed(solution: Solution, requested: string, temporary: boolean): void {
        if (this.activeSolution !== solution) {
            return;
        }
        log.info(`${path.basename(solution.solutionPath)} was deleted, the solution is closed`);
        this.closed = { solutionPath: solution.solutionPath, requested, temporary };
        this.setActiveSolution(undefined);
    }

    /** The file of the solution that closed because it was deleted, while no other solution is open */
    static get closedSolutionPath(): string | undefined {
        return this.activeSolution ? undefined : this.closed?.solutionPath;
    }

    /**
     * A solution file was created or changed on disk: when it is the file of the solution that closed because it was deleted, that
     * solution opens again (as it was opened: its filter, a temporary solution) and this returns it; otherwise undefined. A second
     * event while it opens gets the same opening, so the solution opens once.
     */
    static reopenIfReappeared(filePath: string): Promise<Solution | null> | undefined {
        if (this.reopening) {
            return samePath(this.reopening.solutionPath, filePath) ? this.reopening.opening : undefined;
        }
        const closed = this.closed;
        if (this.activeSolution || !closed || !samePath(closed.solutionPath, filePath) || !fs.existsSync(closed.solutionPath)) {
            return undefined;
        }
        log.info(`${path.basename(closed.solutionPath)} is back, opening it again`);
        const opening = this.openSolution(closed.requested, { temporary: closed.temporary }).finally(() => {
            if (this.reopening?.opening === opening) {
                this.reopening = undefined;
            }
        });
        this.reopening = { solutionPath: closed.solutionPath, opening };
        return opening;
    }

    /** `name`: the file name shown, e.g. `App.slnx` or `Web.slnf (App.slnx)` */
    private static reportLoadError(name: string, error: unknown): void {
        const reason = error instanceof Error ? error.message : String(error);
        const message = t('Could not load {0}: {1}', name, reason);
        log.error(message);
        if (message !== this.lastLoadError) {
            this.lastLoadError = message;
            const showLog = t('Show Log');
            vscode.window.showErrorMessage(message, showLog).then(choice => {
                if (choice === showLog) {
                    void vscode.commands.executeCommand('shinobi.showLog');
                }
            });
        }
    }

    /**
     * Runs an opening of a solution. When it disposed the active solution and set no new one (it failed to load, or found none),
     * the listeners hear once more, with no active solution and `switching` false, at its end.
     */
    private static async inSwitch<T>(open: () => Promise<T>): Promise<T> {
        this.switchDepth++;
        try {
            return await open();
        } finally {
            this.switchDepth--;
            if (this.switchDepth === 0 && this.replacing) {
                this.setActiveSolution(undefined);
            }
        }
    }

    /** Within an opening (`inSwitch`): disposes the active solution; the listeners hear no active solution, with `switching` true */
    private static replaceActiveSolution(): void {
        if (this.activeSolution) {
            this.activeSolution.dispose();
            this.setActiveSolution(undefined, true);
        }
    }

    /**
     * Another solution is being opened in place of the one that was active: the moment without an active solution is not a closed
     * solution. The listeners hear again when it ends, with the new solution, or without one (and `switching` false) when it did not load.
     */
    static get switching(): boolean {
        return this.replacing;
    }

    private static setActiveSolution(solution: Solution | undefined, replacing = false): void {
        this.activeSolution = solution;
        this.replacing = replacing;
        for (const listener of [...this.activeSolutionListeners]) {
            try {
                listener();
            } catch (error) {
                log.error('A listener failed after the active solution changed:', error);
            }
        }
    }

    /** Called whenever a solution is opened or closed */
    static onDidChangeActiveSolution(listener: () => void): { dispose(): void } {
        this.activeSolutionListeners.add(listener);
        return { dispose: () => { this.activeSolutionListeners.delete(listener); } };
    }

    /**
     * Gets the currently active solution instance
     */
    static getActiveSolution(): Solution | undefined {
        return this.activeSolution;
    }

    /**
     * Disposes the active solution and clears cache
     */
    static dispose(): void {
        this.closed = undefined;
        if (this.activeSolution) {
            this.activeSolution.dispose();
            this.setActiveSolution(undefined);
        }
    }

    /**
     * Get all target frameworks from projects in the solution
     */
    static getAllFrameworks(solutionFile: SolutionFile): string[] {
        const allFrameworks = new Set<string>();

        for (const project of solutionFile.projects) {
            if (SolutionFileParser.isDotNetProject(project) && project.targetFrameworks) {
                project.targetFrameworks.forEach(f => allFrameworks.add(f));
            }
        }

        return Array.from(allFrameworks).sort();
    }

    /**
     * Whether a framework is a current .NET (`net5.0` and later): listed before .NET Framework, .NET Standard and .NET Core 3.1 and
     * older, which the menu marks as legacy
     */
    static isFrameworkSupported(framework: string): boolean {
        return /^net([5-9]|\d{2,})\.\d+(-[a-z0-9.]+)?$/i.test(framework);
    }

    /**
     * Get user-friendly display name for framework with support status
     */
    static getFrameworkDisplayName(framework: string): string {
        const frameworkInfo: { [key: string]: { name: string, status?: string } } = {
            // Current supported frameworks (as of 2024/2025/2026)
            'net8.0': { name: '.NET 8.0 (LTS)', status: '✅ Supported until November 2026' },
            'net9.0': { name: '.NET 9.0', status: '✅ Supported until November 2026' },
            'net10.0': { name: '.NET 10.0 (LTS)', status: '✅ Supported until November 2028' },

            // Out of support modern frameworks
            'net7.0': { name: '.NET 7.0', status: '⚠️ End of life May 2024' },
            'net6.0': { name: '.NET 6.0 (LTS)', status: '⚠️ End of life Nov 2024' },
            'net5.0': { name: '.NET 5.0', status: '❌ End of life May 2022' },

            // Legacy .NET Core (all out of support)
            'netcoreapp3.1': { name: '.NET Core 3.1 (LTS)', status: '❌ End of life Dec 2022' },
            'netcoreapp3.0': { name: '.NET Core 3.0', status: '❌ End of life Mar 2020' },
            'netcoreapp2.2': { name: '.NET Core 2.2', status: '❌ End of life Dec 2019' },
            'netcoreapp2.1': { name: '.NET Core 2.1 (LTS)', status: '❌ End of life Aug 2021' },
            'netcoreapp2.0': { name: '.NET Core 2.0', status: '❌ End of life Oct 2018' },
            'netcoreapp1.1': { name: '.NET Core 1.1', status: '❌ End of life Jun 2019' },
            'netcoreapp1.0': { name: '.NET Core 1.0', status: '❌ End of life Jun 2019' },

            // .NET Framework (still supported but legacy)
            'net4.8.1': { name: '.NET Framework 4.8.1', status: '🔶 Legacy - consider upgrading' },
            'net4.8': { name: '.NET Framework 4.8', status: '🔶 Legacy - consider upgrading' },
            'net4.7.2': { name: '.NET Framework 4.7.2', status: '🔶 Legacy - consider upgrading' },
            'net4.7.1': { name: '.NET Framework 4.7.1', status: '🔶 Legacy - consider upgrading' },
            'net4.7': { name: '.NET Framework 4.7', status: '🔶 Legacy - consider upgrading' },
            'net4.6.2': { name: '.NET Framework 4.6.2', status: '🔶 Legacy - consider upgrading' },
            'net4.6.1': { name: '.NET Framework 4.6.1', status: '🔶 Legacy - consider upgrading' },
            'net4.6': { name: '.NET Framework 4.6', status: '🔶 Legacy - consider upgrading' },
            'net4.5.2': { name: '.NET Framework 4.5.2', status: '❌ Out of support' },
            'net4.5.1': { name: '.NET Framework 4.5.1', status: '❌ Out of support' },
            'net4.5': { name: '.NET Framework 4.5', status: '❌ Out of support' },
            'net4.0': { name: '.NET Framework 4.0', status: '❌ Out of support' },
            'net3.5': { name: '.NET Framework 3.5', status: '❌ Out of support' },
            'net2.0': { name: '.NET Framework 2.0', status: '❌ Out of support' },

            // .NET Standard (current)
            'netstandard2.1': { name: '.NET Standard 2.1' },
            'netstandard2.0': { name: '.NET Standard 2.0' },
            'netstandard1.6': { name: '.NET Standard 1.6', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.5': { name: '.NET Standard 1.5', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.4': { name: '.NET Standard 1.4', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.3': { name: '.NET Standard 1.3', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.2': { name: '.NET Standard 1.2', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.1': { name: '.NET Standard 1.1', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.0': { name: '.NET Standard 1.0', status: '🔶 Consider netstandard2.0+' }
        };

        const info = frameworkInfo[framework];
        if (info) {
            return info.status ? `${info.name} - ${info.status}` : info.name;
        }

        return framework;
    }

}