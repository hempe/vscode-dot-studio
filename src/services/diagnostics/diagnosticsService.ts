import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { DiagnosticCounts } from '../../types';
import { FileCounts, normalizePath } from './diagnosticsRollup';
import { SimpleDebounceManager } from '../shared/debounceManager';
import { affectsSeverityFilter, readSeverityFilter, SeverityFilter } from './diagnosticsFilter';
import { LIVE_EXTENSIONS, LiveDiagnostics, PROJECT_SUFFIX } from './liveDiagnostics';
import { logger } from '../../core/logger';
import { isCutPath, remapCutPaths, SolutionFiles } from './cutBuildPath';
import { respellEntries } from '../shared/linkedFolders';
import { CSHARP_EXTENSIONS, ROSLYN_HOST_EXTENSION } from '../shared/csharpExtensionCheck';

const log = logger('Diagnostics');

/** Severity as listed in the Error List and the tree: infos include Roslyn's suggestions */
export type ListedSeverity = 'error' | 'warning' | 'info';

export interface ListedDiagnostic {
    readonly severity: ListedSeverity;
    readonly message: string;
    readonly code?: string;
    /** Documentation of the code: the analyzer's own link, or the docs page by prefix (CS, IDE, CA, NETSDK) */
    readonly codeUrl?: string;
    readonly range: vscode.Range;
}

const DOCS: [RegExp, (code: string) => string][] = [
    [/^CS\d+$/i, code => `https://learn.microsoft.com/dotnet/csharp/language-reference/compiler-messages/${code.toLowerCase()}`],
    [/^IDE\d+$/i, code => `https://learn.microsoft.com/dotnet/fundamentals/code-analysis/style-rules/${code.toLowerCase()}`],
    [/^CA\d+$/i, code => `https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/${code.toLowerCase()}`],
    [/^NETSDK\d+$/i, code => `https://learn.microsoft.com/dotnet/core/tools/sdk-errors/${code.toLowerCase()}`],
];

/** The docs page for a diagnostic code, where its prefix has one */
export function documentationUrl(code: string | undefined): string | undefined {
    const docs = code ? DOCS.find(([pattern]) => pattern.test(code)) : undefined;
    return docs && code ? docs[1](code) : undefined;
}

export interface FileDiagnostics {
    readonly uri: vscode.Uri;
    readonly diagnostics: readonly ListedDiagnostic[];
}

/** Deduplicated diagnostics per file, keyed by `normalizePath(uri.fsPath)` */
export type CollectedDiagnostics = ReadonlyMap<string, FileDiagnostics>;

function listedSeverity(diagnostic: vscode.Diagnostic): ListedSeverity | undefined {
    switch (diagnostic.severity) {
        case vscode.DiagnosticSeverity.Error: return 'error';
        case vscode.DiagnosticSeverity.Warning: return 'warning';
        case vscode.DiagnosticSeverity.Information: return 'info';
        // Roslyn reports suggestions (VS "Messages", the editor's ··· dots) as hints;
        // hints tagged Unnecessary only fade out unused code and are not listed in VS
        case vscode.DiagnosticSeverity.Hint:
            return diagnostic.tags?.includes(vscode.DiagnosticTag.Unnecessary) ? undefined : 'info';
    }
}

/**
 * Collects errors, warnings and messages per file. Duplicates — the same diagnostic from build
 * output and the language server, or from several target frameworks — are listed once.
 */
export function collectDiagnostics(
    entries: ReadonlyArray<readonly [vscode.Uri, readonly vscode.Diagnostic[]]>
): Map<string, FileDiagnostics> {
    const result = new Map<string, { uri: vscode.Uri; diagnostics: ListedDiagnostic[]; seen: Set<string> }>();
    for (const [uri, diagnostics] of entries) {
        if (uri.scheme !== 'file') {
            continue;
        }

        const file = normalizePath(uri.fsPath);
        for (const diagnostic of diagnostics) {
            const severity = listedSeverity(diagnostic);
            if (!severity) {
                continue;
            }

            const rawCode = typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code;
            const code = rawCode === undefined ? undefined : String(rawCode);
            const codeUrl = (typeof diagnostic.code === 'object' ? diagnostic.code.target?.toString() : undefined) ?? documentationUrl(code);
            const message = diagnostic.message.replace(PROJECT_SUFFIX, '');
            const key = [severity, diagnostic.range.start.line, code ?? '', message].join('|');

            let entry = result.get(file);
            if (!entry) {
                entry = { uri, diagnostics: [], seen: new Set() };
                result.set(file, entry);
            }
            if (!entry.seen.has(key)) {
                entry.seen.add(key);
                entry.diagnostics.push({ severity, message, code, ...(codeUrl ? { codeUrl } : {}), range: diagnostic.range });
            }
        }
    }
    return new Map([...result].map(([file, { uri, diagnostics }]) => [file, { uri, diagnostics }]));
}

