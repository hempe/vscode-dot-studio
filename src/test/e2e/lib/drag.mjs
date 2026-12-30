// Dragging tree rows with the real mouse and recording the drag events the tree gave.

/**
 * Records the tree's drag events in its frame: every `dragstart`, and for every `dragover` the row under the mouse (its `.node-name`) and the
 * effect the tree gave it. The listener is on `document` in the bubbling phase, so it runs after the row's handler: a row that refuses the drop
 * does not call preventDefault, which is what makes the pointer "not allowed", so that is recorded as `none` (Chromium's dropEffect at that
 * point is still its default). The pointer the OS draws from the effect is not ours.
 */
export async function recordDragEvents(frame) {
    await frame.evaluate(() => {
        if (window.__drag) return;
        window.__drag = { over: [], starts: 0, started: [] };
        // #185: the tree's own drag log (SolutionTree.tsx) and, captured before the tree sees them, the page's mouse and drag events
        window.__shinobiDragLog = [];
        const rowName = t => (t instanceof Element ? t.closest('.tree-node')?.querySelector('.node-name')?.textContent.trim() : undefined) ?? String(t?.nodeName ?? t);
        for (const type of ['mousedown', 'mouseup', 'click', 'dragstart', 'dragenter', 'dragleave', 'drop', 'dragend']) {
            document.addEventListener(type, e => window.__shinobiDragLog.push({ t: Math.round(performance.now()), page: type, row: rowName(e.target),
                ...(e.buttons !== undefined && { buttons: e.buttons }), ...(e.ctrlKey && { ctrl: true }),
                ...(e.dataTransfer && { effect: e.dataTransfer.dropEffect, allowed: e.dataTransfer.effectAllowed }) }), true);
        }
        // the row the drag started on: Chromium takes the element under the press when the mouse has moved far enough, not the one pressed
        document.addEventListener('dragstart', e => {
            window.__drag.starts++;
            window.__drag.started.push((e.target instanceof Element ? e.target.closest('.tree-node') : null)?.querySelector('.node-name')?.textContent.trim());
        });
        document.addEventListener('dragover', e => {
            const row = e.target instanceof Element ? e.target.closest('.tree-node') : null;
            const name = row?.querySelector('.node-name')?.textContent.trim();
            window.__drag.over.push({ name, effect: e.defaultPrevented ? e.dataTransfer.dropEffect : 'none' });
        });
    });
}

/** What `recordDragEvents` saw since the last call (and forgets it): { starts, started: [row names the drags started on], over: [{ name, effect }] } */
export async function takeDragEvents(frame) {
    return frame.evaluate(() => { const taken = { starts: window.__drag.starts, started: window.__drag.started, over: window.__drag.over }; window.__drag = { over: [], starts: 0, started: [] }; return taken; });
}

/**
 * Prints what the page and the tree logged for the last drag (#185: on the Windows runner a drop sometimes never reached the extension),
 * one line, and forgets it; `label` names the drag; `frame`: the tree's frame or a locator in it. dragover is logged by the tree only when its row or effect changes.
 */
export async function printDragLog(frame, label) {
    // (a locator that no longer matches gives up after 2 s instead of the default 30)
    const entries = await frame.evaluate(() => { const taken = window.__shinobiDragLog; if (taken) window.__shinobiDragLog = []; return taken; }, undefined, { timeout: 2000 }).catch(e => [{ error: String(e).split('\n')[0] }]);
    if (!entries) return; // recordDragEvents was not called in that frame
    const t0 = entries[0]?.t ?? 0;
    const text = entries.map(({ t, page, event, ...rest }) => `${(t ?? t0) - t0} ${page ? `page:${page}` : `tree:${event}`} ${JSON.stringify(rest)}`).join(' | ');
    console.log(`  (drag log, ${label}: ${text || 'nothing'})`);
}

/** The effects recorded over the row with this name, without repeats in a row (`['move']`, `['none']`) */
export const effectsOver = (events, name) => events.over.filter(e => e.name === name).map(e => e.effect).filter((e, i, all) => i === 0 || all[i - 1] !== e);

/**
 * Presses the mouse on tree row `from` and starts dragging it, then brings row `to` into view; resolves to the centre of `to`, where the
 * caller moves the mouse and lets go. The drag starts (a small move along the row) before anything scrolls: a scroll while the button
 * is down and no drag has started moves another row under the press, and Chromium drags that row instead (Windows CI, 1024x720: an
 * unselected _ViewImports.cshtml moved instead of three selected files; Shop.Web's Dependencies under the press: no drag at all).
 * `to` is scrolled to the middle of the tree, not only into view: a drag that rests near the tree's top or bottom edge makes Chromium
 * scroll the tree, and the drop then lands on another row (#185, Windows CI at 1024x720: S.cs held over Pages at the bottom edge was
 * dropped on Error.cshtml below it, the drop refused, the file did not move).
 */
export async function startRowDrag(win, from, to) {
    const centre = async locator => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const toMiddle = () => to.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await toMiddle();
    await from.scrollIntoViewIfNeeded();
    const a = await centre(from);
    await win.mouse.move(a.x, a.y, { steps: 3 });
    await win.mouse.down();
    await win.mouse.move(a.x + 12, a.y, { steps: 4 });
    await toMiddle();
    return centre(to);
}

/**
 * Drags one row onto another with the real mouse (both locators); `atTarget()` runs while the mouse rests on the target, before the drop,
 * `hold` ms more there first; `ctrl` holds Control from the start of the drag (a copy).
 */
export async function dragRow(win, from, to, { hold = 300, ctrl = false, atTarget, settleMs = 2000 } = {}) {
    // the names read before the drop: afterwards the moved row is somewhere else (or in a closed folder), and a read of it waited the
    // locator's 30 s for a row that was not there (2.19 took 36 s, 2026-12-29)
    const label = `${await from.textContent({ timeout: 2000 }).catch(() => '?')} onto ${await to.textContent({ timeout: 2000 }).catch(() => '?')}`;
    const b = await startRowDrag(win, from, to);
    if (ctrl) await win.keyboard.down('Control');
    await win.mouse.move(b.x, b.y - 3, { steps: 12 });
    await win.mouse.move(b.x, b.y, { steps: 4 });
    if (hold) await win.waitForTimeout(hold);
    if (atTarget) await atTarget();
    await win.mouse.up();
    if (ctrl) await win.keyboard.up('Control');
    await win.waitForTimeout(settleMs);
    await printDragLog(to, label);
}
