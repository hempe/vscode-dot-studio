// The pure parts of captures (no Playwright, no processes; src/test/unit/e2e/chainCapture.test.ts tests them): the run mode, where an
// image goes, the pose rules, the diff verdict and its masks, the pacing of a recording (settle) and the dead-time cut of a GIF.
// The 1.9 plan for them: docs/superpowers/plans/2026-12-22-checks-and-captures-probe.md, section 3.

/** The capture size of the window (capture.sh's Xvfb screen) */
export const CAPTURE_SIZE = { width: 1600, height: 1000 };
/** The side bar's width in a capture run (capture.sh dragged the sash to x 470: its border column is at 470 in the committed images) */
export const SIDEBAR_WIDTH = 423;
/** capture.sh's GIF encoding: 15 fps recorded, 8 fps and 960 px written, a palette of 128 colours with bayer dither */
export const GIF = { recordFps: 15, fps: 8, width: 960, colors: 128 };
/** The diff: share of changed pixels (fuzz 3%) over which an image is CHANGED (probe, section 1: retakes 0.02-0.31%, changes 1-2%) */
export const DIFF = { fuzz: '3%', threshold: 0.005 };
/** Pacing (pacing.sh): wait PACE_MIN for the UI to react, grab the screen PACE_POLL apart until PACE_STABLE grabs in a row are the same, then PACE_STEP; at most `max` */
export const PACE = { min: 0.3, poll: 0.1, stable: 3, step: 0.2, max: 4 };
/** Dead time: a wait of the step longer than this (s) while recording is cut out of the GIF, but for its last `keep` seconds */
export const DEAD = { minimum: 4, keep: 0.2 };

/** The overlays a capture can allow (capture.allow); any other one visible fails <step>/pose */
export const OVERLAYS = ['toast', 'hover', 'menu', 'quickinput', 'dialog', 'debug'];

/**
 * The run mode from the environment: 'off' (normal runs: pose checks only), 'compare' (images to the output folder and a diff with the
 * committed ones) or 'release' (CAPTURE=1: the images replace docs/images and site/assets/images, also with the diff)
 */
export function captureMode(env = {}) {
    const value = String(env.CAPTURE ?? '').trim().toLowerCase();
    if (value === '' || value === '0' || value === 'off' || value === 'false') return 'off';
    if (value === 'compare') return 'compare';
    if (value === '1' || value === 'release' || value === 'true') return 'release';
    throw new Error(`CAPTURE=${env.CAPTURE}: use 1 (the release run), compare, or leave it out`);
}

/** Where a capture's image is written ({ written, committed }): compare below `dir` (default <out>/capture), release into the repository */
export function captureTarget(mode, file, { repo, out, dir }) {
    const relative = String(file).replace(/\\/g, '/');
    if (relative.startsWith('/') || relative.split('/').includes('..') || !/^(docs\/images|site\/assets\/images)\/[^/]+\.(png|gif)$/.test(relative)) {
        throw new Error(`capture ${file}: an image is a file in docs/images/ or site/assets/images/`);
    }
    const committed = `${repo}/${relative}`;
    if (mode === 'release') return { written: committed, committed };
    if (mode === 'compare') return { written: `${dir ?? `${out}/capture`}/${relative}`, committed };
    return undefined;
}

/**
 * What is wrong with the pose (a list of texts, empty when it is right). `observed`: { size: { width, height }, overlays: { name: count },
 * panel: true/false, missing: [what capture.shows names that is not visible] }; `capture`: the step's capture (allow, panel); in
 * 'off' mode the window size is not checked (CI's screens are 1024x768).
 */
export function poseProblems(observed, capture = {}, mode = 'off') {
    const problems = [];
    const allowed = new Set(capture.allow ?? []);
    for (const name of OVERLAYS) {
        const count = observed.overlays?.[name] ?? 0;
        if (count > 0 && !allowed.has(name)) problems.push(`${count === 1 ? 'a' : count} ${name}${count === 1 ? '' : 's'} on the screen that the capture does not name (capture.allow)`);
    }
    for (const name of allowed) if (!OVERLAYS.includes(name)) problems.push(`capture.allow: unknown overlay "${name}"`);
    if (capture.panel === 'closed' && observed.panel) problems.push('the panel is open, the capture wants it closed');
    if (capture.panel === 'open' && !observed.panel) problems.push('the panel is closed, the capture wants it open');
    for (const what of observed.missing ?? []) problems.push(`not visible: ${what} (capture.shows)`);
    if (mode !== 'off' && observed.size && (observed.size.width !== CAPTURE_SIZE.width || observed.size.height !== CAPTURE_SIZE.height)) {
        problems.push(`the window is ${observed.size.width}x${observed.size.height}, a capture needs ${CAPTURE_SIZE.width}x${CAPTURE_SIZE.height}`);
    }
    return problems;
}

/** ImageMagick -draw arguments that paint the boxes ({ x, y, width, height }) black: the volatile regions left out of the diff */
export function maskArgs(boxes) {
    const found = (boxes ?? []).filter(b => b && b.width > 0 && b.height > 0);
    if (!found.length) return [];
    return ['-fill', 'black', ...found.flatMap(b => ['-draw', `rectangle ${Math.floor(b.x)},${Math.floor(b.y)} ${Math.ceil(b.x + b.width) - 1},${Math.ceil(b.y + b.height) - 1}`])];
}

