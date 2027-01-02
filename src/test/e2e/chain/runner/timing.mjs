// Where a chain run's time goes (2.3 plan "features in less time", step 1; on in every run). Per step the seconds spent starting VS Code,
// reloading its window, in fixed pauses (waitForTimeout), in polling waits (ended in success, or ran to their limit), in the tree's quiet
// waits (settle, expandPath), in Playwright actions (and actions that ran into their timeout, often swallowed by a `.catch`), waiting
// for the C# server, in dotnet commands, and the rest; between steps the runner's own work (fixture, launch, mark, reset, restore).
// summary.json gets it as `timing`, the run log a table and the top time sinks at its end (README.md, "Where the time goes"), CI's job
// summary the same as Markdown. No Playwright import here (chainTiming.test.ts loads it).
//
// Exclusive time: a wait inside another (a pause inside a polling loop, a locator wait inside a lib helper) is counted once, by the
// outermost; nesting is followed per async chain (AsyncLocalStorage). Two waits side by side (Promise.all) are both counted, which the
// steps rarely do. Events are summed per step and call site, so summary.json stays small.
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';

const als = new AsyncLocalStorage();
// the call sites need the frames up to the chapter's line (lib helpers call each other a few levels deep)
if (Error.stackTraceLimit < 30) Error.stackTraceLimit = 30;
const e2eRoot = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');

/** The kinds a step's time is split into (the rest is what none of them covers: node code, file reads, Playwright reads) */
export const KINDS = ['launch', 'reload', 'pause', 'poll-ok', 'poll-timeout', 'settle', 'action', 'action-timeout', 'csharp', 'dotnet'];
/** The kinds of the runner's own work between steps */
export const RUNNER_KINDS = ['fixture', 'launch', 'warm', 'stop', 'mark', 'reset', 'restart', 'restore', 'checkpoint'];
/** A locator wait or action that ran this long into its limit gets a WARN line (a swallowed wait is a hidden fixed wait) */
export const WARN_SECONDS = 2;
/** A wait that took this long (a poll that came through late, a tree's settle, a reload, a dotnet command) gets a SLOW line: where a
 *  step stood still, also when it passed */
export const SLOW_SECONDS = 5;

