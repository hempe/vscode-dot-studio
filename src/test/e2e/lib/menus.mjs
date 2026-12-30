// The tree's context menus (drawn in the page: window.menuStyle custom) and what goes through them, such as Rename.
import { rowByName } from './tree.mjs';

/** Right-clicks the row and picks the menu item; `path` are the labels from the menu down through its submenus. */
export async function contextMenu(win, frame, name, path) {
    await contextMenuOn(win, rowByName(frame, name), path);
}

/** Picks an item of the open context menu (labels down through submenus) */
/** The pause before the first click into a context menu that a right-click opened (its mouse-up would be taken as a click). Was
 *  600 ms; S-templates and S-drag-drop (31 menus) passed with 150 on Linux (2026-12-29); 250 leaves room for Windows (unverified) */
const MENU_OPEN_MS = Number(process.env.PW_MENU_OPEN_MS ?? 250);

export async function pickMenu(win, path) {
    try {
        await pickMenuItems(win, path);
    } catch (e) {
        // A menu left open would catch the next clicks
        for (let i = 0; i < path.length + 1; i++) await win.keyboard.press('Escape');
        throw e;
    }
}

async function pickMenuItems(win, path) {
    for (const [i, label] of path.entries()) {
        const item = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).last();
        await item.waitFor({ timeout: 8000 });
        // The first level ignores a click that comes right after it opened (the mouse-up of the right-click): MENU_OPEN_MS there only.
        // A submenu opened by our own hover has no such mouse-up; its items are clicked as soon as they show (these fixed pauses,
        // 600 ms per level and 600 or 200 ms after each hover, were 58 s of the start-and-paths lane's 46 menu picks)
        if (i === 0) await win.waitForTimeout(MENU_OPEN_MS);
        await item.hover({ timeout: 8000 });
        if (i < path.length - 1) {
            // A submenu: until it is open (the hover opens it after VS Code's delay), polled; then as menuLabels does (a hover alone
            // left Entity Framework's closed, locally and on Windows CI run 50932481970): off the item and back, then the right arrow
            const menus = win.locator('.context-view .monaco-menu:visible');
            for (let j = 0; j < 20 && await menus.count() < i + 2; j++) await win.waitForTimeout(50);
            for (let attempt = 0; attempt < 3 && await menus.count() < i + 2; attempt++) {
                const box = await item.boundingBox();
                if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
                await win.waitForTimeout(300);
                await item.hover();
                await win.keyboard.press('ArrowRight');
                for (let j = 0; j < 20 && await menus.count() < i + 2; j++) await win.waitForTimeout(150);
            }
        }
        if (i === path.length - 1 && i > 0) {
            // In a submenu a click right after it opened is ignored too (2026-12-29: Add > New Item... highlighted, the click did nothing):
            // the hover has focused the item, Enter runs it; a click only when the menu is still open a second later (past the time a
            // new menu ignores clicks)
            await win.keyboard.press('Enter');
            const menu = win.locator('.context-view .monaco-menu:visible').first();
            const stillOpen = await menu.waitFor({ state: 'hidden', timeout: 1000 }).then(() => false, () => true);
            if (stillOpen && await item.isVisible().catch(() => false)) {
                const box = await item.boundingBox();
                if (box) await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            }
        } else if (i === path.length - 1) {
            const box = await item.boundingBox();
            await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        }
    }
}

/**
 * Right-clicks the row until its context menu shows. On the Linux CI runner a right-click now and then selected the row and opened
 * no menu (runs 51129189356: Shop.Data in check-ef-reverse-engineer, Catalog in check-service-reference-config): the right-click
 * again, not a longer wait
 */
export async function openContextMenu(win, row) {
    const menu = win.locator('.context-view .monaco-menu:visible').first();
    for (let attempt = 1; ; attempt++) {
        await row.click({ button: 'right' });
        try {
            await menu.waitFor({ timeout: 5000 });
            return;
        } catch (e) {
            if (attempt >= 3) throw e;
            await win.keyboard.press('Escape');
        }
    }
}

/** The labels of the row's context menu (separators left out); the menu is closed again */
export async function menuLabels(win, frame, name, submenu) {
    await openContextMenu(win, rowByName(frame, name));
    const menus = win.locator('.context-view .monaco-menu:visible');
    if (submenu) {
        // The label exactly, the last match as pickMenu takes it (Windows CI: the first one never opened Shop.Worker's Add), and until
        // the submenu is open: on Windows (CI run 50684251520) the labels were read from the menu before the submenu showed
        const exact = new RegExp(`^${submenu.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
        const item = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: exact }) }).last();
        // As pickMenu: a menu ignores what comes right after it opened (the mouse-up of the right-click); on Windows CI the menu of
        // Shop.Worker opened over the mouse (shifted up into the 1024x720 window) and the hover at once opened no submenu
        await win.waitForTimeout(600);
        for (let i = 0; i < 3 && await menus.count() < 2; i++) {
            if (i > 0) {
                // A hover on the same spot moves nothing: off the item first, then back
                const box = await item.boundingBox();
                if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
                await win.waitForTimeout(300);
            }
            await item.hover();
            if (i > 0) await win.keyboard.press('ArrowRight');
            for (let j = 0; j < 20 && await menus.count() < 2; j++) await win.waitForTimeout(150);
        }
        await win.waitForTimeout(300);
    }
    const labels = (await menus.last().locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
    await win.keyboard.press('Escape');
    if (submenu) await win.keyboard.press('Escape');
    await win.waitForTimeout(300);
    return labels;
}

/** Right-clicks the given row (a locator) and picks the menu item */
export async function contextMenuOn(win, row, path) {
    // A menu that closed or moved between opening and the click (an editor taking the focus, a slow machine) is opened once more
    for (let attempt = 1; ; attempt++) {
        await openContextMenu(win, row);
        try {
            await pickMenu(win, path);
            return;
        } catch (e) {
            if (attempt >= 2) throw e;
            await win.waitForTimeout(1000);
        }
    }
}

/** Starts a rename in the tree (the row's Rename menu item), types the name and presses Enter */
export async function renameRow(win, frame, name, newName, { pause = 1500 } = {}) {
    await contextMenu(win, frame, name, ['Rename']);
    const input = frame.locator('input[type="text"]').first();
    await input.waitFor({ timeout: 8000 });
    await input.fill(newName);
    await input.press('Enter');
    // a caller that waits for the rename's result itself (a file, a message) passes pause 0
    if (pause) await win.waitForTimeout(pause);
}
