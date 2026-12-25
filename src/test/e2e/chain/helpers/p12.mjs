// Helpers of package P12 (refactorings, the Chinese UI, the UI sweep): what the checks it moves into the chain shared through lib-refactor.mjs
// and lib.mjs's part(), made to record into the step (ctx.record) instead of printing PASS/FAIL. No lib.mjs or Playwright at the top level
// (list-ids.mjs imports the chapters under jest).
import { git } from '../runner/checkpoints.mjs';

/** lib-refactor.mjs (Ctrl+. and the forms), loaded when a step runs */
export const R = () => import('../../lib-refactor.mjs');

/**
 * An old check's part() inside a step: an error ends the part (noted with its name), not the step, so the next part still runs; the
 * slugs the part did not record fail as "not recorded" (the old check's "<part>: ran through")
 */
export async function part(ctx, name, fn) {
    try {
        await fn();
    } catch (error) {
        ctx.note(`${name}: ${String(error?.message ?? error).split('\n')[0]}`);
    }
}

/**
 * lib-refactor.mjs's escAndCancel, recorded: Esc in the form, then its Cancel button; neither changes a file. Records `<prefix>-esc-closes`,
 * `<prefix>-cancel-closes` and `<prefix>-change-nothing` (the IDs lib-refactor:${label}: Esc closes the form, ... for that label)
 */
export async function escAndCancel(ctx, heading, open, prefix) {
    const { win, ws } = ctx;
    const r = await R();
    const before = r.snapshot(ws);
    let frame = await open();
    await r.escapeInForm(frame);
    ctx.record(`${prefix}-esc-closes`, await r.formClosed(win, heading));
    frame = await open();
    await r.clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
    ctx.record(`${prefix}-cancel-closes`, await r.formClosed(win, heading));
    await win.waitForTimeout(1000); // deliberate: Esc and Cancel write nothing, so there is no state to wait for; no file may change within it
    const changed = r.changedSince(ws, before);
    ctx.record(`${prefix}-change-nothing`, changed.length === 0, JSON.stringify(changed));
}

/** The slugs escAndCancel records for a prefix */
export const escAndCancelSlugs = prefix => [`${prefix}-esc-closes`, `${prefix}-cancel-closes`, `${prefix}-change-nothing`];

/**
 * The workspace's files as at the side tour's start (the runner's mark `start`): tracked files as they were, files added since removed
 * (bin and obj stay, as in a reset). For a side tour that runs several old checks one after another on one fixture: each check began on a
 * fresh copy. Close the editors first (fresh()), so that no editor writes an old text back.
 */
export function backToStart(ctx) {
    git(ctx.ws.folder, ['read-tree', '--reset', '-u', 'refs/tags/start']);
    git(ctx.ws.folder, ['clean', '-q', '-fd']);
}