/** The first frames of the stack in src/test/e2e that are not this file nor the runner's wrappers: { caller, origin } */
export function callSite(stack = new Error().stack, root = e2eRoot) {
    // Windows' frames are D:\a\...\tree.mjs:245:19 or file:///D:/a/.../tree.mjs:245:19 (and the root /D:/a/... from a URL): compared with
    // forward slashes, without the slash before the drive and the drive's case (no call site at all on Windows before 2026-12-30)
    const norm = path => (/^file:/.test(path) ? decodeURI(path.replace(/^file:\/\//, '')) : path).replace(/\\/g, '/').replace(/^\/(?=[A-Za-z]:)/, '').replace(/^[a-z](?=:)/, d => d.toUpperCase());
    const base = norm(root);
    const frames = String(stack).split('\n').slice(1)
        .map(line => /\(?((?:file:\/\/)?(?:\/?[A-Za-z]:)?[\\/][^():]+):(\d+):\d+\)?\s*$/.exec(line.trim()))
        .filter(Boolean)
        .map(m => ({ file: norm(m[1]), line: Number(m[2]) }))
        .filter(f => f.file.startsWith(`${base}/`) && !/node_modules/.test(f.file))
        .map(f => ({ ...f, rel: f.file.slice(base.length + 1) }))
        .filter(f => !/^chain\/runner\/(timing|steps)\.mjs$/.test(f.rel));
    const at = f => (f ? `${f.rel}:${f.line}` : '?');
    // origin: the chapter's own line (a side tour, a scenario file, its helpers or steps-lib) that led to the call
    const origin = frames.find(f => /^chain\/(side|scenario|helpers)\/|^chain\/steps-lib\.mjs$/.test(f.rel));
    return { caller: at(frames[0]), origin: origin ? at(origin) : at(frames[0]) };
}

const round = n => Math.round(n * 10) / 10;
const mapValues = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

export class Timing {
    constructor(now = () => Date.now(), { warn = line => console.log(line) } = {}) {
        this.now = now;
        this.warn = warn;
        this.steps = [];
        this.runner = [];
        this.current = undefined;
    }

    /** A step starts: the phases from now on are its own until stepEnd */
    stepStart(step, chapter) {
        this.current = { step: String(step), chapter: String(chapter), started: this.now(), kinds: {}, sites: new Map(), open: new Set() };
    }

    /** The step is over (its budget or its end); returns its record */
    stepEnd(result) {
        const c = this.current;
        if (!c) return undefined;
        this.current = undefined;
        // a step past its budget: the waits still running, outermost first, say where it stood (a wait without a limit that never
        // came back, such as S-templates.4 on Windows CI run 52785300314, left no other line)
        if (result === 'budget') {
            for (const open of c.open) {
                const { caller, origin } = callSite(open.here?.stack);
                this.warn(`STUCK ${c.step}: ${open.what ?? open.kind} still running after ${round((this.now() - open.t0) / 1000)} s at ${origin}${caller !== origin ? ` -> ${caller}` : ''}`);
            }
        }
        const seconds = (this.now() - c.started) / 1000;
        const covered = Object.values(c.kinds).reduce((a, b) => a + b, 0);
        const sites = [...c.sites.values()].map(v => ({ ...v, s: round(v.s), max: round(v.max) })).sort((a, b) => b.s - a.s);
        const record = { step: c.step, chapter: c.chapter, result, seconds: round(seconds), kinds: mapValues(c.kinds, round), rest: round(Math.max(0, seconds - covered)), sites };
        this.steps.push(record);
        return record;
    }

    /**
     * Runs fn as a phase of `kind` (launch, reload, pause, poll, settle, action, csharp, dotnet). A poll's kind becomes poll-ok or
     * poll-timeout by `ok(result)` (default: truthy), an action's action-timeout when it throws. detail: { ms, timeout, what }.
     * Outside a step nothing is counted.
     */
    async phase(kind, fn, detail = {}, ok = result => !!result) {
        const parent = als.getStore();
        const c = this.current;
        const t0 = this.now();
        // the call site, taken now (the stack after the await is another); V8 formats it only when read
        const here = c ? new Error() : undefined;
        // CHAIN_SHOT_SLOW=<s>: a screenshot of what the window shows while an outermost wait is still running after s seconds
        const shot = c && !parent && this.onSlow && this.slowAfter && kind !== 'pause'
            ? setTimeout(() => { void Promise.resolve(this.onSlow(c.step, detail.what ?? kind)).catch(() => {}); }, this.slowAfter * 1000) : undefined;
        const open = c ? { kind, what: detail.what, t0, here } : undefined;
        if (open) c.open.add(open);
        let result;
        let threw = false;
        try {
            result = await als.run({ kind }, fn);
            return result;
        } catch (error) {
            threw = true;
            throw error;
        } finally {
            if (shot) clearTimeout(shot);
            if (open) c.open.delete(open);
            if (c && c === this.current) this.count(c, kind, parent, t0, detail, threw, result, ok, here);
        }
    }

    count(c, kind, parent, t0, detail, threw, result, ok, here) {
        const seconds = (this.now() - t0) / 1000;
        let counted = kind;
        if (kind === 'poll') counted = !threw && ok(result) ? 'poll-ok' : 'poll-timeout';
        // a Playwright action (click, innerText...) that threw: it waited for its whole timeout
        if (kind === 'action') counted = threw ? 'action-timeout' : 'action';
        if (!parent) c.kinds[counted] = (c.kinds[counted] ?? 0) + seconds;
        // the sites: everything but actions that went through (they are the step's own work, only summed)
        if (counted === 'action') {
            // an action that went through but waited long for its element (a row that shows only after the tree redrew)
            if (!parent && seconds >= SLOW_SECONDS) {
                const { caller, origin } = callSite(here?.stack);
                this.warn(`SLOW  ${c.step}: ${detail.what} took ${round(seconds)} s (waiting for its element) at ${origin}${caller !== origin ? ` -> ${caller}` : ''}`);
            }
            return;
        }
        const { caller, origin } = callSite(here?.stack);
        const key = `${counted}|${origin}|${caller}|${detail.what ?? ''}|${parent?.kind ?? ''}`;
        const site = c.sites.get(key) ?? { kind: counted, origin, caller, ...(detail.what ? { what: detail.what } : {}), ...(parent ? { inside: parent.kind } : {}), n: 0, s: 0, max: 0, at: round((t0 - c.started) / 1000) };
        site.n++;
        site.s += seconds;
        site.max = Math.max(site.max, seconds);
        const limit = detail.ms ?? detail.timeout;
        if (limit !== undefined) site.limit = limit;
        c.sites.set(key, site);
        const where = `${origin}${caller !== origin ? ` -> ${caller}` : ''}`;
        // a locator wait or an action that ran into its limit: the line says where (a `.catch(() => {})` hides it otherwise)
        if (!parent && (counted === 'action-timeout' || (counted === 'poll-timeout' && /^locator\./.test(detail.what ?? ''))) && seconds >= WARN_SECONDS) {
            this.warn(`WARN  ${c.step}: ${detail.what} ran into its limit${limit !== undefined ? ` (${limit} ms)` : ''} after ${round(seconds)} s at ${where}`);
        } else if (!parent && seconds >= SLOW_SECONDS && counted !== 'pause') {
            const how = counted === 'poll-timeout' ? 'ran to its limit after' : counted === 'poll-ok' ? 'came through after' : 'took';
            this.warn(`SLOW  ${c.step}: ${detail.what ?? counted} ${how} ${round(seconds)} s${limit !== undefined ? ` (limit ${limit} ms)` : ''} at ${where}`);
        } else if (!parent && seconds >= SLOW_SECONDS) {
            this.warn(`SLOW  ${c.step}: a fixed pause of ${round(seconds)} s at ${where}`);
        }
    }

    /** The runner's own work (outside the steps): { chapter, step, kind, seconds } */
    async runnerPhase(kind, chapter, step, fn) {
        const t0 = this.now();
        try { return await fn(); } finally { this.runner.push({ kind, chapter: String(chapter ?? '-'), ...(step ? { step: String(step) } : {}), seconds: round((this.now() - t0) / 1000) }); }
    }

    /** summary.json's `timing` */
    json(totalSeconds) {
        return { totalSeconds, perChapter: perChapter(this), top: topSinks(this, 15), steps: this.steps, runner: this.runner };
    }
}

/** Per chapter: steps, step seconds split by kind, the runner's seconds by kind */
export function perChapter(timing) {
    const out = new Map();
    const row = chapter => {
        if (!out.has(chapter)) out.set(chapter, { chapter, steps: 0, stepSeconds: 0, kinds: {}, rest: 0, runner: {} });
        return out.get(chapter);
    };
    for (const s of timing.steps) {
        const r = row(s.chapter);
        r.steps++;
        r.stepSeconds += s.seconds;
        r.rest += s.rest;
        for (const [k, v] of Object.entries(s.kinds)) r.kinds[k] = (r.kinds[k] ?? 0) + v;
    }
    for (const p of timing.runner) {
        const r = row(p.chapter);
        r.runner[p.kind] = (r.runner[p.kind] ?? 0) + p.seconds;
    }
    return [...out.values()].map(r => ({ ...r, stepSeconds: round(r.stepSeconds), rest: round(r.rest), kinds: mapValues(r.kinds, round), runner: mapValues(r.runner, round) }));
}

/**
 * The longest time sinks: a call site's waits of one kind summed over the run (only outermost waits: their time is the step's), the
 * runner's work per kind and chapter, a step's rest. [{ kind, where, n, s, limit, steps }]
 */
export function topSinks(timing, count = 15) {
    const sums = new Map();
    const add = (kind, where, seconds, n = 1, limit, step) => {
        const key = `${kind}|${where}|${limit ?? ''}`;
        const v = sums.get(key) ?? { kind, where, n: 0, s: 0, ...(limit !== undefined ? { limit } : {}), steps: [] };
        v.n += n;
        v.s += seconds;
        if (step && !v.steps.includes(step)) v.steps.push(step);
        sums.set(key, v);
    };
    for (const s of timing.steps) {
        for (const e of s.sites) if (!e.inside) add(e.kind, `${e.origin}${e.caller !== e.origin ? ` -> ${e.caller}` : ''}${e.what ? ` ${e.what}` : ''}`, e.s, e.n, e.limit, s.step);
        if (s.rest > 0) add('rest', s.step, s.rest, 1, undefined, s.step);
    }
    for (const r of timing.runner) add(`runner ${r.kind}`, r.chapter, r.seconds, 1, undefined, r.step);
    return [...sums.values()].map(v => ({ ...v, s: round(v.s) })).sort((a, b) => b.s - a.s).slice(0, count);
}

const pad = (s, n) => String(s).padEnd(n);
const num = (v, n = 7) => String(typeof v === 'number' ? Math.round(v) : v ?? '').padStart(n);
const totals = rows => {
    const total = { chapter: 'all', steps: 0, stepSeconds: 0, kinds: {}, rest: 0, runner: {} };
    for (const r of rows) {
        total.steps += r.steps; total.stepSeconds += r.stepSeconds; total.rest += r.rest;
        for (const [k, v] of Object.entries(r.kinds)) total.kinds[k] = (total.kinds[k] ?? 0) + v;
        for (const [k, v] of Object.entries(r.runner)) total.runner[k] = (total.runner[k] ?? 0) + v;
    }
    return total;
};

/** The table at the end of the run log: per chapter (and all) the step seconds by kind and the runner's work, then the top sinks */
export function timingTable(timing, count = 15) {
    const rows = perChapter(timing);
    const lines = ['', 'TIMING seconds per chapter: step time by kind (rest: none of them), then the runner\'s own work between steps'];
    lines.push(`${pad('chapter', 24)}${num('steps', 6)}${num('step s')}${[...KINDS, 'rest'].map(k => num(k, k.length + 2)).join('')} | runner`);
    for (const r of [...rows, totals(rows)]) {
        const runner = RUNNER_KINDS.filter(k => r.runner[k]).map(k => `${k} ${Math.round(r.runner[k])}`).join(', ');
        lines.push(`${pad(r.chapter, 24)}${num(r.steps, 6)}${num(r.stepSeconds)}${KINDS.map(k => num(r.kinds[k] ?? 0, k.length + 2)).join('')}${num(r.rest, 6)} | ${runner}`);
    }
    lines.push('', `TIMING top ${count} time sinks (seconds, count, kind, limit ms, where: chapter line -> callee, steps)`);
    for (const v of topSinks(timing, count)) lines.push(`${num(v.s, 6)} ${num(v.n, 4)}x ${pad(v.kind, 15)} ${pad(v.limit ?? '', 7)} ${v.where}  ${v.steps.slice(0, 6).join(',')}${v.steps.length > 6 ? ',...' : ''}`);
    return lines;
}

/** The same as Markdown (CI's job summary, $GITHUB_STEP_SUMMARY) */
export function timingMarkdown(timing, title = 'Where the time went', count = 15) {
    const rows = perChapter(timing);
    const all = totals(rows);
    const cols = KINDS.filter(k => all.kinds[k]);
    const lines = [`### ${title}`, '', `| chapter | steps | step s | ${cols.join(' | ')} | rest | runner |`, `|---|---:|---:|${cols.map(() => '---:|').join('')}---:|---|`];
    for (const r of [...rows, all]) {
        lines.push(`| ${r.chapter} | ${r.steps} | ${Math.round(r.stepSeconds)} | ${cols.map(k => Math.round(r.kinds[k] ?? 0)).join(' | ')} | ${Math.round(r.rest)} | ${RUNNER_KINDS.filter(k => r.runner[k]).map(k => `${k} ${Math.round(r.runner[k])}`).join(', ')} |`);
    }
    lines.push('', '| s | count | kind | limit ms | where | steps |', '|---:|---:|---|---:|---|---|');
    for (const v of topSinks(timing, count)) lines.push(`| ${Math.round(v.s)} | ${v.n} | ${v.kind} | ${v.limit ?? ''} | \`${v.where.replace(/\|/g, '/')}\` | ${v.steps.slice(0, 6).join(', ')} |`);
    return `${lines.join('\n')}\n`;
}

/** The run's one Timing (run.mjs, steps.mjs and the Playwright patch share it) */
export const timing = new Timing();

/**
 * Patches Playwright's Page/Frame.waitForTimeout (a fixed pause), Locator.waitFor (a polling wait) and a locator's actions and reads
 * (they wait for their element up to their timeout, 30 s by default) once, from a window of the run: every caller of the chain,
 * lib.mjs and the helpers is measured without a change to them.
 */
export function instrumentPlaywright(win, t = timing) {
    const patch = (proto, name, wrap) => {
        if (!proto || proto[`__timed_${name}`]) return;
        const original = proto[name];
        if (typeof original !== 'function') return;
        proto[name] = wrap(original);
        proto[`__timed_${name}`] = true;
    };
    const pause = original => function (ms) {
        if (als.getStore()?.kind === 'pause' || !t.current) return original.call(this, ms);
        return t.phase('pause', () => original.call(this, ms), { ms });
    };
    patch(Object.getPrototypeOf(win), 'waitForTimeout', pause);
    patch(Object.getPrototypeOf(win.mainFrame()), 'waitForTimeout', pause);
    const locator = Object.getPrototypeOf(win.locator('body'));
    for (const name of ['click', 'dblclick', 'hover', 'fill', 'press', 'type', 'check', 'innerText', 'textContent', 'getAttribute', 'inputValue', 'boundingBox', 'evaluate', 'evaluateAll', 'allInnerTexts', 'allTextContents', 'isChecked', 'selectOption', 'focus', 'scrollIntoViewIfNeeded']) {
        patch(locator, name, original => function (...args) {
            // inside another wait (its time is that one's) or outside a step: as it was
            if (als.getStore() || !t.current) return original.apply(this, args);
            const timeout = args.find(a => a && typeof a === 'object' && 'timeout' in a)?.timeout;
            return t.phase('action', () => original.apply(this, args), { what: `locator.${name}`, timeout: timeout ?? 30000 });
        });
    }
    patch(locator, 'waitFor', original => function (options) {
        if (!t.current) return original.call(this, options);
        return t.phase('poll', () => original.call(this, options).then(() => true), { what: `locator.waitFor ${options?.state ?? 'visible'}`, timeout: options?.timeout ?? 30000 });
    });
}

/** ctx.L for a step: lib.mjs with its starts and its waiting helpers measured (the helpers and chapters reach lib through ctx.L) */
export function timedLib(L, t = timing) {
    const polls = ['waitForToast', 'waitForNotification', 'findFrame', 'modal', 'quickInput', 'quickItems', 'pickQuick', 'waitForInputPrompt', 'openSolutionExplorer', 'waitForFileContent', 'answerInput', 'answerInputBox', 'answerFileDialog'];
    // they end without a value that says whether they waited in vain: a success unless they throw
    const okAlways = new Set(['pickQuick', 'answerInput', 'answerInputBox', 'answerFileDialog']);
    const quiet = ['settle', 'expandPath'];
    const launches = ['launch', 'installExtension', 'displayLanguage', 'chinese'];
    const wrapped = { ...L };
    // the helpers' limit is their last numeric argument, in seconds (waitForToast(win, pattern, 8)); quickItems' default 15 s
    const limit = (name, args) => {
        const n = [...args].reverse().find(a => typeof a === 'number');
        return n === undefined ? (name === 'quickItems' || name === 'quickInput' ? 15000 : undefined) : n * 1000;
    };
    for (const name of polls) {
        if (typeof L[name] !== 'function') continue;
        const ok = result => okAlways.has(name) || (name === 'waitForFileContent' ? !!result?.ok : name === 'quickItems' ? result?.length > 0 : !!result);
        wrapped[name] = (...args) => t.phase('poll', () => L[name](...args), { what: name, timeout: limit(name, args) }, ok);
    }
    for (const name of quiet) {
        if (typeof L[name] === 'function') wrapped[name] = (...args) => t.phase('settle', () => L[name](...args), { what: name });
    }
    for (const name of launches) {
        if (typeof L[name] === 'function') wrapped[name] = (...args) => t.phase('launch', () => L[name](...args), { what: name });
    }
    return wrapped;
}
