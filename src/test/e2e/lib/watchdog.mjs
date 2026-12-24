// The hang watchdog and the answer to run-check.mjs's time budget. Not started by importing: launch() and part() start it
// (startWatchdog), the chain starts it without the hang limit (its steps have budgets of their own).
import { _electron as electron } from 'playwright-core';
import { join } from 'node:path';
import { shotsDir } from './env.mjs';

/** What the watchdog reports: the window of the last launch (for a screenshot) and the part that runs (set by launch() and part()) */
export const state = { lastWindow: undefined, currentPart: undefined };

/**
 * Hang watchdog. Keyboard and mouse input (keyboard.press, mouse.click) has no timeout in Playwright: when VS Code never answers one,
 * the check waits until CI cancels the job at 30 minutes, without a screenshot or a word on where it stopped (check-publish.mjs and
 * check-refactor-pull-up.mjs, 2026-12-15). A Playwright call still running after HANG_LIMIT seconds (default 300; no check waits
 * that long in one call) ends the check as failed, naming the call, its place in the check and the part, with a screenshot when
 * the window still takes one. Playwright's client instrumentation is internal API; without it there is no watchdog.
 */
const pendingCalls = new Map();
/** file:line of the check's (or a helper's: lib.mjs, lib-*.mjs, a module of lib/) line that made the call */
export const callSite = frames => {
    const frame = (frames ?? []).find(f => /[\\/](check-[^\\/]*|lib[^\\/]*|lib[\\/][^\\/]+)\.mjs$/.test(f.file ?? ''));
    return frame ? `${frame.file.replace(/^.*[\\/]/, '')}:${frame.line}` : '?';
};

let started = false;

/** What a check ends itself when run-check.mjs ends it over its budget (async, done within BUDGET_CLEANUP_MS): processes that are not
 *  below the check's own process, which run-check.mjs kills, e.g. Aspire's DCP, which detaches from the AppHost that starts it */
const budgetCleanups = [];
export const BUDGET_CLEANUP_MS = 40000;
export function onBudget(cleanup) {
    budgetCleanups.push(cleanup);
}

/**
 * Starts the watchdog once per process (later calls do nothing): the hang limit (`hangSeconds`, default HANG_LIMIT or 300; 0 or
 * Infinity: none) and the answer to run-check.mjs's budget message. launch() and part() call it; call it yourself before them for
 * other options (the chain: `{ hangSeconds: 0 }`).
 */
export function startWatchdog({ hangSeconds = Number(process.env.HANG_LIMIT ?? 300) } = {}) {
    if (started) return;
    started = true;
    const hangLimit = hangSeconds * 1000;
    if (hangLimit > 0 && Number.isFinite(hangLimit)) {
        electron._instrumentation?.addListener?.({
            onApiCallBegin: (zone, data) => pendingCalls.set(zone, { name: zone.apiName || `${data?.type}.${data?.method}`, at: callSite(zone.frames), since: Date.now(), part: state.currentPart }),
            onApiCallEnd: zone => pendingCalls.delete(zone),
        });
        setInterval(async () => {
            const hung = [...pendingCalls.values()].find(call => Date.now() - call.since > hangLimit);
            if (!hung) return;
            console.log(`FAIL  hung: ${hung.name} (${hung.at}) has not returned for ${Math.round((Date.now() - hung.since) / 1000)} s${hung.part ? ` in the part "${hung.part}"` : ''}`);
            pendingCalls.clear();
            const shot = join(shotsDir, `pw-hung-${(hung.part ?? 'check').replace(/[^\w]+/g, '-')}.png`);
            await Promise.race([state.lastWindow?.screenshot({ path: shot }).then(() => console.log(`      screenshot ${shot}`)), new Promise(r => setTimeout(r, 15000))]).catch(() => {});
            process.exit(1);
        }, 10000).unref();
    }

    // run-check.mjs: the check's time budget (budgets.json) is used up. Say the part and the Playwright calls still waiting, take a
    // screenshot, run the check's own cleanups (onBudget) and exit; run-check.mjs then kills VS Code and what else the check started
    // (it waits up to 60 s for this)
    if (process.send) {
        process.on('message', async message => {
            if (message?.type !== 'budget') return;
            process.send({ type: 'budget-taken' });
            const calls = [...pendingCalls.values()].map(call => `${call.name} (${call.at}, ${Math.round((Date.now() - call.since) / 1000)} s)`);
            console.log(`FAIL  time budget of ${message.minutes} min used up${state.currentPart ? ` in the part "${state.currentPart}"` : ''}; ${calls.length ? `waiting on ${calls.join(', ')}` : 'no Playwright call running'}`);
            const shot = join(shotsDir, `pw-budget-${(process.argv[1] ?? 'check').replace(/^.*[\\/]/, '').replace(/[^\w]+/g, '-')}.png`);
            await Promise.race([state.lastWindow?.screenshot({ path: shot, timeout: 15000 }).then(() => console.log(`      screenshot ${shot}`)), new Promise(r => setTimeout(r, 20000))]).catch(() => {});
            if (budgetCleanups.length) {
                const done = Promise.allSettled(budgetCleanups.map(cleanup => Promise.resolve().then(cleanup)))
                    .then(results => results.filter(r => r.status === 'rejected').forEach(r => console.log(`      cleanup failed: ${r.reason?.message ?? r.reason}`)));
                if (await Promise.race([done.then(() => true), new Promise(r => setTimeout(r, BUDGET_CLEANUP_MS))]) !== true) console.log(`      the cleanup did not finish in ${BUDGET_CLEANUP_MS / 1000} s`);
            }
            process.exit(1);
        });
        process.channel?.unref(); // the channel must not keep a finished check running
    }
}
