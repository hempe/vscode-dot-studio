// Waiting for the thing, never for a fixed time (docs/roadmap.md 1.6): Playwright's `expect` (from @playwright/test, the same version
// as playwright-core, installed only here) with the checks' own reporting. A check that sleeps 1.5 s and then reads the state once fails
// on a slow runner as soon as the state takes 1.6 s; these wait until it is so, up to a deadline, and report through `check()` of lib.mjs
// (PASS/FAIL line, exit code), so a failed expectation is a failed check with expect's message, not an exception that ends the check.
//
// - `expect`: Playwright's, with a 5 s default timeout for `expect(locator).toBeVisible()`-style assertions and `expect.poll`. A long
//   step passes its own (`{ timeout: 60000 }`). `toPass` has no default timeout in Playwright (it retries forever): always pass one
//   (`noFixedWaits.test.ts` fails on a `toPass(` without `timeout`).
// - `verify(name, async () => { await expect(...)... })`: runs the assertions and reports them as one check.
// - `checkEventually(name, probe, ok?, { timeout, detail })`: polls `probe()` (expect.poll) until `ok(value)` holds (default: truthy);
//   the check fails with the last value (or `detail(value)`) when it does not within the timeout.
// - `passes(name, fn, { timeout })`: `expect(fn).toPass()` with a timeout, reported as one check.
// The per-check budget (budgets.json, run-check.mjs) stays the outer net.
import { expect as playwrightExpect } from '@playwright/test';
import { check } from './lib/report.mjs';

/** The default timeout of `expect` and `expect.poll` in the checks (ms); `toPass` gets it from `passes` */
export const DEFAULT_TIMEOUT = 5000;

export const expect = playwrightExpect.configure({ timeout: DEFAULT_TIMEOUT });

/** expect's message on one line: without colours, the lines joined, the call log's "waiting for" lines kept short */
export function oneLine(error) {
    // eslint-disable-next-line no-control-regex
    const text = String(error?.message ?? error).replace(/\x1b\[[0-9;]*m/g, '');
    return text.split('\n').map(line => line.trim()).filter(Boolean).join(' | ').slice(0, 1000);
}

/** Runs `assertions` (expect calls); reports `name` as passed, or as failed with expect's message. Resolves to whether it passed */
export async function verify(name, assertions) {
    try {
        await assertions();
        check(name, true);
        return true;
    } catch (error) {
        check(name, false, oneLine(error));
        return false;
    }
}

/**
 * Polls `probe()` until `ok(value)` is true (default: the value is truthy), up to `timeout` ms (default 5 s), and reports it as the check
 * `name`; a failure names the last value (`detail(value)`, default JSON). Resolves to `{ ok, value }` with the last value read.
 */
export async function checkEventually(name, probe, ok = Boolean, { timeout = DEFAULT_TIMEOUT, detail = value => JSON.stringify(value) ?? String(value), intervals } = {}) {
    let value;
    let thrown;
    let passed = false;
    try {
        await expect.poll(async () => {
            try { value = await probe(); thrown = undefined; } catch (error) { thrown = error; return false; }
            return !!await ok(value);
        }, { timeout, ...(intervals ? { intervals } : {}) }).toBe(true);
        passed = true;
    } catch { /* said below */ }
    check(name, passed, passed ? '' : `${thrown ? `threw ${oneLine(thrown)}` : detail(value)} (not so within ${timeout / 1000} s)`);
    return { ok: passed, value };
}

/** `expect(fn).toPass()` with a timeout (Playwright's has none), reported as the check `name` */
export function passes(name, fn, { timeout = DEFAULT_TIMEOUT, intervals } = {}) {
    return verify(name, () => expect(fn).toPass({ timeout, ...(intervals ? { intervals } : {}) }));
}
