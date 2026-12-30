// The scheduled macOS chain run (.github/workflows/macos-chain.yml). GitHub's macOS runners are scarce: a full macOS run of the chain
// often gets no runner for some of its lanes, and we started those again by hand. This script does that for the latest release tag
// (`v*`, pre-releases included), a few times a day, until one full macOS chain run on the tag's commit has finished.
//
//   node scripts/ci/macosChain.js        (GITHUB_TOKEN, GITHUB_REPOSITORY; GITHUB_STEP_SUMMARY for the job summary; DRY_RUN=1: start nothing)
//
// The rule (decide(), unit-tested in src/test/unit/build/macosChain.test.ts):
// - A run that counts is one started by hand (workflow_dispatch) of chain.yml (os=macos-latest) or of playwright.yml (checks=chain,
//   os=macos-latest) on the tag's commit. Pull requests and pushes run the chain on Linux and Windows only.
// - Its macOS chain jobs are "The chain, start (macos-latest)" and "The chain, <lane> (macos-latest)" (playwright.yml prefixes
//   them with "chain-macos / "). A full run has the start job; a run with `chapters` has a single "chapters" job and no start job.
// - Everything is judged on the run's latest attempt (the jobs list with filter=latest).
// - Finished: the run is completed, has the macOS start job, and every macOS chain job ended in success or failure. Then nothing more.
// - Still running or queued (a new run, or a re-run of some of its jobs): a run not completed that shows macOS chain jobs, or that shows
//   no job of any system yet (its plan job is still running: it may be a macOS one). Then nothing is started.
// - A completed full run with lanes cancelled or skipped (most often no runner took them: no runner, no steps): those jobs are re-run
//   in the same run (POST /actions/jobs/{id}/rerun); lanes that ended in success or failure stay. When the start job itself did not
//   run, only it is re-run: the lanes depend on it, so GitHub re-runs them with it.
// - A new full run is started only when the commit has no full macOS run at all.
// - After MAX_RERUNS re-run rounds (the run's attempt number - 1) it gives up and the summary lists the lanes still missing.
'use strict';

const MAX_RERUNS = 10;
const CHAIN_FILES = ['.github/workflows/chain.yml', '.github/workflows/playwright.yml'];
const MAC_CHAIN_JOB = /^(?:chain-macos \/ )?The chain, (.+) \(macos-latest\)$/;
// A job that names a system: the chain's lanes, the playwright.yml calls (linux / ..., chain-windows / ...) and the kept checks
const ANY_SYSTEM_JOB = /\((?:ubuntu|windows|macos)-latest\)|^(?:chain-)?(?:linux|windows|macos)(?: \/|$)/;

/** The newest release (drafts left out, pre-releases in) whose tag starts with `v`; the releases API lists the newest first */
function latestReleaseTag(releases) {
    const release = releases
        .filter(r => !r.draft && typeof r.tag_name === 'string' && r.tag_name.startsWith('v'))
        .sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0))[0];
    return release ? release.tag_name : undefined;
}

/** The run's macOS chain jobs, each with its lane ("start", "3-10", "chapters", ...) */
function macChainJobs(run) {
    return (run.jobs || []).flatMap(job => {
        const match = MAC_CHAIN_JOB.exec(job.name);
        return match ? [{ ...job, lane: match[1] }] : [];
    });
}

/** What a run of a chain workflow on the tag's commit is for this rule: 'finished', 'unfinished' (ended without finishing),
 *  'active' (may still become a finished one) or 'other' (not a full macOS chain run) */
function classify(run) {
    if (run.event !== 'workflow_dispatch' || !CHAIN_FILES.includes(run.path)) return 'other';
    const jobs = macChainJobs(run);
    if (run.status !== 'completed') {
        if (jobs.length > 0) return jobs.some(job => job.lane === 'chapters') ? 'other' : 'active';
        // playwright.yml's macOS chain call before its lanes are planned ("chain-macos / Lanes")
        if ((run.jobs || []).some(job => job.name.startsWith('chain-macos /'))) return 'active';
        // no system named yet: the plan job is still deciding; it may be a macOS run
        return (run.jobs || []).some(job => ANY_SYSTEM_JOB.test(job.name)) ? 'other' : 'active';
    }
    if (!jobs.some(job => job.lane === 'start')) return 'other';
    return jobs.every(job => job.conclusion === 'success' || job.conclusion === 'failure') ? 'finished' : 'unfinished';
}

/** The macOS chain jobs of a completed run that did not end in success or failure (cancelled, skipped: most often no runner) */
function missingJobs(run) {
    return macChainJobs(run).filter(job => job.conclusion !== 'success' && job.conclusion !== 'failure');
}

/** The jobs to re-run: the start job alone when it did not run (the lanes need it and are re-run with it), else the missing lanes */
function jobsToRerun(run) {
    const missing = missingJobs(run);
    const start = missing.find(job => job.lane === 'start');
    return start ? [start] : missing;
}

/**
 * Given the runs of the chain workflows on the tag's commit (each with the jobs of its latest attempt), what to do.
 * @returns {{ action: 'none'|'wait'|'rerun'|'start'|'give-up', reason: string, run?: object, jobs?: object[], missing?: string[] }}
 */
