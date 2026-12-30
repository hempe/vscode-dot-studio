// Where the workspace goes after a step that failed (or a detour). A normal step: back to the last mark, the state it started from.
// A clean-up step (`cleanup: '<step>'`, the first step of the scene it undoes): to the state before that step, the one the clean-up
// aims at, with the processes started since then killed; going back to its own start would keep exactly what it should have removed
// (7.8's Contoso.slnLaunch.user and "Startup" profile, and 7.41-7.44 failed after it). Pure: chainRunner.test.ts loads it.

/** Notes where a step starts: the mark the workspace is at and the processes below VS Code (`before`, a Set of pids) */
export function noteStart(starts, step, { mark, before }) {
    starts.set(String(step.id), { mark, before });
}

/**
 * The reset after `step`: { mark, before, cleanup?, note? }. `lastMark` and `before` are the step's own start; `starts` what noteStart
 * kept for the chapter's steps so far. A detour always goes back to its own start.
 */
export function resetTarget(step, { lastMark, before, starts }) {
    if (step.cleanup === undefined || step.detour) return { mark: lastMark, before };
    const start = starts.get(String(step.cleanup));
    if (!start) return { mark: lastMark, before, note: `the clean-up's scene start ${step.cleanup} did not run in this chapter: back to ${lastMark}` };
    return { mark: start.mark, before: start.before, cleanup: String(step.cleanup) };
}

/** The problems of a step's `cleanup` (`steps`: the chapter's steps in order, `index`: the step's place); [] when fine */
export function cleanupProblems(steps, index) {
    const step = steps[index];
    if (step?.cleanup === undefined) return [];
    if (typeof step.cleanup !== 'string' || !steps.slice(0, index).some(s => s?.id === step.cleanup)) return [`cleanup must be the ID of an earlier step of its chapter (the first step of the scene it undoes), not ${JSON.stringify(step.cleanup)}`];
    if (step.detour) return ['cleanup and detour exclude each other (a detour always goes back to its own start)'];
    return [];
}
