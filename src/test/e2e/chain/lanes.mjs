// The chain's CI lanes (lanes.json, .github/workflows/chain.yml): the job matrix per system, and the report of their summaries. Pure
// functions, no Playwright and no lib.mjs (src/test/unit/e2e/chainLanes.test.ts loads them); the CLI reads the scenario's chapter IDs
// with runner/scenario.mjs (chapter modules import nothing of VS Code at the top level).
//
//   node lanes.mjs matrix <os>[,<os>...] [<CHAPTERS> [<budget>]]   prints start=<json>, lanes=<json>, has_start=<bool> for GITHUB_OUTPUT;
//                                                                   CHAPTERS given (a dispatch): one lane per system with them, no start job;
//                                                                   lane names among them expand to their chapters, unknown names: exit 1
//   node lanes.mjs checks-input <checks>                            playwright.yml's checks input: chain=true and chapters=<CHAPTERS> when it is
//                                                                   the chain (exit 1 with ::error:: when it mixes chain with checks)
//   node lanes.mjs check                                            the lanes against the scenario (exit 1 with the errors)
//   node lanes.mjs report <dir>                                     Markdown: per lane its counts and failed assertions (summary.json below <dir>)
//   node lanes.mjs status-args <dir>                                status.mjs's --linux/--windows/--macos arguments for those summaries
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseChapterList } from './runner/scenario.mjs';

/** The system of a runner label: ubuntu-latest → linux */
export function systemOf(os) {
    if (/^ubuntu|linux/i.test(os)) return 'linux';
    if (/^windows/i.test(os)) return 'windows';
    if (/^macos/i.test(os)) return 'macos';
    throw new Error(`no system for runner ${os}`);
}

const ids = list => String(list ?? '').split(',').map(s => s.trim()).filter(Boolean);
/** The job's limit: the lane's budget plus the setup (Node, .NET, the build, VS Code and the C# extension: up to ~15 min on Windows) and the run's own end */
export const SETUP_MINUTES = 25;

/**
 * Everything wrong with lanes.json against the scenario's chapter IDs (`chapterIds`: numbers for main chapters, S-<name> for side
 * tours): a chapter in two lanes (or in a lane and the start), an ID no chapter has, a main chapter in no lane and not in `skip`,
 * more than one `rest` lane, a lane without a budget for a system. [] when all is well.
 */
export function laneErrors(config, chapterIds) {
    const errors = [];
    const known = new Set(chapterIds.map(String));
    const where = new Map();
    const all = [config.start, ...config.lanes];
    for (const lane of all) {
        if (!lane?.name) { errors.push('a lane without a name'); continue; }
        for (const system of ['linux', 'windows', 'macos']) if (!(Number(lane.budget?.[system]) > 0)) errors.push(`lane ${lane.name}: no budget for ${system}`);
        for (const id of ids(lane.chapters)) {
            if (!known.has(id)) errors.push(`lane ${lane.name}: no chapter ${id} in the scenario`);
            if (where.has(id)) errors.push(`chapter ${id} is in lane ${where.get(id)} and lane ${lane.name}`);
            else where.set(id, lane.name);
        }
    }
    if (config.lanes.filter(l => l.rest).length !== 1) errors.push('exactly one lane takes the side tours no lane names (rest: true)');
    for (const id of Object.keys(config.skip ?? {})) {
        if (where.has(id)) errors.push(`chapter ${id} is skipped and in lane ${where.get(id)}`);
        if (!known.has(id)) errors.push(`skip: no chapter ${id} in the scenario`);
    }
    for (const id of known) {
        if (!id.startsWith('S-') && !where.has(id) && !(id in (config.skip ?? {}))) errors.push(`main chapter ${id} is in no lane (lanes.json)`);
    }
    return errors;
}

