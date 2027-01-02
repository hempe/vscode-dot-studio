// Runs one check (node run-check.mjs check-x.mjs) within its time budget from budgets.json (minutes; PW_BUDGET overrides it).
// A check that hangs ran until the outer limit (heavy.sh's 25-40 min locally, the CI job's limit): check-dotnet-watch.mjs hung 25 min
// on 2026-12-20. Past its budget the check is ended: BUDGET EXCEEDED, the last line it wrote, the part and the Playwright call it
// waits on with a screenshot (lib.mjs, asked over the IPC channel), then the check and everything it started (VS Code, dotnet) is
// killed and the run fails. run.sh and the CI workflow both run checks through it.
// Every process this script starts has a time limit: on the Windows runner check-aspire.mjs ran into the job's limit twice (runs
// 51186640461, 51203784118, no log left) although its budget was half of it, and the process list (PowerShell, Win32_Process through
// WMI) and taskkill, run synchronously and without a limit, were the only things that could keep this script from ending it.
// Not only the processes below the check are killed: Aspire's DCP (`dcp start-apiserver --monitor ... --detach`) and the services it
// started leave that tree (a detached start, a parent that has ended) and kept running after a budget kill (check-aspire.mjs, Linux,
// 1.6 release run). The processes of the check's run are also those whose environment has SHINOBI_CHECK_RUN of this run (Linux: every
// process the check starts inherits it, DCP and its services too) or whose command line or working folder is in a work folder the check
// announced (lib.mjs's launch sends it over the IPC channel; Windows has no other way to tell: another process's environment is not
// readable there, and a process whose parent has ended keeps a parent id that leads nowhere).
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { logResources } from './resources.mjs';
import { ancestorsOf, descendantsOf, isChildOf, kill as killAll } from './lib/process-tree.mjs';

const file = process.argv[2] ?? 'spike.mjs';
const name = basename(file);
const budgets = JSON.parse(readFileSync(join(import.meta.dirname, 'budgets.json'), 'utf8'));
const minutes = Number(process.env.PW_BUDGET || (budgets[name] ?? budgets.default));
const source = process.env.PW_BUDGET ? 'PW_BUDGET' : budgets[name] ? 'budgets.json' : 'the default of budgets.json';
const started = Date.now();

const runId = randomUUID();
const child = spawn(process.execPath, [file, ...process.argv.slice(3)], { stdio: ['inherit', 'pipe', 'pipe', 'ipc'], env: { ...process.env, SHINOBI_CHECK_RUN: runId } });

// PW_RESOURCES=<seconds>: a RESOURCES line (free memory and disk, the processes with the most memory and CPU) that often, from here: it
// still comes when the check itself hangs (resources.mjs; the chain's CI lanes set 60)
const resourceSeconds = Number(process.env.PW_RESOURCES || 0);
const stopResources = resourceSeconds > 0 ? logResources(line => console.log(line), resourceSeconds * 1000, { started }) : () => {};

/** The work folders the check announced ({ type: 'work-folder', path }), only folders below the temp folder (never the checkout or home) */
const workFolders = new Set();
const temp = resolve(tmpdir());
child.on('message', message => {
    if (message?.type !== 'work-folder' || typeof message.path !== 'string') return;
    const path = resolve(message.path);
    if (path.startsWith(temp + sep) && path.length > temp.length + 1) workFolders.add(path);
});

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

/** The limits of the process list and of the kill (ms) */
const LIST_MS = 60000;
const KILL_MS = 60000;

/** All processes: pid, parent, command line; on Linux also the working folder and whether SHINOBI_CHECK_RUN of this run is in the
 *  environment (/proc), on Windows from Win32_Process (WMI, with a time limit). Undefined when there is no list. */
function processes() {
    try {
        if (process.platform === 'linux') {
            const list = [];
            for (const entry of readdirSync('/proc')) {
                if (!/^\d+$/.test(entry)) continue;
                const pid = Number(entry);
                try {
                    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
                    const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
                    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0+$/, '').replace(/\0/g, ' ');
                    let cwd = '';
                    let marked = false;
                    try { cwd = readlinkSync(`/proc/${pid}/cwd`); } catch { /* another user's */ }
                    try { marked = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`SHINOBI_CHECK_RUN=${runId}`); } catch { /* another user's */ }
                    list.push({ pid, ppid, cmd, cwd, marked });
                } catch { /* ended meanwhile */ }
            }
            return list;
        }
        if (process.platform === 'win32') {
            const json = execFileSync('powershell.exe', ['-NoProfile', '-Command',
                '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n=\'Created\';e={if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 }}} | ConvertTo-Json -Compress'],
            { encoding: 'utf8', timeout: LIST_MS, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
            return JSON.parse(json).map(p => ({ pid: p.ProcessId, ppid: p.ParentProcessId, created: Number(p.Created) || 0, name: p.Name ?? '', cmd: p.CommandLine ?? '', cwd: '', marked: false }));
        }
        return execFileSync('ps', ['-e', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', timeout: LIST_MS }).split('\n').filter(l => l.trim()).map(line => {
            const [, pid, ppid, cmd] = line.match(/^\s*(\d+)\s+(\d+)\s?(.*)$/) ?? [];
            return { pid: Number(pid), ppid: Number(ppid), cmd: cmd ?? '', cwd: '', marked: false };
        }).filter(p => p.pid);
    } catch (error) {
        console.log(`      no process list (${error.code ?? error.signal ?? error.message}): only the check itself is killed`);
        return undefined;
    }
}

