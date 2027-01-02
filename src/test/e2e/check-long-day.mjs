// A developer's day in one VS Code window (exploration of leaks, 2026-12-25; notes in docs/superpowers/notes/2026-12-25-long-day.md):
// the same window and copy of the sample run a loop of what a team does all day, round after round, for 10 minutes (default) or 90
// (LONG=1; LONG_DAY_MINUTES sets any length; run it with PW_BUDGET=110 then, its budget is the short run's):
// - the tree: Contoso > src > Shop.Core > Pricing expanded, Collapse All, expanded again
// - files opened from Quick Open (no test file: the C# server reports an error in ProductTests.cs that the status bar would count), one edited and saved (the file watchers see it) and the edit taken back
// - a build (Ctrl+Shift+B) with an error (Broken.cs): the status bar's Error List item counts it; fixed, built again: no error
// - the NuGet manager opened, its tabs Installed, Updates, Browse, closed
// - Test: Run All Tests in the Testing view, the run ends
// - F5 on Shop.Web (the startup project): the app answers, Debug: Stop ends it; when F5 never brings the app up (a debugger that
//   cannot debug on this machine) the rounds use Start Without Debugging and the terminal is killed
// - Start with dotnet watch (Hot Reload) on Shop.Api, a C# string changed: the app answers with it, the terminal killed (#132: Shop.Api
//   targets net11.0 when .NET 11 is installed, the workaround for source-built SDK 11's agent for .NET 10 apps)
// - the configuration switched to Release in the Solution Explorer's dropdown and back to Debug
// - Add > New Item... (a class) in Shop.Core and Delete; Add > Existing Project... (extra/Shop.Extra) on the solution and Remove
// - a git branch switch of the copy (50 files come and go at once): the tree shows them, then not
// Between the rounds and every LONG_DAY_SAMPLE seconds (300 for LONG=1, 60 else) a sample: the extension host's RSS, CPU, JS heap after
// a forced GC and its active resources (timers, watchers, sockets: process.getActiveResourcesInfo() over the inspector,
// --inspect-extensions), its file descriptors, inotify watches of the window's processes, the processes the window started (found by an
// environment variable of the run: MSBuild nodes and VBCSCompiler outlive their parent) by kind, the webviews, the extension's log (size,
// [error] lines). Written as CSV (LONG_DAY_CSV, default <temp>/long-day-<time>.csv). The checks at the end: every step worked in every
// round; between the rounds no app, dotnet watch, debugger or test host is left; the heap after GC, the timers, the file descriptors,
// the inotify watches, the webviews and the processes do not grow from round to round. LONG_DAY_STEPS=a,b runs only those steps.
// LONG_DAY_CSHARP=0 runs without the C# extension (Open VSX's, from ~/.vscode-oss). LONG_DAY_SNAPSHOTS=<folder>: heap snapshots of the
// extension host after the first and the last round.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, settle, check, runCommand, contextMenu, expandPath, rowInfo, solutionToolbar,
    openNuGetManager, closeActiveEditor, findFrame, modal, answerFileDialog, editorTabs, clearToasts, tempRoot, screenshotFailure, appFramework,
} from './lib.mjs';
import { testingView } from './lib-testing.mjs';

// The samples read /proc (memory, processes, file descriptors, inotify watches): Linux only. Windows CI ran it and failed on
// D:\proc\meminfo (run 51750909277); the leaks it looks for are in the extension's own code, the same on every system
if (process.platform !== 'linux') {
    console.log(`SKIP  a developer's day: its samples read /proc, which ${process.platform} does not have (Linux only)`);
    process.exit(0);
}

