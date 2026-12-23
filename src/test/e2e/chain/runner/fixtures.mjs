// The fixtures a chapter or side tour can start from (`from: '<name>'`): a fresh workspace each, in a new folder below the temp folder.
// The folder's name is what the window's title and the images show (Contoso, AnyProjectTypes, FsOrder, Shop), as capture.sh named
// them. No Playwright and no lib.mjs here (scenario.mjs and its jest test load the names); `prepare` gets lib.mjs from run.mjs.
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
            return { work, folder };
        },
    },
};

export const FIXTURE_NAMES = Object.keys(FIXTURES);
