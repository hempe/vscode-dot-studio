/**
 * Tests and Playwright checks never read or change the user's dotnet and NuGet state (the user's NuGet.Config holds private-feed
 * credentials; the package cache, global tools and user secrets are the user's too):
 * - src/test/e2e/lib.mjs gives the process a HOME, DOTNET_CLI_HOME and package cache of its own when it is imported, so every check that
 *   starts `dotnet` or VS Code has to import it (directly or through a helper that does) and must not undo it or look at the real home;
 * - Jest's globalSetup (scripts/ci/jestHome.js) does the same for the workers and every dotnet a test starts.
 */
import { spawnSync } from 'child_process';
import { readdirSync, readFileSync } from 'fs';
import { userInfo } from 'os';
import { join, resolve } from 'path';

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
 *  a NUGET_PACKAGES fallback to the user's cache, HOME and the package cache set or deleted outside lib.mjs */
const reachesRealHome: [RegExp, string][] = [
    [/\bhomedir\s*\(/, 'os.homedir() (lib.mjs exports extensionsHome for the installed extensions)'],
    [/\buserInfo\s*\(\s*\)\s*\.\s*homedir\b/, 'os.userInfo().homedir (the real home folder)'],
    [/NUGET_PACKAGES\s*\?\?/, 'a fallback to the user\'s package cache'],
    [/\bdelete\s+process\.env\.(HOME|DOTNET_CLI_HOME|NUGET_PACKAGES|USERPROFILE|APPDATA|LOCALAPPDATA)\b/, 'deletes an isolated folder from the environment'],
    [/\bprocess\.env\.(HOME|NUGET_PACKAGES|USERPROFILE|APPDATA|LOCALAPPDATA)\s*=(?!=)/, 'sets HOME or the package cache itself (isolateHome does)'],
];

const localImports = (text: string) => [...text.matchAll(/\bfrom\s+['"]\.\/([^'"]+\.mjs)['"]/g)].map(m => m[1]);

/** The files (name -> text) whose import chain reaches lib.mjs */
function importsLib(files: Map<string, string>): Set<string> {
    const reaches = new Set<string>(['lib.mjs']);
    let grew = true;
    while (grew) {
        grew = false;
        for (const [name, text] of files) {
            if (!reaches.has(name) && localImports(text).some(dep => reaches.has(dep))) {
                reaches.add(name);
                grew = true;
            }
        }
    }
    return reaches;
}

/** Checks, probes and helpers (name -> text) that start dotnet or VS Code without lib.mjs's isolation, or reach the real home */
export function isolationOffenders(files: Map<string, string>): string[] {
    const isolated = importsLib(files);
    const offenders: string[] = [];
    for (const [name, text] of files) {
        // ci-*.mjs set up CI (download VS Code, install the C# extension into the runner's home): they must not start dotnet
        if (/^ci-/.test(name)) {
            if (/['"\x60]dotnet\b/.test(text)) offenders.push(`${name}: starts dotnet`);
            continue;
        }
        if (name === 'lib.mjs') continue;
        if (startsDotnetOrCode.test(text) && !isolated.has(name)) offenders.push(`${name}: starts dotnet or VS Code without importing lib.mjs (its HOME of its own)`);
        for (const [pattern, why] of reachesRealHome) {
            if (pattern.test(text)) offenders.push(`${name}: ${why}`);
        }
    }
    return offenders;
}

describe('Playwright checks run with a HOME of their own', () => {
    const files = new Map(readdirSync(e2e).filter(f => f.endsWith('.mjs')).map(f => [f, readFileSync(join(e2e, f), 'utf8')] as [string, string]));
    const lib = files.get('lib.mjs') ?? '';

    it('finds the checks', () => {
        expect([...files.keys()].filter(f => f.startsWith('check-')).length).toBeGreaterThan(100);
    });

    it('lib.mjs isolates at import: HOME, the package cache and the user\'s tools, before any function of it runs', () => {
        // Top level (not in a function): the process's own HOME and the shared package cache of the tests
        expect(lib).toMatch(/^useHome\(processHome, join\(checksNuGet, 'packages'\), join\(checksNuGet, 'http-cache'\)\);$/m);
        expect(lib).toMatch(/^export const processHome = mkdtempSync\(/m);
        const useHome = lib.slice(lib.indexOf('function useHome('), lib.indexOf('\n}\n', lib.indexOf('function useHome(')));
        for (const name of ['HOME', 'DOTNET_CLI_HOME', 'NUGET_PACKAGES', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
            expect(useHome).toContain(`process.env.${name} = `);
        }
        expect(useHome).toContain('NUGET_|VSS_NUGET_');
        // The real home is read once, for the installed extensions only
        expect(lib.match(/\bhomedir\s*\(/g)).toEqual(['homedir(']);
        expect(lib).toMatch(/^const realHome = homedir\(\);$/m);
        // isolateHome goes through the same function
        expect(lib.slice(lib.indexOf('export function isolateHome('))).toMatch(/^\s+useHome\(home, join\(home, '\.nuget', 'packages'\)\);$/m);
    });

    it('every check that starts dotnet or VS Code imports lib.mjs, and none reaches the real home', () => {
        expect(isolationOffenders(files)).toEqual([]);
    });

    it('the guard finds a check that restores without lib.mjs, and one that looks at the real package cache', () => {
        const fake = new Map(files);
        fake.set('check-fake.mjs', "import { execSync } from 'node:child_process';\nexecSync('dotnet restore App.slnx');\n");
        fake.set('check-fake-cache.mjs', "import { prepareWorkspace } from './lib.mjs';\nimport { homedir } from 'node:os';\nconst p = process.env.NUGET_PACKAGES ?? join(homedir(), '.nuget', 'packages');\n");
        fake.set('check-fake-helper.mjs', "import { prepareCpm } from './cpm-lib.mjs';\nawait launch(ws);\n");
        fake.set('check-fake-undo.mjs', "import { launch } from './lib.mjs';\ndelete process.env.NUGET_PACKAGES;\n");
        expect(isolationOffenders(fake).filter(line => line.startsWith('check-fake'))).toEqual([
            'check-fake.mjs: starts dotnet or VS Code without importing lib.mjs (its HOME of its own)',
            'check-fake-cache.mjs: os.homedir() (lib.mjs exports extensionsHome for the installed extensions)',
            'check-fake-cache.mjs: a fallback to the user\'s package cache',
            'check-fake-undo.mjs: deletes an isolated folder from the environment',
        ]);
    });
});

describe('Jest tests run with a HOME of their own', () => {
    const realHome = userInfo().homedir;

    it('jest.config.js isolates through scripts/ci/jestHome.js (jest.fast.config.js takes it over)', () => {
        expect(readFileSync(join(repo, 'jest.config.js'), 'utf8')).toMatch(/globalSetup: '<rootDir>\/scripts\/ci\/jestHome\.js'/);
        expect(readFileSync(join(repo, 'jest.fast.config.js'), 'utf8')).toMatch(/\.\.\.base,/);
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
