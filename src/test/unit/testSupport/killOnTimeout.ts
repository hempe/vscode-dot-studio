import { execFileSync } from 'child_process';

/**
 * A test that times out leaves no process behind: Vitest aborts each test's `signal` when the test times out (or the run is
 * stopped), and then every process this test worker started and their children end (`dotnet build`, MSBuild's nodes, `dotnet
 * test`'s host...). The worker runs one test file at a time and its tests one after the other, so its processes at that moment
 * are the timed-out test's. vitest.setup.ts hooks it into every test; the tests that start dotnet or MSBuild are the ones it is for.
 */
export function killChildrenOnAbort(signal: AbortSignal): void {
    signal.addEventListener('abort', () => killChildProcesses(), { once: true });
}

/** The processes below `root` (children, their children...), from a list of [pid, parent pid] */
export function descendants(root: number, processes: ReadonlyArray<readonly [number, number]>): number[] {
    const children = new Map<number, number[]>();
    for (const [pid, parent] of processes) {
        if (pid !== parent) children.set(parent, [...(children.get(parent) ?? []), pid]);
    }
    const found: number[] = [];
    const queue = [...(children.get(root) ?? [])];
    while (queue.length) {
        const pid = queue.shift()!;
        if (found.includes(pid)) continue;
        found.push(pid);
        queue.push(...(children.get(pid) ?? []));
    }
    return found;
}

/** Every process of this machine as [pid, parent pid] (Windows: through CIM, elsewhere `ps`) */
function processTable(): Array<[number, number]> {
    const output = process.platform === 'win32'
        ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { encoding: 'utf8', windowsHide: true })
        : execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
    return output.split(/\r?\n/)
        .map(line => line.trim().split(/\s+/).map(Number))
        .filter(([pid, parent]) => Number.isInteger(pid) && Number.isInteger(parent))
        .map(([pid, parent]) => [pid, parent]);
}

/** Ends every process below this one (this worker), the deepest first, so that none is left to start another */
export function killChildProcesses(root = process.pid): number[] {
    let pids: number[];
    try {
        pids = descendants(root, processTable());
    } catch {
        return [];
    }
    for (const pid of [...pids].reverse()) {
        try {
            if (process.platform === 'win32') {
                execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
            } else {
                process.kill(pid, 'SIGKILL');
            }
        } catch {
            // ended already
        }
    }
    return pids;
}
