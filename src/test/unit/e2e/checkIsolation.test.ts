/**
 * Tests and Playwright checks never read or change the user's dotnet and NuGet state (the user's NuGet.Config holds private-feed
 * credentials; the package cache, global tools and user secrets are the user's too):
 * - src/test/e2e/lib/home.mjs gives the process a HOME, DOTNET_CLI_HOME and package cache of its own when it is evaluated, and lib.mjs
 *   re-exports it right after env.mjs, so importing lib.mjs isolates before any other helper runs. Every check that starts `dotnet` or
 *   VS Code has to import lib.mjs (directly or through a helper that does) and must not undo it or look at the real home;
 * - the chain (src/test/e2e/chain/run.mjs) imports lib.mjs before anything else; a chapter with `ownHome` gets a HOME of its run on top;
 *   a chapter's or side tour's `launch.env` (proxies, PATH, DOTNET_ROOT) names no home or package folder;
 * - Vitest's globalSetup (scripts/ci/testHome.js) does the same for the workers and every dotnet a test starts;
 * - macOS: that HOME gets the login keychain (~/Library/Keychains, the search list's plist) as links, only on CI; nothing else of ~/Library.
 */
import { describe, expect, it } from "vitest";

import { spawnSync } from 'child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'fs';
import { tmpdir, userInfo } from 'os';
import { delimiter, join, posix, relative, resolve, sep } from 'path';
import { pathToFileURL } from 'url';

const e2e = resolve(__dirname, '../../e2e');
const repo = resolve(__dirname, '../../../..');

/** What starts `dotnet` or VS Code: lib's launch, Playwright's electron.launch, sh() and runAndFetch of lib, a child process of dotnet, a dotnet command line */
const startsDotnetOrCode = new RegExp([
    String.raw`\blaunch(Code)?\s*\(`,
    String.raw`\belectron\.launch\s*\(`,
    String.raw`\b(sh|runAndFetch|withVsCode)\s*\(`,
    String.raw`\b(spawn|spawnSync|exec|execSync|execFile|execFileSync)\s*\(\s*['"\x60]dotnet\b`,
    String.raw`['"\x60]dotnet (restore|build|run|nuget|pack|test|tool|new|msbuild|watch|publish|add|remove|list|sln|dev-certs|ef|user-secrets)\b`,
].join('|'));

/** Reaching the real home or undoing the isolation: os.homedir() and userInfo().homedir (after lib's import homedir() is the check's, userInfo() still the user's),
 *  a NUGET_PACKAGES fallback to the user's cache, HOME and the package cache set or deleted outside lib/home.mjs */
const reachesRealHome: [RegExp, string][] = [
    [/\bhomedir\s*\(/, 'os.homedir() (lib.mjs exports extensionsHome for the installed extensions)'],
    [/\buserInfo\s*\(\s*\)\s*\.\s*homedir\b/, 'os.userInfo().homedir (the real home folder)'],
    [/NUGET_PACKAGES\s*\?\?/, 'a fallback to the user\'s package cache'],
    [/\bdelete\s+process\.env\.(HOME|DOTNET_CLI_HOME|NUGET_PACKAGES|USERPROFILE|APPDATA|LOCALAPPDATA)\b/, 'deletes an isolated folder from the environment'],
    [/\bprocess\.env\.(HOME|NUGET_PACKAGES|USERPROFILE|APPDATA|LOCALAPPDATA)\s*=(?!=)/, 'sets HOME or the package cache itself (isolateHome does)'],
];

/** Where the isolation lives (may set HOME and read the real home once) */
const HOME_MODULE = 'lib/home.mjs';
/** Reasons a file may still match a reachesRealHome pattern: file -> the pattern's text it may match */
const allowed: Record<string, string[]> = {
    // the guard that the chain's shared package folder is never the user's cache compares with the real home (HOME is moved by then)
    'chain/runner/fixtures.mjs': ['os.userInfo().homedir (the real home folder)'],
};

/** The .mjs files below src/test/e2e (name relative to it with /, -> text), node_modules and the chain's data left out */
export function e2eFiles(root = e2e): Map<string, string> {
    const files = new Map<string, string>();
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (name === 'node_modules') continue;
            if (statSync(path).isDirectory()) walk(path);
            else if (name.endsWith('.mjs')) files.set(relative(root, path).split(sep).join('/'), readFileSync(path, 'utf8'));
        }
    };
    walk(root);
    return files;
}

