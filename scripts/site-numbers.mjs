#!/usr/bin/env node
// Writes the website's test numbers (site/index.html, "How it is tested") from two named CI runs, and its list of languages from the
// repository, between the page's markers: <!--n:KEY-->value<!--/n-->. Run on release day, once the release pull request's runs are green
// (RELEASING.md, "The page's numbers"):
//
//   node scripts/site-numbers.mjs --ci <run-id> --chain <run-id>   fills the markers (refuses runs that are not green)
//   node scripts/site-numbers.mjs --dry-run --ci <id> --chain <id> prints the counts and what it would write; changes nothing, accepts any run
//   node scripts/site-numbers.mjs --check [--ci <id> --chain <id>] exit 1 when a placeholder is left or the page's numbers are not the runs'
//                                                                  (without IDs: the runs the page links to)
//
// Only what ran and passed is counted, per system (Linux, Windows, macOS), read with `gh api` (needs a logged-in gh):
// - unitTests: the pull request's ci.yml run, its "Tests i/n (<os>)" jobs: Vitest's summary line ("Tests  N passed | M skipped"),
//   the passed ones summed over the shards. Skipped tests are not counted.
// - csharpTests: the same run, its "Build (<os>)" jobs: dotnet test's result line of the refactorings' C# tests ("Passed: N").
// - realVsCode: the pull request's chain.yml run. The chain: each lane's summary.json (artifacts chain-<os>-<lane>), the assertions that
//   passed, each counted once per system and not when it failed in any lane; XFAIL (known issues) and the runner's own per-step ones
//   (<step>/run, <step>/pose) not counted. The checks not in the chain: the "Kept checks" jobs' "RESULT <check> passed" lines; a check that
//   passed without a single PASS line skipped itself (no server, not this system) and is not counted.
// - languages: English and every language with both its manifest (package.nls.<lang>.json) and its texts (l10n/bundle.l10n.<lang>.json).
// The parsing is in site-numbers-lib.mjs (src/test/unit/build/siteNumbers.test.ts).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from './site-numbers-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = join(root, 'site', 'index.html');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = args.includes('--dry-run');
const check = args.includes('--check');

const LANGUAGE_NAMES = { 'zh-cn': 'Simplified Chinese', 'zh-tw': 'Traditional Chinese', de: 'German', es: 'Spanish', 'pt-br': 'Brazilian Portuguese', fr: 'French', it: 'Italian', ja: 'Japanese', ko: 'Korean', ru: 'Russian' };

function languages() {
    const codes = readdirSync(join(root, 'l10n'))
        .map(n => /^bundle\.l10n\.(.+)\.json$/.exec(n)?.[1])
        .filter(code => code && existsSync(join(root, `package.nls.${code}.json`)))
        .sort();
    const names = ['English', ...codes.map(c => LANGUAGE_NAMES[c] ?? c)];
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const gh = (path, extra = []) => execFileSync('gh', ['api', ...extra, `repos/${lib.REPO}/${path}`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const run = id => { const r = JSON.parse(gh(`actions/runs/${id}`)); return { status: r.status, conclusion: r.conclusion }; };
const jobs = id => JSON.parse(gh(`actions/runs/${id}/jobs?per_page=100`, ['--paginate', '--slurp'])).flatMap(p => p.jobs);
const jobLog = id => gh(`actions/jobs/${id}/logs`, ['--allow-escape-sequences']);
// Jobs that ran (a job still running has no conclusion yet and no full log)
const ran = j => j.conclusion && j.conclusion !== 'skipped' && j.conclusion !== 'cancelled';

function ciCounts(id) {
    const all = jobs(id).filter(ran);
    const read = pattern => all.filter(j => pattern.test(j.name)).map(j => ({ name: j.name, log: jobLog(j.id) }));
    return {
        id,
        ...run(id),
        unit: lib.sumPerSystem(read(/^Tests \d+\/\d+ /).map(j => ({ name: j.name, counts: lib.vitestCounts(j.log) }))),
        csharp: lib.sumPerSystem(read(/^Build /).map(j => ({ name: j.name, counts: lib.dotnetTestCounts(j.log) }))),
    };
}

function chainCounts(id) {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'site-numbers-'));
    try {
        // Every lane's artifact (gh unpacks each into <dir>/<artifact name>/); only summary.json is read
        execFileSync('gh', ['run', 'download', String(id), '--repo', lib.REPO, '--pattern', 'chain-*', '--dir', dir], { stdio: ['ignore', 'ignore', 'inherit'] });
        const summaries = Object.fromEntries(readdirSync(dir).map(name => {
            const file = join(dir, name, 'summary.json');
            return [name, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined];
        }));
        const kept = jobs(id).filter(j => ran(j) && /^Kept checks /.test(j.name)).map(j => ({ name: j.name, log: jobLog(j.id) }));
        return { id, ...run(id), chain: lib.chainCounts(summaries), kept: lib.keptCounts(kept) };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

const html = readFileSync(page, 'utf8');
const linked = lib.linkedRuns(html);
const ciId = option('--ci') ?? (check ? linked.ci : undefined);
const chainId = option('--chain') ?? (check ? linked.chain : undefined);

if (check) {
    const left = lib.placeholders(html);
    if (left.length) {
        process.stderr.write(`site-numbers: placeholders left in site/index.html: ${left.join(', ')}; run node scripts/site-numbers.mjs --ci <run-id> --chain <run-id>\n`);
        process.exit(1);
    }
}
if (!ciId || !chainId) {
    process.stderr.write('usage: node scripts/site-numbers.mjs [--dry-run | --check] --ci <ci.yml run id> --chain <chain.yml run id>\n');
    process.exit(2);
}

const ci = ciCounts(ciId);
const chain = chainCounts(chainId);
const values = { ...lib.render(ci, chain), languages: languages() };
const trouble = lib.problems(ci, chain);
const { html: updated, unknown } = lib.fill(html, values);

if (dryRun) {
    process.stdout.write(`counts: ${JSON.stringify({ unit: ci.unit, csharp: ci.csharp, chain: chain.chain, kept: chain.kept }, null, 2)}\n`);
    for (const p of trouble) process.stdout.write(`would refuse: ${p}\n`);
    for (const [key, value] of Object.entries(values)) process.stdout.write(`<!--n:${key}-->${value}<!--/n-->\n`);
    process.exit(0);
}
if (unknown.length) {
    process.stderr.write(`site-numbers: unknown markers in site/index.html: ${unknown.join(', ')}\n`);
    process.exit(2);
}
if (trouble.length) {
    process.stderr.write(`site-numbers: the runs are not green, no numbers from them:\n${trouble.map(p => `- ${p}\n`).join('')}`);
    process.exit(1);
}
if (check) {
    if (updated !== html) {
        process.stderr.write(`site-numbers: site/index.html has other numbers than CI run ${ciId} and chain run ${chainId}\n`);
        process.exit(1);
    }
    process.exit(0);
}
if (updated !== html) writeFileSync(page, updated);
for (const [key, value] of Object.entries(values)) process.stdout.write(`${key}: ${value}\n`);
