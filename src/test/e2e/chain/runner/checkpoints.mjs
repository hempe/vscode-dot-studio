// Checkpoints: the workspace copy is a git repository; a mark is a commit with a tag plus a copy of VS Code's user settings (kept in
// .git/chain/, so it travels with the repository and git never sees it). A reset goes back to a mark: `reset --hard`, `clean -fd`
// (not -x: bin and obj stay, the next build rebuilds), the settings written back. A checkpoint tarball is the workspace with its .git
// (without bin and obj), for START= and CI artifacts. No Playwright here (chainRunner.test.ts loads it).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

/** git without the user's identity, hooks, signing or line-ending conversion */
export function git(dir, args) {
    return execFileSync('git', [
        '-c', 'user.name=chain', '-c', 'user.email=chain@localhost', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false',
        '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', `core.hooksPath=${join(dir, '.git', 'no-hooks')}`,
        '-c', 'gc.auto=0', '-c', 'core.fsmonitor=false', ...args,
    ], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
}

const chainDir = dir => join(dir, '.git', 'chain');

/** Makes the workspace a repository with everything in it committed (a folder that is one already keeps its history) */
export function initRepo(dir) {
    if (!existsSync(join(dir, '.git'))) git(dir, ['init', '-q']);
    // build outputs are never part of a mark, also in a folder without a .gitignore (chapter 1 starts in an empty one)
    mkdirSync(join(dir, '.git', 'info'), { recursive: true });
    const exclude = join(dir, '.git', 'info', 'exclude');
    const listed = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
    if (!/^bin\/$/m.test(listed)) writeFileSync(exclude, `${listed}${listed && !listed.endsWith('\n') ? '\n' : ''}bin/\nobj/\n`);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '--allow-empty', '-m', 'chain: start']);
}

/** Commits the workspace as it is and tags it `name`; keeps a copy of the settings file (VS Code's user settings) beside it */
export function mark(dir, name, { settingsFile } = {}) {
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '--allow-empty', '-m', `chain: ${name}`]);
    git(dir, ['tag', '-f', name]);
    mkdirSync(chainDir(dir), { recursive: true });
    if (settingsFile && existsSync(settingsFile)) copyFileSync(settingsFile, join(chainDir(dir), `${name}.settings.json`));
}

export function hasMark(dir, name) {
    try { git(dir, ['rev-parse', '-q', '--verify', `refs/tags/${name}`]); return true; } catch { return false; }
}

/** The settings text kept with a mark, or undefined */
export function markSettings(dir, name) {
    const file = join(chainDir(dir), `${name}.settings.json`);
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

/**
 * Back to a mark: tracked files as they were, files and folders made since removed (ignored ones such as bin and obj stay), settings
 * written back. `userSettings`: the running chapter's launch.userSettings, on top of the mark's (a mark of another chapter does not
 * have them: chapter 11's activity bar went to the top after its first reset to checkpoint-2, macOS run 51839554126)
 */
export function resetTo(dir, name, { settingsFile, userSettings = {} } = {}) {
    git(dir, ['reset', '-q', '--hard', `refs/tags/${name}`]);
    git(dir, ['clean', '-q', '-fd']);
    const settings = markSettings(dir, name);
    if (!settingsFile || settings === undefined) return;
    if (!Object.keys(userSettings).length) { writeFileSync(settingsFile, settings); return; }
    let kept = {};
    try { kept = JSON.parse(settings); } catch { /* not JSON: only the chapter's own */ }
    writeFileSync(settingsFile, JSON.stringify({ ...kept, ...userSettings }, null, 4));
}

/** sha256 of the scenario files (name and text; their order does not matter) and the fixture's hash, 16 hex digits */
export function scenarioKey(files, fixtureHash) {
    const hash = createHash('sha256');
    for (const { name, text } of [...files].sort((a, b) => a.name.localeCompare(b.name))) hash.update(`${name}\0${text}\0`);
    hash.update(`fixture\0${fixtureHash}`);
    return hash.digest('hex').slice(0, 16);
}

const SKIPPED = new Set(['bin', 'obj', '.git', 'node_modules', 'TestResults']);

/** sha256 of a folder's paths and contents, without bin, obj, .git */
export function hashTree(dir) {
    const hash = createHash('sha256');
    const walk = folder => {
        for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (SKIPPED.has(entry.name)) continue;
            const full = join(folder, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile()) hash.update(`${relative(dir, full).replace(/\\/g, '/')}\0`).update(readFileSync(full)).update('\0');
        }
    };
    walk(dir);
    return hash.digest('hex').slice(0, 16);
}

export const tarballName = (checkpoint, key) => `${checkpoint}-${key}.tgz`;

/** Windows' own tar (bsdtar): Git's GNU tar, often first in PATH on CI, reads C:\ as a remote host */
const tar = () => process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** The workspace with its .git, without bin and obj, as a .tgz */
export function saveTarball(dir, file) {
    mkdirSync(dirname(file), { recursive: true });
    const partial = `${file}.partial`;
    execFileSync(tar(), ['-czf', partial, '--exclude=bin', '--exclude=obj', '-C', dirname(dir), basename(dir)], { stdio: ['ignore', 'pipe', 'pipe'] });
    // renamed when complete: a run that died while packing leaves no tarball that looks good
    execFileSync(process.execPath, ['-e', 'require("fs").renameSync(process.argv[1], process.argv[2])', partial, file]);
}

/** Unpacks a checkpoint tarball so that its folder becomes `dir` (which must not exist yet) */
export function restoreTarball(file, dir) {
    const into = join(dirname(dir), `.restore-${Date.now()}`);
    mkdirSync(into, { recursive: true });
    execFileSync(tar(), ['-xzf', file, '-C', into], { stdio: ['ignore', 'pipe', 'pipe'] });
    const [top] = readdirSync(into);
    execFileSync(process.execPath, ['-e', 'const fs = require("fs"); fs.renameSync(process.argv[1], process.argv[2]); fs.rmdirSync(process.argv[3])', join(into, top), dir, into]);
}
