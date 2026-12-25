// The fixtures a chapter or side tour can start from (`from: '<name>'`): a fresh workspace each, in a new folder below the temp folder.
// The folder's name is what the window's title and the images show (Contoso, AnyProjectTypes, FsOrder, Shop), as capture.sh named
// them. No Playwright and no lib.mjs here (scenario.mjs and its jest test load the names); `prepare` gets lib.mjs from run.mjs.
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';

/**
 * name -> { folder, source, prepare(L) -> { work, folder } }. `source`: the folder in the repository the fixture is made of (its hash keys
 * a checkpoint), or undefined for one made from nothing.
 */
export const FIXTURES = {
    /** an empty folder: chapter 1 starts from nothing */
    empty: {
        folder: 'Start',
        prepare: L => {
            const work = mkdtempSync(join(L.tempRoot, 'shinobi-pw-'));
            const folder = join(work, 'Start');
            mkdirSync(folder);
            return { work, folder };
        },
    },
    /** the sample (scripts/screenshots/sample), without bin and obj */
    contoso: { folder: 'Contoso', source: 'scripts/screenshots/sample', prepare: L => L.prepareWorkspace() },
    /** src/__fixtures__/any-project-types with only its .slnx (with two solutions the extension asks which one), as capture.sh */
    'any-project-types': {
        folder: 'AnyProjectTypes', source: 'src/__fixtures__/any-project-types',
        prepare: L => {
            const ws = L.prepareFixture('any-project-types');
            const renamed = { work: ws.work, folder: join(ws.work, 'AnyProjectTypes') };
            renameSync(ws.folder, renamed.folder);
            rmSync(join(renamed.folder, 'AnyProjectTypes.sln'));
            return renamed;
        },
    },
    /** src/__fixtures__/fsharp-order in a folder FsOrder, without the preview on click (the project file stays in the editor), as capture.sh */
    'fsharp-order': {
        folder: 'FsOrder', source: 'src/__fixtures__/fsharp-order',
        prepare: L => {
            const ws = L.prepareFixture('fsharp-order', { 'shinobi.solutionExplorer.previewSelectedItems': false });
            const renamed = { work: ws.work, folder: join(ws.work, 'FsOrder') };
            renameSync(ws.folder, renamed.folder);
            return renamed;
        },
    },
    /** a folder Shop with two projects of the sample and no solution (Shop.Web references ..\Shop.Core): Visual Studio's temporary solution */
    'shop-folder': {
        folder: 'Shop', source: 'scripts/screenshots/sample',
        prepare: L => {
            const work = mkdtempSync(join(L.tempRoot, 'shinobi-pw-'));
            const folder = join(work, 'Shop');
            const sample = join(L.repo, 'scripts/screenshots/sample/src');
            for (const project of ['Shop.Core', 'Shop.Web']) {
                cpSync(join(sample, project), join(folder, project), { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
            }
            mkdirSync(join(folder, '.vscode'), { recursive: true });
            writeFileSync(join(folder, '.vscode/settings.json'), '{}');
            // the framework the other copies get (prepareWorkspace does it for them: frameworks.mjs)
            L.retarget(folder);
            return { work, folder };
        },
    },
    /** src/__fixtures__/entity-framework-6 (Shop.Ef6: EF6 on net10.0, Shop.Both) in a folder Shop6, as capture.sh */
    'entity-framework-6': {
        folder: 'Shop6', source: 'src/__fixtures__/entity-framework-6',
        prepare: L => {
            const ws = L.prepareFixture('entity-framework-6');
            const renamed = { work: ws.work, folder: join(ws.work, 'Shop6') };
            renameSync(ws.folder, renamed.folder);
            return renamed;
        },
    },
    /** src/__fixtures__/code-coverage (Calc and Calc.Tests on net8.0 and net10.0) in a folder Coverage, as capture.sh */
    'code-coverage': {
        folder: 'Coverage', source: 'src/__fixtures__/code-coverage',
        prepare: L => {
            const ws = L.prepareFixture('code-coverage');
            const renamed = { work: ws.work, folder: join(ws.work, 'Coverage') };
            renameSync(ws.folder, renamed.folder);
            return renamed;
        },
    },
    /** src/__fixtures__/test-frameworks (MSTest on Microsoft.Testing.Platform and on VSTest, TUnit) in a folder TestFrameworks */
    'test-frameworks': {
        folder: 'TestFrameworks', source: 'src/__fixtures__/test-frameworks',
        prepare: L => {
            const ws = L.prepareFixture('test-frameworks');
            const renamed = { work: ws.work, folder: join(ws.work, 'TestFrameworks') };
            renameSync(ws.folder, renamed.folder);
            return renamed;
        },
    },
};

export const FIXTURE_NAMES = Object.keys(FIXTURES);

/**
 * Any fixture by its path (`from: 'fixture:central-packages/cpm'`): a copy of `src/__fixtures__/<path>` (lib.mjs prepareFixture: without
 * bin and obj, retargeted to appFramework()), shaped by the chapter's `fixture` options, so a package never edits this file:
 *   folder    the copy's folder name (default the fixture's last path part); may have parts, `R&D/John's Projects` (what the title shows)
 *   settings  the workspace's .vscode/settings.json
 *   files     extra files: path below the folder -> text
 *   rename    files of the copy renamed (path -> new path) or deleted (path -> null), before VS Code starts
 */
export const GENERIC_FIXTURE = /^fixture:([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/;
export const FIXTURE_OPTION_KEYS = ['folder', 'settings', 'files', 'rename'];
const repoRoot = resolve(import.meta.dirname, '../../../../..');
/** A path below a folder that stays below it (no absolute path, no ..) */
export const insidePath = path => typeof path === 'string' && path !== '' && !isAbsolute(path) && !/^[A-Za-z]:/.test(path)
    && !normalize(path).split(/[\\/]/).includes('..');

/** The problems of a chapter's `from: 'fixture:<path>'` and its `fixture` options ([] when fine); `root`: the repository (tests) */
export function fixtureProblems(from, options, root = repoRoot) {
    const errors = [];
    const m = GENERIC_FIXTURE.exec(String(from));
    if (!m) return [`from ${JSON.stringify(from)} is not fixture:<path below src/__fixtures__>`];
    if (m[1].split('/').includes('..') || !existsSync(join(root, 'src/__fixtures__', m[1]))) errors.push(`from ${from}: no folder src/__fixtures__/${m[1]}`);
    if (options === undefined) return errors;
    if (typeof options !== 'object' || options === null) return [...errors, 'fixture must be { folder, settings, files, rename }'];
    for (const key of Object.keys(options)) if (!FIXTURE_OPTION_KEYS.includes(key)) errors.push(`fixture: unknown key "${key}"`);
    if (options.folder !== undefined && !insidePath(options.folder)) errors.push('fixture: folder is a relative folder name (no .., not absolute)');
    if (options.settings !== undefined && (typeof options.settings !== 'object' || options.settings === null)) errors.push('fixture: settings is an object');
    for (const key of ['files', 'rename']) {
        if (options[key] === undefined) continue;
        if (typeof options[key] !== 'object' || options[key] === null) { errors.push(`fixture: ${key} maps paths in the copy`); continue; }
        for (const [path, value] of Object.entries(options[key])) {
            if (!insidePath(path)) errors.push(`fixture: ${key}: ${path} is no path below the folder`);
            if (key === 'files' && typeof value !== 'string') errors.push(`fixture: files: ${path} needs its text`);
            if (key === 'rename' && value !== null && !insidePath(value)) errors.push(`fixture: rename: ${path} -> ${value} is no path below the folder (null deletes)`);
        }
    }
    return errors;
}

/** The fixture a chapter starts from: a named one of FIXTURES, or `fixture:<path>` with the chapter's `fixture` options */
export function fixtureOf(chapter) {
    const named = FIXTURES[chapter.from];
    if (named) return named;
    const m = GENERIC_FIXTURE.exec(String(chapter.from));
    if (!m) throw new Error(`chapter ${chapter.id}: no fixture ${chapter.from}`);
    const path = m[1];
    const options = chapter.fixture ?? {};
    const folderName = options.folder ?? path.split('/').pop();
    return {
        folder: folderName, source: `src/__fixtures__/${path}`, options,
        prepare: L => {
            const ws = L.prepareFixture(path, options.settings ?? {}, options.files ?? {});
            const folder = join(ws.work, folderName);
            if (folder !== ws.folder) {
                mkdirSync(dirname(folder), { recursive: true });
                renameSync(ws.folder, folder);
            }
            for (const [from, to] of Object.entries(options.rename ?? {})) {
                if (to === null) { rmSync(join(folder, from), { recursive: true, force: true }); continue; }
                mkdirSync(dirname(join(folder, to)), { recursive: true });
                renameSync(join(folder, from), join(folder, to));
            }
            return { work: ws.work, folder };
        },
    };
}

/**
 * A chapter's own HOME (`launch: { ownHome: true }`): VS Code, its terminals and the commands a step runs (steps-lib.mjs `homeEnv`)
 * see a home folder in the run's work folder, so the user's NuGet.Config (credentials, private feeds) is never read and the NuGet
 * manager lists nuget.org only. The packages folder is shared by the runs (`chainNuGetPackages()`): a fresh one would download every
 * package of the sample again. On Windows NuGet looks at USERPROFILE and APPDATA, not HOME.
 */
export function ownHomeEnv({ work }) {
    const home = join(work, 'home');
    mkdirSync(home, { recursive: true });
    const env = { HOME: home, DOTNET_CLI_HOME: home, NUGET_PACKAGES: chainNuGetPackages(), DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };
    if (process.platform === 'win32') {
        Object.assign(env, { USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') });
        mkdirSync(env.APPDATA, { recursive: true });
        mkdirSync(env.LOCALAPPDATA, { recursive: true });
    }
    return env;
}

/**
 * The packages folder the chain's runs share: `CHAIN_NUGET_PACKAGES`, else `/var/tmp/shinobi-chain-nuget-packages` (on disk: /tmp is often
 * a tmpfs, where the sample's packages would take RAM), else the temp folder (Windows). Never the user's own package cache
 * (`~/.nuget/packages`): a run neither writes into it nor depends on what is in it. `home` is the real home folder (userInfo, not HOME,
 * which lib.mjs has moved to a folder of the run by then).
 */
export function chainNuGetPackages(env = process.env, platform = process.platform, home = userInfo().homedir) {
    const own = join(home, '.nuget', 'packages');
    const chosen = env.CHAIN_NUGET_PACKAGES || (platform === 'win32' ? join(tmpdir(), 'shinobi-chain-nuget-packages') : '/var/tmp/shinobi-chain-nuget-packages');
    if (resolve(chosen) === resolve(own)) throw new Error(`the chain's packages folder must not be the user's package cache (${own})`);
    return chosen;
}
