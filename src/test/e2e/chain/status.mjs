// How far each old check is migrated into the chain (the migration plan, section 2 "When a check counts as migrated"): per check of
// assertions.json its IDs, how many have a target in coverage/*.json, how many of those passed in the chain on Linux and on Windows,
// and whether it is ready to delete (every ID mapped and every target passed on both systems).
//
//   npm run chain:status -- --linux <summary.json> --windows <summary.json> [--json | --ready | --check <name>]
//
// --linux / --windows may repeat (the lanes of one CI run, or a local run per chapter): an assertion's result on a system is `pass`
// when any of that system's files passed it, otherwise the result of the last file that has it. The lanes run different chapters, so
// an assertion is normally in one file only; where two have it (a lane that ran chapters 1-2 itself because no checkpoint fitted, a
// chapter run again after a fix), a pass of the same commit is the evidence the rule asks for, and a later failure of a step that did
// pass is the flakiness report's business, not a reason to keep a check that the chain has shown to work.
//
// Targets (coverage/README.md): `step:<step>/<slug>` that assertion's result; `step:<step>` every result of that step (at least one);
// a list: all of them; `unit:` and `dropped:` count as passed on both (the unit tests run on CI on every system; a dropped ID has the user's OK);
// `dup:<id>` follows that ID. A `not-run` whose detail starts with `only ` (a step marked `only: [os]`) counts as passed, but the ID is
// listed under "relies on only": it counts only where the old check skipped on that system too, which the integrator judges.
// Pure functions (computeStatus, mergeSummaries) for src/test/unit/e2e/chainStatus.test.ts; no Playwright, no VS Code.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SYSTEMS = ['linux', 'windows'];

/** One system's summaries (summary.json objects) as assertion → { result, detail } and step → [assertion IDs]; see the header */
export function mergeSummaries(summaries = []) {
    const results = new Map();
    const steps = new Map();
    for (const summary of summaries) {
        for (const r of summary?.results ?? []) {
            if (!r?.assertion) continue;
            const before = results.get(r.assertion);
            if (!before || before.result !== 'pass') results.set(r.assertion, { result: r.result, detail: r.detail ?? '' });
            const step = r.step ?? String(r.assertion).split('/')[0];
            if (!steps.has(step)) steps.set(step, new Set());
            steps.get(step).add(r.assertion);
        }
    }
    return { results, steps };
}

// an `only` step's not-run on another system, or a recorded assertion that did not apply (ctx.notApplicable: "n/a: <reason>")
const isOnly = r => r?.result === 'not-run' && /^(only |n\/a: )/.test(String(r.detail ?? ''));

/** The status of one result: pass, only (a not-run of an `only` step), fail (failed or not run for another reason), missing */
function statusOf(r) {
    if (!r) return 'missing';
    if (r.result === 'pass') return 'pass';
    if (isOnly(r)) return 'only';
    if (r.result === 'xfail') return 'xfail';
    return 'fail';
}

/** The worst of several statuses: fail before missing before only before pass */
const RANK = { pass: 0, only: 1, xfail: 1, missing: 2, fail: 3, unmapped: 4 };
const worst = list => list.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'pass');
/** only, n/a and xfail (a known issue) count as passed on that system, but an ID needs a real pass on some system (neverPassed) */
export const passed = status => status === 'pass' || status === 'only' || status === 'xfail';

/** One target on one system (`merged`: mergeSummaries of that system): { status, detail } */
function targetStatus(target, merged, resolveId, seen) {
    const colon = target.indexOf(':');
    const kind = colon < 0 ? '' : target.slice(0, colon);
    const value = target.slice(colon + 1);
    if (kind === 'unit' || kind === 'dropped') return { status: 'pass', detail: kind };
    if (kind === 'dup') return resolveId(value, seen);
    if (kind !== 'step') return { status: 'fail', detail: `not a target: ${target}` };
    if (value.includes('/')) {
        const r = merged.results.get(value);
        return { status: statusOf(r), detail: r ? `${r.result}${r.detail ? `: ${r.detail}` : ''}` : 'no result' };
    }
    const ids = [...(merged.steps.get(value) ?? [])];
    if (!ids.length) return { status: 'missing', detail: `no result of step ${value}` };
    const statuses = ids.map(id => statusOf(merged.results.get(id)));
    const bad = ids.filter((id, i) => !passed(statuses[i]));
    return { status: worst(statuses), detail: bad.length ? `not passed: ${bad.join(', ')}` : `${ids.length} result(s)` };
}

