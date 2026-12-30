/**
 * src/test/e2e/lib/profileTemplate.mjs: the profile template that launch.mjs copies into every start keeps VS Code's own first-run state
 * (the dismissed welcome dialog) and nothing a check left behind: Secret Storage, our extension's globalState and globalStorage, the
 * workspace storage, the recent folders, logs. The module is ESM, so each case runs in a node child process on a fake profile folder.
 */
import { execFile } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/lib/profileTemplate.mjs')).href;

/** Runs `body` (an async function body with `m` = the module, `dir` = a fresh folder, `fs`, `join`, `DatabaseSync`) in node and returns what it returns */
function run(body: string): Promise<any> {
    const dir = mkdtempSync(join(tmpdir(), 'profile-template-'));
    const script = `import * as m from ${JSON.stringify(moduleUrl)};
import * as fs from 'node:fs'; import { join } from 'node:path'; import { DatabaseSync } from 'node:sqlite';
const dir = ${JSON.stringify(dir)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], (error, stdout, stderr) => {
        rmSync(dir, { recursive: true, force: true });
        if (error) fail(new Error(stderr || String(error))); else ok(JSON.parse(stdout));
    }));
}

/** A profile as a check leaves it: VS Code's state with a secret, our extension's globalState and the recent folders, storage folders */
const FAKE_PROFILE = `
    const profile = join(dir, 'profile');
    const write = (rel, text = 'x') => { fs.mkdirSync(join(profile, rel, '..'), { recursive: true }); fs.writeFileSync(join(profile, rel), text); };
    write('User/settings.json', '{}');
    write('User/snippets/cs.json', '{}');
    write('User/globalStorage/storage.json', JSON.stringify({ theme: 'vs-dark', windowsState: { lastActiveWindow: { folder: 'file:///tmp/check-a' } }, backupWorkspaces: { folders: [{ folderUri: 'file:///tmp/check-a' }] }, profileAssociations: { workspaces: { 'file:///tmp/check-a': '__default__profile__' } } }));
    write('User/globalStorage/state.vscdb.backup', 'old');
    write('User/globalStorage/shinobi.dotnet-studio/nuget-cache.json', '{"token":"cached"}');
    write('User/globalStorage/ms-dotnettools.vscode-dotnet-runtime/x.json');
    write('User/workspaceStorage/abc/state.vscdb');
    write('User/History/1/entries.json');
    write('Backups/workspaces.json');
    write('logs/20261225T000000/main.log');
    write('Local Storage/leveldb/000003.log');
    write('Session Storage/000003.log');
    write('CachedProfilesData/__default__profile__/extensions.user.cache');
    write('CachedConfigurations/defaults/x');
    write('languagepacks.json', '{"zh-cn":{}}');
    write('.shinobi-started', '');
    write('CachedData/abc/x.code');
    write('machineid', 'id');
    write('Local State', '{}');
    write('Preferences', '{}');
    const db = new DatabaseSync(join(profile, 'User/globalStorage/state.vscdb'));
    db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    const put = db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)');
    for (const [k, v] of [
        ['chat.setupContext', '{"hidden":true}'], ['colorThemeData', '{}'], ['workbench.activity.pinnedViewlets2', '[]'],
        ['secret://{"extensionId":"shinobi.dotnet-studio","key":"nuget:https://feed"}', 'encrypted'],
        ['secret://{"extensionId":"vscode.microsoft-authentication","key":"publicClients"}', 'encrypted'],
        ['shinobi.dotnet-studio', '{"recentSolutions":["/tmp/check-a/A.sln"]}'],
        ['extensionKeys/shinobi.dotnet-studio@1.9.0', '[]'],
        ['history.recentlyOpenedPathsList', '{"entries":[{"folderUri":"file:///tmp/check-a"}]}'],
        ['extensionsIdentifiers/disabled', '[{"id":"github.copilot-chat"}]'],
        ['terminal.history.entries.commands', '[]'], ['commandPalette.mru.cache', '{}'],
    ]) put.run(k, v);
    db.close();
