// Chapter 10, Incidents and clean-up, on Contoso with the C# extension: what happens to a solution during a working day besides the
// work itself. A project removed from the solution and brought back by a git checkout of the solution file; a branch switch that changes
// Contoso.slnx (check-solution-file-replaced.mjs: the tree reloads with the open rows kept); the file replaced by sed -i, by an editor's
// safe write (a temp file renamed over it), deleted and written again a moment later, deleted for good (the solution closes) and back;
// .vscode/launch.json written from outside (a checkout, another editor; the old check-watchers-paths.mjs) moves the startup
// project's mark; a file name wider than the view (check-long-name.mjs).
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). The workspace copy is the runner's git repository:
// the branch switch makes a branch of its own there and goes back to the runner's branch (and deletes it) before the step ends; the steps
// that change the sample end with it as it was, or are detours.
// Not here (they need a workspace of their own, which a main chapter does not have): the old check-watchers-paths.mjs's folders
// (S-odd-paths.13-.18) and its .sln edits, check-attach-non-ascii.mjs (a folder with non-ASCII characters), check-failed-evaluation.mjs (a global.json
// that pins a missing SDK from the start, and VS Code started twice), check-unload-language-server.mjs (Reload Window).
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { git } from '../runner/checkpoints.mjs';
import { fresh, json, openToSrc } from '../steps-lib.mjs';

const SLNX = 'Contoso.slnx';
const LONG = 'ThisIsAFileWithAVeryLongNameThatIsWiderThanTheSolutionExplorerViewForSure_AndEvenLongerThanThat.txt';
const BRANCH = 'chain-tools';

