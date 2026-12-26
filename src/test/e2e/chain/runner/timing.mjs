// Where a chain run's time goes (2.3 plan "features in less time", step 1): per step the seconds spent starting VS Code, resetting and
// marking the workspace, in fixed pauses (waitForTimeout, by caller), in polling waits (by caller, and whether they ended in success or ran
// to their deadline), waiting for the C# server, in dotnet commands, and the rest ("real work": clicks, typing, reads). Written into
// summary.json (`timing`) and as a table at the end of the run log. No Playwright import here (the unit test loads it).
//
// Exclusive time: a phase inside another (a pause inside a polling loop, a Locator.waitFor inside a lib helper) is recorded as an event
// with the kind it is nested in, and its time is counted once, by the outermost phase. Nesting is followed per async chain
// (AsyncLocalStorage); two waits running side by side (Promise.all) are both counted, which the steps rarely do.
import { AsyncLocalStorage } from 'node:async_hooks';
import { relative, sep } from 'node:path';

const als = new AsyncLocalStorage();
const e2eRoot = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

/** The kinds a step's time is split into (the rest is what none of them covers) */
export const KINDS = ['launch', 'reload', 'pause', 'poll-ok', 'poll-timeout', 'action', 'action-timeout', 'csharp', 'dotnet'];
/** The kinds of the runner's own work between steps */
export const RUNNER_KINDS = ['fixture', 'launch', 'warm', 'stop', 'mark', 'reset', 'restart', 'restore', 'checkpoint'];

