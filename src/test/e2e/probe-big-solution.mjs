// Probe, not a check: how the Solution Explorer and the NuGet manager behave on a big solution (docs/solution-explorer.md, "Large
// solutions"). Needs a solution from scripts/big-solution/generate.mjs (BIG_SOLUTION, default /var/tmp/shinobi-big-solution; copied into
// the run's folder, so the original stays clean). FORMAT=sln|slnx (default slnx) keeps one of the two solution files.
// Measures: the tree's first rows after the window opens, MSBuild's evaluations of every project (the extension host's CPU, memory and
// msbuild processes until it is idle), expanding solution folders and a project while 500 projects show, a click and a key in the tree
// (the webview's time from the event to the painted change, and its long tasks), type-to-find, Show All Files, Sync with Active
// Document, the NuGet manager's Installed and Updates lists. Prints the numbers and writes RESULTS (JSON; default $TMPDIR/big-solution-results.json).
// PROFILE=<folder>: CPU profiles of the extension host (opening until idle, then the actions) into that folder, with the functions
// that took the most time printed (the webview shares its window's CDP session: its time is measured in the page instead). EXTENSION_PATH: another build of the extension (the numbers before a change).
// Run: BIG_SOLUTION=... PW_DISPLAY=83 TMPDIR=/var/tmp/... ./run.sh probe-big-solution.mjs (TMPDIR on disk: the copy is ~80 MB).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isolateHome, launch, openNuGetManager, openSolutionExplorer, startFeed, tempRoot } from './lib.mjs';

const source = process.env.BIG_SOLUTION ?? '/var/tmp/shinobi-big-solution';
const format = process.env.FORMAT ?? 'slnx';
if (!existsSync(join(source, `BigSolution.${format}`))) throw new Error(`no ${source}/BigSolution.${format}: node scripts/big-solution/generate.mjs --out ${source}`);
const profileDir = process.env.PROFILE;
if (profileDir) mkdirSync(profileDir, { recursive: true });

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-big-'));
const folder = join(work, 'BigSolution');
cpSync(source, folder, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
rmSync(join(folder, `BigSolution.${format === 'sln' ? 'slnx' : 'sln'}`), { force: true });
mkdirSync(join(folder, '.vscode'), { recursive: true });
// Sync with Active Document measured on its own: the tree does not follow the editor by itself
writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.solutionExplorer.trackActiveItem': false }, null, 2));
const ws = { work, folder };
isolateHome(ws);
// The NuGet manager browses feeds, not folders (docs/visual-studio-comparison.md): the local packages are served as a V3 feed, as a
// team's private feed would be (restore and build from the generated NuGet.Config keep the folder)
const feed = await startFeed(join(folder, 'feed'));
writeFileSync(join(folder, 'NuGet.Config'), `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="big-feed" value="${feed.url}" allowInsecureConnections="true" />
  </packageSources>
</configuration>
`);
const results = { format, source };
const resultsFile = process.env.RESULTS ?? join(tempRoot, 'big-solution-results.json');

// ---- the extension host: its process, CPU time and memory ----
/** Every process below pid: { pid, ppid, rss (KiB), args } */
function processTree(pid) {
    const all = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,args='], { encoding: 'utf8' }).split('\n').filter(Boolean).map(line => {
        const [, p, pp, rss, args] = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
        return { pid: Number(p), ppid: Number(pp), rss: Number(rss), args };
    });
    const tree = [];
    const walk = parent => all.filter(p => p.ppid === parent).forEach(p => { tree.push(p); walk(p.pid); });
    walk(pid);
    return tree;
}
const isExtensionHost = p => /node\.mojom\.NodeService/.test(p.args) && /--dns-result-order|--inspect-port/.test(p.args);
/** CPU seconds (user + system) the process has used itself, and its ended children (the MSBuild evaluations it waited for) */
const cpuSeconds = (pid, children = false) => {
    try {
        const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' ');
        return (children ? Number(fields[13]) + Number(fields[14]) : Number(fields[11]) + Number(fields[12])) / 100;
    } catch { return undefined; }
};

