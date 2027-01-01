// The assertions a step records from inside its `run` (ctx.record, declared with steps-lib.mjs recorded()): a check moved into the chain
// nearly as it was. Pure (chainRunner.test.ts loads it).

/** One record of `slug` (ctx.record): every record of a slug must pass; the details of the failed ones (or of all while all passed) kept */
export function addRecord(records, slug, ok, detail) {
    const r = records.get(slug) ?? { ok: true, details: [], count: 0 };
    const text = detail === undefined ? undefined : String(detail);
    if (!ok && r.ok) r.details = [];
    if (!ok || r.ok) { if (text) r.details.push(text); }
    r.ok = r.ok && !!ok;
    r.count++;
    records.set(slug, r);
}

/**
 * `slug` does not apply in this run (ctx.notApplicable): the old check asserted it only under a condition that does not hold here (the
 * certificate already trusted, no #114 lock, another debugger). The result is NOT RUN with "n/a: <reason>", never a pass; a real record of
 * the same slug (another round of a loop) wins.
 */
export function addNotApplicable(records, slug, reason) {
    const r = records.get(slug) ?? { ok: true, details: [], count: 0 };
    r.notApplicable = [...(r.notApplicable ?? []), String(reason ?? 'does not apply')];
    records.set(slug, r);
}

/**
 * `slug` fails here for a product bug with an open issue (ctx.knownIssue, called before or after its ctx.record, on the systems it
 * concerns): when its record fails the result is XFAIL "#<issue> <why>: <detail>" (not passed, not failed, the run stays green); when
 * it passes it stays a pass, noted, so a fixed bug shows.
 */
export function addKnownIssue(records, slug, issue, why) {
    const r = records.get(slug) ?? { ok: true, details: [], count: 0 };
    // a GitHub issue of ours (a number), or a gap of a tool under us with no issue here (`host: <gap>`, vscode-roslyn-host's)
    r.known = { issue: /^\d+$/.test(String(issue)) ? Number(issue) : String(issue), why: String(why ?? '') };
    records.set(slug, r);
}

/**
 * What was recorded for `slug`: { ok, detail } (recorded()'s checks read it; `notApplicable` when only ctx.notApplicable was,
 * `knownIssue` when a failure is a known issue's), or a failure when the run never recorded it
 */
export function recordOf(records, slug) {
    const r = records.get(slug);
    if (!r || (!r.count && !r.notApplicable?.length)) return { ok: false, detail: `not recorded: the step's run never called ctx.record('${slug}', ...)` };
    if (!r.count) return { ok: true, notApplicable: true, detail: r.notApplicable.join('; ') };
    const detail = r.details.join('; ') || undefined;
    const tag = typeof r.known?.issue === 'number' ? `#${r.known.issue}` : r.known?.issue;
    if (r.known && !r.ok) return { ok: true, knownIssue: r.known.issue, detail: `${tag} ${r.known.why}${detail ? `: ${detail}` : ''}` };
    if (r.known) return { ok: true, detail: `${detail ? `${detail} ` : ''}(known issue ${tag} did not show)` };
    return { ok: r.ok, detail };
}

const slugOf = (step, id) => String(id).slice(String(step.id).length + 1);

/** A recorded assertion's result from what `run` recorded before it threw or ran out of its budget ({ ok, detail, seconds }), else undefined */
export function earlyRecord(records, step, assertion) {
    if (!assertion.recorded) return undefined;
    const slug = slugOf(step, assertion.id);
    return records.has(slug) ? { ...recordOf(records, slug), seconds: 0 } : undefined;
}

/** Failed results for slugs recorded that the step does not declare in recorded([...]) (a typo, or a new check() not declared) */
export function undeclaredRecords(records, step) {
    const declared = new Set((step.expect ?? []).filter(e => e.recorded).map(e => slugOf(step, e.id)));
    return [...records].filter(([slug]) => !declared.has(slug)).map(([slug, r]) => ({
        step: step.id, assertion: `${step.id}/${slug}`, title: step.title, result: 'fail', seconds: 0,
        detail: `recorded (${r.ok ? 'passed' : 'failed'}) but not declared: add '${slug}' to the step's recorded([...])`,
    }));
}