/** The local modules a file imports (static, re-exported or `import()`), as names relative to src/test/e2e */
const localImports = (name: string, text: string) =>
    [...text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^\s*import\s+)['"](\.{1,2}\/[^'"]+\.mjs)['"]/gm)]
        .map(m => posix.normalize(posix.join(posix.dirname(name), m[1])));

/** The files (name -> text) whose import chain reaches lib.mjs, or lib/home.mjs itself */
function importsLib(files: Map<string, string>): Set<string> {
    const reaches = new Set<string>(['lib.mjs', HOME_MODULE]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const [name, text] of files) {
            if (!reaches.has(name) && localImports(name, text).some(dep => reaches.has(dep))) {
                reaches.add(name);
                grew = true;
            }
        }
    }
    return reaches;
}

/** The files that only ever run inside an isolated process: they import lib.mjs, or every file that imports them does (lib/'s modules,
 *  frameworks.mjs and the other helpers lib.mjs, the checks and the chain share) */
function runIsolated(files: Map<string, string>): Set<string> {
    const ok = importsLib(files);
    const importers = new Map<string, string[]>();
    for (const [name, text] of files) for (const dep of localImports(name, text)) importers.set(dep, [...(importers.get(dep) ?? []), name]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const name of files.keys()) {
            const by = importers.get(name) ?? [];
            // the chain's modules run inside chain/run.mjs, which imports lib.mjs before it loads them (as for the offenders below)
            if (!ok.has(name) && by.length > 0 && by.every(importer => ok.has(importer) || importer.startsWith('chain/'))) {
                ok.add(name);
                grew = true;
            }
        }
    }
    return ok;
}

/** Checks, probes and helpers (name -> text) that start dotnet or VS Code without lib.mjs's isolation, or reach the real home */
export function isolationOffenders(files: Map<string, string>): string[] {
    const isolated = runIsolated(files);
    const offenders: string[] = [];
    for (const [name, text] of files) {
        // ci-*.mjs set up CI (download VS Code, install the C# extension into the runner's home): they must not start dotnet
        if (/^ci-/.test(name)) {
            if (/['"\x60]dotnet\b/.test(text)) offenders.push(`${name}: starts dotnet`);
            continue;
        }
        if (name === 'lib.mjs' || name === HOME_MODULE) continue;
        // The chain's modules run inside chain/run.mjs, which imports lib.mjs first (checked below)
        if (startsDotnetOrCode.test(text) && !isolated.has(name) && !name.startsWith('chain/')) {
            offenders.push(`${name}: starts dotnet or VS Code without importing lib.mjs (its HOME of its own)`);
        }
        for (const [pattern, why] of reachesRealHome) {
            if (pattern.test(text) && !(allowed[name] ?? []).includes(why)) offenders.push(`${name}: ${why}`);
        }
    }
    return offenders;
}

/** The variables that say where the home, the user's NuGet and dotnet state are: only lib/home.mjs and a chapter's `ownHome` (a folder of
 *  the run's work folder, runner/fixtures.mjs ownHomeEnv) set them; a chapter's `launch.env` is written before the run's folder exists,
 *  so any value there would be a folder outside it (the user's own, or one runs share). Proxies, PATH, DOTNET_ROOT are fine */
const HOME_VARIABLES = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'DOTNET_CLI_HOME', 'NUGET_PACKAGES', 'NUGET_HTTP_CACHE_PATH',
    'NUGET_PLUGINS_CACHE_PATH', 'NUGET_SCRATCH', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'];

/** The chapters and side tours (`{ id, launch }`) whose `launch.env` names a home or package folder */
export function launchEnvOffenders(chapters: { id: string | number; launch?: { env?: Record<string, unknown> } }[]): string[] {
    return chapters.flatMap(chapter => Object.keys(chapter.launch?.env ?? {})
        .filter(name => HOME_VARIABLES.includes(name.toUpperCase()))
        .map(name => `chapter ${chapter.id}: launch.env sets ${name} (a HOME of the run's own is launch.ownHome)`));
}

/** The chain's chapters and side tours as runner/scenario.mjs loads them (their `launch` options evaluated, as at a run) */
function chainChapters(): { id: string | number; launch?: { env?: Record<string, unknown> } }[] {
    const chain = join(e2e, 'chain');
    const script = `const { loadScenario } = await import(${JSON.stringify(pathToFileURL(join(chain, 'runner', 'scenario.mjs')).href)});
process.stdout.write('RESULT ' + JSON.stringify((await loadScenario(${JSON.stringify(chain)})).map(c => ({ id: c.id, launch: c.launch }))) + '\\n');`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, CHAIN_SELFTEST: '1' } });
    const line = child.stdout.split('\n').find(l => l.startsWith('RESULT '));
    if (!line) throw new Error(child.stderr);
    return JSON.parse(line.slice('RESULT '.length));
}

