/**
 * The scheduled macOS chain run (.github/workflows/macos-chain.yml, scripts/ci/macosChain.js): for the latest release tag it starts a
 * full macOS chain run until one has finished on the tag's commit; a run whose macOS jobs got no runner does not count.
 */
const mac = require('../../../../scripts/ci/macosChain') as {
    MAX_RERUNS: number;
    latestReleaseTag(releases: object[]): string | undefined;
    classify(run: Run): string;
    decide(runs: Run[], options?: { maxReruns?: number }): { action: string; reason: string; run?: Run; jobs?: (Job & { lane: string })[]; missing?: string[] };
    dispatchRequest(tag: string, tagHasChainYml: boolean): { workflow: string; body: { ref: string; inputs: Record<string, string> } };
    summary(input: object): string;
};

interface Job { id: number; name: string; status: string; conclusion: string | null }
interface Run { id: number; run_attempt: number; path: string; event: string; status: string; conclusion: string | null; html_url: string; jobs: Job[] }

let jobId = 100;
const job = (name: string, conclusion: string | null = 'success', status = 'completed'): Job => ({ id: jobId++, name, status, conclusion });
const run = (jobs: Job[], over: Partial<Run> = {}): Run => ({
    id: 1, run_attempt: 1, path: '.github/workflows/chain.yml', event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', html_url: 'https://x/1', jobs, ...over,
});
/** A full macOS run of chain.yml: the start job and two lanes */
const lanes = (start: string | null, a: string | null, b: string | null, prefix = '') => [
    job(`${prefix}Lanes`),
    job(`${prefix}The chain, start (macos-latest)`, start),
    job(`${prefix}The chain, 3-10 (macos-latest)`, a),
    job(`${prefix}The chain, web (macos-latest)`, b),
    job(`${prefix}The chain, summary`),
];

describe('latestReleaseTag', () => {
    it('takes the newest v* release, pre-releases included, drafts left out', () => {
        expect(mac.latestReleaseTag([
            { tag_name: 'v2.0.0', draft: true, created_at: '2026-12-31T00:00:00Z' },
            { tag_name: 'v2.0.0-beta.1', prerelease: true, draft: false, created_at: '2026-12-30T00:00:00Z' },
            { tag_name: 'v1.9.0', draft: false, created_at: '2026-12-28T00:00:00Z' },
            { tag_name: 'nightly', draft: false, created_at: '2026-12-31T00:00:00Z' },
        ])).toBe('v2.0.0-beta.1');
    });

    it('is undefined without a release', () => {
        expect(mac.latestReleaseTag([])).toBeUndefined();
    });
});