/** The lanes with their chapters as run: the `rest` lane gets every side tour no lane names and `skip` does not list */
export function resolveLanes(config, chapterIds) {
    const named = new Set([config.start, ...config.lanes].flatMap(l => ids(l.chapters)));
    const skipped = new Set(Object.keys(config.skip ?? {}));
    const rest = chapterIds.map(String).filter(id => id.startsWith('S-') && !named.has(id) && !skipped.has(id));
    return config.lanes.map(lane => ({ ...lane, chapters: [...ids(lane.chapters), ...(lane.rest ? rest : [])].join(',') }));
}

/**
 * CHAPTERS as typed (a dispatch's `chapters`, run.mjs's CHAPTERS) → { chapters, unknown }. Pieces (commas or spaces between them):
 * chapter IDs and ranges (`2-4`) stay as they are; any other name is looked up as a lane of lanes.json (`start`, `web`, `side` with the
 * side tours the rest lane takes) and becomes its chapters. Chapter syntax wins: `3-10` is chapters 3 to 10, not the lane named so.
 * `unknown`: the pieces that are neither (an ID the scenario lacks, a range with none of its chapters, `chain:7`); repeats are dropped.
 */
export function expandChapters(spec, config, chapterIds) {
    const known = new Set(chapterIds.map(String));
    const lanes = config ? [{ ...config.start }, ...resolveLanes(config, chapterIds)] : [];
    const out = [];
    const unknown = [];
    const add = piece => { if (!out.includes(piece)) out.push(piece); };
    for (const piece of String(spec ?? '').replace(/\s*-\s*/g, '-').split(/[\s,]+/).filter(Boolean)) {
        const range = /^(\d+)-(\d+)$/.exec(piece);
        const lane = lanes.find(l => l.name === piece);
        if (range) {
            if (parseChapterList(piece).some(id => known.has(String(id)))) add(piece); else unknown.push(piece);
        } else if (known.has(piece)) add(piece);
        else if (lane) for (const id of ids(lane.chapters)) add(id);
        else unknown.push(piece);
    }
    return { chapters: out.join(','), unknown };
}

/** The error for CHAPTERS that name what is no chapter and no lane: those names, the chapters and the lanes there are */
export function selectionError(unknown, config, chapterIds) {
    const laneNames = config ? [config.start, ...config.lanes].map(l => l.name) : [];
    return `CHAPTERS: no chapter or lane ${unknown.map(u => JSON.stringify(u)).join(', ')}. Name chapters (2, 2-4, S-chinese) or lanes of lanes.json, separated by commas`
        + `; chapters: ${chapterIds.map(String).join(', ')}${laneNames.length ? `; lanes (lanes.json): ${laneNames.join(', ')}` : ''}`;
}

/**
 * playwright.yml's checks input: `chain` (the lanes), `chain:<CHAPTERS>`, or several `chain:` entries separated by spaces (their
 * CHAPTERS joined) → { chain: true, chapters }; anything without `chain` → { chain: false } (checks). Throws on chain mixed with checks,
 * `chain` with `chain:<CHAPTERS>`, or an empty `chain:`.
 */
export function chainChecks(input) {
    const words = String(input ?? '').split(/\s+/).filter(Boolean);
    const isChain = w => w === 'chain' || w.startsWith('chain:');
    if (!words.some(isChain)) return { chain: false };
    const usage = 'write "chain", "chain:<CHAPTERS>" (e.g. chain:1,2,S-http-no-solution or chain:web) or several chain:<CHAPTERS> separated by spaces';
    const other = words.filter(w => !isChain(w));
    if (other.length) throw new Error(`checks: "chain" cannot be mixed with checks or other words (${other.join(' ')}): ${usage}`);
    const lists = words.filter(w => w !== 'chain').map(w => w.slice('chain:'.length));
    if (lists.length && lists.length !== words.length) throw new Error(`checks: "chain" (every lane) and chain:<CHAPTERS> together: ${usage}`);
    if (lists.some(l => !l.replace(/,/g, ''))) throw new Error(`checks: chain: without chapters: ${usage}`);
    return { chain: true, chapters: lists.join(',') };
}

