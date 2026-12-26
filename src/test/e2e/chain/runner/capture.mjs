// Captures: the pose of a step with `capture` (checked in every run), its PNG (a page screenshot cropped to named regions: element boxes,
// not pixel positions), its GIF (ffmpeg x11grab of the run's own Xvfb display, paced like pacing.sh, long waits cut out) and the diff
// with the committed image (ImageMagick). The pure rules are in capture-rules.mjs. Modes (CAPTURE): off (pose only), compare (images to
// <out>/capture), 1 (the release run: docs/images and site/assets/images). See README.md, "Captures".
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { CAPTURE_SIZE, DIFF, GIF, PACE, SIDEBAR_WIDTH, captureTarget, deadIntervals, diffVerdict, gifFilter, keptSeconds, maskArgs, parseCompareOutput, poseProblems, settle } from './capture-rules.mjs';

const run = promisify(execFile);
const sleep = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));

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

/** What each overlay of the pose rules is on the page */
const OVERLAY_SELECTORS = {
    toast: '.notifications-toasts .notification-toast',
    hover: '.workbench-hover-container .workbench-hover, .monaco-hover:not(.hidden)',
    menu: '.context-view .monaco-menu',
    quickinput: '.quick-input-widget',
    dialog: '.monaco-dialog-box',
    debug: '.debug-toolbar',
};

/** The union of boxes ({ x, y, width, height }), or undefined for none */
export function unionBox(boxes) {
    const found = boxes.filter(Boolean);
    if (!found.length) return undefined;
    const x = Math.min(...found.map(b => b.x));
    const y = Math.min(...found.map(b => b.y));
    return { x, y, width: Math.max(...found.map(b => b.x + b.width)) - x, height: Math.max(...found.map(b => b.y + b.height)) - y };
}

const visibleCount = async locator => {
    let n = 0;
    for (const element of await locator.all().catch(() => [])) if (await element.isVisible().catch(() => false)) n++;
    return n;
};

/** The crop of the capture's regions, or undefined for the whole window */
async function cropBox(win, capture) {
    // a fixed part of the window where no element box fits (the site's zoomed crops: capture.sh's WxH+X+Y)
    if (capture.box) return { ...capture.box };
    const regions = String(capture.crop ?? 'window').split('+');
    if (regions.includes('window')) return undefined;
    const boxes = [];
    for (const region of regions) {
        for (const selector of SELECTORS[region] ?? []) {
            const element = win.locator(selector).first();
            if (await element.isVisible().catch(() => false)) boxes.push(await element.boundingBox().catch(() => null));
        }
    }
    const clip = unionBox(boxes);
    if (!clip) throw new Error(`capture ${capture.file}: none of the regions ${regions.join('+')} is visible`);
    return clip;
}

/** What the window shows, for poseProblems: the size, the overlays, the panel, which of capture.shows is not visible */
export async function observePose(win, capture, ctx) {
    const overlays = {};
    for (const [name, selector] of Object.entries(OVERLAY_SELECTORS)) overlays[name] = await visibleCount(win.locator(selector));
    // the Solution Explorer's problems hint (DiagnosticsHint) is the webview's hover
    for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) overlays.hover += await visibleCount(frame.locator('.diagnostics-hint'));
    const size = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    const panel = await win.locator('.part.panel').isVisible().catch(() => false);
    const missing = [];
    const shows = typeof capture.shows === 'function' ? await capture.shows(ctx) : [];
    for (const item of shows ?? []) {
        const { name, locator } = item?.locator ? item : { name: String(item), locator: item };
        if (!await locator.first().isVisible().catch(() => false)) missing.push(name);
    }
    return { size, overlays, panel, missing };
}

/** The overlays a pose leaves alone: with one of them allowed the pointer stays where the step put it (a menu's entry, a hover's target) */
const POINTER_POSED = ['hover', 'menu', 'quickinput', 'dialog'];

/**
 * The pointer off everything before the pose is judged and the image taken, unless the capture allows an overlay the pointer or a key
 * arranged (POINTER_POSED): a step that never moved the pointer away leaves whatever it last touched hovered, and that differs per system
 * (Windows CI runs 51773253691, 51773258933: 2.10 kept the Solution Explorer title's hover, 7.21 the problems hint of the Contoso row,
 * where the pointer was; 7.21's own move went to 1000,990, outside CI's 1440x900 window). The tree's problems hint first (the pointer
 * leaving the webview sends it no mouseleave: closeHint), then the pointer to the neutral spot (mouseAway, which also closes a workbench
 * hover that stays).
 */
