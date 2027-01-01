// The pure part of scripts/site-numbers.mjs: reading the test counts out of CI job logs and the chain's summary.json files, and writing
// them into site/index.html. No network, no files (src/test/unit/build/siteNumbers.test.ts loads it in a node child process).
import { artifactLane } from '../src/test/e2e/chain/lanes.mjs';

export const REPO = 'hempe/vscode-dot-studio';
export const runUrl = id => `https://github.com/${REPO}/actions/runs/${id}`;

const SYSTEMS = { 'ubuntu-latest': 'Linux', 'windows-latest': 'Windows', 'macos-latest': 'macOS' };
const ORDER = ['Linux', 'Windows', 'macOS'];

/** The system of a job name ending in "(ubuntu-latest)" or of a runner label: Linux, Windows, macOS; undefined for others */
export function systemOfJob(name) {
    const label = /\(([a-z]+-[^)\s]+)\)\s*$/.exec(name)?.[1] ?? name;
    const key = Object.keys(SYSTEMS).find(k => label.startsWith(k.split('-')[0]));
    return key ? SYSTEMS[key] : undefined;
}

/** A job log without its timestamps and terminal colours, as lines */
export function logLines(log) {
    return String(log)
        .replace(/\x1b\[[0-9;]*m/g, '')
        .split(/\r?\n/)
        .map(line => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''));
}

/** Vitest's summary line ("Tests  3034 passed | 1 skipped (3035)"): { passed, failed, skipped }, the last one in the log; undefined without one */
export function vitestCounts(log) {
    const line = logLines(log).filter(l => /^\s*Tests\s+\d+ \w+/.test(l)).pop();
    if (!line) return undefined;
    const count = word => Number(new RegExp(`(\\d+) ${word}`).exec(line)?.[1] ?? 0);
    return { passed: count('passed'), failed: count('failed'), skipped: count('skipped') + count('todo') };
}

/** dotnet test's result lines ("Passed!  - Failed: 0, Passed: 209, Skipped: 0, Total: 209, ..."), summed over the test projects; undefined without one */
export function dotnetTestCounts(log) {
    const lines = logLines(log).filter(l => /^\s*(?:Passed|Failed)!\s+-\s+Failed:/.test(l));
    if (!lines.length) return undefined;
    const sum = word => lines.reduce((n, l) => n + Number(new RegExp(`${word}:\\s*(\\d+)`).exec(l)?.[1] ?? 0), 0);
    return { passed: sum('Passed'), failed: sum('Failed'), skipped: sum('Skipped') };
}

/**
 * The Playwright checks of a job of playwright-os.yml ("RESULT check-x.mjs passed 2 min" after each check's output): [{ check, result }],
 * result `passed`, `failed`, or `skipped` when the check ended well without a single PASS line (it skipped itself: no server, not this system)
 */
export function keptCheckResults(log) {
    const results = [];
    let pass = false;
    for (const line of logLines(log)) {
        if (/^PASS\b/.test(line)) pass = true;
        const m = /^RESULT (\S+\.mjs) (passed|failed)\b/.exec(line);
        if (!m) continue;
        results.push({ check: m[1], result: m[2] === 'failed' ? 'failed' : pass ? 'passed' : 'skipped' });
        pass = false;
    }
    return results;
}

/** Assertions the runner adds to every step (the step ran, its pose for a capture): their passes are not counted, only the assertions a step declares */
const RUNNER_OWN = /\/(?:run|pose)$/;

/**
 * The chain's assertions per system, from its lanes' summary.json ({ artifact name: summary or undefined }): { Linux: { passed, failed,
 * xfail, missing } }. An assertion counts once per system however many lanes ran it, and as passed only when it failed in none of them;
 * `missing`: lanes without a summary.json (the lane did not get that far).
 */
export function chainCounts(summaries) {
    const per = {};
    for (const [name, summary] of Object.entries(summaries)) {
        const where = artifactLane(name);
        if (!where) continue;
        const system = SYSTEMS[where.os] ?? where.os;
        const p = (per[system] ??= { pass: new Set(), fail: new Set(), xfail: new Set(), missing: 0 });
        if (!summary) { p.missing++; continue; }
        for (const r of summary.results ?? []) {
            // A step that failed itself (<step>/run) is a failure like any other; only passes of the runner's own are left out
            if (r.result === 'fail') p.fail.add(r.assertion);
            else if (RUNNER_OWN.test(r.assertion)) continue;
            else if (r.result === 'pass') p.pass.add(r.assertion);
            else if (r.result === 'xfail') p.xfail.add(r.assertion);
        }
    }
    return Object.fromEntries(Object.entries(per).map(([system, p]) => [system, {
        passed: [...p.pass].filter(a => !p.fail.has(a)).length,
        failed: p.fail.size,
        xfail: p.xfail.size,
        missing: p.missing,
    }]));
}