/** The first frames of the stack in src/test/e2e that are not this file nor the runner's wrappers: { caller, origin } */
export function callSite(stack = new Error().stack, root = e2eRoot) {
    const frames = String(stack).split('\n').slice(1)
        .map(line => /\(?((?:file:\/\/)?\/[^():]+):(\d+):\d+\)?\s*$/.exec(line.trim()))
        .filter(Boolean)
        .map(m => ({ file: m[1].replace(/^file:\/\//, ''), line: Number(m[2]) }))
        .filter(f => f.file.startsWith(root) && !/node_modules/.test(f.file))
        .map(f => ({ ...f, rel: relative(root, f.file).split(sep).join('/') }))
        .filter(f => !/^chain\/runner\/(timing|steps)\.mjs$/.test(f.rel));
    const at = f => (f ? `${f.rel}:${f.line}` : '?');
    // origin: the chapter's own line (a side tour, a scenario file, its helpers or steps-lib) that led to the call
    const origin = frames.find(f => /^chain\/(side|scenario|helpers)\/|^chain\/steps-lib\.mjs$/.test(f.rel));
    return { caller: at(frames[0]), origin: origin ? at(origin) : at(frames[0]) };
}

export class Timing {
    constructor(now = () => Date.now()) {
        this.now = now;
        this.steps = [];
        this.runner = [];
        this.current = undefined;
    }

    /** A step starts: the phases from now on are its own until stepEnd */
    stepStart(step, chapter) {
        this.current = { step: String(step), chapter: String(chapter), started: this.now(), kinds: {}, pauses: [], polls: [], launches: [] };
    }

    /** The step is over (its budget or its end); returns its record */
    stepEnd(result) {
        const c = this.current;
        if (!c) return undefined;
        this.current = undefined;
        const seconds = (this.now() - c.started) / 1000;
        const covered = Object.values(c.kinds).reduce((a, b) => a + b, 0);
        const record = { step: c.step, chapter: c.chapter, result, seconds: round(seconds), kinds: mapValues(c.kinds, round), rest: round(Math.max(0, seconds - covered)), pauses: c.pauses, polls: c.polls, launches: c.launches, actionTimeouts: c.actionTimeouts ?? [] };
        this.steps.push(record);
        return record;
    }

    /**
     * Runs fn as a phase of `kind` (launch, reload, pause, poll, csharp, dotnet). A poll's kind becomes poll-ok or poll-timeout by `ok(result)`
     * (default: the result is truthy). detail: { ms, timeout, what } for the event. Outside a step the phase is not counted.
     */
    async phase(kind, fn, detail = {}, ok = result => !!result) {
        const parent = als.getStore();
        const c = this.current;
        const site = c ? callSite() : undefined;
        const t0 = this.now();
        let result;
        let threw = false;
        try {
            result = await als.run({ kind }, fn);
            return result;
        } catch (error) {
            threw = true;
            throw error;
        } finally {
            if (c && c === this.current) {
                const seconds = (this.now() - t0) / 1000;
                let counted = kind;
                if (kind === 'poll') counted = !threw && ok(result) ? 'poll-ok' : 'poll-timeout';
                // a Playwright action (click, innerText...) that threw: it waited its whole timeout (often swallowed by a .catch)
                if (kind === 'action') counted = threw ? 'action-timeout' : 'action';
                if (!parent) c.kinds[counted] = (c.kinds[counted] ?? 0) + seconds;
                // at: when it started, seconds after the step's start (the order of what a step waited for)
                const event = { ...site, at: round((t0 - c.started) / 1000), seconds: round(seconds), ...(parent ? { inside: parent.kind } : {}), ...detail };
                if (kind === 'pause') c.pauses.push(event);
                else if (kind === 'poll') c.polls.push({ ...event, ok: counted === 'poll-ok' });
                else if (kind === 'launch' || kind === 'reload') c.launches.push({ ...event, kind });
                else if (kind === 'action') { if (threw) (c.actionTimeouts ??= []).push(event); }
                else if (!parent) (c[kind] ??= []).push(event);
            }
        }
    }

    /** The runner's own work (outside the steps): { chapter, step, kind, seconds } */
    async runnerPhase(kind, chapter, step, fn) {
        const t0 = this.now();
        try { return await fn(); } finally { this.runner.push({ kind, chapter: String(chapter ?? '-'), ...(step ? { step: String(step) } : {}), seconds: round((this.now() - t0) / 1000) }); }
    }

    /** summary.json's `timing` */
    json(totalSeconds) {
        return { totalSeconds, perChapter: perChapter(this), steps: this.steps, runner: this.runner };
    }
}

const round = n => Math.round(n * 10) / 10;
const mapValues = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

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

/** The fixed pauses and polls summed by caller (origin line, callee line), longest first */
export function bySite(timing, which = 'pauses', { topLevelOnly = false } = {}) {
    const sums = new Map();
    for (const s of timing.steps) {
        for (const e of s[which]) {
            if (topLevelOnly && e.inside) continue;
            const key = `${e.origin} -> ${e.caller}${e.inside ? ` (inside ${e.inside})` : ''}${which === 'polls' ? (e.ok ? ' ok' : ' timeout') : ''}`;
            const v = sums.get(key) ?? { site: key, count: 0, seconds: 0, ms: new Set(), steps: new Set() };
            v.count++;
            v.seconds += e.seconds;
            if (e.ms !== undefined) v.ms.add(e.ms);
            if (e.timeout !== undefined) v.ms.add(e.timeout);
            v.steps.add(s.step);
            sums.set(key, v);
        }
    }
    return [...sums.values()].map(v => ({ ...v, seconds: round(v.seconds), ms: [...v.ms], steps: [...v.steps] })).sort((a, b) => b.seconds - a.seconds);
}

const pad = (s, n) => String(s).padEnd(n);
const num = (v, n = 7) => String(v === undefined ? '' : Math.round(v)).padStart(n);

/** The table at the end of the run log */
export function timingTable(timing) {
    const lines = ['', 'TIMING (seconds; step time split by kind, then the runner\'s own work between steps)'];
    const cols = [...KINDS, 'rest'];
    lines.push(`${pad('chapter', 24)}${num('steps', 6)}${num('step s')}${cols.map(k => num(k, k.length + 2)).join('')} | runner: ${RUNNER_KINDS.join(' ')}`);
    const total = { steps: 0, stepSeconds: 0, kinds: {}, rest: 0, runner: {} };
    for (const r of perChapter(timing)) {
        lines.push(`${pad(r.chapter, 24)}${num(r.steps, 6)}${num(r.stepSeconds)}${KINDS.map(k => num(r.kinds[k] ?? 0, k.length + 2)).join('')}${num(r.rest, 6)} | ${RUNNER_KINDS.map(k => `${k} ${Math.round(r.runner[k] ?? 0)}`).join(' ')}`);
        total.steps += r.steps; total.stepSeconds += r.stepSeconds; total.rest += r.rest;
        for (const [k, v] of Object.entries(r.kinds)) total.kinds[k] = (total.kinds[k] ?? 0) + v;
        for (const [k, v] of Object.entries(r.runner)) total.runner[k] = (total.runner[k] ?? 0) + v;
    }
    lines.push(`${pad('all', 24)}${num(total.steps, 6)}${num(total.stepSeconds)}${KINDS.map(k => num(total.kinds[k] ?? 0, k.length + 2)).join('')}${num(total.rest, 6)} | ${RUNNER_KINDS.map(k => `${k} ${Math.round(total.runner[k] ?? 0)}`).join(' ')}`);
    lines.push('', 'TIMING fixed pauses by caller (top 15, seconds, count, ms)');
    for (const v of bySite(timing, 'pauses').slice(0, 15)) lines.push(`${num(v.seconds, 6)} ${num(v.count, 4)}x ${pad(v.ms.join('/'), 12)} ${v.site}`);
    lines.push('', 'TIMING polling waits by caller (top 15, seconds, count, timeouts ms)');
    for (const v of bySite(timing, 'polls', { topLevelOnly: true }).slice(0, 15)) lines.push(`${num(v.seconds, 6)} ${num(v.count, 4)}x ${pad(v.ms.join('/'), 12)} ${v.site}`);
    return lines;
}

/** The run's one Timing (run.mjs, steps.mjs and the Playwright patch share it) */
export const timing = new Timing();

/**
 * Patches Playwright's Page/Frame.waitForTimeout (a fixed pause) and Locator.waitFor (a polling wait) once, from a window of the run:
 * every caller of the chain, lib.mjs and the helpers is measured without a change to them.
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
        if (als.getStore()?.kind === 'pause') return original.call(this, ms);
        return t.phase('pause', () => original.call(this, ms), { ms });
    };
    patch(Object.getPrototypeOf(win), 'waitForTimeout', pause);
    patch(Object.getPrototypeOf(win.mainFrame()), 'waitForTimeout', pause);
    // a locator's actions and reads wait for their element up to their timeout (30 s by default): measured, and recorded when they
    // throw (a `.innerText().catch(() => '')` on an element that is not there is a hidden 30 s wait)
    for (const name of ['click', 'dblclick', 'hover', 'fill', 'press', 'type', 'check', 'innerText', 'textContent', 'getAttribute', 'inputValue', 'boundingBox', 'evaluate', 'evaluateAll', 'allInnerTexts', 'allTextContents', 'isChecked', 'selectOption', 'focus', 'scrollIntoViewIfNeeded']) {
        patch(Object.getPrototypeOf(win.locator('body')), name, original => function (...args) {
            if (als.getStore()) return original.apply(this, args);
            const timeout = args.find(a => a && typeof a === 'object' && 'timeout' in a)?.timeout;
            return t.phase('action', () => original.apply(this, args), { what: `locator.${name}`, ...(timeout !== undefined ? { timeout } : {}) });
        });
    }
    patch(Object.getPrototypeOf(win.locator('body')), 'waitFor', original => function (options) {
        return t.phase('poll', () => original.call(this, options).then(() => true), { timeout: options?.timeout, what: `locator.waitFor ${options?.state ?? 'visible'}` });
    });
}

/** ctx.L for a step: lib.mjs with its starts and its waiting helpers measured (the helpers and chapters reach lib through ctx.L) */
export function timedLib(L, t = timing) {
    const polls = ['waitForToast', 'waitForNotification', 'findFrame', 'settle', 'modal', 'quickInput', 'pickQuick', 'waitForInputPrompt', 'openSolutionExplorer', 'waitForFileContent', 'answerInput', 'answerInputBox', 'answerFileDialog'];
    // settle and pickQuick end without a value that says whether they waited in vain: counted as a success unless they throw
    const okAlways = new Set(['settle', 'pickQuick', 'answerInput', 'answerInputBox', 'answerFileDialog']);
    const launches = ['launch', 'installExtension', 'displayLanguage', 'chinese'];
    const wrapped = { ...L };
    for (const name of polls) {
        if (typeof L[name] !== 'function') continue;
        // the helpers' limit is their last numeric argument, in seconds (waitForToast(win, pattern, 8))
        const limit = args => { const n = [...args].reverse().find(a => typeof a === 'number'); return n === undefined ? undefined : (name === 'settle' ? n : n * 1000); };
        wrapped[name] = (...args) => t.phase('poll', () => L[name](...args), { what: name, timeout: limit(args) },result => okAlways.has(name) || (name === 'waitForFileContent' ? !!result?.ok : !!result));
    }
    for (const name of launches) {
        if (typeof L[name] === 'function') wrapped[name] = (...args) => t.phase('launch', () => L[name](...args), { what: name });
    }
    return wrapped;
}