export async function pointerAway(win, capture, ctx) {
    if ((capture.allow ?? []).some(overlay => POINTER_POSED.includes(overlay))) return;
    for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
        if (!await frame.locator('.solution-tree').first().isVisible().catch(() => false)) continue;
        await ctx.L.closeHint(win, frame, { always: true });
    }
    await mouseAway(win);
}

/** <step>/pose: { ok, detail } */
export async function checkPose(win, capture, ctx, mode) {
    await pointerAway(win, capture, ctx);
    // a quick pick or a hover the step closed (Escape, a pick, the mouse moved away) can still be on its way out on a slow machine:
    // wait for it (at most 5 s) before the pose is judged (CI runs 51665817193, 51673752992: 4.11, 7.7, 7.10, 9.5, 9.25 saw the
    // quick input, which Linux here never did)
    for (const overlay of ['quickinput', 'hover']) {
        if ((capture.allow ?? []).includes(overlay)) continue;
        await win.locator(OVERLAY_SELECTORS[overlay]).first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
    const observed = await observePose(win, capture, ctx);
    const problems = poseProblems(observed, capture, mode);
    return { ok: problems.length === 0, detail: problems.join('; ') };
}

/** The boxes of capture.volatile (page coordinates), relative to the crop */
async function volatileBoxes(capture, ctx, crop) {
    const list = typeof capture.volatile === 'function' ? await capture.volatile(ctx) : [];
    const boxes = [];
    for (const locator of list ?? []) {
        for (const element of await locator.all().catch(() => [])) {
            const box = await element.boundingBox().catch(() => null);
            if (box) boxes.push(crop ? { ...box, x: box.x - crop.x, y: box.y - crop.y } : box);
        }
    }
    return boxes;
}

const identify = async file => {
    const { stdout } = await run('magick', ['identify', '-format', '%w %h\n', `${file}[0]`]);
    const [width, height] = stdout.trim().split(/\s+/).map(Number);
    return { width, height };
};

/** Changed pixels between two PNGs of one size (fuzz 3%), the masks painted black in both first */
async function changedPixels(a, b, masks, work) {
    const ma = join(work, 'a.png');
    const mb = join(work, 'b.png');
    await run('magick', [a, ...maskArgs(masks), ma]);
    await run('magick', [b, ...maskArgs(masks), mb]);
    // exit 1 means "different", not an error: the count is on stderr either way
    const result = await run('magick', ['compare', '-metric', 'AE', '-fuzz', DIFF.fuzz, ma, mb, 'null:']).catch(error => error);
    if (result?.code !== undefined && result.code !== 0 && result.code !== 1) throw new Error(`magick compare: ${result.stderr || result.message}`);
    return parseCompareOutput(result.stderr);
}

/** The first and the last frame of a GIF as PNGs */
async function endFrames(gif, work, name) {
    const first = join(work, `${name}-first.png`);
    const last = join(work, `${name}-last.png`);
    await run('magick', [`${gif}[0]`, first]);
    await run('magick', [gif, '-coalesce', '-delete', '0--2', last]).catch(() => run('magick', [`${gif}[0]`, last]));
    return [first, last];
}

/** The diff of a written image with the committed one: diffVerdict's { status, share, detail } */
export async function compareWithCommitted(written, committed, masks, workRoot) {
    if (!existsSync(committed)) return diffVerdict({ committed: undefined });
    const work = mkdtempSync(join(workRoot, 'diff-'));
    const [w, c] = [await identify(written), await identify(committed)];
    if (w.width !== c.width || w.height !== c.height) return diffVerdict({ committed: c, written: w, changedPixels: 0 });
    let pixels;
    if (written.endsWith('.gif')) {
        const [wf, wl] = await endFrames(written, work, 'w');
        const [cf, cl] = await endFrames(committed, work, 'c');
        // the masks are in screen pixels; a GIF is scaled: they are left out for GIFs (CM0: no volatile GIF yet)
        pixels = Math.max(await changedPixels(wf, cf, [], work), await changedPixels(wl, cl, [], work));
    } else {
        pixels = await changedPixels(written, committed, masks, work);
    }
    return diffVerdict({ committed: c, written: w, changedPixels: pixels });
}

/** Writes the step's PNG; returns { file, crop, masks } (file: where it was written, a temp file in the release run until compared) */
export async function takePng(win, capture, ctx, file) {
    mkdirSync(dirname(file), { recursive: true });
    const clip = await cropBox(win, capture);
    const masks = await volatileBoxes(capture, ctx, clip);
    await win.screenshot({ path: file, timeout: 15000, animations: 'disabled', caret: 'initial', ...(clip ? { clip } : {}) });
    return { file, crop: clip, masks };
}

// --- the side bar and the window of a capture run -------------------------------------------------------------------------------

/** The window at 0,0 and the capture size (no window manager in Xvfb: Electron's own bounds); throws when it does not get there */
export async function sizeWindow(app, win) {
    const fit = await fitWindow(app, win);
    if (fit.ok) return fit.size;
    throw new Error(`the window is not ${CAPTURE_SIZE.width}x${CAPTURE_SIZE.height}: ${fit.said.join('; ')}`);
}

/**
 * Tries to bring the window to 0,0 and the capture size; returns { ok, size (the page's), screen (the display's work area), said }.
 * The chain on macOS (not a capture run) asks for it too: macOS CI's window was 1024x674, where a toast lay over the Add New Item
 * wizard's Add button (run 51836327039); Linux's Xvfb screen is 1600x1000. macOS keeps a window within its screen (Electron's
 * enableLargerThanScreen is off in VS Code), so on a smaller screen the window gets what fits
 */
export async function fitWindow(app, win, { modes = ['bounds', 'content', 'maximize'] } = {}) {
    const bounds = how => app.evaluate(({ BrowserWindow }, { size, how }) => {
        const [window] = BrowserWindow.getAllWindows();
        if (!window) return 'no window';
        if (how === 'bounds') window.setBounds({ x: 0, y: 0, ...size });
        if (how === 'content') { window.setPosition(0, 0); window.setContentSize(size.width, size.height); }
        if (how === 'maximize') window.maximize();
        return JSON.stringify({ bounds: window.getBounds(), content: window.getContentBounds() });
    }, { size: CAPTURE_SIZE, how });
    const screen = await app.evaluate(({ screen }) => screen.getDisplayNearestPoint({ x: 0, y: 0 }).workAreaSize).catch(() => undefined);
    const said = [];
    let size;
    // setBounds first; Electron on X11 without a window manager may keep a pixel of frame: then the content size, then maximized
    // (the Xvfb screen is the capture size, as capture.sh's xdotool windowsize)
    for (const how of modes) {
        said.push(`${how}: ${await bounds(how)}`);
        const deadline = Date.now() + 5000;
        for (;;) {
            size = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
            if (size.width === CAPTURE_SIZE.width && size.height === CAPTURE_SIZE.height) return { ok: true, size, screen, said };
            if (Date.now() > deadline) { said.push(`page ${size.width}x${size.height}`); break; }
            await sleep(0.2);
        }
    }
    return { ok: false, size, screen, said };
}

/**
 * macOS: the page laid out at 1600x1000 although the window is lower. GitHub's macOS runners have a 1024x768 screen and macOS keeps a
 * window inside it (677 px high below the menu bar): the Test Explorer, the Error List and the tree showed fewer rows than on Linux and
 * checks did not find theirs (run 51839554126). Chromium's device metrics (Playwright's setViewportSize) give VS Code a 1000 px high
 * page; screenshots and clicks below the window's edge work (tried on a 677 px high Xvfb window)
 */
export async function emulateCaptureSize(win) {
    await win.setViewportSize(CAPTURE_SIZE);
    const deadline = Date.now() + 5000;
    for (;;) {
        const size = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
        if (size.width === CAPTURE_SIZE.width && size.height === CAPTURE_SIZE.height) return { ok: true, size };
        if (Date.now() > deadline) return { ok: false, size };
        await sleep(0.2);
    }
}

/** The width VS Code gives the side bar in a fresh profile of a 1600 px wide window (Linux's chain runs); a window that opened
 *  narrower (1024 px on macOS's runner screen) kept 256, and the Solution Explorer's toolbar moved Show All Files into its `...` menu */
export const LINUX_SIDEBAR_WIDTH = 300;

/**
 * Moves the mouse where nothing shows a hover: capture.sh's 1000,900 (the editor area of a capture run's 1600x1000 window), or, in a
 * smaller window, the middle of the status bar (between its items). 1000,900 is outside a 1440x900 window (a normal run, CI): the move
 * never reached VS Code, and the hover the pointer had left (the view's title) stayed for the pose (CI runs 51665817193, 51673752992)
 */
export async function mouseAway(win) {
    const [width, height] = await win.evaluate(() => [window.innerWidth, window.innerHeight]).catch(() => [0, 0]);
    if (width > 1000 && height > 900) { await win.mouse.move(1000, 900); return; }
    const bar = await win.locator('.part.statusbar').boundingBox().catch(() => null);
    await win.mouse.move(bar ? bar.x + bar.width / 2 : width / 2, bar ? bar.y + bar.height / 2 : height - 10);
    // the hover the pointer left goes (VS Code hides it when the mouse leaves)
    const hover = win.locator(OVERLAY_SELECTORS.hover).first();
    if (await hover.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false)) return;
    // Windows CI (runs 51695117754, 51773253691: 2.10, 7.21, 8.12): the view title's tooltip ("Solution Explorer"), passed on the way
    // out of the webview, stayed after the pointer left. Escape did not close it: with the focus in a webview the key never reaches the
    // workbench, and a key bound to a command leaves a hover open. VS Code's hover service closes its hover on any mousedown in the
    // window outside the hover: one on the document itself (no element under it: no click, no focus change, nothing else reacts)
    await win.evaluate(() => document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).catch(() => {});
    await hover.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
}

