// The tour video (VIDEO=1): a clip of each step of tour-video.mjs, recorded from the run's own X display like a GIF (capture.mjs's
// Recorder: x11grab, the pacing after each input, the long waits cut), encoded as H.264 1280x800 and, at the end of the run, joined in
// the list's order into site/assets/tour.mp4 with its captions (tour.vtt), its poster (tour.jpg) and the list of the steps in
// site/index.html. A run that misses a clip writes what it has below <out>/video only. The pure rules are in video-rules.mjs.
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { Recorder } from './capture.mjs';
import { VIDEO, VIDEO_FILES, clipArgs, concatList, webVtt, withSteps } from './video-rules.mjs';

const run = promisify(execFile);

/** A file's duration in seconds (ffprobe) */
async function duration(file) {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    return Number(stdout.trim());
}

export class TourVideo {
    /** `list`: tour-video.mjs's entries; `out`: the run's output folder; `repo`: where site/ is */
    constructor({ list, out, repo }) {
        this.list = list;
        this.repo = repo;
        this.dir = join(out, 'video');
        mkdirSync(join(this.dir, 'raw'), { recursive: true });
        this.recording = undefined;
        this.clips = new Map();
        this.failures = [];
    }

    /** The recorder of the clip that runs now (for the pacing, ctx.hold and the cut of the waits), or undefined */
    get recorder() { return this.recording?.recorder; }

    entry(step) { return this.list.find(e => e.step === step.id); }

    /** Before a step of the list: the recording starts, the first view stays `before` seconds */
    async beforeStep(session, step) {
        const entry = this.entry(step);
        if (!entry) return;
        const recorder = new Recorder({ work: join(this.dir, 'raw'), fps: VIDEO.recordFps });
        Recorder.pace(session.win, () => this.recorder);
        await recorder.start(join(this.dir, 'raw', `${step.id}.mp4`));
        this.recording = { recorder, entry, cues: {} };
        console.log(`      video: recording ${step.id} (first frame after ${recorder.startedIn.toFixed(1)} s)`);
        await recorder.hold(entry.before ?? 0.5);
    }

    /** ctx.cue(name): this moment of the clip (the entry's `to` ends the clip there) */
    cue(name) {
        const r = this.recording;
        if (r?.recorder.active) r.cues[name] = r.recorder.now();
    }

    /** A step failed: its recording is dropped (the video is then not written to the site) */
    async failed(step) {
        if (!this.recording) return;
        const { recorder, entry } = this.recording;
        this.recording = undefined;
        await recorder.abort();
        this.failures.push(`${entry.step}: step ${step.id} failed during the recording`);
    }

    /** After a step passed: its clip (the last view held `after` seconds, encoded); returns what the output says about it */
    async afterStep(step) {
        if (!this.recording || this.recording.entry.step !== step.id) return undefined;
        const { recorder, entry, cues } = this.recording;
        this.recording = undefined;
        for (const name of [entry.from, entry.to].filter(n => n !== undefined)) {
            if (cues[name] !== undefined) continue;
            await recorder.abort();
            throw new Error(`the step never called ctx.cue('${name}')`);
        }
        // the last view: after the cue when the clip ends there (the cue's own hold is the step's), else now
        if (entry.to === undefined) await recorder.hold(entry.after ?? 1.5);
        const { seconds, cuts } = await recorder.finish();
        // (ffmpeg writes a moment more after the stop: the clip ends where the hold ended)
        const to = entry.to !== undefined ? cues[entry.to] : seconds;
        const from = entry.from !== undefined ? cues[entry.from] : undefined;
        const kept = cuts.filter(c => c.start < to && (from === undefined || c.end > from));
        const raw = recorder.mp4;
        const file = join(this.dir, `clip-${step.id}.mp4`);
        await run('ffmpeg', clipArgs(raw, file, { cuts: kept, from, to }), { maxBuffer: 16 * 1024 * 1024 });
        rmSync(raw, { force: true });
        const clip = { step: step.id, caption: entry.caption, file, seconds: await duration(file), recorded: Math.round(seconds * 10) / 10, cuts: kept.length };
        this.clips.set(step.id, clip);
        return { ...clip, seconds: Math.round(clip.seconds * 10) / 10 };
    }

    /** The end of the run: the clips joined in the list's order; to the site when every clip is there. Returns the lines to print. */
    async assemble() {
        if (this.recording) await this.failed({ id: this.recording.entry.step });
        const missing = this.list.filter(e => !this.clips.has(e.step)).map(e => e.step);
        const clips = this.list.filter(e => this.clips.has(e.step)).map(e => this.clips.get(e.step));
        if (!clips.length) return [`VIDEO no clip recorded${this.failures.length ? `: ${this.failures.join('; ')}` : ''}`];
        const complete = missing.length === 0;
        const to = rel => complete ? join(this.repo, rel) : join(this.dir, rel.split('/').pop());
        const files = { video: to(VIDEO_FILES.video), captions: to(VIDEO_FILES.captions), poster: to(VIDEO_FILES.poster) };
        const list = join(this.dir, 'clips.txt');
        writeFileSync(list, concatList(clips.map(c => c.file)));
        const joined = join(this.dir, 'tour.mp4');
        await run('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', joined]);
        const poster = clips.find(c => this.list.find(e => e.step === c.step)?.poster) ?? clips[0];
        const posterFile = join(this.dir, 'tour.jpg');
        await run('ffmpeg', ['-loglevel', 'error', '-y', '-sseof', '-0.2', '-i', poster.file, '-frames:v', '1', '-q:v', '3', posterFile]);
        const vtt = webVtt(clips);
        writeFileSync(join(this.dir, 'tour.vtt'), vtt);
        if (complete) {
            for (const [from, target] of [[joined, files.video], [posterFile, files.poster]]) { mkdirSync(dirname(target), { recursive: true }); copyFileSync(from, target); }
            writeFileSync(files.captions, vtt);
            const site = join(this.repo, 'site', 'index.html');
            if (existsSync(site)) writeFileSync(site, withSteps(readFileSync(site, 'utf8'), clips));
        }
        const total = await duration(joined);
        const size = statSync(joined).size;
        const lines = [
            `VIDEO ${complete ? 'written' : `NOT written to the site (missing: ${missing.join(', ')})`}: ${files.video}, ${Math.floor(total / 60)} min ${Math.round(total % 60)} s, ${(size / 1024 / 1024).toFixed(1)} MB${size > VIDEO.maxBytes ? ` (over ${VIDEO.maxBytes / 1024 / 1024} MB)` : ''}`,
            ...clips.map(c => `      ${c.step} ${c.seconds.toFixed(1)} s (${c.recorded} s recorded${c.cuts ? `, ${c.cuts} wait(s) cut` : ''}): ${c.caption}`),
            ...(complete ? [`      captions ${files.captions}, poster ${files.poster} (${poster.step}), the steps in site/index.html`] : []),
            ...this.failures.map(f => `      FAILED ${f}`),
        ];
        return lines;
    }
}
