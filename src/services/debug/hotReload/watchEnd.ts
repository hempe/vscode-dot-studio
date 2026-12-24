// How a run of "Start with dotnet watch (Hot Reload)" ended, read from its folder (no vscode imports, tested on its own; #152).
// The terminal's script (watchShell.ts) writes the exit code to `exit` only after a failure that was not a stop (Ctrl+C, the terminal
// closed), and copies dotnet watch's error output to `stderr.txt`.
import * as fs from 'fs';
import * as path from 'path';

/** The files of a run's folder: the exit code (only after a failure that is not a stop) and the copy of the error output */
export const WATCH_EXIT_FILE = 'exit';
export const WATCH_STDERR_FILE = 'stderr.txt';

export interface WatchEnd {
    readonly code: number;
    readonly stderr: string;
}

/** The end of the run in `runFolder`, or undefined while it runs, after a normal end or a stop */
export function readWatchEnd(runFolder: string): WatchEnd | undefined {
    let text: string;
    try {
        text = fs.readFileSync(path.join(runFolder, WATCH_EXIT_FILE), 'utf8').trim();
    } catch {
        return undefined;
    }
    const code = Number(text);
    if (text === '' || !Number.isInteger(code)) {
        return undefined;
    }
    let stderr = '';
    try {
        stderr = fs.readFileSync(path.join(runFolder, WATCH_STDERR_FILE), 'utf8');
    } catch { /* nothing was copied */ }
    return { code, stderr };
}

/**
 * dotnet watch (SDK 10.0.4xx) ended on a file added under wwwroot: Roslyn's Hot Reload workspace refuses an added file
 * (`InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158` in
 * `HotReloadMSBuildWorkspace.UpdateFileContentAsync`, dotnet/sdk#55335). Whitespace is left out before matching (a copy of a
 * terminal may wrap long lines).
 */
export function isAddedFileCrash(stderr: string): boolean {
    const text = stderr.replace(/\s+/g, '');
    return /InvalidOperationException:Unexpectedtrue-fileHotReloadMSBuildWorkspace\.csline\d+/.test(text)
        && text.includes('HotReloadMSBuildWorkspace.UpdateFileContentAsync');
}
