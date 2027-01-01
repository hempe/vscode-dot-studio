// Minimal DAP client: drives a .NET debug adapter over stdio through a scenario and prints what it saw.
// PROBE (probe/own-debugger, 2026-12-19). usage: OWN_DBG_ROOT=<folder with bin/ncd, bin/clr, bin/sharp, dotnet11> node dap.mjs <netcoredbg|clrdbg|sharpdbg> <caps|basics|nodebug|attach|console [integratedTerminal]|condloop|sourcelink>
// The probe app is ./Probe (build it first: dotnet build Probe/Probe.csproj); the line numbers below are its lines.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const T = process.env.OWN_DBG_ROOT ?? process.env.TMPDIR;
const ADAPTERS = {
    netcoredbg: [join(T, 'bin/ncd/netcoredbg/netcoredbg'), ['--interpreter=vscode']],
    clrdbg: [join(T, 'bin/clr/clrdbg'), []],
    sharpdbg: [join(T, 'dotnet11/dotnet'), [join(T, 'bin/sharp/tools/net11.0/any/SharpDbg.Cli.dll'), '--interpreter=vscode']],
    'clrdbg-universal': ['dotnet', [join(T, 'bin/clru/clrdbg.dll')]],
};
const [, , which, scenario = 'basics'] = process.argv;
const app = process.env.PROBE_APP ?? join(import.meta.dirname, 'Probe');
const dll = join(app, 'bin/Debug/net10.0/Probe.dll');
const src = join(app, 'Program.cs');