/**
 * Every check's migration status. `inventory`: assertions.json ({ checks: { name: { file, ids } } }); `coverage`: { file name: map }
 * (coverage/*.json); `summaries`: { linux: [summary...], windows: [summary...] }; `exists(file)`: whether a check file is still there.
 * Returns { checks: [{ name, file, deleted, ids, mapped, linux, windows, ready, detail: [{ id, targets, linux, windows }] }],
 * reliesOnOnly: [{ id, system, targets }], totals }.
 */
export function computeStatus(inventory, coverage = {}, summaries = {}, { exists = () => true } = {}) {
    const targets = new Map();
    for (const map of Object.values(coverage)) {
        for (const [id, target] of Object.entries(map ?? {})) targets.set(id, Array.isArray(target) ? target : [target]);
    }
    const merged = Object.fromEntries(SYSTEMS.map(system => [system, mergeSummaries(summaries[system] ?? [])]));

    /** An ID on a system: { status, detail, only } (status unmapped: no target) */
    const resolveOn = system => function resolveId(id, seen = new Set()) {
        if (seen.has(id)) return { status: 'missing', detail: `dup: cycle at ${id}` };
        const list = targets.get(id);
        if (!list?.length) return { status: 'unmapped', detail: `${id} has no target` };
        const next = new Set(seen).add(id);
        const each = list.map(target => ({ target, ...targetStatus(target, merged[system], resolveId, next) }));
        // a list split by system (S-netfx.2 on Linux, S-netfx.3 on Windows): the targets that do not run on this system (only) do not
        // pull a real pass down to "only"; otherwise every target counts (a loop's values)
        const real = each.filter(e => e.status !== 'only');
        const status = real.length ? worst(real.map(e => e.status)) : 'only';
        return { status, detail: each.filter(e => e.status !== 'pass').map(e => `${e.target} → ${e.status} (${e.detail})`).join('; ') };
    };
    const resolvers = Object.fromEntries(SYSTEMS.map(system => [system, resolveOn(system)]));

    const checks = [];
    const reliesOnOnly = [];
    const neverPassed = [];
    for (const [name, entry] of Object.entries(inventory?.checks ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
        const detail = entry.ids.map(id => {
            const row = { id, targets: targets.get(id) ?? [] };
            for (const system of SYSTEMS) {
                row[system] = resolvers[system](id);
                if (row[system].status === 'only' || row[system].status === 'xfail') reliesOnOnly.push({ id, system, targets: row.targets });
            }
            // only and n/a count as passed, but an ID must have passed for real on at least one system
            if (row.targets.length && SYSTEMS.every(system => row[system].status !== 'pass') && SYSTEMS.some(system => ['only', 'xfail'].includes(row[system].status))) neverPassed.push(id);
            return row;
        });
        const count = system => detail.filter(row => passed(row[system].status)).length;
        const mapped = detail.filter(row => row.targets.length).length;
        const row = {
            name, file: entry.file, deleted: !exists(entry.file), ids: entry.ids.length, mapped,
            linux: count('linux'), windows: count('windows'), detail,
        };
        row.ready = row.ids > 0 && row.mapped === row.ids && row.linux === row.ids && row.windows === row.ids && !detail.some(r => neverPassed.includes(r.id));
        checks.push(row);
    }
    const sum = key => checks.reduce((n, c) => n + c[key], 0);
    return {
        checks, reliesOnOnly, neverPassed,
        totals: { checks: checks.length, ids: sum('ids'), mapped: sum('mapped'), linux: sum('linux'), windows: sum('windows'), ready: checks.filter(c => c.ready).length },
    };
}

/** The table the command prints */
export function formatTable(status) {
    const width = Math.max(5, ...status.checks.map(c => c.name.length + (c.deleted ? 10 : 0)));
    const line = (name, ...cells) => `${name.padEnd(width)}  ${cells.map(c => String(c).padStart(7)).join('  ')}`;
    const out = [line('check', 'IDs', 'mapped', 'linux', 'windows', 'ready')];
    for (const c of status.checks) out.push(line(`${c.name}${c.deleted ? ' (deleted)' : ''}`, c.ids, c.mapped, c.linux, c.windows, c.ready ? 'READY' : '-'));
    const t = status.totals;
    out.push(line(`total (${t.checks} checks, ${t.ready} ready)`, t.ids, t.mapped, t.linux, t.windows, ''));
    if (status.reliesOnOnly.length) {
        out.push('', `Relies on only or n/a (counted as passed: check that the old check skipped there too): ${status.reliesOnOnly.length}`);
        for (const r of status.reliesOnOnly) out.push(`  ${r.system.padEnd(7)}  ${r.id}  → ${r.targets.join(', ')}`);
    }
    if (status.neverPassed?.length) {
        out.push('', `Never passed on any system (only or n/a everywhere: not ready): ${status.neverPassed.length}`);
        for (const id of status.neverPassed) out.push(`  ${id}`);
    }
    return out.join('\n');
}

/** One check's IDs with their targets and status per system */
export function formatCheck(status, name) {
    const c = status.checks.find(x => x.name === name || x.file.endsWith(`/${name}`) || x.file.endsWith(`/check-${name}.mjs`));
    if (!c) return `no check ${name} in assertions.json`;
    const out = [`${c.name} (${c.file}${c.deleted ? ', deleted' : ''}): ${c.ids} IDs, ${c.mapped} mapped, linux ${c.linux}, windows ${c.windows}${c.ready ? ', READY' : ''}`];
    for (const row of c.detail) {
        out.push(`  ${row.id}`, `    → ${row.targets.length ? row.targets.join(', ') : '(no target)'}`);
        for (const system of SYSTEMS) {
            const s = row[system];
            out.push(`    ${system.padEnd(7)} ${s.status}${s.detail && s.status !== 'pass' ? `: ${s.detail}` : ''}`);
        }
    }
    return out.join('\n');
}

/** The command line: { linux: [files], windows: [files], json, ready, check } */
export function parseArgs(argv) {
    const args = { linux: [], windows: [], json: false, ready: false, check: undefined };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--linux' || a === '--windows') {
            if (!argv[i + 1]) throw new Error(`${a} needs a summary.json`);
            args[a.slice(2)].push(argv[++i]);
        } else if (a === '--json') args.json = true;
        else if (a === '--ready') args.ready = true;
        else if (a === '--check') {
            if (!argv[i + 1]) throw new Error('--check needs a check name');
            args.check = argv[++i];
        } else throw new Error(`unknown argument ${a} (--linux <summary.json> --windows <summary.json> [--json | --ready | --check <name>])`);
    }
    return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const chainDir = fileURLToPath(new URL('.', import.meta.url));
    const repoRoot = resolve(chainDir, '../../../..');
    let args;
    try { args = parseArgs(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(2); }
    const read = file => JSON.parse(readFileSync(file, 'utf8'));
    const inventory = read(join(chainDir, 'assertions.json'));
    const coverageDir = join(chainDir, 'coverage');
    const coverage = Object.fromEntries(readdirSync(coverageDir).filter(n => n.endsWith('.json')).sort().map(n => [n, read(join(coverageDir, n))]));
    const summaries = { linux: args.linux.map(read), windows: args.windows.map(read) };
    if (!args.linux.length || !args.windows.length) console.error(`NOTE  no summary for ${['linux', 'windows'].filter(s => !args[s].length).join(' and ')}: nothing passed there, so no check is ready`);
    const status = computeStatus(inventory, coverage, summaries, { exists: file => existsSync(join(repoRoot, file)) });
    if (args.json) process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    else if (args.ready) process.stdout.write(status.checks.filter(c => c.ready).map(c => `${c.name}\n`).join(''));
    else if (args.check) console.log(formatCheck(status, args.check));
    else console.log(formatTable(status));
}
