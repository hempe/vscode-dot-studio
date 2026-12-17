// Probe extension (probe-exception-settings.mjs loads it with --extensionDevelopmentPath): runs the probe app under the coreclr debugger
// once per scenario, logs every DAP message (DebugAdapterTracker), and per scenario sends its own setExceptionBreakpoints at the entry
// stop (stopAtEntry), then continues past every stop, asking exceptionInfo at each exception stop. Writes PROBE_OUT/results.json and
// PROBE_OUT/dap.jsonl, then PROBE_OUT/done.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const out = process.env.PROBE_OUT;
const program = process.env.PROBE_PROGRAM;

function log(entry) {
    fs.appendFileSync(path.join(out, 'dap.jsonl'), JSON.stringify(entry) + '\n');
}

/** The scenarios, from the adapter's capabilities (the first one, `vscode-default`, sends nothing of its own) */
function scenarios(caps) {
    const filters = caps.exceptionBreakpointFilters ?? [];
    const thrown = filters.find(f => /^all$|thrown/i.test(f.filter))?.filter ?? 'all';
    const userUnhandled = filters.find(f => /user/i.test(f.filter))?.filter ?? 'user-unhandled';
    const opt = (names, breakMode, category = ['CLR']) => ({ path: [...(category ? [{ names: category }] : []), { names }], breakMode });
    return [
        { name: 'none', bp: { filters: [] } },
        { name: 'thrown (justMyCode default)', bp: { filters: [thrown] } },
        { name: 'thrown, justMyCode false', launch: { justMyCode: false }, bp: { filters: [thrown] } },
        { name: 'user-unhandled', bp: { filters: [userUnhandled] } },
        { name: 'user-unhandled, justMyCode false', launch: { justMyCode: false }, bp: { filters: [userUnhandled] } },
        { name: 'exceptionOptions CLR/IOE always, no filters', bp: { filters: [], exceptionOptions: [opt(['System.InvalidOperationException'], 'always')] } },
        { name: 'exceptionOptions IOE always without category, no filters', bp: { filters: [], exceptionOptions: [opt(['System.InvalidOperationException'], 'always', null)] } },
        { name: 'exceptionOptions CLR never + CLR/IOE always, thrown filter', bp: { filters: [thrown], exceptionOptions: [{ path: [{ names: ['CLR'] }], breakMode: 'never' }, opt(['System.InvalidOperationException'], 'always')] } },
        { name: 'exceptionOptions CLR/ProbeCustomException always, no filters', bp: { filters: [], exceptionOptions: [opt(['ProbeCustomException'], 'always')] } },
        { name: 'exceptionOptions CLR/IOE never, thrown filter', bp: { filters: [thrown], exceptionOptions: [opt(['System.InvalidOperationException'], 'never')] } },
        { name: 'exceptionOptions CLR/FormatException always, justMyCode false', launch: { justMyCode: false }, bp: { filters: [], exceptionOptions: [opt(['System.FormatException'], 'always')] } },
        { name: 'filterOptions thrown condition IOE', bp: { filters: [], filterOptions: [{ filterId: thrown, condition: 'System.InvalidOperationException' }] } },
        { name: 'filterOptions thrown condition !IOE', bp: { filters: [], filterOptions: [{ filterId: thrown, condition: '!System.InvalidOperationException' }] } },
        { name: 'filterOptions thrown condition custom+IOE', bp: { filters: [], filterOptions: [{ filterId: thrown, condition: 'ProbeCustomException System.InvalidOperationException' }] } },
        { name: 'filterOptions thrown condition custom,IOE (comma)', bp: { filters: [], filterOptions: [{ filterId: thrown, condition: 'ProbeCustomException, System.InvalidOperationException' }] } },
        { name: 'exceptionOptions CLR always + CLR/IOE never', bp: { filters: [], exceptionOptions: [{ path: [{ names: ['CLR'] }], breakMode: 'always' }, opt(['System.InvalidOperationException'], 'never')] } },
        { name: 'exceptionOptions CLR userUnhandled + CLR/IOE always', bp: { filters: [], exceptionOptions: [{ path: [{ names: ['CLR'] }], breakMode: 'userUnhandled' }, opt(['System.InvalidOperationException'], 'always')] } },
        // How an extension of ours would have to do it: no entry stop; our request right behind VS Code's own during configuration
        { name: 'inject: condition custom,IOE behind VS Code\'s request', inject: true, bp: { filters: [], filterOptions: [{ filterId: thrown, condition: 'ProbeCustomException, System.InvalidOperationException' }] } },
    ];
}

