// Probe for roadmap 1.4 item 2, not a check: can netcoredbg attach to a .NET process a second time, after a first
// netcoredbg attached and detached? (In probe-hot-reload-run.mjs netcoredbg S2 the second attach session ended at once.)
// Talks DAP to netcoredbg directly (no editor): starts a console app that runs forever, attach + disconnect (terminateDebuggee
// false) twice, prints each session's messages. Also tries `dotnet watch` (DOTNET_MODIFIABLE_ASSEMBLIES=debug and the
// watch startup hook) vs. a plain `dotnet run` app, to see whether watch's environment matters.
//   node probe-hot-reload-reattach.mjs [path to netcoredbg]
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ncdbg = process.argv[2] ?? (() => {
    const root = join(homedir(), '.vscode-oss/extensions');
    const ext = readdirSync(root).filter(n => n.startsWith('muhammad-sammy.csharp-')).sort().pop();
    return join(root, ext, '.debugger/netcoredbg/netcoredbg');
})();
const dir = '/tmp/hr-probe/reattach-app';
if (!existsSync(join(dir, 'reattach-app.csproj'))) {
    mkdirSync(dir, { recursive: true });
    execFileSync('dotnet', ['new', 'console', '-o', dir, '-n', 'reattach-app', '--force'], { stdio: 'ignore' });
    writeFileSync(join(dir, 'Program.cs'), 'while (true) { Tick(); await Task.Delay(500); }\nstatic void Tick() { var n = Environment.TickCount; }\n');
    execFileSync('dotnet', ['build', dir, '-v:q', '-nologo'], { stdio: 'ignore' });
}
function source(v) {
    return `while (true) { Tick(); await Task.Delay(500); }\nstatic void Tick() { var n = Environment.TickCount + ${v}; }\n`;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function dapSession(pid, label) {
    return new Promise(resolve => {
        const dbg = spawn(ncdbg, ['--interpreter=vscode']);
        let buf = Buffer.alloc(0);
        let seq = 1;
        const seen = [];
        const send = (command, args) => {
            const body = JSON.stringify({ seq: seq++, type: 'request', command, arguments: args });
            dbg.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
        };
        dbg.stdout.on('data', d => {
            buf = Buffer.concat([buf, d]);
            for (;;) {
                const h = buf.indexOf('\r\n\r\n');
                if (h < 0) break;
                const len = Number(/Content-Length: (\d+)/.exec(buf.slice(0, h).toString())[1]);
                if (buf.length < h + 4 + len) break;
                const msg = JSON.parse(buf.slice(h + 4, h + 4 + len).toString());
                buf = buf.slice(h + 4 + len);
                const short = msg.type === 'response' ? `response ${msg.command} success=${msg.success}${msg.message ? ` "${msg.message}"` : ''}`
                    : msg.type === 'event' ? `event ${msg.event}${msg.body?.output ? ` ${JSON.stringify(msg.body.output.trim()).slice(0, 200)}` : ''}${msg.body?.exitCode !== undefined ? ` exitCode=${msg.body.exitCode}` : ''}` : msg.type;
                if (!/event module|event output.*Loaded/.test(short)) seen.push(short);
            }
        });
        dbg.on('exit', code => { seen.push(`netcoredbg exited ${code}`); });
        (async () => {
            send('initialize', { adapterID: 'coreclr', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path' });
            await sleep(500);
            send('attach', { processId: pid });
            await sleep(3000);
            send('configurationDone', {});
            await sleep(1500);
            send('disconnect', { terminateDebuggee: false });
            await sleep(1500);
            dbg.kill();
            console.log(`${label}:\n  ${seen.join('\n  ')}`);
            resolve(seen);
        })();
    });
}

async function trial(name, cmd, args, env, { editBetween = false } = {}) {
    writeFileSync(join(dir, 'Program.cs'), source(1));
    const app = spawn(cmd, args, { cwd: dir, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const watchOut = [];
    for (const s of [app.stdout, app.stderr]) s.on('data', d => watchOut.push(...d.toString().split('\n').filter(l => /hot reload|applied|cannot|won't|restart/i.test(l))));
    await sleep(8000);
    // the app process itself (not dotnet run / dotnet watch)
    const pid = readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(Number).find(p => {
        try { return execFileSync('cat', [`/proc/${p}/cmdline`]).toString().split('\0')[0].endsWith('/bin/Debug/net10.0/reattach-app'); } catch { return false; }
    });
    console.log(`\n== ${name}: app pid ${pid}`);
    await dapSession(pid, 'first attach');
    await sleep(1000);
    if (editBetween) {
        writeFileSync(join(dir, 'Program.cs'), source(2));
        await sleep(6000);
        console.log(`  dotnet watch after the edit (no debugger attached): ${watchOut.join(' | ').trim()}`);
    }
    await dapSession(pid, 'second attach');
    console.log(`  app still alive: ${existsSync(`/proc/${pid}`)}`);
    try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    await sleep(1000);
}

console.log(`netcoredbg: ${ncdbg}`);
await trial('dotnet run (no watch)', 'dotnet', ['run', '--no-build'], {});
await trial('dotnet watch', 'dotnet', ['watch', '--non-interactive', 'run'], { DOTNET_WATCH_SUPPRESS_EMOJIS: '1' });
await trial('dotnet watch, hot reload edit applied between the two attaches', 'dotnet', ['watch', '--non-interactive', 'run'], { DOTNET_WATCH_SUPPRESS_EMOJIS: '1' }, { editBetween: true });
