// manual-testing.md, Central packages, one evaluation per edit, on a copy of src/__fixtures__/central-packages/cpm whose packages come from a
// local feed (cpm-lib.mjs). The runs are counted from the extension's log (debug level): each evaluation logs "Evaluating <project>" and
// "Evaluated <project>", the restore "Restoring packages" and "Successfully restored packages"; this works on Linux and Windows alike (a
// `dotnet` script first on PATH did not: on Windows Node starts dotnet.exe and no script):
// - Serilog updated with Update Selected in the solution's manager: each project that uses Directory.Packages.props is evaluated at most
//   once, App and OptOut (the projects of Serilog) exactly once, and only after the restore has ended
// - Directory.Packages.props edited by hand afterwards still updates the tree
import { openSolutionExplorer, settle, modal, check, openNuGetManager } from './lib.mjs';
import { prepareCpm, launch, until, openTab, button, text, packageRow, expandAfter, projectPackages, DEBUG_LOG, extensionLog, isEvaluation, logQuiet } from './cpm-lib.mjs';

const cpm = await prepareCpm();
const log = () => extensionLog(cpm.ws);
const project = line => /([\w.]+)\.csproj/.exec(line)?.[1] ?? '?';
const quiet = (win, ms) => logQuiet(win, cpm.ws, ms);

const { app, win } = await launch(cpm.ws, { args: DEBUG_LOG });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the log has the evaluations (debug level)', await until(win, async () => log().some(l => isEvaluation(l) && /App\.csproj/.test(l)), 60), log().slice(0, 5).join('\n'));
    await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
    const manager = await openNuGetManager(win);
    await openTab(win, manager, 'Updates');
    await until(win, async () => await packageRow(manager, 'Serilog').count() > 0, 60);
    await quiet(win);
    const from = log().length;

    await packageRow(manager, 'Serilog').getByRole('checkbox').evaluate(e => e.click());
    await until(win, async () => /Update Selected \(1\)/.test(await text(manager)), 10);
    await button(manager, 'Update Selected (1)').click();
    const question = await modal(win, 5);
    if (question) await question.press('Update All Projects').catch(() => {});
    check('Directory.Packages.props gets Serilog 4.0.0', await until(win, async () => /Include="Serilog" Version="4\.0\.0"/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
    await win.waitForTimeout(3000);
    await quiet(win, 10000);

    const after = log().slice(from);
    const at = re => after.map((line, i) => re.test(line) ? i : -1).filter(i => i >= 0);
    const restoreStarts = at(/Restoring packages: dotnet restore/);
    const restoreEnds = at(/Successfully restored packages|Error restoring packages/);
    const evaluations = after.map((line, i) => isEvaluation(line) ? i : -1).filter(i => i >= 0);
    const counts = {};
    for (const i of evaluations) counts[project(after[i])] = (counts[project(after[i])] ?? 0) + 1;
    console.log(`after Update Selected: ${restoreStarts.length} restore(s), evaluations ${JSON.stringify(counts)}; the log:\n${after.filter(l => /PackageOperationsService|ProjectItems/.test(l)).map(l => `  ${l.slice(0, 200)}`).join('\n')}`);
    check('a restore ran (and ended)', restoreStarts.length >= 1 && restoreEnds.length >= restoreStarts.length, `${restoreStarts.length} started, ${restoreEnds.length} ended`);
    check('no project is evaluated twice', Object.values(counts).every(n => n <= 1), JSON.stringify(counts));
    check('App and OptOut are evaluated once each', counts.App === 1 && counts.OptOut === 1, JSON.stringify(counts));
    const restoreEnd = Math.max(...restoreEnds);
    check('every evaluation starts after the restore has ended', evaluations.every(i => i > restoreEnd), JSON.stringify(evaluations.map(i => [project(after[i]), i - restoreEnd])));

    cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="4.0.0"', 'Include="Serilog" Version="3.1.1"'));
    const serilog = async () => (await projectPackages(tree, 'App')).find(name => name.startsWith('Serilog (')) ?? '';
    check('an edit by hand afterwards still updates the tree', await until(win, async () => (await serilog()).startsWith('Serilog (3.1.1)'), 90), await serilog());
} finally { await app.close(); cpm.feed.close(); }