/** Counts collected diagnostics per file, for the severities the filter shows */
export function countFiles(files: CollectedDiagnostics, filter: SeverityFilter): Map<string, DiagnosticCounts> {
    const result = new Map<string, DiagnosticCounts>();
    for (const [file, { diagnostics }] of files) {
        const errors = filter.errors ? diagnostics.filter(d => d.severity === 'error').length : 0;
        const warnings = filter.warnings ? diagnostics.filter(d => d.severity === 'warning').length : 0;
        const infos = filter.infos ? diagnostics.filter(d => d.severity === 'info').length : 0;
        if (errors || warnings || infos) {
            result.set(file, { errors, warnings, infos });
        }
    }
    return result;
}

/** Counts errors, warnings and infos and suggestions per file, without duplicates, for the severities the filter shows */
export function countDiagnostics(
    entries: ReadonlyArray<readonly [vscode.Uri, readonly vscode.Diagnostic[]]>,
    filter: SeverityFilter
): Map<string, DiagnosticCounts> {
    return countFiles(collectDiagnostics(entries), filter);
}

/** The files open in an editor tab (both sides of a diff), keyed by `normalizePath` */
function openTabFiles(): Set<string> {
    const files = new Set<string>();
    for (const tab of vscode.window.tabGroups.all.flatMap(group => group.tabs)) {
        const input = tab.input;
        const uris = input instanceof vscode.TabInputText ? [input.uri]
            : input instanceof vscode.TabInputTextDiff ? [input.original, input.modified] : [];
        for (const uri of uris.filter(uri => uri.scheme === 'file')) {
            files.add(normalizePath(uri.fsPath));
        }
    }
    return files;
}

/** The extensions whose language server reports on open files: C# (Microsoft's, the Open VSX one or the host), F# (Ionide) */
const LANGUAGE_SERVERS: readonly (readonly [RegExp, readonly string[]])[] = [
    [/\.cs$/i, [CSHARP_EXTENSIONS.microsoft, CSHARP_EXTENSIONS.openSource, ROSLYN_HOST_EXTENSION]],
    [/\.fsi?$/i, ['Ionide.Ionide-fsharp']],
];

/**
 * Whether a language server reports on the file while it is open (an installed, enabled extension for its language): without one,
 * another extension's diagnostics (a spell checker's) must not make the file live and hide the build's entries
 */
export function hasLanguageServer(file: string): boolean {
    return LIVE_EXTENSIONS.test(file)
        && LANGUAGE_SERVERS.some(([pattern, ids]) => pattern.test(file) && ids.some(id => vscode.extensions.getExtension(id) !== undefined));
}

/** The executable and the first argument a task runs, as far as the API tells it (a shell command line split at spaces) */
function taskCommand(execution: vscode.Task['execution']): [string, string] | undefined {
    const text = (value: string | vscode.ShellQuotedString) => typeof value === 'string' ? value : value.value;
    if (!execution) {
        return undefined;
    }
    if ('process' in execution) {
        return [execution.process, execution.args[0] ?? ''];
    }
    if ('commandLine' in execution && execution.commandLine) {
        const [, quoted, plain, first] = /^\s*(?:"([^"]+)"|(\S+))\s*(\S*)/.exec(execution.commandLine) ?? [];
        const executable = quoted ?? plain;
        return executable ? [executable, first] : undefined;
    }
    if ('command' in execution && execution.command) {
        return [text(execution.command), execution.args?.[0] ? text(execution.args[0]) : ''];
    }
    return undefined;
}

/**
 * A build: a task whose output `$msCompile` reads (also F5's pre-build), one of the Build group, or one that runs `dotnet build`
 * (`msbuild`, `test`, `run`, `publish`, `pack`) or MSBuild: tasks.json's `"problemMatcher": { "base": "$msCompile" }` does not
 * reach `problemMatchers`, which has the names only
 */
export function isBuildTask(task: Pick<vscode.Task, 'problemMatchers' | 'group'> & Partial<Pick<vscode.Task, 'execution'>>): boolean {
    if ((task.problemMatchers ?? []).some(matcher => /^\$?msCompile$/.test(matcher)) || task.group?.id === 'build') {
        return true;
    }
    const [executable, first] = taskCommand(task.execution) ?? [];
    const name = executable?.split(/[\\/]/).pop()?.replace(/\.exe$/i, '').toLowerCase();
    return name === 'msbuild' || (name === 'dotnet' && /^(build|msbuild|test|run|publish|pack)$/i.test(first ?? ''));
}

/** The solution's files, asked for a project by the path MSBuild names in a message spelled as the solution is open (#190) */
export function spelledProjects(files: SolutionFiles | undefined, spell: (fsPath: string) => string): SolutionFiles | undefined {
    return files && { filesNamed: (name, project) => files.filesNamed(name, project === undefined ? undefined : spell(project)) };
}

/** Calls `deleted` for each code file of a language server (LIVE_EXTENSIONS) deleted in the workspace, also from outside */
function watchDeletedFiles(deleted: (uri: vscode.Uri) => void): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.{cs,fs,fsi}', true, true, false);
    return vscode.Disposable.from(watcher, watcher.onDidDelete(deleted));
}

