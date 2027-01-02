// The processes below VS Code: which ones a step started (dotnet run, dotnet watch, test hosts, the shells of its terminals), for the
// reset after a failed step, and killing them. The process list, the walk and the kill are lib/process-tree.mjs's (shared with the checks).
import { descendantsOf } from '../../lib/process-tree.mjs';

export { ancestorsOf, descendantsOf, isChildOf, kill, killTree, parseProcessTable, processTable, strangersBelow } from '../../lib/process-tree.mjs';

/** VS Code's own processes (renderer, extension host, pty host...: --type=) and the extensions' language servers stay */
const KEEP = /--type=|[\\/]extensions[\\/]|LanguageServer|crashpad/i;

/** The processes below `root` that were not there before the step (`before`: a Set of pids), without VS Code's own and the language servers' */
export function toKill(table, root, before) {
    const byPid = new Map(table.map(p => [p.pid, p]));
    return descendantsOf(table, root).filter(pid => !before.has(pid) && !KEEP.test(byPid.get(pid)?.cmd ?? ''));
}

