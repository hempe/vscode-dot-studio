// CHAIN_WARM (prototype, 2.3 plan step 1): the next side tour from the same fixture with the same launch options reuses the VS Code of
// the one before. What a git reset of the workspace cannot undo is checked against a snapshot taken right after the cold start:
//   - another window still open, extensions installed or removed: a cold start (WARM-COLD)
//   - HOME (launch.ownHome) changed: put back from the snapshot (dotnet new templates, NuGet.Config, ~/.dotnet)
//   - our extension's workspaceState and globalState (VS Code's state.vscdb): said (WARM-LEAK), a reload does not reset them
// Not covered by a check: VS Code's own state (recently opened, view layout, Don't Ask Again of VS Code), env and locale (they are in the
// launch options, so they never differ), the language server's caches (CHAIN_WARM=keep).
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

const EXTENSION = 'shinobi.dotnet';

/** sha256 of a folder's paths and contents ('' when it does not exist) */
function hashTree(dir) {
    if (!existsSync(dir)) return '';
    const h = createHash('sha256');
    const walk = d => {
        for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const p = join(d, e.name);
            h.update(relative(dir, p));
            if (e.isDirectory()) walk(p);
            else if (e.isFile()) h.update(readFileSync(p));
        }
    };
    walk(dir);
    return h.digest('hex');
}

/** Our extension's rows of a state.vscdb (key -> value), read-only next to the running VS Code */
async function extensionState(db) {
    if (!existsSync(db)) return {};
    try {
        const { DatabaseSync } = await import('node:sqlite');
        const d = new DatabaseSync(db, { readOnly: true });
        try {
            const rows = d.prepare('SELECT key, value FROM ItemTable WHERE key = ? OR key LIKE ?').all(EXTENSION, `${EXTENSION}%`);
            return Object.fromEntries(rows.map(r => [r.key, String(r.value)]));
        } finally { d.close(); }
    } catch (error) {
        return { '(unreadable)': String(error?.message ?? error) };
    }
}

/** The workspaceStorage folder of the workspace's folder */
function workspaceStorage(ws) {
    const root = join(ws.work, 'profile', 'User', 'workspaceStorage');
    if (!existsSync(root)) return undefined;
    for (const name of readdirSync(root)) {
        try {
            const folder = JSON.parse(readFileSync(join(root, name, 'workspace.json'), 'utf8')).folder ?? '';
            if (decodeURIComponent(folder).endsWith(ws.folder)) return join(root, name);
        } catch { /* not a folder's */ }
    }
    return undefined;
}

const states = async ws => ({
    workspace: await extensionState(join(workspaceStorage(ws) ?? '/nonexistent', 'state.vscdb')),
    global: await extensionState(join(ws.work, 'profile', 'User', 'globalStorage', 'state.vscdb')),
});

/** Right after the cold start: what warmStart compares with and puts back */
export async function snapshot({ session, ws }) {
    const home = join(ws.work, 'home');
    const homeCopy = join(ws.work, 'home-at-start');
    if (existsSync(home)) cpSync(home, homeCopy, { recursive: true });
    return {
        processes: session.processes(),
        home: hashTree(home),
        homeCopy: existsSync(homeCopy) ? homeCopy : undefined,
        extensions: extensionDirs(ws),
        state: await states(ws),
    };
}

/** The extension folders (VS Code writes extensions.json and .obsolete there after the start: files are left out) */
const extensionDirs = ws => readdirSync(join(ws.work, 'extensions'), { withFileTypes: true }).filter(e => e.isDirectory() || e.isSymbolicLink()).map(e => e.name).sort().join('|');

const diffKeys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);

/**
 * The workspace back at `start` in the running VS Code; returns undefined, or why it has to be a cold start. `reload`: Developer: Reload
 * Window at the end (a fresh extension host and C# server; VS Code's process and window stay).
 */
export async function warmStart({ session, ws, base, reload, L, C, chapter }) {
    if (!base) return 'no snapshot of the start';
    const app = session.app;
    if (app.windows().length > 1) return `${app.windows().length} windows open`;
    if (extensionDirs(ws) !== base.extensions) return 'the extensions folder changed';
    const now = await states(ws);
    const leaks = [
        ...diffKeys(base.state.workspace, now.workspace).map(k => `workspaceState ${k}`),
        ...diffKeys(base.state.global, now.global).map(k => `globalState ${k}`),
    ];
    for (const leak of leaks) console.log(`WARM-LEAK ${chapter.id}: ${leak} differs from the cold start (a reset does not put it back)`);
    const said = await session.calm().catch(error => [`calming the window failed: ${error?.message ?? error}`]);
    const killed = session.killStartedSince(base.processes);
    C.resetTo(ws.folder, 'start', { settingsFile: session.settingsFile });
    C.git(ws.folder, ['clean', '-q', '-fdx']);
    const home = join(ws.work, 'home');
    let homeRestored = false;
    if (hashTree(home) !== base.home) {
        rmSync(home, { recursive: true, force: true });
        if (base.homeCopy) cpSync(base.homeCopy, home, { recursive: true });
        homeRestored = true;
    }
    if (reload) {
        const win = session.win;
        await win.evaluate(() => { window.__chainWarm = true; });
        const back = async () => await win.evaluate(() => window.__chainWarm !== true).catch(() => false)
            && await win.locator('.monaco-workbench .part.activitybar').first().isVisible().catch(() => false);
        await L.runCommand(win, 'Developer: Reload Window');
        const end = Date.now() + 90000;
        while (!await back()) {
            if (Date.now() > end) return 'Developer: Reload Window did not come back';
            await new Promise(resolve => setTimeout(resolve, 250));
        }
    }
    await session.reopen(chapter.editors).catch(() => {});
    console.log(`WARM ${chapter.id}: ${killed.length} process(es) killed, ${said.length ? said.join(', ') : 'window calm'}${homeRestored ? ', HOME put back' : ''}${leaks.length ? `, ${leaks.length} state leak(s)` : ''}${reload ? ', window reloaded' : ', no reload'}`);
    return undefined;
}