/** The side bar `width` px wide, by dragging its sash (as a person does; the layout keeps it in the profile) */
export async function sidebarWidth(win, width = SIDEBAR_WIDTH) {
    const sidebar = win.locator('.part.sidebar');
    await sidebar.waitFor({ state: 'visible', timeout: 15000 });
    for (let attempt = 0; attempt < 3; attempt++) {
        const box = await sidebar.boundingBox();
        if (box && Math.abs(box.width - width) <= 1) return box.width;
        const edge = box.x + box.width;
        await win.mouse.move(edge, box.y + box.height / 2);
        await win.mouse.down();
        await win.mouse.move(edge + (width - box.width) / 2, box.y + box.height / 2, { steps: 4 });
        await win.mouse.move(box.x + width, box.y + box.height / 2, { steps: 4 });
        await win.mouse.up();
        await mouseAway(win);
        await sleep(0.3);
    }
    const box = await sidebar.boundingBox();
    if (!box || Math.abs(box.width - width) > 1) throw new Error(`the side bar is ${box?.width} px wide, not ${width}`);
    return box.width;
}

// --- ctx.pose -------------------------------------------------------------------------------------------------------------------

/**
 * Arranges what a capture shows between the steps' own actions, by locators:
 *   pointer: 'away'                the mouse off everything (no hover, no tooltip)
 *   hover: locator                 the mouse on an element
 *   menu: { row, path, x }         the context menu of a Solution Explorer row, opened on its name (or at window x `x` on its line)
 *                                  and left open, with the pointer on each label of `path` in turn (a submenu opens, or an entry is
 *                                  highlighted)
 *   panel: 'closed'                the panel closed by its own button (not the palette: "View: Hide Panel" matched Toggle, c97ad94d)
 *   sidebarWidth: n                the side bar n px wide
 *   toasts: 'clear'                the notifications closed (one the capture does not show, such as the C# extension's hint)
 */