`;

const keysOf = `const keys = db => { const d = new DatabaseSync(db, { readOnly: true }); try { return d.prepare('SELECT key FROM ItemTable ORDER BY key').all().map(r => r.key); } finally { d.close(); } };`;
const filesOf = `const files = (d, base = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name), base) : [join(d, e.name).slice(base.length + 1).split(/[\\\\/]/).join('/')]).sort();`;

describe('e2e profile template (lib/profileTemplate.mjs)', () => {
    it('keeps VS Code\'s own state and settings, and drops secrets, our globalState, recent folders and every storage of a check', async () => {
        const result = await run(`${FAKE_PROFILE}${keysOf}${filesOf}
            const template = join(dir, 'template');
            await m.saveTemplate(profile, template);
            return { files: files(template), keys: keys(join(template, 'User/globalStorage/state.vscdb')),
                storage: JSON.parse(fs.readFileSync(join(template, 'User/globalStorage/storage.json'), 'utf8')), ready: m.templateReady(template),
                leftovers: fs.readdirSync(dir).filter(n => n.startsWith('template-building-')) };`);
        expect(result.ready).toBe(true);
        expect(result.leftovers).toEqual([]);
        // extensionsIdentifiers/disabled stays: VS Code's first start turns Copilot Chat off there (without it the webviews stayed empty)
        expect(result.keys).toEqual(['chat.setupContext', 'colorThemeData', 'extensionsIdentifiers/disabled', 'workbench.activity.pinnedViewlets2']);
        expect(result.storage).toEqual({ theme: 'vs-dark' });
        expect(result.files).toEqual([
            '.shinobi-clean-template-v1', 'CachedData/abc/x.code', 'Local State', 'Preferences',
            'User/globalStorage/state.vscdb', 'User/globalStorage/storage.json', 'User/settings.json', 'User/snippets/cs.json', 'machineid',
        ]);
    });

    it('takes a template of the old kind (no marker, made from a check\'s profile) for none and replaces it', async () => {
        const result = await run(`${FAKE_PROFILE}${filesOf}
            const template = join(dir, 'template');
            fs.mkdirSync(join(template, 'User/globalStorage/shinobi.dotnet-studio'), { recursive: true });
            const before = m.templateReady(template);
            await m.saveTemplate(profile, template);
            return { before, after: m.templateReady(template), ours: fs.existsSync(join(template, 'User/globalStorage/shinobi.dotnet-studio')) };`);
        expect(result).toEqual({ before: false, after: true, ours: false });
    });

    it('keeps a clean template another start saved meanwhile (two checks at a time)', async () => {
        const result = await run(`${FAKE_PROFILE}
            const template = join(dir, 'template');
            fs.mkdirSync(template);
            fs.writeFileSync(join(template, m.CLEAN_MARKER), '');
            fs.writeFileSync(join(template, 'first'), '');
            await m.saveTemplate(profile, template);
            return { first: fs.existsSync(join(template, 'first')), leftovers: fs.readdirSync(dir).filter(n => n.startsWith('template-building-')) };`);
        expect(result).toEqual({ first: true, leftovers: [] });
    });

    it('launch.mjs makes the template in a start of its own (no folder, no extension), never from a check\'s profile', () => {
        const launch = readFileSync(resolve(__dirname, '../../e2e/lib/launch.mjs'), 'utf8');
        expect(launch).toMatch(/launch\(\{ work, folder: null \}, \{ extensionPath: null, makingTemplate: true \}\)/);
        expect(launch).toMatch(/await saveTemplate\(join\(work, 'profile'\), template\)/);
        // the old way: the profile of whichever start came first copied into the template when it closed
        expect(launch).not.toMatch(/cpSync\(join\(work, 'profile'\), template/);
    });
});