/** A copy of lib.mjs, lib/ and the modules they import, with a playwright-core that starts nothing (as lib.test.ts makes it) */
function libCopy(): string {
    const dir = mkdtempSync(join(tmpdir(), 'e2e-iso-'));
    for (const name of ['lib.mjs', 'files.mjs', 'frameworks.mjs', 'browserStandIn.mjs', 'keys.mjs']) cpSync(join(e2e, name), join(dir, name));
    cpSync(join(e2e, 'lib'), join(dir, 'lib'), { recursive: true });
    const fake = join(dir, 'node_modules', 'playwright-core');
    mkdirSync(fake, { recursive: true });
    writeFileSync(join(fake, 'package.json'), JSON.stringify({ name: 'playwright-core', type: 'module', exports: './index.js' }));
    writeFileSync(join(fake, 'index.js'), 'export const _electron = { _instrumentation: { addListener: () => {} }, launch: async () => { throw new Error(\'no VS Code here\'); } };\n');
    return dir;
}

/** The files with an `electron.launch(...)` whose options name no `cwd` */
function launchesWithoutCwd(files: Map<string, string>): string[] {
    const offenders: string[] = [];
    for (const [name, text] of files) {
        for (const match of text.matchAll(/\belectron\.launch\s*\(/g)) {
            let depth = 1;
            let end = match.index + match[0].length;
            while (end < text.length && depth > 0) {
                if (text[end] === '(') depth++;
                else if (text[end] === ')') depth--;
                end++;
            }
            if (!/\bcwd\s*:/.test(text.slice(match.index, end))) offenders.push(name);
        }
    }
    return offenders;
}

describe('Playwright checks run with a HOME of their own', () => {
    const files = e2eFiles();
    const lib = files.get('lib.mjs') ?? '';
    const home = files.get(HOME_MODULE) ?? '';

    it('finds the checks, lib/ and the chain', () => {
        expect([...files.keys()].filter(f => f.startsWith('check-')).length).toBeGreaterThan(10);
        expect(files.has(HOME_MODULE)).toBe(true);
        expect(files.has('lib/launch.mjs')).toBe(true);
        expect(files.has('chain/run.mjs')).toBe(true);
        expect([...files.keys()].filter(f => f.startsWith('chain/scenario/')).length).toBeGreaterThan(5);
    });

    it('lib.mjs re-exports lib/home.mjs right after env.mjs, so the isolation runs before any other helper module', () => {
        const sources = [...lib.matchAll(/^export\s*\{[^}]*\}\s*from\s*'([^']+)'/gm)].map(m => m[1]);
        expect(sources.slice(0, 2)).toEqual(['./lib/env.mjs', './lib/home.mjs']);
        // env.mjs (evaluated first) imports only node's modules and reads no home
        const env = files.get('lib/env.mjs') ?? '';
        expect(localImports('lib/env.mjs', env)).toEqual([]);
        expect(env).not.toMatch(/homedir|process\.env\.HOME\b|userInfo/);
        // home.mjs needs only env.mjs (tempRoot)
        expect(localImports(HOME_MODULE, home)).toEqual(['lib/env.mjs']);
        // launch.mjs takes the real home from home.mjs (so also a direct import of launch.mjs isolates first)
        const launch = files.get('lib/launch.mjs') ?? '';
        expect(launch).toMatch(/^import \{ realHome \} from '\.\/home\.mjs';$/m);
        expect(launch).toMatch(/^export const extensionsHome = process\.env\.PW_EXTENSIONS_HOME \?\? realHome;$/m);
    });

    it('lib/home.mjs isolates at import: HOME, the package cache and the user\'s tools, before any function of it runs', () => {
        // Top level (not in a function): the process's own HOME and the shared package cache of the tests
        expect(home).toMatch(/^useHome\(processHome, join\(checksNuGet, 'packages'\), join\(checksNuGet, 'http-cache'\)\);$/m);
        expect(home).toMatch(/^export const processHome = mkdtempSync\(/m);
        expect(home).toMatch(/^process\.env\.PATH = .*'\.dotnet', 'tools'/m);
        const useHome = home.slice(home.indexOf('function useHome('), home.indexOf('\n}\n', home.indexOf('function useHome(')));
        for (const name of ['HOME', 'DOTNET_CLI_HOME', 'NUGET_PACKAGES', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
            expect(useHome).toContain(`process.env.${name} = `);
        }
        expect(useHome).toContain('NUGET_|VSS_NUGET_');
        // The real home is read once, for the installed extensions only, and nowhere else in lib/
        expect(home.match(/\bhomedir\s*\(/g)).toEqual(['homedir(']);
        expect(home).toMatch(/^export const realHome = homedir\(\);$/m);
        expect(home.indexOf('export const realHome = homedir();')).toBeLessThan(home.indexOf('useHome(processHome'));
        // isolateHome goes through the same function
        expect(home.slice(home.indexOf('export function isolateHome('))).toMatch(/^\s+useHome\(home, join\(home, '\.nuget', 'packages'\)\);$/m);
    });

    it('importing lib.mjs moves HOME, DOTNET_CLI_HOME and the package cache off the real home, drops NuGet variables and the user\'s tools from PATH', () => {
        const dir = libCopy();
        const fakeHome = join(dir, 'user');
        const tmp = join(dir, 'tmp');
        mkdirSync(join(fakeHome, '.nuget', 'NuGet'), { recursive: true });
        mkdirSync(tmp);
        const userTools = join(fakeHome, '.dotnet', 'tools');
        const script = `const L = await import(${JSON.stringify(pathToFileURL(join(dir, 'lib.mjs')).href)});
const os = await import('node:os');
process.stdout.write('RESULT ' + JSON.stringify({ home: process.env.HOME, homedir: os.homedir(), cli: process.env.DOTNET_CLI_HOME, packages: process.env.NUGET_PACKAGES,
  http: process.env.NUGET_HTTP_CACHE_PATH, vss: process.env.VSS_NUGET_EXTERNAL_FEED_ENDPOINTS ?? null, cred: process.env.NUGET_CREDENTIALPROVIDER_SESSIONTOKENCACHE_ENABLED ?? null,
  path: process.env.PATH, processHome: L.processHome, extensionsHome: L.extensionsHome }) + '\\n');`;
        const env: NodeJS.ProcessEnv = {
            ...process.env, HOME: fakeHome, TMPDIR: tmp, TEMP: tmp, TMP: tmp, PW_EXTENSIONS_HOME: '', SHINOBI_TEST_NUGET: join(dir, 'nuget'),
            VSS_NUGET_EXTERNAL_FEED_ENDPOINTS: '{"endpointCredentials":[]}', NUGET_CREDENTIALPROVIDER_SESSIONTOKENCACHE_ENABLED: 'true',
            PATH: [userTools, process.env.PATH ?? ''].join(delimiter),
        };
        delete env.PW_EXTENSIONS_HOME;
        if (process.platform === 'win32') Object.assign(env, { USERPROFILE: fakeHome });
        const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env, encoding: 'utf8' });
        const line = child.stdout.split('\n').find(l => l.startsWith('RESULT '));
        expect(line).toBeDefined();
        const r = JSON.parse(line!.slice('RESULT '.length));
        // The check prints what it uses
        expect(child.stdout).toContain(`HOME ${r.processHome}, NUGET_PACKAGES ${r.packages}`);
        expect(r.home).toBe(r.processHome);
        expect(r.homedir).toBe(r.processHome);
        expect(r.cli).toBe(r.processHome);
        // lib.mjs takes the long name of the temp folder on Windows (realpathSync.native), not the short RUNNER~1 of TEMP
        expect(r.processHome.startsWith(realpathSync.native(tmp))).toBe(true);
        expect(r.packages).toBe(join(dir, 'nuget', 'packages'));
        expect(r.http).toBe(join(dir, 'nuget', 'http-cache'));
        expect(r.vss).toBeNull();
        expect(r.cred).toBeNull();
        expect(r.path.split(delimiter)).not.toContain(userTools);
        // the real home read before the move, for the installed extensions only
        expect(r.extensionsHome).toBe(fakeHome);
        // deleted at exit
        expect(existsSync(r.processHome)).toBe(false);
    });

    it('every check that starts dotnet or VS Code imports lib.mjs, and none (nor lib/ or the chain) reaches the real home', () => {
        expect(isolationOffenders(files)).toEqual([]);
    });

    it('the checks in other languages get the isolation too', () => {
        const isolated = importsLib(files);
        // the checks still there (they move into the chain one by one); lib/language.mjs always
        for (const name of ['check-chinese.mjs', 'check-refactorings-chinese.mjs', 'lib/language.mjs'].filter(name => name === 'lib/language.mjs' || files.has(name))) {
            expect([name, isolated.has(name)]).toEqual([name, true]);
        }
    });

    it('the chain imports lib.mjs before any of its own modules, and a chapter\'s own HOME covers HOME, DOTNET_CLI_HOME and the package cache', () => {
        const run = files.get('chain/run.mjs') ?? '';
        const firstImport = /\bimport\s*\(\s*'([^']+)'\s*\)/.exec(run);
        expect(firstImport?.[1]).toBe('../lib.mjs');
        expect(run).not.toMatch(/^import\s+.*from\s+'\.{1,2}\//m); // no static local import evaluated before it
        // session.mjs and steps.mjs (which launch VS Code) import lib.mjs themselves
        const isolated = importsLib(files);
        expect(isolated.has('chain/runner/session.mjs')).toBe(true);
        expect(isolated.has('chain/runner/steps.mjs')).toBe(true);
        const fixtures = files.get('chain/runner/fixtures.mjs') ?? '';
        const ownHome = fixtures.slice(fixtures.indexOf('export function ownHomeEnv('));
        expect(ownHome).toMatch(/HOME: home, DOTNET_CLI_HOME: home, NUGET_PACKAGES: chainNuGetPackages\(\)/);
        expect(ownHome).toMatch(/USERPROFILE: home, APPDATA: .*LOCALAPPDATA: /);
    });

    it('no chapter or side tour points a home or package folder of its launch.env anywhere (only ownHome gives one, in the run\'s folder)', () => {
        expect(launchEnvOffenders([
            { id: 'S-proxy', launch: { env: { HTTPS_PROXY: 'http://user:pw@127.0.0.1:3128', NO_PROXY: 'localhost' } } },
            { id: 7, launch: { env: { DOTNET_ROOT: '/sdk', PATH: '/sdk:/usr/bin' } } },
            { id: 'S-bad', launch: { env: { HOME: '/home/someone', NuGet_Packages: '/var/tmp/p' } } },
            { id: 1 },
        ])).toEqual([
            'chapter S-bad: launch.env sets HOME (a HOME of the run\'s own is launch.ownHome)',
            'chapter S-bad: launch.env sets NuGet_Packages (a HOME of the run\'s own is launch.ownHome)',
        ]);
        const chapters = chainChapters();
        expect(chapters.length).toBeGreaterThan(10);
        expect(launchEnvOffenders(chapters)).toEqual([]);
    });

    // The extension host works in the folder VS Code was started in, and so does every process the extension starts without a folder of
    // its own (its `dotnet list package`): started in src/test/e2e, a dotnet still starting when the check ended (lib/home.mjs deletes its
    // HOME at exit) found no home folder and NuGet wrote .local/share/NuGet/Migrations below src/test/e2e, into the repository (2026-12-24)
    it('every VS Code a check starts works in a temp folder (cwd), not in src/test/e2e', () => {
        expect(launchesWithoutCwd(files)).toEqual([]);
        expect(launchesWithoutCwd(new Map([['check-fake.mjs', "const app = await electron.launch({ args: [f(x)], env: {} });\n"]]))).toEqual(['check-fake.mjs']);
    });

    it('the guard finds a check that restores without lib.mjs, and one that looks at the real package cache', () => {
        const fake = new Map(files);
        fake.set('check-fake.mjs', "import { execSync } from 'node:child_process';\nexecSync('dotnet restore App.slnx');\n");
        fake.set('check-fake-cache.mjs', "import { prepareWorkspace } from './lib.mjs';\nimport { homedir } from 'node:os';\nconst p = process.env.NUGET_PACKAGES ?? join(homedir(), '.nuget', 'packages');\n");
        fake.set('check-fake-helper.mjs', "import { prepareCpm } from './cpm-lib.mjs';\nawait launch(ws);\n");
        fake.set('check-fake-undo.mjs', "import { launch } from './lib.mjs';\ndelete process.env.NUGET_PACKAGES;\n");
        fake.set('lib/fake.mjs', "import { homedir } from 'node:os';\nexport const h = homedir();\n");
        fake.set('chain/runner/fake.mjs', "process.env.HOME = '/x';\n");
        expect(isolationOffenders(fake).filter(line => /fake/.test(line))).toEqual([
            'check-fake.mjs: starts dotnet or VS Code without importing lib.mjs (its HOME of its own)',
            'check-fake-cache.mjs: os.homedir() (lib.mjs exports extensionsHome for the installed extensions)',
            'check-fake-cache.mjs: a fallback to the user\'s package cache',
            'check-fake-undo.mjs: deletes an isolated folder from the environment',
            'lib/fake.mjs: os.homedir() (lib.mjs exports extensionsHome for the installed extensions)',
            'chain/runner/fake.mjs: sets HOME or the package cache itself (isolateHome does)',
        ]);
    });
});

describe('macOS: the keychain in the check\'s own HOME', () => {
    type Plan = { links?: [string, string][]; note?: string };
    /** keychainPlan of lib/home.mjs (imported in a child process with a HOME and temp folder of this test: the module isolates at import) */
    function plan(home: string, options: { platform: string; ci: boolean; realHome: string; existing: string[] }): Plan {
        const dir = libCopy();
        const tmp = join(dir, 'tmp');
        mkdirSync(tmp);
        const script = `const { keychainPlan } = await import(${JSON.stringify(pathToFileURL(join(dir, 'lib', 'home.mjs')).href)});
const existing = new Set(${JSON.stringify(options.existing)});
process.stdout.write('RESULT ' + JSON.stringify(keychainPlan(${JSON.stringify(home)}, { platform: ${JSON.stringify(options.platform)}, ci: ${options.ci}, realHome: ${JSON.stringify(options.realHome)}, exists: f => existing.has(f) })) + '\\n');`;
        const env = { ...process.env, HOME: join(dir, 'user'), TMPDIR: tmp, TEMP: tmp, TMP: tmp, SHINOBI_TEST_NUGET: join(dir, 'nuget') };
        const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env, encoding: 'utf8' });
        const line = child.stdout.split('\n').find(l => l.startsWith('RESULT '));
        if (!line) throw new Error(child.stderr);
        return JSON.parse(line.slice('RESULT '.length));
    }
    const realHome = '/Users/someone';
    const home = '/private/var/folders/x/T/shinobi-pw-home-1';
    const plist = join(realHome, 'Library', 'Preferences', 'com.apple.security.plist');

    it('on CI links only ~/Library/Keychains and the keychain search list (when it exists), nothing else of ~/Library', () => {
        expect(plan(home, { platform: 'darwin', ci: true, realHome, existing: [plist] })).toEqual({
            links: [[join(realHome, 'Library', 'Keychains'), join(home, 'Library', 'Keychains')], [plist, join(home, 'Library', 'Preferences', 'com.apple.security.plist')]],
        });
        expect(plan(home, { platform: 'darwin', ci: true, realHome, existing: [] })).toEqual({ links: [[join(realHome, 'Library', 'Keychains'), join(home, 'Library', 'Keychains')]] });
    });

    it('on a developer\'s Mac links nothing and says why VS Code or dev-certs may stop', () => {
        const r = plan(home, { platform: 'darwin', ci: false, realHome, existing: [plist] });
        expect(r.links).toBeUndefined();
        expect(r.note).toMatch(/keychain/);
    });

    it('does nothing on Linux and Windows, nor for the real home', () => {
        expect(plan(home, { platform: 'linux', ci: true, realHome, existing: [] })).toEqual({});
        expect(plan(home, { platform: 'win32', ci: true, realHome, existing: [] })).toEqual({});
        expect(plan(realHome, { platform: 'darwin', ci: true, realHome, existing: [] })).toEqual({});
    });

    it('every HOME of lib/home.mjs (the process\'s and isolateHome\'s) and a launch\'s env.HOME go through it', () => {
        const homeModule = readFileSync(join(e2e, 'lib', 'home.mjs'), 'utf8');
        const useHome = homeModule.slice(homeModule.indexOf('function useHome('), homeModule.indexOf('\n}\n', homeModule.indexOf('function useHome(')));
        expect(useHome).toMatch(/provideKeychain\(home\);/);
        expect(readFileSync(join(e2e, 'lib', 'launch.mjs'), 'utf8')).toMatch(/if \(env\.HOME\) provideKeychain\(env\.HOME\);/);
    });
});

