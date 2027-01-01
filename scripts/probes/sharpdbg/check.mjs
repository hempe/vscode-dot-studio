// PROBE (probe/2.1-sharpdbg, 2027-01-01): the debugger checklist over DAP, without an editor, against netcoredbg, SharpDbg and clrdbg.
// usage: SHARPDBG_ROOT=<work folder> node check.mjs <netcoredbg|sharpdbg|clrdbg> <net10.0|net11.0> [scenario ...]
// Scenarios: caps first locals step bpkinds runto exceptions crash attach nodebug razor blazor (default: all).
// Work folder layout (made by setup.sh): bin/netcoredbg, bin/sharpdbg, clrdbg/, work/Probe, work/Contoso, work/BlazorSrv.
// Prints one line per finding and writes <root>/results/<adapter>-<tfm>.json.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.env.SHARPDBG_ROOT ?? join(process.env.HOME, '.cache/shinobi-agents/sharpdbg');
const ADAPTERS = {
    netcoredbg: () => [join(ROOT, 'bin/netcoredbg/netcoredbg'), ['--interpreter=vscode']],
    sharpdbg: () => ['dotnet', [join(ROOT, 'bin/sharpdbg/SharpDbg.Cli.dll'), '--interpreter=vscode']],
    'sharpdbg-fix': () => ['dotnet', [join(ROOT, 'bin/sharpdbg-fix/SharpDbg.Cli.dll'), '--interpreter=vscode']],
    'sharpdbg-fix3': () => ['dotnet', [join(ROOT, 'bin/sharpdbg-fix3/SharpDbg.Cli.dll'), '--interpreter=vscode']],
    'sharpdbg-sc': () => [join(ROOT, 'bin/sharpdbg-sc/SharpDbg.Cli'), ['--interpreter=vscode']],
    clrdbg: () => ['dotnet', [join(ROOT, 'bin/clrdbg/clrdbg.dll')]],
    // clrdbg with clrdbg-pipetransport.patch: a pipeTransport without pipeProgram is not its relay mode
    'clrdbg-patched': () => ['dotnet', [join(ROOT, 'bin/clrdbg-patched/clrdbg.dll')]],
};
const [, , which, tfm = 'net10.0', ...wanted] = process.argv;
const ALL = ['caps', 'first', 'locals', 'step', 'bpkinds', 'runto', 'exceptions', 'crash', 'attach', 'nodebug', 'pipefield', 'console', 'console-vscode', 'razor', 'blazor'];
const scenarios = wanted.length ? wanted : ALL;

const probeDir = join(ROOT, 'work/Probe');
const probeDll = join(probeDir, `bin/Debug/${tfm}/Probe.dll`);
const probeSrc = join(probeDir, 'Program.cs');
const LINES = Object.fromEntries(readFileSync(probeSrc, 'utf8').split('\n').flatMap((l, i) => { const m = /\/\/ L:(\w+)/.exec(l); return m ? [[m[1], i + 1]] : []; }));

const results = {};
/** the apps the adapters started (DAP process events): killed at the end when an adapter left one behind */
const debuggees = new Set();
const record = (key, status, detail) => { results[key] = { status, detail }; console.log(`${which} ${tfm} ${key.padEnd(28)} ${status.padEnd(7)} ${detail}`); };

