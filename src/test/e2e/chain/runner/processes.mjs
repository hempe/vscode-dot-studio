// The processes below VS Code: which ones a step started (dotnet run, dotnet watch, test hosts, the shells of its terminals), for the
// reset after a failed step, and killing them. The parsing and filtering are pure (chainRunner.test.ts); processTable() asks the system.
import { execFileSync } from 'node:child_process';

/** `ps -e -o pid=,ppid=,args=` (Linux, macOS) or "pid ppid commandline" lines (the PowerShell query below) -> [{ pid, ppid, cmd }] */
export function parseProcessTable(text) {
    const table = [];
    for (const line of String(text).split(/\r?\n/)) {
        const m = /^\s*(\d+)\s+(\d+)(?:\s(.*))?$/.exec(line);
        if (!m) continue;
        table.push({ pid: Number(m[1]), ppid: Number(m[2]), cmd: (m[3] ?? '').trim() });
    }
    return table;
}

/** The pids below `root` (children, their children...) */
export function descendantsOf(table, root) {
    const children = new Map();
    for (const { pid, ppid } of table) if (pid !== ppid) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
    const found = [];
    const walk = parent => { for (const pid of children.get(parent) ?? []) { found.push(pid); walk(pid); } };
    walk(root);
    return found;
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
            ? execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
            : execFileSync('ps', ['-e', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
        return parseProcessTable(text);
    } catch {
        return [];
    }
}

/** Kills the processes (Windows: with their trees) */
export function kill(pids) {
    for (const pid of pids) {
        try {
            if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
            else process.kill(pid, 'SIGKILL');
        } catch { /* gone already */ }
    }
}
