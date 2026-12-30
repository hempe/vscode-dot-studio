/**
 * The scheduled macOS chain run (.github/workflows/macos-chain.yml, scripts/ci/macosChain.js): for the latest release tag it starts a
 * full macOS chain run until one has finished on the tag's commit; a run whose macOS jobs got no runner does not count.
 */
const mac = require('../../../../scripts/ci/macosChain') as {
    MAX_ATTEMPTS: number;
    latestReleaseTag(releases: object[]): string | undefined;
    classify(run: Run): string;
    decide(runs: Run[], options?: { maxAttempts?: number }): { action: string; reason: string; run?: Run };
    dispatchRequest(tag: string, tagHasChainYml: boolean): { workflow: string; body: { ref: string; inputs: Record<string, string> } };
    summary(input: object): string;
};

interface Job { name: string; status: string; conclusion: string | null }
interface Run { id: number; path: string; event: string; status: string; conclusion: string | null; html_url: string; jobs: Job[] }

const job = (name: string, conclusion: string | null = 'success', status = 'completed'): Job => ({ name, status, conclusion });
const run = (jobs: Job[], over: Partial<Run> = {}): Run => ({
    id: 1, path: '.github/workflows/chain.yml', event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', html_url: 'https://x/1', jobs, ...over,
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

    it('starts again when a lane was cancelled or never got a runner', () => {
        expect(mac.decide([run(lanes('success', 'cancelled', 'success'))]).action).toBe('start');
        expect(mac.decide([run(lanes('success', 'skipped', 'success'))]).action).toBe('start');
    });

    it('starts again when the whole run was cancelled before its jobs started', () => {
        expect(mac.decide([run(lanes('cancelled', 'cancelled', 'cancelled'), { conclusion: 'cancelled' })]).action).toBe('start');
    });

    it('waits while a macOS chain run is queued or running', () => {
        const running = run(lanes('success', null, null).map(j => j.conclusion ? j : { ...j, status: 'queued' }), { status: 'in_progress', conclusion: null });
        expect(mac.decide([running]).action).toBe('wait');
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

    it('gives up after MAX_ATTEMPTS runs that did not finish', () => {
        const failed = Array.from({ length: mac.MAX_ATTEMPTS }, (_, i) => run(lanes('success', 'cancelled', 'success'), { id: i }));
        expect(mac.decide(failed.slice(1)).action).toBe('start');
        expect(mac.decide(failed).action).toBe('give-up');
    });
});

describe('dispatchRequest and summary', () => {
    it('uses chain.yml when the tag has it, else playwright.yml with checks=chain', () => {
        expect(mac.dispatchRequest('v2.0.0', true)).toEqual({ workflow: 'chain.yml', body: { ref: 'v2.0.0', inputs: { os: 'macos-latest' } } });
        expect(mac.dispatchRequest('v1.0.0', false)).toEqual({ workflow: 'playwright.yml', body: { ref: 'v1.0.0', inputs: { os: 'macos-latest', checks: 'chain' } } });
    });

    it('names the tag, what it found and what it did', () => {
        const runs = [run(lanes('success', 'cancelled', 'success'), { id: 42, html_url: 'https://x/42' })];
        const decision = mac.decide(runs);
        const text = mac.summary({ tag: 'v2.0.0', sha: 'abcdef1234567890', runs, decision, started: mac.dispatchRequest('v2.0.0', true) });
        expect(text).toContain('`v2.0.0` (abcdef123456)');
        expect(text).toContain('[42](https://x/42) unfinished');
        expect(text).toContain('Decision: start');
        expect(text).toContain('started chain.yml on `v2.0.0` with os=macos-latest');
        expect(mac.summary({ tag: 'v2.0.0', sha: 'abc', runs: [], decision: { action: 'wait', reason: 'r' } })).toContain('Did: nothing');
    });
});