/** Keeps per-file diagnostics and counts up to date and fires `onDidChange` after each recompute */
export class DiagnosticsService implements vscode.Disposable {
    private _files: CollectedDiagnostics = new Map();
    private _counts: Map<string, DiagnosticCounts> = new Map();
    private readonly _onDidChange = new vscode.EventEmitter<void>();
    private readonly _debouncer = new SimpleDebounceManager(() => this.recompute(), 300);
    private readonly _disposables: vscode.Disposable[] = [];

    readonly onDidChange = this._onDidChange.event;

    /** Live results of open files replace the build's (Visual Studio's "Build + IntelliSense") */
    private readonly _live = new LiveDiagnostics(hasLanguageServer, fsPath => fs.existsSync(fsPath));
    /** Files whose diagnostics changed since the last recompute */
    private _changed = new Set<string>();
    /** Files open in an editor tab */
    private _open = openTabFiles();

    /**
     * @param solutionFiles the solution's files by name, for a build path cut to its file name (#70)
     * @param spellPaths gives the function that writes a reported path the way the solution is open: the build reports the real path
     * of a solution opened through a linked folder (#190), whose files are open, and belong to their projects, under the link
     */
    constructor(
        private readonly solutionFiles: () => SolutionFiles | undefined = () => undefined,
        private readonly _spellPaths: () => (fsPath: string) => string = () => fsPath => fsPath
    ) {
        this._disposables.push(
            this._onDidChange,
            vscode.languages.onDidChangeDiagnostics(event => {
                for (const uri of event.uris) {
                    if (uri.scheme === 'file') {
                        this._changed.add(normalizePath(uri.fsPath));
                    }
                }
                this._debouncer.trigger();
            }),
            // A file is open while it has a tab, as the language client sees it: it drops a file's diagnostics when its last tab
            // closes, which can be before VS Code closes the document
            vscode.window.tabGroups.onDidChangeTabs(() => {
                const open = openTabFiles();
                for (const file of this._open) {
                    if (!open.has(file)) {
                        log.debug(`closed: ${file}`);
                        this._live.closed(file);
                    }
                }
                this._open = open;
                this._debouncer.trigger();
            }),
            // An edited file: the build's entries may no longer describe it, the server's next result for it counts (#204)
            vscode.workspace.onDidChangeTextDocument(event => {
                if (event.document.uri.scheme === 'file' && event.contentChanges.length) {
                    this._live.edited(normalizePath(event.document.uri.fsPath));
                }
            }),
            // A deleted file lists no live results: an open one (#210) keeps its editor, and the server may not report again; a closed
            // one the list still shows (the C# server's loose-file result, #222) gets no diagnostics event either
            watchDeletedFiles(uri => {
                const file = normalizePath(uri.fsPath);
                if (this._open.has(file) || this._files.has(file)) {
                    log.debug(`deleted: ${uri.fsPath}`);
                    this._debouncer.trigger();
                }
            }),
            vscode.tasks.onDidStartTask(event => {
                if (isBuildTask(event.execution.task)) {
                    log.debug(`build started: ${event.execution.task.name}`);
                    this._live.buildStarted();
                    this._debouncer.trigger();
                }
            }),
            vscode.workspace.onDidChangeConfiguration(e => {
                if (affectsSeverityFilter(e)) {
                    this._debouncer.trigger();
                }
            })
        );
        this.recompute();
    }

    /** Per-file counts for the tree markers, for the severities the shared filter shows */
    get counts(): FileCounts {
        return this._counts;
    }

    /** All deduplicated errors, warnings and messages per file */
    get files(): CollectedDiagnostics {
        return this._files;
    }

    recompute(): void {
        const spell = this._spellPaths();
        const changed = new Set([...this._changed].map(file => normalizePath(spell(file))));
        this._changed = new Set();
        // A build task's path cut to its file name (`\Order.cs`, #70) goes to the file of the project MSBuild names, when it is there,
        // else to the one file of that name in the solution (in that project, when the message names it). Then a real path under a
        // linked folder goes to the path it is open by (#190). In that order: a cut path is under no folder, and what its resolution
        // gives can be a real path (the extension builds by the real path, so the project MSBuild names is the real one); the project
        // is looked up in the solution's files as it is open
        const toUri = (fsPath: string) => vscode.Uri.file(fsPath);
        const key = (file: string) => normalizePath(file);
        const files = () => spelledProjects(this.solutionFiles(), spell);
        const entries = respellEntries(remapCutPaths(vscode.languages.getDiagnostics(), fs.existsSync, toUri, path, key, files), spell, toUri, key);
        this._files = collectDiagnostics(this._live.update(entries, this._open, changed));
        this._counts = countFiles(this._files, readSeverityFilter());
        this._onDidChange.fire();
    }

    /** The solution's files changed (a project was listed by MSBuild): a cut path not found before may be found now */
    solutionFilesChanged(): void {
        if (vscode.languages.getDiagnostics().some(([uri]) => isCutPath(uri))) {
            this._debouncer.trigger();
        }
    }

    dispose(): void {
        this._debouncer.cancel();
        this._disposables.forEach(d => d.dispose());
    }
}