const { app, win } = await (async () => {
    const started = Date.now();
    const launched = await launch(ws, {
        ...(process.env.EXTENSION_PATH ? { extensionPath: process.env.EXTENSION_PATH } : {}),
        ...(profileDir ? { args: ['--inspect-extensions=9339'] } : {}),
    });
    results.launchMs = Date.now() - started;
    return launched;
})();
const t0 = Date.now();

let host;
for (let i = 0; i < 120 && !host; i++) {
    host = processTree(app.process().pid).find(isExtensionHost);
    if (!host) await win.waitForTimeout(250);
}
// Sampling: the extension host's memory and the MSBuild evaluations it starts
const samples = [];
const sample = () => {
    const tree = processTree(app.process().pid);
    const h = tree.find(p => p.pid === host?.pid);
    const msbuild = tree.filter(p => /dotnet/.test(p.args) && /\bmsbuild\b/i.test(p.args) && !/MSBuild\.dll.*nodemode|\/nodeReuse/.test(p.args));
    samples.push({ at: Date.now() - t0, hostRss: h ? h.rss / 1024 : undefined, hostCpu: host ? cpuSeconds(host.pid) : undefined, childCpu: host ? cpuSeconds(host.pid, true) : undefined, msbuild: msbuild.length, totalRss: tree.reduce((s, p) => s + p.rss, 0) / 1024 });
};
const sampler = setInterval(sample, 500);

// ---- CPU profiles over the inspector (PROFILE) ----
async function cdp(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const pending = new Map();
    socket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    return {
        send: (method, params = {}) => new Promise(resolve => { pending.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); }),
        close: () => socket.close(),
    };
}
/** The functions with the most self time in a .cpuprofile: [{ ms, fn }] */
function topFunctions(profile, count = 25) {
    const interval = (profile.endTime - profile.startTime) / Math.max(1, profile.samples?.length ?? 1) / 1000;
    const self = new Map();
    for (const node of profile.nodes) {
        const f = node.callFrame;
        const key = `${f.functionName || '(anonymous)'} ${f.url.replace(/^.*[\\/]/, '')}:${f.lineNumber + 1}`;
        self.set(key, (self.get(key) ?? 0) + (node.hitCount ?? 0) * interval);
    }
    return [...self].sort((a, b) => b[1] - a[1]).slice(0, count).map(([fn, ms]) => ({ ms: Math.round(ms), fn }));
}
let hostProfiler;
if (profileDir) {
    for (let i = 0; i < 120 && !hostProfiler; i++) {
        const list = await fetch('http://127.0.0.1:9339/json/list').then(r => r.json()).catch(() => undefined);
        if (list?.[0]?.webSocketDebuggerUrl) {
            hostProfiler = await cdp(list[0].webSocketDebuggerUrl);
            await hostProfiler.send('Profiler.enable');
            await hostProfiler.send('Profiler.setSamplingInterval', { interval: 500 });
            await hostProfiler.send('Profiler.start');
        } else await win.waitForTimeout(250);
    }
    if (!hostProfiler) console.log('NOTE  no inspector of the extension host on 9339: no profile of it');
}
async function stopHostProfile(name) {
    if (!hostProfiler) return;
    const { result } = await hostProfiler.send('Profiler.stop');
    writeFileSync(join(profileDir, `${name}.cpuprofile`), JSON.stringify(result.profile));
    results[`${name}Top`] = topFunctions(result.profile);
    console.log(`\nextension host, ${name}: most self time`);
    for (const { ms, fn } of results[`${name}Top`]) console.log(`  ${String(ms).padStart(7)} ms  ${fn}`);
    await hostProfiler.send('Profiler.start');
}

// ---- the tree, timed inside the webview ----
const frame = await openSolutionExplorer(win);
results.firstRowsMs = Date.now() - t0;
console.log(`first rows ${results.firstRowsMs} ms after the window opened`);
// A new profile shows the solution closed: a click opens it (after 250 ms, the wait for a double click), with its 20 solution folders
report('expandSolution', await timed({ click: 'BigSolution' }, { expanded: 'BigSolution' }, 280000));

