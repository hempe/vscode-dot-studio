// Runs one check (node run-check.mjs check-x.mjs) within its time budget from budgets.json (minutes; PW_BUDGET overrides it).
// A check that hangs ran until the outer limit (heavy.sh's 25-40 min locally, the CI job's limit): check-dotnet-watch.mjs hung 25 min
// on 2026-12-20. Past its budget the check is ended: BUDGET EXCEEDED, the last line it wrote, the part and the Playwright call it
// waits on with a screenshot (lib.mjs, asked over the IPC channel), then the check and everything it started (VS Code, dotnet) is
// killed and the run fails. run.sh and the CI workflow both run checks through it.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const file = process.argv[2] ?? 'spike.mjs';
const name = basename(file);
const budgets = JSON.parse(readFileSync(join(import.meta.dirname, 'budgets.json'), 'utf8'));
const minutes = Number(process.env.PW_BUDGET || (budgets[name] ?? budgets.default));
const source = process.env.PW_BUDGET ? 'PW_BUDGET' : budgets[name] ? 'budgets.json' : 'the default of budgets.json';
const started = Date.now();

const child = spawn(process.execPath, [file, ...process.argv.slice(3)], { stdio: ['inherit', 'pipe', 'pipe', 'ipc'] });

// The last line the check wrote, to say where it was
let lastLine = '';
let lastAt = started;
for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    let rest = '';
    from.on('data', chunk => {
        to.write(chunk);
        const lines = (rest + chunk).split(/\r?\n/);
        rest = lines.pop();
        const last = lines.filter(line => line.trim()).pop();
        if (last) { lastLine = last; lastAt = Date.now(); }
    });
}

/** The processes below pid (VS Code, its extension host, dotnet, terminals: a terminal's shell is in its own session, but still a child) */
function descendants(pid) {
    let table;
    try {
        table = process.platform === 'win32'
            ? execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { encoding: 'utf8' })
            : execFileSync('ps', ['-e', '-o', 'pid=,ppid='], { encoding: 'utf8' });
    } catch {
        return [];
    }
    const children = new Map();
    for (const line of table.split(/\r?\n/)) {
        const [p, pp] = line.trim().split(/\s+/).map(Number);
        if (p && p !== pp) children.set(pp, [...(children.get(pp) ?? []), p]);
    }
    const found = [];
    const walk = parent => { for (const p of children.get(parent) ?? []) { found.push(p); walk(p); } };
    walk(pid);
    return found;
}

function kill(pids) {
    for (const pid of pids) {
        try {
            if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
            else process.kill(pid, 'SIGKILL');
        } catch { /* gone already */ }
    }
}

/** Running, not a zombie waiting for its parent */
function alive(pid) {
    try {
        process.kill(pid, 0);
    } catch {
        return false;
    }
    if (process.platform !== 'linux') return true;
    try {
        return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    } catch {
        return false;
    }
}

const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
let overBudget = false;

const timer = setTimeout(async () => {
    overBudget = true;
    const mins = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`BUDGET EXCEEDED after ${mins}m: ${name} (budget ${minutes} min from ${source})`);
    console.log(`      last line it wrote (${Math.round((Date.now() - lastAt) / 1000)} s before): ${lastLine || '(none)'}`);
    // Taken now: a process whose parent is gone is no longer below the check
    const tree = descendants(child.pid);
    // lib.mjs answers at once, says the part and the Playwright call it waits on and takes a screenshot, then exits (30 s at most);
    // a check without lib.mjs does not answer
    const answered = new Promise(resolve => child.on('message', message => message?.type === 'budget-taken' && resolve()));
    try { child.send({ type: 'budget', minutes }); } catch { /* channel gone */ }
    if (await Promise.race([answered.then(() => true), exited, new Promise(resolve => setTimeout(resolve, 3000))]) === true) {
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 30000))]);
    }
    kill([...new Set([...tree, ...descendants(child.pid)]), child.pid]);
    let left = tree;
    for (let i = 0; i < 50 && left.length; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        left = left.filter(alive);
    }
    if (left.length) console.log(`      still running after the kill: ${left.join(' ')}`);
    process.exit(1);
}, minutes * 60000);

// Ctrl+C or a kill of the runner (heavy.sh's limit) ends the check with all it started, too
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
        kill([...descendants(child.pid), child.pid]);
        process.exit(1);
    });
}

const { code, signal } = await exited;
if (!overBudget) {
    clearTimeout(timer);
    process.exit(code ?? (signal ? 1 : 0));
}
