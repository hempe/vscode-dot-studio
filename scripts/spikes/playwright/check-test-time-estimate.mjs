// The time left of a test run in the status bar (docs/tests.md, "Time left"), in the real VS Code: Run All Tests twice on the sample
// (Shop.Core.Tests on Microsoft.Testing.Platform, Shop.Core.XUnit2Tests and Shop.Core.NUnitTests on VSTest).
// - first run: "Tests: 0/N · estimating…" before any result (no durations yet), "running…" while the VSTest projects run; gone at the end
// - second run: "... left" from the durations the first run stored; gone at the end
import { prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand } from './lib.mjs';

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    await openSolutionExplorer(win);
    await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();
    // The item's element: VS Code gives it the id <extension id>.<item id>
    const item = win.locator('.statusbar-item[id$="shinobi.testRunEstimate"]');
    const text = async () => (await item.innerText({ timeout: 200 }).catch(() => '')).replace(/\s+/g, ' ').trim();

    /** Starts Run All Tests and collects the texts of the item until it is gone (the run ended) */
    const runAll = async () => {
        await runCommand(win, 'Test: Run All Tests');
        const texts = [];
        let appeared = false;
        for (let i = 0; i < 3000; i++) {
            const now = await text();
            if (now) {
                appeared = true;
                if (texts.at(-1) !== now) texts.push(now);
            } else if (appeared && await item.count() === 0) {
                break;
            } else if (!appeared && i > 600) {
                break;
            }
            await win.waitForTimeout(100);
        }
        await win.waitForTimeout(500);
        return { texts, gone: await item.count() === 0 };
    };

    await part('first run', async () => {
        const { texts, gone } = await runAll();
        console.log(`      first run: ${JSON.stringify(texts)}`);
        check('the status bar shows "Tests: 0/N · estimating…" before the first result', texts.some(t => /^Tests: 0\/\d+ · estimating…$/.test(t)), JSON.stringify(texts));
        check('it counts the results', texts.some(t => /^Tests: [1-9]\d*\/\d+ · /.test(t)), JSON.stringify(texts));
        check('"running…" while the VSTest projects run', texts.some(t => /· running…$/.test(t)), JSON.stringify(texts));
        check('it is gone when the run ends', gone);
    });

    await part('second run', async () => {
        const { texts, gone } = await runAll();
        console.log(`      second run: ${JSON.stringify(texts)}`);
        check('the status bar shows the time left from the last run\'s durations', texts.some(t => /^Tests: \d+\/\d+ · (less than a minute|about \d+ (min|h)( \d+ min)?) left$/.test(t)), JSON.stringify(texts));
        check('no "estimating…" (the first run left durations)', !texts.some(t => /estimating…/.test(t)), JSON.stringify(texts));
        check('it is gone when the run ends', gone);
    });
} finally {
    await app.close();
}
