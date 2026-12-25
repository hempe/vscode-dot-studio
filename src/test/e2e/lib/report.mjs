// What a check reports: a check's PASS or FAIL line, parts that fail on their own with a screenshot (PARTS=a,b runs some of them).
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { shotsDir } from './env.mjs';
import { startWatchdog, state } from './watchdog.mjs';

export function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${detail}`}`);
    if (!ok) process.exitCode = 1;
}

// The same path, also when one spells the drive letter in lower case (VS Code's Uri.fsPath: c:\...) and the other
// in upper case (node, the shell: C:\...); only the drive letter, the rest must match as it is
export const samePath = (a, b) => typeof a === 'string' && typeof b === 'string'
    && a.replace(/^[a-z]:/i, d => d.toUpperCase()) === b.replace(/^[a-z]:/i, d => d.toUpperCase());

const partShot = name => join(shotsDir, `pw-fail-${name.replace(/[^\w]+/g, '-')}.png`);

/** The screenshot of the running part's failure while its window is still open: call it before closing a window that a part launched
 *  itself (part's own screenshot comes after that and would find the window gone) */
export async function screenshotFailure(win) {
    if (state.currentPart) await win.screenshot({ path: partShot(state.currentPart) }).catch(() => {});
}

/** Runs a part of a check; an exception counts as a failed check (with its first line) instead of ending the run. PARTS=a,b in the environment runs only the parts whose names contain a or b. Starts the watchdog. */
export async function part(name, fn) {
    // PARTS=a,b runs only the parts whose names contain one of them
    if (process.env.PARTS && !process.env.PARTS.split(',').some(wanted => name.includes(wanted))) return;
    startWatchdog();
    state.currentPart = name;
    rmSync(partShot(name), { force: true }); // one of an earlier run
    try {
        await fn();
    } catch (e) {
        const shot = partShot(name);
        if (!existsSync(shot)) await state.lastWindow?.screenshot({ path: shot }).catch(() => {});
        check(`${name}: ran through`, false, `${String(e?.message ?? e).split('\n')[0]} (screenshot ${shot})`);
    } finally {
        state.currentPart = undefined;
    }
}