class Dap {
    constructor() {
        const [cmd, args] = ADAPTERS[which]();
        this.t0 = Date.now();
        // DEBUGGEE_DOTNET: another dotnet folder first on PATH (and DOTNET_ROOT) for the adapter and the app it starts (Microsoft's runtime
        // instead of the distro's source-built one)
        const alt = process.env.DEBUGGEE_DOTNET;
        const env = alt ? { ...process.env, PATH: `${alt}:${process.env.PATH}`, DOTNET_ROOT: alt } : process.env;
        this.proc = spawn(cmd === 'dotnet' && alt ? join(alt, 'dotnet') : cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, DOTNET_NOLOGO: '1' } });
        this.stderr = '';
        this.proc.stderr.on('data', d => { this.stderr += d; if (process.env.VERBOSE) process.stderr.write(`[stderr] ${d}`); });
        this.exited = new Promise(r => this.proc.on('exit', code => r(code)));
        this.buf = Buffer.alloc(0); this.seq = 1; this.pending = new Map(); this.waiters = []; this.events = []; this.output = ''; this.reverse = [];
        this.proc.stdout.on('data', chunk => this.onData(chunk));
    }
    onData(chunk) {
        this.buf = Buffer.concat([this.buf, chunk]);
        for (;;) {
            const head = this.buf.indexOf('\r\n\r\n');
            if (head < 0) return;
            const len = Number(/Content-Length: (\d+)/i.exec(this.buf.slice(0, head).toString())[1]);
            if (this.buf.length < head + 4 + len) return;
            const msg = JSON.parse(this.buf.slice(head + 4, head + 4 + len).toString());
            this.buf = this.buf.slice(head + 4 + len);
            if (process.env.VERBOSE) console.log('<<', JSON.stringify(msg).slice(0, 400));
            if (msg.type === 'event' && msg.event === 'process' && msg.body?.systemProcessId) debuggees.add(msg.body.systemProcessId);
            if (msg.type === 'response') { this.pending.get(msg.request_seq)?.(msg); this.pending.delete(msg.request_seq); }
            else if (msg.type === 'event') {
                if (msg.event === 'output') this.output += msg.body.output;
                this.events.push(msg);
                for (const w of [...this.waiters]) if (w.pred(msg)) { this.waiters.splice(this.waiters.indexOf(w), 1); this.events.splice(this.events.indexOf(msg), 1); w.resolve(msg); }
            } else if (msg.type === 'request') {
                this.reverse.push(msg.command);
                if (msg.command === 'runInTerminal' && this.likeVSCode) {
                    // what VS Code does (workbench: body.shellProcessId only, never processId): the command runs in a shell of the
                    // terminal, so the app is a child of that shell, not the process VS Code knows
                    const quoted = msg.arguments.args.map(a => `'${String(a).replace(/'/g, `'\\''`)}'`).join(' ');
                    const p = spawn('/bin/bash', ['-c', `${quoted}; true`], { cwd: msg.arguments.cwd, env: { ...process.env, ...Object.fromEntries(Object.entries(msg.arguments.env ?? {}).filter(([, v]) => v !== null)) }, stdio: 'ignore' });
                    this.terminalShell = p;
                    this.send({ type: 'response', request_seq: msg.seq, command: msg.command, success: true, body: { shellProcessId: p.pid } });
                } else if (msg.command === 'runInTerminal') {
                    const p = spawn(msg.arguments.args[0], msg.arguments.args.slice(1), { cwd: msg.arguments.cwd, env: { ...process.env, ...(msg.arguments.env ?? {}) }, stdio: 'ignore' });
                    this.send({ type: 'response', request_seq: msg.seq, command: msg.command, success: true, body: { processId: p.pid } });
                } else this.send({ type: 'response', request_seq: msg.seq, command: msg.command, success: false, message: 'not supported' });
            }
        }
    }
    send(m) { const s = JSON.stringify({ seq: this.seq++, ...m }); this.proc.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`); }
    req(command, args = {}, timeout = 20000) {
        const s = this.seq;
        this.send({ type: 'request', command, arguments: args });
        return new Promise(resolve => {
            const timer = setTimeout(() => { this.pending.delete(s); resolve({ success: false, message: `timeout ${command}` }); }, timeout);
            this.pending.set(s, m => { clearTimeout(timer); resolve(m); });
        });
    }
    event(pred, timeout = 30000) {
        const found = this.events.find(pred);
        if (found) { this.events.splice(this.events.indexOf(found), 1); return Promise.resolve(found); }
        return new Promise(resolve => {
            const w = { pred, resolve };
            this.waiters.push(w);
            setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); resolve(undefined); } }, timeout);
        });
    }
    stopped(timeout = 30000) { return this.event(e => e.event === 'stopped', timeout); }
    /** a stop or the end, whichever comes first */
    async stopOrEnd(timeout = 30000) {
        return await Promise.race([this.stopped(timeout), this.event(e => e.event === 'terminated' || e.event === 'exited', timeout).then(e => e && { event: 'end' })]);
    }
    async init() {
        const r = await this.req('initialize', { clientID: 'vscode', clientName: 'Visual Studio Code', adapterID: 'coreclr', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsRunInTerminalRequest: true, supportsVariableType: true, supportsVariablePaging: true, supportsProgressReporting: true, supportsStartDebuggingRequest: true });
        this.caps = r.body ?? {};
        return r;
    }
    async frames(threadId) { return (await this.req('stackTrace', { threadId, startFrame: 0, levels: 20 })).body?.stackFrames ?? []; }
    async scopes(frameId) { return (await this.req('scopes', { frameId })).body?.scopes ?? []; }
    async vars(ref) { return ref ? (await this.req('variables', { variablesReference: ref })).body?.variables ?? [] : []; }
    async locals(frameId) { const s = (await this.scopes(frameId))[0]; return s ? this.vars(s.variablesReference) : []; }
    async evaluate(frameId, expression, context = 'watch') {
        const r = await this.req('evaluate', { expression, frameId, context });
        return r.success ? { ok: true, value: r.body.result, type: r.body.type, ref: r.body.variablesReference } : { ok: false, value: r.message ?? JSON.stringify(r.body) };
    }
    async end() {
        await this.req('disconnect', { terminateDebuggee: true }, 3000);
        await Promise.race([this.exited, new Promise(r => setTimeout(r, 3000))]);
        if (this.proc.exitCode === null) this.proc.kill('SIGKILL');
    }
    ms() { return Date.now() - this.t0; }
}

const base = (extra = {}) => ({ name: 'probe', type: 'coreclr', request: 'launch', program: probeDll, cwd: probeDir, args: [], env: {}, console: 'internalConsole', stopAtEntry: false, justMyCode: true, ...extra });

/** launch with breakpoints in one file and exception options; returns the session and the time from spawn to configurationDone */
async function start({ launch = base(), file = probeSrc, breakpoints = [], exceptions = { filters: [] }, likeVSCode = false } = {}) {
    const d = new Dap();
    d.likeVSCode = likeVSCode;
    await d.init();
    const l = d.req('launch', launch, 60000);
    const init = await d.event(e => e.event === 'initialized', 60000);
    if (!init) { const lr = await l; throw new Error(`no initialized event; launch: ${lr.success} ${lr.message ?? ''} stderr: ${d.stderr.slice(-300)}`); }
    d.bps = await d.req('setBreakpoints', { source: { path: file }, breakpoints, lines: breakpoints.map(b => b.line) });
    d.exc = await d.req('setExceptionBreakpoints', exceptions);
    await d.req('configurationDone');
    const lr = await l;
    if (!lr.success) throw new Error(`launch failed: ${lr.message}`);
    return d;
}