const LONG = process.env.LONG === '1';
const minutes = Number(process.env.LONG_DAY_MINUTES || (LONG ? 90 : 10));
const sampleSeconds = Number(process.env.LONG_DAY_SAMPLE || (LONG ? 300 : 60));
const csvFile = process.env.LONG_DAY_CSV || join(tempRoot, `long-day-${Date.now()}.csv`);
const snapshots = process.env.LONG_DAY_SNAPSHOTS;
const onlySteps = process.env.LONG_DAY_STEPS?.split(',').filter(Boolean);
const tag = `long-day-${process.pid}-${Date.now()}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Polls condition (errors count as not yet) until it holds or the seconds are over */
const until = async (condition, seconds) => {
    const end = Date.now() + seconds * 1000;
    for (;;) {
        if (await Promise.resolve().then(condition).catch(() => false)) return true;
        if (Date.now() > end) return false;
        await sleep(500);
    }
};
const freePort = () => new Promise(resolve => {
    const server = createServer().listen(0, 'localhost', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const fetchText = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.text(), () => undefined);
const memAvailableMb = () => Math.round(Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)?.[1] ?? 0) / 1024);

// ---- the workspace: the sample, free ports, Shop.Api on net11.0 (#132), an extra project, a git repository with a branch ----
const ws = prepareWorkspace({});
const ports = { web: await freePort(), webHttps: await freePort(), api: await freePort(), apiHttps: await freePort() };
const rewrite = (path, edit) => writeFileSync(join(ws.folder, path), edit(readFileSync(join(ws.folder, path), 'utf8')));
rewrite('src/Shop.Web/Properties/launchSettings.json', t => t.replaceAll('5184', ports.web).replaceAll('7237', ports.webHttps));
rewrite('src/Shop.Api/Properties/launchSettings.json', t => t.replaceAll('5280', ports.api).replaceAll('7280', ports.apiHttps));
const runtimes = execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8' });
const apiTfm = /Microsoft\.NETCore\.App 11\./.test(runtimes) ? 'net11.0' : null;
if (apiTfm) rewrite('src/Shop.Api/Shop.Api.csproj', t => t.replace(/<TargetFramework>net[\d.]+<\/TargetFramework>/, `<TargetFramework>${apiTfm}</TargetFramework>`));
const longDayText = n => `namespace Shop.Api;\n\npublic static class LongDay\n{\n    public static string Text() => "round ${n}";\n}\n`;
writeFileSync(join(ws.folder, 'src/Shop.Api/LongDay.cs'), longDayText(0));
rewrite('src/Shop.Api/Program.cs', t => t.replace('app.Run();', 'app.MapGet("/longday", () => Shop.Api.LongDay.Text());\n\napp.Run();'));
const extraProject = join(ws.folder, 'extra/Shop.Extra/Shop.Extra.csproj');
mkdirSync(join(ws.folder, 'extra/Shop.Extra'), { recursive: true });
writeFileSync(extraProject, `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${appFramework()}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
writeFileSync(join(ws.folder, 'extra/Shop.Extra/Extra.cs'), 'namespace Shop.Extra;\n\npublic class Extra { }\n');
const git = (...args) => execFileSync('git', ['-c', 'user.name=Long Day', '-c', 'user.email=long-day@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: ws.folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'the sample');
git('checkout', '-q', '-b', 'feature');
mkdirSync(join(ws.folder, 'src/Shop.Core/Generated'), { recursive: true });
for (let i = 0; i < 50; i++) writeFileSync(join(ws.folder, `src/Shop.Core/Generated/Generated${i}.cs`), `namespace Shop.Core.Generated;\n\npublic class Generated${i} { public int Value => ${i}; }\n`);
rewrite('README.md', t => `${t}\nOn the feature branch.\n`);
git('add', '-A');
git('commit', '-q', '-m', 'feature: 50 files');
git('checkout', '-q', 'main');
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });

// The C# extension: Open VSX's (the only one this machine has; Microsoft's when installed is linked too by csharp: true)
const csharp = process.env.LONG_DAY_CSHARP !== '0';
const inspectPort = await freePort();
const { app, win } = await launch(ws, {
    csharp,
    args: ['--password-store=basic', `--inspect-extensions=${inspectPort}`],
    env: { SHINOBI_LONG_DAY: tag, DBUS_SESSION_BUS_ADDRESS: 'disabled:' },
});
// read once: after app.close() Playwright no longer answers app.process()
const rootPid = app.process().pid;

