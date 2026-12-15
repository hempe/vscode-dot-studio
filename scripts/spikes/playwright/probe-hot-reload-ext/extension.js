// Probe for roadmap 1.4 item 2 (Hot Reload while debugging), not shipped. Loaded with --extensionDevelopmentPath by
// probe-hot-reload-run.mjs next to a C# extension (Microsoft's with vsdbg, or muhammad-sammy.csharp with netcoredbg).
// It runs `dotnet watch` on the copied Shop.Web, attaches the editor's coreclr debugger to the app process through the
// VS Code API (vscode.debug.startDebugging, as a feature would), edits ProbeEndpoint.cs on disk and records, as JSON
// lines in HR_PROBE_OUT: dotnet watch's output, the DAP events (stopped, breakpoint), the setBreakpoints answers, the
// line each stop is on, and what GET /probe returns (which version of the method ran).
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const out = process.env.HR_PROBE_OUT;
const ws = process.env.HR_PROBE_WS;
const only = (process.env.HR_PROBE_SCENARIOS || 'S1,S2,S3,S4,S5').split(',');
const project = path.join(ws || '', 'src/Shop.Web/Shop.Web.csproj');
const probeFile = path.join(ws || '', 'src/Shop.Web/ProbeEndpoint.cs');
const url = 'http://localhost:5184/probe';
const t0 = Date.now();