const show = vs => vs.map(v => `${v.name}=${v.value}${v.variablesReference ? '[+]' : ''}`).join(', ');
const byName = (vs, n) => vs.find(v => v.name === n || v.name.startsWith(`${n} `) || v.name.startsWith(`${n} [`));

async function scenario(name, fn) {
    if (!scenarios.includes(name)) return;
    let d;
    try { d = await fn(s => (d = s)); }
    catch (e) { record(`${name}:error`, 'no', `${e.message}`.slice(0, 300)); }
    finally { if (d) await d.end().catch(() => {}); }
}

// ---------------------------------------------------------------------------------------------------------------------------------
await scenario('caps', async set => {
    const d = set(new Dap());
    const r = await d.init();
    const c = d.caps;
    record('caps', r.success ? 'info' : 'no', JSON.stringify({
        hitCond: c.supportsHitConditionalBreakpoints, log: c.supportsLogPoints, cond: c.supportsConditionalBreakpoints, goto: c.supportsGotoTargetsRequest,
        excInfo: c.supportsExceptionInfoRequest, excOptions: c.supportsExceptionOptions, excFilterOptions: c.supportsExceptionFilterOptions,
        filters: (c.exceptionBreakpointFilters ?? []).map(f => `${f.filter}${f.supportsCondition ? '(cond)' : ''}:"${f.label}"`),
        setVar: c.supportsSetVariable, setExpr: c.supportsSetExpression, terminate: c.supportsTerminateRequest, restart: c.supportsRestartRequest,
        stepBack: c.supportsStepBack, stepInTargets: c.supportsStepInTargetsRequest, completions: c.supportsCompletionsRequest,
        functionBp: c.supportsFunctionBreakpoints, dataBp: c.supportsDataBreakpoints, modules: c.supportsModulesRequest, cancel: c.supportsCancelRequest,
    }));
    return d;
});

