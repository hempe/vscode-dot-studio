// manual-testing.md, the NuGet manager on a solution shaped like Acme (lib-nuget-advisories.mjs: a local feed with vulnerability data,
// System.Security.Cryptography.Pkcs 9.0.11 vulnerable, reached through a project and a package):
// - a transitive package: `9.0.11 (transitive)` in a project's row instead of "Not installed", the hover over it ("Loading..." first,
//   then the hops per framework), no box over a project that has the package itself or not at all, the short note in the details
// - reopened while the feed is slow: the lists at once from the project files (#199; no "Showing the last result" note once they are
//   there, #211), the search box ready, the labels from the last read while the feed is held, then the details; a vulnerable version
//   red and bold with the severities in its tooltip; the hover box over the last row fits the window, each hop on one line
// - vulnerabilities: the Vulnerable filter fills; reopened, the labels and the filter work from the last read while the new one runs;
//   with the network off they stay
// - a new window with the network off: the lists show, no labels, no error box but the note naming the feed it could not reach
import { prepareAcme, PKCS, PKCS_VERSION } from './lib-nuget-advisories.mjs';
import { launch, openSolutionExplorer, openNuGetManager, check, part, appFramework } from './lib.mjs';
import { closeEditors, openTab, packageRow, until, text } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const { ws, feed, offline, dropHttpCache } = await prepareAcme();
const debug = (...args) => { if (process.env.CHECK_DEBUG) console.log(...args); };
const projects = ['Acme.App', 'Acme.Core', 'Acme.Direct', 'Acme.Other', 'Acme.Web'];
// dotnet's requests (the vulnerability read: `dotnet list package`), not the extension's own (the lists)
const fromDotnet = req => !/DotNet-Extension-VSCode/.test(req.headers['user-agent'] ?? '');

/** The version element of a project's row in the details' project list (the element that has the hover) */
const versionOf = (manager, project) => manager.getByText(project, { exact: true }).first().locator('xpath=following-sibling::*[1]');
const labelled = async manager => /System\.Security\.Cryptography\.Pkcs[\s\S]{0,300}?vulnerable: high/.test(await text(manager));
/** The Installed tab's lists loaded (not the old ones) */
const fresh = async manager => {
    const body = await text(manager);
    const placeholder = await manager.locator('input[placeholder]').first().getAttribute('placeholder', { timeout: 1000 }).catch(() => 'Initializing...');
    return !/Showing the last result/.test(body) && /Top-level packages \([1-9]\d*\)/.test(body) && placeholder !== 'Initializing...';
};

/** Selects a package of the Installed tab (top-level or in the opened transitive section) and waits for its project list */
async function select(win, manager, id) {
    await packageRow(manager, id).click();
    await until(win, async () => await manager.getByText('Acme.Web', { exact: true }).count() > 0, 30);
    await win.waitForTimeout(500);
}

/** Opens the solution's manager, returns its frame */
async function openManager(win) {
    const manager = await openNuGetManager(win);
    if (!manager) throw new Error('the manager did not open');
    return manager;
}

/** Closes the manager's tab, waits until its frame is gone (else the old frame is taken for the new one) and opens it again */
async function reopenManager(win) {
    await closeEditors(win);
    const open = async () => { for (const f of win.frames()) if (f.url().includes('fake.html') && /Browse\s+Installed\s+Updates/.test(await f.locator('body').innerText({ timeout: 1000 }).catch(() => ''))) return true; return false; };
    await until(win, async () => !await open(), 20);
    return openManager(win);
}

