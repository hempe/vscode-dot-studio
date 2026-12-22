// CAPTURE=1: a step's `capture` writes the window, cropped to the named regions (element boxes, not pixel positions), as a PNG below
// CHAIN_CAPTURE_DIR at the path of `capture.file` (docs/images/x.png; a .gif is written as the PNG of its first step for now: the frames
// of a step range and ffmpeg come with A-M8). Nothing goes to docs/images yet (1.9 plan, section 4).
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The element(s) of each region (scenario.mjs REGIONS); the union of all boxes found is the crop */
const SELECTORS = {
    tree: ['.part.sidebar'],
    sidebar: ['.part.sidebar'],
    editor: ['.part.editor'],
    panel: ['.part.panel'],
    statusbar: ['.part.statusbar'],
    activitybar: ['.part.activitybar'],
    quickinput: ['.quick-input-widget'],
    dialog: ['.monaco-dialog-box'],
    notifications: ['.notifications-toasts'],
};

/** The union of boxes ({ x, y, width, height }), or undefined for none */
export function unionBox(boxes) {
    const found = boxes.filter(Boolean);
    if (!found.length) return undefined;
    const x = Math.min(...found.map(b => b.x));
    const y = Math.min(...found.map(b => b.y));
    return { x, y, width: Math.max(...found.map(b => b.x + b.width)) - x, height: Math.max(...found.map(b => b.y + b.height)) - y };
}

/** Writes the capture of a step; returns the file written */
export async function captureStep(win, capture, dir) {
    const file = join(dir, capture.file.replace(/\.gif$/, '.png'));
    mkdirSync(dirname(file), { recursive: true });
    const regions = String(capture.crop ?? 'window').split('+');
    let clip;
    if (!regions.includes('window')) {
        const boxes = [];
        for (const region of regions) {
            for (const selector of SELECTORS[region] ?? []) {
                const element = win.locator(selector).first();
                if (await element.isVisible().catch(() => false)) boxes.push(await element.boundingBox().catch(() => null));
            }
        }
        clip = unionBox(boxes);
        if (!clip) throw new Error(`capture ${capture.file}: none of the regions ${regions.join('+')} is visible`);
    }
    await win.screenshot({ path: file, timeout: 15000, ...(clip ? { clip } : {}) });
    return file;
}
