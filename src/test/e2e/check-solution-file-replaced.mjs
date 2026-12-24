// docs/roadmap.md A1-14, "a deleted and recreated solution file": a solution file replaced on disk rather than written in place
// (git checkout of a branch where it differs, `sed -i`, an editor's safe write: a new file renamed over the old one) reloads the
// solution with the open rows kept, as Visual Studio does; only a file that stays gone (FILE_GONE_MS, 1.5 s) closes it, and it
// opens again when the file comes back.
import { execFileSync } from 'node:child_process';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, check, part } from './lib.mjs';

const ws = prepareWorkspace({});
const slnx = join(ws.folder, 'Contoso.slnx');
const original = readFileSync(slnx, 'utf8');
const withFolder = name => original.replace('</Solution>', `  <Folder Name="/${name}/" />\n</Solution>`);

// A git repository with two branches whose Contoso.slnx differs: main as the sample has it, tools with one more solution folder
const git = (...args) => execFileSync('git', ['-c', 'user.name=pw', '-c', 'user.email=pw@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: ws.folder, encoding: 'utf8' });
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'sample');
git('checkout', '-q', '-b', 'tools');
writeFileSync(slnx, withFolder('tools'));
git('commit', '-q', '-am', 'tools folder');
git('checkout', '-q', 'main');

const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    // Shop.Core's row shows that src stays open through every reload
    await expandPath(win, tree, ['Contoso', 'src']);
    const shows = name => rowByName(tree, name).count().then(n => n > 0);
    /** Waits up to `seconds` for the row to be there (or gone): true when it got so */
    const waitFor = async (name, present, seconds = 15) => {
        for (let i = 0; i < seconds * 4; i++) {
            if (await shows(name) === present) return true;
            await win.waitForTimeout(250); // deliberate: the pause of this polling loop
        }
        return false;
    };
    const treeRows = () => tree.locator('.tree-node').count();
    check('the sample has no tools folder at the start', !await shows('tools'));

    await part('git checkout', async () => {
        git('checkout', '-q', 'tools');
        check('git checkout tools: the tree shows the tools folder', await waitFor('tools', true));
        check('git checkout tools: src stays open (Shop.Core shown)', await shows('Shop.Core'));
        git('checkout', '-q', 'main');
        check('git checkout main: the tools folder is gone again', await waitFor('tools', false));
        check('git checkout main: the tree is not empty, src stays open', await waitFor('Shop.Core', true, 5));
        git('checkout', '-q', 'tools');
        check('git checkout tools again: the tools folder is back', await waitFor('tools', true));
        git('checkout', '-q', 'main');
        await waitFor('tools', false);
    });

    await part('file replaced', async () => {
        if (process.platform !== 'win32') {
            // sed -i writes a temp file and renames it over the solution file (a new inode)
            // (macOS: BSD sed writes no newline for \n; perl -pi replaces the file the same way)
            execFileSync(process.platform === 'darwin' ? 'perl' : 'sed', [...(process.platform === 'darwin' ? ['-pi', '-e'] : ['-i']), 's#</Solution>#  <Folder Name="/build/" />\\n</Solution>#', slnx]);
            check('sed -i: the tree shows the build folder', await waitFor('build', true));
            check('sed -i: src stays open', await shows('Shop.Core'));
        }
        // An editor's safe write: the new text in a temp file, renamed over the solution file
        const temp = join(ws.folder, 'Contoso.slnx.tmp~');
        writeFileSync(temp, withFolder('deploy'));
        renameSync(temp, slnx);
        check('a temp file renamed over it: the tree shows the deploy folder', await waitFor('deploy', true));
        check('a temp file renamed over it: the build folder is gone', !await shows('build'));
        check('a temp file renamed over it: src stays open', await shows('Shop.Core'));
        // Deleted, then written again a moment later (a checkout of many files, a tool that deletes first): the watcher reports a deletion
        // and a creation, which it merges into a change only when they come close together
        rmSync(slnx);
        await win.waitForTimeout(400);
        writeFileSync(slnx, withFolder('later'));
        check('deleted and written 0.4 s later: the tree shows the later folder', await waitFor('later', true));
        check('deleted and written 0.4 s later: src stays open', await shows('Shop.Core'));
    });

    await part('file deleted', async () => {
        rmSync(slnx);
        await win.waitForTimeout(700); // deliberate: the tree must NOT empty within the grace time, nothing to wait for
        check('deleted: the tree stays during the grace time', await treeRows() > 0, 'emptied at once');
        let rowsLeft = await treeRows();
        for (let i = 0; i < 40 && rowsLeft > 0; i++) { await win.waitForTimeout(250); rowsLeft = await treeRows(); }
        check('deleted and gone for good: the solution closes (an empty tree)', rowsLeft === 0, `${rowsLeft} rows`);
        // Back (a checkout of a branch that has it): the solution opens again
        writeFileSync(slnx, withFolder('restored'));
        check('back on disk: the solution opens again, read anew', await waitFor('restored', true) && await shows('src'));
    });
} finally { await app.close(); }