/** Hovers a project's version; returns { loadingFirst, box } (box: the tooltip's text, undefined when none shows) */
async function hoverVersion(win, manager, project) {
    await win.mouse.move(5, 5);
    await win.waitForTimeout(300);
    await manager.evaluate(() => {
        window.__sawLoading = false;
        window.__loadingObserver?.disconnect();
        window.__loadingObserver = new MutationObserver(() => {
            if ([...document.querySelectorAll('[role=tooltip]')].some(e => e.textContent.includes('Loading...'))) window.__sawLoading = true;
        });
        window.__loadingObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await versionOf(manager, project).hover();
    await win.waitForTimeout(1500);
    const tooltip = manager.locator('[role=tooltip]');
    const box = await tooltip.count() ? await tooltip.first().innerText() : undefined;
    const loadingFirst = await manager.evaluate(() => window.__sawLoading);
    return { loadingFirst, box };
}

/** The colour of the theme's error text and the version element's colour, weight and title */
async function versionStyle(manager, project) {
    // The innermost element with the version (a transitive version is wrapped once more)
    const span = versionOf(manager, project).locator('span').filter({ hasText: new RegExp(`^v?${PKCS_VERSION.replace(/\./g, '\\.')}$`) }).last();
    return span.evaluate(e => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--vscode-errorForeground)';
        document.body.appendChild(probe);
        const error = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(e);
        return { color: style.color, error, weight: Number(style.fontWeight), title: e.title, text: e.textContent };
    });
}

