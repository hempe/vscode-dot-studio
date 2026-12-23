// The Solution Explorer's hover highlight (`.tree-node.hovered`) with the real X pointer: the mouse leaves a row straight onto another webview
// (the Options tab beside the tree), where under Playwright's synthetic mouse (check-hover.mjs) the old frame gets no mouseleave and the
// highlight stays. xdotool moves the X server's pointer, so Chromium gets the same events as from a person's mouse.
// - a row under the pointer is highlighted, the highlight moves with it
// - from a row straight onto the Options tab's webview: the highlight goes
// - back onto a row: it returns
// Linux only, needs xdotool (SKIP without; Ubuntu: apt-get install xdotool).
import { execFileSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, check, part, runCommand, findFrame } from './lib.mjs';

if (process.platform !== 'linux' || !process.env.DISPLAY) {
    console.log('SKIP  check-hover-real-mouse.mjs needs Linux with an X display (xdotool)');
    process.exit(0);
}
try { execFileSync('xdotool', ['version'], { stdio: 'ignore' }); } catch {
    if (process.env.CI) { console.log('FAIL  xdotool is not on the PATH'); process.exit(1); }
    console.log('SKIP  check-hover-real-mouse.mjs needs xdotool');
    process.exit(0);
}

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    const until = async (fn, seconds = 10) => {
        for (let i = 0; i < seconds * 4; i++) { if (await fn().catch(() => false)) return true; await win.waitForTimeout(250); }
        return false;
    };
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
    // The Options tab: a webview in the editor area, right of the tree
    await runCommand(win, '.NET: Options...');
    const options = await findFrame(win, /Options pages|Projects and Solutions/, 60);
    check('the Options tab is open', !!options);

    // Page coordinates to the screen: the window's place on the X screen (no window manager under Xvfb, no frame: the title bar is VS Code's)
    const origin = await win.evaluate(() => ({ x: window.screenX, y: window.screenY, ratio: window.devicePixelRatio }));
    const pointerTo = (x, y) => execFileSync('xdotool', ['mousemove', String(Math.round((origin.x + x) * origin.ratio)), String(Math.round((origin.y + y) * origin.ratio))]);
    /** Moves the real pointer in a few steps (a person's mouse sends several moves, not one jump) */
    let at = { x: 0, y: 0 };
    const glide = async (x, y, steps = 6) => {
        for (let i = 1; i <= steps; i++) pointerTo(at.x + (x - at.x) * i / steps, at.y + (y - at.y) * i / steps);
        at = { x, y };
    };
    const row = name => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first();
    const hovered = () => tree.locator('.tree-node.hovered').evaluateAll(l => l.map(e => e.textContent.trim()));
    const centre = async name => { const b = await row(name).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const only = name => async () => JSON.stringify(await hovered()) === JSON.stringify([name]);

    await part('the real pointer over the rows', async () => {
        const pages = await centre('Pages');
        await glide(pages.x, pages.y);
        check('the row under the pointer is highlighted', await until(only('Pages')), JSON.stringify(await hovered()));
        const wwwroot = await centre('wwwroot');
        await glide(wwwroot.x, wwwroot.y);
        check('the highlight moves with the pointer', await until(only('wwwroot')), JSON.stringify(await hovered()));
    });

    await part('from a row straight onto another webview', async () => {
        const target = await options.locator('body').boundingBox();
        const inside = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
        await glide(inside.x, inside.y, 4);
        check('the highlight goes when the pointer moves onto the Options tab', await until(async () => (await hovered()).length === 0), JSON.stringify(await hovered()));
        const pages = await centre('Pages');
        await glide(pages.x, pages.y, 4);
        check('and returns on a row', await until(only('Pages')), JSON.stringify(await hovered()));
    });
} finally { await app.close(); }
