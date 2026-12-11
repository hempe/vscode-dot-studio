import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { Settings } from '../../shared/settings';
import { CoverageReport, coverageCounts, LineCoverage, mergeCoverage, parseCobertura } from './cobertura';
import { clearsCoverageForFileChange, clearsCoverageForTask, isHotReloadTerminal } from './coverageClearing';
import { isCoverageReport, reportFolderName, reportWatchGlob } from './reportFiles';

const log = logger('TestCoverage');

/** VS Code's "Test: Clear Coverage" (the Test Coverage view's toolbar): closes the coverage shown in editors and the view */
export const CLEAR_COVERAGE_COMMAND = 'testing.coverage.close';

/** Source files whose change on disk makes coverage stale */
const SOURCE_FILES = '**/*.{cs,vb,fs,razor,cshtml,xaml}';

/** How long the coverage reports of a script may keep coming before they are shown (a run writes one per project and framework) */
const REPORTS_QUIET_MS = 3000;

/** How often and how long a new report folder is searched */
const SEARCH_INTERVAL_MS = 5000;
const SEARCH_MS = 30 * 60 * 1000;

/** The files below a folder */
function filesBelow(folder: string): string[] {
    let entries: fs.Dirent[] = [];
    try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
        return [];
    }
    return entries.flatMap(entry => entry.isDirectory() ? filesBelow(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
}

/** After this long without new reports, the next report starts a new set instead of adding to the last */
const REPORTS_SESSION_MS = 5 * 60 * 1000;

/** What the Test Explorer gives coverage to; replaced in tests */
export interface CoverageSink extends vscode.Disposable {
    /** Adds the report to the run (its files to VS Code's coverage view once the run ends) */
    add(run: vscode.TestRun, report: CoverageReport): void;
    /** Closes the coverage shown (a normal test run starts) */
    clear(reason: string): void;
}

/**
 * Coverage in VS Code's coverage view and editors: the reports of Run with Coverage, and the Cobertura files a script writes
 * (`shinobi.tests.coverageReports`). Shown coverage is cleared when it no longer fits the code: a build, rebuild or
 * clean, a debug or run start (F5, Ctrl+F5, Hot Reload), a normal test run, source files changed on disk (a pull, a
 * branch switch); not editing.
 */
export class CoverageView implements CoverageSink {
    private readonly lines = new WeakMap<vscode.FileCoverage, ReadonlyMap<number, LineCoverage>>();
    private readonly disposables: vscode.Disposable[] = [];
    /** Paths the editor saved and when: their change on disk is editing, not a pull */
    private readonly ownSaves = new Map<string, number>();
    /** Coverage of ours is shown (since the last clear) */
    private shown = false;
    private reportsWatcher: vscode.Disposable | undefined;
    private readonly reportFiles = new Set<string>();
    private reportsTimer: NodeJS.Timeout | undefined;
    private lastReportAt = 0;
    /** New report folders searched every few seconds, with when they stop being searched */
    private readonly searches = new Map<string, { timer: NodeJS.Timeout; until: number; seen: Map<string, number> }>();

    constructor(private readonly controller: vscode.TestController, private readonly profile: vscode.TestRunProfile) {
        profile.loadDetailedCoverage = async (_run, file) => this.details(file);
        const sources = vscode.workspace.createFileSystemWatcher(SOURCE_FILES);
        const changed = (uri: vscode.Uri) => {
            if (this.shown && clearsCoverageForFileChange(uri.fsPath, this.ownSaves, Date.now())) {
                this.clear(`${uri.fsPath} changed on disk`);
            }
        };
        this.disposables.push(
            sources,
            sources.onDidChange(changed),
            sources.onDidCreate(changed),
            sources.onDidDelete(changed),
            vscode.workspace.onWillSaveTextDocument(event => {
                const now = Date.now();
                for (const [file, at] of this.ownSaves) {
                    if (now - at > 60000) {
                        this.ownSaves.delete(file);
                    }
                }
                this.ownSaves.set(event.document.uri.fsPath, now);
            }),
            vscode.tasks.onDidStartTask(event => {
                if (clearsCoverageForTask(event.execution.task.definition, event.execution.task.name)) {
                    this.clear(`${event.execution.task.name} started`);
                }
            }),
            vscode.debug.onDidStartDebugSession(session => this.clear(`${session.name} started`)),
            vscode.window.onDidOpenTerminal(terminal => {
                if (isHotReloadTerminal(terminal.name)) {
                    this.clear(`${terminal.name} started`);
                }
            }),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration('shinobi.tests.coverageReports')) {
                    this.watchReports();
                }
            }),
        );
        this.watchReports();
    }

    add(run: vscode.TestRun, report: CoverageReport): void {
        let files = 0;
        for (const [file, lines] of report) {
            if (lines.size === 0 || !fs.existsSync(file)) {
                continue;
            }
            const counts = coverageCounts(lines);
            const coverage = new vscode.FileCoverage(vscode.Uri.file(file), new vscode.TestCoverageCount(counts.covered, counts.total),
                counts.branches > 0 ? new vscode.TestCoverageCount(counts.branchesCovered, counts.branches) : undefined);
            this.lines.set(coverage, lines);
            run.addCoverage(coverage);
            files++;
        }
        if (files > 0) {
            this.shown = true;
        }
        log.info(`Coverage of ${files} file(s) added`);
    }

    clear(reason: string): void {
        if (!this.shown) {
            return;
        }
        this.shown = false;
        // A script's next reports start a new set
        this.reportFiles.clear();
        log.info(`Clearing coverage: ${reason}`);
        void vscode.commands.executeCommand(CLEAR_COVERAGE_COMMAND).then(undefined, error => log.warn(`${CLEAR_COVERAGE_COMMAND} failed:`, error));
    }

    /** The lines of a file as VS Code shows them: covered or not, with the branches of lines that have any */
    private details(file: vscode.FileCoverage): vscode.FileCoverageDetail[] {
        const lines = this.lines.get(file);
        if (!lines) {
            return [];
        }
        let text: string[] = [];
        try {
            text = fs.readFileSync(file.uri.fsPath, 'utf8').split(/\r?\n/);
        } catch {
            // Gone since the run: whole lines without their lengths
        }
        return [...lines].sort(([a], [b]) => a - b).map(([number, line]) => {
            const content = text[number - 1] ?? '';
            const start = content.length - content.trimStart().length;
            const location = content ? new vscode.Range(number - 1, start, number - 1, content.trimEnd().length) : new vscode.Position(number - 1, 0);
            const branches = line.branches
                ? Array.from({ length: line.branches.total }, (_, index) => new vscode.BranchCoverage(index < line.branches!.covered ? 1 : 0))
                : undefined;
            return new vscode.StatementCoverage(line.hits, location, branches);
        });
    }

    /** Watches the Cobertura files of `shinobi.tests.coverageReports` */
    private watchReports(): void {
        this.reportsWatcher?.dispose();
        this.reportsWatcher = undefined;
        const glob = Settings.coverageReports();
        if (!glob) {
            return;
        }
        // The file name anywhere, the whole glob checked here (see reportWatchGlob)
        const watcher = vscode.workspace.createFileSystemWatcher(reportWatchGlob(glob), false, false, true);
        const found = (uri: vscode.Uri) => {
            const folder = vscode.workspace.getWorkspaceFolder(uri);
            if (!folder || !isCoverageReport(path.relative(folder.uri.fsPath, uri.fsPath), glob)) {
                return;
            }
            log.debug(`Coverage report ${uri.fsPath} written`);
            const now = Date.now();
            if (now - this.lastReportAt > REPORTS_SESSION_MS) {
                this.reportFiles.clear();
            }
            this.lastReportAt = now;
            this.reportFiles.add(uri.fsPath);
            clearTimeout(this.reportsTimer);
            this.reportsTimer = setTimeout(() => this.showReports(), REPORTS_QUIET_MS);
        };
        const disposables = [watcher, watcher.onDidCreate(found), watcher.onDidChange(found)];
        // A new TestResults folder: the watcher may not report what is written into the folders created in it (see reportFolderName)
        const folderName = reportFolderName(glob);
        if (folderName) {
            const folders = vscode.workspace.createFileSystemWatcher(`**/${folderName}`, false, true, true);
            disposables.push(folders, folders.onDidCreate(uri => this.search(uri.fsPath, found)));
        }
        this.reportsWatcher = vscode.Disposable.from(...disposables, { dispose: () => this.stopSearches() });
    }

    /** Looks for reports in a new folder every few seconds for a while (a script's tests take time); a new or rewritten one is `found` */
    private search(folder: string, found: (uri: vscode.Uri) => void): void {
        const existing = this.searches.get(folder);
        if (existing) {
            existing.until = Date.now() + SEARCH_MS;
            return;
        }
        log.debug(`Searching the new folder ${folder} for coverage reports`);
        const seen = new Map<string, number>();
        const look = () => {
            const search = this.searches.get(folder);
            if (!search || Date.now() > search.until || !fs.existsSync(folder)) {
                clearInterval(search?.timer);
                this.searches.delete(folder);
                return;
            }
            for (const file of filesBelow(folder)) {
                const modified = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
                if (modified !== undefined && seen.get(file) !== modified) {
                    seen.set(file, modified);
                    found(vscode.Uri.file(file));
                }
            }
        };
        this.searches.set(folder, { timer: setInterval(look, SEARCH_INTERVAL_MS), until: Date.now() + SEARCH_MS, seen });
    }

    private stopSearches(): void {
        this.searches.forEach(search => clearInterval(search.timer));
        this.searches.clear();
    }

    /** Shows the reports a script wrote (all of its last run, merged) as a test run with coverage only */
    private showReports(): void {
        const reports: CoverageReport[] = [];
        for (const file of this.reportFiles) {
            try {
                reports.push(parseCobertura(fs.readFileSync(file, 'utf8'), fs.existsSync));
            } catch {
                this.reportFiles.delete(file);
            }
        }
        if (reports.length === 0) {
            return;
        }
        log.info(`Showing ${reports.length} coverage report(s) written outside the Test Explorer`);
        const run = this.controller.createTestRun(new vscode.TestRunRequest(undefined, undefined, this.profile), t('Coverage from TestResults'), false);
        this.add(run, mergeCoverage(reports));
        run.end();
    }

    dispose(): void {
        clearTimeout(this.reportsTimer);
        this.reportsWatcher?.dispose();
        this.disposables.forEach(disposable => disposable.dispose());
    }
}
