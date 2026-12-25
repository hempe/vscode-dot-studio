import * as vscode from 'vscode';
import { normalizePath } from './diagnosticsRollup';

/**
 * MSBuild appends the project (or solution) it builds to each message: `... [/repo/Api/Api.csproj]`, for a multi-targeted project
 * `[...Api.csproj::TargetFramework=net8.0]`, on Windows followed by the line's `\r`. Only a project or solution file counts, so a
 * language server's message that happens to end in brackets is not taken for the build's
 */
export const PROJECT_SUFFIX = /\s+\[[^\]]+\.(?:\w*proj|sln|slnx|slnf)(?:::[^\]]*)?\]\s*$/i;

/** The source VS Code's `$msCompile` problem matcher gives its diagnostics (VS Code's own matcher: the same in VSCodium and Code - OSS) */
const BUILD_SOURCE = 'cpp';

/** The code files a language server can report on while they are open (C#: Roslyn; F#: Ionide); .vb has none in VS Code */
export const LIVE_EXTENSIONS = /\.(cs|fs|fsi)$/i;

type Entry = readonly [vscode.Uri, readonly vscode.Diagnostic[]];

/**
 * A diagnostic of a build: `$msCompile`'s source, or the project MSBuild appends to the message (also a build task whose
 * problem matcher is its own or `$msCompile` with another `source`, as long as its message keeps the project)
 */
export function isBuildDiagnostic(diagnostic: vscode.Diagnostic): boolean {
    return diagnostic.source === BUILD_SOURCE || PROJECT_SUFFIX.test(diagnostic.message);
}

const isErrorOrWarning = (diagnostic: vscode.Diagnostic) =>
    diagnostic.severity === vscode.DiagnosticSeverity.Error || diagnostic.severity === vscode.DiagnosticSeverity.Warning;

const signature = (diagnostics: readonly vscode.Diagnostic[]) =>
    diagnostics.map(key).join('\n');

/** Severity, position, code and message: the same diagnostic reported twice has the same key */
const key = (d: vscode.Diagnostic) =>
    `${d.severity}|${d.range.start.line}|${d.range.start.character}|${typeof d.code === 'object' ? d.code.value : d.code ?? ''}|${d.message}`;

/**
 * Visual Studio's "Build + IntelliSense": for an open file the language server's live results replace the
 * last build's entries, so a fixed error leaves at once; files that are not open keep the build's result.
 *
 * - A file is live once the language server reported an error or warning on it while it is open, or its diagnostics changed after
 *   it was edited; until then, right after opening, the build's entries stay (#204). Roslyn reports a file in parts (syntax, compiler,
 *   analyzers), and VS Code fires a change for a part that is still empty: that first change is not the server's result for the file.
 *   An unedited file the server reports no error or warning on keeps the build's, which still describe it (as Visual Studio does).
 * - A live file that is closed keeps the errors and warnings the language server last reported, not the
 *   build's: a fixed error does not come back. The next build (`buildStarted`, or the build's entries of the file changing)
 *   lists the build's again.
 * - Only files a language server reports on become live (`liveFile`): another extension's diagnostics (a spell checker) in an
 *   F# file without Ionide do not hide the build's.
 * - A file is open while it has an editor tab; open in two editors, closing one changes nothing.
 * - A language server that reports on closed files too (C# with `compilerDiagnosticsScope` fullSolution) keeps reporting the
 *   saved errors: each is listed once. Once it reports other errors or warnings for the closed file, its results replace the saved
 *   ones (also when it then reports nothing) until the next build. A server that clears a closed file's diagnostics changes nothing.
 * - A file deleted from outside lists no live results (#210): its editor stays open and the C# server can keep reporting on the buffer
 *   (on Windows it does), which the build no longer sees. Its build entries stay until the next build, as for any file.
 */
export class LiveDiagnostics {
    private readonly _live = new Map<string, Entry>();
    private readonly _closed = new Map<string, Entry>();
    /** Closed live files the language server reported other errors for after closing: its results count, not the saved ones */
    private readonly _reported = new Set<string>();
    private readonly _buildSignatures = new Map<string, string>();
    /** Open files edited since they were opened: the build's entries may no longer describe them, any report of the server counts */
    private readonly _edited = new Set<string>();

