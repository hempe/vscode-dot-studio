// One step: its `run`, its `expect` checks and, for a step with `capture`, its pose (<step>/pose) within the step's budget, on a guarded
// window; on a failure a screenshot and the window's logs; with CAPTURE=compare or 1 its image (captures.mjs). Returns the result
// records (summary.mjs) and whether the window hung.
import { join } from 'node:path';
import * as L from '../../lib.mjs';
import { checkPose, pose } from './capture.mjs';
import { firstLine, guard } from './session.mjs';
import { callSite, timedLib, timing } from './timing.mjs';
import { addKnownIssue, addNotApplicable, addRecord, earlyRecord, recordOf, undeclaredRecords } from './records.mjs';
import { systemOf } from './needs.mjs';
import { withKnownIssue } from './summary.mjs';
import { HUNG_GRACE_MS, poll } from './poll.mjs';

/**
 * The context a step's `run` and `check` get:
 *   win, app        the window and the Electron app (guarded: refused once the step is over)
 *   tree()          the Solution Explorer's frame (guarded)
 *   ws, at(...p)    the workspace ({ work, folder }) and a path in it
 *   L               lib.mjs (rowByName, expandPath, contextMenu, runCommand, modal, waitForFileContent...)
 *   waitFor(fn, s)  polls fn until it is truthy, at most s seconds (true/false)
 *   file(path, expected, s)  waitForFileContent of a path in the workspace ({ ok, text }): never read a written file once
 *   note(text)      a NOTE line in the output
 *   state           an object the chapter's steps share (a feed's URL, a value read in one step and checked in another)
 *   pose(options)   arranges a capture's view by locators: { pointer: 'away', hover, menu: { row, path }, panel: 'closed', sidebarWidth }
 *   hold(s)         a pause for the viewer of a GIF or the tour video (a result to read): its full time while one is recorded, nothing
 *                   otherwise
 *   cue(name)       marks this moment of the tour video's clip (tour-video.mjs `to`: the clip ends there); nothing otherwise
 *   pause(ms, why)  a deliberate pause (nothing to wait for), measured as such; never followed by a single assertion
 *   phase(kind, fn) a part of the step measured as reload, csharp, dotnet or launch (runner/timing.mjs)
 *   record(slug, ok, detail)  an assertion recorded from inside `run` (`<step>/<slug>`, declared with steps-lib.mjs recorded([...]));
 *                   recorded again (a loop), it passes only when every record passed
 *   notApplicable(slug, reason)  the slug does not apply in this run (the old check asserted it only under a condition that does not
 *                   hold here): NOT RUN with "n/a: <reason>", which chain:status counts like an `only` step's not-run, never a pass
 *   knownIssue(slug, issue, why)  the slug fails here for a product bug with an open GitHub issue (call it only on the systems it
 *                   concerns): a failed record is XFAIL "#<issue> <why>" (the run stays green; chain:status needs a real pass
 *                   elsewhere), a passed one stays a pass ("known issue #N did not show")
 *   recorded(slug)  what was recorded for the slug: { ok, detail } (recorded()'s checks read it)
 * While a GIF or a clip of the tour video is recorded, a waitFor or file wait longer than 4 s is cut out of it (but its last 0.2 s).
 */