describe('decide', () => {
    it('starts a run when the commit has none', () => {
        expect(mac.decide([]).action).toBe('start');
    });

    it('does nothing more once a full macOS run finished, failed lanes included', () => {
        expect(mac.decide([run(lanes('success', 'failure', 'success'))]).action).toBe('none');
    });

    it('counts playwright.yml with checks=chain (jobs prefixed chain-macos /)', () => {
        const r = run(lanes('failure', 'success', 'success', 'chain-macos / '), { path: '.github/workflows/playwright.yml' });
        expect(mac.decide([r]).action).toBe('none');
    });

    it('re-runs only the lanes that did not run (cancelled or skipped), in the same run', () => {
        const r = run(lanes('success', 'cancelled', 'failure').concat(job('The chain, 9 (macos-latest)', 'skipped')), { id: 7 });
        const decision = mac.decide([r]);
        expect(decision).toMatchObject({ action: 'rerun', run: { id: 7 }, missing: ['3-10', '9'] });
        expect(decision.jobs!.map(j => j.lane)).toEqual(['3-10', '9']);
    });

    it('re-runs only the start job when it did not run (the lanes follow it)', () => {
        const decision = mac.decide([run(lanes('cancelled', 'cancelled', 'success'))]);
        expect(decision.action).toBe('rerun');
        expect(decision.jobs!.map(j => j.lane)).toEqual(['start']);
    });

    it('re-runs the newest of several unfinished runs', () => {
        const decision = mac.decide([run(lanes('success', 'cancelled', 'success'), { id: 3 }), run(lanes('success', 'success', 'cancelled'), { id: 9 })]);
        expect(decision).toMatchObject({ action: 'rerun', run: { id: 9 }, missing: ['web'] });
    });

    it('starts a new run when the only one was cancelled before its jobs were planned', () => {
        expect(mac.decide([run([job('Lanes', 'cancelled')], { conclusion: 'cancelled' })]).action).toBe('start');
    });

    it('waits while a macOS chain run is queued or running', () => {
        const running = run(lanes('success', null, null).map(j => j.conclusion ? j : { ...j, status: 'queued' }), { status: 'in_progress', conclusion: null });
        expect(mac.decide([running]).action).toBe('wait');
    });

    it('waits while a re-run of the missing lanes is in progress (latest attempt)', () => {
        const rerunning = run(lanes('success', null, 'success').map(j => j.conclusion ? j : { ...j, status: 'in_progress' }),
            { run_attempt: 2, status: 'in_progress', conclusion: null });
        expect(mac.decide([rerunning])).toMatchObject({ action: 'wait', reason: expect.stringContaining('re-run') });
    });

    it('is finished once the re-runs gave every lane a result', () => {
        expect(mac.decide([run(lanes('success', 'failure', 'success'), { run_attempt: 3 })]).action).toBe('none');
    });

    it('waits for a run whose plan job has not named a system yet', () => {
        expect(mac.decide([run([job('Lanes', null, 'in_progress')], { status: 'in_progress', conclusion: null })]).action).toBe('wait');
        expect(mac.decide([run([], { status: 'queued', conclusion: null })]).action).toBe('wait');
        const pw = run([job('list'), job('macos', 'skipped'), job('linux', 'skipped'), job('chain-macos / Lanes', null, 'in_progress')],
            { path: '.github/workflows/playwright.yml', status: 'in_progress', conclusion: null });
        expect(mac.decide([pw]).action).toBe('wait');
    });

    it('a finished run wins over a running one', () => {
        const running = run([job('Lanes', null, 'in_progress')], { id: 2, status: 'in_progress', conclusion: null });
        expect(mac.decide([running, run(lanes('success', 'success', 'success'))])).toMatchObject({ action: 'none', run: { id: 1 } });
    });

    it('ignores runs that are not a full macOS chain run', () => {
        const linux = run([job('Lanes'), job('The chain, start (ubuntu-latest)', null, 'in_progress')], { status: 'in_progress', conclusion: null });
        const push = run(lanes('success', 'success', 'success'), { event: 'push' });
        const chapters = run([job('chain-macos / Lanes'), job('chain-macos / The chain, chapters (macos-latest)')], { path: '.github/workflows/playwright.yml' });
        const runningChapters = run([job('Lanes'), job('The chain, chapters (macos-latest)', null, 'in_progress')], { status: 'in_progress', conclusion: null });
        const checks = run([job('list'), job('macos / checks 1', null, 'in_progress')], { path: '.github/workflows/playwright.yml', status: 'in_progress', conclusion: null });
        const ci = run(lanes('success', 'success', 'success'), { path: '.github/workflows/ci.yml' });
        expect(mac.decide([linux, push, chapters, runningChapters, checks, ci]).action).toBe('start');
    });

    it('gives up after MAX_RERUNS re-run rounds and names the lanes still missing', () => {
        const r = (attempt: number) => run(lanes('success', 'cancelled', 'success'), { run_attempt: attempt });
        expect(mac.decide([r(mac.MAX_RERUNS)]).action).toBe('rerun');
        expect(mac.decide([r(mac.MAX_RERUNS + 1)])).toMatchObject({ action: 'give-up', missing: ['3-10'] });
    });
});

describe('dispatchRequest and summary', () => {
    it('uses chain.yml when the tag has it, else playwright.yml with checks=chain', () => {
        expect(mac.dispatchRequest('v2.0.0', true)).toEqual({ workflow: 'chain.yml', body: { ref: 'v2.0.0', inputs: { os: 'macos-latest' } } });
        expect(mac.dispatchRequest('v1.0.0', false)).toEqual({ workflow: 'playwright.yml', body: { ref: 'v1.0.0', inputs: { os: 'macos-latest', checks: 'chain' } } });
    });

    it('names the tag, what it found, the lanes still missing and what it did', () => {
        const runs = [run(lanes('success', 'cancelled', 'success'), { id: 42, run_attempt: 2, html_url: 'https://x/42' })];
        const decision = mac.decide(runs);
        const text = mac.summary({ tag: 'v2.0.0', sha: 'abcdef1234567890', runs, decision, did: { rerun: decision.jobs } });
        expect(text).toContain('`v2.0.0` (abcdef123456)');
        expect(text).toContain('[42](https://x/42) attempt 2, unfinished');
        expect(text).toContain('Decision: rerun');
        expect(text).toContain('Lanes still missing: 3-10');
        expect(text).toContain('Did: re-ran 3-10 in run 42');
        const started = mac.summary({ tag: 'v2.0.0', sha: 'abc', runs: [], decision: mac.decide([]), did: { started: mac.dispatchRequest('v2.0.0', true) } });
        expect(started).toContain('Did: started chain.yml on `v2.0.0` with os=macos-latest');
        expect(mac.summary({ tag: 'v2.0.0', sha: 'abc', runs, decision, did: { rerun: decision.jobs }, dryRun: true })).toContain('Did: nothing (dry run; would re-run 3-10 in run 42)');
        expect(mac.summary({ tag: 'v2.0.0', sha: 'abc', runs: [], decision: { action: 'wait', reason: 'r' } })).toContain('Did: nothing');
    });
});
