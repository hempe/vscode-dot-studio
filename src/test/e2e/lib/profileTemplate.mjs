// The profile template of the checks (launch.mjs): a VS Code profile in which the first-run welcome dialog is already dismissed, copied
// into every start that has no profile yet (about 10 s less per start). It must carry nothing a check left behind: it used to be the
// profile of a run's first start, so its Secret Storage (an earlier run's NuGet token), our extension's globalState and globalStorage (the
// NuGet request cache), the workspace storage and the recent folders showed up in every later check (2026-12-25). Now a start of its own
// makes it (launch.mjs, no folder, no extension), and saveTemplate keeps only what VS Code itself needs from that profile.
// No Playwright here (unit tests: src/test/unit/e2e/profileTemplate.test.ts).
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** In a template saved by saveTemplate: a template without it (made by the old launch.mjs from a check's profile) is thrown away */
export const CLEAN_MARKER = '.shinobi-clean-template-v1';

/** What a template keeps of a profile, relative to it (with everything below): VS Code's own state (the dismissed welcome dialog, the
 *  layout), the user settings and snippets, the compiled code cache (CachedData: a faster start) and Chromium's own files. Not:
 *  logs, Backups (unsaved editors), User/workspaceStorage (per folder), User/History (local history), the extensions' globalStorage
 *  folders, state.vscdb.backup (VS Code makes a new one), the webviews' Local/Session Storage, IndexedDB and caches, CachedProfilesData
 *  and CachedConfigurations (the extensions of the start that made it), languagepacks.json (an earlier run's language pack folder) */
const KEPT = [
    'User/settings.json', 'User/snippets', 'User/globalStorage/state.vscdb', 'User/globalStorage/storage.json',
    'CachedData', 'machineid', 'Local State', 'Preferences', 'Dictionaries',
];

/** The keys of state.vscdb (VS Code's global state) that are not VS Code's own first-run state: Secret Storage (`secret://{...}`, the
 *  encrypted value; the key to it is in the system's keyring or Local State), our extension's globalState (`shinobi.dotnet-studio`) and
 *  its sync keys, the recent folders and files, the terminal's and the Command Palette's history. Not `extensionsIdentifiers/disabled`:
 *  the first start turns the built-in Copilot Chat off there (chat.disableAIFeatures), and without that entry the Solution Explorer's
 *  webview stayed empty in every start from the template (check-vs-basics, 2026-12-25) */
const STRIPPED_KEYS = [
    "key LIKE 'secret://%'",
    "key LIKE 'shinobi.%'",
    "key LIKE 'extensionKeys/%'",
    "key = 'history.recentlyOpenedPathsList'",
    "key LIKE 'terminal.history.%'",
    "key LIKE 'commandPalette.mru.%'",
];

/** The entries of storage.json that name folders, workspaces and windows of the start that made the profile */
const STRIPPED_STORAGE = ['windowsState', 'backupWorkspaces', 'profileAssociations', 'lastActiveWindow'];

const keep = path => KEPT.some(k => path === k || path.startsWith(`${k}/`) || k.startsWith(`${path}/`));

/** Whether `template` is a template saved by saveTemplate (and not one an older launch.mjs made from a check's profile) */
export function templateReady(template) {
    return existsSync(join(template, CLEAN_MARKER));
}

/** Removes from state.vscdb the rows of STRIPPED_KEYS. Returns the number of rows removed, or null without node:sqlite (Node < 22.13
 *  without --experimental-sqlite; the profile then keeps them: the template's start ran no extension, so there are none) */
export async function stripState(db) {
    if (!existsSync(db)) return 0;
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return null; }
    const database = new DatabaseSync(db);
    try {
        const { changes } = database.prepare(`DELETE FROM ItemTable WHERE ${STRIPPED_KEYS.join(' OR ')}`).run();
        database.exec('VACUUM');
        return Number(changes);
    } finally {
        database.close();
    }
}

/** Copies the profile `profile` (VS Code closed) to `template` with only what KEPT names, the state stripped of STRIPPED_KEYS and
 *  STRIPPED_STORAGE, and CLEAN_MARKER last. Through a folder next to it renamed at the end: a check that starts meanwhile (two at a
 *  time on CI's macOS jobs) copies either no template or a whole one; when two make it, the first one's stays */
export async function saveTemplate(profile, template) {
    const building = mkdtempSync(`${template}-building-`);
    try {
        cpSync(profile, building, { recursive: true, filter: src => src === profile || keep(relative(profile, src).split(sep).join('/')) });
        const removed = await stripState(join(building, 'User', 'globalStorage', 'state.vscdb'));
        if (removed === null) console.log('NOTE  no node:sqlite: the profile template keeps its state.vscdb as VS Code left it');
        const storage = join(building, 'User', 'globalStorage', 'storage.json');
        if (existsSync(storage)) {
            try {
                const json = JSON.parse(readFileSync(storage, 'utf8'));
                for (const key of STRIPPED_STORAGE) delete json[key];
                writeFileSync(storage, JSON.stringify(json, null, 4));
            } catch { rmSync(storage, { force: true }); }
        }
        writeFileSync(join(building, CLEAN_MARKER), '');
        // a template of the old kind (no marker) goes first; a clean one that another start saved meanwhile stays
        if (existsSync(template) && !templateReady(template)) rmSync(template, { recursive: true, force: true });
        try { renameSync(building, template); } catch (error) { if (!templateReady(template)) throw error; }
    } finally {
        rmSync(building, { recursive: true, force: true });
    }
}
