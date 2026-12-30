// ctx.waitFor's loop (steps.mjs): polls a condition until it is truthy or the time is up. A condition that never answers (a Playwright
// call without a timeout of its own, such as locator.count() in a webview frame that has no document yet) ends the wait too: it counts as
// "no" once it has run HUNG_GRACE_MS past the wait's end, and `onHung` says so. Without that one such call held a step until its budget
// was used up, with no line saying where (S-editorconfig.1 on Linux CI, runs 51855894645 and 52806346401: 120 s, the designer never opened).

/** How long a condition may still run after the wait's end before it counts as hung */
export const HUNG_GRACE_MS = 5000;

/**
 * True once `condition` answered truthy within `seconds`, false when the time is up (or the condition hung). A condition that throws is
 * a "no". `stopped()` true ends the wait by throwing (the step is over).
 */
export async function poll(condition, seconds, interval, { stopped = () => false, stopMessage = 'the step is over', onHung = () => { }, graceMs = HUNG_GRACE_MS } = {}) {
    const end = Date.now() + seconds * 1000;
    for (;;) {
        if (stopped()) throw new Error(stopMessage);
        let timer;
        const hung = Symbol('hung');
        const answer = await Promise.race([
            Promise.resolve().then(condition).catch(() => false),
            new Promise(resolve => { timer = setTimeout(() => resolve(hung), Math.max(end - Date.now(), 0) + graceMs); }),
        ]);
        clearTimeout(timer);
        if (answer === hung) {
            onHung(seconds);
            return false;
        }
        if (answer) return true;
        if (Date.now() >= end) return false;
        await new Promise(resolve => setTimeout(resolve, interval));
    }
}