const sample = ctx => readFileSync(join(ctx.L.repo, 'scripts/screenshots/sample', SLNX), 'utf8');
/** Contoso.slnx as in the sample with one more solution folder */
const withFolder = (ctx, name) => sample(ctx).replace('</Solution>', `  <Folder Name="/${name}/" />\n</Solution>`);
const shows = async (ctx, name) => await ctx.L.rowByName(await ctx.tree(), name).count() > 0;
/** Until the row is there (present true) or gone; true when it got so */
const rowIs = (ctx, name, present, seconds = 15) => ctx.waitFor(async () => await shows(ctx, name) === present, seconds, 250);
const rowCount = async ctx => (await ctx.tree()).locator('.tree-node').count().catch(() => 0);
const startupMarks = async ctx => (await (await ctx.tree()).locator('.node-name.startup-project').allTextContents().catch(() => [])).map(t => t.trim());
/** The branch the runner commits its marks on */
const branchOf = ctx => git(ctx.ws.folder, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();

export default {
    id: 10, title: 'Incidents and clean-up', from: 'checkpoint-2',
    launch: { csharp: true, ownHome: true },
    leaves: 'Contoso as the sample',
    steps: [
        {
            id: '10.1', title: 'Remove from Solution takes Shop.Worker out of Contoso.slnx and the tree; its files stay', budget: 90,
            tour: {
                do: 'Right-click **Shop.Worker** > **Remove from Solution**; answer **Remove**.',
                expect: 'Shop.Worker leaves the tree and Contoso.slnx; src/Shop.Worker stays on disk.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await openToSrc(ctx, tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker', ['Remove from Solution']);
                const dialog = await ctx.L.modal(ctx.win, 10);
                ctx.state.question = dialog?.text ?? '';
                if (!dialog) throw new Error('Remove from Solution asked nothing');
                await dialog.press('Remove');
                ctx.state.slnx = await ctx.file(SLNX, text => !/Shop\.Worker/.test(text) && /<\/Solution>/.test(text), 30);
                ctx.state.gone = await rowIs(ctx, 'Shop.Worker', false);
            },
            expect: [
                { id: '10.1/asks', check: async ctx => ({ ok: /remove project 'Shop\.Worker' from the solution/.test(ctx.state.question), detail: ctx.state.question }) },
                { id: '10.1/slnx-without-worker', check: async ctx => ({ ok: ctx.state.slnx.ok, detail: ctx.state.slnx.text }) },
                { id: '10.1/tree-without-worker', check: async ctx => ({ ok: ctx.state.gone && await shows(ctx, 'Shop.Web'), detail: 'Shop.Worker still shows, or src closed' }) },
                { id: '10.1/files-stay', check: async ctx => ({ ok: readFileSync(ctx.at('src/Shop.Worker/Shop.Worker.csproj'), 'utf8').length > 0, detail: 'Shop.Worker.csproj gone' }) },
            ],
        },
        {
            id: '10.2', title: 'git checkout of Contoso.slnx brings Shop.Worker back; src stays open', budget: 60,
            tour: { do: 'Run `git checkout -- Contoso.slnx` in the folder (undo the removal).', expect: 'Shop.Worker is back in the tree; src stays open.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                git(ctx.ws.folder, ['checkout', `refs/tags/checkpoint-2`, '--', SLNX]);
                ctx.state.back = await rowIs(ctx, 'Shop.Worker', true);
            },
            expect: [
                { id: '10.2/worker-back', check: async ctx => ({ ok: ctx.state.back, detail: json(await ctx.L.rowByName(await ctx.tree(), 'Shop.Worker').count()) }) },
                { id: '10.2/src-stays-open', check: async ctx => ({ ok: await shows(ctx, 'Shop.Core'), detail: 'Shop.Core not shown' }) },
            ],
        },
        {
            id: '10.3', title: 'Switching to a branch whose Contoso.slnx has a tools folder reloads the tree with src open; and back', budget: 120,
            tour: {
                do: 'In the folder\'s git repository, `git checkout tools` (a branch whose Contoso.slnx has a solution folder tools), then `git checkout main`, twice.',
                expect: 'The tools folder shows and goes with each checkout; src stays open throughout.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const dir = ctx.ws.folder;
                const home = branchOf(ctx);
                ctx.state.startClean = !await shows(ctx, 'tools');
                git(dir, ['branch', '-f', BRANCH]);
                git(dir, ['checkout', '-q', BRANCH]);
                try {
                    writeFileSync(ctx.at(SLNX), withFolder(ctx, 'tools'));
                    git(dir, ['commit', '-q', '-m', 'tools folder', '--', SLNX]);
                    git(dir, ['checkout', '-q', home]);
                    ctx.state.homeAgain = !await shows(ctx, 'tools') && await rowIs(ctx, 'tools', false);
                    git(dir, ['checkout', '-q', BRANCH]);
                    ctx.state.tools = await rowIs(ctx, 'tools', true);
                    ctx.state.toolsOpen = await shows(ctx, 'Shop.Core');
                    git(dir, ['checkout', '-q', home]);
                    ctx.state.gone = await rowIs(ctx, 'tools', false);
                    ctx.state.goneOpen = await rowIs(ctx, 'Shop.Core', true, 5);
                    git(dir, ['checkout', '-q', BRANCH]);
                    ctx.state.again = await rowIs(ctx, 'tools', true);
                } finally {
                    git(dir, ['checkout', '-q', '-f', home]);
                    git(dir, ['branch', '-q', '-D', BRANCH]);
                }
                ctx.state.end = await rowIs(ctx, 'tools', false);
            },
            expect: [
                { id: '10.3/no-tools-at-start', check: async ctx => ({ ok: ctx.state.startClean, detail: 'tools showed before the checkout' }) },
                { id: '10.3/checkout-shows-tools', check: async ctx => ({ ok: ctx.state.tools && ctx.state.toolsOpen, detail: `tools ${ctx.state.tools}, src open ${ctx.state.toolsOpen}` }) },
                { id: '10.3/checkout-back-removes-it', check: async ctx => ({ ok: ctx.state.gone && ctx.state.goneOpen, detail: `gone ${ctx.state.gone}, src open ${ctx.state.goneOpen}` }) },
                { id: '10.3/checkout-again', check: async ctx => ({ ok: ctx.state.again && ctx.state.end, detail: `again ${ctx.state.again}, gone at the end ${ctx.state.end}` }) },
            ],
        },
        {
            id: '10.4', title: 'Contoso.slnx replaced on disk (sed -i, a temp file renamed over it, deleted and written 0.4 s later): the tree follows, src open', budget: 120,
            tour: {
                do: 'Add a solution folder with `sed -i` (Linux and macOS); write the file as an editor\'s safe write does (a temp file renamed over it); delete it and write it again a moment later.',
                expect: 'Each time the tree shows the new folder (build, deploy, later) and src stays open.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const slnx = ctx.at(SLNX);
                if (process.platform !== 'win32') {
                    // sed -i writes a temp file and renames it over the solution file (a new inode); macOS: perl -pi does the same
                    execFileSync(process.platform === 'darwin' ? 'perl' : 'sed', [...(process.platform === 'darwin' ? ['-pi', '-e'] : ['-i']), 's#</Solution>#  <Folder Name="/build/" />\\n</Solution>#', slnx]);
                    ctx.state.sed = await rowIs(ctx, 'build', true) && await shows(ctx, 'Shop.Core');
                } else {
                    ctx.state.sed = true;
                }
                const temp = ctx.at('Contoso.slnx.tmp~');
                writeFileSync(temp, withFolder(ctx, 'deploy'));
                renameSync(temp, slnx);
                ctx.state.renamed = await rowIs(ctx, 'deploy', true);
                ctx.state.buildGone = await rowIs(ctx, 'build', false, 5);
                ctx.state.renamedOpen = await shows(ctx, 'Shop.Core');
                // deleted, then written a moment later (a checkout of many files): the watcher's deletion and creation merge into a change
                rmSync(slnx);
                await new Promise(resolve => setTimeout(resolve, 400));
                writeFileSync(slnx, withFolder(ctx, 'later'));
                ctx.state.later = await rowIs(ctx, 'later', true);
                ctx.state.laterOpen = await shows(ctx, 'Shop.Core');
            },
            expect: [
                { id: '10.4/sed-in-place', check: async ctx => ({ ok: ctx.state.sed, detail: 'the build folder did not show, or src closed' }) },
                { id: '10.4/temp-renamed-over', check: async ctx => ({ ok: ctx.state.renamed && ctx.state.buildGone && ctx.state.renamedOpen, detail: `deploy ${ctx.state.renamed}, build gone ${ctx.state.buildGone}, src open ${ctx.state.renamedOpen}` }) },
                { id: '10.4/deleted-and-written', check: async ctx => ({ ok: ctx.state.later && ctx.state.laterOpen, detail: `later ${ctx.state.later}, src open ${ctx.state.laterOpen}` }) },
            ],
        },
        {
            id: '10.5', title: 'Contoso.slnx deleted: the tree stays for the grace time, then the solution closes; written back, it opens again', budget: 90,
            tour: {
                do: 'Delete Contoso.slnx; after a few seconds put it back (the sample\'s with one more folder).',
                expect: 'The tree stays for a moment (a checkout writes the file again soon), then empties; with the file back the solution opens again, read anew.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                // the tree's frame found before (a lookup of the frame during the poll that failed read as an empty tree: Windows CI,
                // run 51695117754), and an empty tree only when two reads in a row say so
                const tree = await ctx.tree();
                const count = () => tree.locator('.tree-node').count().catch(() => undefined);
                rmSync(ctx.at(SLNX));
                // the tree must not empty within the grace time: watched for 0.7 s
                const graceEnd = Date.now() + 700;
                let emptied = false;
                let emptyReads = 0;
                await ctx.waitFor(async () => {
                    const rows = await count();
                    emptyReads = rows === 0 ? emptyReads + 1 : rows === undefined ? emptyReads : 0;
                    if (emptyReads >= 2) emptied = true;
                    return emptied || Date.now() >= graceEnd;
                }, 5, 100);
                ctx.state.grace = !emptied && await count() > 0;
                ctx.state.closed = await ctx.waitFor(async () => await rowCount(ctx) === 0, 15, 250);
                writeFileSync(ctx.at(SLNX), withFolder(ctx, 'restored'));
                ctx.state.reopened = await rowIs(ctx, 'restored', true, 20) && await shows(ctx, 'src');
                // clean-up: the sample's Contoso.slnx
                writeFileSync(ctx.at(SLNX), sample(ctx));
                ctx.state.clean = await rowIs(ctx, 'restored', false, 20);
            },
            expect: [
                { id: '10.5/grace-time', check: async ctx => ({ ok: ctx.state.grace, detail: 'the tree emptied at once' }) },
                { id: '10.5/closes', check: async ctx => ({ ok: ctx.state.closed, detail: `${await rowCount(ctx)} rows` }) },
                { id: '10.5/opens-again', check: async ctx => ({ ok: ctx.state.reopened, detail: 'no restored folder or no src' }) },
                { id: '10.5/sample-again', check: async ctx => ({ ok: ctx.state.clean && readFileSync(ctx.at(SLNX), 'utf8') === sample(ctx), detail: 'the restored folder still shows' }) },
            ],
        },
        {
            id: '10.6', title: 'launch.json written from outside moves the startup project\'s mark; deleted, no project is marked', budget: 120, detour: true,
            tour: {
                do: 'Set **Shop.Worker** as the startup project; write .vscode/tasks.json and launch.json for Shop.Web from outside (as a checkout does), then Shop.Worker\'s back; delete launch.json.',
                expect: 'The bold mark follows the files: Shop.Worker, Shop.Web, Shop.Worker; with launch.json gone no project is marked.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await openToSrc(ctx, tree);
                const vscode = file => ctx.at('.vscode', file);
                const read = file => { try { return readFileSync(vscode(file), 'utf8'); } catch { return ''; } };
                const only = name => ctx.waitFor(async () => json(await startupMarks(ctx)) === json([name]), 20, 250);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker', ['Set as Startup Project']);
                ctx.state.worker = await only('Shop.Worker');
                const written = await ctx.file('.vscode/tasks.json', text => /Shop\.Worker/.test(text) && !/Shop\.Web\b/.test(text), 20);
                await ctx.file('.vscode/launch.json', text => /Shop\.Worker/.test(text), 20);
                ctx.state.files = written;
                const worker = { launch: read('launch.json'), tasks: read('tasks.json') };
                const toWeb = text => text.replace(/Shop\.Worker/g, 'Shop.Web');
                // tasks.json first, launch.json (the watched file) last
                writeFileSync(vscode('tasks.json'), toWeb(worker.tasks));
                writeFileSync(vscode('launch.json'), toWeb(worker.launch));
                ctx.state.web = await only('Shop.Web');
                writeFileSync(vscode('tasks.json'), worker.tasks);
                writeFileSync(vscode('launch.json'), worker.launch);
                ctx.state.back = await only('Shop.Worker');
                rmSync(vscode('launch.json'));
                ctx.state.none = await ctx.waitFor(async () => (await startupMarks(ctx)).length === 0, 20, 250);
            },
            expect: [
                { id: '10.6/set-marks-worker', check: async ctx => ({ ok: ctx.state.worker && ctx.state.files.ok, detail: ctx.state.files.text.slice(0, 300) }) },
                { id: '10.6/outside-write-moves-mark', check: async ctx => ({ ok: ctx.state.web, detail: json(await startupMarks(ctx)) }) },
                { id: '10.6/written-back-moves-back', check: async ctx => ({ ok: ctx.state.back, detail: json(await startupMarks(ctx)) }) },
                { id: '10.6/deleted-no-mark', check: async ctx => ({ ok: ctx.state.none, detail: json(await startupMarks(ctx)) }) },
            ],
        },
        {
            id: '10.7', title: 'A file name wider than the view ends in an ellipsis; its tooltip shows the whole name', budget: 60, detour: true,
            tour: { do: 'Put a file with a very long name into Shop.Web; expand Shop.Web.', expect: 'Its row ends in "..."; the tooltip shows the full name.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                writeFileSync(ctx.at('src/Shop.Web', LONG), 'x');
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web']);
                const name = tree.locator('.tree-node .node-name', { hasText: LONG }).first();
                await ctx.waitFor(async () => {
                    ctx.state.info = await name.evaluate(e => ({ overflow: getComputedStyle(e).textOverflow, clipped: e.scrollWidth > e.clientWidth, title: e.title || e.closest('[title]')?.getAttribute('title') || '' }), undefined, { timeout: 2000 });
                    return ctx.state.info.overflow === 'ellipsis' && ctx.state.info.clipped;
                }, 20);
            },
            expect: [
                { id: '10.7/ellipsis', check: async ctx => ({ ok: ctx.state.info?.overflow === 'ellipsis' && ctx.state.info?.clipped, detail: json(ctx.state.info) }) },
                { id: '10.7/tooltip-full-name', check: async ctx => ({ ok: (ctx.state.info?.title ?? '').includes(LONG), detail: json(ctx.state.info) }) },
            ],
        },
    ],
};