function log(kind, data = {}) {
    fs.appendFileSync(out, JSON.stringify({ t: Date.now() - t0, kind, ...data }) + '\n');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- ProbeEndpoint.cs versions. Line numbers (1-based) are what the breakpoints use.
// v1: return on line 9. v2/v2b (body edits, hot-reloadable): `var c` on line 9, return on line 10.
// v3 (rude edit: base class changed), same body lines as v2.
function source(version) {
    const head = version === 'v3' ? 'public class ProbeEndpoint : System.Attribute' : 'public class ProbeEndpoint';
    const body = version === 'v1'
        ? ['        var a = 1;', '        var b = a + 1;', '        return $"v1:{b}";']
        : ['        var a = 1;', '        var b = a + 1;', '        var c = b * 10;', `        return $"${version}:{c}";`];
    return ['namespace Shop.Web;', '', head, '{', '    public static string Value()', '    {', ...body, '    }', '}', ''].join('\n');
}
function writeVersion(version) {
    fs.writeFileSync(probeFile, source(version));
    log('edit', { version });
}

// ---- DAP tracking
const stopWaiters = [];
const pendingStops = [];
let sessions = [];
let attachCount = 0;
function trackerFactory() {
    return {
        createDebugAdapterTracker(session) {
            return {
                onWillReceiveMessage(m) {
                    if (m.type === 'request' && (m.command === 'setBreakpoints' || m.command === 'attach')) {
                        log('dap-request', { session: session.id, command: m.command, args: m.command === 'setBreakpoints' ? { lines: m.arguments.lines, source: path.basename(m.arguments.source?.path || '') } : m.arguments });
                    }
                },
                onDidSendMessage(m) {
                    if (m.type === 'response' && (m.command === 'setBreakpoints' || m.command === 'attach')) {
                        log('dap-response', { session: session.id, command: m.command, success: m.success, message: m.message, breakpoints: m.body?.breakpoints?.map(b => ({ verified: b.verified, line: b.line, message: b.message })) });
                    }
                    if (m.type === 'event' && ['stopped', 'breakpoint', 'exited', 'terminated'].includes(m.event)) {
                        log('dap-event', { session: session.id, event: m.event, body: m.event === 'breakpoint' ? { reason: m.body.reason, verified: m.body.breakpoint?.verified, line: m.body.breakpoint?.line, message: m.body.breakpoint?.message } : m.body });
                        if (m.event === 'stopped') {
                            const stop = { session, threadId: m.body.threadId, reason: m.body.reason, t: Date.now() };
                            const w = stopWaiters.shift();
                            if (w) w(stop); else pendingStops.push(stop);
                        }
                    }
                    if (m.type === 'event' && m.event === 'output' && /hot|reload|update|apply|edit|error/i.test(m.body?.output || '')) {
                        log('dap-output', { session: session.id, output: String(m.body.output).slice(0, 400) });
                    }
                },
                onError(e) { log('dap-error', { session: session.id, error: String(e) }); },
                onExit(code, signal) { log('dap-exit', { session: session.id, code, signal }); },
            };
        },
    };
}
function nextStop(ms) {
    if (pendingStops.length) return Promise.resolve(pendingStops.shift());
    return new Promise(resolve => {
        const w = v => { clearTimeout(timer); resolve(v); };
        const timer = setTimeout(() => { const i = stopWaiters.indexOf(w); if (i >= 0) stopWaiters.splice(i, 1); resolve(undefined); }, ms);
        stopWaiters.push(w);
    });
}

/** GET /probe; every stop while the request runs is recorded (line, method) and continued */
async function request(label) {
    const started = Date.now();
    if (pendingStops.length) log('stops-before-request', { label, count: pendingStops.length, ages: pendingStops.map(p => started - p.t) });
    let done = false;
    const fetched = fetch(url, { signal: AbortSignal.timeout(30000) }).then(r => r.text(), e => `ERROR ${e.message}`).finally(() => { done = true; });
    const stops = [];
    while (!done) {
        const stop = await Promise.race([nextStop(20000), fetched.then(() => undefined)]);
        if (!stop) break;
        let frame;
        try {
            const st = await stop.session.customRequest('stackTrace', { threadId: stop.threadId, startFrame: 0, levels: 1 });
            frame = st.stackFrames?.[0];
        } catch (e) { frame = { name: `stackTrace failed: ${e.message}` }; }
        stops.push({ reason: stop.reason, line: frame?.line, name: frame?.name, source: path.basename(frame?.source?.path || '') });
        try { await stop.session.customRequest('continue', { threadId: stop.threadId }); } catch (e) { log('continue-failed', { error: e.message }); }
    }
    // a waiter left behind would take the first stop of the next request
    while (stopWaiters.length) stopWaiters.shift()(undefined);
    const body = await fetched;
    log('request', { label, body, stops, ms: Date.now() - started });
    return { body, stops };
}

// ---- breakpoints (VS Code's own, so every session, also a re-attached one, gets them)
function setBreakpoints(lines) {
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    const uri = vscode.Uri.file(probeFile);
    vscode.debug.addBreakpoints(lines.map(l => new vscode.SourceBreakpoint(new vscode.Location(uri, new vscode.Position(l - 1, 0)))));
    log('breakpoints-set', { lines });
}

// ---- dotnet watch and the app process
let watch;
const watchLines = [];
function startWatch(noHotReload) {
    const args = ['watch', ...(noHotReload ? ['--no-hot-reload'] : ['--non-interactive']), 'run', '--project', project, '--launch-profile', 'http'];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VSCODE_|^ELECTRON_/.test(k)));
    Object.assign(env, { DOTNET_WATCH_SUPPRESS_EMOJIS: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' });
    watch = cp.spawn('dotnet', args, { cwd: path.dirname(project), detached: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    log('watch-start', { args: args.join(' '), pid: watch.pid });
    for (const stream of [watch.stdout, watch.stderr]) {
        let buf = '';
        stream.on('data', d => {
            buf += d.toString();
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i).replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
                buf = buf.slice(i + 1);
                if (line) { watchLines.push({ t: Date.now(), line }); log('watch', { line }); }
            }
        });
    }
}
async function stopWatch() {
    if (!watch) return;
    try { process.kill(-watch.pid, 'SIGTERM'); } catch { /* gone */ }
    await sleep(2000);
    try { process.kill(-watch.pid, 'SIGKILL'); } catch { /* gone */ }
    // the app runs in the same process group as dotnet watch
    for (const pid of appPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    log('watch-stop', {});
    watch = undefined;
    await sleep(1000);
}
function processInfo(pid) {
    const ppid = Number((readProc(pid, 'status').match(/PPid:\s+(\d+)/) || [])[1]);
    return { ppid, parentCmd: readProc(ppid, 'cmdline').split('\0').slice(0, 4).join(' ').slice(0, 200) };
}
function readProc(pid, file) { try { return fs.readFileSync(`/proc/${pid}/${file}`, 'utf8'); } catch { return ''; } }
/** The Shop.Web app processes (the apphost bin/Debug/net10.0/Shop.Web or `dotnet Shop.Web.dll`) */
function appPids() {
    return fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(Number).filter(pid => {
        const argv = readProc(pid, 'cmdline').split('\0');
        return argv.some(a => a.startsWith(ws) && /[/\\]bin[/\\]Debug[/\\][^/\\]+[/\\]Shop\.Web(\.dll)?$/.test(a));
    }).sort((a, b) => a - b);
}
async function waitFor(fn, ms, step = 200) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
    return undefined;
}
/** Polls the app; after the first attach use '/' (the Index page), so the poll itself does not stop at a breakpoint in /probe */
async function appReady(ms = 180000, target = url) {
    return waitFor(async () => {
        try { const r = await fetch(target, { signal: AbortSignal.timeout(2000) }); return r.ok ? await r.text() : undefined; } catch { return undefined; }
    }, ms, 500);
}
function watchSaid(pattern, since) {
    return watchLines.some(l => l.t >= since && pattern.test(l.line));
}

// ---- attach
async function attach(pid) {
    const started = Date.now();
    const sessionStarted = new Promise(r => { const d = vscode.debug.onDidStartDebugSession(s => { d.dispose(); r(s); }); });
    const ok = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'coreclr', request: 'attach', name: `probe attach ${pid}`, processId: String(pid), justMyCode: true,
    });
    const session = ok ? await Promise.race([sessionStarted, sleep(10000).then(() => undefined)]) : undefined;
    if (session) { sessions.push(session); attachCount++; }
    // give the adapter time to send the breakpoints and load the modules
    await sleep(2500);
    const alive = !!session && sessions.includes(session);
    log('attach', { pid, ok, session: session?.id, alive, ms: Date.now() - started, parent: processInfo(pid) });
    return session;
}
async function detachAll() {
    for (const s of sessions) { try { await vscode.debug.stopDebugging(s); } catch { /* gone */ } }
    sessions = [];
    await sleep(1500);
    log('detached', {});
}