describe('VS Code of a check never reaches the desktop\'s keyring', () => {
    const launch = readFileSync(join(e2e, 'lib', 'launch.mjs'), 'utf8');
    const electronLaunch = launch.slice(launch.indexOf('electron.launch({'), launch.indexOf('cwd: work,', launch.indexOf('electron.launch({')));

    it('every start passes --password-store=basic (Secret Storage keyed in the profile, not gnome-libsecret or kwallet)', () => {
        const args = electronLaunch.slice(electronLaunch.indexOf('args: ['), electronLaunch.indexOf('env: {'));
        // unconditional: not behind a `?` or an option
        expect(args).toMatch(/^\s*'--password-store=basic',$/m);
    });

    it('the session\'s D-Bus is taken out of its environment', () => {
        const stripped = launch.slice(launch.indexOf('const STRIPPED_ENV'), launch.indexOf(']);', launch.indexOf('const STRIPPED_ENV')));
        expect(stripped).toContain("'DBUS_SESSION_BUS_ADDRESS'");
        expect(electronLaunch).toMatch(/filter\(\(\[name\]\) => !STRIPPED_ENV\.has\(name\)\)/);
    });
});

describe('Vitest tests run with a HOME of their own', () => {
    const realHome = userInfo().homedir;

    it('vitest.config.mts isolates through scripts/ci/testHome.js (vitest.fast.config.mts takes it over)', () => {
        expect(readFileSync(join(repo, 'vitest.config.mts'), 'utf8')).toMatch(/globalSetup: \['\.\/scripts\/ci\/testHome\.js'\]/);
        expect(readFileSync(join(repo, 'vitest.fast.config.mts'), 'utf8')).toMatch(/mergeConfig\(base,/);
    });

    it('a test and the processes it starts see the run\'s HOME and package cache, not the user\'s', () => {
        const home = process.env.SHINOBI_TEST_HOME;
        expect(home).toBeTruthy();
        expect(process.env.HOME).toBe(home);
        expect(process.env.DOTNET_CLI_HOME).toBe(home);
        expect(home).not.toBe(realHome);
        expect(process.env.NUGET_PACKAGES).toBeTruthy();
        expect(resolve(process.env.NUGET_PACKAGES!)).not.toBe(resolve(realHome, '.nuget', 'packages'));
        const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify([require("os").homedir(), process.env.NUGET_PACKAGES, process.env.DOTNET_CLI_HOME]))'], { encoding: 'utf8' });
        expect(JSON.parse(child.stdout)).toEqual([home, process.env.NUGET_PACKAGES, home]);
    });
});
