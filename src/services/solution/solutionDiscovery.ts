import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { sln } from '../../core/utils';
import { shouldSkipDirectory } from '../../core/constants';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { takePendingOpen } from './pendingOpen';
import { findProjectFiles } from './tempSolution';
import { isSolutionFilter } from './solutionFilter';
import { upperCaseDrive } from '../../core/windowsPath';

/** What the Solution Explorer opens: a solution file, or a temporary solution with these projects */
export type DiscoveredSolution =
    | { kind: 'solution'; solutionPath: string }
    | { kind: 'temporary'; key: string; name: string; projects: string[] };

const SELECTED_KEY = 'shinobi.solution.selected';
const log = logger('SolutionDiscovery');

export class SolutionDiscovery {
    private static state: vscode.Memento | undefined;
    private static globalState: vscode.Memento | undefined;
    /**
     * The solutions offered when the pick was closed without a choice (#212): not asked again for the same ones in this window (each
     * tree refresh discovers again), only when the solution files change or with Open Solution...
     */
    private static dismissed: string | undefined;
    /** The pick open now: the solutions offered and its answer */
    private static asking: { offered: string; answer: Promise<string | null> } | undefined;

    /** Workspace state, where the chosen solution is remembered; global state, where a file opened without a folder waits for its window */
    static initialize(state: vscode.Memento, globalState?: vscode.Memento): void {
        this.state = state;
        this.globalState = globalState;
        this.dismissed = undefined;
        this.asking = undefined;
    }

    /**
     * What to open in the workspace (#142): a file opened without a folder (the window moved to its folder), else the solution chosen
     * before, else a solution directly in an opened folder (several: asked once, remembered). A folder with solutions only in its
     * subfolders is a plain folder: nothing opens, nothing is asked or shown, the tree offers Open Solution.... A folder without any
     * solution but with project files opens them as Visual Studio's temporary solution (#84); with neither, nothing happens either.
     */
    static async discover(workspaceRoots: readonly string[]): Promise<DiscoveredSolution | null> {
        const pending = workspaceRoots[0] && this.globalState ? await takePendingOpen(this.globalState, workspaceRoots[0]) : undefined;
        if (pending && (sln(pending) || isSolutionFilter(pending))) {
            await this.remember(pending);
            return { kind: 'solution', solutionPath: pending };
        }
        if (pending) {
            return { kind: 'temporary', key: pending, name: path.parse(pending).name, projects: [pending] };
        }
        let none = false;
        const solutionPath = await this.discoverAndSelectSolution(workspaceRoots, () => { none = true; });
        if (solutionPath) {
            return { kind: 'solution', solutionPath };
        }
        if (!none) {
            return null; // several solutions and none picked
        }
        // Per folder of a multi-root workspace: one with solutions in its subfolders is a plain folder and lends no projects
        const perRoot = await Promise.all(workspaceRoots.map(async root =>
            (await this.findSolutionFiles(root)).length > 0 ? { root, projects: [] } : { root, projects: await findProjectFiles(root) }));
        const withProjects = perRoot.filter(entry => entry.projects.length > 0);
        if (withProjects.length === 0) {
            return null;
        }
        const key = withProjects[0].root;
        return { kind: 'temporary', key, name: path.basename(key), projects: withProjects.flatMap(entry => entry.projects) };
    }

    /** Nothing remembered: the next discovery looks in the folders again (a remembered filter that no longer opens) */
    static async forget(): Promise<void> {
        await this.state?.update(SELECTED_KEY, undefined);
    }

    /** The solution remembered for this workspace (chosen from several, or with Open Solution...), if any */
    static remembered(): string | undefined {
        return this.state?.get<string>(SELECTED_KEY);
    }

    /** The solution to open next time (chosen from several, or with Open Solution...) */
    static async remember(solutionPath: string): Promise<void> {
        await this.state?.update(SELECTED_KEY, solutionPath);
    }

    /**
     * The solution files of a folder: those directly in it, else those in its subfolders (src/App.sln),
     * up to `maxDepth` folders down, shallow ones first. Build output, dependencies and hidden folders are skipped.
     */
    static async findSolutionFiles(root: string, maxDepth = 3): Promise<string[]> {
        return this.findFiles(root, maxDepth, name => sln(name) !== undefined);
    }