export function makeContext(session, guardState, state, { step, chapter, captures, video, records = new Map(), out }) {
    const recorder = () => captures?.recorder ?? video?.recorder;
    const win = guard(session.win, guardState);
    const at = (...parts) => join(session.ws.folder, ...parts);
    /** a wait noted for the dead-time cut of the GIF being recorded */
    const timed = async promise => {
        const active = recorder();
        const start = active?.active ? active.now() : undefined;
        try { return await promise; } finally { if (start !== undefined) active.wait(start, active.now()); }
    };
    const ctx = {
        win,
        app: guard(session.app, guardState),
        tree: async () => guard(await timing.phase('poll', () => session.tree(), { what: 'openSolutionExplorer' }), guardState),
        ws: session.ws,
        at,
        L: timedLib(L),
        state,
        step,
        chapter,
        note: text => console.log(`NOTE  ${step.id}: ${text}`),
        waitFor: (condition, seconds = 30, interval = 500) => {
            // the call site, taken now (the stack inside the poll is another)
            const here = new Error();
            return timed(timing.phase('poll', () => poll(condition, seconds, interval, {
                stopped: () => guardState.revoked,
                stopMessage: `step ${step.id} is over`,
                onHung: s => console.log(`      ctx.waitFor: its condition did not answer within ${s} s and ${HUNG_GRACE_MS / 1000} s more; counted as no (${callSite(here.stack).caller})`),
            }), { timeout: seconds * 1000, what: 'ctx.waitFor' }));
        },
        file: (path, expected, seconds = 30) => timed(timing.phase('poll', () => L.waitForFileContent(at(path), expected, { seconds }), { timeout: seconds * 1000, what: 'ctx.file' }, r => !!r?.ok)),
        /** a deliberate pause (nothing to wait for), with why: measured and listed by its call site (raw waitForTimeout in chain
         *  code is held at its baseline, chainWaits.test.ts) */
        pause: (ms, why) => timing.phase('pause', () => new Promise(resolve => setTimeout(resolve, ms)), { ms, what: why }),
        /** a part of the step measured as `kind` (runner/timing.mjs: reload, csharp, dotnet, launch) */
        phase: (kind, fn, detail) => timing.phase(kind, fn, detail),
        pose: options => pose(ctx, options),
        hold: async seconds => { await recorder()?.hold(seconds); },
        cue: name => { video?.cue(name); },
        record: (slug, ok, detail) => { addRecord(records, slug, ok, detail); },
        notApplicable: (slug, reason) => { addNotApplicable(records, slug, reason); },
        knownIssue: (slug, issue, why) => { addKnownIssue(records, slug, issue, why); },
        recorded: slug => recordOf(records, slug),
        /** where failure screenshots and logs go (undefined in a context without one) */
        out,
        /** whether an assertion recorded so far failed (a VS Code of the step's own keeps its screenshot and logs then) */
        failing: () => [...records.values()].some(r => r.ok === false),
    };
    return ctx;
}

/**
 * Runs the step; returns { results, failed, hung, seconds }. `budgetScale` multiplies the budget (BUDGET_SCALE), `out` is where
 * failure screenshots and logs go, `captures` (capture.mjs Captures): the pose of a step with `capture` in every mode, its image and
 * GIF recording with CAPTURE=compare or 1, after the step passed.
 */