    /**
     * `liveFile`: whether a language server reports on an open file (by default every file of LIVE_EXTENSIONS);
     * `exists`: whether a file (its `fsPath`) is on disk, asked only for files with live results
     */
    constructor(
        private readonly _liveFile: (file: string) => boolean = file => LIVE_EXTENSIONS.test(file),
        private readonly _exists: (fsPath: string) => boolean = () => true
    ) {}

    /**
     * The diagnostics to list, from all of VS Code's: `open` are the files open in an editor, `changed` those
     * whose diagnostics changed since the last call (both keyed by `normalizePath`).
     */
    update(entries: readonly Entry[], open: ReadonlySet<string>, changed: ReadonlySet<string>): Entry[] {
        const result: Entry[] = [];
        const present = new Set<string>();
        for (const [uri, diagnostics] of entries) {
            if (uri.scheme !== 'file') {
                result.push([uri, diagnostics]);
                continue;
            }
            const file = normalizePath(uri.fsPath);
            present.add(file);
            const build = diagnostics.filter(isBuildDiagnostic);
            const live = diagnostics.filter(d => !isBuildDiagnostic(d));
            const buildSignature = signature(build);
            const buildChanged = buildSignature !== (this._buildSignatures.get(file) ?? '');
            if (buildSignature) {
                this._buildSignatures.set(file, buildSignature);
            } else {
                this._buildSignatures.delete(file);
            }

            // A closed live file whose build entries changed: a build ran (one not seen starting), its result counts again
            if (buildChanged) {
                this._closed.delete(file);
                this._reported.delete(file);
            }

            if (live.length && !this._exists(uri.fsPath)) {
                // Deleted from outside while open: the server's results of its buffer are not the solution's (#210)
                this._live.delete(file);
                this._closed.delete(file);
                this._reported.delete(file);
                if (build.length) {
                    result.push([uri, build]);
                }
                continue;
            }

            const isOpen = open.has(file) && this._liveFile(file);
            const serverReported = this._edited.has(file) || live.some(isErrorOrWarning);
            if (isOpen && !this._live.has(file) && changed.has(file) && !buildChanged && serverReported) {
                this._live.set(file, [uri, live]);
            }
            if (isOpen && this._live.has(file)) {
                this._live.set(file, [uri, live]);
                result.push([uri, live]);
                continue;
            }
            const closed = this._closed.get(file);
            if (!closed) {
                result.push([uri, diagnostics]);
                continue;
            }
            const liveErrors = live.filter(isErrorOrWarning);
            if (liveErrors.length && signature(liveErrors) !== signature(closed[1])) {
                this._reported.add(file);
            }
            if (this._reported.has(file)) {
                result.push([uri, live]);
                continue;
            }
            // The saved errors the server still reports are listed once
            const reported = new Set(live.map(key));
            result.push([uri, [...closed[1].filter(d => !reported.has(key(d))), ...live]]);
        }
        for (const file of [...this._buildSignatures.keys()].filter(file => !present.has(file))) {
            this._buildSignatures.delete(file);
        }
        // Closed live files the language server no longer reports on and the build has nothing for
        for (const [file, closed] of this._closed) {
            if (!present.has(file) && closed[1].length && !this._reported.has(file) && this._exists(closed[0].fsPath)) {
                result.push(closed);
            }
        }
        return result;
    }

    /** The last tab of a file was closed: a live file keeps its last live errors and warnings until the next build */
    closed(file: string): void {
        this._edited.delete(file);
        const live = this._live.get(file);
        if (live) {
            this._live.delete(file);
            this._reported.delete(file);
            this._closed.set(file, [live[0], live[1].filter(isErrorOrWarning)]);
        }
    }

    /** The text of an open file changed (typed, not saved yet): its next diagnostics change is the server's result for it */
    edited(file: string): void {
        this._edited.add(file);
    }

    /** A build started: closed files list the build's result again */
    buildStarted(): void {
        this._closed.clear();
        this._reported.clear();
    }
}
