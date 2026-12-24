// The fixtures a chapter or side tour can start from (`from: '<name>'`): a fresh workspace each, in a new folder below the temp folder.
// The folder's name is what the window's title and the images show (Contoso, AnyProjectTypes, FsOrder, Shop), as capture.sh named
// them. No Playwright and no lib.mjs here (scenario.mjs and its jest test load the names); `prepare` gets lib.mjs from run.mjs.
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';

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