/**
 * The verdict of a diff: { status: 'new' | 'same' | 'changed', share, detail }. `committed` and `written` are { width, height } (committed
 * undefined: no committed image), `changedPixels` the count of `magick compare -metric AE -fuzz 3%` (for a GIF: the larger of its first
 * and last frame). A changed size is always CHANGED.
 */
export function diffVerdict({ committed, written, changedPixels }, threshold = DIFF.threshold) {
    if (!committed) return { status: 'new', share: 1, detail: 'no committed image' };
    if (committed.width !== written.width || committed.height !== written.height) {
        return { status: 'changed', share: 1, detail: `size ${committed.width}x${committed.height} -> ${written.width}x${written.height}` };
    }
    const share = changedPixels / (written.width * written.height);
    return { status: share > threshold ? 'changed' : 'same', share, detail: `${(share * 100).toFixed(2)}% of the pixels differ` };
}

/** The number in `magick compare -metric AE` output ("1234" or "1234 (0.0123)"; 1.2e+06 too) */
export function parseCompareOutput(text) {
    const m = /^\s*([\d.]+(?:e[+-]?\d+)?)/i.exec(String(text));
    if (!m) throw new Error(`magick compare said: ${String(text).trim().slice(0, 200)}`);
    return Math.round(Number(m[1]));
}

/**
 * Waits until the screen settles (pacing.sh's settle): `min` for the UI to react, then grabs (`hash()`) `poll` apart until `stable` in a
 * row are the same, then `step`; at most about `max` seconds. `sleep(s)` and `hash()` are given (tests pass fakes). Returns
 * { seconds: the time slept, settled: whether the screen came to rest }.
 */
export async function settle({ hash, sleep }, { min, poll, stable, step, max } = PACE) {
    let slept = 0;
    const nap = async s => { await sleep(s); slept += s; };
    const polls = Math.max(1, Math.floor((max - min - step) / poll));
    await nap(min);
    let previous = await hash();
    let same = 1;
    let settled = false;
    for (let i = 0; i < polls; i++) {
        await nap(poll);
        const now = await hash();
        if (now === previous) {
            same++;
            if (same >= stable) { settled = true; break; }
        } else {
            same = 1;
            previous = now;
        }
    }
    await nap(step);
    return { seconds: Math.round(slept * 1000) / 1000, settled };
}

/**
 * The dead time of a recording: the waits ({ start, end } in seconds since the recording started) longer than `minimum`, merged where
 * they overlap, each without its last `keep` seconds (so the GIF shows the moment it ends). Returns [{ start, end }] to cut.
 */
export function deadIntervals(waits, { minimum, keep } = DEAD) {
    const long = (waits ?? []).filter(w => w.end - w.start > minimum).map(w => ({ start: w.start, end: w.end - keep })).sort((a, b) => a.start - b.start);
    const merged = [];
    for (const w of long) {
        const last = merged.at(-1);
        if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
        else merged.push({ ...w });
    }
    return merged.map(w => ({ start: round(w.start), end: round(w.end) }));
}

const round = n => Math.round(n * 1000) / 1000;

/** The seconds of a recording that remain after the cut */
export function keptSeconds(total, cuts) {
    return round(total - (cuts ?? []).reduce((sum, c) => sum + Math.max(0, Math.min(c.end, total) - Math.max(c.start, 0)), 0));
}

/**
 * The ffmpeg video filter that turns the recording into the GIF: the cut (select out the dead intervals, timestamps renumbered), GIF.fps,
 * the crop ({ x, y, width, height } in screen pixels, or none: the whole screen), the scale (a width; default GIF.width for the whole
 * screen, none for a crop: a crop is shown at full size unless a width is given), the palette.
 */
export function gifFilter({ cuts = [], crop, width } = {}) {
    const parts = [];
    if (cuts.length) {
        parts.push(`select='not(${cuts.map(c => `between(t,${c.start},${c.end})`).join('+')})'`, 'setpts=N/FRAME_RATE/TB');
    }
    parts.push(`fps=${GIF.fps}`);
    if (crop) parts.push(`crop=${even(crop.width)}:${even(crop.height)}:${Math.round(crop.x)}:${Math.round(crop.y)}`);
    const scale = width ?? (crop ? undefined : GIF.width);
    if (scale) parts.push(`scale=${scale}:-1:flags=lanczos`);
    return `${parts.join(',')},split[a][b];[a]palettegen=max_colors=${GIF.colors}[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`;
}

const even = n => Math.max(2, Math.round(n / 2) * 2);

/** A line of the CHANGED list for the output: "CAPTURE same docs/images/x.png 0.12% ..." */
export function captureLine(entry) {
    const tag = { same: 'same   ', changed: 'CHANGED', new: 'NEW    ', failed: 'FAILED ' }[entry.status] ?? entry.status;
    return `CAPTURE ${tag} ${entry.file}: ${entry.detail ?? ''}${entry.written && entry.written !== entry.committed ? ` (written ${entry.written})` : ''}`;
}
