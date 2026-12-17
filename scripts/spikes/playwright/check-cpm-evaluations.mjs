// manual-testing.md, Central packages, one evaluation per edit, on a copy of src/__fixtures__/central-packages/cpm whose packages come from a
// local feed (cpm-lib.mjs). A `dotnet` script first on PATH logs every start and end of dotnet before running the real one (Linux only: on
// Windows Node starts dotnet.exe and no script; there the check says SKIP):
// - Serilog updated with Update Selected in the solution's manager: each project that uses Directory.Packages.props is evaluated
//   (`dotnet msbuild -getItem...`) at most once, App and OptOut (the projects of Serilog) exactly once, and only after the restore has ended
// - Directory.Packages.props edited by hand afterwards still updates the tree
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSolutionExplorer, settle, modal, check, openNuGetManager, sh } from './lib.mjs';
import { prepareCpm, launch, until, openTab, button, text, packageRow, expandAfter, projectPackages } from './cpm-lib.mjs';

if (process.platform === 'win32') {
    console.log('SKIP  one evaluation per edit: the dotnet script on PATH works on Linux only');
    process.exit(0);
}

const cpm = await prepareCpm();
const real = (await sh(cpm.ws, 'readlink -f "$(command -v dotnet)"')).trim();
const bin = join(cpm.ws.work, 'bin');
const log = join(cpm.ws.work, 'dotnet.log');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'dotnet'), `#!/bin/sh\necho "start $(date +%s%3N) $$ $*" >> "${log}"\n"${real}" "$@"\nrc=$?\necho "end $(date +%s%3N) $$ $*" >> "${log}"\nexit $rc\n`);
chmodSync(join(bin, 'dotnet'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;

/** The logged runs since `from` (a line count): { pid, args, start, end } */
const runs = from => {
    const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).slice(from) : [];
    const byPid = new Map();
    for (const line of lines) {
        const m = /^(start|end) (\d+) (\d+) (.*)$/.exec(line);
        if (!m) continue;
        const run = byPid.get(m[3]) ?? { pid: m[3], args: m[4] };
        run[m[1]] = Number(m[2]);
        byPid.set(m[3], run);
    }
    return [...byPid.values()];
};
const lineCount = () => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
/** Waits until no dotnet has started or ended for `quiet` ms */
async function quiet(win, ms = 6000, timeout = 120000) {
    let last = lineCount(), since = Date.now();
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        await win.waitForTimeout(500);
        const now = lineCount();
        if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= ms && !runs(0).some(r => !r.end)) return;
    }
}

const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the dotnet script is used', await until(win, async () => lineCount() > 0, 60), `no lines in ${log}`);
    await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
    const manager = await openNuGetManager(win);
    await openTab(win, manager, 'Updates');
    await until(win, async () => await packageRow(manager, 'Serilog').count() > 0, 60);
    await quiet(win);
    const from = lineCount();

    await packageRow(manager, 'Serilog').getByRole('checkbox').evaluate(e => e.click());
    await until(win, async () => /Update Selected \(1\)/.test(await text(manager)), 10);
    await button(manager, 'Update Selected (1)').click();
    const question = await modal(win, 5);
    if (question) await question.press('Update All Projects').catch(() => {});
    check('Directory.Packages.props gets Serilog 4.0.0', await until(win, async () => /Include="Serilog" Version="4\.0\.0"/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
    await win.waitForTimeout(3000);
    await quiet(win, 10000);

    const after = runs(from);
    const restores = after.filter(r => /^restore\b/.test(r.args));
    const evaluations = after.filter(r => /^msbuild /.test(r.args) && /-getItem:/.test(r.args));
    const project = r => /([\w.]+)\.csproj/.exec(r.args)?.[1] ?? '?';
    const counts = {};
    for (const r of evaluations) counts[project(r)] = (counts[project(r)] ?? 0) + 1;
    console.log(`after Update Selected: ${restores.length} restore(s), evaluations ${JSON.stringify(counts)}; all runs: ${JSON.stringify(after.map(r => `${r.args.slice(0, 60)} ${r.start}-${r.end}`))}`);
    check('a restore ran', restores.length >= 1, JSON.stringify(after.map(r => r.args.slice(0, 80))));
    check('no project is evaluated twice', Object.values(counts).every(n => n <= 1), JSON.stringify(counts));
    check('App and OptOut are evaluated once each', counts.App === 1 && counts.OptOut === 1, JSON.stringify(counts));
    const restoreEnd = Math.max(...restores.map(r => r.end ?? Infinity));
    check('every evaluation starts after the restore has ended', evaluations.every(r => r.start >= restoreEnd), JSON.stringify(evaluations.map(r => [project(r), r.start - restoreEnd])));

    cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="4.0.0"', 'Include="Serilog" Version="3.1.1"'));
    const serilog = async () => (await projectPackages(tree, 'App')).find(name => name.startsWith('Serilog (')) ?? '';
    check('an edit by hand afterwards still updates the tree', await until(win, async () => (await serilog()).startsWith('Serilog (3.1.1)'), 90), await serilog());
} finally { await app.close(); cpm.feed.close(); }