const entry = (os, lane, budget, tfm) => ({
    os, system: systemOf(os), name: lane.name, chapters: lane.chapters, budget, timeout: budget + SETUP_MINUTES,
    env: { ...lane.env, ...(tfm ? { PW_TFM: tfm } : {}) }, csharp: lane.csharp ?? '',
});

/**
 * The job matrix: { start: [entry], lanes: [entry] } for the runners `oses` (ubuntu-latest...). With `chapters` (a dispatch that names
 * them) one lane per system runs them (budget `budget`, no start job), as the one-job chain did. `tfm` (the workflows' tfm input): PW_TFM
 * of every job, over a lane's own env (empty: each lane's env, else the SDK's framework, frameworks.mjs appFramework()).
 */
export function matrix(config, chapterIds, oses, { chapters, budget, tfm } = {}) {
    tfm = String(tfm ?? '').trim();
    if (tfm && !/^net\d+\.\d+$/.test(tfm)) throw new Error(`tfm: "${tfm}" is not a target framework like net11.0`);
    if (String(chapters ?? '').trim()) {
        const expanded = expandChapters(chapters, config, chapterIds);
        if (expanded.unknown.length) throw new Error(selectionError(expanded.unknown, config, chapterIds));
        chapters = expanded.chapters;
        const minutes = Number(budget) > 0 ? Number(budget) : 150;
        // the lanes' own settings for the chapters asked: a chapter gets its lane's env and C# extension. Chapters of lanes with
        // different C# extensions go into one job each (per system): a lane installs only the extensions its chapters want (an Open
        // VSX one beside Microsoft's would be linked into every launch with { csharp: true }), so one job for "7,debug" would have
        // installed Microsoft's alone and S-blazor's Open VSX steps found none (run 52825558389)
        const lanes = resolveLanes(config, chapterIds);
        const laneOf = id => lanes.find(l => ids(l.chapters).includes(id));
        const groups = new Map();
        for (const id of parseChapterList(chapters).map(String)) {
            const lane = laneOf(id);
            const csharp = lane?.csharp ?? '';
            if (!groups.has(csharp)) groups.set(csharp, { chapters: [], env: {} });
            const group = groups.get(csharp);
            group.chapters.push(id);
            Object.assign(group.env, lane?.env ?? {});
        }
        const jobs = [...groups].map(([csharp, g], i) => ({
            name: i === 0 ? 'chapters' : `chapters-${csharp.replace(/,/g, '-') || 'microsoft'}`,
            chapters: groups.size === 1 ? chapters : g.chapters.join(','), env: g.env, csharp,
        }));
        return { start: [], lanes: oses.flatMap(os => jobs.map(job => entry(os, job, minutes, tfm))) };
    }
    const errors = laneErrors(config, chapterIds);
    if (errors.length) throw new Error(`lanes.json does not fit the scenario:\n  ${errors.join('\n  ')}`);
    const lanes = resolveLanes(config, chapterIds).filter(l => l.chapters);
    return {
        start: oses.map(os => entry(os, config.start, config.start.budget[systemOf(os)], tfm)),
        lanes: oses.flatMap(os => lanes.map(lane => entry(os, lane, lane.budget[systemOf(os)], tfm))),
    };
}

/** The artifact folder's lane and system: chain-windows-latest-4-5-6 → { os: 'windows-latest', system: 'windows', lane: '4-5-6' } */
export function artifactLane(name) {
    const m = /^chain-((?:ubuntu|windows|macos)-[^-]+)-(.+)$/.exec(name);
    if (!m) return undefined;
    return { os: m[1], system: systemOf(m[1]), lane: m[2] };
}

