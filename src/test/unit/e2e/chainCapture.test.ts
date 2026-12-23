/**
 * src/test/e2e/chain/runner/capture-rules.mjs: the pure parts of the chain's captures (CM0 of the 1.9 plan): the run mode, where an
 * image goes, the pose rules, the diff verdict and its masks, the pacing of a recording and the dead-time cut of a GIF. The module is
 * ESM, so each case runs in a node child process, as chainRunner.test.ts does.
 */
import { execFile } from 'child_process';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const rules = pathToFileURL(join(resolve(__dirname, '../../e2e/chain/runner'), 'capture-rules.mjs')).href;

/** Runs `body` (an async function body with `rules` = the module) in node; returns what it returns (JSON) */
function run(body: string): Promise<any> {
    const script = `import * as rules from ${JSON.stringify(rules)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result === undefined ? null : result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], (error, stdout, stderr) =>
        error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

describe('chain captures: the run mode', () => {
    it('is off by default, compare for CAPTURE=compare, the release run for CAPTURE=1', async () => {
        const r = await run(`return [{}, { CAPTURE: '' }, { CAPTURE: '0' }, { CAPTURE: 'compare' }, { CAPTURE: '1' }, { CAPTURE: 'release' }].map(e => rules.captureMode(e));`);
        expect(r).toEqual(['off', 'off', 'off', 'compare', 'release', 'release']);
    });

    it('refuses a value it does not know (a typo must not silently skip the images)', async () => {
        const r = await run(`try { rules.captureMode({ CAPTURE: 'yes please' }); return 'accepted'; } catch (e) { return e.message; }`);
        expect(r).toMatch(/CAPTURE=yes please: use 1 .*compare/);
    });

    it('writes compare images below the output folder and release images over the committed ones', async () => {
        const r = await run(`const where = { repo: '/r', out: '/o' };
            return [rules.captureTarget('compare', 'docs/images/a.png', where), rules.captureTarget('compare', 'site/assets/images/b.gif', { ...where, dir: '/c' }),
                rules.captureTarget('release', 'docs/images/a.png', where), rules.captureTarget('off', 'docs/images/a.png', where)];`);
        expect(r).toEqual([
            { written: '/o/capture/docs/images/a.png', committed: '/r/docs/images/a.png' },
            { written: '/c/site/assets/images/b.gif', committed: '/r/site/assets/images/b.gif' },
            { written: '/r/docs/images/a.png', committed: '/r/docs/images/a.png' },
            null,
        ]);
    });

    it('only into docs/images and site/assets/images', async () => {
        const r = await run(`return ['src/a.png', 'docs/images/../../x.png', '/abs/docs/images/a.png', 'docs/images/sub/a.png'].map(f => {
            try { rules.captureTarget('release', f, { repo: '/r', out: '/o' }); return 'accepted'; } catch (e) { return 'refused'; } });`);
        expect(r).toEqual(['refused', 'refused', 'refused', 'refused']);
    });
});

describe('chain captures: the pose rules', () => {
    const calm = `{ size: { width: 1600, height: 1000 }, overlays: { toast: 0, hover: 0, menu: 0, quickinput: 0, dialog: 0, debug: 0 }, panel: false, missing: [] }`;

    it('a calm window of the capture size is right', async () => {
        expect(await run(`return rules.poseProblems(${calm}, {}, 'compare');`)).toEqual([]);
    });

    it('an overlay the capture does not name fails it; one it names (capture.allow) does not', async () => {
        const r = await run(`const o = ${calm}; o.overlays.toast = 1; o.overlays.hover = 2; o.overlays.menu = 2;
            return [rules.poseProblems(o, {}, 'off'), rules.poseProblems(o, { allow: ['menu', 'toast', 'hover'] }, 'off')];`);
        expect(r[0]).toEqual([
            'a toast on the screen that the capture does not name (capture.allow)',
            '2 hovers on the screen that the capture does not name (capture.allow)',
            '2 menus on the screen that the capture does not name (capture.allow)',
        ]);
        expect(r[1]).toEqual([]);
    });

    it('checks the panel as declared and what capture.shows names', async () => {
        const r = await run(`const open = { ...${calm}, panel: true, missing: ['the NuGet list has rows'] };
            return [rules.poseProblems(open, { panel: 'closed' }), rules.poseProblems(${calm}, { panel: 'open' })];`);
        expect(r[0]).toEqual(['the panel is open, the capture wants it closed', 'not visible: the NuGet list has rows (capture.shows)']);
        expect(r[1]).toEqual(['the panel is closed, the capture wants it open']);
    });

    it('checks the window size only in a capture run (CI screens are 1024x768)', async () => {
        const r = await run(`const small = { ...${calm}, size: { width: 1024, height: 768 } };
            return [rules.poseProblems(small, {}, 'off'), rules.poseProblems(small, {}, 'compare'), rules.poseProblems(small, {}, 'release')];`);
        expect(r[0]).toEqual([]);
        expect(r[1]).toEqual(['the window is 1024x768, a capture needs 1600x1000']);
        expect(r[2]).toEqual(r[1]);
    });
});

describe('chain captures: the diff', () => {
    it('is the same at or under 0.5% of the pixels, changed over it, always changed for another size, new without a committed image', async () => {
        const r = await run(`const s = { width: 1600, height: 1000 };
            return [rules.diffVerdict({ committed: s, written: s, changedPixels: 8000 }), rules.diffVerdict({ committed: s, written: s, changedPixels: 8001 }),
                rules.diffVerdict({ committed: { width: 1600, height: 990 }, written: s, changedPixels: 0 }), rules.diffVerdict({ committed: undefined, written: s })];`);
        expect(r[0]).toEqual({ status: 'same', share: 0.005, detail: '0.50% of the pixels differ' });
        expect(r[1].status).toBe('changed');
        expect(r[2]).toEqual({ status: 'changed', share: 1, detail: 'size 1600x990 -> 1600x1000' });
        expect(r[3].status).toBe('new');
    });

    it('paints the volatile boxes black (whole pixels, inclusive corners) and skips empty ones', async () => {
        const r = await run(`return [rules.maskArgs([{ x: 10.4, y: 20, width: 30, height: 5.5 }, { x: 0, y: 0, width: 0, height: 9 }, null]), rules.maskArgs([])];`);
        expect(r).toEqual([['-fill', 'black', '-draw', 'rectangle 10,20 40,25'], []]);
    });

    it("reads ImageMagick's AE count, plain or with its normalized share", async () => {
        const r = await run(`return [rules.parseCompareOutput('1234'), rules.parseCompareOutput('1.5e+06 (0.9375)'), rules.parseCompareOutput('56 (0.000035)')];`);
        expect(r).toEqual([1234, 1500000, 56]);
        await expect(run(`return rules.parseCompareOutput('compare: image widths or heights differ');`)).rejects.toThrow(/magick compare said/);
    });
});

describe('chain captures: pacing and the dead-time cut', () => {
    /** settle() on a fake clock: `screens` are the hashes the grabs return in turn (the last one repeats) */
    const settleWith = (screens: string[]) => run(`
        const screens = ${JSON.stringify(screens)}; let i = 0; const slept = [];
        const r = await rules.settle({ hash: async () => screens[Math.min(i++, screens.length - 1)], sleep: async s => { slept.push(s); } });
        return { ...r, grabs: i, slept };`);

    it('waits for the UI to react, then for three equal grabs in a row, then 0.2 s (pacing.sh)', async () => {
        const r = await settleWith(['a', 'b', 'c', 'c', 'c']);
        expect(r.settled).toBe(true);
        expect(r.grabs).toBe(5);
        expect(r.slept).toEqual([0.3, 0.1, 0.1, 0.1, 0.1, 0.2]);
        expect(r.seconds).toBeCloseTo(0.9, 5);
    });

    it('gives up after about 4 s on a screen that keeps changing (a spinner)', async () => {
        const r = await run(`let n = 0; const r = await rules.settle({ hash: async () => String(n++), sleep: async () => {} }); return { ...r, grabs: n };`);
        expect(r.settled).toBe(false);
        expect(r.grabs).toBe(1 + 35);
        expect(r.seconds).toBeLessThanOrEqual(4);
    });

    it('cuts waits over 4 s out of a recording but their last 0.2 s, merging overlaps', async () => {
        const r = await run(`return rules.deadIntervals([{ start: 1, end: 3 }, { start: 5, end: 20 }, { start: 18, end: 30.5 }, { start: 40, end: 44 }, { start: 50, end: 54.5 }]);`);
        expect(r).toEqual([{ start: 5, end: 30.3 }, { start: 50, end: 54.3 }]);
    });

    it('turns the cut into the ffmpeg filter of capture.sh: select, 8 fps, the scale or crop, a 128-colour palette', async () => {
        const r = await run(`return [rules.gifFilter({}), rules.gifFilter({ cuts: [{ start: 5, end: 30.3 }, { start: 50, end: 54.3 }] }),
            rules.gifFilter({ crop: { x: 48, y: 36, width: 1131, height: 964 } }), rules.gifFilter({ crop: { x: 0, y: 0, width: 800, height: 600 }, width: 480 })];`);
        const palette = 'split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4';
        expect(r[0]).toBe(`fps=8,scale=960:-1:flags=lanczos,${palette}`);
        expect(r[1]).toBe(`select='not(between(t,5,30.3)+between(t,50,54.3))',setpts=N/FRAME_RATE/TB,fps=8,scale=960:-1:flags=lanczos,${palette}`);
        expect(r[2]).toBe(`fps=8,crop=1132:964:48:36,${palette}`);
        expect(r[3]).toBe(`fps=8,crop=800:600:0:0,scale=480:-1:flags=lanczos,${palette}`);
    });

    it('counts the seconds left after the cut', async () => {
        expect(await run(`return [rules.keptSeconds(60, [{ start: 5, end: 30.3 }, { start: 50, end: 54.3 }]), rules.keptSeconds(10, [{ start: 8, end: 30 }]), rules.keptSeconds(10, [])];`))
            .toEqual([30.4, 8, 10]);
    });
});
