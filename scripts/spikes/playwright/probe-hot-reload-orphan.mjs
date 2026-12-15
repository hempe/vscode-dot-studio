// Probe for roadmap 1.4 item 2, not a check: when `dotnet watch` restarts the app (a rude edit with Hot Reload, or any edit with
// --no-hot-reload), does the old app process end, with and without netcoredbg attached? (In probe-hot-reload-run.mjs netcoredbg S4
// the old app outlived the restart as an orphan, held the port, and the new app failed with "address already in use".)
// Console app, no port; netcoredbg over DAP, no editor.   node probe-hot-reload-orphan.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.vscode-oss/extensions');
const ncdbg = join(root, readdirSync(root).filter(n => n.startsWith('muhammad-sammy.csharp-')).sort().pop(), '.debugger/netcoredbg/netcoredbg');
const dir = '/tmp/hr-probe/orphan-app';
// v0: Derived : Base. A body edit keeps it; the rude edit changes the base class (Derived : System.Exception)
const program = (v, baseType) => `while (true) { Tick(); await Task.Delay(500); }\nstatic void Tick() { var n = Environment.TickCount + ${v}; }\nclass Base { }\nclass Derived : ${baseType} { }\n`;
const source = v => program(v, 'Base');
const rude = v => program(v, 'System.Exception');
if (!existsSync(join(dir, 'orphan-app.csproj'))) {
    mkdirSync(dir, { recursive: true });
    execFileSync('dotnet', ['new', 'console', '-o', dir, '-n', 'orphan-app', '--force'], { stdio: 'ignore' });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const appPids = () => readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(Number).filter(p => {
    try { return readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0')[0].endsWith('/bin/Debug/net10.0/orphan-app'); } catch { return false; }
});
const ppid = pid => { try { return Number(/PPid:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]); } catch { return undefined; } };

function attachNetcoredbg(pid) {
    const dbg = spawn(ncdbg, ['--interpreter=vscode']);
    let seq = 1;
    const send = (command, args) => { const b = JSON.stringify({ seq: seq++, type: 'request', command, arguments: args }); dbg.stdin.write(`Content-Length: ${Buffer.byteLength(b)}\r\n\r\n${b}`); };
    dbg.stdout.on('data', () => {});
    send('initialize', { adapterID: 'coreclr', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path' });
    setTimeout(() => send('attach', { processId: pid }), 300);
    setTimeout(() => send('configurationDone', {}), 2000);
    return dbg;
}

async function trial(name, watchArgs, edit, debug) {
    writeFileSync(join(dir, 'Program.cs'), source(0));
    execFileSync('dotnet', ['build', dir, '-v:q', '-nologo'], { stdio: 'ignore' });
    const watch = spawn('dotnet', ['watch', ...watchArgs, 'run'], { cwd: dir, detached: true, env: { ...process.env, DOTNET_WATCH_SUPPRESS_EMOJIS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = [];
    for (const s of [watch.stdout, watch.stderr]) s.on('data', d => lines.push(...d.toString().split('\n').filter(l => /dotnet watch/.test(l))));
    await sleep(9000);
    const [pid] = appPids();
    const dbg = debug ? attachNetcoredbg(pid) : undefined;
    await sleep(3500);
    writeFileSync(join(dir, 'Program.cs'), edit(1));
    await sleep(12000);
    const after = appPids();
    console.log(`\n== ${name}\n  old app ${pid} (parent was dotnet run), after the edit app processes: ${after.map(p => `${p} (ppid ${ppid(p)})`).join(', ')}`);
    console.log(`  old app still alive: ${after.includes(pid)}${after.includes(pid) ? `, now a child of ${ppid(pid)}` : ''}`);
    console.log(`  dotnet watch: ${lines.map(l => l.replace(/.*dotnet watch : /, '').trim()).filter(Boolean).join(' | ')}`);
    dbg?.kill();
    try { process.kill(-watch.pid, 'SIGKILL'); } catch { /* gone */ }
    for (const p of appPids()) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
    await sleep(1500);
}

await trial('--no-hot-reload, body edit, no debugger', ['--no-hot-reload'], source, false);
await trial('--no-hot-reload, body edit, netcoredbg attached', ['--no-hot-reload'], source, true);
await trial('Hot Reload, rude edit, no debugger', ['--non-interactive'], rude, false);
await trial('Hot Reload, rude edit, netcoredbg attached', ['--non-interactive'], rude, true);
