// One step: its `run` and its `expect` checks within the step's budget, on a guarded window; on a failure a screenshot and the
// window's logs; with CAPTURE its image. Returns the result records (summary.mjs) and whether the window hung.
import { join } from 'node:path';
import * as L from '../../lib.mjs';
import { captureStep } from './capture.mjs';
import { firstLine, guard } from './session.mjs';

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
 */
export function makeContext(session, guardState, state, { step, chapter }) {
    const win = guard(session.win, guardState);
    const at = (...parts) => join(session.ws.folder, ...parts);
    return {
        win,
        app: guard(session.app, guardState),
        tree: async () => guard(await session.tree(), guardState),
        ws: session.ws,
        at,
        L,
        state,
        step,
        chapter,
        note: text => console.log(`NOTE  ${step.id}: ${text}`),
        waitFor: async (condition, seconds = 30, interval = 500) => {
            const end = Date.now() + seconds * 1000;
            for (;;) {
                if (guardState.revoked) throw new Error(`step ${step.id} is over`);
                if (await Promise.resolve().then(condition).catch(() => false)) return true;
                if (Date.now() >= end) return false;
                await new Promise(resolve => setTimeout(resolve, interval));
            }
        },
        file: (path, expected, seconds = 30) => L.waitForFileContent(at(path), expected, { seconds }),
    };
}

/**
 * Runs the step; returns { results, failed, hung, seconds }. `budgetScale` multiplies the budget (BUDGET_SCALE), `out` is where
 * failure screenshots and logs go, `captureDir` set: write the step's capture after it passed.
 */
export async function runStep(session, { step, chapter, state, budgetScale = 1, out, captureDir }) {
    const started = Date.now();
    const guardState = { revoked: false, step: step.id };
    const ctx = makeContext(session, guardState, state, { step, chapter });
    const budgetMs = step.budget * budgetScale * 1000;
    const title = step.title;
    const checks = [];
    const work = (async () => {
        if (step.run) await step.run(ctx);
        for (const assertion of step.expect ?? []) {
            const t0 = Date.now();
            let outcome;
            try { outcome = await assertion.check(ctx); } catch (error) { outcome = { ok: false, detail: `threw: ${firstLine(error)}` }; }
            checks.push({ assertion: assertion.id, ok: !!outcome?.ok, detail: outcome?.detail, seconds: (Date.now() - t0) / 1000 });
        }
    })();
    let timer;
    const outcome = await Promise.race([
        work.then(() => ({ done: true }), error => ({ error })),
        new Promise(resolve => { timer = setTimeout(() => resolve({ expired: true }), budgetMs); }),
    ]);
    clearTimeout(timer);
    guardState.revoked = true;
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
    }
    results.push({ step: step.id, assertion: `${step.id}/run`, title, result: runDetail ? 'fail' : 'pass', seconds, ...(runDetail ? { detail: runDetail } : {}) });
    const done = new Map(checks.map(c => [c.assertion, c]));
    for (const assertion of step.expect ?? []) {
        const c = done.get(assertion.id);
        if (!c) { results.push({ step: step.id, assertion: assertion.id, title, result: 'not-run', seconds: 0, detail: runDetail ? 'the step failed before' : 'not reached' }); continue; }
        if (!c.ok) failed = true;
        results.push({ step: step.id, assertion: assertion.id, title, result: c.ok ? 'pass' : 'fail', seconds: c.seconds, ...(c.detail !== undefined && !c.ok ? { detail: String(c.detail) } : {}) });
    }

    if (failed) {
        const name = `fail-${step.id.replace(/[^\w.-]+/g, '-')}`;
        const shot = await session.screenshot(join(out, `${name}.png`));
        const logs = session.copyLogs(join(out, `${name}-logs`));
        const failing = results.find(r => r.result === 'fail');
        if (failing) failing.screenshot = shot ?? '(no screenshot: the window did not answer)';
        console.log(`      screenshot ${shot ?? '(none: the window did not answer)'}${logs ? `, logs ${logs}` : ''}`);
    } else if (captureDir && step.capture) {
        try {
            const file = await captureStep(session.win, step.capture, captureDir);
            console.log(`      capture ${file}`);
        } catch (error) {
            failed = true;
            results.push({ step: step.id, assertion: `${step.id}/capture`, title, result: 'fail', seconds: 0, detail: firstLine(error) });
        }
    }
    return { results, failed, hung, seconds };
}
