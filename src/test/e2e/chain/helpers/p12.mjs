// Helpers of package P12 (refactorings, the Chinese UI, the UI sweep): what the checks it moves into the chain shared through lib-refactor.mjs
// and lib.mjs's part(), made to record into the step (ctx.record) instead of printing PASS/FAIL. No lib.mjs or Playwright at the top level
// (list-ids.mjs imports the chapters under Vitest).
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

const OURS = /^(Extract superclass|Extract class|Extract members to partial class|Pull members up|Use base type where possible)/;
const SERVER_OWN = /^Extract (interface|base class)\.\.\./;

/** The slugs unavailableWarning records (the IDs of lib-refactor.mjs's checkUnavailableWarning) */
export const UNAVAILABLE_SLUGS = ['server-own-listed', 'none-of-ours', 'warning-shows', 'names-csharp-version', 'full-text', 'shows-once', 'report-opens-issue', 'question-names-issue'];

/**
 * lib-refactor.mjs's checkUnavailableWarning, recorded (a side tour with `launch.extensionCopy: 'without-refactorings'`): the first
 * Ctrl+. on a class lists the server's own refactorings and none of ours, the warning `warning` shows once, naming the C# extension and
 * its version (`full(version)` its whole text), and its button `report` opens a new GitHub issue with that version (the URL recorded in
 * VS Code's main process: no browser starts). `serverOwn` and `ours` match the entries in the display language (default English).
 */
export async function unavailableWarning(ctx, { warning, report, full, serverOwn = SERVER_OWN, ours = OURS }) {
    const { win, ws, app, L } = ctx;
    const r = await R();
    await r.recordOpenedUrls(app);
    await r.cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
    const items = await r.codeActions(win, serverOwn, 15);
    await win.keyboard.press('Escape');
    ctx.record('server-own-listed', items.some(item => serverOwn.test(item)), JSON.stringify(items));
    ctx.record('none-of-ours', !items.some(item => ours.test(item)), JSON.stringify(items));
    // as a toast or in the notification centre (the light bulb of a restored editor may ask first; a toast goes after 12 s)
    const text = await r.notificationText(win, warning, 20);
    ctx.record('warning-shows', !!text, JSON.stringify(await L.toasts(win)));
    if (!text) return;
    ctx.record('names-csharp-version', /(ms-dotnettools|muhammad-sammy)\.csharp \d+\.\d+/.test(text), text);
    const installed = /(?:ms-dotnettools|muhammad-sammy)\.csharp \d[\w.-]*/.exec(text)?.[0];
    if (installed) ctx.record('full-text', text.includes(full(installed)), text);
    else ctx.notApplicable('full-text', 'the warning names no C# extension version (names-csharp-version fails)');
    // more Ctrl+. on another class: no second warning (counted in the notification centre, which lists the toasts too)
    await r.cursorOnName(win, ws, 'Zoo.Core/Animals/Cat.cs', 'public class Cat', 'Cat');
    await r.codeActionsOnce(win);
    await r.codeActionsOnce(win);
    await win.keyboard.press('Escape');
    await L.runCommand(win, 'Notifications: Show Notifications');
    const centre = win.locator('.notifications-center .notification-list-item').filter({ hasText: warning });
    await centre.first().waitFor({ timeout: 10000 }).catch(() => {});
    const warnings = (await centre.allInnerTexts().catch(() => [])).map(line => line.replace(/\s+/g, ' ').trim());
    ctx.record('shows-once', warnings.length === 1, JSON.stringify(warnings));
    if (warnings.length > 0) {
        await centre.first().hover();
        await centre.first().getByRole('button', { name: report }).click();
        // Report Issue... (shinobi.reportIssue): the home folder question (when the report names it), then the report to review in an
        // editor; its Open Issue on GitHub opens the address (lib-refactor's sendReviewedReport, recorded: without it nothing opens)
        // The question comes before the review message, so until one of the two shows: waiting 30 s for a question that the report
        // without the home folder never brings ran out in S-chinese-unavailable.2 and S-refactorings-unavailable.2 (2026-12-30)
        const reviewText = /Review the report in the editor|请在编辑器中检查报告/;
        await ctx.waitFor(async () => await win.locator('.monaco-dialog-box').isVisible().catch(() => false)
            || await win.locator('.notification-toast').filter({ hasText: reviewText }).count() > 0, 30, 250);
        const home = await win.locator('.monaco-dialog-box').isVisible().catch(() => false) ? await L.modal(win, 2) : undefined;
        if (home) await home.press(home.buttons.find(label => label.includes('~')) ?? 'Replace with ~');
        const review = await L.waitForToast(win, reviewText, 30);
        if (review) {
            await review.hover();
            await review.getByRole('button', { name: /^(Open Issue on GitHub|在 GitHub 上打开问题)$/ }).click();
        } else ctx.note('Report Issue: no message to review the report in the editor');
        // VS Code asks before it opens a website that is not a trusted domain: the question names the address
        const ask = await L.modal(win, 10);
        const asked = ask ? decodeURIComponent(ask.text) : '';
        if (ask) await ask.press(ask.buttons.find(label => /^(Open|打开)$/.test(label)) ?? 'Open');
        let url = '';
        await ctx.waitFor(async () => { url = (await r.openedUrls(app)).map(u => decodeURIComponent(u)).at(-1) ?? ''; return !!url; }, 10, 500);
        ctx.record('report-opens-issue', /github\.com\/hempe\/vscode-dot-studio\/issues\/new/.test(url) && /csharp \d+\.\d+/.test(url), url || asked || (review ? 'nothing opened' : 'no report to review'));
        if (ask) ctx.record('question-names-issue', /issues\/new/.test(asked), asked);
        else ctx.notApplicable('question-names-issue', 'VS Code opened the address without asking (the old check asserted it only when it asked)');
    } else {
        ctx.notApplicable('report-opens-issue', 'no warning in the notification centre to click (shows-once fails)');
        ctx.notApplicable('question-names-issue', 'no warning in the notification centre to click (shows-once fails)');
    }
    await L.runCommand(win, 'Notifications: Hide Notifications');
}
