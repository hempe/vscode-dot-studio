// Probe of a C# debugger's features through the VS Code API, the way the UI uses them: breakpoints (condition, hit count, log message,
// function), exception filters, data breakpoints, Set Next Statement (gotoTargets/goto), Run to Cursor, step into targets, attach,
// changes during a session. Every DAP message is recorded by a tracker. PROBE_CONFIG names a JSON file:
// { program, cwd, source, lines: { LOOP, SQUARE, DATA, THROW, RESULT, END, WAIT }, out, debugType }
// Results go to `out` (JSON), written after each test.
const vscode = require('vscode');
const fs = require('fs');
const { spawn } = require('child_process');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        const value = predicate();
        if (value) return value;
        await sleep(100);
    }
    return predicate();
}

function activate() {
    const configPath = process.env.PROBE_CONFIG;
    if (!configPath) return;
    const probe = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const results = { started: new Date().toISOString(), extensions: {}, tests: {} };
    for (const id of ['ms-dotnettools.csharp', 'muhammad-sammy.csharp']) {
        const ext = vscode.extensions.getExtension(id);
        if (ext) results.extensions[id] = ext.packageJSON.version;
    }
    const save = () => fs.writeFileSync(probe.out, JSON.stringify(results, null, 2));
    const messages = []; // { session, dir, msg }
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
        createDebugAdapterTracker: session => ({
            onWillReceiveMessage: msg => messages.push({ session: session.id, dir: 'to', msg }),
            onDidSendMessage: msg => messages.push({ session: session.id, dir: 'from', msg }),
        }),
    });
    const of = session => messages.filter(m => m.session === session.id);
    const events = (session, name) => of(session).filter(m => m.dir === 'from' && m.msg.type === 'event' && m.msg.event === name).map(m => m.msg);
    const response = (session, command) => of(session).filter(m => m.dir === 'from' && m.msg.type === 'response' && m.msg.command === command).map(m => m.msg);
    const folder = vscode.workspace.workspaceFolders[0];
    const sourceUri = vscode.Uri.file(probe.source);
    const L = probe.lines;
    const bp = (line, options = {}) => new vscode.SourceBreakpoint(new vscode.Location(sourceUri, new vscode.Position(line - 1, 0)), true, options.condition, options.hitCondition, options.logMessage);
    const base = { type: probe.debugType, request: 'launch', program: probe.program, cwd: probe.cwd, console: 'internalConsole', stopAtEntry: false, justMyCode: true };

    let current;
    let sessionCount = 0;
    vscode.debug.onDidStartDebugSession(session => { current = session; sessionCount++; });

    async function start(name, breakpoints, extra = {}) {
        vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
        if (breakpoints.length) vscode.debug.addBreakpoints(breakpoints);
        const before = sessionCount;
        const ok = await vscode.debug.startDebugging(folder, { ...base, name, ...extra });
        if (!ok) throw new Error('startDebugging returned false');
        await waitFor(() => sessionCount > before, 15000);
        return current;
    }
    const stopped = (session, count = 1, ms = 30000) => waitFor(() => events(session, 'stopped').length >= count || events(session, 'terminated').length > 0, ms)
        .then(() => events(session, 'stopped')[count - 1]);
    const terminated = (session, ms = 30000) => waitFor(() => events(session, 'terminated').length > 0 || events(session, 'exited').length > 0, ms);
    async function top(session, threadId) {
        const trace = await session.customRequest('stackTrace', { threadId, startFrame: 0, levels: 1 });
        return trace.stackFrames[0];
    }
    async function evaluate(session, frameId, expression) {
        try { return (await session.customRequest('evaluate', { expression, frameId, context: 'watch' })).result; } catch (error) { return `error: ${error.message}`; }
    }
    async function end(session) {
        if (!session) return;
        await vscode.debug.stopDebugging(session).catch(() => undefined);
        await waitFor(() => !vscode.debug.activeDebugSession, 10000);
        await sleep(500);
    }
    const verified = session => (response(session, 'setBreakpoints').pop()?.body?.breakpoints ?? []).map(b => ({ verified: b.verified, line: b.line, message: b.message }));
    const fnVerified = session => (response(session, 'setFunctionBreakpoints').pop()?.body?.breakpoints ?? []).map(b => ({ verified: b.verified, line: b.line, message: b.message }));
    const output = session => events(session, 'output').map(e => e.body.output).join('');

    const only = process.env.PROBE_ONLY ? process.env.PROBE_ONLY.split(',') : undefined;
    async function test(name, fn) {
        if (only && !only.includes(name)) return;
        let session;
        try {
            results.tests[name] = await fn(s => (session = s));
        } catch (error) {
            results.tests[name] = { error: String(error && error.message || error) };
        }
        await end(session);
        save();
    }

    (async () => {
        await sleep(3000);
        await test('capabilities', async use => {
            const session = use(await start('capabilities', []));
            await terminated(session);
            return response(session, 'initialize')[0]?.body;
        });
        await test('conditional', async use => {
            const session = use(await start('conditional', [bp(L.LOOP, { condition: 'i == 3' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false, breakpoints: verified(session) };
            const frame = await top(session, stop.body.threadId);
            return { stopped: true, line: frame.line, i: await evaluate(session, frame.id, 'i'), breakpoints: verified(session) };
        });
        await test('hitCount', async use => {
            const session = use(await start('hitCount', [bp(L.LOOP, { hitCondition: '4' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false, breakpoints: verified(session) };
            const frame = await top(session, stop.body.threadId);
            return { stopped: true, line: frame.line, i: await evaluate(session, frame.id, 'i'), sentHitCondition: JSON.stringify(of(session).filter(m => m.dir === 'to' && m.msg.command === 'setBreakpoints').map(m => m.msg.arguments.breakpoints)), breakpoints: verified(session) };
        });
        await test('logpoint', async use => {
            const session = use(await start('logpoint', [bp(L.LOOP, { logMessage: 'LOGPOINT i={i}' })]));
            await waitFor(() => events(session, 'stopped').length > 0 || events(session, 'terminated').length > 0, 30000);
            const stop = events(session, 'stopped')[0];
            return { stoppedInstead: !!stop, logLines: output(session).split('\n').filter(line => line.includes('LOGPOINT')).slice(0, 3), sent: JSON.stringify(of(session).filter(m => m.dir === 'to' && m.msg.command === 'setBreakpoints').map(m => m.msg.arguments.breakpoints)), breakpoints: verified(session) };
        });
        await test('functionBreakpoint', async use => {
            vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
            const before = sessionCount;
            vscode.debug.addBreakpoints([new vscode.FunctionBreakpoint('Program.Square')]);
            await vscode.debug.startDebugging(folder, { ...base, name: 'functionBreakpoint' });
            await waitFor(() => sessionCount > before, 15000);
            const session = use(current);
            const stop = await stopped(session);
            if (!stop) return { stopped: false, breakpoints: fnVerified(session) };
            const frame = await top(session, stop.body.threadId);
            return { stopped: true, line: frame.line, name: frame.name, breakpoints: fnVerified(session) };
        });
        await test('exceptionAll', async use => {
            const session = use(await start('exceptionAll', [], { stopAtEntry: true }));
            const entry = await stopped(session, 1);
            if (!entry) return { error: 'no stop at entry' };
            const set = await session.customRequest('setExceptionBreakpoints', { filters: ['all'] }).then(r => r ?? 'ok', e => `error: ${e.message}`);
            await session.customRequest('continue', { threadId: entry.body.threadId });
            const stop = await stopped(session, 2);
            if (!stop) return { set, stopped: false };
            const frame = await top(session, stop.body.threadId);
            const info = await session.customRequest('exceptionInfo', { threadId: stop.body.threadId }).catch(e => ({ error: e.message }));
            return { set, stopped: true, reason: stop.body.reason, line: frame.line, exceptionId: info.exceptionId ?? info.error };
        });
        for (const [name, condition, expectStop] of [['exceptionByType', 'System.InvalidOperationException', true], ['exceptionByOtherType', 'System.ArgumentException', false]]) {
            await test(name, async use => {
                // One type on the All Exceptions filter (filterOptions with a condition: what this extension's Exception Settings sends)
                const session = use(await start(name, [], { stopAtEntry: true }));
                const entry = await stopped(session, 1);
                if (!entry) return { error: 'no stop at entry' };
                const set = await session.customRequest('setExceptionBreakpoints', { filters: [], filterOptions: [{ filterId: 'all', condition }] })
                    .then(r => r ?? 'ok', e => `error: ${e.message}`);
                await session.customRequest('continue', { threadId: entry.body.threadId });
                const stop = await stopped(session, 2, 20000);
                return { condition, expectStop, set, stopped: !!stop, reason: stop?.body.reason, line: stop ? (await top(session, stop.body.threadId)).line : undefined };
            });
        }
        await test('exceptionOptions', async use => {
            // Visual Studio's Exception Settings by type: exceptionOptions (supportsExceptionOptions) or a filter condition (vsdbg)
            const session = use(await start('exceptionOptions', [], { stopAtEntry: true }));
            const entry = await stopped(session, 1);
            if (!entry) return { error: 'no stop at entry' };
            const options = await session.customRequest('setExceptionBreakpoints', { filters: [], exceptionOptions: [{ path: [{ names: ['CLR'] }, { names: ['System.InvalidOperationException'] }], breakMode: 'always' }] })
                .then(r => r ?? 'ok', e => `error: ${e.message}`);
            await session.customRequest('continue', { threadId: entry.body.threadId });
            const stop = await stopped(session, 2);
            return { options, stopped: !!stop, reason: stop?.body.reason };
        });
        await test('dataBreakpoint', async use => {
            const session = use(await start('dataBreakpoint', [bp(L.DATA)]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            const frame = await top(session, stop.body.threadId);
            const scopes = await session.customRequest('scopes', { frameId: frame.id });
            const locals = await session.customRequest('variables', { variablesReference: scopes.scopes[0].variablesReference });
            const holder = locals.variables.find(v => v.name === 'holder' || v.name.startsWith('holder '));
            const info = holder
                ? await session.customRequest('dataBreakpointInfo', { variablesReference: holder.variablesReference, name: 'Value' }).catch(e => ({ error: e.message }))
                : { error: 'no holder' };
            if (!info?.dataId) return { stopped: true, info };
            const set = await session.customRequest('setDataBreakpoints', { breakpoints: [{ dataId: info.dataId, accessType: 'write' }] }).catch(e => ({ error: e.message }));
            await session.customRequest('continue', { threadId: stop.body.threadId });
            const next = await stopped(session, 2);
            return { stopped: true, info, set, nextReason: next?.body.reason, nextLine: next ? (await top(session, next.body.threadId)).line : undefined };
        });
        await test('setNextStatement', async use => {
            const session = use(await start('setNextStatement', [bp(L.LOOP, { condition: 'i == 3' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            const targets = await session.customRequest('gotoTargets', { source: { path: probe.source }, line: L.RESULT }).catch(e => ({ error: e.message }));
            if (!targets?.targets?.length) return { stopped: true, targets };
            const jumped = await session.customRequest('goto', { threadId: stop.body.threadId, targetId: targets.targets[0].id }).then(() => 'ok', e => `error: ${e.message}`);
            await waitFor(() => events(session, 'stopped').length >= 2, 5000);
            const frame = await top(session, stop.body.threadId);
            return { stopped: true, targets: targets.targets.length, jumped, lineAfter: frame.line, expected: L.RESULT };
        });
        await test('bareDotnet', async use => {
            // An Executable launch profile with "executablePath": "dotnet": the program as a name on PATH, the app's dll as its argument
            const session = use(await start('bareDotnet', [bp(L.LOOP, { condition: 'i == 3' })], { program: 'dotnet', args: [probe.program] }));
            const stop = await stopped(session);
            const out = output(session).split('\n').filter(line => /error|not found|ENOENT/i.test(line)).slice(0, 3);
            return { stopped: !!stop, line: stop ? (await top(session, stop.body.threadId)).line : undefined, out };
        });
        await test('jumpToCursor', async use => {
            // VS Code's Jump to Cursor (Set Next Statement): gotoTargets for the cursor's line, then goto
            const session = use(await start('jumpToCursor', [bp(L.LOOP, { condition: 'i == 3' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            const attempts = {};
            for (const [label, args] of [['nextLine', { source: { path: probe.source }, line: L.LOOP + 1 }], ['nextLineColumn', { source: { path: probe.source }, line: L.LOOP + 1, column: 13 }], ['result', { source: { path: probe.source }, line: L.RESULT, column: 9 }]]) {
                attempts[label] = await session.customRequest('gotoTargets', args).then(r => r.targets?.length ?? 0, e => `error: ${e.message}`);
            }
            const editor = await vscode.window.showTextDocument(sourceUri);
            editor.selection = new vscode.Selection(L.RESULT - 1, 8, L.RESULT - 1, 8);
            const command = await vscode.commands.executeCommand('debug.jumpToCursor').then(() => 'ok', e => `error: ${e.message}`);
            await sleep(2000);
            const frame = await top(session, stop.body.threadId);
            return { stopped: true, attempts, command, lineAfter: frame.line, expected: L.RESULT, gotoSent: of(session).some(m => m.dir === 'to' && m.msg.command === 'goto') };
        });
        await test('runToCursor', async use => {
            const session = use(await start('runToCursor', [bp(L.LOOP, { condition: 'i == 3' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            const editor = await vscode.window.showTextDocument(sourceUri);
            editor.selection = new vscode.Selection(L.END - 1, 4, L.END - 1, 4);
            await vscode.commands.executeCommand('editor.debug.action.runToCursor');
            const next = await stopped(session, 2, 20000);
            return { stopped: true, nextReason: next?.body.reason, line: next ? (await top(session, next.body.threadId)).line : undefined, expected: L.END };
        });
        await test('stepInTargets', async use => {
            const session = use(await start('stepInTargets', [bp(L.LOOP, { condition: 'i == 3' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            const frame = await top(session, stop.body.threadId);
            const targets = await session.customRequest('stepInTargets', { frameId: frame.id }).catch(e => ({ error: e.message }));
            return { stopped: true, targets };
        });
        await test('inlineValues', async use => {
            // The driver looks at the editor's inline values while this stop lasts (marker files next to `out`)
            const session = use(await start('inlineValues', [bp(L.LOOP, { condition: 'i == 3' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            await vscode.window.showTextDocument(sourceUri);
            fs.writeFileSync(`${probe.out}.paused`, 'paused');
            await waitFor(() => fs.existsSync(`${probe.out}.looked`), 60000);
            return { stopped: true, looked: fs.existsSync(`${probe.out}.looked`) ? fs.readFileSync(`${probe.out}.looked`, 'utf8') : undefined };
        });
        await test('attach', async use => {
            const child = spawn('dotnet', [probe.program, 'wait'], { cwd: probe.cwd, stdio: 'ignore' });
            try {
                await sleep(2000);
                vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
                vscode.debug.addBreakpoints([bp(L.WAIT)]);
                const before = sessionCount;
                const ok = await vscode.debug.startDebugging(folder, { type: probe.debugType, request: 'attach', name: 'attach', processId: String(child.pid), justMyCode: true });
                await waitFor(() => sessionCount > before, 15000);
                const session = use(current);
                const stop = await stopped(session);
                return { started: ok, stopped: !!stop, line: stop ? (await top(session, stop.body.threadId)).line : undefined, expected: L.WAIT };
            } finally {
                setTimeout(() => child.kill('SIGKILL'), 3000);
            }
        });
        await test('changeWhileDebugging', async use => {
            // Edit and Continue / Hot Reload under F5: the method is changed and saved while stopped, then the program goes on
            const session = use(await start('changeWhileDebugging', [bp(L.LOOP, { condition: 'i == 0' })]));
            const stop = await stopped(session);
            if (!stop) return { stopped: false };
            const original = fs.readFileSync(probe.source, 'utf8');
            const doc = await vscode.workspace.openTextDocument(sourceUri);
            const editor = await vscode.window.showTextDocument(doc);
            const at = doc.getText().indexOf('"before"');
            await editor.edit(edit => edit.replace(new vscode.Range(doc.positionAt(at), doc.positionAt(at + '"before"'.length)), '"after"'));
            await doc.save();
            await sleep(3000);
            vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
            await session.customRequest('continue', { threadId: stop.body.threadId });
            await terminated(session, 30000);
            const printed = output(session).split('\n').filter(line => line.startsWith('RESULT'));
            const notices = output(session).split('\n').filter(line => /hot reload|edit and continue|ENC/i.test(line)).slice(0, 3);
            fs.writeFileSync(probe.source, original);
            return { printed, notices };
        });
        results.done = true;
        save();
    })();
}

module.exports = { activate, deactivate() { } };
