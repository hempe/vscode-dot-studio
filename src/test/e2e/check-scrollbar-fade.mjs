// #96: the scroll bars of our webviews fade in and out like VS Code's own. In the Solution Explorer's tree (all views share the
// page style of providers/views/scrollbar.ts and trackScrolling of webview/shared/scrollbarFade.ts): the thumb is not there at rest,
// shows while the list scrolls (also with the mouse elsewhere) and while the mouse is over the list, in the theme's slider colour,
// and fades out afterwards (an in-between shade on the way); with reduced motion it goes without the in-between shades.
// Measured on screenshots of the scroll bar's strip: Chromium has no computed style for a scroll bar part.
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, mouseOffTree, check, part } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const files = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`src/Shop.Web/Many/File${String(i).padStart(2, '0')}.txt`, 'x']));
const ws = prepareWorkspace({}, files);
const { app, win } = await launch(ws);

/** The strip of the scroll bar on screen, as {x, y, width, height} in the window */
async function stripOf(tree) {
    const frameBox = await (await tree.frameElement()).boundingBox();
    const r = await tree.locator('[data-pw-scroller]').evaluate(e => {
        const rect = e.getBoundingClientRect();
        return { x: rect.left + e.clientLeft + e.clientWidth, y: rect.top + e.clientTop, width: e.offsetWidth - e.clientWidth - e.clientLeft * 2, height: e.clientHeight };
    }, undefined, { timeout: 1000 });
    return { x: Math.round(frameBox.x + r.x), y: Math.round(frameBox.y + r.y), width: Math.max(1, Math.round(r.width)), height: Math.round(r.height) };
}