/**
 * Does `act` in the webview and returns { ms, longTasks, longTaskMs } once `done` holds and the next frame is painted. Rows are named by
 * their text; `after` takes the first row of that name below the row named `after`.
 * act: { click: name, after? } | { key, ctrl? } | { button: aria-label }; done: { expanded | collapsed | selected | focused: name, after? } | { pressed: label } | { rowsAbove: n }
 */
async function timed(act, done, timeout = 30000) {
    return frame.evaluate(async ({ act, done, timeout }) => {
        const rows = () => [...document.querySelectorAll('.tree-node')];
        const name = row => row.querySelector('.node-name')?.textContent?.trim() ?? row.textContent.trim();
        const find = (n, after) => {
            const all = rows();
            const from = after ? all.findIndex(r => name(r) === after) : 0;
            return from < 0 ? undefined : all.slice(from).find(r => name(r) === n);
        };
        const depth = row => parseFloat(row.style.paddingLeft) || 0;
        const isOpen = row => {
            const all = rows();
            const next = all[all.indexOf(row) + 1];
            return !!row.querySelector('.expand-icon')?.style.transform.includes('90deg') && !!next && depth(next) > depth(row);
        };
        const holds = () => {
            if (done.expanded) { const r = find(done.expanded, done.after); return !!r && isOpen(r); }
            if (done.collapsed) { const r = find(done.collapsed, done.after); return !!r && !r.querySelector('.expand-icon')?.style.transform.includes('90deg'); }
            if (done.selected) { const r = find(done.selected, done.after); return !!r && r.classList.contains('selected'); }
            if (done.focused) { const r = find(done.focused, done.after); return !!r && r.classList.contains('focused'); }
            if (done.pressed) return document.querySelector(`[aria-label="${done.pressed}"]`)?.getAttribute('aria-pressed') === String(done.value ?? true);
            if (done.focusedIndex !== undefined) return !!rows()[done.focusedIndex]?.classList.contains('focused');
            if (done.rowsAbove !== undefined) return rows().length > done.rowsAbove;
            return false;
        };
        const longTasks = [];
        const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(e => e.duration)));
        try { observer.observe({ type: 'longtask' }); } catch { /* no long task timing */ }
        const tree = document.querySelector('.solution-tree');
        const start = performance.now();
        if (act.click) {
            const row = find(act.click, act.after);
            if (!row) return { error: `no row ${act.click}` };
            row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: !!act.ctrl }));
        } else if (act.key) {
            tree.focus({ preventScroll: true });
            tree.dispatchEvent(new KeyboardEvent('keydown', { key: act.key, bubbles: true }));
        } else if (act.button) {
            document.querySelector(`[aria-label="${act.button}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
        while (!holds()) {
            if (performance.now() - start > timeout) { observer.disconnect(); return { error: `not done in ${timeout} ms: ${JSON.stringify(done)}` }; }
            await nextFrame();
        }
        await nextFrame();
        const ms = performance.now() - start;
        await new Promise(resolve => setTimeout(resolve, 50));
        observer.disconnect();
        return { ms: Math.round(ms), longTasks: longTasks.length, longTaskMs: Math.round(longTasks.reduce((a, b) => a + b, 0)), rows: rows().length };
    }, { act, done, timeout });
}
const median = values => { const s = values.filter(v => typeof v === 'number').sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : undefined; };
const max = values => Math.max(...values.filter(v => typeof v === 'number'));
function report(name, value) {
    results[name] = value;
    console.log(`${name}: ${JSON.stringify(value)}`);
}

// ---- MSBuild evaluates every project after the solution opened: wait until the extension host is idle ----
const idleSince = { at: undefined };
const deadline = Date.now() + 15 * 60000;
while (Date.now() < deadline) {
    await win.waitForTimeout(1000);
    const recent = samples.filter(s => s.at > Date.now() - t0 - 5000);
    if (recent.length < 8) continue;
    const cpu = (recent.at(-1).hostCpu - recent[0].hostCpu) / ((recent.at(-1).at - recent[0].at) / 1000);
    // Not before the evaluations started (they start once the projects are read), or a minute passed without any
    const started = samples.some(s => s.msbuild > 0) || Date.now() - t0 > 60000;
    const busy = !started || cpu > 0.1 || recent.some(s => s.msbuild > 0);
    if (!busy) { idleSince.at ??= recent[0].at; if (Date.now() - t0 - idleSince.at > 5000) break; } else idleSince.at = undefined;
}
const evaluated = samples.filter(s => s.at <= (idleSince.at ?? Date.now() - t0));
report('openUntilIdle', {
    ms: idleSince.at ?? 'not idle in 15 min',
    hostCpuSeconds: +(evaluated.at(-1).hostCpu - (samples.find(s => s.hostCpu !== undefined)?.hostCpu ?? 0)).toFixed(1),
    msbuildCpuSeconds: +(evaluated.at(-1).childCpu - (samples.find(s => s.childCpu !== undefined)?.childCpu ?? 0)).toFixed(1),
    firstEvaluationMs: samples.find(s => s.msbuild > 0)?.at,
    hostRssPeakMb: Math.round(max(samples.map(s => s.hostRss))),
    hostRssMb: Math.round(samples.at(-1).hostRss),
    msbuildPeak: max(samples.map(s => s.msbuild)),
    windowTotalRssPeakMb: Math.round(max(samples.map(s => s.totalRss))),
});
await stopHostProfile('open');

// A plain click on a folder opens it at once; on a project it waits 250 ms for a double click, then opens it. Ctrl+click only moves the
// focus and the selection (no opening), so projects are focused that way and opened with Right.
const focus = name => timed({ click: name, ctrl: true }, { focused: name });

// ---- expand every solution folder: 500 project rows show ----
const folderTimes = [];
for (let a = 1; a <= 20; a++) {
    const area = `Area${String(a).padStart(2, '0')}`;
    folderTimes.push((await timed({ click: area }, { expanded: area })).ms);
    for (const group of ['Core', 'Features']) folderTimes.push((await timed({ click: group, after: area }, { expanded: group, after: area })).ms);
}
report('expandSolutionFolder', { medianMs: median(folderTimes), maxMs: max(folderTimes), lastMs: folderTimes.at(-1), rows: await frame.locator('.tree-node').count() });

// ---- a click and a key with 500 projects showing ----
const libName = n => `Area${String(Math.floor((n - 1) / 25) + 1).padStart(2, '0')}.Lib${String(n).padStart(4, '0')}`;
const clicks = [];
for (const n of [3, 77, 150, 260, 333, 420, 480, 499, 12, 250]) clicks.push(await timed({ click: libName(n), ctrl: true }, { selected: libName(n) }));
report('clickSelect560Rows', { medianMs: median(clicks.map(c => c.ms)), maxMs: max(clicks.map(c => c.ms)), longTaskMs: median(clicks.map(c => c.longTaskMs)) });
await focus(libName(100));
const keys = [];
for (let i = 0; i < 20; i++) {
    // the row below the focused one (a project, or the next area's folder)
    const next = await frame.evaluate(() => [...document.querySelectorAll('.tree-node')].findIndex(r => r.classList.contains('focused')) + 1);
    keys.push(await timed({ key: 'ArrowDown' }, { focusedIndex: next }, 10000));
}
report('arrowDown560Rows', { medianMs: median(keys.map(k => k.ms)), maxMs: max(keys.map(k => k.ms)), longTaskMs: median(keys.map(k => k.longTaskMs)) });

// ---- type-to-find: "area20.lib0499" letter by letter from the top ----
await focus('Area01');
const target = 'Area20.Lib0499';
const typeStart = Date.now();
const letters = [...target.toLowerCase()];
for (const ch of letters.slice(0, -1)) await timed({ key: ch }, { rowsAbove: 0 });
const last = await timed({ key: letters.at(-1) }, { focused: target }, 10000);
report('typeToFind', { found: !last.error, lastKeyMs: last.ms, totalMs: Date.now() - typeStart });

// ---- expanding a project (40 files) and its folders ----
await focus('Area20.Lib0500');
report('expandProject', await timed({ key: 'ArrowRight' }, { expanded: 'Area20.Lib0500' }));
for (const sub of ['Models', 'Services']) {
    await timed({ click: sub, after: 'Area20.Lib0500' }, { expanded: sub, after: 'Area20.Lib0500' }).then(r => report(`expand${sub}`, r));
}
// every project of one area open (25 projects, their files)
const projectTimes = [];
for (let n = 476; n <= 499; n++) {
    await focus(libName(n));
    projectTimes.push((await timed({ key: 'ArrowRight' }, { expanded: libName(n) })).ms);
}
report('expand24MoreProjects', { medianMs: median(projectTimes), maxMs: max(projectTimes), rows: await frame.locator('.tree-node').count() });
// a plain click on a file selects it (files have nothing to open)
const clicksMore = [];
for (const [file, project] of [['Module.cs', 'Area20.Lib0480'], ['README.md', 'Area20.Lib0490'], ['Constants.cs', 'Area20.Lib0476'], ['data.json', 'Area20.Lib0499'], ['notes.txt', 'Area20.Lib0485']]) {
    clicksMore.push(await timed({ click: file, after: project }, { selected: file, after: project }));
}
report('clickSelectManyRows', { medianMs: median(clicksMore.map(c => c.ms)), maxMs: max(clicksMore.map(c => c.ms)), longTaskMs: median(clicksMore.map(c => c.longTaskMs)), rows: clicksMore.at(-1).rows });

// ---- Show All Files on a project ----
await focus('Area20.Lib0500');
report('showAllFilesOn', await timed({ button: 'Show All Files' }, { pressed: 'Show All Files', value: true }));
report('showAllFilesOff', await timed({ button: 'Show All Files' }, { pressed: 'Show All Files', value: false }));

// ---- Sync with Active Document: a file of a collapsed project in the last area ----
const file = join(folder, 'src/Area19/Area19.Lib0470/Services/Service05.cs');
await win.keyboard.press('Control+p');
await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 10000 });
await win.keyboard.type(file);
await win.locator('.quick-input-list .monaco-list-row').first().waitFor({ timeout: 10000 });
await win.keyboard.press('Enter');
await win.locator('.tab.active', { hasText: 'Service05.cs' }).waitFor({ timeout: 30000 });
report('syncWithActiveDocument', await timed({ button: 'Sync with Active Document' }, { selected: 'Service05.cs', after: 'Area19.Lib0470' }));

// ---- the NuGet manager for the solution: Installed and Updates ----
const nugetStart = Date.now();
const manager = await openNuGetManager(win);
results.nugetOpenMs = Date.now() - nugetStart;
if (!manager) {
    report('nuget', 'the NuGet manager did not open');
} else {
    const listed = async (tab, pattern) => {
        const started = Date.now();
        await manager.getByRole('tab', { name: tab }).click();
        for (let i = 0; i < 600; i++) {
            const text = await manager.locator('body').innerText({ timeout: 1000 }).catch(() => '');
            if (pattern.test(text)) return Date.now() - started;
            await win.waitForTimeout(100);
        }
        return 'not listed in 60 s';
    };
    report('nugetInstalledMs', await listed('Installed', /Big\.Logging[\s\S]*Big\.Utilities|Big\.Utilities[\s\S]*Big\.Logging/));
    report('nugetUpdatesMs', await listed('Updates', /Big\.Json/));
}
await stopHostProfile('actions');

sample();
report('end', { hostRssMb: Math.round(samples.at(-1).hostRss), hostRssPeakMb: Math.round(max(samples.map(s => s.hostRss))), windowTotalRssMb: Math.round(samples.at(-1).totalRss), hostCpuSeconds: +(samples.at(-1).hostCpu - (samples.find(s => s.hostCpu !== undefined)?.hostCpu ?? 0)).toFixed(1) });
clearInterval(sampler);
writeFileSync(resultsFile, JSON.stringify(results, null, 2));
console.log(`\nresults: ${resultsFile}`);
hostProfiler?.close();
await app.close();
feed.close();
rmSync(work, { recursive: true, force: true });