await scenario('first', async set => {
    const t = Date.now();
    const d = set(await start({ breakpoints: [{ line: LINES.first }] }));
    const s = await d.stopped(60000);
    const f = s && await d.frames(s.body.threadId);
    const ok = s && f[0]?.line === LINES.first;
    record('console.breakpoint', ok ? 'works' : 'no', ok ? `stopped at ${f[0].name}:${f[0].line} ${Date.now() - t} ms after the adapter started; verified=${d.bps.body?.breakpoints?.[0]?.verified}` : `no stop (${s?.body?.reason})`);
    if (ok) {
        const mem = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${d.proc.pid}/status`, 'utf8'))?.[1];
        record('adapter.memory', 'info', `${Math.round(mem / 1024)} MB RSS at the first stop (adapter process)`);
    }
    return d;
});

await scenario('locals', async set => {
    const d = set(await start({ breakpoints: [{ line: LINES.locals }] }));
    const s = await d.stopped(60000);
    if (!s) throw new Error('no stop at L:locals');
    const f = (await d.frames(s.body.threadId))[0];
    const scopes = await d.scopes(f.id);
    const vs = await d.vars(scopes[0].variablesReference);
    record('locals.scopes', 'info', scopes.map(x => x.name).join(', ') + ' | ' + show(vs));
    // Nullable<T>
    const maybe = byName(vs, 'maybe'), none = byName(vs, 'none');
    const kids = maybe?.variablesReference ? show(await d.vars(maybe.variablesReference)) : '(not expandable)';
    const mv = await d.evaluate(f.id, 'maybe.Value'), mh = await d.evaluate(f.id, 'none.HasValue');
    record('nullable', maybe?.value === '5' && mv.ok && mh.ok && mh.value === 'false' ? (maybe.variablesReference ? 'works' : 'partly') : 'no',
        `maybe=${maybe?.value} children: ${kids}; none=${none?.value}; maybe.Value=>${mv.value}; none.HasValue=>${mh.value}`);
    // string members
    const text = byName(vs, 'text');
    const tl = await d.evaluate(f.id, 'text.Length'), tu = await d.evaluate(f.id, 'text.ToUpper()'), ts = await d.evaluate(f.id, 'text.Substring(1, 2)');
    const tkids = text?.variablesReference ? show(await d.vars(text.variablesReference)) : '(not expandable)';
    record('string.members', tl.ok && tl.value === '5' && tu.ok ? 'works' : (tl.ok || tu.ok ? 'partly' : 'no'), `text=${text?.value}; text.Length=>${tl.value}; text.ToUpper()=>${tu.value}; text.Substring(1, 2)=>${ts.value}; children: ${tkids}`);
    // statics
    const counter = byName(vs, 'counter');
    const ckids = counter?.variablesReference ? await d.vars(counter.variablesReference) : [];
    const staticNode = ckids.find(v => /static/i.test(v.name));
    const skids = staticNode?.variablesReference ? show(await d.vars(staticNode.variablesReference)) : '';
    const e1 = await d.evaluate(f.id, 'Counter.Instances'), e2 = await d.evaluate(f.id, 'Probe.Counter.Label'), e3 = await d.evaluate(f.id, 'Order.Created');
    const statScope = scopes.find(x => /static/i.test(x.name));
    record('statics', staticNode && /Instances/.test(skids) && e1.ok ? 'works' : (e1.ok || staticNode ? 'partly' : 'no'),
        `counter children: ${show(ckids)}; static node: ${staticNode ? `${staticNode.name} -> ${skids}` : 'none'}; Statics scope: ${statScope?.name ?? 'none'}; Counter.Instances=>${e1.value}; Probe.Counter.Label=>${e2.value}; Order.Created=>${e3.value}`);
    // DebuggerDisplay / DebuggerTypeProxy
    const order = byName(vs, 'order'), basket = byName(vs, 'basket');
    record('debuggerDisplay', /Order 42 \(4 lines\)/.test(order?.value ?? '') ? 'works' : 'no', `order=${order?.value}`);
    const bkids = basket?.variablesReference ? await d.vars(basket.variablesReference) : [];
    record('debuggerTypeProxy', bkids.some(v => /ProxyCount/.test(v.name)) ? 'works' : 'no', `basket=${basket?.value} children: ${show(bkids)}`);
    const okids = order?.variablesReference ? await d.vars(order.variablesReference) : [];
    const lines = byName(okids, 'Lines');
    const lkids = lines?.variablesReference ? show(await d.vars(lines.variablesReference)) : '';
    record('list.children', /\[0\]=1/.test(lkids.replace(/\s/g, '')) ? 'works' : 'partly', `order children: ${show(okids)}; Lines: ${lkids.slice(0, 200)}`);
    // expressions
    const ex = [];
    for (const e of ['order.Total()', 'order.Discount', 'order.Lines.Where(x => x > 2).Count()', '$"{order.Id}-{text}"', 'order.Id * 2 + 1', 'text == "hello"', 'new[] { 1, 2 }.Length'])
        ex.push(`${e} => ${(await d.evaluate(f.id, e)).value}`);
    record('evaluate', 'info', ex.join(' | '));
    const hover = await d.evaluate(f.id, 'order.Id', 'hover');
    record('hover', hover.ok ? 'works' : 'no', `order.Id (hover) => ${hover.value}`);
    const setv = await d.req('setVariable', { variablesReference: scopes[0].variablesReference, name: byName(vs, 'text')?.name ?? 'text', value: '"changed"' });
    record('setVariable', setv.success ? 'works' : 'no', `text="changed" -> ${setv.body?.value ?? setv.message}`);
    return d;
});

await scenario('step', async set => {
    const d = set(await start({ breakpoints: [{ line: LINES.stepin }, { line: LINES.inasync }] }));
    let s = await d.stopped(60000);
    let tid = s.body.threadId;
    const at = async () => { const f = (await d.frames(tid))[0]; return `${f?.name?.replace(/^.*\./, '')}:${f?.line}`; };
    const step = async (cmd, label) => {
        const t = Date.now();
        await d.req(cmd, { threadId: tid });
        // an await may resume on another thread: follow the thread of the stop
        s = await d.stopped(20000);
        if (s) tid = s.body.threadId;
        return `${label}->${s ? await at() : 'NO STOP'} (${Date.now() - t}ms)`;
    };
    const log = [await at()];
    log.push(await step('stepIn', 'in'));
    const inAdd = /Add/.test(log[1]) && (log[1].includes(`:${LINES.inadd}`) || log[1].includes(`:${LINES.inadd - 1} `)); // the opening brace counts (vsdbg stops there too)
    log.push(await step('next', 'over'));
    log.push(await step('stepOut', 'out'));
    const outOk = /Main|MoveNext/.test(log[3]) && new RegExp(`:(${LINES.stepin}|${LINES.afterstep})\\b`).test(log[3]);
    log.push(await step('next', 'over'));
    const overOk = new RegExp(`:(${LINES.afterstep}|${LINES.afterstep + 1})\\b`).test(log[4]);
    record('step.in/over/out', inAdd && outOk && overOk ? 'works' : 'partly', log.join(' '));
    await d.req('continue', { threadId: tid });
    s = await d.stopped(20000);
    if (s) tid = s.body.threadId;
    const alog = [s ? await at() : 'no stop at L:inasync'];
    if (s) { alog.push(await step('next', 'over')); alog.push(await step('next', 'over await Task.Yield')); alog.push(await step('stepOut', 'out of async')); }
    record('step.async', alog.some(x => x.includes(`:${LINES.afteryield}`)) && /Main|MoveNext/.test(alog.at(-1)) ? 'works' : 'partly', alog.join(' '));
    return d;
});

await scenario('bpkinds', async set => {
    // conditional
    {
        const d = set(await start({ breakpoints: [{ line: LINES.loop, condition: 'i == 7' }] }));
        const s = await d.stopped(60000);
        const f = s && (await d.frames(s.body.threadId))[0];
        const i = f && await d.evaluate(f.id, 'i');
        record('bp.condition', i?.value === '7' ? 'works' : 'no', `stopped with i=${i?.value}; verified=${d.bps.body?.breakpoints?.[0]?.verified} ${d.bps.body?.breakpoints?.[0]?.message ?? ''}`);
        await d.end();
    }
    // hit count: VS Code sends the text as typed ("3", ">= 3", "% 3")
    for (const hc of ['3', '>= 3', '% 4']) {
        const d = set(await start({ breakpoints: [{ line: LINES.loop, hitCondition: hc }] }));
        const hits = [];
        for (let k = 0; k < 4; k++) {
            const s = await d.stopOrEnd(20000);
            if (!s || s.event === 'end') break;
            const f = (await d.frames(s.body.threadId))[0];
            if (f.line !== LINES.loop) { await d.req('continue', { threadId: s.body.threadId }); continue; }
            hits.push((await d.evaluate(f.id, 'i')).value);
            await d.req('continue', { threadId: s.body.threadId });
        }
        const expect = { '3': ['2'], '>= 3': ['2', '3', '4', '5'], '% 4': ['3', '7'] }[hc];
        const ok = JSON.stringify(hits) === JSON.stringify(expect);
        record(`bp.hitCount "${hc}"`, ok ? 'works' : (hits.length && hits.length < 4 && hits[0] !== '0' ? 'partly' : 'no'), `stops with i=[${hits.join(',')}] (expected [${expect.join(',')}]); ${d.bps.body?.breakpoints?.[0]?.message ?? ''}`);
        await d.end();
    }
    // logpoint
    {
        const d = set(await start({ breakpoints: [{ line: LINES.loop, logMessage: 'LOGPOINT i={i} text={text}' }, { line: LINES.aftertotal }] }));
        const s = await d.stopped(60000);
        const f = s && (await d.frames(s.body.threadId))[0];
        await new Promise(r => setTimeout(r, 300));
        const logs = d.output.split('\n').filter(l => /LOGPOINT/.test(l));
        record('bp.logpoint', f?.line === LINES.aftertotal && logs.length === 10 && /i=9 text="?hello"?/.test(logs.at(-1)) ? 'works' : (logs.length ? 'partly' : 'no'),
            `first stop at line ${f?.line} (loop ${LINES.loop}, after ${LINES.aftertotal}); ${logs.length} log lines; last: ${JSON.stringify(logs.at(-1) ?? '')}`);
        return d;
    }
});

await scenario('runto', async set => {
    // What VS Code's Run to Cursor does (workbench runTo): add a breakpoint at the line (no column unless on the current frame's line),
    // wait up to 2 s for it to be verified, continue, remove it at the next stop.
    const d = set(await start({ breakpoints: [{ line: LINES.first }] }));
    let s = await d.stopped(60000);
    const tid = s.body.threadId;
    const t = Date.now();
    const r = await d.req('setBreakpoints', { source: { path: probeSrc }, breakpoints: [{ line: LINES.first }, { line: LINES.cursor }] });
    await d.req('continue', { threadId: tid });
    s = await d.stopped(20000);
    const f = s && (await d.frames(s.body.threadId))[0];
    record('runToCursor (temp breakpoint)', f?.line === LINES.cursor ? 'works' : 'no', `verified=${r.body?.breakpoints?.[1]?.verified}; stopped at ${f?.line} (${Date.now() - t} ms)`);
    // Set Next Statement / Jump to Cursor: gotoTargets + goto, back to L:aftertotal from L:cursor
    if (d.caps.supportsGotoTargetsRequest) {
        const g = await d.req('gotoTargets', { source: { path: probeSrc }, line: LINES.aftertotal });
        const target = g.body?.targets?.[0];
        const go = target ? await d.req('goto', { threadId: tid, targetId: target.id }) : { success: false, message: g.message };
        const s2 = go.success ? await d.stopped(10000) : undefined;
        const f2 = s2 && (await d.frames(tid))[0];
        record('setNextStatement (goto)', f2?.line === LINES.aftertotal ? 'works' : 'no', `targets ${JSON.stringify(g.body?.targets ?? g.message)}; goto ${go.success} ${go.message ?? ''}; now at ${f2?.line} (${s2?.body?.reason})`);
    } else record('setNextStatement (goto)', 'no', 'supportsGotoTargetsRequest not announced');
    return d;
});

async function exceptionRun(label, exceptions, expectMarks, args = []) {
    const d = await start({ launch: base({ args }), exceptions });
    const seen = [];
    for (let k = 0; k < 8; k++) {
        const s = await d.stopOrEnd(20000);
        if (!s || s.event === 'end') break;
        const ei = d.caps.supportsExceptionInfoRequest ? await d.req('exceptionInfo', { threadId: s.body.threadId }) : undefined;
        const mark = /(\w+-MARK)/.exec(`${s.body.text ?? ''} ${s.body.description ?? ''} ${ei?.body?.description ?? ''} ${ei?.body?.details?.message ?? ''}`)?.[1] ?? '?';
        seen.push({ reason: s.body.reason, mark, text: s.body.text, description: s.body.description, info: ei?.body && { id: ei.body.exceptionId, description: ei.body.description, breakMode: ei.body.breakMode, message: ei.body.details?.message, type: ei.body.details?.typeName ?? ei.body.details?.fullTypeName } });
        await d.req('continue', { threadId: s.body.threadId });
    }
    await d.end();
    const marks = seen.map(x => x.mark);
    const ok = JSON.stringify(marks) === JSON.stringify(expectMarks);
    record(label, ok ? 'works' : (marks.some(m => expectMarks.includes(m)) ? 'partly' : 'no'), `stops [${marks.join(', ')}] (expected [${expectMarks.join(', ')}]); set: ${d.exc.success} ${d.exc.message ?? ''}`);
    return seen;
}

await scenario('exceptions', async () => {
    const d = new Dap(); await d.init(); const caps = d.caps; await d.end();
    const filters = (caps.exceptionBreakpointFilters ?? []).map(f => f.filter);
    const all = filters.find(f => /^all$|thrown|all/i.test(f)) ?? 'all';
    const unh = filters.find(f => /user-unhandled|userunhandled/i.test(f)) ?? 'user-unhandled';
    const seen = await exceptionRun('exceptions.all', { filters: [all] }, ['IOE-MARK', 'ARG-MARK', 'ORDER-MARK', 'ORDER-MARK']); // ORDER twice: thrown in the lambda, thrown again by the await (vsdbg stops twice too)
    const withMsg = seen.filter(x => x.info?.message && /MARK/.test(x.info.message) || x.info?.description && /MARK/.test(x.info.description));
    record('exception.message', seen.length && withMsg.length === seen.length ? 'works' : (withMsg.length ? 'partly' : 'no'), JSON.stringify(seen.find(x => x.mark === 'IOE-MARK') ?? seen[0] ?? {}).slice(0, 600));
    await exceptionRun('exceptions.userUnhandled', { filters: [unh] }, ['ORDER-MARK']);
    const typeArgs = caps.supportsExceptionFilterOptions ? { filters: [], filterOptions: [{ filterId: all, condition: 'System.ArgumentException' }] } : { filters: [all], filterOptions: [{ filterId: all, condition: 'System.ArgumentException' }] };
    await exceptionRun('exceptions.type (condition)', typeArgs, ['ARG-MARK']);
    const notArgs = { filters: [], filterOptions: [{ filterId: all, condition: '!System.InvalidOperationException, System.ArgumentException' }] };
    await exceptionRun('exceptions.!type (condition)', notArgs, ['ORDER-MARK', 'ORDER-MARK']);
    const exOpts = caps.supportsExceptionOptions ? { filters: [], exceptionOptions: [{ path: [{ names: ['CLR'] }, { names: ['System.ArgumentException'] }], breakMode: 'always' }] } : undefined;
    if (exOpts) await exceptionRun('exceptions.type (exceptionOptions)', exOpts, ['ARG-MARK']);
    return undefined;
});

await scenario('crash', async () => {
    const seen = await exceptionRun('exceptions.unhandled crash (no filters)', { filters: [] }, ['NSE-MARK'], ['crash']);
    record('exception.message (unhandled)', seen[0] && /NSE-MARK/.test(JSON.stringify(seen[0].info ?? {}) + (seen[0].text ?? '') + (seen[0].description ?? '')) ? 'works' : 'no', JSON.stringify(seen[0] ?? {}).slice(0, 300));
    return undefined;
});

await scenario('attach', async set => {
    const child = spawn(process.env.DEBUGGEE_DOTNET ? join(process.env.DEBUGGEE_DOTNET, 'dotnet') : 'dotnet', [probeDll, 'wait'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; child.stdout.on('data', x => (out += x));
    for (let k = 0; k < 40 && !/total=/.test(out); k++) await new Promise(r => setTimeout(r, 250));
    const d = set(new Dap()); await d.init();
    const t = Date.now();
    const a = d.req('attach', { name: 'attach', type: 'coreclr', request: 'attach', processId: child.pid, justMyCode: true }, 30000);
    await d.event(e => e.event === 'initialized', 30000);
    await d.req('setBreakpoints', { source: { path: probeSrc }, breakpoints: [] });
    await d.req('configurationDone');
    const ar = await a;
    let th; for (let k = 0; k < 20; k++) { th = await d.req('threads'); if (th.body?.threads?.length) break; await new Promise(r => setTimeout(r, 250)); }
    const p = await d.req('pause', { threadId: th.body?.threads?.[0]?.id ?? 1 });
    const s = await d.stopped(10000);
    const frames = s ? await d.frames(s.body.threadId) : [];
    await d.req('disconnect', { terminateDebuggee: false });
    await new Promise(r => setTimeout(r, 1000));
    const alive = child.exitCode === null;
    record('attach', ar.success && s && alive ? 'works' : 'no', `attach ${ar.success} ${ar.message ?? ''}; ${th.body?.threads?.length} threads; pause ${p.success} -> ${s?.body?.reason} in ${Date.now() - t} ms; frames ${frames.slice(0, 3).map(f => f.name).join(' < ')}; app alive after disconnect: ${alive}`);
    child.kill();
    return d;
});

await scenario('nodebug', async set => {
    const d = set(await start({ launch: base({ noDebug: true }), breakpoints: [{ line: LINES.first }] }));
    const r = await d.stopOrEnd(20000);
    await new Promise(res => setTimeout(res, 300));
    const attached = /ATTACHED=(\w+)/.exec(d.output)?.[1];
    record('noDebug', r?.event === 'end' && attached === 'False' ? 'works' : 'no', `${r?.event === 'end' ? 'ran to the end' : `stopped (${r?.body?.reason})`}; ATTACHED=${attached}`);
    return d;
});

await scenario('pipefield', async set => {
    // what the Open VSX C# extension sends when pipeTransport picked the adapter: the pipeTransport object stays in the launch arguments
    const d = set(await start({ launch: base({ pipeTransport: { debuggerPath: '/some/adapter', debuggerArgs: [] } }), breakpoints: [{ line: LINES.first }] }).catch(e => { record('launch with a pipeTransport field', 'no', e.message.slice(0, 200)); return undefined; }));
    if (!d) return undefined;
    const s = await d.stopped(20000);
    record('launch with a pipeTransport field', s ? 'works' : 'no', s ? 'ignored, stopped at the breakpoint' : `no stop; stderr ${d.stderr.slice(-200)}`);
    return d;
});

await scenario('console-vscode', async set => {
    // integratedTerminal answered the way VS Code answers runInTerminal: { shellProcessId } (microsoft/vscode#61640)
    const d = set(await start({ launch: base({ console: 'integratedTerminal' }), breakpoints: [{ line: LINES.locals }], likeVSCode: true }));
    const s = await d.stopOrEnd(30000);
    const f = s?.body?.threadId && (await d.frames(s.body.threadId))[0];
    const out = d.output.split('\n').filter(l => /error|fail|process ID/i.test(l)).slice(0, 2).join(' | ');
    const app = d.terminalShell ? execFileSync('pgrep', ['-P', String(d.terminalShell.pid)], { encoding: 'utf8' }).trim().split('\n').filter(Boolean) : [];
    record('console.integratedTerminal (VS Code reply)', f?.line === LINES.locals ? 'works' : 'no', `stop at ${f?.line ?? 'none'}; app ${app.join(',') || 'none'} under the terminal shell ${d.terminalShell?.pid}; output: ${out}`);
    for (const pid of app) try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ }
    try { d.terminalShell?.kill('SIGKILL'); } catch { /* gone */ }
    return d;
});

await scenario('mtp', async set => {
    // Debug Test of a Microsoft.Testing.Platform project (xunit v3) as our extension starts it: a launch of the test dll. Console mode
    // here (no --server): one test, a breakpoint in it, Continue; the session must end when the tests are done
    const dir = join(ROOT, 'work/Contoso/tests/Shop.Core.Tests');
    const file = join(dir, 'Orders/OrderTests.cs');
    const line = Number(execFileSync('grep', ['-n', 'var order = new Order();', file], { encoding: 'utf8' }).split(':')[0]);
    const d = set(await start({ launch: base({ program: join(dir, 'bin/Debug/net10.0/Shop.Core.Tests.dll'), cwd: dir, args: ['-method', '*SumsTheLines'], env: { TESTINGPLATFORM_TELEMETRY_OPTOUT: '1' } }), file, breakpoints: [{ line }] }));
    const s = await d.stopped(60000);
    const f = s && (await d.frames(s.body.threadId))[0];
    const t = Date.now();
    if (s) await d.req('continue', { threadId: s.body.threadId });
    const end = await d.event(e => e.event === 'terminated', 60000);
    const exited = d.events.find(e => e.event === 'exited') ?? (end ? 'before terminated' : undefined);
    record('mtp.debugTest (console mode)', f?.line === line && end ? 'works' : 'no', `stop at ${f?.line ?? 'none'} (bp ${line}); terminated ${end ? `after ${Date.now() - t} ms` : 'NOT within 60 s'}; exited event ${JSON.stringify(exited)?.slice(0, 80)}; output: ${JSON.stringify(d.output.split('\n').filter(l => /passed|failed|Test run/i.test(l)).slice(-2))}`);
    return d;
});

await scenario('mtp-server', async set => {
    // Debug Test as our extension runs it (src/services/testing/testingPlatformClient.ts): the test app in server mode connects to us
    // (--server --client-host --client-port), we send initialize and testing/runTests, it stops at the breakpoint, Continue, the run
    // answers, we send exit: the app ends and the debug session must end with it
    const dir = join(ROOT, 'work/Contoso/tests/Shop.Core.Tests');
    const file = join(dir, 'Orders/OrderTests.cs');
    const line = Number(execFileSync('grep', ['-n', 'var order = new Order();', file], { encoding: 'utf8' }).split(':')[0]);
    let socket, buf = Buffer.alloc(0), id = 0;
    const pendingRpc = new Map();
    const server = createServer(s => {
        socket = s;
        s.on('data', chunk => {
            buf = Buffer.concat([buf, chunk]);
            for (;;) {
                const h = buf.indexOf('\r\n\r\n'); if (h < 0) break;
                const len = Number(/Content-Length: (\d+)/i.exec(buf.slice(0, h).toString())[1]); if (buf.length < h + 4 + len) break;
                const m = JSON.parse(buf.slice(h + 4, h + 4 + len).toString()); buf = buf.slice(h + 4 + len);
                if (m.method === undefined && pendingRpc.has(m.id)) { pendingRpc.get(m.id)(m); pendingRpc.delete(m.id); }
                else if (m.method !== undefined && m.id !== undefined) rpcSend({ id: m.id, result: null });
            }
        });
    });
    const rpcSend = m => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); socket.write(Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b])); };
    const rpc = (method, params) => new Promise(r => { const i = ++id; pendingRpc.set(i, r); rpcSend({ id: i, method, params }); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const d = set(await start({ launch: base({ program: join(dir, 'bin/Debug/net10.0/Shop.Core.Tests.dll'), cwd: dir, args: ['--server', '--client-host', '127.0.0.1', '--client-port', String(port)], env: { TESTINGPLATFORM_TELEMETRY_OPTOUT: '1' } }), file, breakpoints: [{ line }] }));
    for (let k = 0; k < 120 && !socket; k++) await new Promise(r => setTimeout(r, 250));
    if (!socket) { record('mtp.debugTest (server mode)', 'no', 'the test app never connected'); server.close(); return d; }
    await rpc('initialize', { processId: process.pid, clientInfo: { name: 'probe', version: '1' }, capabilities: { testing: { debuggerProvider: false } } });
    const run = rpc('testing/runTests', { runId: crypto.randomUUID() });
    const s = await d.stopped(60000);
    const f = s && (await d.frames(s.body.threadId))[0];
    if (s) await d.req('continue', { threadId: s.body.threadId });
    const ran = await Promise.race([run.then(() => true), new Promise(r => setTimeout(() => r(false), 30000))]);
    const t = Date.now();
    rpcSend({ method: 'exit', params: {} });
    const end = await d.event(e => e.event === 'terminated', 30000);
    const exited = d.events.find(e => e.event === 'exited');
    let alive = '';
    try { alive = execFileSync('pgrep', ['-f', 'Shop.Core.Tests.dll --server'], { encoding: 'utf8' }).trim(); } catch { /* none */ }
    record('mtp.debugTest (server mode)', f?.line === line && ran && end ? 'works' : 'no', `stop at ${f?.line ?? 'none'} (bp ${line}); run answered ${ran}; after exit: terminated ${end ? `after ${Date.now() - t} ms` : 'NOT within 30 s'}, exited ${JSON.stringify(exited?.body ?? null)}, test app still running: ${alive || 'no'}`);
    server.close(); socket.destroy();
    return d;
});

await scenario('terminate', async set => {
    // VS Code's first Stop (and our test runner's end of a Debug Test, vscode.debug.stopDebugging) sends `terminate` when the adapter
    // announces supportsTerminateRequest, and keeps the session until the adapter sends `terminated` (a second Stop sends disconnect)
    for (const [label, args, settle] of [['running app', ['wait'], 1500], ['app already exiting', [], 0]]) {
        const d = set(await start({ launch: base({ args }), breakpoints: [] }));
        if (settle) await new Promise(r => setTimeout(r, settle));
        const t = Date.now();
        const r = await d.req('terminate', {}, 10000);
        const end = await d.event(e => e.event === 'terminated', 10000);
        record(`terminate (${label})`, end ? 'works' : 'no', `terminate answered ${r.success} ${r.message ?? ''}; terminated event ${end ? `after ${Date.now() - t} ms` : 'NOT within 10 s'}`);
        await d.end();
    }
    return undefined;
});

await scenario('console', async set => {
    // console: integratedTerminal: VS Code gets a runInTerminal request (this driver starts the command itself) and the app's output
    // goes there, not into output events
    const d = set(await start({ launch: base({ console: 'integratedTerminal' }), breakpoints: [{ line: LINES.locals }] }));
    const s = await d.stopped(30000);
    const f = s && (await d.frames(s.body.threadId))[0];
    record('console.integratedTerminal', d.reverse.includes('runInTerminal') && f?.line === LINES.locals ? 'works' : (f ? 'no' : 'no'),
        `reverse requests [${d.reverse.join(', ')}]; stop at ${f?.line ?? 'none (hang?)'}; ATTACHED line in output events: ${/ATTACHED/.test(d.output)}`);
    return d;
});

/** An ASP.NET Core app: launch, wait for the port, request a page, expect a stop in a Razor file */
async function webRun(label, { dll, cwd, url, file, line, env }) {
    const d = await start({ launch: base({ program: dll, cwd, env: { ASPNETCORE_URLS: url, ASPNETCORE_ENVIRONMENT: 'Development', ...env } }), file, breakpoints: [{ line }] });
    const bp = d.bps.body?.breakpoints?.[0];
    let up = false;
    for (let k = 0; k < 120 && !up; k++) { up = /Now listening|Application started/.test(d.output); if (!up) await new Promise(r => setTimeout(r, 250)); }
    const t = Date.now();
    const page = fetch(url + (label.includes('blazor') ? '/weather' : '/'), { signal: AbortSignal.timeout(25000) }).then(r => r.status, e => e.message);
    const s = await d.stopped(25000);
    const f = s ? (await d.frames(s.body.threadId))[0] : undefined;
    const locals = f ? show(await d.locals(f.id)).slice(0, 160) : '';
    record(label, f?.source?.path === file && f.line === line ? 'works' : 'no', `bp verified=${bp?.verified} ${bp?.message ?? ''}; listening ${up}; stop ${f ? `${f.source?.path?.split('/').slice(-2).join('/')}:${f.line} ${f.name} after ${Date.now() - t} ms; locals ${locals}` : 'none'}`);
    if (s) await d.req('continue', { threadId: s.body.threadId });
    record(`${label}.response`, 'info', `HTTP ${await page}`);
    await d.end();
}

await scenario('razor', async () => {
    const web = join(ROOT, 'work/Contoso/src/Shop.Web');
    await webRun('aspnet.razorPages (.cshtml)', { dll: join(web, `bin/Debug/${tfm}/Shop.Web.dll`), cwd: web, url: 'http://127.0.0.1:5391', file: join(web, 'Pages/Index.cshtml'), line: 4 });
    await webRun('aspnet.pageModel (.cs)', { dll: join(web, `bin/Debug/${tfm}/Shop.Web.dll`), cwd: web, url: 'http://127.0.0.1:5392', file: join(web, 'Pages/Index.cshtml.cs'), line: Number(execFileSync('grep', ['-n', 'OnGet', join(web, 'Pages/Index.cshtml.cs')]).toString().split(':')[0]) + 3 }); // the closing brace of the empty OnGet
    return undefined;
});

await scenario('blazor', async () => {
    const app = join(ROOT, 'work/BlazorSrv');
    await webRun('blazorServer (.razor)', { dll: join(app, `bin/Debug/${tfm}/BlazorSrv.dll`), cwd: app, url: 'http://127.0.0.1:5393', file: join(app, 'Components/Pages/Weather.razor'), line: 51 });
    return undefined;
});

for (const pid of debuggees) { try { if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(join(ROOT, 'work'))) continue; process.kill(pid, 'SIGKILL'); console.log(`${which} ${tfm} leftover app ${pid} killed`); } catch { /* gone */ } }
mkdirSync(join(ROOT, 'results'), { recursive: true });
writeFileSync(join(ROOT, 'results', `${which}-${tfm}${process.env.DEBUGGEE_DOTNET ? '-msruntime' : ''}${wanted.length ? '-' + wanted.join('+') : ''}.json`), JSON.stringify(results, null, 1));
process.exit(0);