/** The processes below pid (VS Code, its extension host, dotnet, terminals: a terminal's shell is in its own session, but still a child);
 *  on Windows only real children (started after their parent: a parent id can be another process's by now, lib/process-tree.mjs isChildOf) */
const descendants = (pid, list) => descendantsOf(list ?? [], pid);

/** Whether text names the folder (followed by a separator, a quote, a space or the end: not a longer name that starts the same) */
const names = (text, folder) => {
    const norm = value => process.platform === 'win32' ? value.toLowerCase().replace(/\//g, '\\') : value;
    const hay = norm(text);
    const needle = norm(folder);
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
        if (/^$|^[\\/"'\s]/.test(hay.slice(at + needle.length, at + needle.length + 1))) return true;
    }
    return false;
};

/** The processes of the check's run that are no longer below it (DCP and what it started) and what they started; not this script */
function runProcesses(list) {
    const protect = ancestorsOf(list ?? [], process.pid);
    const found = (list ?? []).filter(p => !protect.has(p.pid)
        && (p.marked || [...workFolders].some(folder => names(p.cmd, folder) || names(p.cwd, folder))))
        .map(p => p.pid);
    return [...new Set(found.flatMap(pid => [pid, ...descendants(pid, list)]))];
}

/** The check, everything below it and everything else of its run */
function everything() {
    const list = processes();
    return [...new Set([...descendants(child.pid, list), ...runProcesses(list)])].filter(pid => pid !== process.pid);
}

/** Windows: taskkill without /T (its tree follows parent ids that may be another process's by now), the list is the whole tree already */
function kill(pids) {
    killAll(pids);
    if (process.platform === 'win32') try { child.kill('SIGKILL'); } catch { /* gone already */ }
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

// With PW_RESOURCES on Windows: the processes whose parent id leads to no parent, or to one started after them (the id is another
// process's now; lib/process-tree.mjs isChildOf). A walk by parent ids took them in below VS Code and killed them; said once, to know which
if (resourceSeconds > 0 && process.platform === 'win32') {
    const list = processes() ?? [];
    const byPid = new Map(list.map(p => [p.pid, p]));
    const orphans = list.filter(p => p.ppid && p.pid !== p.ppid && !isChildOf(p, byPid.get(p.ppid)));
    console.log(`ORPHANS ${orphans.length} processes whose parent id is no (older) process: ${orphans.map(p => `${p.pid}<-${p.ppid}${byPid.has(p.ppid) ? '(newer)' : ''} ${p.name || '?'}`).join('; ')}`);
}

const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
let overBudget = false;

const timer = setTimeout(async () => {
    overBudget = true;
    // Whatever happens below, this script ends: the process list and the kill have their limits, this is the last net
    setTimeout(() => { console.log('      the kill did not finish in 3 min: ending without it'); process.exit(1); }, 180000).unref();
    const mins = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`BUDGET EXCEEDED after ${mins}m: ${name} (budget ${minutes} min from ${source})`);
    console.log(`      last line it wrote (${Math.round((Date.now() - lastAt) / 1000)} s before): ${lastLine || '(none)'}`);
    // Taken now: a process whose parent is gone is no longer below the check
    const tree = everything();
    // lib.mjs answers at once, says the part and the Playwright call it waits on, takes a screenshot (20 s at most) and runs the check's
    // own cleanup (onBudget, 40 s at most: check-aspire.mjs ends DCP, which is not below the check), then exits; a check without
    // lib.mjs does not answer
    const answered = new Promise(resolve => child.on('message', message => message?.type === 'budget-taken' && resolve()));
    // a channel that closed meanwhile: its EPIPE goes to the callback (without one it was an unhandled 'error' event that crashed this
    // script before the kill, Windows CI 53151807555)
    try { child.send({ type: 'budget', minutes }, () => {}); } catch { /* channel gone */ }
    if (await Promise.race([answered.then(() => true), exited, new Promise(resolve => setTimeout(resolve, 3000))]) === true) {
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 65000))]);
    }
    const all = [...new Set([...tree, ...everything()])];
    kill([...all, child.pid]);
    let left = all;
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
        kill([...everything(), child.pid]);
        process.exit(1);
    });
}

const { code, signal } = await exited;
stopResources();
if (!overBudget) {
    clearTimeout(timer);
    process.exit(code ?? (signal ? 1 : 0));
}