const [cmd, cargs] = ADAPTERS[which];
const t0 = Date.now();
const ms = () => `${String(Date.now() - t0).padStart(6)}ms`;
const proc = spawn(cmd, cargs, { stdio: ['pipe', 'pipe', 'pipe'] });
proc.stderr.on('data', d => process.env.VERBOSE && process.stderr.write(`[stderr] ${d}`));
let buf = Buffer.alloc(0), seq = 1;
const pending = new Map(), waiters = [], events = [];
let output = '';
proc.stdout.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
        const head = buf.indexOf('\r\n\r\n');
        if (head < 0) return;
        const len = Number(/Content-Length: (\d+)/i.exec(buf.slice(0, head).toString())[1]);
        if (buf.length < head + 4 + len) return;
        const msg = JSON.parse(buf.slice(head + 4, head + 4 + len).toString());
        buf = buf.slice(head + 4 + len);
        if (process.env.VERBOSE) console.log('<<', JSON.stringify(msg).slice(0, 400));
        if (msg.type === 'response') { pending.get(msg.request_seq)?.(msg); pending.delete(msg.request_seq); }
        else if (msg.type === 'event') {
            if (msg.event === 'output') output += msg.body.output;
            events.push(msg);
            for (const w of [...waiters]) if (w.pred(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
        } else if (msg.type === 'request') {
            // reverse request (runInTerminal / startDebugging): record and answer
            events.push({ event: `reverse:${msg.command}`, body: msg.arguments });
            console.log(`${ms()} REVERSE REQUEST ${msg.command} ${JSON.stringify(msg.arguments).slice(0, 300)}`);
            if (msg.command === 'runInTerminal') {
                const p = spawn(msg.arguments.args[0], msg.arguments.args.slice(1), { cwd: msg.arguments.cwd, env: { ...process.env, ...(msg.arguments.env ?? {}) }, stdio: 'ignore' });
                send({ type: 'response', request_seq: msg.seq, command: msg.command, success: true, body: { processId: p.pid } });
            }
        }
    }
});
function send(m) { const s = JSON.stringify({ seq: seq++, ...m }); proc.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`); return m.seq ?? seq - 1; }
function req(command, args = {}, timeout = 20000) {
    const s = seq;
    send({ type: 'request', command, arguments: args });
    return new Promise((resolve, reject) => { pending.set(s, resolve); setTimeout(() => reject(new Error(`timeout ${command}`)), timeout); });
}
function waitEvent(pred, timeout = 30000) {
    const found = events.find(pred);
    if (found) { events.splice(events.indexOf(found), 1); return Promise.resolve(found); }
    return new Promise((resolve, reject) => { const w = { pred, resolve }; waiters.push(w); setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error('timeout waiting for event')); }, timeout); });
}
const stopped = (timeout) => waitEvent(e => e.event === 'stopped', timeout).then(e => { events.splice(0, events.length, ...events.filter(x => x.event !== 'stopped')); return e; });
const log = (...a) => console.log(ms(), ...a);

async function top(threadId) {
    const st = await req('stackTrace', { threadId, startFrame: 0, levels: 20 });
    return st.body.stackFrames;
}
async function locals(frameId) {
    const sc = await req('scopes', { frameId });
    const out = {};
    for (const s of sc.body.scopes) {
        const v = await req('variables', { variablesReference: s.variablesReference });
        for (const x of v.body.variables) out[x.name] = `${x.value}${x.type ? ` : ${x.type}` : ''}${x.variablesReference ? ' [+]' : ''}`;
    }
    return out;
}
async function evaluate(frameId, expression) {
    const t = Date.now();
    const r = await req('evaluate', { expression, frameId, context: 'watch' }).catch(e => ({ success: false, message: e.message }));
    return `${expression} => ${r.success ? r.body.result : `ERROR ${r.message ?? JSON.stringify(r.body)}`} (${Date.now() - t}ms)`;
}

const init = await req('initialize', { clientID: 'vscode', adapterID: 'coreclr', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsRunInTerminalRequest: true, supportsVariableType: true });
log('initialize', init.success);
const caps = init.body ?? {};
if (scenario === 'caps') { console.log(JSON.stringify(caps, null, 1)); proc.kill(); process.exit(0); }

const base = { program: dll, cwd: app, args: [], env: { PROBE_ENV: 'fromLaunch' }, console: 'internalConsole', stopAtEntry: false, justMyCode: true };

try {
    if (scenario === 'nodebug') {
        await req('launch', { ...base, noDebug: true });
        await waitEvent(e => e.event === 'initialized');
        await req('setBreakpoints', { source: { path: src }, breakpoints: [{ line: 18 }] });
        await req('configurationDone');
        const r = await Promise.race([stopped(15000).then(e => `STOPPED (${e.body.reason})`), waitEvent(e => e.event === 'terminated', 15000).then(() => 'terminated')]);
        log('result:', r);
        log('output:', JSON.stringify(output.split('\n').filter(l => /ATTACHED|ENV|DONE/.test(l))));
    } else if (scenario === 'sourcelink') {
        await req('launch', { ...base, justMyCode: false, symbolOptions: { searchMicrosoftSymbolServer: true, searchNuGetOrgSymbolServer: true } });
        await waitEvent(e => e.event === 'initialized');
        await req('setBreakpoints', { source: { path: src }, breakpoints: [{ line: 51 }] });
        await req('configurationDone');
        let s = await stopped(60000);
        { const fr = await top(s.body.threadId);
          for (const f of fr.slice(1, 4)) {
            log(`frame ${f.name.slice(0, 80)} line ${f.line} source ${JSON.stringify(f.source ?? null).slice(0, 160)} hint ${f.presentationHint ?? ''}`);
            if (f.source?.sourceReference) { const c = await req('source', { sourceReference: f.source.sourceReference, source: f.source }, 120000).catch(e => ({ success: false, message: e.message })); log('  source:', c.success, (c.body?.content ?? c.message ?? '').slice(0, 100).replace(/\n/g, ' ')); }
          } }
        for (let i = 0; i < 0; i++) {
            const t = Date.now();
            await req('stepIn', { threadId: s.body.threadId }, 120000);
            s = await stopped(120000);
            const f = await top(s.body.threadId);
            log(`stepIn ${i + 1} (${Date.now() - t}ms) -> ${f[0].name} line ${f[0].line} source ${JSON.stringify(f[0].source ?? null).slice(0, 200)}`);
            if (f[0].source?.sourceReference) {
                const c = await req('source', { sourceReference: f[0].source.sourceReference, source: f[0].source }, 60000).catch(e => ({ success: false, message: e.message }));
                log('  source request:', c.success, (c.body?.content ?? c.message ?? '').slice(0, 120).replace(/\n/g, ' '));
            }
        }
    } else if (scenario === 'condloop') {
        await req('launch', { ...base, args: ['loop'] });
        await waitEvent(e => e.event === 'initialized');
        const b = await req('setBreakpoints', { source: { path: src }, breakpoints: [{ line: 61, condition: 'k == 999' }] });
        const t = Date.now();
        await req('configurationDone');
        const s = await stopped(300000);
        const f = await top(s.body.threadId);
        log(`conditional breakpoint, 1000 hits, stopped at k=${(await req('evaluate', { expression: 'k', frameId: f[0].id })).body?.result} after ${Date.now() - t} ms`);
    } else if (scenario === 'console') {
        const l = await req('launch', { ...base, console: process.argv[4] ?? 'integratedTerminal', args: ['wait'] });
        log('launch', l.success, l.message ?? '');
        await waitEvent(e => e.event === 'initialized');
        await req('configurationDone');
        await new Promise(r => setTimeout(r, 4000));
        log('reverse requests:', events.filter(e => e.event.startsWith('reverse:')).map(e => e.event));
        log('output in debug console:', JSON.stringify(output.split('\n').filter(l => /ATTACHED|ENV/.test(l))));
    } else if (scenario === 'attach') {
        const child = spawn('dotnet', [dll, 'wait'], { stdio: ['ignore', 'pipe', 'inherit'] });
        await new Promise(r => setTimeout(r, 1500));
        const a = await req('attach', { processId: child.pid, justMyCode: true });
        log('attach', a.success, a.message ?? '');
        await waitEvent(e => e.event === 'initialized');
        await req('configurationDone');
        const p = await req('pause', { threadId: 0 }).catch(e => ({ success: false, message: e.message }));
        // pause needs a thread id: take the first thread
        let th; for (let k = 0; k < 20; k++) { th = await req('threads'); if (th.body?.threads?.length) break; await new Promise(r => setTimeout(r, 250)); }
        log('threads', th.body?.threads?.length);
        const p2 = await req('pause', { threadId: th.body.threads[0].id });
        const s = await stopped(10000);
        log('paused', s.body.reason, p.success, p2.success);
        const frames = await top(s.body.threadId);
        log('frames', frames.slice(0, 4).map(f => f.name));
        await req('disconnect', { terminateDebuggee: false });
        await new Promise(r => setTimeout(r, 800));
        log('app still running after disconnect:', child.exitCode === null);
        child.kill();
    } else {
        // basics: breakpoints, conditional, async, locals, evaluate, stepping, exceptions
        const l = await req('launch', base);
        log('launch', l.success, l.message ?? '');
        await waitEvent(e => e.event === 'initialized');
        const bp = await req('setBreakpoints', { source: { path: src }, breakpoints: [{ line: 18 }, { line: 24, condition: 'i == 7' }, { line: 51 }, { line: 53 }, { line: 44, logMessage: 'LOGPOINT total={total}' }] });
        log('breakpoints verified', bp.body.breakpoints.map(b => `${b.line}:${b.verified}`).join(' '));
        const filters = (caps.exceptionBreakpointFilters ?? []).map(f => f.filter);
        const exc = await req('setExceptionBreakpoints', caps.supportsExceptionFilterOptions
            ? { filters: [], filterOptions: [{ filterId: 'all', condition: 'System.ArgumentException' }] }
            : { filters: ['all'] });
        log('exception filters offered', JSON.stringify(caps.exceptionBreakpointFilters), 'set:', exc.success, exc.message ?? '');
        const tc = Date.now();
        await req('configurationDone');
        let s = await stopped(60000);
        log(`stop 1 after ${Date.now() - tc}ms`, s.body.reason);
        let frames = await top(s.body.threadId);
        log('at', frames[0].name, frames[0].line);
        log('output so far', JSON.stringify(output.slice(-200)));
        // step over twice
        let t = Date.now();
        await req('next', { threadId: s.body.threadId });
        s = await stopped(); frames = await top(s.body.threadId);
        log(`next -> line ${frames[0].line} (${Date.now() - t}ms)`);
        await req('continue', { threadId: s.body.threadId });
        s = await stopped(); frames = await top(s.body.threadId);
        log('conditional stop at', frames[0].line, JSON.stringify(await locals(frames[0].id)));
        { const { readFileSync } = await import('node:fs'); log('adapter RSS', /VmRSS:\s+(\d+ kB)/.exec(readFileSync(`/proc/${proc.pid}/status`, 'utf8'))[1]); }
        log(await evaluate(frames[0].id, 'i'));
        log(await evaluate(frames[0].id, 'order'));
        log(await evaluate(frames[0].id, 'order.Total()'));
        log(await evaluate(frames[0].id, 'order.Lines.Where(x => x > 2).Count()'));
        log(await evaluate(frames[0].id, 'order.Discount'));
        log(await evaluate(frames[0].id, 'total + 1000'));
        log(await evaluate(frames[0].id, '$"{order.Id}-{i}"'));
        const set = await req('setVariable', { variablesReference: (await req('scopes', { frameId: frames[0].id })).body.scopes[0].variablesReference, name: 'total', value: '1000' }).catch(e => ({ success: false, message: e.message }));
        log('setVariable total=1000', set.success, set.body?.value ?? set.message ?? '');
        await req('setBreakpoints', { source: { path: src }, breakpoints: [{ line: 51 }, { line: 53 }, { line: 44, logMessage: 'LOGPOINT total={total}' }] });
        await req('continue', { threadId: s.body.threadId });
        s = await stopped(); frames = await top(s.body.threadId);
        log('async stop at', frames[0].name, frames[0].line, 'stack:', frames.slice(0, 5).map(f => f.name).join(' < '));
        log('async locals', JSON.stringify(await locals(frames[0].id)));
        t = Date.now();
        await req('next', { threadId: s.body.threadId });
        s = await stopped(); frames = await top(s.body.threadId);
        log(`next over await Task.Yield -> line ${frames[0].line} (${Date.now() - t}ms; same method: ${frames[0].name})`);
        if (frames[0].line !== 53) { await req('continue', { threadId: s.body.threadId }); s = await stopped(); frames = await top(s.body.threadId); log('then at', frames[0].line); }
        t = Date.now();
        await req('stepOut', { threadId: s.body.threadId });
        s = await stopped(); frames = await top(s.body.threadId);
        log(`stepOut (async) -> ${frames[0].name}:${frames[0].line} (${Date.now() - t}ms)`);
        await req('continue', { threadId: s.body.threadId });
        s = await stopped(); frames = await top(s.body.threadId);
        log('next stop', s.body.reason, frames[0].name, frames[0].line, s.body.text ?? s.body.description ?? '');
        if (s.body.reason === 'exception') {
            const ei = await req('exceptionInfo', { threadId: s.body.threadId });
            log('exceptionInfo', JSON.stringify(ei.body).slice(0, 300));
            await req('continue', { threadId: s.body.threadId });
        }
        const end = await Promise.race([stopped(20000).then(async e => { const f = await top(e.body.threadId); return `stopped again ${e.body.reason} at ${f[0].line}`; }), waitEvent(e => e.event === 'terminated', 20000).then(() => 'terminated')]);
        log('end:', end);
        log('output:', JSON.stringify(output.split('\n').filter(l => /ATTACHED|ENV|DONE|LOGPOINT/.test(l))));
    }
} catch (e) {
    log('ERROR', e.message);
    log('events', JSON.stringify(events.slice(-5)).slice(0, 800));
    log('output', output.slice(-500));
}
await req('disconnect', { terminateDebuggee: true }, 3000).catch(() => {});
proc.kill();
process.exit(0);
