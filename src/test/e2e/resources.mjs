// What the machine has left while a check or the chain runs: free memory and disk, and the processes that take the most memory and CPU,
// one RESOURCES line every PW_RESOURCES seconds (run-check.mjs; the chain's CI lanes set 60). A Windows lane that ran away for 30+ min
// starved its runner until GitHub lost it (chain run 53180295297, start-and-paths: "The hosted runner lost communication", no log left):
// these lines go out while it happens, so the output up to the end says what grew.
// parseSample and resourceLine are pure (resources.test.ts); sample() asks the system, with a time limit and without blocking the caller.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** The limit of one sample (ms): a machine so starved that the process list takes longer says so by the gap between the lines */
const SAMPLE_MS = 30000;

/** `[[dd-]hh:]mm:ss` (ps's cputime) -> seconds */
export function cpuSeconds(text) {
    const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(text).trim());
    if (!m) return Number(text) || 0;
    return (Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

/**
 * The text of one sample -> { memFree, memTotal (bytes), disks: [{ name, free (bytes) }], procs: [{ pid, bytes, cpu (seconds), name }] }.
 * Lines: `MEM <free KB> <total KB>`, `DISK <name> <free bytes>`, `P <pid> <bytes> <cpu seconds or [[dd-]hh:]mm:ss> <name...>`
 */
export function parseSample(text) {
    const sample = { memFree: 0, memTotal: 0, disks: [], procs: [] };
    for (const line of String(text).split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts[0] === 'MEM' && parts.length >= 3) { sample.memFree = Number(parts[1]) * 1024; sample.memTotal = Number(parts[2]) * 1024; }
        else if (parts[0] === 'DISK' && parts.length >= 3 && Number(parts[2]) > 0) sample.disks.push({ name: parts[1], free: Number(parts[2]) });
        else if (parts[0] === 'P' && parts.length >= 5) {
            const pid = Number(parts[1]);
            if (pid) sample.procs.push({ pid, bytes: Number(parts[2]) || 0, cpu: cpuSeconds(parts[3]), name: parts.slice(4).join(' ').replace(/^.*[\\/]/, '') });
        }
    }
    return sample;
}

const gb = bytes => (bytes / 2 ** 30).toFixed(1);
const mb = bytes => Math.round(bytes / 2 ** 20);

/**
 * One line of a sample: free memory and disks, the processes with the most memory (`top`), those that used the most CPU since the
 * sample before (`previous`, its procs by pid; `seconds` between the two), and how many processes of each name there are (the names
 * that are there more than 5 times: a process that forks shows there)
 */
export function resourceLine(sample, { previous, seconds, at, top = 6 } = {}) {
    const parts = [`RESOURCES${at !== undefined ? ` @${at}s` : ''} memory free ${gb(sample.memFree)} of ${gb(sample.memTotal)} GB`];
    if (sample.disks.length) parts.push(`disk free ${sample.disks.map(d => `${d.name} ${gb(d.free)} GB`).join(', ')}`);
    const byMemory = [...sample.procs].sort((a, b) => b.bytes - a.bytes).slice(0, top);
    parts.push(`memory: ${byMemory.map(p => `${p.name}(${p.pid}) ${mb(p.bytes)} MB`).join(', ') || '-'}`);
    if (previous && seconds > 0) {
        const before = new Map(previous.procs.map(p => [p.pid, p.cpu]));
        const busy = sample.procs
            .map(p => ({ ...p, share: (p.cpu - (before.get(p.pid) ?? p.cpu)) / seconds }))
            .filter(p => p.share >= 0.05)
            .sort((a, b) => b.share - a.share)
            .slice(0, top);
        parts.push(`cpu: ${busy.map(p => `${p.name}(${p.pid}) ${Math.round(p.share * 100)}%`).join(', ') || '-'}`);
    }
    const counts = new Map();
    for (const p of sample.procs) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    const many = [...counts].filter(([, n]) => n > 5).sort((a, b) => b[1] - a[1]);
    if (many.length) parts.push(`count: ${many.map(([name, n]) => `${name} ${n}`).join(', ')}`);
    return parts.join('; ');
}

const run = (file, args) => new Promise(resolve => {
    execFile(file, args, { encoding: 'utf8', timeout: SAMPLE_MS, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => resolve(error ? '' : stdout));
});

const WINDOWS = [
    '$os = Get-CimInstance Win32_OperatingSystem; "MEM $($os.FreePhysicalMemory) $($os.TotalVisibleMemorySize)"',
    'Get-PSDrive -PSProvider FileSystem | ForEach-Object { if ($_.Free) { "DISK $($_.Name): $($_.Free)" } }',
    'Get-Process | ForEach-Object { $c = 0; if ($_.TotalProcessorTime) { $c = [math]::Round($_.TotalProcessorTime.TotalSeconds, 1) }; "P $($_.Id) $([int64]$_.WorkingSet64) $c $($_.ProcessName)" }',
].join('; ');

/** One sample of the system (parseSample's shape); an empty one when it cannot be taken within SAMPLE_MS */
export async function sample() {
    if (process.platform === 'win32') return parseSample(await run('powershell.exe', ['-NoProfile', '-Command', WINDOWS]));
    const lines = [];
    if (process.platform === 'linux') {
        const info = await readFile('/proc/meminfo', 'utf8').catch(() => '');
        const kb = key => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(info)?.[1] ?? 0);
        lines.push(`MEM ${kb('MemAvailable')} ${kb('MemTotal')}`);
    }
    for (const line of (await run('df', ['-Pk'])).split('\n').slice(1)) {
        const f = line.trim().split(/\s+/);
        if (f.length >= 6 && /^\/(?:$|tmp$|home$|mnt$|System\/Volumes\/Data$)/.test(f[5])) lines.push(`DISK ${f[5]} ${Number(f[3]) * 1024}`);
    }
    for (const line of (await run('ps', ['-e', '-o', 'pid=,rss=,time=,comm='])).split('\n')) {
        const f = line.trim().split(/\s+/);
        if (f.length >= 4) lines.push(`P ${f[0]} ${Number(f[1]) * 1024} ${f[2]} ${f.slice(3).join(' ')}`);
    }
    return parseSample(lines.join('\n'));
}

/**
 * Writes a RESOURCES line (`log`) every `everyMs` and at once; a sample still running when the next is due is not doubled. Returns stop().
 * The timer does not keep the process alive.
 */
export function logResources(log, everyMs, { started = Date.now() } = {}) {
    let previous;
    let previousAt;
    let busy = false;
    const tick = async () => {
        if (busy) return;
        busy = true;
        try {
            const now = Date.now();
            const s = await sample();
            if (!s.procs.length) { log(`RESOURCES @${Math.round((now - started) / 1000)}s no process list within ${SAMPLE_MS / 1000} s`); return; }
            log(resourceLine(s, { previous, seconds: previousAt ? (now - previousAt) / 1000 : 0, at: Math.round((now - started) / 1000) }));
            previous = s;
            previousAt = now;
        } catch (error) {
            log(`RESOURCES no sample: ${error?.message ?? error}`);
        } finally {
            busy = false;
        }
    };
    void tick();
    const timer = setInterval(() => void tick(), everyMs);
    timer.unref();
    return () => clearInterval(timer);
}
