// manual-testing.md, "Test Explorer, a project that does not build: the first error lines in the message of the errored project, and Cancel
// during a long build stopping `dotnet build`":
// - a syntax error in Shop.Core.Tests: Run All marks the project's tests errored, and the message (read in the Test Results panel and the
//   peek it opens) has the compiler's error line: the code (CS1001 and the like) and the file
// - a test project whose build takes long (a target that sleeps 97 s before the build): Run All, wait until `dotnet build` of it runs
//   (the process list), press the Testing view's Cancel: the `dotnet build` process and the sleep under it are gone within 10 s, and no
//   test gets a result after Cancel (a Microsoft.Testing.Platform project built before the slow one has run already and keeps its results)
// - the same Cancel for a run started with Run Tests in the Solution Explorer's menu (#147)
import { execFileSync } from 'node:child_process';
import { rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, expandPath, contextMenu } from './lib.mjs';
import { testingView, brief } from './lib-testing.mjs';

const windows = process.platform === 'win32';
/** The command lines of the running processes (outside Windows with parent and process group: which group a tool of the build is in) */
const processes = () => windows
    ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8' }).split(/\r?\n/)
    : execFileSync('ps', ['-eo', 'pid,ppid,pgid,args'], { encoding: 'utf8' }).split('\n');

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    await openSolutionExplorer(win);
    const t = testingView(win);
    await t.show();
    const rows = t.rows;
    for (let i = 0; i < 40 && await rows.count() < 3; i++) await win.waitForTimeout(500);
    // First a good build and discovery, then the syntax error
    await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
    for (let i = 0; i < 90 && await t.notBuilt() > 0; i++) await win.waitForTimeout(1000);
    const broken = join(ws.folder, 'tests/Shop.Core.Tests/Broken.cs');

    await part('a project that does not build: errored, with the error lines', async () => {
        writeFileSync(broken, 'namespace Shop.Core.Tests;\n\npublic class Broken { void M( { } }\n');
        await win.waitForTimeout(1000);
        await runCommand(win, 'Test: Run All Tests');
        const stateOf = () => rows.filter({ hasText: /^Shop\.Core\.Tests/ }).first().evaluate(e => ({ state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|errored|queued|running|unset)-icon/)?.[1], text: e.innerText.replace(/\s+/g, ' ') }));
        let now = await stateOf();
        for (let i = 0; i < 90 && !['error', 'errored', 'failed'].includes(now.state); i++) { await win.waitForTimeout(1000); now = await stateOf(); }
        check('the project that does not build is errored', ['error', 'errored', 'failed'].includes(now.state), JSON.stringify(now));
        await t.waitForRunEnd(240, 2);

        // The message: the Test Results panel lists the errored tests with their message; a click on the message opens it in full
        await runCommand(win, 'Focus on Test Results View');
        const panel = win.locator('.part.panel');
        await win.waitForTimeout(1500);
        const message = panel.locator('.monaco-list-row').filter({ hasText: /Build failed/ }).first();
        const listed = await message.waitFor({ timeout: 20000 }).then(() => true, () => false);
        check('Test Results lists the build failure as the message', listed, (await panel.innerText().catch(() => '')).slice(0, 800));
        if (!listed) return;
        await message.click();
        await win.waitForTimeout(2500);
        // The whole message: the panel's message view, or the peek over the test's file
        const shown = async () => `${await panel.innerText().catch(() => '')}\n${await win.locator('.test-output-peek, .peekview-widget').allInnerTexts().then(l => l.join('\n'), () => '')}`;
        let text = await shown();
        for (let i = 0; i < 20 && !/error\s+CS\d+/.test(text); i++) { await win.waitForTimeout(500); text = await shown(); }
        const errorLine = text.split('\n').find(line => /error\s+CS\d+/.test(line)) ?? '';
        console.log(`      the message's error line: ${errorLine.trim()}`);
        check('the message has the compiler error (error CSnnnn)', /error\s+CS1\d\d\d/.test(text), text.slice(0, 1500));
        check('the error line names the file (Broken.cs) and its line', /Broken\.cs\(3,\d+\)/.test(text), errorLine || text.slice(0, 1500));
        await win.keyboard.press('Escape');
    });

    await part('Cancel during a long build stops dotnet build', async () => {
        rmSync(broken, { force: true });
        // A target that sleeps before the build: 97 s, so the process is found by its own command line
        const csproj = join(ws.folder, 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj');
        const slow = windows ? 'ping -n 98 127.0.0.1 &gt; nul' : 'sleep 97';
        writeFileSync(csproj, readFileSync(csproj, 'utf8').replace('</Project>', `  <Target Name="SlowOnPurpose" BeforeTargets="Build">\n    <Exec Command="${slow}" />\n  </Target>\n</Project>`));
        await t.clearResults();
        const mine = line => line.includes(ws.folder) || line.includes('Shop.Core.XUnit2Tests');
        const builds = () => processes().filter(line => /dotnet(\.exe)?["]?\s+build\b/.test(line) && mine(line));
        const sleeps = () => processes().filter(line => windows ? /ping(\.exe)?\s+-n 98 127\.0\.0\.1/.test(line) : /(^|\s|\/)sleep 97\b/.test(line));
        // The shell of the Exec task and MSBuild's nodes, for the log: where the sleep hangs in the tree
        const tools = () => processes().filter(line => /\.exec\.cmd|nodemode/i.test(line));
        check('no sleep of an earlier run is running', sleeps().length === 0, JSON.stringify(sleeps()));
        await runCommand(win, 'Test: Run All Tests');
        // The other two projects build first (one build at a time): up to a few minutes until the slow one sleeps
        const sleeping = await t.waitFor(async () => sleeps().length > 0, 300);
        const before = { builds: builds(), sleeps: sleeps(), tools: tools() };
        console.log(`      before Cancel: ${JSON.stringify(before)}`);
        check('the slow build runs (dotnet build of the project and its sleep in the process list)', sleeping && before.builds.length > 0, JSON.stringify(before));
        if (!sleeping) return;
        if (!windows) {
            // ps: pid ppid pgid args. A sleep in another process group ran in a worker process an earlier build left running (node reuse),
            // which the extension's Cancel does not reach (the gate's failure on Linux and Windows); the test run's build reuses none
            const group = line => line.trim().split(/\s+/)[2];
            const buildPid = before.builds[0]?.trim().split(/\s+/)[0];
            check('the sleep runs in the process group of the test run\'s dotnet build (no worker process of an earlier build)', before.sleeps.every(line => group(line) === buildPid), JSON.stringify(before));
        }
        // What the run has given so far: a Microsoft.Testing.Platform project (Shop.Core.Tests) runs as soon as it is built, so when
        // it is built before the slow one its tests have results before Cancel (the order of the projects is that of their discovery)
        await t.show();
        const resultsBefore = new Map(t.leaves(await t.walk()).filter(e => !['unset', '', 'skipped', 'queued', 'running'].includes(e.state)).map(e => [e.key, e.state]));
        console.log(`      results before Cancel: ${resultsBefore.size}`);
        const cancel = win.locator('.part.sidebar .pane-header .action-label[aria-label^="Cancel Test Run"], .part.sidebar .codicon-testing-cancel-icon').first();
        const visible = await cancel.waitFor({ timeout: 10000 }).then(() => true, () => false);
        check('the Testing view shows Cancel Test Run while the build runs', visible);
        const cancelledAt = Date.now();
        if (visible) await cancel.click(); else await runCommand(win, 'Test: Cancel Test Run');
        let after;
        const gone = await t.waitFor(async () => { after = { builds: builds(), sleeps: sleeps(), tools: tools() }; return after.builds.length === 0 && after.sleeps.length === 0; }, 10);
        console.log(`      after Cancel (${((Date.now() - cancelledAt) / 1000).toFixed(1)} s): ${JSON.stringify(after)}`);
        check('within 10 s of Cancel dotnet build is gone', after.builds.length === 0, JSON.stringify(after.builds));
        check('within 10 s of Cancel the sleep under the build is gone too (the process tree)', gone, JSON.stringify(after.sleeps));
        check('the run ended', await t.waitFor(async () => !await t.running(), 20));
        await win.waitForTimeout(3000); // deliberate: no test may get a result after Cancel; a late one would come within this
        // VS Code itself marks the tests a cancelled run left queued as skipped
        const leaves = t.leaves(await t.walk());
        const results = leaves.filter(e => !['unset', '', 'skipped'].includes(e.state) && resultsBefore.get(e.key) !== e.state);
        check('no test got a result after Cancel (passed, failed or errored)', leaves.length >= 9 && results.length === 0, brief(results.length ? results : leaves));
    });

    // The 1.7 audit (#147): a run started with Run Tests in the Solution Explorer's menu had no token the Testing view's Cancel reached:
    // the view showed the run as ended, the build (and its sleep) went on and the tests ran. The slow project of the part above.
    await part('Cancel of Run Tests from the Solution Explorer stops dotnet build', async () => {
        const mine = line => line.includes(ws.folder) || line.includes('Shop.Core.XUnit2Tests');
        const builds = () => processes().filter(line => /dotnet(\.exe)?["]?\s+build\b/.test(line) && mine(line));
        const sleeps = () => processes().filter(line => windows ? /ping(\.exe)?\s+-n 98 127\.0\.0\.1/.test(line) : /(^|\s|\/)sleep 97\b/.test(line));
        check('no sleep of an earlier run is running', await t.waitFor(async () => sleeps().length === 0, 15), JSON.stringify(sleeps()));
        await t.clearResults();
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'tests']);
        await contextMenu(win, tree, 'Shop.Core.XUnit2Tests', ['Run Tests']);
        const sleeping = await t.waitFor(async () => sleeps().length > 0, 180);
        check('the slow build of the project runs', sleeping, JSON.stringify(builds()));
        if (!sleeping) return;
        await t.show();
        const cancel = win.locator('.part.sidebar .pane-header .action-label[aria-label^="Cancel Test Run"], .part.sidebar .codicon-testing-cancel-icon').first();
        const visible = await cancel.waitFor({ timeout: 10000 }).then(() => true, () => false);
        check('the Testing view shows Cancel Test Run for the Solution Explorer\'s run', visible);
        if (visible) await cancel.click(); else await runCommand(win, 'Test: Cancel Test Run');
        let after;
        const gone = await t.waitFor(async () => { after = { builds: builds(), sleeps: sleeps() }; return after.builds.length === 0 && after.sleeps.length === 0; }, 10);
        check('within 10 s of Cancel dotnet build and its sleep are gone (#147: they ran on)', gone, JSON.stringify(after));
        await win.waitForTimeout(3000); // deliberate: no test may get a result after Cancel; a late one would come within this
        const leaves = t.leaves(await t.walk(), 'Shop.Core.XUnit2Tests >');
        const results = leaves.filter(e => !['unset', '', 'skipped'].includes(e.state));
        check('no test of the project got a result after Cancel', leaves.length >= 4 && results.length === 0, brief(results.length ? results : leaves));
    });
} finally {
    await app.close();
}
