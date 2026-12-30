/**
 * src/test/e2e/chain/runner/video-rules.mjs and tour-video.mjs: the pure parts of the chain's tour video (VIDEO=1): the run mode, the
 * check of the tour list against the chain's steps, the chapters a video run needs, the ffmpeg filter of a clip, the captions and the
 * list of the steps on the site. The modules are ESM, so each case runs in a node child process, as chainCapture.test.ts does.
 */
import { execFile } from 'child_process';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const chain = resolve(__dirname, '../../e2e/chain');
const url = (path: string) => pathToFileURL(join(chain, path)).href;
const REPO = resolve(__dirname, '../../../..');

/** Runs `body` (an async function body with `rules` = video-rules.mjs, `TOUR_VIDEO`, `loadScenario`) in node; returns what it returns */
function run(body: string): Promise<any> {
    const script = `import * as rules from ${JSON.stringify(url('runner/video-rules.mjs'))};
import { TOUR_VIDEO } from ${JSON.stringify(url('tour-video.mjs'))};
import { loadScenario } from ${JSON.stringify(url('runner/scenario.mjs'))};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result === undefined ? null : result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, CHAIN_SELFTEST: '1' } }, (error, stdout, stderr) =>
        error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

describe('chain tour video: the run mode', () => {
    it('is on for VIDEO=1 only, and refuses other values and a capture run at the same time', async () => {
        const r = await run(`const tryMode = env => { try { return rules.videoMode(env); } catch (e) { return e.message; } };
            return [tryMode({}), tryMode({ VIDEO: '' }), tryMode({ VIDEO: '0' }), tryMode({ VIDEO: '1' }), tryMode({ VIDEO: 'yes' }), tryMode({ VIDEO: '1', CAPTURE: '1' }), tryMode({ VIDEO: '1', CAPTURE: '0' })];`);
        expect(r.slice(0, 4)).toEqual([false, false, false, true]);
        expect(r[4]).toMatch(/VIDEO=yes: use 1/);
        expect(r[5]).toMatch(/VIDEO=1 and CAPTURE together/);
        expect(r[6]).toBe(true);
    });
});

describe('chain tour video: the list (tour-video.mjs)', () => {
    it('names steps of the chain, each once, with a caption, and one poster', async () => {
        const r = await run(`const chapters = await loadScenario(${JSON.stringify(chain)});
            return rules.tourProblems(TOUR_VIDEO, chapters.flatMap(c => c.steps.map(s => s.id)));`);
        expect(r).toEqual([]);
    });

    it('reports an unknown step, a step twice, a missing caption, a bad pause, an unknown key and no poster', async () => {
        const r = await run(`return rules.tourProblems([
            { step: '9.99', caption: 'x' }, { step: '1.1', caption: '' }, { step: '1.1', caption: 'y', after: 30, colour: 'red' },
        ], ['1.1']);`);
        expect(r).toEqual(expect.arrayContaining([
            expect.stringMatching(/entry 1 \(9\.99\): no step 9\.99/),
            expect.stringMatching(/entry 2 \(1\.1\): caption must be one line/),
            expect.stringMatching(/entry 3 \(1\.1\): the step is in the list twice/),
            expect.stringMatching(/entry 3 \(1\.1\): after is 0 to 10 seconds/),
            expect.stringMatching(/entry 3 \(1\.1\): unknown key "colour"/),
            expect.stringMatching(/exactly one entry has poster: true \(0 have\)/),
        ]));
    });

    it('needs the chapters that hold its steps, in the chain\'s order', async () => {
        const r = await run(`const chapters = [{ id: 2, steps: [{ id: '2.1' }] }, { id: 3, steps: [{ id: '3.1' }] }, { id: 7, steps: [{ id: '7.2' }] }];
            return rules.videoChapters([{ step: '7.2' }, { step: '2.1' }], chapters);`);
        expect(r).toBe('2,7');
    });

    it('each step of a cue (`from`, `to`) calls ctx.cue with that name in its chapter', async () => {
        const r = await run(`const chapters = await loadScenario(${JSON.stringify(chain)});
            return TOUR_VIDEO.flatMap(e => [e.from, e.to].filter(Boolean).map(name => ({ step: e.step, name, calls: String(chapters.flatMap(c => c.steps).find(s => s.id === e.step).run).includes("ctx.cue('" + name + "')") })));`);
        expect(r.length).toBeGreaterThan(0);
        for (const entry of r) expect(entry).toEqual({ ...entry, calls: true });
    });
});

describe('chain tour video: a clip', () => {
    it('keeps the frames from and up to the cues, leaves the long waits out and scales to 1280x800', async () => {
        const r = await run(`return [rules.clipFilter({}), rules.clipFilter({ cuts: [{ start: 2, end: 9.5 }, { start: 12, end: 20 }], to: 25.1234 }), rules.clipFilter({ from: 4, to: 9 })];`);
        expect(r[0]).toBe('scale=1280:800:flags=lanczos,format=yuv420p');
        expect(r[1]).toBe("select='lte(t,25.123)*not(between(t,2,9.5)+between(t,12,20))',setpts=N/FRAME_RATE/TB,scale=1280:800:flags=lanczos,format=yuv420p");
        expect(r[2]).toBe("select='gte(t,4)*lte(t,9)',setpts=N/FRAME_RATE/TB,scale=1280:800:flags=lanczos,format=yuv420p");
    });

    it('encodes every clip the same way (H.264, 25 fps, no sound), so they join without another encoding', async () => {
        const r = await run(`return rules.clipArgs('raw.mp4', 'clip.mp4', { to: 3 });`);
        expect(r.join(' ')).toMatch(/-i raw\.mp4 -vf select='lte\(t,3\)'.* -r 25 -an -c:v libx264 .*-pix_fmt yuv420p clip\.mp4$/);
    });

    it('lists the clips for the concat demuxer, a quote in a path escaped', async () => {
        const r = await run(`return rules.concatList(['/o/clip-2.1.mp4', "/o/it's.mp4"]);`);
        expect(r).toBe("file '/o/clip-2.1.mp4'\nfile '/o/it'\\''s.mp4'\n");
    });
});

describe('chain tour video: captions and the list on the site', () => {
    it('writes one WebVTT cue per clip, from its start to its end in the joined video', async () => {
        const r = await run(`return rules.webVtt([{ caption: 'Open', seconds: 4.5 }, { caption: 'Build', seconds: 3661.25 }]);`);
        expect(r).toBe('WEBVTT\n\n1\n00:00:00.000 --> 00:00:04.500\nOpen\n\n2\n00:00:04.500 --> 01:01:05.750\nBuild\n');
    });

    it('replaces the list between the markers of site/index.html, the captions escaped, the times as m:ss', async () => {
        const r = await run(`const html = '<ol>\\n  ' + rules.STEPS_MARKERS.start + '\\n  <li>old</li>\\n  ' + rules.STEPS_MARKERS.end + '\\n</ol>';
            return rules.withSteps(html, [{ caption: 'Open <Contoso>', seconds: 61 }, { caption: 'Build & run', seconds: 5 }]);`);
        expect(r).toContain('<li><span class="t">0:00</span> Open &lt;Contoso&gt;</li>\n');
        expect(r).toContain('<li><span class="t">1:01</span> Build &amp; run</li>\n');
        expect(r).not.toContain('old');
    });

    it('refuses a page without the markers', async () => {
        const r = await run(`try { rules.withSteps('<p></p>', []); return 'written'; } catch (e) { return e.message; }`);
        expect(r).toMatch(/has no <!-- tour-video steps/);
    });

    it('site/index.html has the markers, the video with its poster and captions', () => {
        const html = readFileSync(join(REPO, 'site', 'index.html'), 'utf8');
        expect(html).toContain('<!-- tour-video steps: written by the chain (VIDEO=1), do not edit -->');
        expect(html).toMatch(/<video controls preload="none"[^>]* poster="assets\/tour\.jpg"><source src="assets\/tour\.mp4" type="video\/mp4"><track kind="captions" src="assets\/tour\.vtt"/);
    });
});
