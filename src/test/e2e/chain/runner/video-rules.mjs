// The pure parts of the tour video (no Playwright, no processes; src/test/unit/e2e/chainVideo.test.ts tests them): the run mode, the
// chapters a video run needs, the check of tour-video.mjs, the ffmpeg filter of a clip, the captions (WebVTT) and the list of the
// steps on the site. runner/video.mjs records and encodes; README.md, "The tour video".

/**
 * The video: recorded at 25 fps from the 1600x1000 screen, written as H.264 1280x800 (the same shape), CRF 28 (UI on a still
 * background compresses well; the probe of 2026-12-25 kept text readable at that), at most 15 MB
 */
export const VIDEO = { recordFps: 25, width: 1280, height: 800, crf: 28, preset: 'slow', maxBytes: 15 * 1024 * 1024 };
/** Where the release run writes the video, its captions and its poster (the site's) */
export const VIDEO_FILES = { video: 'site/assets/tour.mp4', captions: 'site/assets/tour.vtt', poster: 'site/assets/tour.jpg' };
/** The markers in site/index.html between which the video run writes the list of its steps */
export const STEPS_MARKERS = { start: '<!-- tour-video steps: written by the chain (VIDEO=1), do not edit -->', end: '<!-- /tour-video steps -->' };
const ENTRY_KEYS = new Set(['step', 'caption', 'before', 'after', 'from', 'to', 'poster']);

/** VIDEO=1 records the tour video; VIDEO unset, '' or 0 does not. Not together with a capture run (one recording at a time). */
export function videoMode(env = {}) {
    const value = String(env.VIDEO ?? '').trim();
    if (value === '' || value === '0') return false;
    if (value !== '1') throw new Error(`VIDEO=${value}: use 1 (the tour video) or leave it unset`);
    if (!['', '0'].includes(String(env.CAPTURE ?? '').trim())) throw new Error('VIDEO=1 and CAPTURE together: run the screenshots and the tour video one after the other');
    return true;
}

/** The problems of the tour list (an unknown step, a step twice, no or two posters, a caption missing, a bad pause) */
export function tourProblems(list, stepIds) {
    const problems = [];
    const seen = new Set();
    for (const [i, entry] of (list ?? []).entries()) {
        const at = `tour-video.mjs entry ${i + 1}${entry?.step ? ` (${entry.step})` : ''}`;
        for (const key of Object.keys(entry ?? {})) if (!ENTRY_KEYS.has(key)) problems.push(`${at}: unknown key "${key}"`);
        if (!stepIds.includes(entry?.step)) problems.push(`${at}: no step ${entry?.step} in the chain`);
        if (seen.has(entry?.step)) problems.push(`${at}: the step is in the list twice`);
        seen.add(entry?.step);
        if (typeof entry?.caption !== 'string' || !entry.caption.trim() || /\n/.test(entry.caption)) problems.push(`${at}: caption must be one line of text`);
        for (const key of ['before', 'after']) if (entry?.[key] !== undefined && !(typeof entry[key] === 'number' && entry[key] >= 0 && entry[key] <= 10)) problems.push(`${at}: ${key} is 0 to 10 seconds`);
        for (const key of ['from', 'to']) if (entry?.[key] !== undefined && (typeof entry[key] !== 'string' || !entry[key])) problems.push(`${at}: ${key} names a ctx.cue of the step`);
    }
    const posters = (list ?? []).filter(e => e?.poster).length;
    if (posters !== 1) problems.push(`tour-video.mjs: exactly one entry has poster: true (${posters} have)`);
    return problems;
}

/** The chapters (their IDs, as CHAPTERS= takes them, in the chain's order) that hold the tour's steps */
export function videoChapters(list, chapters) {
    const wanted = new Set((list ?? []).map(e => e.step));
    return chapters.filter(c => c.steps.some(s => wanted.has(s.id))).map(c => c.id).join(',');
}

const round = n => Math.round(n * 1000) / 1000;

/**
 * The ffmpeg filter of a clip: the frames from `from` up to `to` (seconds of the recording; none: from the start, to the end), the long
 * waits (`cuts`) left out, the timestamps renumbered, scaled to the video's size
 */
export function clipFilter({ cuts = [], from, to, width = VIDEO.width, height = VIDEO.height } = {}) {
    const keep = [];
    if (from !== undefined) keep.push(`gte(t,${round(from)})`);
    if (to !== undefined) keep.push(`lte(t,${round(to)})`);
    if (cuts.length) keep.push(`not(${cuts.map(c => `between(t,${round(c.start)},${round(c.end)})`).join('+')})`);
    const parts = [];
    if (keep.length) parts.push(`select='${keep.join('*')}'`, 'setpts=N/FRAME_RATE/TB');
    parts.push(`scale=${width}:${height}:flags=lanczos`, 'format=yuv420p');
    return parts.join(',');
}

/** The ffmpeg arguments that encode a recording into a clip (every clip the same way, so the clips join without encoding again) */
export function clipArgs(raw, clip, options = {}) {
    return ['-loglevel', 'error', '-y', '-i', raw, '-vf', clipFilter(options), '-r', String(VIDEO.recordFps), '-an',
        '-c:v', 'libx264', '-preset', VIDEO.preset, '-crf', String(VIDEO.crf), '-profile:v', 'high', '-pix_fmt', 'yuv420p', clip];
}

/** The concat demuxer's list of the clips */
export function concatList(files) {
    return files.map(f => `file '${String(f).replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

/** 75.5 -> "00:01:15.500" (WebVTT) */
export function timestamp(seconds) {
    const ms = Math.max(0, Math.round(seconds * 1000));
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
}

/** 75.5 -> "1:15" (the list on the site) */
export const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Where each clip starts and ends in the joined video: [{ ...clip, start, end }] from the clips' seconds */
export function timeline(clips) {
    let at = 0;
    return clips.map(clip => {
        const entry = { ...clip, start: round(at), end: round(at + clip.seconds) };
        at += clip.seconds;
        return entry;
    });
}

/** The captions: one cue per clip, its caption for the whole clip */
export function webVtt(clips) {
    return ['WEBVTT', '', ...timeline(clips).flatMap((c, i) => [`${i + 1}`, `${timestamp(c.start)} --> ${timestamp(c.end)}`, c.caption, ''])].join('\n');
}

const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The list of the steps on the site: each clip's start and caption */
export function stepsHtml(clips, indent = '      ') {
    return timeline(clips).map(c => `${indent}<li><span class="t">${clock(c.start)}</span> ${escapeHtml(c.caption)}</li>`).join('\n');
}

/** site/index.html with the list between the markers replaced (the end marker on a line of its own; its indent is the list's) */
export function withSteps(html, clips) {
    const start = html.indexOf(STEPS_MARKERS.start);
    const end = html.indexOf(STEPS_MARKERS.end);
    if (start < 0 || end < start) throw new Error(`site/index.html has no ${STEPS_MARKERS.start} ... ${STEPS_MARKERS.end}`);
    const line = html.lastIndexOf('\n', end) + 1;
    const indent = html.slice(line, end);
    if (line <= start || !/^[ \t]*$/.test(indent)) throw new Error(`site/index.html: ${STEPS_MARKERS.end} must be on a line of its own`);
    return `${html.slice(0, start + STEPS_MARKERS.start.length)}\n${stepsHtml(clips, `${indent}  `)}\n${html.slice(line)}`;
}