/** Re-attaches whenever dotnet watch starts a new app process (what an F5-with-watch mode would do) */
function startReattachLoop() {
    let attachedPid;
    const seenPids = new Set();
    let stopped = false;
    let busy = false;
    const timer = setInterval(async () => {
        if (busy || stopped) return;
        // a process seen before (an old app that outlived its restart) is not attached again
        const pid = appPids().filter(p => !seenPids.has(p)).pop();
        if (pid) {
            seenPids.add(pid);
            busy = true;
            const seen = Date.now();
            log('reattach-new-process', { pid, previous: attachedPid });
            attachedPid = pid;
            await attach(pid);
            log('reattach-done', { pid, msFromSeen: Date.now() - seen });
            busy = false;
        }
    }, 200);
    return () => { stopped = true; clearInterval(timer); };
}

// ---- scenarios
async function begin(name, { noHotReload = false } = {}) {
    log('scenario', { name });
    // an app left behind by the scenario before (an orphan after a restart, see S5) would hold the port
    const strays = appPids();
    for (const pid of strays) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    if (strays.length) { log('killed-strays', { strays }); await sleep(1000); }
    pendingStops.length = 0;
    writeVersion('v1');
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    await sleep(500);
    startWatch(noHotReload);
    const body = await appReady();
    const pids = appPids();
    log('app-ready', { body, pids });
    return pids[pids.length - 1];
}
async function end() {
    await detachAll();
    await stopWatch();
}