async function runScenario(folder, scenario, results) {
    const record = { name: scenario.name, launch: scenario.launch ?? {}, sent: scenario.bp ?? null, vscodeSent: [], response: null, stops: [], output: '' };
    results.push(record);
    let session;
    const busy = [];
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('*', {
        createDebugAdapterTracker(s) {
            session = s;
            return {
                onWillReceiveMessage(m) {
                    log({ scenario: scenario.name, dir: 'vscode->adapter', m });
                    if (m.command === 'setExceptionBreakpoints') record.vscodeSent.push(m.arguments);
                    if (m.type === 'request') (record.order ??= []).push(m.command);
                    if (scenario.inject && m.command === 'setExceptionBreakpoints' && !record.injected) {
                        record.injected = true;
                        s.customRequest('setExceptionBreakpoints', scenario.bp).then(r => { record.response = r ?? 'ok (no body)'; }, e => { record.response = `error: ${e.message}`; });
                    }
                },
                onDidSendMessage(m) {
                    log({ scenario: scenario.name, dir: 'adapter->vscode', m });
                    if (m.type === 'response' && m.command === 'initialize') record.capabilities = m.body;
                    if (m.type === 'event' && m.event === 'output') record.output += m.body.output;
                    if (m.type === 'event' && m.event === 'stopped') busy.push(onStopped(s, m.body));
                },
            };
        },
    });
    const onStopped = async (s, body) => {
        await new Promise(r => setTimeout(r, 300));
        const stop = { reason: body.reason, description: body.description, text: body.text };
        try {
            if (!scenario.inject && (body.reason === 'entry' || (body.reason !== 'exception' && !record.entryHandled && scenario.bp))) {
                record.entryHandled = true;
                if (scenario.bp) {
                    try { record.response = await s.customRequest('setExceptionBreakpoints', scenario.bp) ?? 'ok (no body)'; }
                    catch (e) { record.response = `error: ${e.message}`; }
                }
            } else if (body.reason === 'exception') {
                try { stop.exceptionInfo = await s.customRequest('exceptionInfo', { threadId: body.threadId }); }
                catch (e) { stop.exceptionInfo = `error: ${e.message}`; }
            }
            try {
                const st = await s.customRequest('stackTrace', { threadId: body.threadId, startFrame: 0, levels: 1 });
                stop.frame = st?.stackFrames?.[0]?.name;
            } catch (e) { stop.frame = `error: ${e.message}`; }
        } finally {
            record.stops.push(stop);
            await s.customRequest('continue', { threadId: body.threadId }).catch(e => { stop.continueError = e.message; });
        }
    };
    const ended = new Promise(resolve => {
        const d = vscode.debug.onDidTerminateDebugSession(() => { d.dispose(); resolve('terminated'); });
        setTimeout(() => resolve('timeout'), 90000);
    });
    const config = {
        type: 'coreclr', request: 'launch', name: `probe: ${scenario.name}`, program, cwd: path.dirname(program),
        console: 'internalConsole', stopAtEntry: !!scenario.bp && !scenario.inject, ...(scenario.launch ?? {}),
    };
    record.started = await vscode.debug.startDebugging(folder, config);
    record.end = await ended;
    if (record.end === 'timeout' && vscode.debug.activeDebugSession) await vscode.debug.stopDebugging();
    await Promise.allSettled(busy);
    tracker.dispose();
    delete record.entryHandled;
    await new Promise(r => setTimeout(r, 1500));
    return record;
}

exports.activate = async function () {
    if (!out || !program) return;
    const results = [];
    try {
        const csharp = vscode.extensions.getExtension('ms-dotnettools.csharp') ?? vscode.extensions.getExtension('muhammad-sammy.csharp');
        results.push({ csharpExtension: csharp ? `${csharp.id} ${csharp.packageJSON.version}` : 'none', vscode: `${vscode.env.appName} ${vscode.version}` });
        if (csharp) await csharp.activate();
        const folder = vscode.workspace.workspaceFolders?.[0];
        const first = await runScenario(folder, { name: 'vscode-default' }, results);
        const caps = first.capabilities ?? {};
        const only = process.env.PROBE_ONLY;
        for (const s of scenarios(caps)) {
            if (only && !new RegExp(only).test(s.name)) continue;
            await runScenario(folder, s, results);
            fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
        }
    } catch (e) {
        results.push({ error: String(e && e.stack || e) });
    }
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
    fs.writeFileSync(path.join(out, 'done'), 'done');
};
exports.deactivate = function () { };
