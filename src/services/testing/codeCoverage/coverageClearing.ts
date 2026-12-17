import * as path from 'path';

/** When shown coverage no longer fits the code and is cleared: builds, starts, normal test runs, files changed on disk (not editing) */

/** DOTNET_TASK_TYPE of dotnetTaskProvider.ts, which can't be imported here (it needs vscode) */
const DOTNET_TASK_TYPE = 'shinobi-dotnet';

/** Build, rebuild and clean (the tree, Ctrl+Shift+B) and F5's pre-build */
export function clearsCoverageForTask(definition: { readonly type?: string; readonly action?: unknown }, name: string): boolean {
    return (definition.type === DOTNET_TASK_TYPE && ['build', 'rebuild', 'clean'].includes(String(definition.action))) || name === 'StartupPreBuild';
}

/** The terminal of Start with dotnet watch (Hot Reload), `<project> (watch)` (hotReloadTerminalName) */
export function isHotReloadTerminal(name: string): boolean {
    return /\S \(watch\)$/.test(name);
}

/** How long after a save in the editor a change on disk of that file is the save's own */
export const OWN_SAVE_MS = 5000;

const IGNORED_FOLDERS = new Set(['bin', 'obj', 'testresults', '.git', 'node_modules']);

/**
 * Whether a source file that changed on disk makes the coverage stale: yes for a pull or a branch switch; not for build
 * output and test results, and not for a file the editor saved a moment ago (`ownSaves`: path → time of the save)
 */
export function clearsCoverageForFileChange(fsPath: string, ownSaves: ReadonlyMap<string, number>, now: number): boolean {
    if (path.normalize(fsPath).split(/[\\/]/).some(part => IGNORED_FOLDERS.has(part.toLowerCase()))) {
        return false;
    }
    const saved = ownSaves.get(fsPath);
    return saved === undefined || now - saved > OWN_SAVE_MS;
}