// S1: dotnet watch (Hot Reload on) + debugger attached; body edit; second body edit
async function s1() {
    const pid = await begin('S1 watch + attach, body edits while attached');
    await attach(pid);
    setBreakpoints([9]);
    await sleep(1500);
    await request('S1 before edit, bp line 9 (return)');
    let since = Date.now();
    writeVersion('v2');
    await waitFor(() => watchSaid(/hot reload|applied|cannot|won't|restart|error|succeeded|failed/i, since), 20000);
    await sleep(3000);
    setBreakpoints([9, 10]);
    await sleep(1500);
    await request('S1 after edit v2 (attached), bps 9 (var c) and 10 (return)');
    since = Date.now();
    writeVersion('v2b');
    await waitFor(() => watchSaid(/hot reload|applied|cannot|won't|restart|error|succeeded|failed/i, since), 20000);
    await sleep(5000);
    log('app-pids', { pids: appPids() });
    await request('S1 after edit v2b (attached)');
    await end();
}

// S2: detach before the edit, let dotnet watch apply it, attach again
async function s2() {
    const pid = await begin('S2 detach, edit, re-attach');
    await attach(pid);
    setBreakpoints([9]);
    await sleep(1500);
    await request('S2 attached before edit, bp line 9');
    await detachAll();
    const since = Date.now();
    writeVersion('v2');
    await waitFor(() => watchSaid(/hot reload|applied|cannot|won't|restart|error|succeeded|failed/i, since), 20000);
    await sleep(3000);
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    await request('S2 after edit v2, no debugger');
    log('app-pids', { pids: appPids() });
    await attach(appPids().pop());
    setBreakpoints([9, 10]);
    await sleep(2000);
    await request('S2 re-attached after edit v2, bps 9 and 10');
    // one more edit while detached again: is the process still taking updates after a debugger was attached twice?
    await detachAll();
    const since2 = Date.now();
    writeVersion('v2b');
    await waitFor(() => watchSaid(/hot reload|applied|cannot|won't|restart|error|succeeded|failed/i, since2), 20000);
    await sleep(3000);
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    await request('S2 after edit v2b, detached again');
    await end();
}

// S3: rude edit (base class) with the debugger attached; dotnet watch restarts the app; re-attach automatically
async function s3() {
    const pid = await begin('S3 rude edit, automatic re-attach');
    const stopLoop = startReattachLoop();
    await waitFor(() => attachCount > 0, 15000);
    const attachedBefore = attachCount;
    setBreakpoints([9]);
    await sleep(2500);
    await request('S3 before edit, bp line 9');
    const since = Date.now();
    writeVersion('v3');
    const newPid = await waitFor(() => { const p = appPids().pop(); return p && p !== pid ? p : undefined; }, 60000);
    log('restart-seen', { newPid, msFromEdit: Date.now() - since });
    const body = (await appReady(60000, 'http://localhost:5184/')) ? 'index page answered' : undefined;
    log('restart-ready', { body, msFromEdit: Date.now() - since });
    await waitFor(() => attachCount > attachedBefore, 30000);
    setBreakpoints([9, 10]);
    await sleep(2500);
    await request('S3 after rude edit v3, re-attached, bps 9 and 10');
    stopLoop();
    await end();
}

// S4: dotnet watch --no-hot-reload (every change restarts the app) + automatic re-attach
async function s4() {
    const pid = await begin('S4 watch --no-hot-reload, automatic re-attach', { noHotReload: true });
    const stopLoop = startReattachLoop();
    await waitFor(() => attachCount > 0, 15000);
    const attachedBefore = attachCount;
    setBreakpoints([9]);
    await sleep(2500);
    await request('S4 before edit, bp line 9');
    const since = Date.now();
    writeVersion('v2');
    const newPid = await waitFor(() => { const p = appPids().pop(); return p && p !== pid ? p : undefined; }, 90000);
    log('restart-seen', { newPid, msFromEdit: Date.now() - since });
    const body = (await appReady(60000, 'http://localhost:5184/')) ? 'index page answered' : undefined;
    log('restart-ready', { body, msFromEdit: Date.now() - since });
    await waitFor(() => attachCount > attachedBefore, 30000);
    log('reattached', { msFromEdit: Date.now() - since });
    setBreakpoints([9, 10]);
    await sleep(2500);
    await request('S4 after edit v2 (restart), re-attached, bps 9 and 10');
    stopLoop();
    await end();
}

// S5: rude edit while the app is stopped at a breakpoint (the usual moment to edit in Visual Studio)
async function s5() {
    const pid = await begin('S5 rude edit while stopped at a breakpoint');
    const stopLoop = startReattachLoop();
    await waitFor(() => attachCount > 0, 15000);
    const attachedBefore = attachCount;
    setBreakpoints([9]);
    await sleep(2500);
    const held = fetch(url, { signal: AbortSignal.timeout(120000) }).then(r => r.text(), e => `ERROR ${e.message}`);
    const stop = await nextStop(20000);
    log('holding-stop', { stopped: !!stop, reason: stop?.reason });
    const since = Date.now();
    writeVersion('v3');
    const newPid = await waitFor(() => { const p = appPids().filter(x => x !== pid); return p.length ? p.pop() : undefined; }, 60000);
    log('restart-seen', { newPid, msFromEdit: Date.now() - since, oldAlive: fs.existsSync(`/proc/${pid}`) });
    const body = (await appReady(60000, 'http://localhost:5184/')) ? 'index page answered' : undefined;
    log('restart-ready', { body, msFromEdit: Date.now() - since, pids: appPids(), oldAlive: fs.existsSync(`/proc/${pid}`), oldInfo: fs.existsSync(`/proc/${pid}`) ? processInfo(pid) : undefined });
    log('held-request', { result: await Promise.race([held, sleep(5000).then(() => 'still pending')]) });
    await waitFor(() => attachCount > attachedBefore, 30000);
    setBreakpoints([9, 10]);
    await sleep(2500);
    await request('S5 after rude edit while stopped, re-attached, bps 9 and 10');
    stopLoop();
    await end();
    log('after-end', { oldAlive: fs.existsSync(`/proc/${pid}`) });
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
}

async function run() {
    const all = { S1: s1, S2: s2, S3: s3, S4: s4, S5: s5 };
    for (const name of only) {
        try { await all[name](); } catch (e) { log('scenario-error', { name, error: String(e?.stack || e) }); await end().catch(() => {}); }
    }
    log('done', {});
}

function activate(context) {
    if (!out || !ws) return;
    vscode.debug.onDidTerminateDebugSession(s => { sessions = sessions.filter(x => x !== s); log('session-ended', { session: s.id }); });
    context.subscriptions.push(vscode.debug.registerDebugAdapterTrackerFactory('coreclr', trackerFactory()));
    const exts = vscode.extensions.all.filter(e => /csharp|dotnet/i.test(e.id)).map(e => `${e.id}@${e.packageJSON.version}`);
    log('start', { exts, appName: vscode.env.appName, version: vscode.version });
    // wait for the C# extension to be there (it registers the coreclr debugger)
    setTimeout(() => { run().catch(e => log('fatal', { error: String(e?.stack || e) })); }, 5000);
}
module.exports = { activate, deactivate() { if (watch) { try { process.kill(-watch.pid, 'SIGKILL'); } catch { /* gone */ } } } };
