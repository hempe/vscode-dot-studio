// The run's result: one line per assertion (PASS/FAIL/SKIP) and summary.json. No Playwright here (chainRunner.test.ts loads it).

const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/** One result ({ step, assertion, title, result: 'pass' | 'fail' | 'not-run' | 'xfail' (a known issue, ctx.knownIssue), seconds, detail }) as its line */
export function resultLine(r) {
    if (r.result === 'pass') return `PASS  ${r.assertion} ${r.title} (${Number(r.seconds ?? 0).toFixed(1)} s)`;
    if (r.result === 'fail') return `FAIL  ${r.assertion} ${r.title}: ${oneLine(r.detail) || 'failed'}`;
    if (r.result === 'xfail') return `XFAIL ${r.assertion} ${r.title}: ${oneLine(r.detail) || 'a known issue'}`;
    return `SKIP  ${r.assertion} ${r.title} (not run: ${oneLine(r.detail) || 'the step failed before'})`;
}

/** The lines, counts, exit code (1 when anything failed) and the object for summary.json. `events`: restarts, resets, restores */
export function summarize(results, { started, ended, events = [] } = {}) {
    const counts = { pass: 0, fail: 0, 'not-run': 0, xfail: 0 };
    for (const r of results) counts[r.result] = (counts[r.result] ?? 0) + 1;
    const exitCode = counts.fail > 0 ? 1 : 0;
    return {
        lines: results.map(resultLine),
        counts,
        exitCode,
        json: {
            seconds: Math.round(((ended ?? 0) - (started ?? 0)) / 1000),
            counts,
            exitCode,
            events,
            results: results.map(r => ({ step: r.step, assertion: r.assertion, title: r.title, result: r.result, seconds: Math.round((r.seconds ?? 0) * 10) / 10, ...(r.detail ? { detail: String(r.detail) } : {}), ...(r.screenshot ? { screenshot: r.screenshot } : {}) })),
        },
    };
}
