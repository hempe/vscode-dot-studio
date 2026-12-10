import type * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { logger } from '../../core/logger';
import { privateTempDir } from '../../core/privateTemp';
import { solutionFilterContent } from './solutionFilter';

const log = logger('UnloadedProjects');

const STATE_KEY = 'shinobi.unloadedProjects';
const SESSIONS_KEY = 'shinobi.filterSessions';

interface FilterSession { readonly hash: string; readonly unloaded: string[]; readonly known?: string[] }
interface OpenFilter {
    readonly filterPath: string;
    readonly filterProjects: string[];
    readonly hash: string;
    /** The solution's projects; undefined while the solution is still loading (prepared, not completed) */
    known: string[] | undefined;
}

export { solutionFilterContent };

/**
 * Projects the user unloaded, like Visual Studio's Unload Project: they stay in the tree, greyed out,
 * and solution builds skip them (through a solution filter) until they are reloaded. Remembered per
 * workspace and solution.
 */
export class UnloadedProjects {
    private static state: vscode.Memento | undefined;
    private static readonly listeners = new Set<() => void>();

    /** Fires when a project is unloaded or reloaded */
    static onDidChange(listener: () => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    private static readonly openFilters = new Map<string, OpenFilter>();
    /** The sessions as last written: `list` must see them before the Memento's update has finished */
    private static sessionCache: Record<string, FilterSession> | undefined;

    static initialize(state: vscode.Memento): void {
        this.state = state;
        this.sessionCache = undefined;
    }

    /**
     * A solution filter opens for the solution, before its projects are created: until `completeFilter`, a project is unloaded when the
     * remembered session says so or, without one, when the filter does not have it (so MSBuild never evaluates the others).
     * Does not notify (see `openFilter`).
     */
    static prepareFilter(solutionPath: string, filterPath: string, filterProjects: readonly string[], hash: string): void {
        const open: OpenFilter = { filterPath: path.normalize(filterPath), filterProjects: filterProjects.map(p => path.normalize(p)), hash, known: undefined };
        this.openFilters.set(path.normalize(solutionPath), open);
    }

    /**
     * The solution of a prepared filter has loaded: its unloaded projects are the session's list (all projects minus the filter's, or what
     * the user changed since, if the filter file is still the same), the plain per-solution list stays as it was.
     */
    static completeFilter(solutionPath: string, allProjects: readonly string[]): void {
        const open = this.openFilters.get(path.normalize(solutionPath));
        if (!open) {
            return;
        }
        const unloaded = this.unloadedOf(open, allProjects);
        open.known = allProjects.map(p => path.normalize(p));
        this.writeSession(open, unloaded).catch(error => log.warn('Could not remember the filter session:', error));
    }

    /**
     * A solution filter is open for the solution (`prepareFilter` and `completeFilter` in one). Does not notify: the solution opening it
     * calls `notify` once it is the active one.
     */
    static openFilter(solutionPath: string, filterPath: string, filterProjects: readonly string[], allProjects: readonly string[], hash: string): void {
        this.prepareFilter(solutionPath, filterPath, filterProjects, hash);
        this.completeFilter(solutionPath, allProjects);
    }

    /**
     * Which of the projects a filter unloads: those the remembered session (of the same filter file) has unloaded, and those the solution
     * got after the session was written that the filter does not have, like Visual Studio's; without a session, all the filter does not have
     */
    private static unloadedOf(open: OpenFilter, projects: readonly string[]): string[] {
        const inFilter = new Set(open.filterProjects);
        const session = this.sessions()[open.filterPath];
        const normalized = projects.map(p => path.normalize(p));
        if (session && session.hash === open.hash) {
            const before = new Set(session.known ?? []);
            const unloaded = new Set(session.unloaded);
            return normalized.filter(p => unloaded.has(p) || (!before.has(p) && !inFilter.has(p)));
        }
        return normalized.filter(p => !inFilter.has(p));
    }

    /**
     * The solution's projects now (it was read again, a project was added or removed): an open filter's session knows them (a project
     * added while the filter is open stays loaded next time), and unloaded projects that left the solution are forgotten.
     * `notify`: the listeners hear of it (not while the solution is still loading)
     */
    static syncProjects(solutionPath: string, projects: readonly string[], notify: boolean): void {
        const key = path.normalize(solutionPath);
        const current = projects.map(p => path.normalize(p));
        const inSolution = new Set(current);
        const before = this.list(key);
        const unloaded = before.filter(p => inSolution.has(p));
        const open = this.openFilters.get(key);
        let changed = unloaded.length !== before.length;
        if (open) {
            if (!open.known) {
                return; // completeFilter decides
            }
            const knownChanged = open.known.length !== current.length || open.known.some(p => !inSolution.has(p));
            if (!changed && !knownChanged) {
                return;
            }
            changed = true;
            open.known = current;
            this.writeSession(open, unloaded).catch(error => log.warn('Could not remember the filter session:', error));
        } else if (changed) {
            this.writePlain(key, unloaded).catch(error => log.warn('Could not remember the unloaded projects:', error));
        }
        if (changed && notify) {
            this.notify();
        }
    }

    /** Whether a filter was open; does not notify (see `openFilter`) */
    static closeFilter(solutionPath: string): boolean {
        return this.openFilters.delete(path.normalize(solutionPath));
    }

    /** Tells the listeners the unloaded projects changed (after `openFilter` / `closeFilter`, once the solution is active) */
    static notify(): void {
        this.listeners.forEach(listener => listener());
    }

    static activeFilter(solutionPath: string): { filterPath: string; filterProjects: string[] } | undefined {
        const open = this.openFilters.get(path.normalize(solutionPath));
        return open && { filterPath: open.filterPath, filterProjects: open.filterProjects };
    }

    private static sessions(): Record<string, FilterSession> {
        this.sessionCache ??= this.state?.get<Record<string, FilterSession>>(SESSIONS_KEY) ?? {};
        return this.sessionCache;
    }

    private static async writeSession(open: OpenFilter, unloaded: string[]): Promise<void> {
        const next = { ...this.sessions(), [open.filterPath]: { hash: open.hash, unloaded, known: open.known ?? [] } };
        this.sessionCache = next;
        await this.state?.update(SESSIONS_KEY, next);
    }

    private static all(): Record<string, string[]> {
        return this.state?.get<Record<string, string[]>>(STATE_KEY) ?? {};
    }

    static list(solutionPath: string): string[] {
        const key = path.normalize(solutionPath);
        const open = this.openFilters.get(key);
        if (open) {
            return open.known ? this.sessions()[open.filterPath]?.unloaded ?? [] : [];
        }
        return this.all()[key] ?? [];
    }

    static isUnloaded(solutionPath: string, projectPath: string): boolean {
        const open = this.openFilters.get(path.normalize(solutionPath));
        if (open && !open.known) {
            return this.unloadedOf(open, [projectPath]).length > 0;
        }
        return this.list(solutionPath).includes(path.normalize(projectPath));
    }

    static async setUnloaded(solutionPath: string, projectPath: string, unloaded: boolean): Promise<void> {
        await this.setUnloadedMany(solutionPath, [projectPath], unloaded);
    }

    /** Several projects at once (a multi-selection), one notification */
    static async setUnloadedMany(solutionPath: string, projectPaths: readonly string[], unloaded: boolean): Promise<void> {
        const key = path.normalize(solutionPath);
        const changed = new Set(projectPaths.map(p => path.normalize(p)));
        const rest = this.list(key).filter(p => !changed.has(p));
        const next = unloaded ? [...rest, ...changed] : rest;
        const open = this.openFilters.get(key);
        if (open) {
            await this.writeSession(open, next);
        } else {
            await this.writePlain(key, next);
        }
        this.listeners.forEach(listener => listener());
    }

    private static async writePlain(key: string, unloaded: readonly string[]): Promise<void> {
        const all = { ...this.all() };
        if (unloaded.length > 0) {
            all[key] = [...unloaded];
        } else {
            delete all[key];
        }
        await this.state?.update(STATE_KEY, all);
    }

    /** A saved temporary solution: its unloaded projects move to the saved file */
    static async rename(from: string, to: string): Promise<void> {
        const all = { ...this.all() };
        const list = all[path.normalize(from)];
        if (!list) {
            return;
        }
        delete all[path.normalize(from)];
        all[path.normalize(to)] = list;
        await this.state?.update(STATE_KEY, all);
        this.listeners.forEach(listener => listener());
    }

    static filterPath(solutionPath: string): string {
        const id = crypto.createHash('sha1').update(path.normalize(solutionPath)).digest('hex').slice(0, 12);
        return path.join(privateTempDir('slnf', id), `${path.basename(solutionPath, path.extname(solutionPath))}.slnf`);
    }

    /**
     * What `dotnet build` etc. should get for the solution: the solution itself, or while projects
     * are unloaded (or unavailable: their file is missing) a solution filter with the others (written to the temp folder, MSBuild resolves the solution's own directory and properties).
     */
    static buildTarget(solutionPath: string, projectPaths: Iterable<string>): string {
        const projects = [...projectPaths];
        // Unloaded, or unavailable (the project file is missing, Visual Studio skips such a project): left out of the build
        const skipped = new Set([...this.list(solutionPath), ...projects.filter(project => !fs.existsSync(project)).map(project => path.normalize(project))]);
        if (skipped.size === 0) {
            return solutionPath;
        }
        let filterPath = '';
        try {
            filterPath = this.filterPath(solutionPath);
            const loaded = projects.filter(project => !skipped.has(path.normalize(project)));
            const content = solutionFilterContent(solutionPath, loaded);
            if (!fs.existsSync(filterPath) || fs.readFileSync(filterPath, 'utf8') !== content) {
                fs.mkdirSync(path.dirname(filterPath), { recursive: true });
                fs.writeFileSync(filterPath, content);
            }
            return filterPath;
        } catch (error) {
            log.warn(`Could not write the solution filter${filterPath ? ` ${filterPath}` : ''}, building the whole solution:`, error);
            return solutionPath;
        }
    }
}