function decide(runs, { maxReruns = MAX_RERUNS } = {}) {
    const classified = runs.map(run => ({ run, kind: classify(run) }));
    const finished = classified.find(c => c.kind === 'finished');
    if (finished) return { action: 'none', reason: 'a full macOS chain run has finished', run: finished.run };
    const active = classified.find(c => c.kind === 'active');
    if (active) {
        const rerun = (active.run.run_attempt || 1) > 1;
        return { action: 'wait', reason: rerun ? 'a re-run of a macOS chain run is queued or running' : 'a macOS chain run is queued or running', run: active.run };
    }
    // the newest full run that ended with lanes that did not run
    const unfinished = classified.filter(c => c.kind === 'unfinished').map(c => c.run).sort((a, b) => b.id - a.id)[0];
    if (!unfinished) return { action: 'start', reason: 'no full macOS chain run on the commit yet' };
    const missing = missingJobs(unfinished).map(job => job.lane);
    const rounds = (unfinished.run_attempt || 1) - 1;
    if (rounds >= maxReruns) {
        return { action: 'give-up', reason: `${rounds} re-run rounds and still lanes without a run; re-run them by hand`, run: unfinished, missing };
    }
    return { action: 'rerun', reason: `lanes that did not run: ${missing.join(', ')}`, run: unfinished, jobs: jobsToRerun(unfinished), missing };
}

/** How to start the run: chain.yml when the tag has it (by hand it needs to be on the default branch too), else playwright.yml */
function dispatchRequest(tag, tagHasChainYml) {
    return tagHasChainYml
        ? { workflow: 'chain.yml', body: { ref: tag, inputs: { os: 'macos-latest' } } }
        : { workflow: 'playwright.yml', body: { ref: tag, inputs: { os: 'macos-latest', checks: 'chain' } } };
}

/** The job summary (Markdown). `did`: { started: request } | { rerun: jobs } | undefined; `dryRun`: nothing was done */
function summary({ tag, sha, runs, decision, did, dryRun }) {
    const lines = [`### Scheduled macOS chain run`, '', `- Tag: \`${tag}\` (${sha ? sha.slice(0, 12) : 'no commit'})`];
    const relevant = (runs || []).map(run => ({ run, kind: classify(run) })).filter(c => c.kind !== 'other');
    lines.push(`- Found: ${relevant.length === 0 ? 'no macOS chain run on that commit'
        : relevant.map(c => `[${c.run.id}](${c.run.html_url}) attempt ${c.run.run_attempt || 1}, ${c.kind}`).join('; ')}`);
    lines.push(`- Decision: ${decision.action}: ${decision.reason}`);
    if (decision.missing && decision.missing.length) lines.push(`- Lanes still missing: ${decision.missing.join(', ')}`);
    // [past, base form] of what was done
    const what = did && did.started ? ['started', 'start'].map(verb => `${verb} ${did.started.workflow} on \`${tag}\` with ${Object.entries(did.started.body.inputs).map(([k, v]) => `${k}=${v}`).join(', ')}`)
        : did && did.rerun ? ['re-ran', 're-run'].map(verb => `${verb} ${did.rerun.map(job => job.lane).join(', ')} in run ${decision.run.id}`) : undefined;
    lines.push(!what ? '- Did: nothing' : dryRun ? `- Did: nothing (dry run; would ${what[1]})` : `- Did: ${what[0]}`);
    return lines.join('\n') + '\n';
}

async function main() {
    const token = process.env.GITHUB_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY;
    if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are needed');
    const api = async (path, { allow404, ...init } = {}) => {
        const response = await fetch(`https://api.github.com/repos/${repo}${path}`, {
            ...init,
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {}) },
        });
        if (allow404 && response.status === 404) return undefined;
        if (!response.ok) throw new Error(`${init.method || 'GET'} ${path}: ${response.status} ${await response.text()}`);
        return response.status === 204 ? undefined : response.json();
    };
    const write = text => {
        process.stdout.write(text);
        if (process.env.GITHUB_STEP_SUMMARY) require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    };

    const tag = latestReleaseTag(await api('/releases?per_page=30'));
    if (!tag) {
        write('### Scheduled macOS chain run\n\nNo release tag `v*`: nothing to do.\n');
        return;
    }
    const sha = (await api(`/commits/${encodeURIComponent(tag)}`)).sha;
    const runs = [];
    for (const file of CHAIN_FILES.map(p => p.split('/').pop())) {
        const list = await api(`/actions/workflows/${file}/runs?head_sha=${sha}&event=workflow_dispatch&per_page=100`, { allow404: true });
        for (const run of (list && list.workflow_runs) || []) {
            const jobs = await api(`/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
            runs.push({ ...run, jobs: jobs.jobs });
        }
    }
    const decision = decide(runs);
    const dryRun = process.env.DRY_RUN === '1';
    let did;
    if (decision.action === 'start') {
        const tagHasChainYml = (await api(`/contents/.github/workflows/chain.yml?ref=${encodeURIComponent(tag)}`, { allow404: true })) !== undefined;
        did = { started: dispatchRequest(tag, tagHasChainYml) };
        if (!dryRun) await api(`/actions/workflows/${did.started.workflow}/dispatches`, { method: 'POST', body: JSON.stringify(did.started.body) });
    } else if (decision.action === 'rerun') {
        did = { rerun: [] };
        for (const job of decision.jobs) {
            if (!dryRun) {
                try {
                    await api(`/actions/jobs/${job.id}/rerun`, { method: 'POST' });
                } catch (error) {
                    // GitHub may refuse a second job while the run is re-running the first: the next round takes the rest
                    write(`Re-run of ${job.lane} refused: ${error.message}\n`);
                    if (did.rerun.length === 0) throw error;
                    break;
                }
            }
            did.rerun.push(job);
        }
    }
    write(summary({ tag, sha, runs, decision, did, dryRun }));
}

module.exports = { MAX_RERUNS, latestReleaseTag, macChainJobs, classify, missingJobs, jobsToRerun, decide, dispatchRequest, summary };

if (require.main === module) {
    main().catch(error => {
        console.error(error.message || error);
        process.exit(1);
    });
}