// ---- measuring ----
/** Every process of this run (the variable is inherited, also by processes that left the window's tree), with its kind */
function runProcesses() {
    const all = [];
    for (const entry of readdirSync('/proc')) {
        if (!/^\d+$/.test(entry)) continue;
        try {
            const ppid = Number(readFileSync(`/proc/${entry}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')[1]);
            let tagged = false;
            try { tagged = readFileSync(`/proc/${entry}/environ`, 'latin1').includes(`SHINOBI_LONG_DAY=${tag}`); } catch { /* not ours */ }
            all.push({ pid: Number(entry), ppid, tagged });
        } catch { /* gone */ }
    }
    // the window's process tree (Electron's zygote children show the zygote's environment) and what has the variable
    const ours = new Set(all.filter(p => p.tagged).map(p => p.pid));
    const root = rootPid;
    const below = new Set([root]);
    for (let grew = true; grew;) { grew = false; for (const p of all) if (!below.has(p.pid) && below.has(p.ppid)) { below.add(p.pid); grew = true; } }
    const list = [];
    for (const pid of new Set([...ours, ...below])) {
        try {
            const cmd = readFileSync(`/proc/${pid}/cmdline`, 'latin1').split('\0').join(' ').trim();
            const rss = Number(readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)?.[1] ?? 0);
            list.push({ pid, cmd, rss, kind: kindOf(cmd) });
        } catch { /* gone */ }
    }
    return list;
}
function kindOf(cmd) {
    if (/--type=renderer/.test(cmd)) return 'renderer';
    if (/node\.mojom\.NodeService/.test(cmd) && /--inspect-port|--dns-result-order/.test(cmd)) return 'host';
    if (/MSBuild\.dll.*(nodemode|nodeReuse)/i.test(cmd)) return 'msbuild';
    if (/VBCSCompiler/.test(cmd)) return 'vbcs';
    if (/Microsoft\.CodeAnalysis\.LanguageServer|roslyn/i.test(cmd)) return 'roslyn';
    if (/rzls|razor/i.test(cmd)) return 'razor';
    if (/netcoredbg|vsdbg/.test(cmd)) return 'debugger';
    if (/dotnet-watch|dotnet watch|DotNetDeltaApplier/.test(cmd)) return 'watch';
    if (/testhost|vstest|Shop\.Core\.(XUnit2|NUnit)?Tests/.test(cmd)) return 'testhost';
    if (/Shop\.(Web|Api|Worker|Storefront)(\.dll)?\b/.test(cmd) && !/\b(build|restore|msbuild)\b/i.test(cmd)) return 'app';
    if (/\bdotnet\b/.test(cmd)) return 'dotnet';
    if (/^(\/usr\/bin\/)?(ba|z)?sh\b|\/bin\/(ba|z)?sh\b/.test(cmd)) return 'shell';
    return 'other';
}
const host = { pid: undefined, cpu: undefined, at: undefined };
const cpuTicks = pid => {
    try { const f = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' '); return Number(f[11]) + Number(f[12]); } catch { return undefined; }
};
const fdCount = pid => { try { return readdirSync(`/proc/${pid}/fd`).length; } catch { return undefined; } };
const inotifyWatches = pid => {
    let sum = 0;
    try {
        for (const fd of readdirSync(`/proc/${pid}/fd`)) {
            try {
                if (readlinkSync(`/proc/${pid}/fd/${fd}`) !== 'anon_inode:inotify') continue;
                sum += (readFileSync(`/proc/${pid}/fdinfo/${fd}`, 'utf8').match(/^inotify wd:/gm) ?? []).length;
            } catch { /* closed meanwhile */ }
        }
    } catch { /* gone */ }
    return sum;
};

/** The extension host's inspector (Chrome DevTools protocol over a WebSocket) */
async function connectInspector() {
    let target;
    await until(async () => (target = (await fetch(`http://127.0.0.1:${inspectPort}/json/list`).then(r => r.json()))?.[0]?.webSocketDebuggerUrl), 60);
    if (!target) return undefined;
    const socket = new WebSocket(target);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const pending = new Map();
    const listeners = new Map();
    socket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
        else if (message.method) listeners.get(message.method)?.(message.params);
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method}: no answer`)); }, 120000);
        pending.set(++id, message => { clearTimeout(timer); resolve(message); });
        socket.send(JSON.stringify({ id, method, params }));
    });
    return {
        send,
        on: (method, fn) => listeners.set(method, fn),
        /** JSON of an expression evaluated in the extension host */
        evaluate: async expression => JSON.parse((await send('Runtime.evaluate', { expression: `JSON.stringify(${expression})`, returnByValue: true })).result?.result?.value ?? 'null'),
        close: () => socket.close(),
    };
}
let inspector;

/** The extension's log (the "Shinobi .NET Studio" output channel's file) */
function extensionLog() {
    const files = [];
    const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const full = join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (/Shinobi \.NET Studio\.log$/.test(entry.name)) files.push(full); } };
    try { walk(join(ws.work, 'profile/logs')); } catch { /* none yet */ }
    let size = 0, errors = 0;
    const lines = [];
    for (const file of files) {
        const text = readFileSync(file, 'utf8');
        size += statSync(file).size;
        for (const line of text.split('\n')) if (/\[error\]/.test(line)) { errors++; lines.push(line); }
    }
    return { size, errors, lines };
}

const t0 = Date.now();
const samples = [];
const columns = ['minute', 'round', 'kind', 'step', 'host_rss_mb', 'host_cpu_pct', 'heap_mb', 'host_fds', 'inotify', 'timers', 'fs_watchers', 'resources', 'webviews', 'procs', 'msbuild', 'vbcs', 'roslyn', 'razor', 'debugger', 'watch', 'testhost', 'app', 'dotnet', 'shell', 'other', 'renderer', 'renderer_rss_mb', 'roslyn_rss_mb', 'all_rss_mb', 'log_kb', 'log_errors', 'mem_avail_mb'];
writeFileSync(csvFile, `${columns.join(',')}\n`);
console.log(`samples: ${csvFile}`);
let round = 0;
let currentStep = 'start';
let sampling = Promise.resolve();

/** One sample; `kind` 'quiet' (between rounds, after a pause, GC first) or 'periodic' (whatever runs) */
function sample(kind) {
    sampling = sampling.then(async () => {
        const procs = runProcesses();
        if (!host.pid || !procs.some(p => p.pid === host.pid)) host.pid = procs.find(p => p.kind === 'host')?.pid;
        const now = Date.now();
        const ticks = host.pid ? cpuTicks(host.pid) : undefined;
        const cpu = host.cpu !== undefined && ticks !== undefined ? Math.round((ticks - host.cpu) / 100 / ((now - host.at) / 1000) * 1000) / 10 : '';
        host.cpu = ticks; host.at = now;
        let heap = '', timers = '', watchers = '', resources = '';
        if (inspector) {
            try {
                if (kind === 'quiet') await inspector.send('HeapProfiler.collectGarbage');
                const usage = await inspector.send('Runtime.getHeapUsage');
                heap = Math.round(usage.result.usedSize / 1024 / 1024 * 10) / 10;
                const info = await inspector.evaluate('process.getActiveResourcesInfo()');
                resources = info.length;
                timers = info.filter(r => r === 'Timeout').length;
                watchers = info.filter(r => /FSEvent|StatWatcher/.test(r)).length;
            } catch (e) { console.log(`      (inspector: ${e.message})`); }
        }
        const count = k => procs.filter(p => p.kind === k).length;
        const rssOf = k => Math.round(procs.filter(p => p.kind === k).reduce((s, p) => s + p.rss, 0) / 1024);
        const webviews = win.frames().filter(f => f.url().startsWith('vscode-webview://') && /index\.html/.test(f.url())).length;
        const log = extensionLog();
        const hostProc = procs.find(p => p.pid === host.pid);
        const row = {
            minute: Math.round((now - t0) / 6000) / 10, round, kind, step: currentStep,
            host_rss_mb: hostProc ? Math.round(hostProc.rss / 1024) : '', host_cpu_pct: cpu, heap_mb: heap,
            host_fds: host.pid ? fdCount(host.pid) : '', inotify: procs.reduce((s, p) => s + inotifyWatches(p.pid), 0),
            timers, fs_watchers: watchers, resources, webviews, procs: procs.length,
            msbuild: count('msbuild'), vbcs: count('vbcs'), roslyn: count('roslyn'), razor: count('razor'), debugger: count('debugger'), watch: count('watch'),
            testhost: count('testhost'), app: count('app'), dotnet: count('dotnet'), shell: count('shell'), other: count('other'), renderer: count('renderer'), renderer_rss_mb: rssOf('renderer'), roslyn_rss_mb: rssOf('roslyn'),
            all_rss_mb: Math.round(procs.reduce((s, p) => s + p.rss, 0) / 1024), log_kb: Math.round(log.size / 1024), log_errors: log.errors, mem_avail_mb: memAvailableMb(),
        };
        samples.push({ ...row, procList: procs });
        if (kind === 'quiet') for (const p of procs.filter(p => ['dotnet', 'roslyn', 'msbuild', 'vbcs', 'shell'].includes(p.kind))) console.log(`        ${p.kind} ${p.pid} ${Math.round(p.rss / 1024)} MB ${p.cmd.slice(0, 160)}`);
        appendFileSync(csvFile, `${columns.map(c => row[c]).join(',')}\n`);
        console.log(`      sample ${kind} m${row.minute} r${round}: host ${row.host_rss_mb} MB, heap ${heap} MB, cpu ${cpu}%, timers ${timers}, fds ${row.host_fds}, inotify ${row.inotify}, webviews ${webviews}, procs ${row.procs} (msbuild ${row.msbuild}, vbcs ${row.vbcs}, roslyn ${row.roslyn}, debugger ${row.debugger}, watch ${row.watch}, testhost ${row.testhost}, app ${row.app}, dotnet ${row.dotnet}, shell ${row.shell}), log ${row.log_kb} KB / ${log.errors} errors, free ${row.mem_avail_mb} MB`);
    }).catch(e => console.log(`      (sample failed: ${e.message})`));
    return sampling;
}

async function heapSnapshot(name) {
    if (!snapshots || !inspector) return;
    mkdirSync(snapshots, { recursive: true });
    const file = join(snapshots, `${name}.heapsnapshot`);
    writeFileSync(file, '');
    inspector.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => appendFileSync(file, chunk));
    await inspector.send('HeapProfiler.collectGarbage');
    await inspector.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    console.log(`      heap snapshot: ${file}`);
}

// ---- the steps of a round ----
let tree;
const solutionExplorer = async () => (tree = await openSolutionExplorer(win));
const statusItem = win.locator('.statusbar-item[id$="shinobi.errorList.status"]');
const errorCount = async () => Number((await statusItem.innerText({ timeout: 1000 }).catch(() => '')).trim().split(/\s+/)[0]);
let f5Mode = 'debug';
const appUrl = `http://localhost:${ports.web}`;
const apiUrl = `http://localhost:${ports.api}`;
const kindAlive = kind => runProcesses().filter(p => p.kind === kind);
const appsOf = name => runProcesses().filter(p => p.kind === 'app' && p.cmd.includes(name));
const building = () => runProcesses().filter(p => /\bdotnet\b.*\bbuild\b/.test(p.cmd) && !/nodemode|nodeReuse|VBCSCompiler/.test(p.cmd));
const killActiveTerminal = () => runCommand(win, 'Terminal: Kill the Active Terminal Instance');

const steps = {
    async tree() {
        await solutionExplorer();
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Pricing']);
        if (!await until(() => rowInfo(tree, 'PriceCalculator.cs'), 30)) throw new Error('Pricing shows no PriceCalculator.cs');
        await solutionToolbar(win, tree).click('Collapse All');
        if (!await until(async () => !await rowInfo(tree, 'Shop.Core'), 15)) throw new Error('Collapse All left Shop.Core visible');
        await expandPath(win, tree, ['Contoso', 'tests', 'Shop.Core.Tests']);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
        if (!await until(() => rowInfo(tree, 'Index.cshtml'), 30)) throw new Error('Pages shows no Index.cshtml');
    },
    async files() {
        for (const name of ['Order.cs', 'PriceCalculator.cs', 'Program.cs', 'Index.cshtml', 'Worker.cs']) {
            await win.keyboard.press('Control+p');
            await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
            await win.keyboard.type(name);
            await win.waitForTimeout(800); // deliberate: Quick Open's search before Enter (input)
            await win.keyboard.press('Enter');
            if (!await until(async () => (await editorTabs(win)).includes(name), 15)) throw new Error(`${name} did not open`);
        }
    },
    async edit() {
        const file = join(ws.folder, 'src/Shop.Core/Pricing/PriceCalculator.cs');
        const original = readFileSync(file, 'utf8');
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('PriceCalculator.cs');
        await win.waitForTimeout(800); // deliberate: Quick Open's search before Enter (input)
        await win.keyboard.press('Enter');
        await win.locator('.editor-group-container.active .monaco-editor textarea').first().waitFor({ timeout: 10000 });
        await win.waitForTimeout(500); // deliberate: the editor takes the focus (input)
        await win.keyboard.press('Control+End');
        await win.keyboard.type(`// long day ${round}`);
        await win.keyboard.press('Escape');
        await win.keyboard.press('Control+s');
        if (!await until(() => readFileSync(file, 'utf8').includes(`// long day ${round}`), 20)) throw new Error('the edit was not saved');
        await win.keyboard.press('Home');
        await win.keyboard.press('Shift+End');
        await win.keyboard.press('Delete');
        await win.keyboard.press('Control+s');
        if (!await until(() => readFileSync(file, 'utf8') === original, 20)) throw new Error(`the file did not come back: ${JSON.stringify(readFileSync(file, 'utf8').slice(-80))}`);
    },
    async build() {
        const broken = join(ws.folder, 'src/Shop.Core/Broken.cs');
        // The item counts the build's errors and the C# server's: what the server has of its own (a test project it has not loaded yet)
        // is the baseline
        const before = await errorCount();
        const build = async what => {
            // VS Code ends the task a moment after its process: pressed at once, Ctrl+Shift+B found the build task still active and
            // asked "Select an instance to terminate" (2026-12-25, round 2); then Escape and again, as a person would
            let started = false;
            for (let attempt = 1; attempt <= 3 && !started; attempt++) {
                await win.keyboard.press('Control+Shift+b');
                started = await until(() => building().length > 0, 20);
                if (!started && await win.locator('.quick-input-widget input[placeholder*="terminate"]').isVisible().catch(() => false)) {
                    console.log(`      ${what}: "Select an instance to terminate" (the last build task still active), Escape and again`);
                    await win.keyboard.press('Escape');
                    await win.waitForTimeout(2000); // deliberate: VS Code ends the task (input)
                }
            }
            if (!started) throw new Error(`${what}: no dotnet build started`);
            if (!await until(() => building().length === 0, 300)) throw new Error(`${what}: the build did not end`);
        };
        writeFileSync(broken, 'namespace Shop.Core;\n\npublic class Broken\n{\n    public int Value() { int x = "text"; return x; }\n}\n');
        await build('with an error');
        if (!await until(async () => await errorCount() > before, 30)) throw new Error(`the build's error was not counted: ${before} -> ${await statusItem.innerText({ timeout: 1000 }).catch(() => '')}`);
        writeFileSync(broken, 'namespace Shop.Core;\n\npublic class Broken\n{\n    public int Value() { int x = 1; return x; }\n}\n');
        await build('fixed');
        if (!await until(async () => await errorCount() <= before, 60)) throw new Error(`the error stayed after the fix: ${before} -> ${await statusItem.innerText({ timeout: 1000 }).catch(() => '')}`);
        rmSync(broken, { force: true });
    },
    async nuget() {
        const manager = await openNuGetManager(win);
        if (!manager) throw new Error('the NuGet manager did not open');
        for (const tab of ['Installed', 'Updates', 'Browse', 'Installed']) {
            await manager.getByRole('tab', { name: tab }).click({ timeout: 15000 });
            await win.waitForTimeout(1500); // deliberate: the tab loads its list (a person looks at it)
        }
        await win.locator('.tabs-container .tab', { hasText: /NuGet/ }).first().click();
        await closeActiveEditor(win);
        if (!await until(async () => !(await editorTabs(win)).some(t => /NuGet/.test(t)), 10)) throw new Error('the NuGet manager stayed open');
    },
    async tests() {
        const t = testingView(win);
        await t.show();
        await runCommand(win, 'Test: Run All Tests');
        if (!await t.waitForRunEnd(480)) throw new Error('the test run did not end');
        let entries = [];
        const failing = () => entries.filter(e => e.name === 'FailsOnPurpose');
        if (!await t.waitFor(async () => { entries = await t.walk(); return failing().length >= 3 && failing().every(e => e.state === 'failed') && entries.some(e => e.state === 'passed'); }, 120))
            throw new Error(`no results: ${JSON.stringify(entries.slice(0, 12).map(e => `${e.key} [${e.state}]`))}`);
        await runCommand(win, 'Test: Clear All Results');
        if (!await until(() => kindAlive('testhost').length === 0, 60)) throw new Error(`test hosts stayed: ${JSON.stringify(kindAlive('testhost').map(p => p.cmd.slice(0, 120)))}`);
        await solutionExplorer();
    },
    async f5() {
        if (f5Mode === 'debug') {
            await runCommand(win, 'Debug: Start Debugging');
            const started = await until(async () => await fetchText(appUrl) !== undefined, 240);
            if (!started) {
                console.log('      F5 did not bring Shop.Web up: the rounds use Start Without Debugging from now on');
                await runCommand(win, 'Debug: Stop').catch(() => {});
                f5Mode = 'run';
                await until(() => appsOf('Shop.Web').length === 0 && kindAlive('debugger').length === 0, 30);
            } else {
                await win.waitForTimeout(3000); // deliberate: the app runs a moment, as when a person looks at it
                await runCommand(win, 'Debug: Stop');
                if (!await until(async () => await portFree(ports.web) && appsOf('Shop.Web').length === 0 && kindAlive('debugger').length === 0, 60))
                    throw new Error(`Stop left: ${JSON.stringify([...appsOf('Shop.Web'), ...kindAlive('debugger')].map(p => p.cmd.slice(0, 120)))}`);
                return;
            }
        }
        await runCommand(win, 'Debug: Start Without Debugging');
        if (!await until(async () => await fetchText(appUrl) !== undefined, 240)) throw new Error('Start Without Debugging: Shop.Web did not answer');
        await win.waitForTimeout(3000); // deliberate: the app runs a moment
        await runCommand(win, 'Debug: Stop').catch(() => {});
        if (!await until(async () => await portFree(ports.web), 15)) await killActiveTerminal();
        if (!await until(async () => await portFree(ports.web) && appsOf('Shop.Web').length === 0, 60)) throw new Error('Shop.Web kept running');
    },
    async hotReload() {
        writeFileSync(join(ws.folder, 'src/Shop.Api/LongDay.cs'), longDayText(0));
        await solutionExplorer();
        await expandPath(win, tree, ['Contoso', 'src']);
        await contextMenu(win, tree, 'Shop.Api', ['Debug', 'Start with dotnet watch (Hot Reload)']);
        if (!await until(async () => (await fetchText(`${apiUrl}/longday`)) === 'round 0', 300)) throw new Error(`dotnet watch: Shop.Api did not answer "round 0" (${await fetchText(`${apiUrl}/longday`)})`);
        writeFileSync(join(ws.folder, 'src/Shop.Api/LongDay.cs'), longDayText(round));
        if (!await until(async () => (await fetchText(`${apiUrl}/longday`)) === `round ${round}`, 120)) throw new Error(`Hot Reload: still "${await fetchText(`${apiUrl}/longday`)}"`);
        await killActiveTerminal();
        if (!await until(async () => await portFree(ports.api) && kindAlive('watch').length === 0 && appsOf('Shop.Api').length === 0, 60))
            throw new Error(`the terminal's end left: ${JSON.stringify([...kindAlive('watch'), ...appsOf('Shop.Api')].map(p => p.cmd.slice(0, 120)))}`);
        writeFileSync(join(ws.folder, 'src/Shop.Api/LongDay.cs'), longDayText(0));
    },
    async configuration() {
        await solutionExplorer();
        for (const name of ['Release', 'Debug']) {
            await tree.getByRole('button', { name: 'Solution Configuration' }).click();
            await tree.getByRole('menuitemradio', { name, exact: true }).click();
            if (!await until(async () => (await tree.getByRole('button', { name: 'Solution Configuration' }).innerText({ timeout: 1000 })).includes(name), 15)) throw new Error(`the dropdown does not show ${name}`);
        }
    },
    async addRemoveFile() {
        await solutionExplorer();
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await contextMenu(win, tree, 'Shop.Core', ['Add', 'New Item...']);
        const wiz = await findFrame(win, /Add New Item to/, 60);
        if (!wiz) throw new Error('Add New Item did not open');
        await wiz.locator('[role=listbox] [role=option]').first().waitFor({ timeout: 60000 });
        await wiz.getByPlaceholder('Search templates').fill('Class');
        await win.waitForTimeout(800); // deliberate: the search filters the list (input)
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^\s*Class/ }).first().click();
        await win.waitForTimeout(500); // deliberate: the template's options show (input)
        const name = `LongDay${round}`;
        await wiz.locator('#name').fill(name);
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const file = join(ws.folder, `src/Shop.Core/${name}.cs`);
        if (!await until(() => existsSync(file) && /class/.test(readFileSync(file, 'utf8')), 60)) throw new Error(`${name}.cs was not written`);
        if (!await until(() => rowInfo(tree, `${name}.cs`), 30)) throw new Error(`${name}.cs is not in the tree`);
        // the editor of the new file
        if ((await editorTabs(win)).includes(`${name}.cs`)) await runCommand(win, 'View: Close All Editors');
        await contextMenu(win, tree, `${name}.cs`, ['Delete']);
        const ask = await modal(win, 10);
        if (ask) await ask.press('Delete');
        if (!await until(() => !existsSync(file), 20)) throw new Error(`${name}.cs was not deleted`);
        if (!await until(async () => !await rowInfo(tree, `${name}.cs`), 20)) throw new Error(`${name}.cs stayed in the tree`);
    },
    async addRemoveProject() {
        await solutionExplorer();
        const solution = () => readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8');
        await contextMenu(win, tree, 'Contoso', ['Add', 'Existing Project...']);
        await answerFileDialog(win, extraProject);
        if (!await until(() => solution().includes('Shop.Extra.csproj'), 30)) throw new Error('Shop.Extra did not go into the solution');
        if (!await until(() => rowInfo(tree, 'Shop.Extra'), 30)) throw new Error('Shop.Extra is not in the tree');
        await settle(win, tree);
        await contextMenu(win, tree, 'Shop.Extra', ['Remove from Solution']);
        const ask = await modal(win, 10);
        if (ask) await ask.press(/Remove/.test(ask.text) ? 'Remove' : 'OK');
        if (!await until(() => !solution().includes('Shop.Extra.csproj'), 30)) throw new Error('Shop.Extra stayed in the solution');
        if (!await until(async () => !await rowInfo(tree, 'Shop.Extra'), 30)) throw new Error('Shop.Extra stayed in the tree');
    },
    async branch() {
        await solutionExplorer();
        // what the round left: the files of the copy as committed
        git('checkout', '-q', '--', '.');
        git('checkout', '-q', 'feature');
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        if (!await until(() => rowInfo(tree, 'Generated'), 60)) throw new Error('after the switch to feature no Generated folder');
        git('checkout', '-q', 'main');
        if (!await until(async () => !await rowInfo(tree, 'Generated'), 60)) throw new Error('after the switch back Generated stayed');
    },
};
const order = ['tree', 'files', 'edit', 'build', 'nuget', 'tests', 'f5', 'hotReload', 'configuration', 'addRemoveFile', 'addRemoveProject', 'branch'];
const results = Object.fromEntries(order.map(s => [s, { ok: 0, failed: [] }]));

let stoppedForMemory = false;
let periodic;
try {
    await solutionExplorer();
    await settle(win, tree);
    inspector = await connectInspector();
    check('the extension host\'s inspector answers (--inspect-extensions)', !!inspector);
    await until(() => runProcesses().some(p => p.kind === 'host'), 30);
    await sample('quiet');
    periodic = setInterval(() => void sample('periodic'), sampleSeconds * 1000);
    const deadline = t0 + minutes * 60000;
    while (Date.now() < deadline || round === 0) {
        if (memAvailableMb() < 6000) { console.log(`NOTE  ${memAvailableMb()} MB available: the loop stops (another agent's work needs the memory)`); stoppedForMemory = true; break; }
        round++;
        console.log(`round ${round} (minute ${Math.round((Date.now() - t0) / 6000) / 10})`);
        for (const step of order) {
            if (onlySteps && !onlySteps.includes(step)) continue;
            currentStep = step;
            const started = Date.now();
            try {
                await clearToasts(win).catch(() => {});
                await steps[step]();
                results[step].ok++;
                console.log(`   ${step}: ${Math.round((Date.now() - started) / 1000)} s`);
            } catch (e) {
                results[step].failed.push(`round ${round}: ${String(e?.message ?? e).split('\n')[0]}`);
                console.log(`   ${step}: FAILED after ${Math.round((Date.now() - started) / 1000)} s: ${String(e?.message ?? e).split('\n')[0]}`);
                await win.screenshot({ path: join(tempRoot, `pw-long-day-${step}-r${round}.png`) }).catch(() => {});
                await win.keyboard.press('Escape').catch(() => {});
            }
        }
        currentStep = 'quiet';
        await runCommand(win, 'View: Close All Editors').catch(() => {});
        await win.waitForTimeout(5000); // deliberate: what the round started ends first
        // the quiet sample's CPU is the host's while nothing happens (timers that keep running): from here
        if (host.pid) { host.cpu = cpuTicks(host.pid); host.at = Date.now(); }
        await win.waitForTimeout(20000); // deliberate: the quiet sample measures the window at rest, after what the round started has ended
        if (round === 1) await heapSnapshot('round-1');
        await sample('quiet');
    }
    clearInterval(periodic);
    await sampling;
    await heapSnapshot(`round-${round}`);

    // ---- what the day shows ----
    for (const step of order) {
        if (onlySteps && !onlySteps.includes(step)) continue;
        check(`${step} worked in every round (${results[step].ok}/${round})`, results[step].failed.length === 0, JSON.stringify(results[step].failed));
    }
    const quiet = samples.filter(s => s.kind === 'quiet' && s.round > 0);
    const left = quiet.flatMap(s => s.procList.filter(p => ['app', 'watch', 'debugger', 'testhost'].includes(p.kind)).map(p => `r${s.round} ${p.kind} ${p.cmd.slice(0, 100)}`));
    check('between the rounds no app, dotnet watch, debugger or test host is left', left.length === 0, JSON.stringify(left));
    // Growth from the first quiet sample after a round to the last (the first round loads what a day keeps: the projects, the C#
    // server's state, the webviews' code); with one round only there is nothing to compare
    if (quiet.length >= 2) {
        const first = quiet[0], last = quiet.at(-1);
        // With six samples or more the median of the first three against the last three: one sample taken while a garbage collection
        // or a background refresh was due is not a trend
        const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
        const level = (samples, column) => median(samples.map(s => Number(s[column])));
        const grows = (column, allowed) => {
            const [from, to] = quiet.length >= 6 ? [level(quiet.slice(0, 3), column), level(quiet.slice(-3), column)] : [Number(first[column]), Number(last[column])];
            check(`${column} does not grow from round ${first.round} to ${last.round} by more than ${allowed} (${from} -> ${to})`, !(to > from + allowed), JSON.stringify(quiet.map(s => s[column])));
        };
        grows('heap_mb', 20);
        // A long day (15 rounds or more): the heap's growth a round, from round 3 (V8 has compiled most of what the rounds run by then).
        // 2026-12-25: 0.205 MB a round (median of three rounds) with the Test Explorer keeping every test tree after a configuration switch (#205), 0.110 after the
        // fix (V8's optimized code and VS Code's own history of test results, which has a limit)
        if (quiet.length >= 15) {
            const from = level(quiet.slice(2, 5), 'heap_mb'), to = level(quiet.slice(-3), 'heap_mb');
            const perRound = (to - from) / (Number(last.round) - Number(quiet[3].round));
            check(`the heap grows by at most 0.16 MB a round from round 3 (${perRound.toFixed(3)} MB: ${from} -> ${to})`, perRound <= 0.16, JSON.stringify(quiet.map(s => s.heap_mb)));
        }
        grows('timers', 10);
        grows('fs_watchers', 5);
        grows('host_fds', 40);
        grows('inotify', 500);
        grows('webviews', 0);
        grows('procs', 6);
        grows('renderer', 0);
        grows('host_rss_mb', 120);
        grows('shell', 2);
        grows('host_cpu_pct', 5);
    }
    const log = extensionLog();
    console.log(`      the extension's log: ${Math.round(log.size / 1024)} KB, ${log.errors} [error] lines${log.lines.length ? `:\n${[...new Set(log.lines.map(l => l.replace(/^\S+ \S+ /, '').slice(0, 300)))].slice(0, 30).map(l => `        ${l}`).join('\n')}` : ''}`);
    console.log(`      rounds: ${round} in ${Math.round((Date.now() - t0) / 60000)} min${stoppedForMemory ? ' (stopped: memory)' : ''}; samples: ${csvFile}`);
} catch (e) {
    await screenshotFailure(win);
    check('the day ran through', false, String(e?.stack ?? e).split('\n').slice(0, 3).join(' '));
} finally {
    clearInterval(periodic);
    inspector?.close();
    await app.close().catch(() => {});
    // what outlived the window (MSBuild nodes, VBCSCompiler, an app): ended, and named
    const after = runProcesses();
    if (after.length) console.log(`      still running after the window closed: ${after.map(p => `${p.kind} ${p.pid}`).join(', ')}`);
    for (const p of after) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
}
