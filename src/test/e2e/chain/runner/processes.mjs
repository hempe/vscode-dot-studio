// The processes below VS Code: which ones a step started (dotnet run, dotnet watch, test hosts, the shells of its terminals), for the
// reset after a failed step, and killing them. The parsing and filtering are pure (chainRunner.test.ts); processTable() asks the system.
import { execFileSync } from 'node:child_process';

/** `ps -e -o pid=,ppid=,args=` (Linux, macOS) or "pid ppid @created commandline" lines (the PowerShell query below; created: the start as a
 *  Windows file time, optional) -> [{ pid, ppid, cmd, created? }] */
export function parseProcessTable(text) {
    const table = [];
    for (const line of String(text).split(/\r?\n/)) {
        const m = /^\s*(\d+)\s+(\d+)(?:\s+@(\d+))?(?:\s(.*))?$/.exec(line);
        if (!m) continue;
        table.push({ pid: Number(m[1]), ppid: Number(m[2]), cmd: (m[4] ?? '').trim(), ...(m[3] ? { created: Number(m[3]) } : {}) });
    }
    return table;
}

/**
 * Whether `child` is really a child of `parent`. On Windows a process keeps the id of its parent after that one ended, and the id is
 * given to a new process: a process started before its "parent" is not its child. Without this check the walk below VS Code took in
 * whatever old process had a parent id that a process of the step got again (a reset or a stop then killed it with taskkill /T). On
 * Windows CI six chain jobs lost their runner between 12-25 and 01-01 ("The hosted runner lost communication with the server", no log
 * left; e.g. run 53180295297, start-and-paths), the chain kills process trees at every reset and stop. Linux and macOS give an orphan a
 * new parent: no start times there.
 */
export function isChildOf(child, parent) {
    if (!parent || child.ppid !== parent.pid || child.pid === parent.pid) return false;
    return !(child.created !== undefined && parent.created !== undefined && child.created < parent.created);
}

/** `pid` and the processes above it (its parent, that one's parent...), as far as the parent ids lead to real parents */
export function ancestorsOf(table, pid) {
    const byPid = new Map(table.map(p => [p.pid, p]));
    const found = new Set();
    for (let p = byPid.get(pid); p && !found.has(p.pid); p = isChildOf(p, byPid.get(p.ppid)) ? byPid.get(p.ppid) : undefined) found.add(p.pid);
    if (!found.size) found.add(pid);
    return found;
}

/** The pids below `root` (children, their children...), never this process or one above it (the CI runner: Runner.Worker, Runner.Listener) */
export function descendantsOf(table, root, { self = process.pid } = {}) {
    const byPid = new Map(table.map(p => [p.pid, p]));
    const protect = ancestorsOf(table, self);
    const children = new Map();
    for (const p of table) if (isChildOf(p, byPid.get(p.ppid)) && !protect.has(p.pid)) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
    const found = [];
    const walk = parent => { for (const pid of children.get(parent) ?? []) { found.push(pid); walk(pid); } };
    walk(root);
    return found;
}

/** The processes a walk by parent ids alone would take in below `root` that are not its descendants (an old process whose parent id was
 *  given again to one below root): what taskkill /T or the old walk would have killed, said in the log ({ pid, ppid, cmd }) */
export function strangersBelow(table, root, { self = process.pid } = {}) {
    const real = new Set([root, ...descendantsOf(table, root, { self })]);
    return table.filter(p => real.has(p.ppid) && !real.has(p.pid) && p.pid !== p.ppid);
}

/** VS Code's own processes (renderer, extension host, pty host...: --type=) and the extensions' language servers stay */
const KEEP = /--type=|[\\/]extensions[\\/]|LanguageServer|crashpad/i;

/** The processes below `root` that were not there before the step (`before`: a Set of pids), without VS Code's own and the language servers' */
export function toKill(table, root, before) {
    const byPid = new Map(table.map(p => [p.pid, p]));
    return descendantsOf(table, root).filter(pid => !before.has(pid) && !KEEP.test(byPid.get(pid)?.cmd ?? ''));
}

/** The system's process table, [] when it cannot be read */
export function processTable() {
    try {
        const text = process.platform === 'win32'
            ? execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $c = 0; if ($_.CreationDate) { $c = $_.CreationDate.ToFileTimeUtc() }; "$($_.ProcessId) $($_.ParentProcessId) @$c $($_.CommandLine)" }'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000, windowsHide: true })
            : execFileSync('ps', ['-e', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
        return parseProcessTable(text);
    } catch {
        return [];
    }
}

/**
 * Kills the processes. Windows: one taskkill for all of them, without /T (taskkill's tree follows parent ids that may have been given to
 * another process, see isChildOf: the callers pass the whole tree), then what they started meanwhile (the real children of the killed
 * ones in a new list), three rounds at most. `table`: the list the pids came from (for the start times); taken now when not given.
 */
export function kill(pids, table) {
    if (process.platform !== 'win32') {
        for (const pid of pids) {
            try { process.kill(pid, 'SIGKILL'); } catch { /* gone already */ }
        }
        return;
    }
    let targets = [...new Set(pids)].filter(pid => pid && pid !== process.pid);
    let known = table ?? processTable();
    for (let round = 0; round < 3 && targets.length; round++) {
        for (let i = 0; i < targets.length; i += 50) {
            try { execFileSync('taskkill', ['/F', ...targets.slice(i, i + 50).flatMap(pid => ['/PID', String(pid)])], { stdio: 'ignore', timeout: 60000, windowsHide: true }); } catch { /* one gone already: the others are killed all the same */ }
        }
        const killed = new Map(known.filter(p => targets.includes(p.pid)).map(p => [p.pid, p]));
        known = processTable();
        const protect = ancestorsOf(known, process.pid);
        targets = known.filter(p => isChildOf(p, killed.get(p.ppid)) && !protect.has(p.pid)).map(p => p.pid);
        if (targets.length) targets = [...new Set(targets.flatMap(pid => [pid, ...descendantsOf(known, pid)]))];
    }
}

/** Kills `pid` and the processes below it (Windows' taskkill /T without its reused-parent-id strangers, see isChildOf) */
export function killTree(pid) {
    if (!pid) return;
    const table = processTable();
    kill([pid, ...descendantsOf(table, pid)], table);
}
