import * as vscode from 'vscode';
import { normalizePath } from './diagnosticsRollup';

/** `$msCompile` appends the project to the message: `... [/repo/Api/Api.csproj]` (on Windows followed by the line's `\r`) */
export const PROJECT_SUFFIX = /\s+\[[^\]]+\]\s*$/;

/** The source VS Code's `$msCompile` problem matcher gives its diagnostics */
const BUILD_SOURCE = 'cpp';

/** Code files a language server reports on while they are open (C#: Roslyn; F#: Ionide) */
const LIVE_EXTENSIONS = /\.(cs|fs|fsi|vb)$/i;

type Entry = readonly [vscode.Uri, readonly vscode.Diagnostic[]];

/** A diagnostic of a build (`$msCompile`): its source, or the project the message ends with */
export function isBuildDiagnostic(diagnostic: vscode.Diagnostic): boolean {
    return diagnostic.source === BUILD_SOURCE || PROJECT_SUFFIX.test(diagnostic.message);
}

const isErrorOrWarning = (diagnostic: vscode.Diagnostic) =>
    diagnostic.severity === vscode.DiagnosticSeverity.Error || diagnostic.severity === vscode.DiagnosticSeverity.Warning;

const signature = (diagnostics: readonly vscode.Diagnostic[]) =>
    diagnostics.map(d => `${d.severity}|${d.range.start.line}|${typeof d.code === 'object' ? d.code.value : d.code ?? ''}|${d.message}`).join('\n');

/**
 * Visual Studio's "Build + IntelliSense": for an open file the language server's live results replace the
 * last build's entries, so a fixed error leaves at once; files that are not open keep the build's result.
 *
 * - A file is live once the language server reported on it while it is open (a change of its diagnostics
 *   that is not the build's); until then, right after opening, the build's entries stay.
 * - A live file that is closed keeps the errors and warnings the language server last reported, not the
 *   build's: a fixed error does not come back. The next build (`buildStarted`) lists the build's again.
 * - A file is open while it has an editor tab; open in two editors, closing one changes nothing.
 */
export class LiveDiagnostics {
    private readonly _live = new Map<string, Entry>();
    private readonly _closed = new Map<string, Entry>();
    private readonly _buildSignatures = new Map<string, string>();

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

            const isOpen = open.has(file) && LIVE_EXTENSIONS.test(file);
            if (isOpen && !this._live.has(file) && changed.has(file) && !buildChanged) {
                this._live.set(file, [uri, live]);
            }
            if (isOpen && this._live.has(file)) {
                this._live.set(file, [uri, live]);
                result.push([uri, live]);
                continue;
            }
            const closed = this._closed.get(file);
            result.push(closed ? [uri, [...closed[1], ...live]] : [uri, diagnostics]);
        }
        for (const file of [...this._buildSignatures.keys()].filter(file => !present.has(file))) {
            this._buildSignatures.delete(file);
        }
        // Closed live files the language server no longer reports on and the build has nothing for
        for (const [file, closed] of this._closed) {
            if (!present.has(file) && closed[1].length) {
                result.push(closed);
            }
        }
        return result;
    }

    /** The last tab of a file was closed: a live file keeps its last live errors and warnings until the next build */
    closed(file: string): void {
        const live = this._live.get(file);
        if (live) {
            this._live.delete(file);
            this._closed.set(file, [live[0], live[1].filter(isErrorOrWarning)]);
        }
    }

    /** A build started: closed files list the build's result again */
    buildStarted(): void {
        this._closed.clear();
    }
}