const { app, win } = await launch(ws);
try {
    await openSolutionExplorer(win);
    let manager;

    await part('the first open: labels, the Vulnerable filter, the transitive version and its hover', async () => {
        manager = await openManager(win);
        await openTab(win, manager, 'Installed');
        debug(await text(manager));
        check('the vulnerable Pkcs is labelled within a few minutes', await until(win, () => labelled(manager), 240), (await text(manager)).slice(0, 800));
        const all = await manager.locator('[role=option]').count();
        await manager.getByText('Vulnerable', { exact: true }).click();
        const onlyPkcs = rows => rows.length >= 1 && rows.length < all && rows.every(t => t.includes(PKCS));
        await until(win, async () => onlyPkcs(await manager.locator('[role=option]').allInnerTexts()), 10);
        const vulnerable = await manager.locator('[role=option]').allInnerTexts();
        check('the Vulnerable filter fills, with Pkcs only', onlyPkcs(vulnerable), `${all} -> ${JSON.stringify(vulnerable)}`);
        await manager.getByText('Vulnerable', { exact: true }).click();
        await win.waitForTimeout(800);

        await select(win, manager, PKCS);
        const versions = {};
        for (const project of projects) versions[project] = (await versionOf(manager, project).innerText()).trim();
        debug(versions);
        check(`the projects that get Pkcs through others say "${PKCS_VERSION} (transitive)"`, ['Acme.App', 'Acme.Core', 'Acme.Web'].every(p => versions[p] === `${PKCS_VERSION} (transitive)`), JSON.stringify(versions));
        check('the project that references it says its version, the one without it "Not installed"', versions['Acme.Direct'] === `v${PKCS_VERSION}` && versions['Acme.Other'] === 'Not installed', JSON.stringify(versions));

        const app = await hoverVersion(win, manager, 'Acme.App');
        debug(app);
        check('the hover over a transitive version says "Loading..." first', app.loadingFirst);
        const lines = (app.box ?? '').split('\n').map(l => l.replace(/^↳\s*/, '').trim()).filter(Boolean);
        const hopsFor = framework => { const at = lines.indexOf(framework); return at < 0 ? [] : lines.slice(at + 1, at + 5); };
        for (const framework of [tfm, 'netstandard2.0']) {
            const hops = hopsFor(framework);
            check(`then the hops for ${framework}: the project, the referenced project, the package, Pkcs`, hops[0] === 'Acme.App' && /^Acme\.Core \(project\)/.test(hops[1] ?? '') && /^Acme\.Security/.test(hops[2] ?? '') && new RegExp(`^${PKCS.replace(/\./g, '\\.')}`).test(hops[3] ?? ''), JSON.stringify(lines));
        }
        for (const project of ['Acme.Direct', 'Acme.Other']) {
            const hover = await hoverVersion(win, manager, project);
            check(`no box over ${project}'s version`, hover.box === undefined, String(hover.box));
        }
        await win.mouse.move(5, 5);

        // Red and bold, with the severities in the tooltip: the direct version and a transitive one
        for (const project of ['Acme.Direct', 'Acme.App']) {
            const style = await versionStyle(manager, project);
            check(`${project}'s ${PKCS_VERSION} is red and bold with the severities in its tooltip`, style.color === style.error && style.weight >= 600 && /High/.test(style.title) && /Moderate/.test(style.title), JSON.stringify(style));
        }

        // A package only referenced through others: the details start with the short note
        const transitive = manager.getByText(/Transitive packages \(\d+\)/).first();
        if (await transitive.getAttribute('aria-expanded') === 'false') await transitive.click();
        await win.waitForTimeout(800);
        await packageRow(manager, 'Microsoft.NETCore.Platforms').click();
        await until(win, async () => /Only referenced through other packages/.test(await text(manager)), 15);
        const details = await text(manager);
        check('a transitive-only package\'s details have the short note', /Only referenced through other packages\. Hover the version of a project below/.test(details), details.slice(-1200));
        check('and no list of who references it', !/Transitively referenced by|Referenced by:/i.test(details));
    });

    await part('old data while it reloads: a slow feed', async () => {
        // A slow feed, as the lists of a big solution take long: Refresh empties the manager's caches of the feed's answers, the tab
        // closes while that read is held, and the manager opened again has to ask the feed too
        feed.delay(15000);
        await manager.locator('span[title="Refresh"] button').click();
        await win.waitForTimeout(500);
        manager = await reopenManager(win);
        // #207: after this Refresh the service index request at times ends in "socket hang up" (Linux and Windows), the feed counts as
        // down and the lists are complete at once: then the three steps below are XFAIL (the feed is not held then) (seen by the manager's note naming it), else checked
        const hangUp = async () => /could not be reached \(socket hang up\)/.test(await text(manager));
        const known = async (name, ok, detail) => {
            if (!ok && await hangUp()) console.log(`XFAIL ${name} (#207: "socket hang up" after Refresh)`);
            else check(name, ok, detail);
        };
        // Since #199 the installed lists come from the project files at once, the feed still held: they are the current ones, so the
        // "Showing the last result" note (only for the moment before they are read) is gone, and the search box is ready (#211)
        const listed = await until(win, async () => /Top-level packages \(\d+\)/.test(await text(manager)) && !/Showing the last result/.test(await text(manager)), 10);
        await known('reopened, the lists show at once while the feed is held', listed && feed.waiting() > 0, `feed requests held: ${feed.waiting()}; ${(await text(manager)).slice(0, 600)}`);
        const placeholder = await manager.locator('input[placeholder]').first().getAttribute('placeholder');
        await known('the search box is ready', placeholder !== 'Initializing...', String(placeholder));
        // The labels of the last read come with those lists (#211), not after the feed answered
        const early = await until(win, () => labelled(manager), 8);
        await known('the labels show from the last read while the feed is held', early && feed.waiting() > 0, `labelled ${early}, feed requests held ${feed.waiting()}`);
        await select(win, manager, PKCS);
        const actions = manager.getByRole('button', { name: /^(Install|Uninstall|Update)$/ });
        const states = await actions.evaluateAll(list => list.map(b => `${b.textContent.trim()}:${b.disabled}`));
        debug('buttons while the feed is held:', states);
        feed.delay(0);
        check('then the new lists replace them and the note goes', await until(win, () => fresh(manager), 120), (await text(manager)).slice(0, 400));
        const placeholderAfter = await manager.locator('input[placeholder]').first().getAttribute('placeholder');
        check('and the search box is back', placeholderAfter !== 'Initializing...', String(placeholderAfter));

        // The hover box over the last row's version: within the window, one line per hop
        await select(win, manager, PKCS);
        const last = (await manager.getByText(/^Acme\.\w+$/).allInnerTexts()).filter(name => projects.includes(name)).pop();
        check('Acme.Web is the last row', last === 'Acme.Web', String(last));
        await versionOf(manager, 'Acme.Web').hover();
        const tooltip = manager.locator('[role=tooltip]').first();
        const measure = () => tooltip.evaluate(e => {
            const r = e.getBoundingClientRect();
            const hops = [...e.querySelectorAll('div[title]')].map(h => ({ text: h.textContent, height: h.getBoundingClientRect().height, line: parseFloat(getComputedStyle(h).lineHeight) || parseFloat(getComputedStyle(h).fontSize) * 1.4, cut: h.scrollWidth > h.clientWidth }));
            return { left: r.left, right: r.right, width: r.width, window: window.innerWidth, hops };
        }, undefined, { timeout: 5000 }).catch(() => ({ hops: [] }));
        // the box says "Loading..." first, the hops come a moment later
        let box;
        await until(win, async () => (box = await measure()).hops.length >= 5, 15);
        debug(box);
        check('the box over the last row is within the window', box.left >= 0 && box.right <= box.window && box.width <= box.window, JSON.stringify({ ...box, hops: box.hops.length }));
        check('each hop is on one line and not cut', box.hops.length >= 5 && box.hops.every(h => h.height <= h.line * 1.5 && !h.cut), JSON.stringify(box.hops));
        await win.mouse.move(5, 5);
    });

    await part('vulnerabilities after the change: the last read at once, the network off', async () => {
        // The lists answer at once, the vulnerability read (dotnet, its HTTP cache emptied) is held: the labels and the filter come from the last read
        feed.delay(60000, fromDotnet);
        dropHttpCache();
        manager = await reopenManager(win);
        await openTab(win, manager, 'Installed');
        await until(win, () => fresh(manager), 60);
        // The labels come with the answer to the webview's request, the new read (dotnet, held by the feed) starts right after it
        const shown = await until(win, () => labelled(manager), 10);
        const running = await until(win, async () => feed.waiting() > 0, 30);
        const still = await labelled(manager);
        check('reopened, the labels show while the new read runs', shown && running && still, `labelled ${shown}, read held ${running}, labelled while held ${still}`);
        await manager.getByText('Vulnerable', { exact: true }).click();
        const onlyPkcs = rows => rows.length >= 1 && rows.every(t => t.includes(PKCS));
        // the filter only narrows: wait until it has (fewer rows, all Pkcs)
        await until(win, async () => onlyPkcs(await manager.locator('[role=option]').allInnerTexts()), 10);
        const vulnerable = await manager.locator('[role=option]').allInnerTexts();
        check('and the Vulnerable filter works', onlyPkcs(vulnerable), JSON.stringify(vulnerable));
        await manager.getByText('Vulnerable', { exact: true }).click();
        feed.delay(0);

        // The network goes off: Refresh, and the manager opened again, keep the labels
        offline(true);
        await manager.locator('span[title="Refresh"] button').click();
        await win.waitForTimeout(3000);
        await until(win, () => fresh(manager), 90);
        await win.waitForTimeout(15000); // deliberate: the labels must stay while the failing read runs (nothing to wait for: they are there already)
        check('with the network off, Refresh keeps the labels', await labelled(manager), (await text(manager)).slice(0, 600));
        manager = await reopenManager(win);
        await openTab(win, manager, 'Installed');
        await until(win, () => fresh(manager), 90);
        await win.waitForTimeout(15000); // deliberate: the labels must stay while the failing read runs (nothing to wait for: they are there already)
        check('and so does opening it again', await labelled(manager), (await text(manager)).slice(0, 600));
    });
} finally { await app.close(); }

await part('a new window with the network off: the lists, no labels, no error', async () => {
    offline(true);
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        const manager = await openManager(win);
        await openTab(win, manager, 'Installed');
        const listed = await until(win, async () => /Top-level packages \(2\)/.test(await text(manager)), 90);
        const body = await text(manager);
        check('the lists show (from the restore)', listed && body.includes('Acme.Security') && body.includes(PKCS), body.slice(0, 600));
        await win.waitForTimeout(20000); // deliberate: no label and no error box may come while the read fails offline; nothing to wait for
        const later = await text(manager);
        check('no labels', !/vulnerable: /.test(later), later.slice(0, 600));
        // Since 1.9 the manager names a feed it could not read above its lists (the offline probe): that note, naming the feed, is the
        // only box; no error of the vulnerability read
        const boxes = await manager.locator('[role=alert]').allInnerTexts();
        check('no error box, only the note naming the feed that could not be reached',
            boxes.every(box => /^Some package sources could not be read; .*\bLocal could not be reached\b/.test(box)), JSON.stringify(boxes));
    } finally { await app.close(); }
});
offline(false);
feed.close();
