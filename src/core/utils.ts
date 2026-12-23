/**
 * The solution file type of a path, `.sln` or `.slnx` (lower case), whatever the case of its extension: Windows file systems ignore
 * case and App.SLN occurs there (#101). Every place that recognises a solution file asks this (a filter: `isSolutionFilter`).
 * No `path` here: the webview uses it too.
 */
export function sln(file: string): '.sln' | '.slnx' | undefined {
    const match = /\.(slnx?)$/i.exec(file);
    return match ? (`.${match[1].toLowerCase()}` as '.sln' | '.slnx') : undefined;
}