/** The kept checks per system from their jobs ([{ name, log }]): { Linux: { passed, failed, skipped } }, each check counted once per system */
export function keptCounts(jobs) {
    const per = {};
    for (const job of jobs) {
        const system = systemOfJob(job.name);
        if (!system) continue;
        const p = (per[system] ??= new Map());
        for (const r of keptCheckResults(job.log)) if (p.get(r.check) !== 'failed') p.set(r.check, r.result);
    }
    return Object.fromEntries(Object.entries(per).map(([system, m]) => {
        const n = result => [...m.values()].filter(v => v === result).length;
        return [system, { passed: n('passed'), failed: n('failed'), skipped: n('skipped') }];
    }));
}

/** Counts of several jobs per system ([{ name, counts }]), summed (the unit tests' shards) */
export function sumPerSystem(jobs) {
    const per = {};
    for (const { name, counts } of jobs) {
        const system = systemOfJob(name);
        if (!system || !counts) continue;
        const p = (per[system] ??= { passed: 0, failed: 0, skipped: 0 });
        for (const k of Object.keys(p)) p[k] += counts[k] ?? 0;
    }
    return per;
}

const fmt = n => n.toLocaleString('en-US');
const sortSystems = per => Object.keys(per).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
const and = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/** "3,034 on Linux, 2,550 on Windows and 2,900 on macOS"; one number when every system has the same */
export function perSystemText(per, value = c => c.passed) {
    const systems = sortSystems(per);
    const values = systems.map(s => value(per[s]));
    if (values.every(v => v === values[0])) return `${fmt(values[0])} on ${and(systems)}`;
    return and(systems.map((s, i) => `${fmt(values[i])} on ${s}`));
}

const link = (id, what) => `<a href="${runUrl(id)}">${what} ${id}</a>`;

/**
 * The page's values from the runs' counts: { unitTests, csharpTests, realVsCode } (HTML between the markers). `ci`: { id, unit, csharp }
 * (per system); `chain`: { id, chain, kept } (per system).
 */
export function render(ci, chain) {
    const systems = sortSystems({ ...chain.chain, ...chain.kept });
    const zero = { passed: 0 };
    const chainPart = and(systems.map(s => `${fmt((chain.chain[s] ?? zero).passed)} assertions and ${fmt((chain.kept[s] ?? zero).passed)} checks on ${s}`));
    return {
        unitTests: `${perSystemText(ci.unit)} passed in ${link(ci.id, 'CI run')}`,
        csharpTests: `${perSystemText(ci.csharp)} passed in ${link(ci.id, 'CI run')}`,
        realVsCode: `${chainPart} passed in ${link(chain.id, 'chain run')}`,
    };
}

/** What keeps the counts from going on the page: failures, lanes without a summary, runs not finished; [] when none */
export function problems(ci, chain) {
    const out = [];
    // A run that is not green (still going, cancelled, failed) may lack a lane or a job that never uploaded anything: not counted at all
    const state = run => (run.status && run.status !== 'completed' ? run.status : run.conclusion && run.conclusion !== 'success' ? run.conclusion : undefined);
    if (state(ci)) out.push(`CI run ${ci.id} is ${state(ci)}`);
    if (state(chain)) out.push(`chain run ${chain.id} is ${state(chain)}`);
    const failed = (what, per) => {
        for (const [s, c] of Object.entries(per)) if (c.failed) out.push(`${what} on ${s}: ${c.failed} failed`);
    };
    failed('unit tests', ci.unit);
    failed('C# tests', ci.csharp);
    failed('chain assertions', chain.chain);
    failed('kept checks', chain.kept);
    for (const [s, c] of Object.entries(chain.chain)) if (c.missing) out.push(`chain on ${s}: ${c.missing} lane(s) without summary.json`);
    if (!Object.keys(ci.unit).length) out.push(`CI run ${ci.id}: no Vitest summary line in its test jobs`);
    if (!Object.keys(ci.csharp).length) out.push(`CI run ${ci.id}: no dotnet test result in its build jobs`);
    if (!Object.keys(chain.chain).length) out.push(`chain run ${chain.id}: no lane summary`);
    return out;
}

const MARKER = /<!--n:([A-Za-z]+)-->([\s\S]*?)<!--\/n-->/g;

/** The markers' contents: { key: [content, ...] } */
export function markers(html) {
    const out = {};
    for (const [, key, content] of html.matchAll(MARKER)) (out[key] ??= []).push(content);
    return out;
}

/** Keys whose marker still holds a placeholder (<span class="todo">) */
export function placeholders(html) {
    return Object.entries(markers(html)).filter(([, contents]) => contents.some(c => /class="todo"/.test(c))).map(([key]) => key);
}

/** The run IDs the page's markers link to: { ci, chain } (undefined where none) */
export function linkedRuns(html) {
    const m = markers(html);
    const id = key => /\/actions\/runs\/(\d+)/.exec((m[key] ?? []).join(''))?.[1];
    return { ci: id('unitTests') ?? id('csharpTests'), chain: id('realVsCode') };
}

/** The page with `values` between its markers: { html, unknown: keys of markers without a value } */
export function fill(html, values) {
    const unknown = new Set();
    const out = html.replace(MARKER, (whole, key) => {
        if (!(key in values)) { unknown.add(key); return whole; }
        return `<!--n:${key}-->${values[key]}<!--/n-->`;
    });
    return { html: out, unknown: [...unknown] };
}