    /** The solution filters (.slnf) of a folder, found like `findSolutionFiles` (Open Solution lists them; discovery never opens one) */
    static async findSolutionFilters(root: string, maxDepth = 3): Promise<string[]> {
        return this.findFiles(root, maxDepth, isSolutionFilter);
    }

    private static async findFiles(root: string, maxDepth: number, match: (name: string) => boolean): Promise<string[]> {
        const collected: string[] = [];
        let level = [root];
        for (let depth = 0; depth <= maxDepth && level.length > 0; depth++) {
            const found: string[] = [];
            const next: string[] = [];
            for (const dir of level) {
                let entries: fs.Dirent[];
                try {
                    entries = await fs.promises.readdir(dir, { withFileTypes: true });
                } catch {
                    continue;
                }
                for (const entry of entries) {
                    if (entry.isFile() && match(entry.name)) {
                        found.push(path.join(dir, entry.name));
                    } else if (entry.isDirectory() && !entry.name.startsWith('.') && !shouldSkipDirectory(entry.name)) {
                        next.push(path.join(dir, entry.name));
                    }
                }
            }
            // The opened folder's own files win, like opening a repository root in Visual Studio
            if (depth === 0 && found.length > 0) {
                return found.sort((a, b) => a.localeCompare(b));
            }
            level = next;
            if (depth > 0) {
                collected.push(...found.sort((a, b) => a.localeCompare(b)));
            }
        }
        return collected;
    }

    /**
     * Shows a UI to let user select which solution to open when multiple exist
     */
    static async selectSolution(availableSolutions: string[]): Promise<string | null> {
        const items = availableSolutions.map(solutionPath => ({
            label: path.basename(solutionPath),
            description: upperCaseDrive(path.dirname(solutionPath)),
            solutionPath
        }));

        const selected = await vscode.window.showQuickPick(items, {
            placeHolder: t('Select a solution to open'),
            title: t('Multiple Solution Files Found')
        });

        return selected?.solutionPath || null;
    }

    /**
     * The solution to open: the one chosen before (from several, or with Open Solution...) while it exists, else the solutions directly
     * in the opened folders (all folders of a multi-root workspace): one opens, several are asked for once and remembered (the pick closed
     * without a choice: not asked again until the solution files change, #212). Solutions in
     * subfolders do not count (#142); `onNone` runs when no folder has one directly in it.
     */
    static async discoverAndSelectSolution(workspaceRoots: string | readonly string[], onNone: () => void = () => undefined): Promise<string | null> {
        const remembered = this.state?.get<string>(SELECTED_KEY);
        if (remembered && fs.existsSync(remembered)) {
            return remembered;
        }
        const roots = typeof workspaceRoots === 'string' ? [workspaceRoots] : workspaceRoots;
        const found = (await Promise.all(roots.map(root => this.findSolutionFiles(root, 0)))).flat();
        if (found.length === 0) {
            onNone();
            return null;
        }
        if (found.length === 1) {
            return found[0];
        }
        const offered = found.join('\n');
        if (offered === this.dismissed) {
            return null;
        }
        // Asked already, the pick still open (a second refresh of the tree meanwhile): its answer, not a second pick that would come up
        // again after the first one was closed (Windows CI, run 51750909277)
        if (this.asking?.offered === offered) {
            return this.asking.answer;
        }
        log.info(`Several solutions, asking which one: ${found.join(', ')} (closed before: ${this.dismissed?.split('\n').join(', ') ?? 'none'})`);
        const answer = this.ask(found, offered);
        this.asking = { offered, answer };
        try {
            return await answer;
        } finally {
            if (this.asking?.answer === answer) {
                this.asking = undefined;
            }
        }
    }

    private static async ask(found: string[], offered: string): Promise<string | null> {
        const selected = await this.selectSolution(found);
        if (selected) {
            await this.remember(selected);
        } else {
            log.info('The pick of the solution was closed without a choice: not asked again for the same solutions');
            this.dismissed = offered;
        }
        return selected;
    }
}