export async function runStep(session, { step, chapter, state, budgetScale = 1, out, captures, video }) {
    const started = Date.now();
    timing.stepStart(step.id, chapter.id);
    const guardState = { revoked: false, step: step.id };
    const records = new Map();
    const ctx = makeContext(session, guardState, state, { step, chapter, captures, video, records, out });
    let recordingError;
    if (step.capture) await captures?.beforeStep(session, step).catch(error => { recordingError = error; });
    // the tour video's clip of this step (VIDEO=1, runner/video.mjs): started before the step's budget runs
    await video?.beforeStep(session, step).catch(error => { recordingError = error; });
    const budgetMs = step.budget * budgetScale * 1000;
    const title = step.title;
    const checks = [];
    const work = (async () => {
        if (step.run) await step.run(ctx);
        for (const assertion of step.expect ?? []) {
            const t0 = Date.now();
            let outcome;
            try { outcome = await assertion.check(ctx); } catch (error) { outcome = { ok: false, detail: `threw: ${firstLine(error)}` }; }
            checks.push({ assertion: assertion.id, ok: !!outcome?.ok, detail: outcome?.detail, seconds: (Date.now() - t0) / 1000, ...(outcome?.notApplicable ? { notApplicable: true } : {}), ...(outcome?.knownIssue ? { knownIssue: outcome.knownIssue } : {}) });
        }
        // the pose last: the image shows what the step's assertions proved, and nothing it does not name
        if (step.capture && checks.every(c => c.ok)) {
            const t0 = Date.now();
            let outcome;
            try { outcome = await checkPose(ctx.win, step.capture, ctx, captures?.mode ?? 'off'); } catch (error) { outcome = { ok: false, detail: `threw: ${firstLine(error)}` }; }
            checks.push({ assertion: `${step.id}/pose`, ok: outcome.ok, detail: outcome.detail, seconds: (Date.now() - t0) / 1000 });
        }
    })();
    let timer;
    const outcome = await Promise.race([
        work.then(() => ({ done: true }), error => ({ error })),
        new Promise(resolve => { timer = setTimeout(() => resolve({ expired: true }), budgetMs); }),
    ]);
    clearTimeout(timer);
    guardState.revoked = true;
    timing.stepEnd(outcome.expired ? 'budget' : outcome.error ? 'threw' : 'done');
    work.catch(() => {}); // a step past its budget fails later on the revoked window: not an unhandled rejection
    const seconds = (Date.now() - started) / 1000;

    const results = [];
    let failed = false;
    let hung = false;
    let runDetail;
    if (outcome.expired) {
        failed = true;
        runDetail = `budget of ${Math.round(budgetMs / 1000)} s used up`;
        if (!await session.responsive(10000)) { hung = true; runDetail += '; the window does not answer (restart)'; }
    } else if (outcome.error) {
        failed = true;
        runDetail = firstLine(outcome.error);
        // where it threw: Playwright's call log (what it waited for) and the step code's own frames; the summary keeps the first line
        const where = String(outcome.error?.stack ?? '').split('\n').slice(1)
            .concat(String(outcome.error?.message ?? '').split('\n').slice(1))
            .map(line => line.trim()).filter(line => /waiting for|locator resolved|intercepts pointer|not visible|not stable|[/\\](chain|lib)[/\\]/.test(line) && !/node_modules/.test(line));
        for (const line of [...new Set(where)].slice(0, 6)) console.log(`      ${line}`);
    }
    results.push({ step: step.id, assertion: `${step.id}/run`, title, result: runDetail ? 'fail' : 'pass', seconds, ...(runDetail ? { detail: runDetail } : {}) });
    const done = new Map(checks.map(c => [c.assertion, c]));
    for (const assertion of [...step.expect ?? [], ...(step.capture ? [{ id: `${step.id}/pose` }] : [])]) {
        let c = done.get(assertion.id);
        // a recorded assertion the run recorded before it failed or ran out of its budget: its own result, not "not run"
        c ??= earlyRecord(records, step, assertion);
        if (!c) { results.push({ step: step.id, assertion: assertion.id, title, result: 'not-run', seconds: 0, detail: runDetail ? 'the step failed before' : 'not reached' }); continue; }
        if (c.notApplicable) { results.push({ step: step.id, assertion: assertion.id, title, result: 'not-run', seconds: c.seconds ?? 0, detail: `n/a: ${c.detail}` }); continue; }
        if (c.knownIssue) { results.push({ step: step.id, assertion: assertion.id, title, result: 'xfail', seconds: c.seconds ?? 0, detail: c.detail }); continue; }
        if (!c.ok) failed = true;
        results.push({ step: step.id, assertion: assertion.id, title, result: c.ok ? 'pass' : 'fail', seconds: c.seconds, ...(c.detail !== undefined && !c.ok ? { detail: String(c.detail) } : {}) });
    }

    // a step that fails on some systems for a known issue (step.knownIssue): XFAIL there, the runner still resets after it
    results.splice(0, results.length, ...withKnownIssue(results, step.knownIssue, systemOf()));

    // a record of a slug the step does not declare (a typo, or recorded() not updated): fails, so that no result goes unseen
    const undeclared = undeclaredRecords(records, step);
    if (undeclared.length) { failed = true; results.push(...undeclared); }

    if (recordingError) {
        failed = true;
        results.push({ step: step.id, assertion: `${step.id}/capture`, title, result: 'fail', seconds: 0, detail: `the recording did not start: ${firstLine(recordingError)}` });
    }
    if (failed) {
        await captures?.failed(step).catch(() => {});
        await video?.failed(step).catch(() => {});
        const name = `fail-${step.id.replace(/[^\w.-]+/g, '-')}`;
        const shot = await session.screenshot(join(out, `${name}.png`));
        const logs = session.copyLogs(join(out, `${name}-logs`));
        const failing = results.find(r => r.result === 'fail');
        if (failing) failing.screenshot = shot ?? '(no screenshot: the window did not answer)';
        console.log(`      screenshot ${shot ?? '(none: the window did not answer)'}${logs ? `, logs ${logs}` : ''}`);
    } else {
        try {
            const clip = await video?.afterStep(step);
            if (clip) console.log(`      video ${clip.step}: ${clip.seconds} s kept of ${clip.recorded} s recorded${clip.cuts ? ` (${clip.cuts} wait(s) cut)` : ''} (${clip.file})`);
        } catch (error) {
            failed = true;
            results.push({ step: step.id, assertion: `${step.id}/capture`, title, result: 'fail', seconds: 0, detail: `the tour video's clip: ${firstLine(error)}` });
        }
    }
    if (!failed && captures?.on) {
        // a context of its own: the step's is revoked now that its budget is over
        const after = makeContext(session, { revoked: false, step: step.id }, state, { step, chapter, captures });
        try {
            for (const entry of await captures.afterStep(session, step, after)) console.log(`      capture ${entry.status} ${entry.file}: ${entry.detail} (${entry.written})`);
        } catch (error) {
            failed = true;
            await captures.failed(step).catch(() => {});
            results.push({ step: step.id, assertion: `${step.id}/capture`, title, result: 'fail', seconds: 0, detail: firstLine(error) });
        }
    }
    return { results, failed, hung, seconds };
}