export async function pose(ctx, options = {}) {
    const { win, L } = ctx;
    // in this order: what goes away first, the menu and the hover last (they stay open for the image)
    if (options.toasts === 'clear') {
        // a notification the capture does not show (the C# extension's hint when none is installed): closed by its own button
        // (not with Escape: that would also close a menu)
        for (const close of await win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
        await win.locator('.notifications-toasts .notification-toast').first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
    }
    if (options.sidebarWidth) await sidebarWidth(win, options.sidebarWidth);
    if (options.panel === 'closed' && await win.locator('.part.panel').isVisible().catch(() => false)) {
        const close = win.locator('.part.panel .action-label[aria-label^="Hide Panel"], .part.panel .action-label[aria-label^="Close Panel"]').first();
        await close.click({ timeout: 8000 });
        await win.locator('.part.panel').waitFor({ state: 'hidden', timeout: 8000 });
    }
    if (options.pointer === 'away') {
        // Playwright's mouse leaving a webview never reaches the webview's process (no mouseleave: a row's hint stays): first onto the
        // view's own top edge, inside it (lib.mjs mouseOffTree), then away
        const tree = await ctx.tree().catch(() => undefined);
        // (closeHint: and when the hint still stays, the tree's scroll closes it)
        if (tree) await L.closeHint(win, tree, { always: true });
        await mouseAway(win);
    }
    if (options.menu) {
        const tree = await ctx.tree();
        const row = L.rowByName(tree, options.menu.row);
        await L.closeHint(win, tree);
        if (options.menu.x === undefined) await L.openContextMenu(win, row.locator('.node-name').first());
        else {
            // right-clicked at a window x on the row's line (the site's hero: right of the name, so the menu leaves the tree readable)
            // (a row's boundingBox is in the window's pixels; the click's position is within the row)
            const box = await row.boundingBox();
            // (a narrower side bar than a capture run's, such as CI's: as far right as the row goes)
            const position = { x: Math.max(1, Math.min(options.menu.x - box.x, box.width - 20)), y: box.height / 2 };
            await L.openContextMenu(win, { click: clickOptions => row.click({ ...clickOptions, position }) });
        }
        const menus = win.locator('.context-view .monaco-menu:visible');
        for (const [i, label] of (options.menu.path ?? []).entries()) {
            const exact = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
            const item = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: exact }) }).last();
            await item.waitFor({ timeout: 8000 });
            // a menu ignores what comes right after it opened (the mouse-up of the right-click), and a hover on the same spot moves
            // nothing (lib.mjs menuLabels): until the submenu shows, off the item and back, then the right arrow
            // (counted from the menus showing before: a menu can hold more than one .monaco-menu element)
            const before = await menus.count();
            let opened = false;
            for (let attempt = 0; attempt < 4 && !opened; attempt++) {
                if (attempt > 0) {
                    const box = await item.boundingBox();
                    if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
                }
                await item.hover();
                if (attempt > 0) await win.keyboard.press('ArrowRight');
                opened = await ctx.waitFor(async () => await menus.count() > before && await item.getAttribute("aria-expanded", { timeout: 1000 }).catch(() => null) !== "false", 2, 150);
            }
            if (!opened) throw new Error(`the submenu ${label} did not open`);
        }
    }
    if (options.hover) await options.hover.hover();
}

