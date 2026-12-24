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
        window.__drag = { over: [], starts: 0 };
        document.addEventListener('dragstart', () => { window.__drag.starts++; });
        document.addEventListener('dragover', e => {
            const row = e.target instanceof Element ? e.target.closest('.tree-node') : null;
            const name = row?.querySelector('.node-name')?.textContent.trim();
            window.__drag.over.push({ name, effect: e.defaultPrevented ? e.dataTransfer.dropEffect : 'none' });
        });
    });
}

/** What `recordDragEvents` saw since the last call (and forgets it): { starts, over: [{ name, effect }] } */
export async function takeDragEvents(frame) {
    return frame.evaluate(() => { const taken = { starts: window.__drag.starts, over: window.__drag.over }; window.__drag = { over: [], starts: 0 }; return taken; });
}

/** The effects recorded over the row with this name, without repeats in a row (`['move']`, `['none']`) */
export const effectsOver = (events, name) => events.over.filter(e => e.name === name).map(e => e.effect).filter((e, i, all) => i === 0 || all[i - 1] !== e);

/**
 * Presses the mouse on tree row `from` and starts dragging it, then brings row `to` into view; resolves to the centre of `to`, where the
 * caller moves the mouse and lets go. The drag starts (a small move along the row) before anything scrolls: a scroll while the button
 * is down and no drag has started moves another row under the press, and Chromium drags that row instead (Windows CI, 1024x720: an
 * unselected _ViewImports.cshtml moved instead of three selected files; Shop.Web's Dependencies under the press: no drag at all).
 */
export async function startRowDrag(win, from, to) {
    const centre = async locator => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    await to.scrollIntoViewIfNeeded();
    await from.scrollIntoViewIfNeeded();
    const a = await centre(from);
    await win.mouse.move(a.x, a.y, { steps: 3 });
    await win.mouse.down();
    await win.mouse.move(a.x + 12, a.y, { steps: 4 });
    await to.scrollIntoViewIfNeeded();
    return centre(to);
}

/**
 * Drags one row onto another with the real mouse (both locators); `atTarget()` runs while the mouse rests on the target, before the drop,
 * `hold` ms more there first; `ctrl` holds Control from the start of the drag (a copy).
 */
export async function dragRow(win, from, to, { hold = 300, ctrl = false, atTarget, settleMs = 2000 } = {}) {
    const b = await startRowDrag(win, from, to);
    if (ctrl) await win.keyboard.down('Control');
    await win.mouse.move(b.x, b.y - 3, { steps: 12 });
    await win.mouse.move(b.x, b.y, { steps: 4 });
    if (hold) await win.waitForTimeout(hold);
    if (atTarget) await atTarget();
    await win.mouse.up();
    if (ctrl) await win.keyboard.up('Control');
    await win.waitForTimeout(settleMs);
}
