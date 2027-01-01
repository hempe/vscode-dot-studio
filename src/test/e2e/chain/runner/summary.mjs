// The run's result: one line per assertion (PASS/FAIL/SKIP) and summary.json. No Playwright here (chainRunner.test.ts loads it).

const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/** One result ({ step, assertion, title, result: 'pass' | 'fail' | 'not-run' | 'xfail' (a known issue, ctx.knownIssue), seconds, detail }) as its line */
export function resultLine(r) {
    if (r.result === 'pass') return `PASS  ${r.assertion} ${r.title} (${Number(r.seconds ?? 0).toFixed(1)} s)`;
    if (r.result === 'fail') return `FAIL  ${r.assertion} ${r.title}: ${oneLine(r.detail) || 'failed'}`;
    if (r.result === 'xfail') return `XFAIL ${r.assertion} ${r.title}: ${oneLine(r.detail) || 'a known issue'}`;
    return `SKIP  ${r.assertion} ${r.title} (not run: ${oneLine(r.detail) || 'the step failed before'})`;
}

/**
 * A step's `knownIssue` ({ on: systems, issue, why }: the step fails there for a product or upstream bug with an open GitHub issue, e.g.
 * F5 under the Open VSX debugger on macOS, #192): on those systems its failures, and what did not run because the step failed, are
 * XFAIL "#<issue> <why>: <detail>"; passes stay passes. `when` (optional, a function): only where it also says true, e.g. only with a
 * source-built .NET SDK (lib/sdk.mjs, #132). Elsewhere, and without one, the results as they are
 */
export function withKnownIssue(results, knownIssue, system) {
    if (!knownIssue || !knownIssue.on.includes(system)) return results;
    if (knownIssue.when && !knownIssue.when()) return results;
    const tag = `#${knownIssue.issue} ${knownIssue.why}`;
    return results.map(r => r.result === 'fail' || (r.result === 'not-run' && /^the step failed before|^not reached/.test(String(r.detail ?? '')))
        ? { ...r, result: 'xfail', detail: `${tag}: ${r.detail ?? 'failed'}` }
        : r);
}

/**
 * The lines, counts, exit code and the object for summary.json. `events`: restarts, resets, restores. Exit code 1 when anything failed,
 * and when nothing ran (no assertion passed, failed or showed its known issue: no chapter selected, or every step not run here): a
 * run of nothing is no pass (`nothingRan`)
 */
export function summarize(results, { started, ended, events = [] } = {}) {
    const counts = { pass: 0, fail: 0, 'not-run': 0, xfail: 0 };
    for (const r of results) counts[r.result] = (counts[r.result] ?? 0) + 1;
    const nothingRan = counts.pass + counts.fail + counts.xfail === 0;
    const exitCode = counts.fail > 0 || nothingRan ? 1 : 0;
    return {
        lines: results.map(resultLine),
        counts,
        exitCode,
        json: {
            seconds: Math.round(((ended ?? 0) - (started ?? 0)) / 1000),
            counts,
            exitCode,
            nothingRan,
            events,
            results: results.map(r => ({ step: r.step, assertion: r.assertion, title: r.title, result: r.result, seconds: Math.round((r.seconds ?? 0) * 10) / 10, ...(r.detail ? { detail: String(r.detail) } : {}), ...(r.screenshot ? { screenshot: r.screenshot } : {}) })),
        },
    };
}