// --- GIF recording --------------------------------------------------------------------------------------------------------------

/** The input calls of Playwright's client that get the pacing while a recording runs (a Locator's go through its Frame's) */
const PACED = {
    Frame: ['click', 'dblclick', 'press', 'type', 'fill', 'hover', 'dragAndDrop', 'check', 'uncheck', 'selectOption', 'tap'],
    Keyboard: ['press', 'type', 'insertText'],
    Mouse: ['click', 'dblclick', 'up', 'wheel'],
};
const patched = new WeakSet();
/** Who may be recording now (the GIF of a capture run, the clip of the tour video): each a function that returns a recorder or nothing */
const recorders = new Set();

/** A fingerprint of the screen: a small grab of the X display (pacing.sh's screen_hash) */
async function screenHash() {
    const { stdout } = await run('import', ['-silent', '-window', 'root', '-resize', '25%', '-depth', '8', 'rgb:-'], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
    return createHash('md5').update(stdout).digest('hex');
}

/**
 * One GIF recording: ffmpeg x11grab of DISPLAY from start() to stop(). While it runs, every input call (PACED) is followed by the pacing
 * (settle, then 0.2 s), keyboard.type gets 30 ms per key, and the long waits noted with wait() are cut out at the stop.
 */
export class Recorder {
    constructor({ display = process.env.DISPLAY, work, fps = GIF.recordFps }) {
        this.display = display;
        this.work = work;
        this.fps = fps;
        this.active = false;
        this.depth = 0;
        this.waits = [];
        this.paced = 0;
    }

    /** Patches the input calls of the window's Playwright classes once (they check the active recorder of `current` on each call) */
    static pace(win, current) {
        recorders.add(current);
        const protos = { Frame: Object.getPrototypeOf(win.mainFrame()), Keyboard: Object.getPrototypeOf(win.keyboard), Mouse: Object.getPrototypeOf(win.mouse) };
        for (const [kind, names] of Object.entries(PACED)) {
            const proto = protos[kind];
            if (!proto || patched.has(proto)) continue;
            patched.add(proto);
            for (const name of names) {
                const original = proto[name];
                if (typeof original !== 'function') continue;
                proto[name] = async function (...args) {
                    const recorder = [...recorders].map(get => get()).find(r => r?.active);
                    if (!recorder?.active || recorder.depth > 0) return original.apply(this, args);
                    if (name === 'type') {
                        const at = kind === 'Frame' ? 2 : 1;
                        args[at] = { delay: 30, ...(args[at] ?? {}) };
                    }
                    recorder.depth++;
                    let result;
                    try { result = await original.apply(this, args); } finally { recorder.depth--; }
                    await recorder.settle();
                    return result;
                };
            }
        }
    }

    /** Seconds since the recording's first frame */
    now() { return (Date.now() - this.t0) / 1000; }

    async start(file) {
        if (!this.display) throw new Error('a GIF needs the X display of the run (DISPLAY, from run.sh): no recording without one');
        mkdirSync(this.work, { recursive: true });
        this.mp4 = file;
        const started = Date.now();
        this.ffmpeg = spawn('ffmpeg', ['-loglevel', 'error', '-nostats', '-y', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', String(this.fps),
            '-video_size', `${CAPTURE_SIZE.width}x${CAPTURE_SIZE.height}`, '-i', `${this.display}+0,0`,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-progress', 'pipe:1', '-stats_period', '0.1', file],
        { stdio: ['ignore', 'pipe', 'pipe'] });
        let errors = '';
        this.ffmpeg.stderr.on('data', d => { errors += d; });
        const first = new Promise((resolve, reject) => {
            let text = '';
            this.ffmpeg.stdout.on('data', d => {
                text += d;
                const frames = [...text.matchAll(/frame=(\d+)/g)].map(m => Number(m[1])).at(-1);
                if (frames > 0) resolve(Date.now() - (frames / this.fps) * 1000);
            });
            this.ffmpeg.once('exit', code => reject(new Error(`ffmpeg ended (${code}) before the first frame: ${errors.trim().slice(0, 300)}`)));
            setTimeout(() => reject(new Error(`ffmpeg recorded no frame in 15 s: ${errors.trim().slice(0, 300)}`)), 15000);
        });
        this.t0 = await first;
        this.active = true;
        this.startedIn = (Date.now() - started) / 1000;
    }

    /** The pacing after an input (pacing.sh's rule): until the screen settles, then 0.2 s */
    async settle() {
        if (!this.active) return;
        this.paced++;
        await settle({ hash: screenHash, sleep }, PACE);
    }

    /** A pause for the viewer (a result to read): always its full time, only while recording */
    async hold(seconds) {
        if (this.active) await sleep(seconds);
    }

    /** Notes a wait of the step ({ start, end } now-relative) for the dead-time cut */
    wait(start, end) {
        if (this.active) this.waits.push({ start, end });
    }

    /** Stops the recording and keeps it as it is (the tour video encodes it itself): { seconds, cuts, paced } */
    async finish() {
        const seconds = this.now();
        this.active = false;
        await this.#end();
        if (!existsSync(this.mp4) || statSync(this.mp4).size === 0) throw new Error('ffmpeg wrote no recording');
        return { seconds: Math.round(seconds * 1000) / 1000, cuts: deadIntervals(this.waits), paced: this.paced };
    }

    /** Stops the recording (without a GIF: a failed step) */
    async abort() {
        this.active = false;
        await this.#end();
    }

    async #end() {
        const ffmpeg = this.ffmpeg;
        if (!ffmpeg || ffmpeg.exitCode !== null) return;
        const exited = new Promise(resolve => ffmpeg.once('exit', resolve));
        ffmpeg.kill('SIGINT');
        const done = await Promise.race([exited.then(() => true), sleep(15).then(() => false)]);
        if (!done) { ffmpeg.kill('SIGKILL'); await exited; }
    }

    /** Stops and writes the GIF: the dead time cut, the crop (screen pixels) and scale; returns { seconds, kept, cuts, paced } */
    async stop(gif, { crop, width } = {}) {
        const seconds = this.now();
        this.active = false;
        await this.#end();
        if (!existsSync(this.mp4) || statSync(this.mp4).size === 0) throw new Error('ffmpeg wrote no recording');
        const cuts = deadIntervals(this.waits);
        mkdirSync(dirname(gif), { recursive: true });
        await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', this.mp4, '-vf', gifFilter({ cuts, crop, width }), gif], { maxBuffer: 16 * 1024 * 1024 });
        return { seconds: Math.round(seconds * 10) / 10, kept: Math.round(keptSeconds(seconds, cuts) * 10) / 10, cuts, paced: this.paced };
    }
}

// --- the capture of a step, per mode --------------------------------------------------------------------------------------------

/**
 * The captures of a run: `mode` ('off' | 'compare' | 'release'), `repo`, `out`, `dir` (CHAIN_CAPTURE_DIR). `report` collects one entry
 * per image: { step, file, status: same | changed | new | failed, detail, written, committed }.
 */
export class Captures {
    constructor({ mode, repo, out, dir }) {
        this.mode = mode;
        this.repo = repo;
        this.out = out;
        this.dir = dir;
        this.report = [];
        this.recording = undefined;
        this.work = mode === 'off' ? undefined : mkdtempSync(join(out, 'capture-work-'));
    }

    get on() { return this.mode !== 'off'; }

    /** The recorder of the GIF that runs now (for the pacing and the waits), or undefined */
    get recorder() { return this.recording?.recorder; }

    /** Before a step's run: a step with capture.gif starts the recording */
    async beforeStep(session, step) {
        if (!this.on || !step.capture?.file.endsWith('.gif')) return;
        const recorder = new Recorder({ work: this.work });
        Recorder.pace(session.win, () => this.recorder);
        await recorder.start(join(this.work, `${step.id}.mp4`));
        this.recording = { recorder, step, until: step.capture.gif?.until ?? step.id };
        console.log(`      recording ${step.capture.file} from ${step.id} to ${this.recording.until} (first frame after ${recorder.startedIn.toFixed(1)} s)`);
    }

    /** A step failed: its recording is dropped */
    async failed(step) {
        if (!this.recording) return;
        const { step: from } = this.recording;
        await this.recording.recorder.abort();
        this.recording = undefined;
        this.report.push({ step: from.id, file: from.capture.file, status: 'failed', detail: `step ${step.id} failed during the recording` });
    }

    /** After a step passed (its pose too): its PNG, or the end of a GIF's range */
    async afterStep(session, step, ctx) {
        if (!this.on) return [];
        const lines = [];
        if (step.capture && step.capture.file.endsWith('.png')) lines.push(await this.#png(session, step, ctx));
        if (this.recording && this.recording.until === step.id) lines.push(await this.#gif(session, ctx));
        return lines;
    }

    async #record(step, target, staged, masks) {
        const verdict = await compareWithCommitted(staged, target.committed, masks, this.work);
        // the release run: the committed image is replaced only now (it was compared first)
        if (this.mode === 'release' && staged !== target.written) { mkdirSync(dirname(target.written), { recursive: true }); copyFileSync(staged, target.written); }
        const entry = { step: step.id, file: step.capture.file, ...verdict, written: target.written, committed: target.committed };
        this.report.push(entry);
        return entry;
    }

    async #png(session, step, ctx) {
        const target = captureTarget(this.mode, step.capture.file, this);
        const staged = this.mode === 'release' ? join(this.work, `${step.id}.png`) : target.written;
        const { masks } = await takePng(session.win, step.capture, ctx, staged);
        return this.#record(step, target, staged, masks);
    }

    async #gif(session, ctx) {
        const { recorder, step } = this.recording;
        this.recording = undefined;
        const target = captureTarget(this.mode, step.capture.file, this);
        const staged = this.mode === 'release' ? join(this.work, `${step.id}.gif`) : target.written;
        const crop = await cropBox(session.win, step.capture);
        const stats = await recorder.stop(staged, { crop, width: step.capture.scale });
        const entry = await this.#record(step, target, staged, await volatileBoxes(step.capture, ctx, crop));
        entry.detail += `; ${stats.kept} s of ${stats.seconds} s recorded${stats.cuts.length ? ` (${stats.cuts.length} wait(s) cut)` : ''}, ${stats.paced} paced input(s)`;
        return entry;
    }

    /** The end of the run: a recording still open (its `until` never came) is dropped */
    async close() {
        if (this.recording) await this.failed({ id: this.recording.until });
    }
}