/** The pixels of the strip: the most common colour (the background) and the pixel farthest from it with its distance (0..255 per channel, the largest) */
async function sample(clip) {
    const png = (await win.screenshot({ clip })).toString('base64');
    return win.evaluate(async b64 => {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        const counts = new Map();
        for (let i = 0; i < data.length; i += 4) { const key = `${data[i]},${data[i + 1]},${data[i + 2]}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
        const background = [...counts].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
        let far = 0, farPixel = background;
        for (let i = 0; i < data.length; i += 4) {
            const d = Math.max(Math.abs(data[i] - background[0]), Math.abs(data[i + 1] - background[1]), Math.abs(data[i + 2] - background[2]));
            if (d > far) { far = d; farPixel = [data[i], data[i + 1], data[i + 2]]; }
        }
        return { background, far, farPixel };
    }, png);
}

/** Scrolls the list by script (the mouse stays where it is) every 100 ms for `ms`, sampling the strip after each step */
async function scrollFor(tree, clip, ms) {
    const seen = [];
    const end = Date.now() + ms;
    let down = true;
    while (Date.now() < end) {
        down = await tree.locator('[data-pw-scroller]').evaluate((e, d) => {
            if (e.scrollTop + e.clientHeight >= e.scrollHeight - 2) d = false;
            if (e.scrollTop <= 0) d = true;
            e.scrollTop += d ? 24 : -24;
            return d;
        }, down, { timeout: 1000 });
        seen.push((await sample(clip)).far);
        await win.waitForTimeout(100); // deliberate: the pace of the scrolling, not a wait for a result
    }
    return seen;
}

/** What the list's style says: its fade value, whether it is hovered or marked as scrolling (for a failure's detail) */
const state = tree => tree.locator('[data-pw-scroller]').evaluate(e => ({
    fade: getComputedStyle(e).getPropertyValue('--shinobi-scrollbar-fade'), hover: e.matches(':hover'), scrolling: e.hasAttribute('data-scrolling'),
    tag: `${e.tagName}.${e.className}`, transition: getComputedStyle(e).transition,
}), undefined, { timeout: 1000 });

/** Samples the strip for `ms` and returns the distances in order */
async function watch(clip, ms) {
    const seen = [];
    const end = Date.now() + ms;
    while (Date.now() < end) seen.push((await sample(clip)).far);
    return seen;
}

try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Many']);
    const found = await checkEventually('the tree has a list that scrolls', () => tree.evaluate(() => {
        const scrollers = [...document.querySelectorAll('*')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 40);
        scrollers.sort((a, b) => b.clientHeight - a.clientHeight);
        scrollers[0]?.setAttribute('data-pw-scroller', '');
        return scrollers.length > 0;
    }), ok => ok, { timeout: 15000 });
    if (!found.ok) throw new Error('no list that scrolls');
    const clip = await stripOf(tree);
    console.log(`strip ${JSON.stringify(clip)}`);

    // The theme's slider colour over the view's background: what a fully shown thumb looks like
    const expected = await tree.evaluate(() => {
        const probe = document.createElement('div');
        document.body.appendChild(probe);
        const rgba = value => { probe.style.color = value; return getComputedStyle(probe).color.match(/[\d.]+/g).map(Number); };
        const slider = rgba(getComputedStyle(document.documentElement).getPropertyValue('--vscode-scrollbarSlider-background'));
        probe.remove();
        return slider;
    });
    console.log(`theme slider colour ${JSON.stringify(expected)}`);

    await part('at rest', async () => {
        await mouseOffTree(win, tree);
        const rest = await checkEventually('at rest the thumb is not drawn (the strip is the background)', () => sample(clip), s => s.far <= 3, { timeout: 5000, detail: JSON.stringify });
        console.log(`at rest ${JSON.stringify(rest.value)}; ${JSON.stringify(await state(tree))}`);
    });

    let full = 0;
    await part('while scrolling', async () => {
        await mouseOffTree(win, tree);
        const seen = await scrollFor(tree, clip, 900);
        full = Math.max(...seen);
        check('while the list scrolls (mouse elsewhere) the thumb shows', full >= 20, JSON.stringify(seen));
        const shown = await sample(clip);
        // The slider colour is translucent: mixed over the background it must sit between the two
        const [r, g, b, a = 1] = expected;
        const blended = [r, g, b].map((c, i) => Math.round(c * a + shown.background[i] * (1 - a)));
        const off = Math.max(...blended.map((c, i) => Math.abs(c - shown.farPixel[i])));
        check("the thumb has the theme's slider colour (--vscode-scrollbarSlider-background)", off <= 8, `thumb ${JSON.stringify(shown.farPixel)}, expected ${JSON.stringify(blended)} over ${JSON.stringify(shown.background)}`);

        const after = await watch(clip, 2500);
        const between = after.filter(d => d > 3 && d < full * 0.8);
        check('after the scrolling it fades out (in-between shades on the way)', between.length >= 1, JSON.stringify(after));
        check('and is gone at the end', after.slice(-3).every(d => d <= 3), JSON.stringify(after));
    });

    await part('hover', async () => {
        const box = await (await tree.frameElement()).boundingBox();
        await win.mouse.move(clip.x - 60, clip.y + clip.height / 2, { steps: 5 });
        await checkEventually('with the mouse over the list the thumb shows', () => sample(clip), s => s.far >= 20, { timeout: 5000, detail: JSON.stringify });
        await win.waitForTimeout(1500); // deliberate: the check is that it stays while the mouse rests there (no scrolling)
        check('and stays while the mouse rests there', (await sample(clip)).far >= 20);
        await win.mouse.move(box.x + box.width - 4, box.y + 2, { steps: 5 });
        await checkEventually('when the mouse leaves the list the thumb fades out', () => sample(clip), s => s.far <= 3, { timeout: 5000, detail: JSON.stringify });
    });

    await part('reduced motion', async () => {
        await win.emulateMedia({ reducedMotion: 'reduce' });
        if (!await tree.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
            console.log("NOTE  reduced motion: the emulation does not reach the webview's frame here; not checked");
            return;
        }
        await mouseOffTree(win, tree);
        const seen = await scrollFor(tree, clip, 700);
        const top = Math.max(...seen);
        check('reduced motion: the thumb shows while scrolling', top >= 20, JSON.stringify(seen));
        const after = await watch(clip, 2000);
        check('reduced motion: it hides without in-between shades', after.every(d => d <= 3 || d >= top * 0.9) && after.slice(-3).every(d => d <= 3), JSON.stringify(after));
        await win.emulateMedia({ reducedMotion: null });
    });
} finally { await app.close(); }