/** Markdown for the run's summary: per lane (artifact name → summary.json object) its counts and failed assertions */
export function report(summaries) {
    const lines = [];
    const names = Object.keys(summaries).sort();
    let failed = 0;
    for (const name of names) {
        const s = summaries[name];
        const where = artifactLane(name);
        const title = where ? `${where.system}, lane ${where.lane}` : name;
        if (!s) { lines.push(`- **${title}**: no summary.json (the run did not get that far)`); failed++; continue; }
        const fails = (s.results ?? []).filter(r => r.result === 'fail');
        const c = s.counts ?? {};
        lines.push(`- **${title}**: ${c.pass ?? 0} passed, ${c.fail ?? 0} failed, ${c['not-run'] ?? 0} not run, ${c.xfail ?? 0} known issues (XFAIL), ${Math.round((s.seconds ?? 0) / 60)} min`);
        for (const r of fails) lines.push(`  - \`${r.assertion}\` ${String(r.title ?? '').replace(/\s+/g, ' ')}: ${String(r.detail ?? 'failed').replace(/\s+/g, ' ').slice(0, 200)}`);
        for (const r of (s.results ?? []).filter(x => x.result === 'xfail')) lines.push(`  - XFAIL \`${r.assertion}\`: ${String(r.detail ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
        if (fails.length) failed++;
    }
    return `### The chain: ${names.length} lane(s), ${failed} with failures\n\n${lines.join('\n')}\n`;
}

/** status.mjs's arguments: --linux <file> per Linux summary, --windows, --macos */
export function statusArgs(files) {
    return Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).flatMap(([name, file]) => {
        const where = artifactLane(name);
        return where && file ? [`--${where.system}`, file] : [];
    });
}

/** summary.json below each `chain-*` folder of `dir` (download-artifact's layout): { artifact name: file or undefined } */
function summaryFiles(dir) {
    const found = {};
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
        if (!name.startsWith('chain-') || !statSync(join(dir, name)).isDirectory()) continue;
        const file = join(dir, name, 'summary.json');
        found[name] = existsSync(file) ? resolve(file) : undefined;
    }
    return found;
}

async function chapterIdsOf(dir) {
    const { loadScenario } = await import('./runner/scenario.mjs');
    return (await loadScenario(dir)).map(c => c.id);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const here = import.meta.dirname;
    const config = JSON.parse(readFileSync(join(here, 'lanes.json'), 'utf8'));
    const [command, ...args] = process.argv.slice(2);
    if (command === 'matrix') {
        const [oses, chapters, budget, tfm] = args;
        let m;
        try {
            m = matrix(config, await chapterIdsOf(here), ids(oses), { chapters, budget, tfm });
        } catch (error) {
            console.error(`::error::${String(error.message).replace(/\n\s*/g, ' ')}`);
            process.exit(1);
        }
        process.stdout.write(`start=${JSON.stringify(m.start)}\nlanes=${JSON.stringify(m.lanes)}\nhas_start=${m.start.length > 0}\n`);
    } else if (command === 'checks-input') {
        // playwright.yml: chain=true and chapters=<CHAPTERS> for GITHUB_OUTPUT when the checks input is the chain, nothing otherwise
        try {
            const c = chainChecks(args[0]);
            if (c.chain) process.stdout.write(`chain=true\nchapters=${c.chapters}\n`);
        } catch (error) {
            console.error(`::error::${error.message}`);
            process.exit(1);
        }
    } else if (command === 'check') {
        const errors = laneErrors(config, await chapterIdsOf(here));
        for (const e of errors) console.log(e);
        process.exit(errors.length ? 1 : 0);
    } else if (command === 'report' || command === 'status-args') {
        const files = summaryFiles(args[0] ?? '.');
        if (command === 'status-args') process.stdout.write(`${statusArgs(files).join(' ')}\n`);
        else process.stdout.write(report(Object.fromEntries(Object.entries(files).map(([n, f]) => [n, f ? JSON.parse(readFileSync(f, 'utf8')) : undefined]))));
    } else {
        console.error('usage: node lanes.mjs matrix <os,...> [<CHAPTERS> [<budget> [<tfm>]]] | checks-input <checks> | check | report <dir> | status-args <dir>');
        process.exit(2);
    }
}
